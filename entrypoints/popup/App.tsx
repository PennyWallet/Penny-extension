/**
 * Popup: what this extension can spend and what it spent. Balance, today's on-chain limit, recent payments,
 * trust for the current site, a notice for this tab (e.g. a POST 402), "Let Penny pay on this site" for sites
 * outside the demo, and "Open Penny". Not paired: "Connect to your Penny wallet". Revoked from the PWA:
 * says so (R7.01).
 *
 * Roadmap: R6.07, R7.01 · Req: S2, L4
 */
import { DEFAULTS, formatUsdc, type DeviceKey, type SiteRule } from '@penny/core';
import { CapMeter, Money, ReceiptRow, TestnetBanner } from '@penny/ui';
import { useState } from 'react';
import { browser } from 'wxt/browser';
import { loadConfig } from '../../src/config.js';
import { explorerTx } from '../../src/lib/explorer.js';
import { timeAgo } from '../../src/lib/time.js';
import { NOTICE_KEY, PAIRING_KEY, pairingState, type PairingState } from '../../src/messages.js';
import { getReader } from '../../src/reader.js';
import { useLoad } from '../../src/use-load.js';
import { pageOf, type Notice } from '../../src/worker/paywall.js';

const loaded = loadConfig();

export function App() {
  return (
    <div className="w-[22rem] bg-paper text-ink">
      <TestnetBanner />
      <main className="space-y-4 p-4">
        <header className="flex items-center gap-2">
          <img src="/penny-mark.svg" alt="" className="size-6" />
          <h1 className="font-display text-lead">Penny</h1>
        </header>
        {loaded.ok ? (
          <Body />
        ) : (
          <p className="notice text-fine text-danger">
            Penny isn't configured. Run `pnpm run setup` and rebuild.
          </p>
        )}
      </main>
    </div>
  );
}

interface TabInfo {
  id: number;
  origin?: string;
  notice?: Notice;
  access: boolean;
}

async function currentTab(): Promise<TabInfo | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return undefined;
  const key = `${NOTICE_KEY}:${tab.id}`;
  const stored = (await browser.storage.session.get(key))[key] as Notice | undefined;
  let origin: string | undefined;
  let notice: Notice | undefined;
  try {
    const u = new URL(tab.url ?? '');
    if (u.protocol === 'http:' || u.protocol === 'https:') origin = u.origin;
    // The tab may have moved on since: only show a notice about the page it is on.
    if (stored?.page === pageOf(u.href)) notice = stored;
  } catch {
    origin = undefined;
  }
  const access =
    origin === undefined ? false : await browser.permissions.contains({ origins: [`${origin}/*`] });
  return {
    id: tab.id,
    ...(origin === undefined ? {} : { origin }),
    ...(notice === undefined ? {} : { notice }),
    access,
  };
}

function Body() {
  if (!loaded.ok) return null;
  const config = loaded.config;
  const { penny, platform } = getReader(config);
  const state = useLoad('state', async () => {
    const [wallet, devices, pairingRaw, tab] = await Promise.all([
      platform.store.wallet.get(),
      platform.store.devices.list(),
      browser.storage.local.get(PAIRING_KEY),
      currentTab(),
    ]);
    const pairing = pairingState.safeParse(pairingRaw[PAIRING_KEY]);
    const ext = devices.filter((d) => d.surface === 'extension');
    return {
      wallet,
      device: ext.find((d) => !d.revoked),
      wasRevoked: ext.length > 0 && ext.every((d) => d.revoked),
      pairing: pairing.success ? pairing.data : undefined,
      tab,
    };
  });

  if (state.state === 'loading') return <p className="text-fine text-ink-3">Loading…</p>;
  if (state.state === 'error')
    return <p className="notice text-fine text-danger">Could not read Penny's data.</p>;
  const { wallet, device, wasRevoked, pairing, tab } = state.data;

  return (
    <>
      {tab?.notice !== undefined && (
        <p
          role="status"
          className={`notice text-fine ${tab.notice.tone === 'error' ? 'bg-danger-wash text-danger' : 'bg-paper-sunk text-ink-2'}`}
        >
          {tab.notice.message}
        </p>
      )}
      {wallet === undefined || device === undefined ? (
        <Connect pairing={pairing} wasRevoked={wasRevoked} />
      ) : (
        <Paired
          contractId={wallet.contractId}
          device={device}
          penny={penny}
          platform={platform}
          tab={tab}
        />
      )}
      <a
        href={config.pwaOrigin}
        target="_blank"
        rel="noreferrer"
        className="btn btn-quiet w-full no-underline"
      >
        Open Penny
      </a>
    </>
  );
}

function Connect({
  pairing,
  wasRevoked,
}: {
  pairing: PairingState | undefined;
  wasRevoked: boolean;
}) {
  const [error, setError] = useState<string>();
  const start = async () => {
    setError(undefined);
    const r = (await browser.runtime.sendMessage({ type: 'pair/start' })) as
      { ok: boolean; message?: string } | undefined;
    if (r?.ok !== true) setError(r?.message ?? 'Could not start pairing');
  };
  if (pairing?.status === 'waiting') {
    return (
      <div className="card space-y-3 p-4">
        <p className="font-medium">Waiting for your wallet…</p>
        <p className="text-fine text-ink-2">Approve the code in the Penny tab, then come back.</p>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => void browser.runtime.sendMessage({ type: 'pair/cancel' })}
        >
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="card space-y-3 p-4">
      {wasRevoked ? (
        <>
          <p className="font-medium">This extension was disconnected.</p>
          <p className="text-fine text-ink-2">
            Its key was revoked from your wallet, so it can't pay. Connect it again to get a new
            key.
          </p>
        </>
      ) : (
        <>
          <p className="font-medium">Not connected yet.</p>
          <p className="text-fine text-ink-2">
            The extension gets its own key with a daily limit of{' '}
            {formatUsdc(DEFAULTS.extensionCapPerDay)} USDC, enforced by your wallet on-chain. Your
            passkey confirms it in Penny.
          </p>
        </>
      )}
      {pairing?.status === 'failed' && (
        <p role="alert" className="notice text-fine bg-danger-wash text-danger">
          {pairing.reason}
        </p>
      )}
      {error !== undefined && (
        <p role="alert" className="notice text-fine bg-danger-wash text-danger">
          {error}
        </p>
      )}
      <button type="button" className="btn btn-primary w-full" onClick={() => void start()}>
        Connect to your Penny wallet
      </button>
    </div>
  );
}

function Paired({
  contractId,
  device,
  penny,
  platform,
  tab,
}: {
  contractId: string;
  device: DeviceKey;
  penny: ReturnType<typeof getReader>['penny'];
  platform: ReturnType<typeof getReader>['platform'];
  tab: TabInfo | undefined;
}) {
  const money = useLoad(`money ${device.id}`, async () => {
    penny.wallet.invalidate();
    const [balance, usage, receipts] = await Promise.all([
      penny.wallet.balance(contractId),
      penny.wallet.capUsage(device),
      platform.store.receipts.list({ limit: 4 }),
    ]);
    return { balance, usage, receipts };
  });
  const site = useLoad(`site ${tab?.origin ?? ''}`, async () =>
    tab?.origin === undefined
      ? undefined
      : ((await platform.store.siteRules.get(tab.origin)) ?? null),
  );
  const now = Date.now();
  const trusted =
    site.state === 'ok' &&
    site.data != null &&
    site.data.trusted &&
    (site.data.trustedUntil ?? 0) > now;

  const setTrust = async (on: boolean) => {
    if (tab?.origin === undefined) return;
    const rule: SiteRule = (site.state === 'ok' && site.data) || {
      origin: tab.origin,
      trusted: false,
      rejectCount: 0,
      updatedAt: now,
    };
    await platform.store.siteRules.put(
      on
        ? { ...rule, trusted: true, trustedUntil: now + DEFAULTS.trustDurationMs, updatedAt: now }
        : { origin: rule.origin, trusted: false, rejectCount: 0, updatedAt: now },
    );
    site.reload();
  };
  const grant = async () => {
    if (tab?.origin === undefined) return;
    await browser.permissions.request({ origins: [`${tab.origin}/*`] });
    window.close();
  };

  return (
    <>
      <section className="card space-y-3 p-4">
        <p className="label">Balance</p>
        {money.state === 'ok' ? (
          <Money
            value={formatUsdc(money.data.balance)}
            className="figure text-[2rem] leading-none"
          />
        ) : (
          <p className="text-fine text-ink-3">
            {money.state === 'error' ? 'Could not read the balance.' : 'Reading…'}
          </p>
        )}
        {money.state === 'ok' && (
          <CapMeter
            label="This extension"
            spent={money.data.usage.spent}
            cap={device.capPerPeriod}
            spentLabel={formatUsdc(money.data.usage.spent)}
            capLabel={formatUsdc(device.capPerPeriod)}
            estimated={money.data.usage.estimated}
          />
        )}
      </section>

      {tab?.origin !== undefined && (
        <section className="card space-y-2 p-4">
          <p className="label">This site</p>
          <p className="truncate font-medium">{new URL(tab.origin).host}</p>
          {tab.access ? (
            <label className="flex min-h-10 items-center gap-3 text-fine">
              <input
                type="checkbox"
                checked={trusted}
                onChange={(e) => void setTrust(e.target.checked)}
                className="size-4 accent-accent"
              />
              Trust this site: pay up to {formatUsdc(DEFAULTS.autoPayLimit)} USDC without asking (30
              days)
            </label>
          ) : (
            <button type="button" className="btn btn-secondary w-full" onClick={() => void grant()}>
              Let Penny pay on this site
            </button>
          )}
        </section>
      )}

      {money.state === 'ok' && money.data.receipts.length > 0 && (
        <section className="card px-4">
          <p className="label pt-3">Recent payments</p>
          {money.data.receipts.map((r) => (
            <ReceiptRow
              key={r.id}
              receipt={r}
              amountLabel={formatUsdc(r.amount)}
              explorerTxUrl={explorerTx}
              when={timeAgo(r.createdAt, now)}
            />
          ))}
        </section>
      )}
    </>
  );
}
