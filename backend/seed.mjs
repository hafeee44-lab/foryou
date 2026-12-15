// Fictional platform "Ripple": 120 seed posts across 10 topics, 30 creators, 5 personas.
// Posts carry a relative age (hours) so the feed stays fresh whenever the demo runs.

export const TOPICS = ['ai', 'cricket', 'gaming', 'food', 'travel', 'fitness', 'music', 'space', 'finance', 'design']

// [topics, author, text]
const RAW = [
  // ai
  [['ai'], 'tensor_tamia', 'Fine-tuned a 1B model on our campus FAQ. It now answers hostel questions better than the notice board.'],
  [['ai'], 'kernelpanic', 'Hot take: most "AI features" are a search box with extra steps. The good ones remove a step.'],
  [['ai', 'design'], 'promptsmith', 'Prompt design is UX writing for a reader that never gets bored. Treat it like copy, not code.'],
  [['ai'], 'tensor_tamia', 'Benchmarked three embedding models on Urdu text. The smallest one won. Data beats size again.'],
  [['ai'], 'kernelpanic', 'Wrote a recommender in 80 lines: cosine similarity plus time decay. Ships faster than any paper.'],
  [['ai'], 'promptsmith', 'Ask the model for strict JSON and validate it. Never trust free text in a pipeline.'],
  [['ai', 'finance'], 'tensor_tamia', 'Tried forecasting PSX closes with a transformer. It learned to predict yesterday. Very confident though.'],
  [['ai'], 'kernelpanic', 'Thread: why your RAG app hallucinates (it is the chunking, it is always the chunking).'],
  [['ai'], 'promptsmith', 'The best eval set is 50 real questions from real users, not 5,000 synthetic ones.'],
  [['ai'], 'tensor_tamia', 'Local LLM on a 6-year-old laptop: 9 tokens a second. Slow, private, and mine.'],
  [['ai'], 'kernelpanic', 'Vision model read a handwritten lab manual with 94% accuracy. The 6% were my handwriting.'],
  [['ai', 'music'], 'promptsmith', 'Generated a tabla loop from a text prompt. Sounds like a drummer who learned from a textbook.'],
  // cricket
  [['cricket'], 'cover_drive', 'That cover drive in the last over was pure geometry. Bat angle, wrist roll, timing. Poetry.'],
  [['cricket'], 'spinwizard', 'Leg-spin is dying in T20s? Look at the economy rates in the middle overs this season. Not dead.'],
  [['cricket'], 'pitchreport', 'Rawalpindi pitch report: flat, dry, 190+ par score. Bowlers, bring patience.'],
  [['cricket'], 'cover_drive', 'Ranking the five best run chases of the decade. Number one still gives me chills.'],
  [['cricket'], 'spinwizard', 'Grip breakdown: how the doosra actually works, with slow-motion frames.'],
  [['cricket'], 'pitchreport', 'Rain delay update: covers on, play likely to resume in 40 minutes.'],
  [['cricket', 'fitness'], 'cover_drive', 'Fast bowlers do more sprint work than marathon runners think. A week of their training plan.'],
  [['cricket'], 'spinwizard', 'Unpopular opinion: the 50-over format needs fewer fielding restrictions, not more.'],
  [['cricket'], 'pitchreport', 'Toss stats at this venue: teams batting second won 7 of the last 10.'],
  [['cricket'], 'cover_drive', 'Under-19 opener just scored a hundred off 61 balls. Remember the name.'],
  [['cricket'], 'spinwizard', 'Mapped every wicket from the final on a pitch heatmap. Good length still wins.'],
  [['cricket'], 'pitchreport', 'Street cricket rules explained for my foreign friends: one tip one hand is a real thing.'],
  // gaming
  [['gaming'], 'respawn_rida', 'Finished the new open-world RPG in 61 hours. The side quests are better than the main story.'],
  [['gaming'], 'pixelpusher', 'Pixel art tip: use hue shifting in shadows instead of just darkening. Instant depth.'],
  [['gaming'], 'speedrun_saad', 'New personal best: 23:41 any%. The skip at the bridge finally worked live.'],
  [['gaming'], 'respawn_rida', 'Local co-op is the most underrated feature in gaming. Couch, two controllers, chaos.'],
  [['gaming', 'design'], 'pixelpusher', 'Breaking down the menu design of my favourite indie game. Every screen is one decision deep.'],
  [['gaming'], 'speedrun_saad', 'How speedrunners route a game: spreadsheets, frame counts and a lot of failed attempts.'],
  [['gaming'], 'respawn_rida', 'Our university esports team qualified for nationals. Practice schedule inside.'],
  [['gaming'], 'pixelpusher', 'Made a 16x16 sprite every day for 100 days. Day 1 vs day 100 comparison.'],
  [['gaming', 'ai'], 'speedrun_saad', 'Trained a bot to play my platformer. It found a wall clip I never knew existed.'],
  [['gaming'], 'respawn_rida', 'Ranking handheld consoles for students on a budget, by battery life per rupee.'],
  [['gaming'], 'pixelpusher', 'Game jam result: 48 hours, one mechanic, 300 plays. Link in comments.'],
  [['gaming'], 'speedrun_saad', 'The physics glitch that broke a 20-year-old world record, explained frame by frame.'],
  // food
  [['food'], 'chai_and_chaat', 'Ranked 12 chai spots around Saddar. The winner charges 60 rupees and uses fresh cardamom.'],
  [['food'], 'karahi_kid', 'Chicken karahi in 25 minutes: tomatoes first, no onions, green chillies at the end.'],
  [['food'], 'dough_daily', 'Sourdough starter day 9: finally doubled. Named it Doughlores.'],
  [['food', 'travel'], 'chai_and_chaat', 'Street food map of Lahore food street, with the three stalls locals actually eat at.'],
  [['food'], 'karahi_kid', 'Why restaurant daal tastes better: tarka twice, butter once, patience always.'],
  [['food'], 'dough_daily', 'Laminated dough without a stand mixer. Croissants on a student budget.'],
  [['food'], 'chai_and_chaat', 'Doodh patti vs karak: a scientific taste test with six friends and one judge.'],
  [['food', 'fitness'], 'karahi_kid', 'High-protein desi meal prep for a week, under 3,000 rupees.'],
  [['food'], 'dough_daily', 'The perfect paratha has 7 layers. I counted. Technique in the video.'],
  [['food'], 'chai_and_chaat', 'Biryani debate settled: Sindhi has the potatoes, and the potatoes are correct.'],
  [['food'], 'karahi_kid', 'Seekh kebab on a frying pan when you do not have a grill. Works better than expected.'],
  [['food'], 'dough_daily', 'Baked naan in a home oven with a cast iron pan. Blisters and all.'],
  // travel
  [['travel'], 'northbound', 'Skardu in four days: Shangrila, Katpana desert, and the road that tests your nerves.'],
  [['travel', 'fitness'], 'hunza_hiker', 'Rush Lake trek: 3 days, 4,694 m, one very cold night. Packing list inside.'],
  [['travel'], 'carryon_kiran', 'Two weeks across Turkey with one 7 kg carry-on. Everything I packed.'],
  [['travel'], 'northbound', 'Naran is overrated in peak season. Go to Kumrat instead, and go in September.'],
  [['travel'], 'hunza_hiker', 'Passu cones at sunrise. No filter, just a very early alarm.'],
  [['travel'], 'carryon_kiran', 'How I find cheap flights: flexible dates, one-way tickets, and leaving on a Tuesday.'],
  [['travel', 'food'], 'northbound', 'The best apricots in the world grow in Hunza and nobody exports them properly.'],
  [['travel'], 'hunza_hiker', 'Attabad Lake in winter is frozen, empty and twice as beautiful.'],
  [['travel'], 'carryon_kiran', 'Visa-on-arrival countries for Pakistani passports in 2026, checked one by one.'],
  [['travel'], 'northbound', 'Train journey from Rawalpindi to Karachi: 22 hours, 3 cups of tea per hour.'],
  [['travel'], 'hunza_hiker', 'Fairy Meadows with no guide: what is safe, what is not, and where to sleep.'],
  [['travel'], 'carryon_kiran', 'Hostel or hotel? A cost breakdown from 30 nights in Southeast Asia.'],
  // fitness
  [['fitness'], 'deadlift_dua', 'First 100 kg deadlift. Six months ago I could not lift the empty bar properly.'],
  [['fitness'], 'runner_raza', 'Couch to 5K in 8 weeks, adapted for running in Islamabad summer heat.'],
  [['fitness'], 'mobility_mo', 'Ten minutes of hip mobility for people who sit through 6-hour lab sessions.'],
  [['fitness'], 'deadlift_dua', 'Progressive overload explained with a notebook and no app.'],
  [['fitness'], 'runner_raza', 'Margalla trail 5 in 41 minutes. Hills are just speed work in disguise.'],
  [['fitness', 'food'], 'mobility_mo', 'What I eat in a day as a student who trains five times a week.'],
  [['fitness'], 'deadlift_dua', 'Women lifting heavy is not a trend. A thread on strength and bone density.'],
  [['fitness'], 'runner_raza', 'Running shoe review: the cheap pair lasted 600 km. The expensive one lasted 400.'],
  [['fitness'], 'mobility_mo', 'Posture fix for programmers: three stretches, every hour, set a timer.'],
  [['fitness'], 'deadlift_dua', 'Gym etiquette nobody tells you: re-rack, wipe down, do not curl in the squat rack.'],
  [['fitness'], 'runner_raza', 'Signed up for my first half marathon. 12 weeks to go. Accountability post.'],
  [['fitness'], 'mobility_mo', 'Sleep is the most underrated performance supplement. My 30-day sleep log.'],
  // music
  [['music'], 'qawwali_cuts', 'A beginner guide to qawwali: start with these five performances, in this order.'],
  [['music'], 'synth_sara', 'Made a lo-fi beat from recordings of rain on our hostel roof.'],
  [['music'], 'tabla_theory', 'Teen taal explained with a metronome and a lot of patience.'],
  [['music'], 'qawwali_cuts', 'Why the harmonium sits at the centre of a qawwali party, musically speaking.'],
  [['music', 'design'], 'synth_sara', 'Designed album art for my EP using only two colours and one typeface.'],
  [['music'], 'tabla_theory', 'Fusion done right: tabla over a drum-and-bass track, recorded live in one take.'],
  [['music'], 'qawwali_cuts', 'Rare live recording from a 1990s mehfil just got restored. Listen with headphones.'],
  [['music'], 'synth_sara', 'Free synth plugins that sound expensive. Tested all of them on one melody.'],
  [['music'], 'tabla_theory', 'Practice routine that took my tabla speed from 80 to 120 bpm in two months.'],
  [['music'], 'qawwali_cuts', 'Coke Studio style arrangements, broken down instrument by instrument.'],
  [['music', 'ai'], 'synth_sara', 'Can AI write a raag? Tried it. It knows the notes, not the mood.'],
  [['music'], 'tabla_theory', 'Open mic night at the CS department was better than half the concerts this year.'],
  // space
  [['space'], 'orbit_omer', 'Starship booster caught by the tower again. Reusable rockets are now routine.'],
  [['space'], 'darksky_dania', 'Shot the Milky Way from Deosai with a phone and a 15-second exposure.'],
  [['space'], 'rocket_rafay', 'Built a water rocket that hit 60 metres. Next target: a parachute that opens.'],
  [['space', 'ai'], 'kernelpanic', 'Neural nets now find exoplanets in telescope data faster than humans can label it.'],
  [['space'], 'orbit_omer', 'Pakistan satellite launch explained: orbit, payload and what it will actually do.'],
  [['space'], 'darksky_dania', 'Geminid meteor shower peaks this week. Best viewing after 2 am, away from city lights.'],
  [['space'], 'rocket_rafay', 'How orbital mechanics works, explained with a ball on a string.'],
  [['space'], 'orbit_omer', 'Webb telescope image of the week: a galaxy 13 billion light years away.'],
  [['space'], 'darksky_dania', 'Light pollution map of Punjab. Find the darkest sky within 100 km of you.'],
  [['space'], 'rocket_rafay', 'Student CubeSat teams: here is how to apply for a launch slot.'],
  [['space'], 'orbit_omer', 'Moon base plans compared: who is actually going, and when.'],
  [['space'], 'darksky_dania', 'Saturn rings through a 70 mm telescope. Tiny, wobbly, magnificent.'],
  // finance
  [['finance'], 'compound_kamal', 'Start investing at 20 with 5,000 rupees a month. The compound maths in one chart.'],
  [['finance'], 'budget_bano', 'Student budget template: rent, food, transport, and a fund for surprise exams.'],
  [['finance'], 'ticker_talha', 'Market wrap: KSE-100 up 1.2% on banking stocks. Volume highest this month.'],
  [['finance'], 'compound_kamal', 'Index funds vs picking stocks: 10 years of data, no opinions.'],
  [['finance'], 'budget_bano', 'The 50/30/20 rule does not work on a stipend. Here is what does.'],
  [['finance'], 'ticker_talha', 'Rupee-dollar rate this week and what it means for freelancers paid in USD.'],
  [['finance', 'ai'], 'compound_kamal', 'Robo-advisors explained: what they automate and what they hide.'],
  [['finance'], 'budget_bano', 'Freelancing taxes in Pakistan, explained simply for first-year earners.'],
  [['finance'], 'ticker_talha', 'Gold hit a record again. Should students care? Short answer inside.'],
  [['finance'], 'compound_kamal', 'Emergency fund first, investing second. Six months of expenses, here is why.'],
  [['finance'], 'budget_bano', 'Tracked every rupee for 90 days. Food delivery was 31% of my spending.'],
  [['finance'], 'ticker_talha', 'Explained: how a stock exchange actually matches buy and sell orders.'],
  // design
  [['design'], 'grid_gul', 'Redesigned our university portal login page. Before and after, with reasons.'],
  [['design'], 'kerning_kashif', 'Urdu typography on the web is hard. Five Nastaliq fonts compared at small sizes.'],
  [['design'], 'figma_faiza', 'Auto layout in five minutes: the only Figma feature you need to learn first.'],
  [['design'], 'grid_gul', 'Empty states are product design, not decoration. Ten good examples.'],
  [['design'], 'kerning_kashif', 'Kerning crimes spotted on Mall Road signboards, ranked.'],
  [['design'], 'figma_faiza', 'Design tokens explained for developers who hate design tokens.'],
  [['design', 'ai'], 'grid_gul', 'Generated 40 logo ideas with AI. Kept zero. Here is what the exercise taught me.'],
  [['design'], 'kerning_kashif', 'Why every startup font looks the same, and three alternatives that do not.'],
  [['design'], 'figma_faiza', 'Accessible colour contrast in one rule: 4.5:1 for text, no exceptions.'],
  [['design'], 'grid_gul', 'A dashboard redesign case study: we removed 60% of the charts and usage went up.'],
  [['design', 'travel'], 'kerning_kashif', 'Hand-painted truck art lettering from Peshawar, documented.'],
  [['design'], 'figma_faiza', 'Portfolio review: what made me shortlist 3 of 80 junior designers.'],
]

// Deterministic pseudo-random from a string (same numbers on every cold start).
function hash(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619)
  return (h >>> 0) / 4294967295
}

const STOP = new Set('the a an and or of to in on for with is it my your our this that from at by be are was not no one two how why what when who just than more most every here inside into very'.split(' '))

export const SEED_POSTS = RAW.map(([topics, author, text], i) => {
  const id = `p${String(i + 1).padStart(3, '0')}`
  const r1 = hash(id + 'age'), r2 = hash(id + 'views'), r3 = hash(id + 'like'), r4 = hash(id + 'share')
  // A few deliberately viral posts outside most personas' interests, to show popularity does not dominate.
  const viral = ['p014', 'p047', 'p086', 'p100'].includes(id)
  const views = Math.round((viral ? 40000 : 800) + r2 * (viral ? 60000 : 9000))
  const likes = Math.round(views * (0.02 + r3 * 0.08))
  const shares = Math.round(likes * (0.05 + r4 * 0.25))
  const tags = [...new Set(text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
    .filter((w) => w.length > 3 && !STOP.has(w) && !/^\d+$/.test(w)))].slice(0, 4)
  return { id, author, text, topics, tags, ageH: Math.round((1 + r1 * 95) * 10) / 10, views, likes, shares, seed: true }
})

export const PERSONAS = [
  { userId: 'ayesha', name: 'Ayesha', bio: 'CS student, builds ML side projects', interests: ['ai', 'space', 'design'], muted: [] },
  { userId: 'bilal', name: 'Bilal', bio: 'Never misses a match, lifts on weekdays', interests: ['cricket', 'fitness', 'gaming'], muted: [] },
  { userId: 'sana', name: 'Sana', bio: 'Eats her way through every city she visits', interests: ['food', 'travel', 'music'], muted: [] },
  { userId: 'omar', name: 'Omar', bio: 'Freelancer saving for his first index fund', interests: ['finance', 'ai'], muted: ['gaming'] },
  { userId: 'zara', name: 'Zara', bio: 'Musician and part-time illustrator', interests: ['music', 'design', 'travel'], muted: [] },
]

// Keyword tagger for new posts without explicit topics (fallback when no AI key is set).
export const TOPIC_KEYWORDS = {
  ai: ['ai', 'model', 'llm', 'neural', 'machine learning', 'prompt', 'gpt', 'embedding', 'dataset', 'bot', 'agent'],
  cricket: ['cricket', 'wicket', 'bowler', 'batting', 'over', 'innings', 't20', 'odi', 'psl', 'century', 'spin'],
  gaming: ['game', 'gaming', 'console', 'esports', 'speedrun', 'rpg', 'controller', 'level', 'playstation', 'xbox'],
  food: ['food', 'recipe', 'chai', 'biryani', 'karahi', 'cook', 'bake', 'restaurant', 'eat', 'dinner', 'lunch'],
  travel: ['travel', 'trip', 'trek', 'hunza', 'skardu', 'flight', 'visa', 'hotel', 'hostel', 'journey', 'tour'],
  fitness: ['gym', 'run', 'running', 'workout', 'deadlift', 'fitness', 'marathon', 'protein', 'stretch', 'yoga'],
  music: ['music', 'song', 'album', 'qawwali', 'tabla', 'synth', 'beat', 'concert', 'guitar', 'raag', 'singer'],
  space: ['space', 'rocket', 'nasa', 'orbit', 'satellite', 'moon', 'mars', 'galaxy', 'telescope', 'star', 'planet'],
  finance: ['money', 'invest', 'stock', 'budget', 'finance', 'rupee', 'dollar', 'tax', 'market', 'savings', 'crypto'],
  design: ['design', 'figma', 'font', 'typography', 'ui', 'ux', 'logo', 'colour', 'color', 'layout', 'portfolio'],
}
