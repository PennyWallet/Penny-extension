/**
 * Loads data for an extension page and reloads it when the worker says something changed (a payment, a
 * pairing) or extension storage changes, so the popup reflects a payment within a moment (R6.07).
 *
 * Roadmap: R6.07
 */
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';

export type Loaded<T> =
  { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; error: unknown };

/** `key` names what is loaded: a new key loads again, as does any change signal. */
export function useLoad<T>(key: string, load: () => Promise<T>): Loaded<T> & { reload(): void } {
  const [tick, setTick] = useState(0);
  const [value, setValue] = useState<Loaded<T>>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setValue({ state: 'ok', data }),
      (error: unknown) => live && setValue({ state: 'error', error }),
    );
    return () => {
      live = false;
    };
  }, [tick, key]);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    const onMessage = (m: unknown) => {
      if (typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'penny/changed')
        bump();
    };
    browser.runtime.onMessage.addListener(onMessage);
    browser.storage.onChanged.addListener(bump);
    return () => {
      browser.runtime.onMessage.removeListener(onMessage);
      browser.storage.onChanged.removeListener(bump);
    };
  }, []);
  return { ...value, reload: () => setTick((t) => t + 1) };
}
