import { configSchema, SERVER_ONLY_KEYS } from '@penny/core';
import { describe, expect, it } from 'vitest';
import { PUBLIC_CONFIG_KEYS, publicEnv } from './public-env.js';

describe('publicEnv', () => {
  it('lists exactly the keys of core config schema', () => {
    expect([...PUBLIC_CONFIG_KEYS].sort()).toEqual(Object.keys(configSchema.shape).sort());
  });

  it('never picks a server-only key, and later sources win over earlier ones', () => {
    const env: Record<string, string> = { RPC_URL: 'https://a.test', PWA_ORIGIN: 'http://x' };
    for (const k of SERVER_ONLY_KEYS) env[k] = 'secret';
    const out = publicEnv(env, { RPC_URL: 'https://b.test', PWA_ORIGIN: '' });
    expect(out).toEqual({ RPC_URL: 'https://b.test', PWA_ORIGIN: 'http://x' });
  });
});
