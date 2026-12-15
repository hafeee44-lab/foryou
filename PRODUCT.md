# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Primary (confirmed): people opening the live link as a portfolio showpiece: recruiters, hackathon judges and developers. They give it about 10 seconds to decide whether it is impressive, then poke at it to see the algorithm actually working. Secondary: the team (Ammar Ahsan, Muhammad Hafi, Wajeeh ul Hassan) demoing it live.

## Product Purpose
Kurio is a personalised, explainable For You feed for a fictional social platform. It ranks posts differently for each person, re-ranks instantly on every reaction, stays varied, and shows why every post is where it is. Success: a first-time visitor sees personalisation, adaptation and the reasoning within seconds, without reading documentation. It won NEXATHON 2026 (challenge: "FOR YOU?! Can You Beat the Algorithm?").

## Positioning
Unlike black-box feeds, Kurio shows its reasoning on every post ("Why this post?": the score per signal and plain reasons), learns from rejection (hide one, see fewer like it), resists trend spam (counts distinct people), and proves itself with a live evaluation against popularity, recency and random baselines (nDCG@10 0.44 vs 0.12 for popularity).

## Operating Context
Used in a desktop browser during demos and reviews, and on phones when the link is shared. Visitors switch between five personas, like, share, "show less" and hide posts, follow or mute topics, simulate a trending surge, create a cold-start user, and open score breakdowns. Data comes from a live AWS API (Lambda, DynamoDB, EventBridge, Rekognition) in Sydney; the first request after idle can take a few seconds (cold start).

## Capabilities and Constraints
- Personas: Ayesha (ai, space, design), Bilal (cricket, fitness, gaming), Sana (food, travel, music), Omar (finance, ai; mutes gaming), Zara (music, design, travel). Plus "New user · cold start".
- 120 seed posts across 10 topics; 31 have real Creative Commons photos with AWS Rekognition labels and credits.
- Feed items carry rank, score, breakdown, reasons, explore slot and movement; the profile carries live affinities; trending carries movement; /eval carries the scorecard.
- Implicit dwell-time tracking via /events/batch.
- Must keep every API call, behaviour and aria-label (a recorded demo script depends on them: "View feed as <Name>", "Like", "Hide", "Simulate surge in <topic>", "New user · cold start", "Why").
- Stack: React 19 + Vite + Tailwind v4, deployed on AWS Amplify.

## Brand Commitments
- Name: Kurio.
- Dark interface (confirmed by the user).
- "Why this post?" score breakdown stays a core, visible feature (confirmed).
- Everything else about the current look is disposable (confirmed: "nothing is sacred").

## Evidence on Hand
Real: live eval numbers from GET /eval; 31 CC photos in public/media with CREDITS.md; the team names. Absent: real users, testimonials or usage stats. Do not fabricate them.

## Product Principles
1. Show the engine working: every interaction should visibly move something.
2. Explain, don't decorate: reasoning is the product's signature.
3. Calm by default: fewer panels and numbers on screen at once; depth on demand.
4. Its own identity: not a template, not a clone of X or Threads.

## Accessibility & Inclusion
Text contrast at least 4.5:1, visible keyboard focus, reduced-motion respected, all actions reachable by keyboard and labelled for screen readers.
