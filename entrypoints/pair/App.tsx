/**
 * Pairing window: shows this extension's 6-character code next to the PWA tab, so the user can check the
 * PWA shows the same code before approving with the passkey. Updates itself when the worker records the
 * result.
 *
 * Roadmap: R6.03 · Req: L2
 */
import { formatUsdc, pairingCode, parseAmount } from '@penny/core';
import { PairingCode, TestnetBanner } from '@penny/ui';
import { browser } from 'wxt/browser';
import { PAIRING_KEY, pairingState } from '../../src/messages.js';
import { useLoad } from '../../src/use-load.js';

export function App() {
  const state = useLoad('pairing', async () => {
    const parsed = pairingState.safeParse(
      (await browser.storage.local.get(PAIRING_KEY))[PAIRING_KEY],
    );
    if (!parsed.success) return undefined;
    const s = parsed.data;
    return s.status === 'waiting' ? { ...s, code: await pairingCode(s.publicKey) } : s;
  });
  const s = state.state === 'ok' ? state.data : undefined;

  return (
    <div className="min-h-dvh bg-paper text-ink">
      <TestnetBanner />
      <main className="space-y-5 p-6">
        <h1 className="font-display text-title">Connect Penny</h1>
        {s?.status === 'waiting' && (
          <>
            <p className="text-ink-2">
              In the Penny tab, check it shows this same code, then approve with your passkey. The
              extension gets a daily limit of {formatUsdc(parseAmount(s.capUsdc))} USDC, enforced
              on-chain.
            </p>
            <PairingCode code={s.code} label="Code on this extension" />
            <p className="text-fine text-ink-3">Waiting for your wallet…</p>
          </>
        )}
        {s?.status === 'paired' && (
          <div role="status" className="card space-y-2 p-5">
            <p className="font-medium">Connected. Penny checked the new key on-chain.</p>
            <p className="text-fine text-ink-2">
              You can close this window. Paid pages now open through Penny.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => window.close()}>
              Done
            </button>
          </div>
        )}
        {s?.status === 'failed' && (
          <p role="alert" className="notice bg-danger-wash text-danger">
            {s.reason}
          </p>
        )}
        {s === undefined && state.state !== 'loading' && (
          <p className="text-ink-2">
            Nothing to connect. Start from the Penny button in the toolbar.
          </p>
        )}
      </main>
    </div>
  );
}
