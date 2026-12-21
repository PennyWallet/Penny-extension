/**
 * Page-load 402s (R6.04): the worker sees a main-frame response with status 402 on a site Penny may access.
 * GET only (CH8: replaying a POST could submit a form twice). The page is re-fetched in the background to read
 * the full 402, then core's pipeline decides, asks if needed, signs once, and the tab transport reloads the tab
 * with the payment. Each tab + URL is handled once at a time, and not again for a minute after, so a page that
 * keeps answering 402 can't start a loop of payments.
 *
 * Roadmap: R6.04 · Req: S2, PAY1, CH8
 */
import { PennyError, type Approver, type Penny } from '@penny/core';
import { withoutHash } from './tab-transport.js';

export const COOLDOWN_MS = 60_000;

export interface Notice {
  tone: 'info' | 'error';
  message: string;
}

export interface PaywallDeps {
  penny: () => Promise<Pick<Penny, 'fetch'> | undefined>;
  approver: Approver;
  transport: { expect(url: string, tabId: number): void; release(url: string): void };
  notify(tabId: number, notice: Notice | undefined): Promise<void>;
  changed(): void;
  now(): number;
}

const QUIET = new Set(['USER_REJECTED']);

function noticeFor(e: unknown): Notice | undefined {
  if (!(e instanceof PennyError))
    return { tone: 'error', message: 'Something went wrong. Nothing was paid.' };
  if (QUIET.has(e.code)) return undefined;
  switch (e.code) {
    case 'DEVICE_REVOKED':
      return {
        tone: 'error',
        message: 'This extension was disconnected from your wallet. Connect it again to pay.',
      };
    case 'INSUFFICIENT_FUNDS':
      return { tone: 'error', message: 'Not enough money. Nothing was paid.' };
    case 'OVER_CAP':
    case 'SITE_BUDGET_EXCEEDED':
      return { tone: 'error', message: 'Limit reached. Nothing was paid.' };
    case 'SITE_MUTED':
      return {
        tone: 'info',
        message: 'You declined this site 3 times, so Penny stopped asking for an hour.',
      };
    case 'UNSUPPORTED_PROTOCOL':
    case 'NO_COMPATIBLE_OPTION':
    case 'UNSUPPORTED_ASSET':
    case 'WRONG_NETWORK':
      return { tone: 'error', message: "This site can't be paid with Penny." };
    case 'EXPIRED':
    case 'PRICE_CHANGED':
      return { tone: 'error', message: 'Payment expired. Reload the page to try again.' };
    default:
      return { tone: 'error', message: `Something went wrong: ${e.message}` };
  }
}

export function createPaywall(deps: PaywallDeps) {
  const recent = new Map<string, number>();

  return {
    async on402(details: { tabId: number; url: string; method: string }): Promise<void> {
      if (details.tabId < 0) return;
      if (details.method.toUpperCase() !== 'GET') {
        await deps.notify(details.tabId, {
          tone: 'info',
          message:
            "This site needs in-page payments, which aren't supported yet. Nothing was paid.",
        });
        return;
      }
      const url = withoutHash(details.url);
      const key = `${details.tabId} ${url}`;
      const last = recent.get(key);
      if (last !== undefined && deps.now() - last < COOLDOWN_MS) return;
      recent.set(key, deps.now());

      const penny = await deps.penny();
      if (penny === undefined) {
        await deps.notify(details.tabId, {
          tone: 'info',
          message: 'This page costs money. Connect Penny to pay it.',
        });
        return;
      }
      deps.transport.expect(url, details.tabId);
      try {
        await penny.fetch(
          url,
          { method: 'GET' },
          { approver: deps.approver, surface: 'extension', getOnly: true },
        );
        await deps.notify(details.tabId, undefined);
      } catch (e) {
        await deps.notify(details.tabId, noticeFor(e));
      } finally {
        deps.transport.release(url);
        deps.changed();
      }
    },
  };
}
