# Ripple operations (AWS, ap-southeast-2)

Everything below is created by `ops/setup.sh` (idempotent; re-run any time, from `foryou/`).

## What exists

- **CloudWatch dashboard `Ripple`**: https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#dashboards/dashboard/Ripple
  - Lambda `foryou-api`: invocations, errors, throttles, duration p50/p95 (with the 1 s alarm line)
  - Alarm status widget
  - `Ripple` namespace (EMF from `backend/obs.mjs`): requests by route, latency p95 by route, totals (Requests, Errors4xx, Errors5xx, ScheduledRuns)
  - Engagement events by type (like, share, view, skip, hide), cold-start feeds
  - DynamoDB `foryou`: consumed read/write capacity, throttled requests
- **CloudWatch alarms** (no actions, so no emails): `foryou-api-errors` (Errors Sum >= 1 over 5 min),
  `foryou-api-p95-latency` (Duration p95 > 1000 ms over 5 min)
- **X-Ray active tracing** on `foryou-api`; role `foryou-api-role` has `AWSXRayDaemonWriteAccess`
- **DynamoDB point-in-time recovery** enabled on `foryou`

## Commands

```bash
./ops/setup.sh                                                     # apply / re-apply everything
node --test backend/test/obs.test.mjs                              # unit tests for the wrapper
aws cloudwatch get-dashboard --dashboard-name Ripple --query DashboardName
aws cloudwatch describe-alarms --alarm-names foryou-api-errors foryou-api-p95-latency \
  --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
aws lambda get-function-configuration --function-name foryou-api --query TracingConfig
aws dynamodb describe-continuous-backups --table-name foryou \
  --query ContinuousBackupsDescription.PointInTimeRecoveryDescription.PointInTimeRecoveryStatus
aws logs tail /aws/lambda/foryou-api --since 10m --filter-pattern '{ $.route = "*" }'   # structured request logs
```

## Wiring `withObservability` into `index.mjs`

Import the wrapper and wrap the existing handler body:
`import { withObservability, emitMetric } from './obs.mjs'`, then
`export const handler = withObservability(async (event) => { ...existing body... })`.
The wrapper times every call, writes one JSON log line per HTTP request (`route` such as `GET /feed`, `status`, `ms`,
`coldStart`, and a 10-character SHA-1 `userIdHash`, never the raw id), and emits EMF metrics (Latency, Requests,
Errors4xx, Errors5xx by Route plus an aggregate). Scheduled EventBridge runs log `route: "SCHEDULE"` and emit
`ScheduledRuns`. It never changes the response and rethrows inner errors after counting them as 5xx. For domain
metrics, call `emitMetric('Events', 1, 'Count', { Type: type })` after a non-duplicate event is recorded, and
`emitMetric('ColdStartFeeds', 1)` when a feed is served to a user with no history; both already have dashboard widgets.
`obs.mjs` uses only `node:crypto`, so `kit/deploy-lambda.sh` packages it with the rest of `backend/`.
