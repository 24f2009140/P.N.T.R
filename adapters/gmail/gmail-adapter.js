/**
 * PNTR Gmail Adapter (mail.google.com)
 * Encapsulates all Gmail-specific DOM selectors and lifecycle handling.
 * Uses semantic ARIA / name / role attributes where possible to reduce
 * fragility against Gmail's obfuscated class names.
 */
(function (root) {
  'use strict';

  const COMPOSE_ID_ATTR = 'data-pntr-compose-id';
  let composeCounter = 0;

  const EMAIL_CHIP_SELECTORS = [
    'div[name="to"] [data-hovercard-id]',
    'div[name="to"] span[email]',
    '[aria-label="To"] [data-hovercard-id]',
    '[data-hovercard-id*="@"]',
    'span[email]'
  ];

  const TO_INPUT_SELECTORS = [
    'input[aria-label="To recipients"]',
    'input[aria-label="To"]',
    'input[peoplekit-id]',
    'div[name="to"] input[type="text"]',
    'textarea[name="to"]'
  ];

  const SEND_BUTTON_SELECTORS = [
    'div[role="button"][data-tooltip^="Send"]',
    'div[role="button"][aria-label^="Send"]',
    'button[aria-label^="Send"]'
  ];

  const SUCCESS_PATTERNS = [
    /\bmessage sent\b/i,
    /\byour message has been sent\b/i
  ];

  const FAILURE_PATTERNS = [
    /\bplease specify at least one recipient\b/i,
    /\bcould not send\b/i,
    /\bcouldn'?t send\b/i,
    /\bfailed to send\b/i,
    /\bsending failed\b/i,
    /\bnot recognized\b/i,
    /\bmessage was not sent\b/i,
    /\berror\s*:/i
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
      id = `gmail_${composeCounter}`;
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
          input.closest('div[name="to"]') ||
          input.closest('td') ||
          input.closest('tr') ||
          input.parentElement;
        return { container, input };
      }
    }
    const fallbackContainer = composeEl.querySelector('div[name="to"]');
    if (fallbackContainer) {
      return { container: fallbackContainer, input: fallbackContainer.querySelector('input, textarea') };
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
    const candidates = Array.from(document.querySelectorAll('div[role="dialog"], div[role="region"]'));
    const windows = [];
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      // Ignore minimized compose bars (~40px tall) and hidden containers
      if (rect.height < 80 || rect.width < 150) continue;
      if (getToFieldInfo(el) && getSendButton(el)) {
        windows.push(el);
      }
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
    const seen = new Set();
    const result = [];

    for (const sel of EMAIL_CHIP_SELECTORS) {
      const nodes = scope.querySelectorAll(sel);
      for (const node of nodes) {
        if (seen.has(node)) continue;
        const email = normalizeEmail(
          node.getAttribute('data-hovercard-id') || node.getAttribute('email') || ''
        );
        if (email && email.includes('@')) {
          seen.add(node);
          result.push({ node, email });
        }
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
        // Gmail chips usually contain a close/remove icon inside the chip wrapper
        const chipWrapper = node.closest('[role="option"], [data-name], div[draggable="true"]') || node.parentElement;
        if (chipWrapper) {
          const removeBtn = chipWrapper.querySelector(
            '[aria-label*="Remove"], [aria-label*="remove"], [aria-label*="Delete"], [data-tooltip*="Remove"], .vM'
          );
          if (removeBtn) {
            removeBtn.click();
            return true;
          }
          // Fallback: simulate Backspace after focusing chip if no button found
          chipWrapper.focus && chipWrapper.focus();
          chipWrapper.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', bubbles: true }));
          return true;
        }
      }
    }
    return false;
  }

  function setNativeInputValue(input, value) {
    const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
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

    // Remove only the previous PNTR-inserted recipient if still present and different
    if (previousPntrEmail && normalizeEmail(previousPntrEmail) !== target) {
      removeChipForEmail(composeEl, previousPntrEmail);
    }

    // If already present as a chip, no need to duplicate
    const existing = getRecipients(composeEl);
    if (existing.includes(target)) {
      return true;
    }

    const input = info.input;
    input.focus();
    setNativeInputValue(input, target);

    // Commit chip with Enter key (avoid Tab which can insert a literal \t in Gmail peoplekit)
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

    // Brief wait to verify commit or fallback blur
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

      const isAlertLike =
        node.getAttribute('role') === 'alert' ||
        node.getAttribute('aria-live') === 'assertive' ||
        node.getAttribute('aria-live') === 'polite' ||
        Boolean(node.closest && node.closest('[role="alert"], [aria-live]'));

      if (!isAlertLike) return;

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
          onConfirmed('gmail-toast');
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
              const alerts = added.querySelectorAll('[role="alert"], [aria-live]');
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
    const candidates = document.querySelectorAll('div[role="button"][gh="cm"], div[role="button"]');
    for (const btn of candidates) {
      if (!isVisible(btn)) continue;
      if (btn.getAttribute('gh') === 'cm') {
        btn.click();
        return true;
      }
      const label = (btn.innerText || btn.getAttribute('aria-label') || '').trim();
      if (label === 'Compose') {
        btn.click();
        return true;
      }
    }
    return false;
  }

  root.PNTR = root.PNTR || {};
  root.PNTR.Adapter = {
    name: 'gmail',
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
