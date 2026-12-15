#!/usr/bin/env bash
# Ripple ops setup (idempotent). Region: ap-southeast-2 only (org SCP denies all others).
# X-Ray tracing, DynamoDB PITR, CloudWatch alarms (no actions), CloudWatch dashboard "Ripple".
# Anything denied by the SCP / Free plan is skipped and reported at the end.
set -euo pipefail

export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2 AWS_EC2_METADATA_DISABLED=true AWS_PAGER=""
FN=foryou-api
ROLE=foryou-api-role
TABLE=foryou
SKIPPED=()

step() { echo "==> $*"; }
# Run a command; on failure record it and continue.
soft() {
  local label=$1; shift
  local out
  if out=$("$@" 2>&1); then
    echo "    ok: $label"
  else
    echo "    SKIPPED: $label -> $(echo "$out" | tail -1)"
    SKIPPED+=("$label: $(echo "$out" | tail -1)")
  fi
}

# --- X-Ray active tracing ---------------------------------------------------
step "X-Ray: attach AWSXRayDaemonWriteAccess to $ROLE"
soft "xray-policy" aws iam attach-role-policy --role-name "$ROLE" \
  --policy-arn arn:aws:iam::aws:policy/AWSXRayDaemonWriteAccess

step "X-Ray: TracingConfig Mode=Active on $FN (tracing only; env vars untouched)"
current=$(aws lambda get-function-configuration --function-name "$FN" --query TracingConfig.Mode --output text)
if [ "$current" = "Active" ]; then
  echo "    ok: already Active"
else
  done_ok=0
  for i in 1 2 3 4 5 6 7 8 9 10; do
    aws lambda wait function-updated-v2 --function-name "$FN" 2>/dev/null || true
    if out=$(aws lambda update-function-configuration --function-name "$FN" --tracing-config Mode=Active 2>&1); then
      done_ok=1; break
    elif echo "$out" | grep -q ResourceConflictException; then
      echo "    conflict (update in progress), retry $i"; sleep 5
    else
      SKIPPED+=("xray-tracing: $(echo "$out" | tail -1)"); break
    fi
  done
  if [ $done_ok = 1 ]; then
    aws lambda wait function-updated-v2 --function-name "$FN"
    echo "    ok: tracing Active"
  fi
fi

# --- DynamoDB point-in-time recovery ----------------------------------------
step "DynamoDB PITR on $TABLE"
soft "pitr" aws dynamodb update-continuous-backups --table-name "$TABLE" \
  --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true

# --- CloudWatch alarms (no actions: no emails) --------------------------------
step "CloudWatch alarms"
soft "alarm foryou-api-errors" aws cloudwatch put-metric-alarm \
  --alarm-name foryou-api-errors \
  --alarm-description "Ripple API: any Lambda error in 5 minutes" \
  --namespace AWS/Lambda --metric-name Errors --dimensions Name=FunctionName,Value="$FN" \
  --statistic Sum --period 300 --evaluation-periods 1 --threshold 1 \
  --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching

soft "alarm foryou-api-p95-latency" aws cloudwatch put-metric-alarm \
  --alarm-name foryou-api-p95-latency \
  --alarm-description "Ripple API: p95 Lambda duration above 1 s over 5 minutes" \
  --namespace AWS/Lambda --metric-name Duration --dimensions Name=FunctionName,Value="$FN" \
  --extended-statistic p95 --period 300 --evaluation-periods 1 --threshold 1000 \
  --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching

# --- CloudWatch dashboard ---------------------------------------------------------
step "CloudWatch dashboard Ripple"
R=ap-southeast-2
DASH=$(cat <<JSON
{
  "start": "-PT3H",
  "periodOverride": "inherit",
  "widgets": [
    {"type":"text","x":0,"y":0,"width":24,"height":2,"properties":{"markdown":"## Ripple: For You feed API\nLambda **$FN** · DynamoDB **$TABLE** · X-Ray active tracing · alarms: foryou-api-errors, foryou-api-p95-latency"}},

    {"type":"metric","x":0,"y":2,"width":8,"height":6,"properties":{"title":"Lambda invocations & errors","region":"$R","view":"timeSeries","stat":"Sum","period":60,
      "metrics":[["AWS/Lambda","Invocations","FunctionName","$FN"],[".","Errors",".","."],[".","Throttles",".","."]]}},
    {"type":"metric","x":8,"y":2,"width":8,"height":6,"properties":{"title":"Lambda duration p50 / p95 (ms)","region":"$R","view":"timeSeries","period":60,
      "metrics":[["AWS/Lambda","Duration","FunctionName","$FN",{"stat":"p50","label":"p50"}],["...",{"stat":"p95","label":"p95"}]],
      "annotations":{"horizontal":[{"label":"p95 alarm","value":1000}]}}},
    {"type":"alarm","x":16,"y":2,"width":8,"height":6,"properties":{"title":"Alarms",
      "alarms":["arn:aws:cloudwatch:$R:998423408242:alarm:foryou-api-errors","arn:aws:cloudwatch:$R:998423408242:alarm:foryou-api-p95-latency"]}},

    {"type":"metric","x":0,"y":8,"width":8,"height":6,"properties":{"title":"Requests by route","region":"$R","view":"timeSeries","stat":"Sum","period":60,
      "metrics":[[{"expression":"SEARCH('{Ripple,Route} MetricName=\"Requests\"', 'Sum', 60)","id":"req","label":""}]]}},
    {"type":"metric","x":8,"y":8,"width":8,"height":6,"properties":{"title":"Latency by route, p95 (ms)","region":"$R","view":"timeSeries","period":60,
      "metrics":[[{"expression":"SEARCH('{Ripple,Route} MetricName=\"Latency\"', 'p95', 60)","id":"lat","label":""}]]}},
    {"type":"metric","x":16,"y":8,"width":8,"height":6,"properties":{"title":"API totals: requests, 4xx, 5xx","region":"$R","view":"timeSeries","stat":"Sum","period":60,
      "metrics":[["Ripple","Requests"],[".","Errors4xx"],[".","Errors5xx"],[".","ScheduledRuns","Route","SCHEDULE"]]}},

    {"type":"metric","x":0,"y":14,"width":8,"height":6,"properties":{"title":"Engagement events by type","region":"$R","view":"timeSeries","stat":"Sum","period":60,
      "metrics":[["Ripple","Events","Type","like"],["...","share"],["...","view"],["...","skip"],["...","hide"]]}},
    {"type":"metric","x":8,"y":14,"width":8,"height":6,"properties":{"title":"Cold-start feeds","region":"$R","view":"timeSeries","stat":"Sum","period":60,
      "metrics":[[{"expression":"SEARCH('{Ripple} MetricName=\"ColdStartFeeds\"', 'Sum', 60)","id":"cs","label":""}]]}},
    {"type":"metric","x":16,"y":14,"width":8,"height":6,"properties":{"title":"DynamoDB $TABLE: consumed capacity & throttles","region":"$R","view":"timeSeries","stat":"Sum","period":60,
      "metrics":[["AWS/DynamoDB","ConsumedReadCapacityUnits","TableName","$TABLE"],[".","ConsumedWriteCapacityUnits",".","."],[".","ThrottledRequests",".","."]]}}
  ]
}
JSON
)
soft "dashboard Ripple" aws cloudwatch put-dashboard --dashboard-name Ripple --dashboard-body "$DASH"

echo
echo "Dashboard: https://$R.console.aws.amazon.com/cloudwatch/home?region=$R#dashboards/dashboard/Ripple"
if [ ${#SKIPPED[@]} -gt 0 ]; then
  echo "Skipped / denied:"; printf '  - %s\n' "${SKIPPED[@]}"
else
  echo "All steps applied."
fi
