/**
 * Popup: balance, cap, recent payments, trust toggle, open Penny.
 *
 * Roadmap: R6.07 · Req: S2
 * Status: shell only (R6.01). Balance, cap and pairing arrive with R6.03 and R6.07.
 */
import { TestnetBanner } from '@penny/ui';

export function App() {
  return (
    <div className="w-80 bg-paper text-ink">
      <TestnetBanner />
      <main className="space-y-3 p-4">
        <h1 className="font-serif text-title">Penny</h1>
        <p className="text-fine text-ink-2">
          Not paired yet. Pairing with your Penny wallet arrives in the next build.
        </p>
      </main>
    </div>
  );
}
