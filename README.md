# penny-extension

The Chrome extension of [Penny](https://github.com/PennyWallet/Penny), a wallet that pays HTTP 402 Payment Required requests (x402 and MPP) in USDC on Stellar testnet. Open a paid page, approve the price, and the tab reloads with the content.

It isn't in the Chrome Web Store. For the live site, download the [ready-made ZIP](https://github.com/PennyWallet/Penny/releases/tag/extension-testnet) and follow the steps there, or build it yourself as below.

## Try it

In the hub (set up as below):

| For           | Build                                       | Load this folder                         |
| ------------- | ------------------------------------------- | ---------------------------------------- |
| The live site | `pnpm --filter @penny/extension build:live` | `apps/extension/.output/chrome-mv3-live` |
| `pnpm demo`   | Built by `pnpm demo`                        | `apps/extension/.output/chrome-mv3`      |

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick the folder.
2. Click the Penny icon, then **Connect to your Penny wallet**. Check that both codes match, and approve with your passkey in the web app.
3. Open a paid article in the shops.

## What it does and doesn't do

- It asks before paying. On a site you trust, up to 0.10 USDC goes through on its own. A site can't take more than 1 USDC a day. These are checks in the extension.
- It has its own key, which can spend up to 5 USDC a day. That limit is enforced on-chain. It never sees your passkey.
- It sees only the demo shops until you choose **Let Penny pay on this site** on another site.
- It pays only for normal page loads (GET), and only for the page itself. Forms, images and requests inside a page aren't paid, because repeating them could submit something twice.
- It's off in incognito.

| Folder                                 | Job                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `entrypoints/background.ts`            | Watches for 402s, holds the key, pays                                    |
| `entrypoints/approve`, `pair`, `popup` | The approval window, pairing window and popup                            |
| `wxt.config.ts`                        | Permissions. Each one was approved by the owner; ask before changing any |

## Working on it

This repo is a git submodule of the hub, mounted at `apps/extension/`. It can't be built on its own: it needs the hub's workspace, lockfile and settings.

```bash
git clone --recurse-submodules https://github.com/PennyWallet/Penny.git
cd Penny
pnpm install
pnpm run setup   # testnet accounts and .env, a minute or two
pnpm demo        # shops on :8787, web app on :5173, and the extension build
```

Tests: `pnpm --filter @penny/extension test`.

Before you open a pull request, run `pnpm typecheck && pnpm lint && pnpm test` in the hub. Commit messages here must name a [roadmap](https://github.com/PennyWallet/Penny/blob/main/ROADMAP.md) task ID, such as `R6.03`. The rules for people and AI agents are in the hub: [CONTRIBUTING](https://github.com/PennyWallet/Penny/blob/main/CONTRIBUTING.md), [AGENTS](https://github.com/PennyWallet/Penny/blob/main/AGENTS.md) and [Constraints](https://github.com/PennyWallet/Penny/blob/main/Constraints.md).

Penny is testnet only and unaudited. Never commit secrets.

## Licence

MIT, see [LICENSE](LICENSE).
