/**
 * PNTR Background Service Worker
 * Single source of truth backed by IndexedDB (extension origin).
 * Coordinates state across Gmail, Proton Mail, and Popup tabs.
 * Never stores email body contents. Never makes network requests.
 */
importScripts(
  '../core/persistence.js',
  '../core/queue-manager.js',
  '../core/contact-manager.js',
  '../core/notes-manager.js'
);

const { Persistence, QueueManager, ContactManager, NotesManager } = self.PNTR;

const ACTIVE_LIST_KEY = 'activeListId';

async function buildSnapshot() {
  const lists = await Persistence.getAllLists();
  lists.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  const activeListId = await Persistence.getMeta(ACTIVE_LIST_KEY);
  const activeList = lists.find((l) => l.id === activeListId) || null;
  const stats = QueueManager.getStats(activeList);

  let currentContact = null;
  let currentNote = null;
  if (stats.currentEmail) {
    currentContact = await Persistence.getContact(stats.currentEmail);
    if (!currentContact) {
      currentContact = { email: stats.currentEmail, name: '', company: '', designation: '', linkedin: '', extra: {} };
    }
    currentNote = await Persistence.getNote(stats.currentEmail);
  }

  const listSummaries = lists.map((l) => {
    const s = QueueManager.getStats(l);
    return {
      id: l.id,
      name: l.name,
      total: s.total,
      position: s.position,
      displayPosition: s.displayPosition,
      completedCount: s.completedCount,
      skippedCount: s.skippedCount,
      remainingCount: s.remainingCount,
      exhausted: s.exhausted,
      paused: s.paused,
      updatedAt: l.updatedAt
    };
  });

  return {
    activeListId: activeList ? activeList.id : null,
    activeList: activeList ? { id: activeList.id, name: activeList.name, ...stats } : null,
    currentContact,
    currentNote: currentNote ? currentNote.text : '',
    lists: listSummaries
  };
}

async function broadcastState() {
  const snapshot = await buildSnapshot();
  try {
    const tabs = await chrome.tabs.query({
      url: ['https://mail.google.com/*', 'https://mail.proton.me/*']
    });
    for (const tab of tabs) {
      if (tab.id != null) {
        chrome.tabs.sendMessage(tab.id, { type: 'PNTR_STATE_UPDATED', data: snapshot }).catch(() => {});
      }
    }
  } catch (_) {
    // Ignore when no matching tabs exist
  }
  return snapshot;
}

async function getActiveListRecord() {
  const activeListId = await Persistence.getMeta(ACTIVE_LIST_KEY);
  if (!activeListId) return null;
  return Persistence.getList(activeListId);
}

async function handleMessage(type, payload) {
  switch (type) {
    case 'GET_STATE': {
      return buildSnapshot();
    }

    case 'IMPORT_LIST': {
      const { name, contacts, emailColumnName } = payload || {};
      if (!Array.isArray(contacts) || contacts.length === 0) {
        throw new Error('No valid contacts to import.');
      }

      const now = new Date().toISOString();
      const mergedContacts = [];
      const emails = [];
      const seen = new Set();

      for (const incoming of contacts) {
        const email = ContactManager.normalizeEmail(incoming.email);
        if (!email || seen.has(email)) continue;
        seen.add(email);
        const existing = await Persistence.getContact(email);
        const merged = ContactManager.mergeContact(existing, incoming, now);
        if (merged) {
          mergedContacts.push(merged);
          emails.push(merged.email);
        }
      }

      await Persistence.putContactsBatch(mergedContacts);

      const list = QueueManager.createListRecord({
        name: name || 'contacts.csv',
        emails,
        emailColumnName: emailColumnName || '',
        nowIso: now
      });

      await Persistence.putList(list);
      await Persistence.setMeta(ACTIVE_LIST_KEY, list.id);

      return broadcastState();
    }

    case 'SET_ACTIVE_LIST': {
      const { listId } = payload || {};
      const list = await Persistence.getList(listId);
      if (!list) throw new Error('List not found.');
      await Persistence.setMeta(ACTIVE_LIST_KEY, list.id);
      return broadcastState();
    }

    case 'CLEAR_ACTIVE_LIST': {
      await Persistence.setMeta(ACTIVE_LIST_KEY, null);
      return broadcastState();
    }

    case 'DELETE_LIST': {
      const { listId } = payload || {};
      if (!listId) throw new Error('Missing listId.');
      const activeListId = await Persistence.getMeta(ACTIVE_LIST_KEY);
      await Persistence.deleteList(listId);
      if (activeListId === listId) {
        await Persistence.setMeta(ACTIVE_LIST_KEY, null);
      }
      return broadcastState();
    }

    case 'QUEUE_NEXT': {
      const list = await getActiveListRecord();
      if (!list) return buildSnapshot();
      const updated = QueueManager.next(list);
      await Persistence.putList(updated);
      return broadcastState();
    }

    case 'QUEUE_PREV': {
      const list = await getActiveListRecord();
      if (!list) return buildSnapshot();
      const updated = QueueManager.prev(list);
      await Persistence.putList(updated);
      return broadcastState();
    }

    case 'QUEUE_SKIP': {
      const list = await getActiveListRecord();
      if (!list) return buildSnapshot();
      const updated = QueueManager.skipCurrent(list);
      await Persistence.putList(updated);
      return broadcastState();
    }

    case 'QUEUE_SET_PAUSED': {
      const list = await getActiveListRecord();
      if (!list) return buildSnapshot();
      const updated = QueueManager.setPaused(list, Boolean(payload && payload.paused));
      await Persistence.putList(updated);
      return broadcastState();
    }

    case 'CONFIRM_SENT': {
      const { email, provider, sendToken } = payload || {};
      const list = await getActiveListRecord();
      if (!list) return buildSnapshot();

      const now = new Date().toISOString();
      const result = QueueManager.confirmSent(list, email, sendToken, now);
      await Persistence.putList(result.list);

      if (!result.duplicate) {
        await Persistence.addHistory({
          email: ContactManager.normalizeEmail(email),
          listId: list.id,
          listName: list.name,
          provider: provider || 'unknown',
          sendToken: sendToken || null,
          sentAt: now
        });
      }

      const snapshot = await broadcastState();
      return { ...snapshot, advanced: result.advanced, duplicate: result.duplicate };
    }

    case 'GET_NOTE': {
      const email = ContactManager.normalizeEmail(payload && payload.email);
      if (!email) return '';
      const note = await Persistence.getNote(email);
      return note ? note.text : '';
    }

    case 'SAVE_NOTE': {
      const { email, text } = payload || {};
      const record = NotesManager.createNoteRecord(email, text);
      if (!record) throw new Error('Invalid email for note.');
      await Persistence.putNote(record);
      return broadcastState();
    }

    case 'GET_HISTORY': {
      const history = await Persistence.getAllHistory();
      history.sort((a, b) => String(b.sentAt || '').localeCompare(String(a.sentAt || '')));
      return history;
    }

    case 'CLEAR_ALL_DATA': {
      await Persistence.clearAllData();
      return broadcastState();
    }

    default:
      throw new Error(`Unknown message type: ${type}`);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;
  handleMessage(message.type, message.payload)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err ? err.message : String(err) }));
  return true; // keep channel open for async response
});
