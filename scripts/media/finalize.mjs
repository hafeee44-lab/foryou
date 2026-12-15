// Turn visually approved picks into public/media/<id>.jpg + backend/media.json + public/media/CREDITS.md.
// Usage: node scripts/media/finalize.mjs <candDir>   (reads scripts/media/picks.json: {id: {k, alt}})
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'
const here = path.dirname(new URL(import.meta.url).pathname)
const root = path.resolve(here, '../..')
const cand = process.argv[2]
const cands = JSON.parse(fs.readFileSync(path.join(cand, 'candidates.json'), 'utf8'))
const picks = JSON.parse(fs.readFileSync(path.join(here, 'picks.json'), 'utf8'))
const mediaFile = path.join(root, 'backend/media.json')
const stateFile = path.join(here, 'state.json')
const media = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {}
const LIC = { cc0: 'CC0', pdm: 'Public Domain', by: 'CC BY', 'by-sa': 'CC BY-SA' }
const write = () => {
  const sorted = Object.fromEntries(Object.entries(media).sort())
  fs.writeFileSync(stateFile, JSON.stringify(sorted, null, 1))
  const pub = Object.fromEntries(Object.entries(sorted).map(([id, { src, w, h, alt, labels, credit, sourceUrl, license }]) => [id, { src, w, h, alt, labels, credit, sourceUrl, license }]))
  fs.writeFileSync(mediaFile + '.tmp', JSON.stringify(pub, null, 2) + '\n'); fs.renameSync(mediaFile + '.tmp', mediaFile)
  const lines = ['# Image credits', '', 'Photos sourced via Openverse (openverse.org). Resized to max 1000 px. Labels from AWS Rekognition DetectLabels.', '',
    ...Object.entries(sorted).map(([id, m]) => `- ${id}: "${m.title || m.alt}" by ${m.creator}, ${m.licenseLabel}, ${m.sourceUrl}`)]
  fs.writeFileSync(path.join(root, 'public/media/CREDITS.md'), lines.join('\n') + '\n')
}
const errors = []
for (const [id, p] of Object.entries(picks)) {
  const c = (cands[id] || []).find(x => x.k === p.k); if (!c) { errors.push(`${id}: no candidate ${p.k}`); continue }
  const out = path.join(root, 'public/media', `${id}.jpg`)
  if (media[id]?.candidateK !== p.k || !fs.existsSync(out)) {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-Z', '1000', '--setProperty', 'formatOptions', '70', c.file, '--out', out], { stdio: 'ignore' })
    if (fs.statSync(out).size > 200_000) execFileSync('sips', ['-s', 'format', 'jpeg', '-Z', '900', '--setProperty', 'formatOptions', '55', c.file, '--out', out], { stdio: 'ignore' })
    delete media[id]
  }
  const dims = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', out]).toString()
  const w = +dims.match(/pixelWidth: (\d+)/)[1], h = +dims.match(/pixelHeight: (\d+)/)[1]
  let labels = media[id]?.labels
  if (!labels) {
    try {
      const r = JSON.parse(execFileSync('aws', ['rekognition', 'detect-labels', '--image-bytes', `fileb://${out}`, '--max-labels', '8', '--min-confidence', '80', '--region', 'ap-southeast-2', '--output', 'json'], { env: { ...process.env, AWS_EC2_METADATA_DISABLED: 'true' } }).toString())
      labels = r.Labels.map(l => l.Name)
    } catch (e) { errors.push(`${id}: rekognition ${e.message.split('\n')[0]}`); labels = [] }
  }
  const lic = LIC[c.license] ? `${LIC[c.license]}${c.license_version && !['cc0', 'pdm'].includes(c.license) ? ' ' + c.license_version : ''}` : c.license.toUpperCase()
  media[id] = { src: `/media/${id}.jpg`, w, h, alt: p.alt, labels, credit: `${c.creator || 'Unknown'} · ${lic} · Openverse`, sourceUrl: c.foreign_landing_url, license: c.license,
    creator: c.creator || 'Unknown', title: c.title, licenseLabel: lic, candidateK: p.k }
  write()
  console.log(id, w, h, Math.round(fs.statSync(out).size / 1024) + 'KB', labels.join(','))
}
// drop entries no longer picked
for (const id of Object.keys(media)) if (!picks[id]) delete media[id]
write()
if (errors.length) console.log('ERRORS\n' + errors.join('\n'))
