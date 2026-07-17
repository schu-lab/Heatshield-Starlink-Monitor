// Redaction for anything leaving the machine — today the debug bundle, which
// exists to be pasted into a bug report. The on-screen panel keeps showing real
// values; only copied output is scrubbed.

// Router hardware IDs appear both as values ("connectedRouters": ["Router-01…"])
// and inside flattened flag keys ("status…downstreamRouters.Router-01….role"),
// so keys are rewritten as well as strings.
const ROUTER_ID = /Router-[0-9A-Za-z]{6,}/g
const ROUTER_ID_PLACEHOLDER = 'Router-<id>'

export function scrubIdentifiers<T>(value: T): T {
  if (typeof value === 'string') return value.replace(ROUTER_ID, ROUTER_ID_PLACEHOLDER) as T
  if (Array.isArray(value)) return value.map((item) => scrubIdentifiers(item)) as T
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key.replace(ROUTER_ID, ROUTER_ID_PLACEHOLDER),
        scrubIdentifiers(item)
      ])
    ) as T
  }
  return value
}

// C:\Users\alice\AppData\… → C:\Users\<user>\AppData\…, and the POSIX equivalents.
export function scrubHome(value: string): string {
  return value
    .replace(/([A-Za-z]:\\Users\\)[^\\]+/i, '$1<user>')
    .replace(/(\/(?:home|Users)\/)[^/]+/i, '$1<user>')
}
