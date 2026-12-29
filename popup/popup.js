(function () {
  'use strict';

  const { CsvParser, StorageBridge } = window.PNTR;
  const appEl = document.getElementById('app');
  const clearAllBtn = document.getElementById('clear-all');
  const tabBtns = Array.from(document.querySelectorAll('.tab'));

  let activeTab = 'queue';
  let state = null;
  let history = [];
  let importDraft = null;
  let noteSaveTimer = null;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function refresh() {
    state = await StorageBridge.getState();
    if (activeTab === 'history') {
      history = await StorageBridge.getHistory();
    }
    render();
  }

  function handleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = CsvParser.parseCsv(String(reader.result || ''));
      const selectedCol = parsed.detectedEmailColumn >= 0 ? parsed.detectedEmailColumn : 0;
      const built = CsvParser.buildContacts(parsed, selectedCol);
      importDraft = { filename: file.name || 'contacts.csv', parsed, selectedCol, built };
      render();
    };
    reader.readAsText(file, 'UTF-8');
  }

  function renderImportBox() {
    if (!importDraft) {
      return `
        <div class="box">
          <div style="font-weight:600;margin-bottom:4px;">Import CSV</div>
          <div class="muted" style="margin-bottom:6px;">Processed locally in your browser.</div>
          <input type="file" id="file-input" accept=".csv,text/csv" style="font-size:11px;width:100%;" />
        </div>
      `;
    }
    const { filename, parsed, selectedCol, built } = importDraft;
    if (parsed.headers.length === 0) {
      return `<div class="box">No rows found in ${escapeHtml(filename)}. <button class="btn" id="cancel-import">Cancel</button></div>`;
    }

    const opts = parsed.headers
      .map((h, i) => `<option value="${i}" ${i === selectedCol ? 'selected' : ''}>${escapeHtml(h)}</option>`)
      .join('');
    const otherCol = selectedCol === 0 ? 1 : 0;
    const rowsHtml = parsed.rows
      .slice(0, 4)
      .map(
        (r) =>
          `<tr><td>${escapeHtml(r[selectedCol] || '')}</td>${parsed.headers[otherCol] ? `<td>${escapeHtml(r[otherCol] || '')}</td>` : ''}</tr>`
      )
      .join('');

    return `
      <div class="box" style="display:flex;flex-direction:column;gap:6px;">
        <div>
          <div style="font-weight:600;">${escapeHtml(filename)}</div>
          <div class="muted">
            Valid: ${built.contacts.length}
            ${built.duplicates.length ? ` · Dupes: ${built.duplicates.length}` : ''}
            ${built.invalidCount ? ` · Invalid: ${built.invalidCount}` : ''}
          </div>
        </div>
        <label class="muted">Email column
          <select id="col-select" class="select" style="margin-top:2px;">${opts}</select>
        </label>
        <table class="table">
          <thead><tr><th>${escapeHtml(parsed.headers[selectedCol])}</th>${parsed.headers[otherCol] ? `<th>${escapeHtml(parsed.headers[otherCol])}</th>` : ''}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div class="row">
          <button class="btn" id="cancel-import">Cancel</button>
          <button class="btn btn-primary" id="confirm-import" ${built.contacts.length === 0 ? 'disabled' : ''}>Import ${built.contacts.length}</button>
        </div>
      </div>
    `;
  }

  function renderQueueTab() {
    const active = state && state.activeList;
    const contact = state && state.currentContact;
    if (!active) {
      return renderImportBox() + `<div class="muted">Open Gmail or Proton Mail compose to populate recipients one at a time.</div>`;
    }

    const meta = contact ? [contact.name, contact.designation, contact.company].filter(Boolean).join(' · ') : '';

    return `
      <div class="box" style="display:flex;flex-direction:column;gap:4px;">
        <div class="row">
          <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(active.name)}</strong>
          <span class="muted">${active.paused ? 'Paused' : active.exhausted ? 'Done' : 'Active'}</span>
        </div>
        <div class="muted">Position: ${active.displayPosition} / ${active.total} · Remaining: ${active.remainingCount}</div>
        <div class="muted">Sent: ${active.completedCount}${active.skippedCount ? ` · Skipped: ${active.skippedCount}` : ''}</div>
      </div>

      ${
        contact && !active.exhausted
          ? `
        <div class="box">
          ${meta ? `<div style="font-weight:500;margin-bottom:2px;">${escapeHtml(meta)}</div>` : ''}
          <div class="mono">${escapeHtml(contact.email)}</div>
        </div>
        <label class="muted">Notes
          <textarea id="note-input" class="textarea" style="margin-top:3px;" placeholder="Personal notes for this contact...">${escapeHtml(state.currentNote || '')}</textarea>
        </label>
      `
          : `<div class="box muted">Queue exhausted. Switch lists or import a new CSV.</div>`
      }

      <div class="row">
        <button class="btn" id="btn-prev" ${active.position <= 0 ? 'disabled' : ''}>Prev</button>
        <button class="btn" id="btn-next" ${active.position >= active.total - 1 ? 'disabled' : ''}>Next</button>
        <button class="btn" id="btn-skip" ${active.exhausted ? 'disabled' : ''}>Skip</button>
        <button class="btn" id="btn-pause">${active.paused ? 'Resume' : 'Pause'}</button>
        <button class="btn btn-danger" id="btn-remove" title="Remove active CSV">&times;</button>
      </div>
    `;
  }

  function renderListsTab() {
    const lists = (state && state.lists) || [];
    const listHtml =
      lists.length === 0
        ? `<div class="muted">No saved lists.</div>`
        : lists
            .map((l) => {
              const isActive = state && state.activeListId === l.id;
              return `
                <div class="box row">
                  <div style="min-width:0;">
                    <div style="font-weight:${isActive ? '600' : '500'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(l.name)}</div>
                    <div class="muted">${l.completedCount}/${l.total} sent · ${l.remainingCount} left</div>
                  </div>
                  <div class="row" style="gap:4px;">
                    ${isActive ? `<span class="muted">Active</span>` : `<button class="btn" data-activate="${escapeHtml(l.id)}">Use</button>`}
                    <button class="btn" data-delete="${escapeHtml(l.id)}" title="Delete list">&times;</button>
                  </div>
                </div>
              `;
            })
            .join('');
    return renderImportBox() + listHtml;
  }

  function renderHistoryTab() {
    if (!history || history.length === 0) {
      return `<div class="muted">No confirmed sends yet.</div>`;
    }
    const rows = history
      .slice(0, 50)
      .map(
        (h) => `
        <tr>
          <td title="${escapeHtml(h.email)}">${escapeHtml(h.email)}</td>
          <td>${escapeHtml(h.provider || '')}</td>
          <td>${escapeHtml(h.sentAt ? new Date(h.sentAt).toLocaleDateString() : '')}</td>
        </tr>
      `
      )
      .join('');
    return `
      <div class="muted">Confirmed sends (${history.length})</div>
      <table class="table">
        <thead><tr><th>Email</th><th>Via</th><th>Date</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  function render() {
    if (activeTab === 'queue') appEl.innerHTML = renderQueueTab();
    else if (activeTab === 'lists') appEl.innerHTML = renderListsTab();
    else appEl.innerHTML = renderHistoryTab();
    bindEvents();
  }

  function bindEvents() {
    const fileInput = document.getElementById('file-input');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => handleFile(e.target.files && e.target.files[0]));
    }
    const colSelect = document.getElementById('col-select');
    if (colSelect && importDraft) {
      colSelect.addEventListener('change', (e) => {
        const col = parseInt(e.target.value, 10);
        importDraft.selectedCol = col;
        importDraft.built = CsvParser.buildContacts(importDraft.parsed, col);
        render();
      });
    }
    const cancelImport = document.getElementById('cancel-import');
    if (cancelImport) {
      cancelImport.addEventListener('click', () => {
        importDraft = null;
        render();
      });
    }
    const confirmImport = document.getElementById('confirm-import');
    if (confirmImport && importDraft) {
      confirmImport.addEventListener('click', async () => {
        const d = importDraft;
        importDraft = null;
        state = await StorageBridge.importList(d.filename, d.built.contacts, d.built.emailColumnName);
        activeTab = 'queue';
        updateTabButtons();
        render();
      });
    }

    const prev = document.getElementById('btn-prev');
    if (prev) prev.addEventListener('click', async () => { state = await StorageBridge.queuePrev(); render(); });
    const next = document.getElementById('btn-next');
    if (next) next.addEventListener('click', async () => { state = await StorageBridge.queueNext(); render(); });
    const skip = document.getElementById('btn-skip');
    if (skip) skip.addEventListener('click', async () => { state = await StorageBridge.queueSkip(); render(); });
    const pause = document.getElementById('btn-pause');
    if (pause) {
      pause.addEventListener('click', async () => {
        state = await StorageBridge.queueSetPaused(!(state.activeList && state.activeList.paused));
        render();
      });
    }
    const remove = document.getElementById('btn-remove');
    if (remove) {
      remove.addEventListener('click', async () => {
        const remaining = (state.activeList && state.activeList.remainingCount) || 0;
        if (remaining > 0 && !window.confirm(`Remove "${state.activeList.name}"? ${remaining} unsent contact(s) remain.`)) {
          return;
        }
        state = await StorageBridge.clearActiveList();
        render();
      });
    }

    const noteInput = document.getElementById('note-input');
    if (noteInput && state && state.currentContact) {
      const email = state.currentContact.email;
      noteInput.addEventListener('input', (e) => {
        const val = e.target.value;
        if (noteSaveTimer) clearTimeout(noteSaveTimer);
        noteSaveTimer = setTimeout(() => {
          StorageBridge.saveNote(email, val);
        }, 350);
      });
    }

    appEl.querySelectorAll('[data-activate]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state = await StorageBridge.setActiveList(btn.getAttribute('data-activate'));
        activeTab = 'queue';
        updateTabButtons();
        render();
      });
    });

    appEl.querySelectorAll('[data-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!window.confirm('Delete this saved list? Notes and sending history are preserved.')) return;
        state = await StorageBridge.deleteList(btn.getAttribute('data-delete'));
        render();
      });
    });
  }

  function updateTabButtons() {
    tabBtns.forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === activeTab));
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      activeTab = btn.getAttribute('data-tab');
      updateTabButtons();
      await refresh();
    });
  });

  clearAllBtn.addEventListener('click', async () => {
    if (!window.confirm('Clear all locally stored PNTR lists, contacts, notes, and sending history?')) return;
    state = await StorageBridge.clearAllData();
    history = [];
    render();
  });

  refresh();
})();
