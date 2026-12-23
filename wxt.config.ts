/**
 * WXT config + manifest. Every permission here was approved by the user (Decision.md T24, Constraints.md §1.3). Don't add, widen or swap one without asking again.
 *
 * - storage: settings and in-flight payment state across service-worker restarts.
 * - webRequest (observe only, no blocking): notice a GET main_frame 402.
 * - declarativeNetRequestWithHostAccess: one single-use session rule that adds the payment header to the
 *   reload of that exact URL. Works only where Penny has host access; no install warning.
 * - alarms: removes a leftover header rule if the worker dies before its 30 s cleanup.
 * - activeTab: the address of the tab the user clicks Penny's icon on, so the popup can offer "Let Penny pay on
 *   this site" there. Only that tab, only after the click; no install warning.
 * - host access: the demo merchants only; any other site is granted per site from the popup
 *   (optional_host_permissions), so install shows no "all websites" warning.
 * - externally_connectable: only the PWA may send the pairing result. incognito: not allowed (E19).
 * - key: fixed public key, so the extension ID is stable (efghkpaamaajflddokelkoifbnekblel). It is public by
 *   design; the private half was never kept (we don't pack for a store).
 *
 * Roadmap: R6.01 · Req: S5 · Design: ARCHITECTURE.md §8.2
 */
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'wxt';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { publicEnv } from '../../packages/core/src/config/public-env.js';

const hub = (file: string): string => fileURLToPath(new URL(`../../${file}`, import.meta.url));
const readEnvFile = (file: string): Record<string, string | undefined> =>
  existsSync(hub(file)) ? parseEnv(readFileSync(hub(file), 'utf8')) : {};

export default defineConfig({
  manifestVersion: 3,
  // Public config only (allowlist, T21): .env.example < hub .env < process env, like the PWA.
  vite: () => ({
    plugins: [react(), tailwindcss()],
    define: {
      __PENNY_PUBLIC_ENV__: JSON.stringify(
        publicEnv(readEnvFile('.env.example'), readEnvFile('.env'), process.env),
      ),
    },
  }),
  manifest: {
    name: 'Penny (testnet)',
    description:
      'Pays HTTP 402 pages on Stellar testnet within limits enforced on-chain. Test USDC only.',
    permissions: [
      'storage',
      'webRequest',
      'declarativeNetRequestWithHostAccess',
      'alarms',
      'activeTab',
    ],
    // The demo shops, local and live (D25); every other site is opt-in per site.
    host_permissions: ['http://localhost:8787/*', 'https://penny-shops.vercel.app/*'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    // Only the Penny web app, local and live (D25), may send the pairing result.
    externally_connectable: {
      matches: ['http://localhost:5173/*', 'https://penny-wallet-app.vercel.app/*'],
    },
    incognito: 'not_allowed',
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwyAYEMXmfko0SKT480CY2a4MeeRCkSUq9eR/uJDtnoHHd9SShAg5p5MkL0Ceqz7U+Jubfs/LivhsPz2b5JaG0XJxedxyWqpbqMnlJ4C6P/yizPdmoK6EUX+x5xJVufnMeiEYZNc4YmN+3FlAU9CEuKAV3b1E6usIIZjJl/eyOtc2HGnNHDB9kq612jKu+v098Ix3PZVBGlxgW8HXABNAJDqnA6vC4f9oewfOt2SKvYrgUg0cxUlTL+cCZW5uT1wj0EobKEl9AcBA7y5fkvAvlazjOZ0zJi4r52IG+JECOpLfDOUn0vfyOEf5HWOGAgg2v5HRR2reKtBxtNIn3PWTpwIDAQAB',
  },
});
