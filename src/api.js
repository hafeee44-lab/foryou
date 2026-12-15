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
