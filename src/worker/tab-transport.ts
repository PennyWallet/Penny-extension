/**
 * How a paid retry reaches the page (ARCHITECTURE.md §8.2 steps 4–5). Core's pipeline signs once, saves the
 * signed payload, then calls `fetch(url, init-with-payment-header)` exactly once. For a URL a tab is waiting
 * on, this transport doesn't send that request itself: it installs a single-use declarativeNetRequest rule
 * that adds the payment header(s) to that tab's next main-frame request for that URL, reloads the tab, and
 * hands the pipeline the status and headers the TAB received. So the page shows what was bought, and the
 * receipt is decided exactly as on the PWA. Every other request is a plain fetch.
 *
 * The rule is removed as soon as the response arrives, or after 30 s, and stale rules are swept on startup
 * and by an alarm, in case the worker died in between (MV3).
 *
 * Roadmap: R6.06 · Req: PAY8 · Design: FLOW.md §3.3
 */

/** Headers that carry a payment: x402 v2, v1's name, and MPP's `Authorization: Payment …`. */
export const PAYMENT_HEADERS = ['payment-signature', 'x-payment', 'authorization'] as const;
export const RETRY_TIMEOUT_MS = 30_000;

export interface MainFrameResponse {
  status: number;
  headers: ReadonlyArray<{ name: string; value?: string | undefined }>;
}

export interface TabTransportDeps {
  fetch: typeof fetch;
  addHeaderRule(rule: {
    id: number;
    url: string;
    tabId: number;
    headers: Array<[string, string]>;
  }): Promise<void>;
  removeHeaderRule(id: number): Promise<void>;
  reload(tabId: number): Promise<void>;
  /** Resolves with the next main-frame response for this tab and URL (registered before the reload). */
  nextMainFrame(tabId: number, url: string, timeoutMs: number): Promise<MainFrameResponse>;
  newRuleId(): number;
}

export const withoutHash = (url: string): string => url.split('#')[0] ?? url;

export function createTabTransport(deps: TabTransportDeps) {
  const tabs = new Map<string, number>();

  const fetchVia: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const tabId = tabs.get(withoutHash(url));
    const headers = new Headers(init?.headers);
    const payment: Array<[string, string]> = [];
    for (const name of PAYMENT_HEADERS) {
      const v = headers.get(name);
      // Any other Authorization scheme is the caller's own login, not a payment.
      if (v === null || (name === 'authorization' && !/^payment\s/i.test(v))) continue;
      payment.push([name, v]);
    }
    if (tabId === undefined || payment.length === 0) return deps.fetch(input, init);

    const id = deps.newRuleId();
    await deps.addHeaderRule({ id, url: withoutHash(url), tabId, headers: payment });
    try {
      const arrived = deps.nextMainFrame(tabId, withoutHash(url), RETRY_TIMEOUT_MS);
      await deps.reload(tabId);
      const res = await arrived;
      const out = new Headers();
      for (const h of res.headers) if (h.value !== undefined) out.append(h.name, h.value);
      return new Response(null, { status: res.status, headers: out });
    } finally {
      await deps.removeHeaderRule(id);
    }
  };

  return {
    fetch: fetchVia,
    /** The tab that will receive the paid retry for this URL. */
    expect(url: string, tabId: number): void {
      tabs.set(withoutHash(url), tabId);
    },
    release(url: string): void {
      tabs.delete(withoutHash(url));
    },
  };
}
