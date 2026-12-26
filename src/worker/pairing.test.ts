import { parseConfig, type Platform, type WalletRecord, type DeviceKey } from '@penny/core';
import { describe, expect, it, vi } from 'vitest';
import type { PairingState } from '../messages.js';
import { createPairing, PAIRING_TTL_MS } from './pairing.js';

const env = {
  NETWORK: 'stellar:testnet',
  RPC_URL: 'https://soroban-testnet.stellar.org',
  HORIZON_URL: 'https://horizon-testnet.stellar.org',
  INDEXER_URL: 'https://testnet.mercurydata.app/rest/smart-account-indexer',
  USDC_SAC: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  USDC_ISSUER: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  ACCOUNT_WASM_HASH: 'c514d35e'.padEnd(64, '0'),
  WEBAUTHN_VERIFIER: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F',
  ED25519_VERIFIER: 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4',
  SPENDING_LIMIT_POLICY: 'CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5',
  RELAYER_URL: 'http://localhost:8787/relay',
  PWA_ORIGIN: 'http://localhost:5173',
  MERCHANTS_ORIGIN: 'http://localhost:8787',
};
const WALLET = 'CD6V3XROGIJSNCVNI2HHZK5MCEM26PV2YUZLP7GVI5TXYJUGUGG46DOP';
const PK = 'GAFDJKE6M6WVOE2UGX67EIIYP5HXL7625W5DIYXJTFKX7R4VBBBBBBBB'.slice(0, 56);

function setup(
  verify: () => Promise<{ ok: true } | { ok: false; reason: string }> = () =>
    Promise.resolve({ ok: true }),
) {
  let now = 1_000;
  let state: PairingState | undefined;
  let wallet: WalletRecord | undefined;
  const devices: DeviceKey[] = [];
  const opened: string[] = [];
  const platform = {
    now: () => now,
    openUrl: (u: string) => opened.push(u),
    keyStore: {
      generate: vi.fn(() => Promise.resolve({ publicKey: PK })),
      sign: vi.fn(),
      remove: vi.fn(),
    },
    store: {
      wallet: {
        get: () => Promise.resolve(wallet),
        set: (w: WalletRecord) => ((wallet = w), Promise.resolve()),
      },
      devices: {
        list: () => Promise.resolve([...devices]),
        put: (d: DeviceKey) => {
          const i = devices.findIndex((x) => x.id === d.id);
          if (i >= 0) devices[i] = d;
          else devices.push(d);
          return Promise.resolve();
        },
      },
    },
  } as unknown as Platform;
  const verifyFn = vi.fn(verify);
  const pairing = createPairing({
    config: parseConfig(env),
    platform,
    penny: {
      pairing: {
        code: () => Promise.resolve('ABCDEF'),
        approveUrl: (req) =>
          `http://localhost:5173/approve#pk=${req.publicKey}&cb=${req.callback ?? ''}&cap=${req.capUsdc}`,
        verify: verifyFn,
      },
    },
    extensionId: 'efghkpaamaajflddokelkoifbnekblel',
    state: { get: () => Promise.resolve(state), set: (s) => ((state = s), Promise.resolve()) },
    openPairingWindow: vi.fn(() => Promise.resolve()),
    newId: () => 'abc123',
  });
  return {
    pairing,
    opened,
    devices,
    verifyFn,
    get state() {
      return state;
    },
    get wallet() {
      return wallet;
    },
    tick: (ms: number) => (now += ms),
  };
}
const PWA = 'http://localhost:5173';
const msg = { type: 'penny/paired', contractId: WALLET, ruleId: 5 };

describe('extension pairing', () => {
  it('start: new key, waiting state, the /approve link with this extension as callback and the 5 USDC cap', async () => {
    const t = setup();
    await t.pairing.start();
    expect(t.state).toMatchObject({
      status: 'waiting',
      deviceId: 'extension-abc123',
      publicKey: PK,
      capUsdc: '50000000',
    });
    expect(t.opened[0]).toContain('cb=efghkpaamaajflddokelkoifbnekblel');
    expect(t.opened[0]).toContain('cap=50000000');
  });

  it('the PWA answer is checked on-chain, then the wallet and device are saved', async () => {
    const t = setup();
    await t.pairing.start();
    expect(await t.pairing.onPaired(msg, PWA)).toEqual({ ok: true });
    expect(t.verifyFn).toHaveBeenCalledWith({ contractId: WALLET, ruleId: 5 }, PK, 50_000_000n);
    expect(t.wallet?.contractId).toBe(WALLET);
    expect(t.devices).toMatchObject([
      {
        id: 'extension-abc123',
        walletId: WALLET,
        contextRuleId: 5,
        surface: 'extension',
        capPerPeriod: 50_000_000n,
        revoked: false,
      },
    ]);
    expect(t.state).toMatchObject({ status: 'paired' });
  });

  it('refuses other senders, malformed messages, no pairing in progress, and stale links', async () => {
    const t = setup();
    expect(await t.pairing.onPaired(msg, PWA)).toMatchObject({ ok: false, reason: 'not pairing' });
    await t.pairing.start();
    expect(await t.pairing.onPaired(msg, 'https://evil.example')).toMatchObject({
      ok: false,
      reason: 'wrong sender',
    });
    expect(await t.pairing.onPaired(msg, undefined)).toMatchObject({ ok: false });
    expect(await t.pairing.onPaired({ ...msg, contractId: 'GABC' }, PWA)).toMatchObject({
      ok: false,
      reason: 'malformed message',
    });
    expect(await t.pairing.onPaired({ ...msg, ruleId: -1 }, PWA)).toMatchObject({ ok: false });
    t.tick(PAIRING_TTL_MS + 1);
    expect(await t.pairing.onPaired(msg, PWA)).toMatchObject({ ok: false, reason: 'expired' });
    expect(t.verifyFn).not.toHaveBeenCalled();
    expect(t.devices).toEqual([]);
  });

  it('a rule that fails the on-chain check saves nothing', async () => {
    const t = setup(() =>
      Promise.resolve({ ok: false, reason: 'rule signer is not this device key' }),
    );
    await t.pairing.start();
    expect(await t.pairing.onPaired(msg, PWA)).toMatchObject({ ok: false });
    expect(t.devices).toEqual([]);
    expect(t.wallet).toBeUndefined();
    expect(t.state).toMatchObject({ status: 'failed' });
  });

  it('pairing again retires the older extension key locally', async () => {
    const t = setup();
    await t.pairing.start();
    await t.pairing.onPaired(msg, PWA);
    const first = t.devices[0];
    if (first === undefined) throw new Error('no device');
    t.devices[0] = { ...first, id: 'extension-old' };
    await t.pairing.start();
    await t.pairing.onPaired({ ...msg, ruleId: 6 }, PWA);
    expect(t.devices.map((d) => [d.id, d.revoked])).toEqual([
      ['extension-old', true],
      ['extension-abc123', false],
    ]);
  });
});
