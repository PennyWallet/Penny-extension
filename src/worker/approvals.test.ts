import { PennyError, type PaymentRequest } from '@penny/core';
import { describe, expect, it, vi } from 'vitest';
import { approvalPrompt } from '../messages.js';
import { createApprovals, PORT_PREFIX, type PortLike } from './approvals.js';

const req = (origin = 'http://localhost:8787'): PaymentRequest =>
  ({
    id: 'r1',
    protocol: 'x402',
    network: 'stellar:testnet',
    resourceUrl: `${origin}/article/x`,
    origin,
    displayDomain: 'localhost',
    asset: { code: 'USDC', contract: 'C' },
    amount: 500_000n,
    payTo: 'GPAYEE',
    raw: {},
    createdAt: 0,
  }) as PaymentRequest;

function port(id: string) {
  const onMessage: Array<(m: unknown) => void> = [];
  const onDisconnect: Array<() => void> = [];
  const sent: unknown[] = [];
  const p: PortLike = {
    name: `${PORT_PREFIX}${id}`,
    postMessage: (m) => sent.push(m),
    onMessage: { addListener: (cb) => onMessage.push(cb) },
    onDisconnect: { addListener: (cb) => onDisconnect.push(cb) },
  };
  return {
    p,
    sent,
    say: (m: unknown) => onMessage.forEach((cb) => cb(m)),
    close: () => onDisconnect.forEach((cb) => cb()),
  };
}

function setup() {
  let n = 0;
  const opened: string[] = [];
  const a = createApprovals({
    openWindow: (id) => (opened.push(id), Promise.resolve(100 + opened.length)),
    focusWindow: vi.fn(() => Promise.resolve()),
    newId: () => `id${++n}`,
    connectTimeoutMs: 50,
  });
  return { a, opened };
}

describe('extension approvals', () => {
  it('sends the window what to show (amount as AmountStr) and resolves with its answer', async () => {
    const { a, opened } = setup();
    const answer = a.approver.ask(req(), { kind: 'ask', reason: 'untrusted_site' });
    await vi.waitFor(() => expect(opened.length).toBeGreaterThan(0), { interval: 1 });
    const w = port(opened[0] ?? '');
    a.connect(w.p);
    expect(w.sent[0]).toMatchObject({
      amount: '500000',
      amountLabel: '0.05',
      origin: 'http://localhost:8787',
      payTo: 'GPAYEE',
    });
    w.say({ approved: true, trustSite: true });
    expect(await answer).toEqual({ approved: true, trustSite: true });
  });

  it.each(['untrusted_site', 'over_autopay', 'rate_limited', 'price_changed'] as const)(
    'tells the window why it asks: %s',
    async (reason) => {
      const { a, opened } = setup();
      const answer = a.approver.ask(req(), { kind: 'ask', reason });
      await vi.waitFor(() => expect(opened.length).toBeGreaterThan(0), { interval: 1 });
      const w = port(opened[0] ?? '');
      a.connect(w.p);
      // Parsed as the window parses it: a sentence here made every reason read as a new site (R9.29).
      expect(approvalPrompt.parse(w.sent[0]).reason).toBe(reason);
      w.close();
      await answer;
    },
  );

  it('a window that connects twice (React StrictMode) still shows the request and can answer', async () => {
    const { a, opened } = setup();
    const answer = a.approver.ask(req(), { kind: 'ask', reason: 'untrusted_site' });
    await vi.waitFor(() => expect(opened.length).toBeGreaterThan(0), { interval: 1 });
    const [one, two] = [port(opened[0] ?? ''), port(opened[0] ?? '')];
    a.connect(one.p);
    a.connect(two.p);
    expect(approvalPrompt.safeParse(two.sent[0]).success).toBe(true);
    two.say({ approved: true, trustSite: false });
    expect(await answer).toEqual({ approved: true, trustSite: false });
  });

  it('closing the window, or never connecting, is a "no"', async () => {
    const { a, opened } = setup();
    const closed = a.approver.ask(req(), { kind: 'ask', reason: 'over_autopay' });
    await vi.waitFor(() => expect(opened.length).toBeGreaterThan(0), { interval: 1 });
    const w = port(opened[0] ?? '');
    a.connect(w.p);
    w.close();
    expect(await closed).toEqual({ approved: false });
    expect(
      await a.approver.ask(req('http://b.test'), { kind: 'ask', reason: 'over_autopay' }),
    ).toEqual({ approved: false });
  });

  it('one window per site: a second ask is refused (not counted) and focuses the open window', async () => {
    const { a, opened } = setup();
    void a.approver.ask(req(), { kind: 'ask', reason: 'untrusted_site' });
    await new Promise((r) => setTimeout(r, 0));
    await expect(
      a.approver.ask(req(), { kind: 'ask', reason: 'untrusted_site' }),
    ).rejects.toBeInstanceOf(PennyError);
    expect(opened).toHaveLength(1);
    expect(a.openCount()).toBe(1);
  });

  it('shows what is left today, and still opens when that read fails', async () => {
    for (const [remaining, want] of [
      [() => Promise.resolve('4.95 USDC left today'), '4.95 USDC left today'],
      [() => Promise.reject(new Error('rpc down')), undefined],
    ] as const) {
      const opened: string[] = [];
      const a = createApprovals({
        openWindow: (id) => (opened.push(id), Promise.resolve(1)),
        focusWindow: () => Promise.resolve(),
        newId: () => 'x',
        remaining,
      });
      const answer = a.approver.ask(req(), { kind: 'ask', reason: 'untrusted_site' });
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      const w = port('x');
      a.connect(w.p);
      expect((w.sent[0] as { remainingLabel?: string }).remainingLabel).toBe(want);
      w.close();
      await answer;
    }
  });

  it('a window that cannot open is an error, not a "no" that counts toward muting', async () => {
    const a = createApprovals({
      openWindow: () => Promise.reject(new Error('no window')),
      focusWindow: () => Promise.resolve(),
      newId: () => 'x',
    });
    await expect(
      a.approver.ask(req(), { kind: 'ask', reason: 'untrusted_site' }),
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(a.openCount()).toBe(0);
  });

  it('ignores junk answers and unknown ports', async () => {
    const { a, opened } = setup();
    const answer = a.approver.ask(req(), { kind: 'ask', reason: 'untrusted_site' });
    await vi.waitFor(() => expect(opened.length).toBeGreaterThan(0), { interval: 1 });
    const w = port(opened[0] ?? '');
    a.connect(w.p);
    w.say({ approved: 'yes' });
    w.say({ approved: false });
    expect(await answer).toEqual({ approved: false });
    const stray = port('nope');
    a.connect(stray.p);
    expect(stray.sent).toEqual([{ gone: true }]);
  });
});
