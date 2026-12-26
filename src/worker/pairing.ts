/**
 * Extension side of pairing (ARCHITECTURE.md §6.7, FLOW F2):
 * 1. start(): generate the device key, remember the request, open a small window showing the 6-character
 *    code, and open the PWA's /approve link in a tab.
 * 2. onPaired(): the PWA sends {contractId, ruleId} through externally_connectable. Only the PWA origin is
 *    accepted, and the rule is checked ON-CHAIN against this key and daily limit before anything is saved.
 *
 * Roadmap: R6.03, R9.61 · Req: L2
 */
import {
  DEFAULTS,
  parseAmount,
  serializeAmount,
  type DeviceKey,
  type Penny,
  type PennyConfig,
  type Platform,
} from '@penny/core';
import { pairedMessage, type PairingState } from '../messages.js';

/** A pairing link left open longer than this is stale; start again. */
export const PAIRING_TTL_MS = 15 * 60 * 1000;
const PERIOD_SECONDS = 86_400;

export interface PairingDeps {
  config: PennyConfig;
  platform: Platform;
  penny: Pick<Penny, 'pairing'>;
  extensionId: string;
  state: { get(): Promise<PairingState | undefined>; set(s: PairingState): Promise<void> };
  openPairingWindow(): Promise<void>;
  newId(): string;
}

export function createPairing(deps: PairingDeps) {
  return {
    async start(): Promise<{ url: string }> {
      const deviceId = `extension-${deps.newId()}`;
      const { publicKey } = await deps.platform.keyStore.generate(deviceId);
      const capUsdc = serializeAmount(DEFAULTS.extensionCapPerDay);
      const label = 'Browser extension';
      await deps.state.set({
        status: 'waiting',
        deviceId,
        publicKey,
        label,
        capUsdc,
        startedAt: deps.platform.now(),
      });
      const url = deps.penny.pairing.approveUrl({
        publicKey,
        label,
        surface: 'extension',
        capUsdc,
        callback: deps.extensionId,
      });
      await deps.openPairingWindow();
      deps.platform.openUrl(url);
      return { url };
    },

    /** Returns what to answer the PWA. Never throws: a bad callback is answered, not crashed on. */
    async onPaired(
      message: unknown,
      senderOrigin: string | undefined,
    ): Promise<{ ok: boolean; reason?: string }> {
      if (senderOrigin !== new URL(deps.config.pwaOrigin).origin)
        return { ok: false, reason: 'wrong sender' };
      const msg = pairedMessage.safeParse(message);
      if (!msg.success) return { ok: false, reason: 'malformed message' };
      const pending = await deps.state.get();
      if (pending?.status !== 'waiting') return { ok: false, reason: 'not pairing' };
      if (deps.platform.now() - pending.startedAt > PAIRING_TTL_MS) {
        await deps.state.set({
          status: 'failed',
          reason: 'The pairing link expired. Start again.',
        });
        return { ok: false, reason: 'expired' };
      }
      const callback = { contractId: msg.data.contractId, ruleId: msg.data.ruleId };
      const dailyLimit = parseAmount(pending.capUsdc);
      let check;
      try {
        check = await deps.penny.pairing.verify(callback, pending.publicKey, dailyLimit);
      } catch {
        // Chain unreadable: keep waiting, the user can retry from the PWA's "copy these" fallback later.
        return { ok: false, reason: 'could not read the chain' };
      }
      if (!check.ok) {
        await deps.state.set({
          status: 'failed',
          reason: `The wallet's answer didn't check out: ${check.reason}`,
        });
        return { ok: false, reason: check.reason };
      }
      const now = deps.platform.now();
      const existing = await deps.platform.store.wallet.get();
      if (existing?.contractId !== callback.contractId) {
        await deps.platform.store.wallet.set({
          contractId: callback.contractId,
          network: deps.config.network,
          label: 'Penny wallet',
          createdAt: now,
        });
      }
      // Any older extension key is retired locally: one active key per surface.
      for (const d of await deps.platform.store.devices.list()) {
        if (d.surface === 'extension' && !d.revoked)
          await deps.platform.store.devices.put({ ...d, revoked: true });
      }
      const device: DeviceKey = {
        id: pending.deviceId,
        walletId: callback.contractId,
        contextRuleId: callback.ruleId,
        publicKey: pending.publicKey,
        surface: 'extension',
        label: pending.label,
        capPerPeriod: dailyLimit,
        periodSeconds: PERIOD_SECONDS,
        siteBudgetPerDay: DEFAULTS.siteBudgetPerDay,
        revoked: false,
        createdAt: now,
      };
      await deps.platform.store.devices.put(device);
      await deps.state.set({
        status: 'paired',
        contractId: callback.contractId,
        deviceId: device.id,
      });
      return { ok: true };
    },
  };
}
