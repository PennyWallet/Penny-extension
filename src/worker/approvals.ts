/**
 * The extension's Approver (R6.05): asking means opening approve.html in a small window and waiting for its
 * answer over a runtime port. The open port also keeps the MV3 worker alive while the user decides.
 * - One window per origin (E15): a second ask for a site that already has a window open focuses that window
 *   and refuses the new request without counting it as a rejection.
 * - Closing the window without answering is a "no" (counted, so 3 closes mute the site like 3 cancels).
 *
 * Roadmap: R6.05 · Req: S3, PAY4, E15
 */
import {
  formatUsdc,
  PennyError,
  serializeAmount,
  type ApprovalResult,
  type AskReason,
  type Approver,
  type PaymentRequest,
} from '@penny/core';
import { approvalAnswer, type ApprovalPrompt } from '../messages.js';

export interface PortLike {
  name: string;
  postMessage(message: unknown): void;
  onMessage: { addListener(cb: (message: unknown) => void): void };
  onDisconnect: { addListener(cb: () => void): void };
}

export interface ApprovalDeps {
  /** Opens approve.html#<id>; returns the window ID. */
  openWindow(id: string): Promise<number | undefined>;
  focusWindow(windowId: number): Promise<void>;
  newId(): string;
  /** What this extension may still spend today, for the sheet. The window opens without it if it fails. */
  remaining?(): Promise<string | undefined>;
  /** How long to wait for the window to connect before treating it as closed. */
  connectTimeoutMs?: number;
}

interface Pending {
  prompt: ApprovalPrompt;
  origin: string;
  windowId?: number;
  settle(r: ApprovalResult): void;
  connected: boolean;
}

export const PORT_PREFIX = 'penny-approval:';

const LABEL_WAIT_MS = 1_500;

const REASONS: Record<AskReason, string> = {
  untrusted_site: 'This site is new to you, or you stopped trusting it.',
  over_autopay: 'This is more than your auto-pay limit.',
  rate_limited: 'This site was paid automatically a few seconds ago.',
  price_changed: 'The price changed since you last saw it.',
};

export function createApprovals(deps: ApprovalDeps) {
  const pending = new Map<string, Pending>();

  const approver: Approver = {
    async ask(req: PaymentRequest, decision) {
      const open = [...pending.values()].find((p) => p.origin === req.origin);
      if (open !== undefined) {
        if (open.windowId !== undefined)
          await deps.focusWindow(open.windowId).catch(() => undefined);
        throw new PennyError('USER_REJECTED', 'An approval for this site is already open', {
          requestId: req.id,
        });
      }
      const id = deps.newId();
      const prompt: ApprovalPrompt = {
        id,
        origin: req.origin,
        displayDomain: req.displayDomain,
        resourceUrl: req.resourceUrl,
        ...(req.description === undefined ? {} : { description: req.description }),
        payTo: req.payTo,
        amount: serializeAmount(req.amount),
        amountLabel: formatUsdc(req.amount),
        reason: REASONS[decision.reason],
      };
      return new Promise<ApprovalResult>((resolve, reject) => {
        const entry: Pending = {
          prompt,
          origin: req.origin,
          connected: false,
          settle: (r) => {
            if (!pending.has(id)) return;
            pending.delete(id);
            resolve(r);
          },
        };
        pending.set(id, entry);
        const show = async () => {
          // Extra information only: a slow RPC must not hold up the question.
          const label = await Promise.race([
            deps.remaining?.().catch(() => undefined),
            new Promise<undefined>((r) => setTimeout(() => r(undefined), LABEL_WAIT_MS)),
          ]);
          if (label !== undefined) prompt.remainingLabel = label;
          const w = await deps.openWindow(id);
          if (w !== undefined) entry.windowId = w;
        };
        show().catch((e: unknown) => {
          // The user never saw the question, so this isn't a "no" and mustn't count toward muting the site.
          pending.delete(id);
          reject(
            new PennyError('NETWORK_ERROR', "Penny couldn't open its approval window", {
              requestId: req.id,
              cause: e,
            }),
          );
        });
        setTimeout(() => {
          if (!entry.connected) entry.settle({ approved: false });
        }, deps.connectTimeoutMs ?? 30_000);
      });
    },
  };

  /** Called for every runtime port the approval window opens. */
  function connect(port: PortLike): void {
    if (!port.name.startsWith(PORT_PREFIX)) return;
    const entry = pending.get(port.name.slice(PORT_PREFIX.length));
    if (entry === undefined) {
      port.postMessage({ gone: true });
      return;
    }
    entry.connected = true;
    port.postMessage(entry.prompt);
    port.onMessage.addListener((m) => {
      const answer = approvalAnswer.safeParse(m);
      if (answer.success) entry.settle(answer.data);
    });
    port.onDisconnect.addListener(() => entry.settle({ approved: false }));
  }

  return { approver, connect, openCount: () => pending.size };
}
