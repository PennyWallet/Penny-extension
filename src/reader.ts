/**
 * Read-only core for the extension's pages (popup, pairing window): balance, cap usage and receipts from the
 * shared extension store and the chain. Pages never pay; the worker does.
 *
 * Roadmap: R6.07
 */
import { createPenny, rpcChainIo, type Penny, type PennyConfig, type Platform } from '@penny/core';
import { createExtensionPlatform } from './platform.js';

let cached: { penny: Penny; platform: Platform } | undefined;

export function getReader(config: PennyConfig): { penny: Penny; platform: Platform } {
  if (cached === undefined) {
    const platform = createExtensionPlatform((input, init) => fetch(input, init));
    const penny = createPenny(
      platform,
      config,
      rpcChainIo(config, {
        walletContractId: async () => (await platform.store.wallet.get())?.contractId,
      }),
    );
    cached = { penny, platform };
  }
  return cached;
}
