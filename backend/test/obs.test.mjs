import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withObservability, emitMetric } from '../obs.mjs'

function capture(fn) {
  const lines = []
  const orig = console.log
  console.log = (s) => lines.push(String(s))
  return Promise.resolve()
    .then(fn)
    .then((v) => ({ v, lines }), (e) => ({ e, lines }))
    .finally(() => { console.log = orig })
}

const http = (method, path, extra = {}) => ({ rawPath: path, requestContext: { http: { method } }, ...extra })
const emfLines = (lines) => lines.map((l) => JSON.parse(l)).filter((o) => o._aws)
const logLines = (lines) => lines.map((l) => JSON.parse(l)).filter((o) => !o._aws)

test('200 passes through unchanged and emits valid EMF + one log line', async () => {
  const res = { statusCode: 200, headers: { a: 'b' }, body: '{"ok":true}' }
  const h = withObservability(async () => res)
  const { v, lines } = await capture(() => h(http('GET', '/feed', { queryStringParameters: { userId: 'alice' } })))
  assert.equal(v, res)
  assert.deepEqual(v, { statusCode: 200, headers: { a: 'b' }, body: '{"ok":true}' })
  const [m] = emfLines(lines)
  assert.ok(m._aws.CloudWatchMetrics)
  assert.equal(m._aws.CloudWatchMetrics[0].Namespace, 'Ripple')
  assert.deepEqual(m._aws.CloudWatchMetrics[0].Dimensions, [['Route'], []])
  assert.equal(m.Route, 'GET /feed')
  assert.equal(m.Requests, 1)
  assert.equal(m.Errors4xx, 0)
  assert.equal(m.Errors5xx, 0)
  assert.equal(typeof m.Latency, 'number')
  const logs = logLines(lines)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].route, 'GET /feed')
  assert.equal(logs[0].status, 200)
  assert.equal(typeof logs[0].coldStart, 'boolean')
  assert.match(logs[0].userIdHash, /^[0-9a-f]{10}$/)
  assert.ok(!lines.join('').includes('alice'), 'raw userId must never be logged')
})

test('400 passes through unchanged and counts Errors4xx', async () => {
  const res = { statusCode: 400, body: '{"error":"bad"}' }
  const h = withObservability(async () => res)
  const { v, lines } = await capture(() => h(http('POST', '/events', { body: JSON.stringify({ userId: 'bob' }) })))
  assert.equal(v, res)
  const [m] = emfLines(lines)
  assert.equal(m.Route, 'POST /events')
  assert.equal(m.Errors4xx, 1)
  assert.equal(m.Errors5xx, 0)
  assert.equal(logLines(lines)[0].level, 'warn')
})

test('thrown error is rethrown unchanged and counts Errors5xx', async () => {
  const boom = new Error('boom')
  const h = withObservability(async () => { throw boom })
  const { e, lines } = await capture(() => h(http('GET', '/trending')))
  assert.equal(e, boom)
  const [m] = emfLines(lines)
  assert.equal(m.Errors5xx, 1)
  assert.equal(logLines(lines)[0].level, 'error')
})

test('scheduled events log SCHEDULE and emit ScheduledRuns', async () => {
  const h = withObservability(async () => ({ ok: true }))
  const { v, lines } = await capture(() => h({ source: 'aws.events', 'detail-type': 'Scheduled Event' }))
  assert.deepEqual(v, { ok: true })
  assert.equal(logLines(lines)[0].route, 'SCHEDULE')
  assert.equal(emfLines(lines)[0].ScheduledRuns, 1)
})

test('emitMetric writes EMF with custom dimensions', async () => {
  const { lines } = await capture(() => emitMetric('Events', 1, 'Count', { Type: 'like' }))
  const [m] = emfLines(lines)
  assert.equal(m.Type, 'like')
  assert.equal(m.Events, 1)
  assert.deepEqual(m._aws.CloudWatchMetrics[0].Dimensions, [['Type']])
  assert.deepEqual(m._aws.CloudWatchMetrics[0].Metrics, [{ Name: 'Events', Unit: 'Count' }])
})

test('garbage events never break the handler', async () => {
  const h = withObservability(async () => 'x')
  const { v } = await capture(() => h(http('POST', '/events', { body: '{not json' })))
  assert.equal(v, 'x')
  const { v: v2 } = await capture(() => h(undefined))
  assert.equal(v2, 'x')
})
