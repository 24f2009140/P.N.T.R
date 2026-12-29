/**
 * PNTR Proton Mail Adapter (mail.proton.me)
 * Independent provider adapter reusing the shared PNTR core.
 * Uses Proton Mail's documented data-testid attributes and ARIA roles.
 */
(function (root) {
  'use strict';

  const COMPOSE_ID_ATTR = 'data-pntr-compose-id';
  let composeCounter = 0;

  const TO_INPUT_SELECTORS = [
    'input[data-testid="composer:to"]',
    'input[id^="to-composer"]'
  ];

  const SEND_BUTTON_SELECTORS = [
    'button[data-testid="composer:send-button"]',
    'button[data-testid*="send-button"]'
  ];

  const SUCCESS_PATTERNS = [
    /\bmessage sent\b/i,
    /\bemail sent\b/i
  ];

  const FAILURE_PATTERNS = [
    /\bmessage not sent\b/i,
    /\bfailed to send\b/i,
    /\bsending failed\b/i,
    /\bcould not send\b/i,
    /\binvalid address\b/i,
    /\bplease add at least one recipient\b/i
  ];

  function normalizeEmail(val) {
    return String(val || '').trim().toLowerCase();
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getComposeId(composeEl) {
    if (!composeEl) return '';
    let id = composeEl.getAttribute(COMPOSE_ID_ATTR);
    if (!id) {
      composeCounter += 1;
      id = `proton_${composeCounter}`;
      composeEl.setAttribute(COMPOSE_ID_ATTR, id);
    }
    return id;
  }

  function getToFieldInfo(composeEl) {
    if (!composeEl) return null;
    for (const sel of TO_INPUT_SELECTORS) {
      const input = composeEl.querySelector(sel);
      if (input) {
        const container =
          input.closest('[data-testid="composer:to-container"]') ||
          input.closest('.composer-addresses-container') ||
          input.parentElement;
        return { container, input };
      }
    }
    return null;
  }

  function getSendButton(composeEl) {
    if (!composeEl) return null;
    for (const sel of SEND_BUTTON_SELECTORS) {
      const btn = composeEl.querySelector(sel);
      if (btn && isVisible(btn)) return btn;
    }
    return null;
  }

  function getComposeWindows() {
    // Locate compose roots via composer:to input and walk up to dialog/composer container
    const toInputs = Array.from(document.querySelectorAll('input[data-testid="composer:to"], input[id^="to-composer"]'));
    const windows = [];
    const seen = new Set();

    for (const input of toInputs) {
      const rootEl =
        input.closest('[data-testid="composer:content"]') ||
        input.closest('[role="dialog"]') ||
        input.closest('.composer');
      if (!rootEl || seen.has(rootEl)) continue;
      if (!isVisible(rootEl)) continue;
      if (!getSendButton(rootEl)) continue;
      seen.add(rootEl);
      windows.push(rootEl);
    }
    return windows;
  }

  function getInjectionAnchor(composeEl) {
    const info = getToFieldInfo(composeEl);
    if (!info || !info.container) return null;
    return info.container;
  }

  function getRecipientChipElements(composeEl) {
    const info = getToFieldInfo(composeEl);
    const scope = (info && info.container) || composeEl;
    const result = [];
    const seen = new Set();

    const chips = scope.querySelectorAll(
      '[data-testid="composer-addresses-item"], [data-testid^="composer:address:"], .composer-addresses-item'
    );
    for (const chip of chips) {
      if (seen.has(chip)) continue;
      const text = (chip.getAttribute('title') || chip.textContent || '').trim();
      const match = text.match(/[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]{2,}/i);
      if (match) {
        seen.add(chip);
        result.push({ node: chip, email: normalizeEmail(match[0]) });
      }
    }
    return result;
  }

  function getRecipients(composeEl) {
    const chips = getRecipientChipElements(composeEl);
    const emails = new Set(chips.map((c) => c.email));
    const info = getToFieldInfo(composeEl);
    if (info && info.input && info.input.value) {
      const val = normalizeEmail(info.input.value);
      if (val && val.includes('@')) emails.add(val);
    }
    return Array.from(emails);
  }

  function removeChipForEmail(composeEl, targetEmail) {
    const target = normalizeEmail(targetEmail);
    if (!target) return false;
    const chips = getRecipientChipElements(composeEl);
    for (const { node, email } of chips) {
      if (email === target) {
        const removeBtn = node.querySelector(
          'button[data-testid*="remove"], button[aria-label*="Remove"], button[title*="Remove"]'
        );
        if (removeBtn) {
          removeBtn.click();
          return true;
        }
      }
    }
    return false;
  }

  function setNativeInputValue(input, value) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function populateRecipient(composeEl, email, previousPntrEmail) {
    const target = normalizeEmail(email);
    if (!target) return false;

    const info = getToFieldInfo(composeEl);
    if (!info || !info.input) return false;

    if (previousPntrEmail && normalizeEmail(previousPntrEmail) !== target) {
      removeChipForEmail(composeEl, previousPntrEmail);
    }

    const existing = getRecipients(composeEl);
    if (existing.includes(target)) {
      return true;
    }

    const input = info.input;
    input.focus();
    setNativeInputValue(input, target);

    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      })
    );
    input.dispatchEvent(
      new KeyboardEvent('keyup', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true
      })
    );

    await new Promise((r) => setTimeout(r, 120));
    if (input.value && normalizeEmail(input.value) === target) {
      input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    }
    return true;
  }

  function observeSendOutcome(callbacks) {
    const onConfirmed = (callbacks && callbacks.onConfirmed) || function () {};
    const onFailed = (callbacks && callbacks.onFailed) || function () {};

    let lastConfirmedText = '';
    let lastConfirmedAt = 0;

    function inspectNode(node) {
      if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
      const text = (node.innerText || node.textContent || '').trim();
      if (!text || text.length > 300) return;

      const isNotification =
        node.getAttribute('role') === 'alert' ||
        node.getAttribute('role') === 'status' ||
        Boolean(node.closest && node.closest('[role="alert"], [role="status"], .notifications-container'));

      if (!isNotification) return;

      for (const re of FAILURE_PATTERNS) {
        if (re.test(text)) {
          onFailed(text.slice(0, 120));
          return;
        }
      }

      for (const re of SUCCESS_PATTERNS) {
        if (re.test(text)) {
          const now = Date.now();
          if (text === lastConfirmedText && now - lastConfirmedAt < 1500) return;
          lastConfirmedText = text;
          lastConfirmedAt = now;
          onConfirmed('proton-toast');
          return;
        }
      }
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          for (const added of mutation.addedNodes) {
            inspectNode(added);
            if (added.nodeType === Node.ELEMENT_NODE && added.querySelectorAll) {
              const alerts = added.querySelectorAll('[role="alert"], [role="status"]');
              alerts.forEach(inspectNode);
            }
          }
        } else if (mutation.type === 'characterData' && mutation.target && mutation.target.parentElement) {
          inspectNode(mutation.target.parentElement);
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });

    return () => observer.disconnect();
  }

  function observeComposeLifecycle(callbacks) {
    const onComposeOpen = (callbacks && callbacks.onComposeOpen) || function () {};
    const onComposeClose = (callbacks && callbacks.onComposeClose) || function () {};

    let knownIds = new Map();
    let timer = null;

    function scan() {
      const currentWindows = getComposeWindows();
      const currentIds = new Set();

      for (const el of currentWindows) {
        const id = getComposeId(el);
        currentIds.add(id);
        if (!knownIds.has(id)) {
          knownIds.set(id, el);
          onComposeOpen(el, id);
        }
      }

      for (const [id, el] of Array.from(knownIds.entries())) {
        if (!currentIds.has(id) || !el.isConnected) {
          knownIds.delete(id);
          onComposeClose(id);
        }
      }
    }

    const observer = new MutationObserver(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        scan();
      }, 150);
    });

    observer.observe(document.body, { childList: true, subtree: true });
    scan();

    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }

  function tryOpenNewCompose() {
    const btn = document.querySelector('[data-testid="sidebar:compose"]');
    if (btn && isVisible(btn)) {
      btn.click();
      return true;
    }
    return false;
  }

  root.PNTR = root.PNTR || {};
  root.PNTR.Adapter = {
    name: 'proton',
    getComposeWindows,
    getComposeId,
    getToFieldInfo,
    getInjectionAnchor,
    getRecipients,
    populateRecipient,
    getSendButton,
    observeSendOutcome,
    observeComposeLifecycle,
    tryOpenNewCompose
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
