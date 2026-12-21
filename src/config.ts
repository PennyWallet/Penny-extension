/**
 * The extension's public config, injected at build time (wxt.config.ts, public keys only) and validated by
 * core's schema, so a bad value fails when the worker starts instead of during a payment.
 *
 * Roadmap: R6.02
 */
import { parseConfig, type PennyConfig } from '@penny/core';

declare const __PENNY_PUBLIC_ENV__: Record<string, string | undefined>;

export type ConfigResult = { ok: true; config: PennyConfig } | { ok: false; message: string };

export function loadConfig(): ConfigResult {
  try {
    return { ok: true, config: parseConfig(__PENNY_PUBLIC_ENV__) };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Invalid config' };
  }
}
