/**
 * Background worker: owns core, the device key and the store. Wires Chrome's events to the modules in
 * src/worker: page-load 402s (paywall), the paid reload (tab transport), approvals (approval window over a
 * port) and pairing (PWA callback via externally_connectable). On every start it reconciles in-flight receipts
 * (the worker can die mid-payment, B8) and removes header rules a dead worker left behind.
 *
 * Roadmap: R6.02, R6.03, R6.04, R6.05, R6.06 · Req: S2, PAY8, B8 · Design: FLOW.md §3.3
 */
import { activeDevice, createPenny, formatUsdc, rpcChainIo, type Penny } from '@penny/core';
import { browser, type Browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { loadConfig } from '../src/config.js';
import { NOTICE_KEY, PAIRING_KEY, pairingState, popupMessage } from '../src/messages.js';
import { createExtensionPlatform } from '../src/platform.js';
import { createApprovals } from '../src/worker/approvals.js';
import { createPairing } from '../src/worker/pairing.js';
import { createPaywall, type Notice } from '../src/worker/paywall.js';
import {
  createTabTransport,
  withoutHash,
  type MainFrameResponse,
} from '../src/worker/tab-transport.js';

const randomHex = (bytes: number): string =>
  [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

export default defineBackground(() => {
  const loaded = loadConfig();
  if (!loaded.ok) {
    console.error(
      '[penny] extension is not configured; run `pnpm run setup` and rebuild',
      loaded.message,
    );
    return;
  }
  const config = loaded.config;

  // ---- tab transport: single-use header rules + waiting for the reloaded page's response
  const activeRules = new Set<number>();
  const waiters: Array<{ tabId: number; url: string; resolve(r: MainFrameResponse): void }> = [];
  const transport = createTabTransport({
    fetch: (input, init) => fetch(input, init),
    async addHeaderRule({ id, url, tabId, headers }) {
      activeRules.add(id);
      await browser.declarativeNetRequest.updateSessionRules({
        addRules: [
          {
            id,
            priority: 1,
            action: {
              type: 'modifyHeaders',
              requestHeaders: headers.map(([header, value]) => ({
                header,
                operation: 'set',
                value,
              })),
            },
            condition: { urlFilter: `|${url}|`, resourceTypes: ['main_frame'], tabIds: [tabId] },
          } as Browser.declarativeNetRequest.Rule,
        ],
      });
    },
    async removeHeaderRule(id) {
      activeRules.delete(id);
      await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] });
    },
    async reload(tabId) {
      await browser.tabs.reload(tabId, { bypassCache: true });
    },
    nextMainFrame(tabId, url, timeoutMs) {
      return new Promise((resolve, reject) => {
        const w = { tabId, url, resolve };
        waiters.push(w);
        setTimeout(() => {
          const i = waiters.indexOf(w);
          if (i >= 0) {
            waiters.splice(i, 1);
            reject(new Error('The page did not reload in time'));
          }
        }, timeoutMs);
      });
    },
    newRuleId: () => ((crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % 1_000_000_000) + 1,
  });

  const platform = createExtensionPlatform(transport.fetch);
  const penny: Penny = createPenny(
    platform,
    config,
    rpcChainIo(config, {
      walletContractId: async () => (await platform.store.wallet.get())?.contractId,
    }),
  );

  // ---- approvals, pairing, paywall
  const extensionDevice = () => activeDevice(platform.store, 'extension');
  const approvals = createApprovals({
    async openWindow(id) {
      const w = await browser.windows.create({
        url: browser.runtime.getURL(`/approve.html#${id}`),
        type: 'popup',
        width: 440,
        height: 700,
        focused: true,
      });
      return w?.id;
    },
    async focusWindow(windowId) {
      await browser.windows.update(windowId, { focused: true });
    },
    newId: () => randomHex(8),
    async remaining() {
      const device = await extensionDevice();
      if (device === undefined) return undefined;
      const usage = await penny.wallet.capUsage(device);
      return `${usage.estimated ? 'About ' : ''}${formatUsdc(usage.remaining)} USDC left today for this extension`;
    },
  });

  const pairingStore = {
    async get() {
      const raw = (await browser.storage.local.get(PAIRING_KEY))[PAIRING_KEY];
      const parsed = pairingState.safeParse(raw);
      return parsed.success ? parsed.data : undefined;
    },
    async set(s: unknown) {
      await browser.storage.local.set({ [PAIRING_KEY]: s });
    },
  };
  const pairing = createPairing({
    config,
    platform,
    penny,
    extensionId: browser.runtime.id,
    state: pairingStore,
    async openPairingWindow() {
      await browser.windows.create({
        url: browser.runtime.getURL('/pair.html'),
        type: 'popup',
        width: 400,
        height: 560,
      });
    },
    newId: () => randomHex(3),
  });

  const changed = () => {
    penny.wallet.invalidate();
    browser.runtime.sendMessage({ type: 'penny/changed' }).catch(() => {});
  };
  const paywall = createPaywall({
    async penny() {
      const wallet = await platform.store.wallet.get();
      const device = await extensionDevice();
      return wallet !== undefined && device !== undefined ? penny : undefined;
    },
    approver: approvals.approver,
    transport,
    async notify(tabId, notice: Notice | undefined) {
      const key = `${NOTICE_KEY}:${tabId}`;
      if (notice === undefined) await browser.storage.session.remove(key);
      else await browser.storage.session.set({ [key]: notice });
      // Night ledger signal yellow with dark text (D27): reads on light and dark toolbars.
      await browser.action.setBadgeBackgroundColor({ tabId, color: '#e9b44c' });
      await browser.action.setBadgeTextColor({ tabId, color: '#0b1210' });
      await browser.action.setBadgeText({ tabId, text: notice === undefined ? '' : '!' });
    },
    changed,
    now: () => Date.now(),
  });

  // ---- events (registered synchronously on every worker start)
  browser.webRequest.onHeadersReceived.addListener(
    (d) => {
      const url = withoutHash(d.url);
      const i = waiters.findIndex((w) => w.tabId === d.tabId && w.url === url);
      if (i >= 0) {
        const [w] = waiters.splice(i, 1);
        w?.resolve({ status: d.statusCode, headers: d.responseHeaders ?? [] });
        return undefined;
      }
      if (d.statusCode === 402)
        void paywall.on402({ tabId: d.tabId, url: d.url, method: d.method });
      return undefined;
    },
    { urls: ['<all_urls>'], types: ['main_frame'] },
    ['responseHeaders'],
  );

  browser.runtime.onConnect.addListener((port) => approvals.connect(port));

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id) return undefined;
    const msg = popupMessage.safeParse(message);
    if (!msg.success) return undefined;
    if (msg.data.type === 'pair/start') {
      pairing.start().then(
        () => sendResponse({ ok: true }),
        (e: unknown) =>
          sendResponse({ ok: false, message: e instanceof Error ? e.message : 'Could not start' }),
      );
      return true;
    }
    void browser.storage.local.remove(PAIRING_KEY).then(() => sendResponse({ ok: true }));
    return true;
  });

  browser.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    void pairing.onPaired(message, sender.origin).then((r) => {
      if (r.ok) changed();
      sendResponse(r);
    });
    return true;
  });

  // ---- startup: reconcile, and sweep header rules a dead worker left behind
  const sweep = async () => {
    const rules = await browser.declarativeNetRequest.getSessionRules();
    const stale = rules.map((r) => r.id).filter((id) => !activeRules.has(id));
    if (stale.length > 0)
      await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: stale });
  };
  void sweep();
  void browser.alarms.create('penny-sweep', { periodInMinutes: 1 });
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name !== 'penny-sweep') return;
    void sweep();
    // A payment whose answer got lost can land or expire after the page gave up on it.
    void penny.receipts.recheck().then(
      (r) => r.length > 0 && changed(),
      () => {},
    );
  });
  void penny.receipts.reconcile().then(
    (r) => r.length > 0 && changed(),
    () => {},
  );
});
