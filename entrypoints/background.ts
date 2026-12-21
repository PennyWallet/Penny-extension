/**
 * Background worker: owns core, device key and store; GET main_frame 402 detection; single-use DNR rule + reload; reconcile in-flight receipts on startup.
 *
 * Roadmap: R6.02, R6.04, R6.06 · Req: S2, PAY8 · Design: FLOW.md §3.3
 * Status: empty worker (R6.01). Detection, payment and reconcile arrive with R6.02–R6.06.
 */
import { defineBackground } from 'wxt/utils/define-background';

export default defineBackground(() => {});
