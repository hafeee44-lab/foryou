# Ripple: a For You feed that explains itself

A personalised recommendation engine for a fictional social platform. It ranks every post for each user from their interests, preferences and activity, adapts the moment they act, and shows **why** each post is where it is.

**Live app:** https://foryou.d20fnmsj9ib5td.amplifyapp.com
**Public API:** https://hqsrtgsyo5ivhhhvaldsouzabe0ieuxl.lambda-url.ap-southeast-2.on.aws/
**Challenge:** NEXATHON 2026, "FOR YOU?! Can You Beat the Algorithm?"

## Problem

Feeds that rank by popularity show everyone the same viral posts. The challenge: decide what each user should see first from *their* signals (interests, preferences, activity), keep the feed relevant and diverse as those signals change, and run it live in the cloud where hidden test cases can probe it.

## What it does

- **Understands the user:** explicit interests and muted topics, plus implicit topic and creator weights learned from likes, shares, skips, hides and dwell time.
- **Ranks what matters:** a transparent, weighted score per post, followed by a diversity re-rank. Every item in the API response carries its score breakdown and plain-language reasons.
- **Adapts to change:** each event updates the user's weights immediately, so the next feed request re-ranks visibly (the UI shows ▲/▼ movement). Learned weights decay with a 6 h half-life, so old interests fade. Trending is recomputed from live activity, and an EventBridge job snapshots it every minute.
- **Stays diverse:** at most 3 posts per topic and 2 per creator in the first 10. Exploration slots (positions 4, 9 and 16) surface well-liked posts from topics the user hasn't engaged with.
- **Handles cold start:** a brand-new or unknown user gets a diverse feed built from freshness, engagement rate and trending. As the system learns, the weights blend smoothly into the personal mix (`confidence` 0 → 1).
- **Reliability:** strict input validation, clear 4xx JSON errors (never a raw 500), clamped `limit`/`offset`, idempotent likes, deterministic tie-breaks, and optimistic concurrency on user updates.

## Ranking

```
score = w_interest·interest + w_recency·recency + w_creator·creator + w_quality·quality + w_trending·trending − penalty
```

| Signal | How it's computed |
|---|---|
| interest | +0.6 per followed topic, plus 0.6·tanh(learned/2) from events. The best topic counts, and any disliked topic drags the post down |
| recency | 0.5^(age / 24 h) |
| creator | tanh(learned author weight / 2) |
| quality | engagement *rate* (likes + 3·shares + prior) / (views + 50), normalised. Rate, not raw popularity |
| trending | topic momentum: fresh seed engagement plus live activity with a 20-minute half-life |
| penalty | −0.35 already seen, −0.5 already liked or shared. Hidden posts and muted topics are excluded |

Weights blend by confidence `c` (from the number of interests and the strength of learned signal):

| | interest | recency | creator | quality | trending |
|---|---|---|---|---|---|
| cold start (c=0) | 0 | 0.30 | 0 | 0.35 | 0.35 |
| personal (c=1) | 0.52 | 0.16 | 0.12 | 0.08 | 0.12 |

Event effects on learned topic weight: like +1.0, share +1.5, view +0.15 (dwell ≥ 8 s: +0.5 more; < 1.5 s: −0.1), skip −0.4, hide −1.5.

## Architecture

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| A[AWS Amplify Hosting<br/>React + Vite + Tailwind]
  A -->|fetch JSON| L[AWS Lambda<br/>function URL<br/>ranking engine]
  J[Judges / curl] -->|HTTPS| L
  L <--> D[(Amazon DynamoDB<br/>users · posts · activity · trending)]
  E[Amazon EventBridge<br/>rate 1 minute] -->|snapshot trending,<br/>compact activity log| L
  L --> C[CloudWatch Logs]
```

| AWS service | What it does here |
|---|---|
| Amplify Hosting | Serves the React build over HTTPS from a CDN |
| Lambda (function URL) | The public REST API and the ranking engine (Node.js 22) |
| DynamoDB | User profiles and learned weights, user-created posts, the platform activity log, and trending snapshots. On-demand billing |
| EventBridge | Scheduled every minute: snapshots trending ranks (for movement arrows) and prunes activity older than 6 h |
| IAM | Least-privilege role: the function can only touch its own table and write its logs |
| CloudWatch Logs | Errors and the scheduled job's output |

**Region:** ap-southeast-2 (Sydney).

## API

Base URL: `https://hqsrtgsyo5ivhhhvaldsouzabe0ieuxl.lambda-url.ap-southeast-2.on.aws`

| Method | Path | Purpose |
|---|---|---|
| GET | `/feed?userId=&limit=&offset=` | Ranked feed with `score`, `breakdown`, `reasons`, `slot` (`ranked` or `explore`). `limit` is clamped to 1–50 (default 20). Unknown users get a cold-start feed |
| GET | `/users` · `/users/{id}` | Personas, or one profile with live affinities and learned weights |
| POST | `/users` | `{userId, name?, interests?, muted?}` |
| PUT | `/users/{id}` | Update `interests`, `muted` or `name` (case-insensitive, `#` stripped) |
| POST | `/users/{id}/reset` | Clear a user's history (personas return to their starting profile) |
| POST | `/events` | `{userId, postId, type: view\|like\|share\|skip\|hide, dwellMs?}` |
| GET | `/posts?topic=&limit=` | Newest posts |
| POST | `/posts` | `{author, text, topics?}`. Topics are auto-tagged from keywords if omitted |
| GET | `/trending` | Topics ranked by momentum, with movement since the last snapshot |
| POST | `/trending/surge` | `{topic, strength?}` simulates a burst of activity (breaking news) |

```bash
API=https://hqsrtgsyo5ivhhhvaldsouzabe0ieuxl.lambda-url.ap-southeast-2.on.aws
curl "$API/feed?userId=bilal&limit=5"
curl -X POST "$API/events" -H 'content-type: application/json' -d '{"userId":"bilal","postId":"p088","type":"like"}'
curl "$API/feed?userId=someone-new&limit=5"        # cold start
curl -X POST "$API/trending/surge" -H 'content-type: application/json' -d '{"topic":"space"}'
```

Errors are always JSON with a message, for example `400 {"error":"type must be one of: like, share, view, skip, hide"}`.

## Tests

`node scripts/test-api.mjs [baseUrl]` runs 50+ checks against the **live** API: persona separation, diversity caps, exploration, determinism, cold start, adaptation after likes, idempotent likes, hide and mute, interests with no matching posts, surge, limit/offset clamping, 20 malformed-input cases (all 4xx with a message), auto-tagging of new posts, server latency and CORS.

## Technical decisions

- **Pure ranking module** (`backend/rank.mjs`): no I/O, deterministic, easy to test and explain.
- **Seed content in code, state in DynamoDB:** the 120 seed posts carry relative ages, so the platform looks alive whenever it runs. Users, events and new posts persist in DynamoDB.
- **Lambda function URL instead of API Gateway:** one function, built-in HTTPS and CORS.
- **Optimistic concurrency:** user updates use a version check and retry, so rapid clicks never lose an event.
- **No secrets:** the app needs no API keys. `.env` is git-ignored; `.env.example` holds placeholders.

## Run locally

```bash
npm install
cp .env.example .env    # set VITE_API_URL to the Lambda function URL
npm run dev
```

Backend: `backend/index.mjs` (Node.js 22 Lambda handler). Deployed with the team's pre-event deploy scripts (`deploy-lambda.sh foryou-api backend --table foryou --schedule "rate(1 minute)"`, then `deploy-frontend.sh foryou .`).

## Team

| Name | Role |
|---|---|
| Muhammad Hafi | Lead, product decisions, demo |
| _TODO_ | |

## Credits and AI assistance

- **AI tools:** Claude Code (Anthropic) wrote and deployed the code during the build window, under the team's direction.
- **Pre-event tooling:** generic deploy and demo-recording scripts, prepared before the event as development environment setup. No project code was written before the problem was released.
- **UI inspiration:** layout patterns from mainstream social feeds (single-column cards with action rows) and the "Why am I seeing this?" pattern. No logos, colours, names or copy borrowed.
- **Open source:** React, Vite, Tailwind CSS, lucide-react, AWS SDK for JavaScript v3. Fonts: Geist (Google Fonts).
- **Content:** all posts, creators and personas are fictional.
