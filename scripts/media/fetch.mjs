// Search Openverse for each post query and download candidates for visual review.
// Usage: node scripts/media/fetch.mjs <scratchDir> [ids...]
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'
const here = path.dirname(new URL(import.meta.url).pathname)
const Q = JSON.parse(fs.readFileSync(path.join(here, 'queries.json'), 'utf8'))
const out = process.argv[2]; const only = process.argv.slice(3)
fs.mkdirSync(out, { recursive: true })
const candFile = path.join(out, 'candidates.json')
const cands = fs.existsSync(candFile) ? JSON.parse(fs.readFileSync(candFile, 'utf8')) : {}
const N = 4
for (const [id, q] of Object.entries(Q)) {
  if (only.length && !only.includes(id)) continue
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&license=cc0,pdm,by,by-sa&page_size=20&mature=false&extension=jpg`
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'ripple-demo-media/1.0' } })
    if (!r.ok) { console.log(id, 'search', r.status); continue }
    const res = (await r.json()).results.filter(x => (x.width || 1000) >= 600)
    cands[id] = []
    for (const x of res) {
      if (cands[id].length >= N) break
      const k = cands[id].length
      const f = path.join(out, `${id}_${k}.jpg`)
      try {
        const ir = await fetch(x.url, { headers: { 'User-Agent': 'ripple-demo-media/1.0' }, signal: AbortSignal.timeout(15000) })
        if (!ir.ok) continue
        fs.writeFileSync(f, Buffer.from(await ir.arrayBuffer()))
        execFileSync('sips', ['-s', 'format', 'jpeg', '-Z', '360', f, '--out', path.join(out, `t_${id}_${k}.jpg`)], { stdio: 'ignore' })
        cands[id].push({ k, file: f, title: x.title, creator: x.creator, license: x.license, license_version: x.license_version, foreign_landing_url: x.foreign_landing_url, url: x.url })
      } catch { }
    }
    console.log(id, q, cands[id].length)
  } catch (e) { console.log(id, 'err', e.message) }
  fs.writeFileSync(candFile, JSON.stringify(cands, null, 1))
}
