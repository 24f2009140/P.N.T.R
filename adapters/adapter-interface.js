/**
 * PNTR Provider Adapter Interface
 * Defines the contract implemented independently by GmailAdapter and ProtonAdapter.
 * Keeps core logic completely decoupled from platform-specific DOM operations.
 */
(function (root) {
  'use strict';

  /**
   * Required adapter methods:
   * - name: string ('gmail' | 'proton')
   * - getComposeWindows(): Array<HTMLElement>
   * - getComposeId(composeEl): string
   * - getToFieldInfo(composeEl): { container: HTMLElement, input: HTMLElement | null } | null
   * - getInjectionAnchor(composeEl): HTMLElement | null
   * - getRecipients(composeEl): Array<string>
   * - populateRecipient(composeEl, email, previousPntrEmail): Promise<boolean>
   * - getSendButton(composeEl): HTMLElement | null
   * - observeSendOutcome(callbacks): () => void
   *   callbacks: { onConfirmed(source), onFailed(reason) }
   * - observeComposeLifecycle(callbacks): () => void
   *   callbacks: { onComposeOpen(composeEl), onComposeClose(composeId) }
   * - tryOpenNewCompose(): boolean
   */
  root.PNTR = root.PNTR || {};
  root.PNTR.AdapterInterface = {
    requiredMethods: [
      'getComposeWindows',
      'getComposeId',
      'getToFieldInfo',
      'getInjectionAnchor',
      'getRecipients',
      'populateRecipient',
      'getSendButton',
      'observeSendOutcome',
      'observeComposeLifecycle',
      'tryOpenNewCompose'
    ]
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
