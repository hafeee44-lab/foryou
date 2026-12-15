// Observability wrapper for the Ripple Lambda: one structured JSON log line per request plus
// CloudWatch Embedded Metric Format (EMF) metrics in the "Ripple" namespace.
// Pure Node built-ins. Never throws and never changes the inner handler's response.
import { createHash } from 'node:crypto'

const NAMESPACE = 'Ripple'
let coldStart = true

function hashId(id) {
  return createHash('sha1').update(String(id)).digest('hex').slice(0, 10)
}

function emf(metrics, dims = {}, dimSets = [Object.keys(dims)], extra = {}) {
  const line = {
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [{
        Namespace: NAMESPACE,
        Dimensions: dimSets,
        Metrics: metrics.map(([name, , unit]) => ({ Name: name, Unit: unit })),
      }],
    },
    ...extra,
    ...dims,
  }
  for (const [name, value] of metrics) line[name] = value
  console.log(JSON.stringify(line))
}

// Domain metric for the lead, e.g. emitMetric('Events', 1, 'Count', { Type: 'like' }).
export function emitMetric(name, value, unit = 'Count', dims = {}) {
  try {
    emf([[name, Number(value) || 0, unit]], dims)
  } catch { /* metrics must never break the request */ }
}

function routeOf(event) {
  const method = event?.requestContext?.http?.method || 'UNKNOWN'
  const seg = String(event?.rawPath || '/').split('/').filter(Boolean)[0]
  return `${method} /${seg || ''}`
}

function userIdOf(event) {
  try {
    const q = event?.queryStringParameters?.userId
    if (q) return q
    const raw = event?.body
    if (raw) {
      const text = event.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw
      const b = JSON.parse(text)
      if (b && typeof b === 'object' && b.userId) return b.userId
    }
    const parts = String(event?.rawPath || '').split('/').filter(Boolean)
    if (parts[0] === 'users' && parts[1]) return decodeURIComponent(parts[1])
  } catch { /* unparseable body: no user id */ }
  return null
}

function isScheduled(event) {
  return event?.source === 'aws.events' || event?.['detail-type'] === 'Scheduled Event'
}

function record(event, status, ms, wasCold, error) {
  try {
    if (isScheduled(event)) {
      const log = { level: error ? 'error' : 'info', route: 'SCHEDULE', ms, coldStart: wasCold }
      if (error) log.error = String(error?.message || error)
      console.log(JSON.stringify(log))
      const metrics = [['ScheduledRuns', 1, 'Count'], ['Latency', ms, 'Milliseconds']]
      if (error) metrics.push(['Errors5xx', 1, 'Count'])
      emf(metrics, { Route: 'SCHEDULE' }, [['Route'], []])
      return
    }
    const route = routeOf(event)
    const uid = userIdOf(event)
    const log = {
      level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
      route, status, ms, coldStart: wasCold,
    }
    if (uid) log.userIdHash = hashId(uid)
    if (error) log.error = String(error?.message || error)
    console.log(JSON.stringify(log))
    emf([
      ['Latency', ms, 'Milliseconds'],
      ['Requests', 1, 'Count'],
      ['Errors4xx', status >= 400 && status < 500 ? 1 : 0, 'Count'],
      ['Errors5xx', status >= 500 ? 1 : 0, 'Count'],
    ], { Route: route }, [['Route'], []])
  } catch { /* observability must never break the request */ }
}

export function withObservability(handler) {
  return async (event, context) => {
    const wasCold = coldStart
    coldStart = false
    const start = Date.now()
    let res
    try {
      res = await handler(event, context)
    } catch (err) {
      record(event, 500, Date.now() - start, wasCold, err)
      throw err
    }
    const status = Number(res?.statusCode) || 200
    record(event, status, Date.now() - start, wasCold)
    return res
  }
}
