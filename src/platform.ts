/**
 * Extension Platform: Dexie store and WebCrypto key store in the extension's own IndexedDB (shared by the
 * worker, popup and approval window, never by web pages), new tabs instead of window.open.
 *
 * Roadmap: R6.02
 */
import { createDexieKeyStore, createDexieStore, PennyDb, type Platform } from '@penny/core';
import { browser } from 'wxt/browser';

export const DB_NAME = 'penny';

export function createExtensionPlatform(
  fetchImpl: typeof fetch,
  db: PennyDb = new PennyDb(DB_NAME),
): Platform {
  return {
    store: createDexieStore(db),
    keyStore: createDexieKeyStore(db),
    // Messages only: core never passes keys, signatures or full URLs to the logger.
    logger: {
      info: (msg, data) => console.info(`[penny] ${msg}`, data ?? ''),
      warn: (msg, data) => console.warn(`[penny] ${msg}`, data ?? ''),
      error: (msg, data) => console.error(`[penny] ${msg}`, data ?? ''),
    },
    now: () => Date.now(),
    openUrl: (url) => {
      void browser.tabs.create({ url });
    },
    fetch: fetchImpl,
  };
}
