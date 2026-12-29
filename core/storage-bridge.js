/**
 * PNTR Storage Bridge
 * Thin RPC client used by content scripts and popup to talk to the
 * background service worker where IndexedDB lives.
 */
(function (root, factory) {
  const api = factory();
  root.PNTR = root.PNTR || {};
  root.PNTR.StorageBridge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function send(type, payload) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage({ type, payload: payload || {} }, (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!response || !response.ok) {
            reject(new Error((response && response.error) || 'PNTR background error'));
            return;
          }
          resolve(response.data);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  return {
    getState: () => send('GET_STATE'),
    importList: (name, contacts, emailColumnName) =>
      send('IMPORT_LIST', { name, contacts, emailColumnName }),
    setActiveList: (listId) => send('SET_ACTIVE_LIST', { listId }),
    clearActiveList: () => send('CLEAR_ACTIVE_LIST'),
    deleteList: (listId) => send('DELETE_LIST', { listId }),
    queueNext: () => send('QUEUE_NEXT'),
    queuePrev: () => send('QUEUE_PREV'),
    queueSkip: () => send('QUEUE_SKIP'),
    queueSetPaused: (paused) => send('QUEUE_SET_PAUSED', { paused }),
    confirmSent: (email, provider, sendToken) =>
      send('CONFIRM_SENT', { email, provider, sendToken }),
    getNote: (email) => send('GET_NOTE', { email }),
    saveNote: (email, text) => send('SAVE_NOTE', { email, text }),
    getHistory: () => send('GET_HISTORY'),
    clearAllData: () => send('CLEAR_ALL_DATA')
  };
});
