/**
 * WXT config + manifest: minimal permissions, externally_connectable (PWA origin), fixed key, incognito not_allowed. Editing permissions needs the user's OK.
 *
 * Roadmap: R6.01 · Req: S5 · Design: ARCHITECTURE.md §8.2
 * Status: scaffold stub. Implement per ROADMAP.md, then update ROADMAP.md.
 */

// Planned manifest fields (finalize in R6.01):
// permissions: ['storage', 'webRequest', 'declarativeNetRequest', 'tabs', 'windows']
// host_permissions: decided in R6.01 (as narrow as possible)
// externally_connectable: { matches: ['http://localhost:5173/*'] }
// incognito: 'not_allowed'
// key: <fixed public key so EXTENSION_ID is stable>
export {};
