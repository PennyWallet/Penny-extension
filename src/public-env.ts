/**
 * Picks the PUBLIC Penny config out of env records at build time (wxt.config.ts), for the extension bundle.
 * Same allowlist as the PWA (T21): only keys core's config schema knows, so the relayer key and merchant,
 * faucet and facilitator secrets from the same .env can never be bundled. A test keeps the list equal to the
 * schema's keys.
 *
 * Roadmap: R6.02
 */
export const PUBLIC_CONFIG_KEYS = [
  'NETWORK',
  'RPC_URL',
  'HORIZON_URL',
  'INDEXER_URL',
  'USDC_SAC',
  'USDC_ISSUER',
  'ACCOUNT_WASM_HASH',
  'WEBAUTHN_VERIFIER',
  'ED25519_VERIFIER',
  'SPENDING_LIMIT_POLICY',
  'SITE_BUDGET_POLICY',
  'RELAYER_URL',
  'PWA_ORIGIN',
  'MERCHANTS_ORIGIN',
  'EXTENSION_ID',
] as const;

export type PublicEnv = Partial<Record<(typeof PUBLIC_CONFIG_KEYS)[number], string>>;

/** Later sources win; empty values don't override. */
export function publicEnv(...sources: Record<string, string | undefined>[]): PublicEnv {
  const out: PublicEnv = {};
  for (const source of sources) {
    for (const key of PUBLIC_CONFIG_KEYS) {
      const v = source[key];
      if (v !== undefined && v !== '') out[key] = v;
    }
  }
  return out;
}
