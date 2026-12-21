/**
 * Every message between the extension's pages, the worker and the PWA, checked with zod at the boundary.
 * Amounts cross as AmountStr (bigint can't be messaged).
 *
 * Roadmap: R6.02, R6.03, R6.05
 */
import { z } from 'zod';

/** PWA → worker, through externally_connectable (pairing callback, ARCHITECTURE.md §6.7). */
export const pairedMessage = z.object({
  type: z.literal('penny/paired'),
  // Shape only: core's verifyPairing checks the checksum and the rule on-chain before anything is saved.
  contractId: z.string().regex(/^C[A-Z2-7]{55}$/, 'contractId must be a C-address'),
  ruleId: z.number().int().nonnegative(),
});

/** Popup → worker. */
export const popupMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pair/start') }),
  z.object({ type: z.literal('pair/cancel') }),
]);
export type PopupMessage = z.infer<typeof popupMessage>;

/** Worker → approval window, once its port connects. */
export const approvalPrompt = z.object({
  id: z.string(),
  origin: z.string(),
  displayDomain: z.string(),
  resourceUrl: z.string(),
  description: z.string().optional(),
  payTo: z.string(),
  amount: z.string().regex(/^[0-9]+$/),
  amountLabel: z.string(),
  remainingLabel: z.string().optional(),
  reason: z.string(),
});
export type ApprovalPrompt = z.infer<typeof approvalPrompt>;

/** Approval window → worker. */
export const approvalAnswer = z.discriminatedUnion('approved', [
  z.object({ approved: z.literal(true), trustSite: z.boolean() }),
  z.object({ approved: z.literal(false) }),
]);

/** What pairing looks like right now, kept in storage.local so the popup and the pairing window can show it. */
export const pairingState = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('waiting'),
    deviceId: z.string(),
    publicKey: z.string(),
    label: z.string(),
    capUsdc: z.string(),
    startedAt: z.number(),
  }),
  z.object({ status: z.literal('paired'), contractId: z.string(), deviceId: z.string() }),
  z.object({ status: z.literal('failed'), reason: z.string() }),
]);
export type PairingState = z.infer<typeof pairingState>;

export const PAIRING_KEY = 'pairing';
export const NOTICE_KEY = 'notice';
