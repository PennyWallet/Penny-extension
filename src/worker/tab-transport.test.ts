import { describe, expect, it, vi } from 'vitest';
import { createTabTransport } from './tab-transport.js';

function setup(
  arrive: Promise<{ status: number; headers: Array<{ name: string; value?: string }> }>,
) {
  const calls: string[] = [];
  const t = createTabTransport({
    fetch: vi.fn(() => Promise.resolve(new Response('background'))),
    addHeaderRule: (r) => (
      calls.push(`add ${r.id} ${r.url} tab${r.tabId} ${JSON.stringify(r.headers)}`),
      Promise.resolve()
    ),
    removeHeaderRule: (id) => (calls.push(`remove ${id}`), Promise.resolve()),
    reload: (tabId) => (calls.push(`reload ${tabId}`), Promise.resolve()),
    nextMainFrame: () => arrive,
    newRuleId: () => 7,
  });
  return { t, calls };
}
const URL_ = 'http://localhost:8787/article/x';

describe('tab transport', () => {
  it('a paid retry for an expected tab goes through a single-use header rule and a reload', async () => {
    const { t, calls } = setup(
      Promise.resolve({
        status: 200,
        headers: [{ name: 'PAYMENT-RESPONSE', value: 'abc' }, { name: 'X-Empty' }],
      }),
    );
    t.expect(`${URL_}#top`, 3);
    const res = await t.fetch(URL_, { headers: { 'PAYMENT-SIGNATURE': 'sig', Cookie: 'no' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('payment-response')).toBe('abc');
    expect(calls).toEqual([
      `add 7 ${URL_} tab3 [["payment-signature","sig"]]`,
      'reload 3',
      'remove 7',
    ]);
  });

  it('an MPP credential travels the same way; any other Authorization does not', async () => {
    const { t, calls } = setup(Promise.resolve({ status: 200, headers: [] }));
    t.expect(URL_, 3);
    await t.fetch(URL_, { headers: { Authorization: 'Payment abc' } });
    expect(calls[0]).toBe(`add 7 ${URL_} tab3 [["authorization","Payment abc"]]`);
    calls.length = 0;
    const plain = await t.fetch(URL_, { headers: { Authorization: 'Bearer abc' } });
    expect(await plain.text()).toBe('background');
    expect(calls).toEqual([]);
  });

  it('removes the rule even when the page never comes back', async () => {
    const { t, calls } = setup(Promise.reject(new Error('timeout')));
    t.expect(URL_, 3);
    await expect(t.fetch(URL_, { headers: { 'PAYMENT-SIGNATURE': 'sig' } })).rejects.toThrow(
      'timeout',
    );
    expect(calls.at(-1)).toBe('remove 7');
  });

  it('anything else is a plain fetch: no payment header, or no tab waiting', async () => {
    const { t, calls } = setup(Promise.resolve({ status: 200, headers: [] }));
    t.expect(URL_, 3);
    expect(await (await t.fetch(URL_)).text()).toBe('background');
    t.release(URL_);
    expect(await (await t.fetch(URL_, { headers: { 'PAYMENT-SIGNATURE': 'sig' } })).text()).toBe(
      'background',
    );
    expect(calls).toEqual([]);
  });
});
