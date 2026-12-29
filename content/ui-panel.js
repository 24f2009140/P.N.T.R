/**
 * PNTR Compact Injected Panel
 * Renders the floating panel opened from the Recipient-field PNTR button.
 * Supports:
 * - CSV import with column auto-detect, manual selector, preview, duplicate/invalid summary
 * - Active queue controls (Prev, Next, Skip, Pause/Resume, Load Current)
 * - Personal contact notes (auto-save debounced)
 * - Confirm-send prompt when send outcome is uncertain
 * - Saved lists switcher
 * - Active CSV removal confirmation
 */
(function (root) {
  'use strict';

  const { CsvParser } = root.PNTR;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function createPanelController(callbacks) {
    let panelEl = null;
    let isOpen = false;
    let state = null;
    let pendingNotice = null; // { type: 'uncertain' | 'exhausted' | 'error' | 'info', message, attempt }
    let importDraft = null; // { filename, parsed, selectedCol, built }
    let showListsView = false;
    let noteSaveTimer = null;
    let activeComposeEl = null;

    function close() {
      isOpen = false;
      importDraft = null;
      showListsView = false;
      if (panelEl && panelEl.parentElement) {
        panelEl.parentElement.removeChild(panelEl);
      }
      panelEl = null;
    }

    function positionNear(anchorEl) {
      if (!panelEl || !anchorEl) return;
      const rect = anchorEl.getBoundingClientRect();
      const panelWidth = 300;
      const margin = 8;
      let left = rect.right - panelWidth;
      if (left < margin) left = margin;
      if (left + panelWidth > window.innerWidth - margin) {
        left = Math.max(margin, window.innerWidth - panelWidth - margin);
      }
      let top = rect.bottom + 6;
      if (top + 380 > window.innerHeight) {
        top = Math.max(margin, rect.top - 320);
      }
      panelEl.style.left = `${left}px`;
      panelEl.style.top = `${top}px`;
    }

    function open(anchorEl, composeEl) {
      activeComposeEl = composeEl || activeComposeEl;
      if (!panelEl) {
        panelEl = document.createElement('div');
        panelEl.className = 'pntr-panel';
        panelEl.setAttribute('data-pntr-ui', 'true');
        document.body.appendChild(panelEl);
      }
      isOpen = true;
      render();
      if (anchorEl) positionNear(anchorEl);
    }

    function toggle(anchorEl, composeEl) {
      if (isOpen) {
        close();
      } else {
        open(anchorEl, composeEl);
      }
    }

    function setState(newState) {
      state = newState;
      if (isOpen) render();
    }

    function setNotice(notice) {
      pendingNotice = notice;
      if (isOpen) render();
    }

    function handleFileSelected(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result || '');
        const parsed = CsvParser.parseCsv(text);
        const selectedCol = parsed.detectedEmailColumn >= 0 ? parsed.detectedEmailColumn : 0;
        const built = CsvParser.buildContacts(parsed, selectedCol);
        importDraft = {
          filename: file.name || 'contacts.csv',
          parsed,
          selectedCol,
          built
        };
        render();
      };
      reader.readAsText(file, 'UTF-8');
    }

    function renderImportSection() {
      if (!importDraft) {
        return `
          <div class="pntr-muted">Import a CSV file to populate one recipient at a time.</div>
          <input type="file" id="pntr-file-input" accept=".csv,text/csv" style="font-size:11px;" />
        `;
      }

      const { filename, parsed, selectedCol, built } = importDraft;
      if (parsed.headers.length === 0) {
        return `
          <div class="pntr-notice">No rows found in ${escapeHtml(filename)}.</div>
          <button class="pntr-btn" id="pntr-cancel-import">Cancel</button>
        `;
      }

      const optionsHtml = parsed.headers
        .map((h, i) => `<option value="${i}" ${i === selectedCol ? 'selected' : ''}>${escapeHtml(h)}</option>`)
        .join('');

      const previewRows = parsed.rows.slice(0, 4);
      const previewHtml = previewRows
        .map((r) => {
          const emailVal = r[selectedCol] || '';
          const otherCol = selectedCol === 0 ? 1 : 0;
          const otherVal = parsed.headers[otherCol] ? r[otherCol] || '' : '';
          return `<tr><td>${escapeHtml(emailVal)}</td>${parsed.headers[otherCol] ? `<td>${escapeHtml(otherVal)}</td>` : ''}</tr>`;
        })
        .join('');

      const otherHeader = parsed.headers[selectedCol === 0 ? 1 : 0];

      return `
        <div>
          <div style="font-weight:600;margin-bottom:2px;">${escapeHtml(filename)}</div>
          <div class="pntr-muted">
            Valid: ${built.contacts.length}
            ${built.duplicates.length ? ` · Dupes: ${built.duplicates.length}` : ''}
            ${built.invalidCount ? ` · Invalid: ${built.invalidCount}` : ''}
            ${built.emptyEmailCount ? ` · Empty: ${built.emptyEmailCount}` : ''}
          </div>
        </div>
        <label class="pntr-muted">Email column
          <select id="pntr-col-select" class="pntr-select" style="margin-top:2px;">${optionsHtml}</select>
        </label>
        <table class="pntr-preview-table">
          <thead><tr><th>${escapeHtml(parsed.headers[selectedCol])}</th>${otherHeader ? `<th>${escapeHtml(otherHeader)}</th>` : ''}</tr></thead>
          <tbody>${previewHtml}</tbody>
        </table>
        <div class="pntr-row">
          <button class="pntr-btn" id="pntr-cancel-import">Cancel</button>
          <button class="pntr-btn pntr-btn-primary" id="pntr-confirm-import" ${built.contacts.length === 0 ? 'disabled' : ''}>Import ${built.contacts.length}</button>
        </div>
      `;
    }

    function renderListsSection() {
      const lists = (state && state.lists) || [];
      if (lists.length === 0) {
        return `<div class="pntr-muted">No saved lists yet.</div>`;
      }
      return lists
        .map((l) => {
          const isActive = state && state.activeListId === l.id;
          return `
            <div class="pntr-contact-box">
              <div class="pntr-row">
                <div style="min-width:0;">
                  <div style="font-weight:${isActive ? '600' : '500'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(l.name)}</div>
                  <div class="pntr-muted">${l.completedCount}/${l.total} sent · ${l.remainingCount} left</div>
                </div>
                <div class="pntr-row" style="gap:4px;">
                  ${isActive ? `<span class="pntr-muted">Active</span>` : `<button class="pntr-btn" data-pntr-activate="${escapeHtml(l.id)}">Use</button>`}
                  <button class="pntr-icon-btn" title="Delete list" data-pntr-delete="${escapeHtml(l.id)}">&times;</button>
                </div>
              </div>
            </div>
          `;
        })
        .join('');
    }

    function render() {
      if (!panelEl || !isOpen) return;

      const active = state && state.activeList;
      const contact = state && state.currentContact;
      const noteText = (state && state.currentNote) || '';

      let bodyHtml = '';

      if (pendingNotice) {
        if (pendingNotice.type === 'uncertain') {
          bodyHtml += `
            <div class="pntr-notice">
              <div style="margin-bottom:6px;">${escapeHtml(pendingNotice.message)}</div>
              <div class="pntr-row">
                <button class="pntr-btn pntr-btn-primary" id="pntr-confirm-manual-send">Yes, sent</button>
                <button class="pntr-btn" id="pntr-dismiss-manual-send">Not sent</button>
              </div>
            </div>
          `;
        } else {
          bodyHtml += `<div class="pntr-notice">${escapeHtml(pendingNotice.message)}</div>`;
        }
      }

      if (showListsView) {
        bodyHtml += renderListsSection();
        bodyHtml += `<hr class="pntr-divider" />`;
        bodyHtml += renderImportSection();
      } else if (!active || importDraft) {
        bodyHtml += renderImportSection();
        if (!importDraft && state && state.lists && state.lists.length > 0) {
          bodyHtml += `<hr class="pntr-divider" /><button class="pntr-btn" id="pntr-toggle-lists">Saved lists (${state.lists.length})</button>`;
        }
      } else {
        const statusLine = active.exhausted
          ? 'Queue exhausted'
          : `Position: ${active.displayPosition} / ${active.total} · Remaining: ${active.remainingCount}`;

        bodyHtml += `
          <div class="pntr-row">
            <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(active.name)}</span>
            <span class="pntr-muted">${active.paused ? 'Paused' : active.exhausted ? 'Done' : 'Active'}</span>
          </div>
          <div class="pntr-muted">${escapeHtml(statusLine)}</div>
          <div class="pntr-muted">Sent: ${active.completedCount}${active.skippedCount ? ` · Skipped: ${active.skippedCount}` : ''}</div>
        `;

        if (contact && !active.exhausted) {
          const meta = [contact.name, contact.designation, contact.company].filter(Boolean).join(' · ');
          bodyHtml += `
            <div class="pntr-contact-box">
              ${meta ? `<div style="font-weight:500;margin-bottom:2px;">${escapeHtml(meta)}</div>` : ''}
              <div class="pntr-contact-email">${escapeHtml(contact.email)}</div>
            </div>
            <label class="pntr-muted">Notes
              <textarea id="pntr-note-input" class="pntr-textarea" placeholder="Personal notes for this contact...">${escapeHtml(noteText)}</textarea>
            </label>
          `;
        }

        bodyHtml += `
          <div class="pntr-row" style="flex-wrap:wrap;">
            <button class="pntr-btn" id="pntr-prev" ${active.position <= 0 ? 'disabled' : ''}>Prev</button>
            <button class="pntr-btn" id="pntr-next" ${active.position >= active.total - 1 ? 'disabled' : ''}>Next</button>
            <button class="pntr-btn" id="pntr-skip" ${active.exhausted ? 'disabled' : ''}>Skip</button>
            <button class="pntr-btn" id="pntr-pause">${active.paused ? 'Resume' : 'Pause'}</button>
          </div>
          <div class="pntr-row">
            <button class="pntr-btn" id="pntr-load-current" ${active.exhausted ? 'disabled' : ''}>Populate To</button>
            <button class="pntr-btn" id="pntr-toggle-lists">Lists (${(state.lists || []).length})</button>
            <button class="pntr-btn pntr-btn-danger" id="pntr-remove-active" title="Remove active CSV">&times; Remove</button>
          </div>
        `;
      }

      panelEl.innerHTML = `
        <div class="pntr-panel-header">
          <span class="pntr-brand">PNTR</span>
          <div class="pntr-row" style="gap:4px;">
            ${active && !showListsView ? `<button class="pntr-icon-btn" id="pntr-new-import" title="Import CSV">+</button>` : ''}
            <button class="pntr-icon-btn" id="pntr-close" title="Close">&times;</button>
          </div>
        </div>
        <div class="pntr-panel-body">${bodyHtml}</div>
      `;

      bindEvents();
    }

    function bindEvents() {
      const q = (id) => panelEl.querySelector(`#${id}`);

      const closeBtn = q('pntr-close');
      if (closeBtn) closeBtn.addEventListener('click', close);

      const fileInput = q('pntr-file-input');
      if (fileInput) {
        fileInput.addEventListener('change', (e) => {
          const file = e.target.files && e.target.files[0];
          handleFileSelected(file);
        });
      }

      const colSelect = q('pntr-col-select');
      if (colSelect && importDraft) {
        colSelect.addEventListener('change', (e) => {
          const col = parseInt(e.target.value, 10);
          importDraft.selectedCol = col;
          importDraft.built = CsvParser.buildContacts(importDraft.parsed, col);
          render();
        });
      }

      const cancelImport = q('pntr-cancel-import');
      if (cancelImport) {
        cancelImport.addEventListener('click', () => {
          importDraft = null;
          render();
        });
      }

      const confirmImport = q('pntr-confirm-import');
      if (confirmImport && importDraft) {
        confirmImport.addEventListener('click', () => {
          const draft = importDraft;
          importDraft = null;
          showListsView = false;
          callbacks.onImport(draft.filename, draft.built.contacts, draft.built.emailColumnName);
        });
      }

      const newImport = q('pntr-new-import');
      if (newImport) {
        newImport.addEventListener('click', () => {
          showListsView = true;
          render();
        });
      }

      const toggleLists = q('pntr-toggle-lists');
      if (toggleLists) {
        toggleLists.addEventListener('click', () => {
          showListsView = !showListsView;
          render();
        });
      }

      const prevBtn = q('pntr-prev');
      if (prevBtn) prevBtn.addEventListener('click', () => callbacks.onPrev());

      const nextBtn = q('pntr-next');
      if (nextBtn) nextBtn.addEventListener('click', () => callbacks.onNext());

      const skipBtn = q('pntr-skip');
      if (skipBtn) skipBtn.addEventListener('click', () => callbacks.onSkip());

      const pauseBtn = q('pntr-pause');
      if (pauseBtn) {
        pauseBtn.addEventListener('click', () => {
          const isPaused = Boolean(state && state.activeList && state.activeList.paused);
          callbacks.onSetPaused(!isPaused);
        });
      }

      const loadBtn = q('pntr-load-current');
      if (loadBtn) loadBtn.addEventListener('click', () => callbacks.onPopulateCurrent(activeComposeEl));

      const removeBtn = q('pntr-remove-active');
      if (removeBtn) removeBtn.addEventListener('click', () => callbacks.onRemoveActive());

      const confirmManual = q('pntr-confirm-manual-send');
      if (confirmManual && pendingNotice) {
        confirmManual.addEventListener('click', () => {
          const attempt = pendingNotice.attempt;
          pendingNotice = null;
          callbacks.onManualConfirmSent(attempt);
          render();
        });
      }

      const dismissManual = q('pntr-dismiss-manual-send');
      if (dismissManual) {
        dismissManual.addEventListener('click', () => {
          pendingNotice = null;
          callbacks.onManualDismissSent();
          render();
        });
      }

      const noteInput = q('pntr-note-input');
      if (noteInput && state && state.currentContact) {
        const email = state.currentContact.email;
        noteInput.addEventListener('input', (e) => {
          const val = e.target.value;
          if (noteSaveTimer) clearTimeout(noteSaveTimer);
          noteSaveTimer = setTimeout(() => {
            callbacks.onSaveNote(email, val);
          }, 400);
        });
      }

      panelEl.querySelectorAll('[data-pntr-activate]').forEach((btn) => {
        btn.addEventListener('click', () => {
          showListsView = false;
          callbacks.onSwitchList(btn.getAttribute('data-pntr-activate'));
        });
      });

      panelEl.querySelectorAll('[data-pntr-delete]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-pntr-delete');
          if (window.confirm('Delete this saved list? Notes and sending history will be preserved.')) {
            callbacks.onDeleteList(id);
          }
        });
      });
    }

    // Close panel when clicking outside
    document.addEventListener(
      'mousedown',
      (e) => {
        if (!isOpen || !panelEl) return;
        if (panelEl.contains(e.target)) return;
        if (e.target.closest && e.target.closest('[data-pntr-ui="true"]')) return;
        close();
      },
      true
    );

    return {
      open,
      close,
      toggle,
      setState,
      setNotice,
      isOpen: () => isOpen
    };
  }

  root.PNTR = root.PNTR || {};
  root.PNTR.createPanelController = createPanelController;
})(typeof globalThis !== 'undefined' ? globalThis : this);
