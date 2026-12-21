/**
 * Approval window: the shared ApprovalSheet for one payment the worker is asking about. Talks to the worker
 * over a port (keeps it alive while the user decides); closing the window is a "no".
 *
 * Roadmap: R6.05 · Req: S3, PAY4
 */
import type { AskReason } from '@penny/core';
import { ApprovalSheet, TestnetBanner } from '@penny/ui';
import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { approvalPrompt, type ApprovalPrompt } from '../../src/messages.js';
import { PORT_PREFIX } from '../../src/worker/approvals.js';

const REASONS = new Set<string>([
  'untrusted_site',
  'over_autopay',
  'rate_limited',
  'price_changed',
]);

export function App() {
  const [prompt, setPrompt] = useState<ApprovalPrompt | 'gone'>();
  const port = useRef<ReturnType<typeof browser.runtime.connect>>(undefined);

  useEffect(() => {
    const id = window.location.hash.slice(1);
    const p = browser.runtime.connect({ name: `${PORT_PREFIX}${id}` });
    port.current = p;
    p.onMessage.addListener((m: unknown) => {
      const parsed = approvalPrompt.safeParse(m);
      setPrompt(parsed.success ? parsed.data : 'gone');
    });
    return () => p.disconnect();
  }, []);

  const answer = (a: { approved: true; trustSite: boolean } | { approved: false }) => {
    port.current?.postMessage(a);
    window.close();
  };

  return (
    <div className="min-h-dvh bg-paper text-ink">
      <TestnetBanner />
      {prompt === undefined && <p className="p-6 text-fine text-ink-3">Loading…</p>}
      {prompt === 'gone' && (
        <p className="p-6 text-ink-2">
          This payment request has ended. Nothing was paid. You can close this window.
        </p>
      )}
      {prompt !== undefined && prompt !== 'gone' && (
        <ApprovalSheet
          request={{
            displayDomain: prompt.displayDomain,
            origin: prompt.origin,
            payTo: prompt.payTo,
            resourceUrl: prompt.resourceUrl,
            ...(prompt.description === undefined ? {} : { description: prompt.description }),
          }}
          reason={(REASONS.has(prompt.reason) ? prompt.reason : 'untrusted_site') as AskReason}
          amountLabel={prompt.amountLabel}
          {...(prompt.remainingLabel === undefined
            ? {}
            : { remainingLabel: prompt.remainingLabel })}
          onApprove={(trustSite) => answer({ approved: true, trustSite })}
          onReject={() => answer({ approved: false })}
        />
      )}
    </div>
  );
}
