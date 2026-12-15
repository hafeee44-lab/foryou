// Offline evaluation of the Ripple ranking engine against baselines.
// Usage: node scripts/eval.mjs [--json] [--seed N]
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { evaluate } from '../backend/eval.mjs'
import { rankFeed, computeTrending } from '../backend/rank.mjs'
import { SEED_POSTS, TOPICS } from '../backend/seed.mjs'

const args = process.argv.slice(2)
const asJson = args.includes('--json')
const seedArg = args.indexOf('--seed')
const seed = seedArg >= 0 ? Number(args[seedArg + 1]) : 42

// Fixed clock so the numbers are reproducible run to run.
const now = Date.UTC(2026, 11, 15, 6, 0, 0)
const posts = SEED_POSTS.map((p) => ({ ...p, createdAt: now - p.ageH * 3600e3 }))
const trending = computeTrending({ posts, activity: [], now, topics: TOPICS }).scores

// Collaborative filtering, if the community module exists.
let cfProvider, cfNote = 'community.mjs not found: ripple = ripple-no-cf'
const communityPath = fileURLToPath(new URL('../backend/community.mjs', import.meta.url))
if (existsSync(communityPath)) {
  try {
    const C = await import('../backend/community.mjs')
    if (C.syntheticEngagements && C.buildCF && C.cfForUser) {
      const model = C.buildCF({ posts, engagements: C.syntheticEngagements(posts, now), now })
      cfProvider = (user, at) => C.cfForUser(model, user, at)
      cfNote = 'CF from community.mjs (synthetic engagements)'
    } else cfNote = 'community.mjs lacks syntheticEngagements/buildCF/cfForUser: CF off'
  } catch (e) {
    cfNote = `community.mjs failed to load (${e.message}): CF off`
  }
}

const res = evaluate({ posts, rank: rankFeed, cfProvider, now, seed, trending })

if (asJson) {
  console.log(JSON.stringify({ ...res, cf: cfNote }, null, 2))
} else {
  const S = res.strategies
  const f = (x) => x.toFixed(3)
  const rows = Object.entries(S).map(([n, s]) =>
    `| ${n} | ${f(s.ndcg10)} | ${f(s.byPhase.cold.ndcg10)} / ${f(s.byPhase.interests.ndcg10)} / ${f(s.byPhase.interactive.ndcg10)} | ${f(s.p10)} | ${s.diversity.toFixed(1)} | ${(s.coverage * 100).toFixed(0)}% | ${s.adaptRounds.toFixed(1)} (${(s.adaptReached * 100).toFixed(0)}%) |`)
  console.log(`Offline evaluation: ${res.users} simulated users × ${res.posts} posts, seed ${seed}, ${res.ms} ms. ${cfNote}.\n`)
  console.log('| Strategy | nDCG@10 | nDCG cold / interests / after 5 likes | P@10 | Topics in top 10 | Coverage | Rounds to adapt (reached) |')
  console.log('|---|---|---|---|---|---|---|')
  console.log(rows.join('\n'))

  const rp = S.ripple, pop = S.popularity
  const pct = (a, b) => (b > 0 ? `${Math.round(((a - b) / b) * 100)}%` : 'n/a')
  const beat = (k) => rp[k] > pop[k] * 1.02 // a win needs a >2% margin; smaller gaps are reported as ties
  console.log(`\nEach simulated user has a hidden taste (1–3 topics plus a couple of favourite creators). We score the top 10 ` +
    `for a brand-new user, for a user who names 1–2 interests, and after five rounds of liking the best post and skipping the worst. ` +
    `Ripple's nDCG@10 is ${f(rp.ndcg10)} vs ${f(pop.ndcg10)} for a popularity feed (${pct(rp.ndcg10, pop.ndcg10)}); ` +
    `after five likes it reaches ${f(rp.byPhase.interactive.ndcg10)} vs ${f(pop.byPhase.interactive.ndcg10)}. ` +
    `It shows ${rp.diversity.toFixed(1)} distinct topics per screen vs ${pop.diversity.toFixed(1)}, covers ${(rp.coverage * 100).toFixed(0)}% of the catalogue vs ${(pop.coverage * 100).toFixed(0)}%, ` +
    `and when a user's taste changes it needs ${rp.adaptRounds.toFixed(1)} rounds to fill half the screen with the new interest ` +
    `(popularity: ${pop.adaptRounds.toFixed(1)}, capped at 10). ` +
    (['ndcg10', 'p10', 'diversity', 'coverage'].every(beat) ? 'Ripple beats popularity on every relevance and variety metric.'
      : `Ripple does not clearly beat popularity (>2%) on: ${['ndcg10', 'p10', 'diversity', 'coverage'].filter((k) => !beat(k)).join(', ')}.`))
}
