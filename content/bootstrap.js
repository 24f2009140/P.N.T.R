/**
 * PNTR Content Script Bootstrap
 * Connects the platform adapter (Gmail or Proton), shared StorageBridge,
 * SendDetection tracker, injected Recipient-field button, and compact UI panel.
 */
(function (root) {
  'use strict';

  const { Adapter, StorageBridge, SendDetection, createPanelController } = root.PNTR;
  if (!Adapter || !StorageBridge || !SendDetection || !createPanelController) {
    return;
  }

  let currentState = null;
  const injectedControls = new Map(); // composeId -> { wrap, btn, badge, composeEl }
  const composeLastEmail = new Map(); // composeId -> email inserted by PNTR
  const attachedSendBtns = new WeakSet();
  let waitingForNextCompose = false;

  const LIST_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 11V3"/><path d="M5 6l3-3 3 3"/><path d="M3 12.5h10"/></svg>`;

  const sendTracker = SendDetection.createTracker({
    timeoutMs: 12000,
    onStateChange: async (event) => {
      if (event.status === 'confirmed' && event.attempt) {
        const res = await StorageBridge.confirmSent(
          event.attempt.email,
          Adapter.name,
          event.attempt.token
        ).catch(() => null);
        if (res) {
          applyState(res);
          handleAfterConfirmedSend(event.attempt.composeId);
        }
      } else if (event.status === 'failed') {
        panel.setNotice({
          type: 'error',
          message: `Send failed — queue paused at current recipient. (${event.reason || 'Error detected'})`
        });
      } else if (event.status === 'uncertain' && event.attempt) {
        panel.setNotice({
          type: 'uncertain',
          message: `Could not confirm if email to ${event.attempt.email} was sent. Advance queue?`,
          attempt: event.attempt
        });
      }
    }
  });

  const panel = createPanelController({
    onImport: async (filename, contacts, emailColumnName) => {
      try {
        const nextState = await StorageBridge.importList(filename, contacts, emailColumnName);
        applyState(nextState);
        panel.setNotice(null);
        await populateFirstAvailableCompose();
      } catch (err) {
        panel.setNotice({ type: 'error', message: err.message });
      }
    },
    onPrev: async () => {
      const nextState = await StorageBridge.queuePrev();
      applyState(nextState);
      await populateFirstAvailableCompose();
    },
    onNext: async () => {
      const nextState = await StorageBridge.queueNext();
      applyState(nextState);
      await populateFirstAvailableCompose();
    },
    onSkip: async () => {
      const nextState = await StorageBridge.queueSkip();
      applyState(nextState);
      await populateFirstAvailableCompose();
    },
    onSetPaused: async (paused) => {
      const nextState = await StorageBridge.queueSetPaused(paused);
      applyState(nextState);
    },
    onPopulateCurrent: async (composeEl) => {
      const target = composeEl || Adapter.getComposeWindows()[0];
      if (target) await populateComposeWithCurrent(target);
    },
    onRemoveActive: () => handleRemoveActiveCsv(),
    onSwitchList: async (listId) => {
      const nextState = await StorageBridge.setActiveList(listId);
      applyState(nextState);
      await populateFirstAvailableCompose();
    },
    onDeleteList: async (listId) => {
      const nextState = await StorageBridge.deleteList(listId);
      applyState(nextState);
    },
    onSaveNote: async (email, text) => {
      const nextState = await StorageBridge.saveNote(email, text);
      currentState = nextState;
    },
    onManualConfirmSent: async (attempt) => {
      if (!attempt) return;
      const res = await StorageBridge.confirmSent(attempt.email, Adapter.name, attempt.token);
      sendTracker.cancel('manual-confirm');
      applyState(res);
      handleAfterConfirmedSend(attempt.composeId);
    },
    onManualDismissSent: () => {
      sendTracker.cancel('manual-dismiss');
    }
  });

  function hasActiveList() {
    return Boolean(currentState && currentState.activeList);
  }

  function isQueueRunnable() {
    return Boolean(
      currentState &&
        currentState.activeList &&
        !currentState.activeList.paused &&
        !currentState.activeList.exhausted &&
        currentState.currentContact &&
        currentState.currentContact.email
    );
  }

  async function handleRemoveActiveCsv() {
    if (!hasActiveList()) return;
    const remaining = currentState.activeList.remainingCount || 0;
    if (remaining > 0) {
      const ok = window.confirm(
        `Remove "${currentState.activeList.name}"? ${remaining} unsent contact${remaining === 1 ? '' : 's'} remain. Completed sending history and notes will be preserved.`
      );
      if (!ok) return;
    }
    const nextState = await StorageBridge.clearActiveList();
    waitingForNextCompose = false;
    sendTracker.cancel('list-removed');
    applyState(nextState);
  }

  function updateControlVisuals() {
    const active = hasActiveList();
    for (const entry of injectedControls.values()) {
      const { btn, badge } = entry;
      if (active) {
        btn.classList.add('pntr-active');
        btn.title = `PNTR — ${currentState.activeList.name} (${currentState.activeList.displayPosition}/${currentState.activeList.total})`;
        badge.style.display = 'inline-flex';
      } else {
        btn.classList.remove('pntr-active');
        btn.title = 'PNTR — Import CSV';
        badge.style.display = 'none';
      }
    }
  }

  function applyState(state) {
    currentState = state;
    panel.setState(state);
    updateControlVisuals();
  }

  async function populateComposeWithCurrent(composeEl) {
    if (!composeEl || !composeEl.isConnected) return false;
    if (!isQueueRunnable()) return false;

    const composeId = Adapter.getComposeId(composeEl);
    const nextEmail = currentState.currentContact.email;
    const prevEmail = composeLastEmail.get(composeId) || null;
    const ok = await Adapter.populateRecipient(composeEl, nextEmail, prevEmail);
    if (ok) {
      composeLastEmail.set(composeId, nextEmail);
    }
    return ok;
  }

  async function populateFirstAvailableCompose() {
    if (!isQueueRunnable()) return;
    const windows = Adapter.getComposeWindows();
    if (windows.length > 0) {
      await populateComposeWithCurrent(windows[0]);
    } else {
      waitingForNextCompose = true;
    }
  }

  async function handleAfterConfirmedSend(sentComposeId) {
    if (!isQueueRunnable()) {
      if (currentState && currentState.activeList && currentState.activeList.exhausted) {
        panel.setNotice({ type: 'exhausted', message: 'All contacts in this list have been processed.' });
      }
      waitingForNextCompose = false;
      return;
    }

    // Check if the original compose window is still open
    const windows = Adapter.getComposeWindows();
    const sameWindow = windows.find((w) => Adapter.getComposeId(w) === sentComposeId);

    if (sameWindow) {
      // Scenario A: Compose window remained open
      await populateComposeWithCurrent(sameWindow);
      return;
    }

    if (windows.length > 0) {
      // Another compose window is already open
      await populateComposeWithCurrent(windows[0]);
      return;
    }

    // Scenario B / C: No compose window remains open
    waitingForNextCompose = true;
  }

  function attachSendListener(composeEl) {
    const sendBtn = Adapter.getSendButton(composeEl);
    if (!sendBtn || attachedSendBtns.has(sendBtn)) return;
    attachedSendBtns.add(sendBtn);

    sendBtn.addEventListener(
      'click',
      () => {
        if (!isQueueRunnable()) return;
        const composeId = Adapter.getComposeId(composeEl);
        const recipients = Adapter.getRecipients(composeEl);
        const currentEmail = currentState.currentContact.email;
        const emailToTrack = recipients.includes(currentEmail)
          ? currentEmail
          : recipients[0] || currentEmail;

        sendTracker.beginSendAttempt({
          composeId,
          email: emailToTrack
        });
      },
      true
    );
  }

  function injectButtonForCompose(composeEl) {
    const composeId = Adapter.getComposeId(composeEl);
    if (injectedControls.has(composeId)) {
      attachSendListener(composeEl);
      return;
    }

    const anchor = Adapter.getInjectionAnchor(composeEl);
    if (!anchor) return;

    const wrap = document.createElement('span');
    wrap.className = 'pntr-anchor-wrap';
    wrap.setAttribute('data-pntr-ui', 'true');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pntr-trigger-btn';
    btn.title = 'PNTR — Import CSV';
    btn.innerHTML = LIST_ICON_SVG;

    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'pntr-remove-badge';
    badge.title = 'Remove active CSV';
    badge.innerHTML = '&times;';
    badge.style.display = 'none';

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      panel.toggle(wrap, composeEl);
    });

    badge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleRemoveActiveCsv();
    });

    wrap.appendChild(btn);
    wrap.appendChild(badge);
    anchor.appendChild(wrap);

    injectedControls.set(composeId, { wrap, btn, badge, composeEl });
    attachSendListener(composeEl);
    updateControlVisuals();
  }

  async function init() {
    try {
      const initialState = await StorageBridge.getState();
      applyState(initialState);
    } catch (_) {
      // Service worker may still be waking up
    }

    // Listen for broadcasts from service worker (keeps multiple tabs in sync)
    chrome.runtime.onMessage.addListener((message) => {
      if (message && message.type === 'PNTR_STATE_UPDATED' && message.data) {
        applyState(message.data);
      }
    });

    // Observe confirmed send / failure indicators independently of Send clicks
    Adapter.observeSendOutcome({
      onConfirmed: (source) => {
        sendTracker.confirmSuccess(source);
      },
      onFailed: (reason) => {
        sendTracker.markFailed(reason);
      }
    });

    // Observe compose window open / close lifecycle
    Adapter.observeComposeLifecycle({
      onComposeOpen: async (composeEl, composeId) => {
        injectButtonForCompose(composeEl);
        if (waitingForNextCompose && isQueueRunnable()) {
          waitingForNextCompose = false;
          setTimeout(() => populateComposeWithCurrent(composeEl), 150);
        }
      },
      onComposeClose: (composeId) => {
        injectedControls.delete(composeId);
        composeLastEmail.delete(composeId);
        sendTracker.markComposeClosed(composeId);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
