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
  /** Origin + path (no query) of the page it is about, so another page in the tab never shows it. */
  page: string;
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

/** Origin and path only: query strings can carry tokens (E18). */
export function pageOf(url: string): string {
  const u = new URL(url);
  return `${u.origin}${u.pathname}`;
}

function noticeFor(e: unknown): Omit<Notice, 'page'> | undefined {
  if (!(e instanceof PennyError))
    return {
      tone: 'error',
      message: 'Something went wrong. Check Recent payments before you try again.',
    };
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
      return { tone: 'error', message: 'Payment expired. Reload the page to try again.' };
    case 'PRICE_CHANGED':
      return {
        tone: 'error',
        message:
          'The site refused your payment and asks a different price now. It could still take the first payment for up to 2 minutes, so Penny stopped. Check Recent payments before you try again.',
      };
    default:
      return { tone: 'error', message: `Something went wrong: ${e.message}` };
  }
}

export function createPaywall(deps: PaywallDeps) {
  const recent = new Map<string, number>();

  return {
    async on402(details: { tabId: number; url: string; method: string }): Promise<void> {
      if (details.tabId < 0) return;
      const page = pageOf(details.url);
      if (details.method.toUpperCase() !== 'GET') {
        await deps.notify(details.tabId, {
          page,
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
        // Nothing was tried: after connecting, a reload must work at once.
        recent.delete(key);
        await deps.notify(details.tabId, {
          page,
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
        // Refused before anything was signed, and the notice says to reload: let the reload through.
        if (e instanceof PennyError && e.code === 'EXPIRED') recent.delete(key);
        const notice = noticeFor(e);
        await deps.notify(details.tabId, notice === undefined ? undefined : { page, ...notice });
      } finally {
        deps.transport.release(url);
        deps.changed();
      }
    },
  };
}
