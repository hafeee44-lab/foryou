# Kurio: a For You feed that explains itself

A personalised recommendation engine for a fictional social platform. For each user it ranks every post from their interests, preferences and activity. It adapts the moment they act, learns from "people like you", and shows **why** each post is where it is.

**Live app:** https://foryou.d20fnmsj9ib5td.amplifyapp.com
**Public API:** https://hqsrtgsyo5ivhhhvaldsouzabe0ieuxl.lambda-url.ap-southeast-2.on.aws/
**Challenge:** NEXATHON 2026, "FOR YOU?! Can You Beat the Algorithm?"

**Demo video (89 s):** [demo/kurio-demo-final.mp4](demo/kurio-demo-final.mp4) · **Plain-language guide:** [docs/Kurio-complete-guide.pdf](docs/Kurio-complete-guide.pdf)

## Problem

Feeds that rank by popularity show everyone the same viral posts. The challenge is to:
- decide what each user should see first from *their* signals;
- keep the feed relevant and diverse as interests, activity and trends change;
- run it live in the cloud, where hidden test cases can probe it.

## What makes it different

Most feeds are "match tags, sort by likes" or "ask an LLM to rank" (slow, non-deterministic, unexplainable). Kurio combines proven techniques from X's open-source algorithm and Microsoft/Gorse recommender research, and adds:

1. **Measured, not claimed:** a live offline test bench (`GET /eval`) against popularity, recency and random baselines.
2. **Explainable:** every post carries its score breakdown and plain-language reasons ("Why this post?").
3. **Learns from rejection:** negative collaborative filtering (hide one, see fewer like it) and creator fatigue that recovers over 24 h.
4. **Two timescales:** a 30-minute session interest plus a 6-hour long-term taste.
5. **Abuse-resistant:** Sybil-resistant trending, per-user rate limits, idempotent events.
6. **Anti-bubble:** diversity caps plus Thompson-sampled exploration slots (100% catalogue coverage vs 16% for popularity).
7. **Image-aware cold start:** AWS Rekognition labels feed a TF-IDF content model, so new posts reach the right users before anyone has engaged.
8. **Fast and deterministic:** 10–50 ms server-side ranking, seeded exploration.

## Results: does it beat the algorithm?

`GET /eval` (and `node scripts/eval.mjs`) runs an offline evaluation. 60 simulated users each have a hidden taste. The test covers three phases:
- **cold:** no information about the user;
- **interests:** the user names 1–2 topics;
- **interactive:** five rounds of liking the best post shown and skipping the worst.

Halfway through, each user's taste switches to new topics.

| Strategy | nDCG@10 | nDCG cold / interests / after 5 likes | Precision@10 | Topics in top 10 | Catalogue coverage | Rounds to adapt to new taste (users reached) |
|---|---|---|---|---|---|---|
| **Kurio** | **0.44** | 0.16 / 0.55 / 0.62 | **0.51** | 7.3 | **100%** | **4.9 (67%)** |
| Popularity feed | 0.12 | 0.17 / 0.17 / 0.01 | 0.15 | 7.7 | 16% | 9.5 (5%) |
| Newest first | 0.10 | 0.15 / 0.15 / 0.00 | 0.13 | 6.8 | 18% | 10 (0%) |
| Random | 0.15 | 0.16 / 0.16 / 0.15 | 0.20 | 7.2 | 100% | 8.7 (20%) |

What the numbers show:
- **Relevance:** Kurio's nDCG@10 is 3.8× the popularity feed's. After five likes its precision is 0.65, where a popularity feed scores almost zero.
- **Catalogue:** Kurio shows every post to someone; popularity shows 16% of posts.
- **Adaptation:** when a user's taste switches, Kurio follows it in about 5 interactions.
- **Cold start:** Kurio ties popularity, which is the honest ceiling with no information about the user.

## What it does

- **Understands the user:** explicit interests and muted topics, plus learned topic and creator weights from likes, shares, skips, hides and dwell time.
- **Two timescales:** long-term weights decay with a 6 h half-life; a 30-minute session interest reacts within one or two actions.
- **Ranks what matters:** a multi-action value model inspired by X's open-source ranker. Every API item carries its score breakdown, factors and plain-language reasons.
- **People like you:** item-item collaborative filtering over a synthetic 80-user community plus every live user's engagements ("Popular with people who liked posts you liked").
- **Respects "show less":** feedback fatigue cuts a skipped or hidden author to 0.2× and recovers over 24 h. Hidden posts and muted topics are filtered out before scoring.
- **Stays diverse:** soft author and topic decay while placing posts, hard caps in the first screen, and Thompson-sampling exploration slots (positions 4, 9 and 16) that can re-discover topics the user skipped earlier.
- **Trending:** topic momentum from live activity (20-minute half-life). An EventBridge job snapshots it every minute, and `POST /trending/surge` simulates breaking news.
- **Reliability:**
  - strict validation and clear 4xx JSON errors, never a raw 500;
  - clamped `limit`/`offset` and consistent pagination;
  - idempotent likes and deterministic ordering (seeded randomness);
  - optimistic concurrency on user updates;
  - graceful degradation if CF fails.

## Ranking (backend/rank.mjs)

```
score = Σ w_k · signal_k   (interest, recency, creator, quality, trending, social) + negative − penalty
```

| Signal | How it's computed |
|---|---|
| interest | Followed topics (+0.6), long-term learned topic weights (6 h half-life), and the 30-minute session interest from recent events |
| quality | Multi-action value: P(like) and P(share) from Bayesian-smoothed rates, `(likes + 0.75) / (views + 50)`, scaled by the user's affinity |
| negative | −60 · P(not interested), estimated from the user's decayed skips and hides on that topic or author |
| creator | Learned author affinity, tanh-squashed |
| social | Hybrid: max(item-item CF, 0.6 · content). CF = cosine co-engagement with time decay, shrinkage n/(n+3) and IDF damping. Content = TF-IDF cosine over text, tags, topics and **AWS Rekognition image labels**, so a brand-new post with zero engagement can still reach the right users |
| negative CF | "Hide one, see fewer like it": the CF neighbours of posts you hid (and, more weakly, skipped) get a penalty of −0.25 · confidence · similarity |
| recency | 0.5^(age / 24 h) |
| trending | Topic momentum, weight capped small. **Sybil-resistant** (`backend/trending.mjs`): each user counts as √(their decayed activity) and one user can be at most 25% of a topic's score, so one spammer can't fake a trend |
| penalty | Already seen −0.35; already liked or shared −0.5 |

Then:
- out-of-network ×0.75 for posts outside the user's world;
- feedback fatigue multipliers;
- a negative-score offset, so net-negative posts always rank below positive ones;
- a greedy placement with diversity multipliers: author (1 − 0.25)·0.5^k + 0.25, topic (1 − 0.4)·0.7^k + 0.4;
- Thompson-sampled exploration from Beta(1 + positives, 1 + negatives) per topic.

Weights blend with confidence c (0 for a new user, 1 once we know them):

| | interest | recency | creator | quality | trending | social |
|---|---|---|---|---|---|---|
| cold start (c=0) | 0 | 0.30 | 0 | 0.35 | 0.35 | 0 |
| personal (c=1) | 0.46 | 0.13 | 0.10 | 0.08 | 0.08 | 0.15 |

At cold start, a new-user guardrail prefers posts with above-median engagement, so new users see proven content.

## Architecture

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| A[AWS Amplify Hosting<br/>React + Vite + Tailwind]
  A -->|fetch JSON| L[AWS Lambda function URL<br/>ranking engine + CF + eval]
  J[Judges / curl] -->|HTTPS| L
  L <--> D[(Amazon DynamoDB<br/>users · posts · engagements<br/>activity · trending · PITR)]
  E[Amazon EventBridge<br/>every minute] -->|snapshot trending,<br/>compact logs| L
  L --> C[CloudWatch Logs + EMF metrics<br/>dashboard + alarms]
  L --> X[AWS X-Ray traces]
```

| AWS service | What it does here |
|---|---|
| Amplify Hosting | Serves the React build over HTTPS from a CDN |
| Lambda (function URL) | The public REST API: ranking engine, collaborative filtering, offline evaluation (Node.js 22) |
| DynamoDB | User profiles and learned weights, user-created posts, the engagement log (for CF), the activity log and trending snapshots. On-demand billing with point-in-time recovery |
| EventBridge | Every minute: snapshots trending ranks (for movement arrows) and compacts the activity and engagement logs |
| CloudWatch | Structured JSON request logs and Embedded Metric Format metrics (latency and requests by route, 4xx/5xx, events by type, cold-start feeds). The `Kurio` dashboard. Alarms on errors and p95 latency |
| Rekognition | `DetectLabels` on every post image (offline, `scripts/media/`). Labels feed the content model and are shown under each photo |
| X-Ray | Active tracing of every invocation, including the DynamoDB calls |
| IAM | Least privilege: the role can only use its own table, write logs and send traces |

**Region:** ap-southeast-2 (Sydney). Operations details are in [ops/README-ops.md](ops/README-ops.md); setup is in `ops/setup.sh`.

## API

Base URL: `https://hqsrtgsyo5ivhhhvaldsouzabe0ieuxl.lambda-url.ap-southeast-2.on.aws`

| Method | Path | Purpose |
|---|---|---|
| GET | `/feed?userId=&limit=&offset=` | Ranked feed: `score`, `breakdown`, `factors`, `reasons`, `slot` (`ranked` or `explore`). `limit` is clamped to 1–50 (default 20). Unknown users get a cold-start feed |
| GET | `/users` · `/users/{id}` | Personas, or one profile with live affinities and learned weights |
| POST | `/users` | `{userId, name?, interests?, muted?}` |
| PUT | `/users/{id}` | Update `interests`, `muted` or `name` (case-insensitive, `#` stripped) |
| POST | `/users/{id}/reset` | Clear a user's history |
| POST | `/events` | `{userId, postId, type: view\|like\|share\|skip\|hide, dwellMs?, eventId?}`. `eventId` makes it idempotent. Rate limit: 60 events per user per minute (429 with `retryAfterSec`) |
| POST | `/events/batch` | `{userId, events: [...]}` (1–50). One read-modify-write; returns `{accepted, duplicates, rejected: [{index, error}]}`. The UI uses it for dwell time: cards read for ≥ 1 s are sent as `view` events |
| GET | `/posts?topic=&limit=` | Newest posts |
| POST | `/posts` | `{author, text, topics?}`. Topics are auto-tagged if omitted |
| GET | `/trending` | Topics by momentum, with movement since the last snapshot |
| POST | `/trending/surge` | `{topic, strength?}` simulates a burst of activity |
| GET | `/eval` | Offline evaluation vs the baselines (table above) |
| GET | `/stats` | Engagement counts, active users, community size |

```bash
API=https://hqsrtgsyo5ivhhhvaldsouzabe0ieuxl.lambda-url.ap-southeast-2.on.aws
curl "$API/feed?userId=bilal&limit=5"
curl -X POST "$API/events" -H 'content-type: application/json' -d '{"userId":"bilal","postId":"p088","type":"like"}'
curl "$API/feed?userId=someone-new&limit=5"        # cold start
curl -X POST "$API/trending/surge" -H 'content-type: application/json' -d '{"topic":"space"}'
curl "$API/eval"
```

Errors are always JSON with a message, for example `400 {"error":"type must be one of: like, share, view, skip, hide"}`.

## Tests

- `node --test backend/test/*.test.mjs` runs 43 unit tests covering the engine, CF (incl. negative CF and content), trending (spammer vs crowd), evaluation and observability.
- `node scripts/test-api.mjs [baseUrl]` runs 67 checks against the **live** API (rate limiting, idempotency, batch events and spam-proof trending included):
  - persona separation, diversity, exploration and determinism;
  - cold start, adaptation, idempotent likes, hide and mute, and interests with no matching posts;
  - surge, CF social signal and feedback fatigue;
  - limit/offset clamping and 20 malformed-input cases;
  - auto-tagging, `/eval`, `/stats`, server latency (10–50 ms) and CORS.

## Run locally

```bash
npm install
cp .env.example .env    # set VITE_API_URL to the Lambda function URL
npm run dev
node scripts/eval.mjs   # offline evaluation table
```

Backend: `backend/index.mjs` (the Lambda handler), `rank.mjs` (engine), `community.mjs` (CF), `eval.mjs`, `obs.mjs`. Deployed with the team's pre-event deploy scripts (`deploy-lambda.sh foryou-api backend --table foryou --schedule "rate(1 minute)"`, `deploy-frontend.sh foryou .`), then `ops/setup.sh`.

## Team

**Team ID:** Ammar Ahsan (group leader)

| Name | Role |
|---|---|
| Ammar Ahsan | Group leader |
| Muhammad Hafi | Member: product decisions, build direction, demo |
| Wajeeh ul Hassan | Member |

## Credits and AI assistance

- **AI tools:** Claude Code (Anthropic) wrote, tested and deployed the code during the build window, under the team's direction. It used parallel agents for the engine, CF, evaluation and observability.
- **Algorithm research:** techniques adapted from open-source recommender code, credited in code comments:
  - **X / Twitter:** the multi-action weighted value model, feedback fatigue, author diversity decay, out-of-network discount, Thompson-sampling cold start and the negative-score offset. Sources: [xai-org/x-algorithm](https://github.com/xai-org/x-algorithm), [twitter/the-algorithm](https://github.com/twitter/the-algorithm), [twitter/the-algorithm-ml](https://github.com/twitter/the-algorithm-ml).
  - **Item-item co-engagement CF:** [microsoft/recommenders](https://github.com/microsoft/recommenders) (SAR).
  - **IDF damping and feedback types:** [gorse-io/gorse](https://github.com/gorse-io/gorse).
- **Pre-event tooling:** generic deploy and demo-recording scripts, prepared before the event as environment setup. No project code was written before the problem was released.
- **UI inspiration:** layout pattern from vertical short-video feeds such as TikTok and Instagram Reels (one post fills the frame, an action rail on the right, the caption anchored low, a hard snap to the next post), with "Why this post?" from X. Typeface: Big Shoulders Display (SIL Open Font License, via Fontsource). Design direction explored with the Impeccable design skill. Patterns only: no logos, names, colours or copy borrowed.
- **Images:** 31 Creative Commons photos via Openverse, each credited in [public/media/CREDITS.md](public/media/CREDITS.md) and under the photo.
- **Open source:** React, Vite, Tailwind CSS, lucide-react, AWS SDK for JavaScript v3. Font: Geist.
- **Content:** all posts, creators, personas and community users are fictional.
