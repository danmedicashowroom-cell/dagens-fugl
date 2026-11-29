// Måler, hvor meget fuglelyd der faktisk er i hver optagelse (kører i GitHub Actions med ffmpeg).
// For hver optagelse: samlet længde, sekunder med tydelig lyd (over baggrundsstøjen) og forskel mellem lyd og støj (dB).
// Optagelser med lidt eller svag lyd får målt op til 8 alternativer fra xeno-canto (A-kvalitet, samme lydtype).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'tjek'); fs.mkdirSync(OUT, { recursive: true });
const XC_KEY = process.env.XC_KEY || '';
const UA = 'DagensFugl/1.0 (https://dagensfugl.dk; dagensfugl1@gmail.com)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastXc = 0;
async function xc(url, bin) {
  for (let a = 1; a <= 4; a++) {
    const next = Math.max(lastXc + 700, Date.now()); lastXc = next; const w = next - Date.now(); if (w > 0) await sleep(w);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return bin ? Buffer.from(await r.arrayBuffer()) : await r.json();
    } catch (e) { if (a === 4) { console.log(`  fejl ${url}: ${e.message}`); return null; } await sleep(3000 * a * a); }
  }
}
const secs = (t) => { const p = String(t || '').split(':').map(Number); return p.length === 2 ? p[0] * 60 + p[1] : NaN; };
// Lydniveau i 50 ms-vinduer → støjgulv (20 %-fraktil), aktiv lyd = vinduer ≥ 12 dB over støjgulvet
async function analyse(id) {
  const buf = await xc(`https://xeno-canto.org/${id}/download`, true);
  if (!buf) return null;
  const f = `/tmp/xc-${id}`; fs.writeFileSync(f, buf);
  try {
    const pcm = execFileSync('ffmpeg', ['-v', 'quiet', '-t', '90', '-i', f, '-ac', '1', '-ar', '16000', '-af', 'highpass=f=1000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
    const n = 800; const db = [];
    for (let i = 0; i + n * 2 <= pcm.length; i += n * 2) {
      let s = 0; for (let j = 0; j < n; j++) { const v = pcm.readInt16LE(i + j * 2) / 32768; s += v * v; }
      db.push(10 * Math.log10(s / n + 1e-12));
    }
    if (!db.length) return null;
    const sorted = [...db].sort((a, b) => a - b);
    const floor = sorted[Math.floor(sorted.length * 0.2)]; const top = sorted[Math.floor(sorted.length * 0.98)];
    const active = db.filter((x) => x >= floor + 12).length * 0.05;
    return { len: +(db.length * 0.05).toFixed(1), aktiv: +active.toFixed(1), snr: +(top - floor).toFixed(1), peak: +top.toFixed(1) };
  } catch (e) { return null; } finally { fs.rmSync(f, { force: true }); }
}

const L = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  .sort((a, b) => (a.key === 'leucophaeus-atricilla' ? -1 : b.key === 'leucophaeus-atricilla' ? 1 : 0));
const res = [];
const weak = (a) => a && (a.aktiv < 3 || a.snr < 18);
async function one(s) {
  const row = { key: s.key, da: s.da, sci: s.sci, region: s.region, cur: [] };
  for (const c of s.cur) row.cur.push({ ...c, ...(await analyse(c.id)) });
  if (row.cur.some(weak) || s.key === 'leucophaeus-atricilla') {
    row.alt = [];
    for (const c of (s.key === 'leucophaeus-atricilla' ? row.cur : row.cur.filter(weak))) {
      const call = /call/i.test(c.type || '') && !/song/i.test(c.type || '');
      const cands = (s.cand || []).filter((r) => String(r.id) !== String(c.id) && r.also <= 1 && secs(r.length) >= 8 && secs(r.length) <= 90
        && (call ? /call/i.test(r.type) && !/song/i.test(r.type) : /song/i.test(r.type))).slice(0, 8);
      for (const r of cands) row.alt.push({ for: c.id, ...r, ...(await analyse(r.id)) });
    }
  }
  return row;
}
let next = 0; let done = 0;
async function worker() {
  while (next < L.length) {
    const s = L[next++];
    res.push(await one(s));
    if (++done % 50 === 0) { console.log(`${done}/${L.length}`); fs.writeFileSync(path.join(OUT, 'lyd-analyse.json'), JSON.stringify(res, null, 1)); }
  }
}
await Promise.all([1, 2, 3, 4].map(worker));
fs.writeFileSync(path.join(OUT, 'lyd-analyse.json'), JSON.stringify(res, null, 1));
console.log('Færdig.');
