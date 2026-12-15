// Lambda function URL (public, not a secret). Set VITE_API_URL in .env.
export const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')

export async function api(method, path, body) {
  let res
  try {
    res = await fetch(API + path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    })
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? 'The server took too long to answer' : 'Network error: check your connection')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`)
  return data
}

// Dwell-time views: fire-and-forget, survives page unload (keepalive). Never touches the feed.
// Resolves to 'ok' | 'unsupported' (404/405: endpoint not deployed) | 'failed'.
export async function sendViewBatch(userId, events) {
  if (!API || !events.length) return 'failed'
  try {
    const res = await fetch(API + '/events/batch', {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, events }),
    })
    if (res.status === 404 || res.status === 405) return 'unsupported'
    return res.ok ? 'ok' : 'failed'
  } catch {
    return 'failed'
  }
}
