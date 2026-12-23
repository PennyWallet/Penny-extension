import { PennyError } from '@penny/core';
import { describe, expect, it, vi } from 'vitest';
import { COOLDOWN_MS, createPaywall, type Notice } from './paywall.js';

function setup(
  fetchImpl: () => Promise<Response> = () => Promise.resolve(new Response('ok')),
  paired = true,
) {
  let now = 0;
  const notices: Array<[number, Notice | undefined]> = [];
  const fetch = vi.fn(fetchImpl);
  const expect_ = vi.fn();
  const release = vi.fn();
  const p = createPaywall({
    penny: () => Promise.resolve(paired ? { fetch } : undefined),
    approver: { ask: () => Promise.resolve({ approved: false }) },
    transport: { expect: expect_, release },
    notify: (tab, n) => (notices.push([tab, n]), Promise.resolve()),
    changed: vi.fn(),
    now: () => now,
  });
  return { p, fetch, expect_, release, notices, tick: (ms: number) => (now += ms) };
}
const URL_ = 'http://localhost:8787/article/x';

describe('paywall', () => {
  it('pays a GET page load through core, GET only, for this tab, then clears the notice', async () => {
    const t = setup();
    await t.p.on402({ tabId: 4, url: `${URL_}#a`, method: 'GET' });
    expect(t.fetch).toHaveBeenCalledWith(
      URL_,
      { method: 'GET' },
      expect.objectContaining({ surface: 'extension', getOnly: true }),
    );
    expect(t.expect_).toHaveBeenCalledWith(URL_, 4);
    expect(t.release).toHaveBeenCalledWith(URL_);
    expect(t.notices).toEqual([[4, undefined]]);
  });

  it('never pays a non-GET 402, says why instead', async () => {
    const t = setup();
    await t.p.on402({ tabId: 4, url: URL_, method: 'POST' });
    expect(t.fetch).not.toHaveBeenCalled();
    expect(t.notices[0]?.[1]?.message).toContain("in-page payments, which aren't supported");
  });

  it('handles a tab + URL once per minute, so a page that keeps answering 402 cannot loop', async () => {
    const t = setup();
    await t.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    await t.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    t.tick(COOLDOWN_MS + 1);
    await t.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  it('not paired: no payment, a hint to connect', async () => {
    const t = setup(undefined, false);
    await t.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    expect(t.notices[0]?.[1]?.message).toContain('Connect Penny');
    // Once connected, reloading the page must not wait out the cooldown.
    await t.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    expect(t.notices).toHaveLength(2);
  });

  it('an expired offer can be retried by reloading, as its notice says', async () => {
    const t = setup(() => Promise.reject(new PennyError('EXPIRED', 'late')));
    await t.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    await t.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  it('a notice names its page without the query string, and an unknown error never claims nothing was paid', async () => {
    const t = setup(() => Promise.reject(new Error('storage')));
    await t.p.on402({ tabId: 4, url: `${URL_}?token=secret`, method: 'GET' });
    expect(t.notices[0]?.[1]?.page).toBe(URL_);
    expect(t.notices[0]?.[1]?.message).not.toContain('Nothing was paid');
  });

  it('a cancel is quiet; a revoked device says it was disconnected; ignores non-tab requests', async () => {
    const cancelled = setup(() => Promise.reject(new PennyError('USER_REJECTED', 'no')));
    await cancelled.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    expect(cancelled.notices).toEqual([[4, undefined]]);
    const revoked = setup(() => Promise.reject(new PennyError('DEVICE_REVOKED', 'gone')));
    await revoked.p.on402({ tabId: 4, url: URL_, method: 'GET' });
    expect(revoked.notices[0]?.[1]?.message).toContain('disconnected');
    await revoked.p.on402({ tabId: -1, url: URL_, method: 'GET' });
    expect(revoked.fetch).toHaveBeenCalledTimes(1);
  });
});
