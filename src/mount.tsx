/**
 * Mounts one extension page with the shared design system (docs/design.md: tokens live in @penny/ui).
 *
 * Roadmap: R6.01
 */
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

export function mount(node: ReactNode): void {
  const root = document.getElementById('root');
  if (root === null) throw new Error('Missing #root');
  createRoot(root).render(<StrictMode>{node}</StrictMode>);
}
