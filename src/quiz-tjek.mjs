// Engangstjek til quizzen (kører i GitHub Actions, hvor der er adgang til xeno-canto, iNaturalist m.fl.)
// 1. Lyde: længde, type og kvalitet for alle optagelser i brug + kandidater (A-optagelser) pr. art
// 2. Fotos: hvilken observation hvert quizfoto hører til, og iNaturalists annotationer (køn, livsstadie)
// 3. Kilder til dragtkendetegn: Lex (Den Store Danske) og Naturhistorisk Museums Naturlex (råtekst, kun til internt brug)
// Resultatet lægges i tjek/ og skubbes til grenen quiz-tjek.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'tjek');
fs.mkdirSync(path.join(OUT, 'kilder'), { recursive: true });
const XC_KEY = process.env.XC_KEY || '';
const UA = 'DagensFugl/1.0 (https://dagensfugl.dk; dagensfugl1@gmail.com)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const last = new Map();
const DELAY = { 'xeno-canto.org': 1000, 'api.inaturalist.org': 1100, 'www.inaturalist.org': 1500, default: 600 };
async function get(url, type = 'json') {
  const host = new URL(url).host;
  for (let a = 1; a <= 4; a++) {
    const w = (last.get(host) || 0) + (DELAY[host] ?? DELAY.default) - Date.now();
    if (w > 0) await sleep(w);
    last.set(host, Date.now());
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: type === 'json' ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return null;
      if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
      if (!r.ok) return null;
      return type === 'json' ? await r.json() : await r.text();
    } catch (e) {
      if (a === 4) { console.log(`  fejl: ${url} ${e.message}`); return null; }
      await sleep(3000 * a * a);
    }
  }
}
const q = encodeURIComponent;
const DL = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'danske-liste.json'), 'utf8'));
const species = fs.readdirSync(path.join(ROOT, 'data', 'cache')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cache', f), 'utf8'))).filter((d) => d.key && d.names);
const xcId = (s) => String(s?.page || '').match(/xeno-canto\.org\/(\d+)/)?.[1];
const save = (f, o) => fs.writeFileSync(path.join(OUT, f), JSON.stringify(o, null, 1));
const only = (process.env.DELE || 'lyd,foto,tekst').split(',');

// ---------- 1. Lyde ----------
if (only.includes('lyd') && XC_KEY) {
  const lyde = [];
  for (const [i, d] of species.entries()) {
    const so = d.sound;
    if (!so) continue;
    const used = [...new Map([so, ...(so.kinds || [])].map((s) => [xcId(s), s])).entries()].filter(([id]) => id);
    if (!used.length) continue;
    const cur = [];
    for (const [id, s] of used) {
      const r = (await get(`https://xeno-canto.org/api/3/recordings?query=${q(`nr:${id}`)}&key=${q(XC_KEY)}`))?.recordings?.[0];
      cur.push({ id, kind: s.kind || 'main', length: r?.length || null, type: r?.type || s.type, q: r?.q || s.q, also: (r?.also || []).filter(Boolean).length, cnt: r?.cnt || null });
    }
    const cand = ((await get(`https://xeno-canto.org/api/3/recordings?query=${q(`sp:"${d.names.accepted}" q:A`)}&per_page=500&key=${q(XC_KEY)}`))?.recordings || [])
      .map((r) => ({ id: r.id, length: r.length, type: r.type, q: r.q, also: (r.also || []).filter(Boolean).length, cnt: r.cnt, lic: r.lic, rec: r.rec }));
    lyde.push({ key: d.key, da: d.names.da, sci: d.names.accepted, region: d.region, cur, cand });
    if (i % 50 === 0) { console.log(`lyd ${i}/${species.length}`); save('lyde.json', lyde); }
  }
  save('lyde.json', lyde);
}

// ---------- 2. Fotos: observation og annotationer ----------
const ATTR = { 1: 'livsstadie', 9: 'køn', 22: 'spor', 17: 'levende' };
const VAL = { 2: 'voksen', 8: 'ungfugl', 7: 'æg', 5: 'unge', 6: 'unge', 10: 'hun', 11: 'han', 19: 'død', 18: 'levende', 24: 'organisme' };
if (only.includes('foto')) {
  const dk = species.filter((d) => d.region === 'dk');
  const fotos = {};
  const obsOf = {};
  for (const [i, d] of dk.entries()) {
    for (const ph of (d.photos?.curated || []).slice(0, 6)) {
      const html = await get(`https://www.inaturalist.org/photos/${ph.id}`, 'text');
      const ids = [...new Set([...(html || '').matchAll(/\/observations\/(\d{3,})/g)].map((m) => m[1]))].slice(0, 5);
      fotos[ph.id] = { key: d.key, obs: ids };
      ids.forEach((o) => { obsOf[o] = obsOf[o] || []; obsOf[o].push(ph.id); });
    }
    if (i % 25 === 0) { console.log(`foto ${i}/${dk.length}`); save('fotos.json', fotos); }
  }
  const all = Object.keys(obsOf);
  for (let i = 0; i < all.length; i += 100) {
    const r = await get(`https://api.inaturalist.org/v1/observations/${all.slice(i, i + 100).join(',')}?per_page=100`);
    for (const o of r?.results || []) {
      const photoIds = new Set((o.photos || []).map((p) => String(p.id)));
      const ann = (o.annotations || []).map((a) => ({ a: ATTR[a.controlled_attribute_id] || a.controlled_attribute_id, v: VAL[a.controlled_value_id] || a.controlled_value_id, score: a.vote_score }));
      for (const pid of obsOf[o.id] || []) {
        if (!photoIds.has(String(pid))) continue; // kun når fotoet faktisk hører til observationen
        Object.assign(fotos[pid], { obsId: o.id, taxon: o.taxon?.name, ann, nPhotos: o.photos?.length || 0, date: o.observed_on || null });
      }
    }
    console.log(`obs ${i}/${all.length}`);
  }
  save('fotos.json', fotos);
}

// ---------- 3. Kildetekster ----------
const strip = (h) => String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|h\d|li|div)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&[a-z]+;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
const slug = (s) => s.toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
if (only.includes('tekst')) {
  const dk = species.filter((d) => d.region === 'dk' && d.names.da);
  for (const [i, d] of dk.entries()) {
    const da = d.names.da;
    const out = { key: d.key, da, sci: d.names.accepted };
    // Lex (Den Store Danske) og Store norske leksikon: søg på det videnskabelige navn, og brug kun en artikel,
    // der selv nævner navnet (så vi ikke får en slægts- eller familieartikel)
    for (const [k, host] of [['lex', 'lex.dk'], ['snl', 'snl.no']]) {
      const hits = (await get(`https://${host}/api/v1/search?query=${q(d.names.accepted)}&limit=5`)) || [];
      for (const h of hits) {
        const a = h.article_url_json ? await get(h.article_url_json) : null;
        const tekst = strip(a?.xhtml_body);
        if (a && tekst.includes(d.names.accepted)) { out[k] = { url: a.url || h.article_url, titel: a.title, tekst: tekst.slice(0, 6000) }; break; }
      }
      if (!out[k]) {
        const a = await get(`https://${host}/${q(da.toLowerCase().replace(/ /g, '_'))}.json`);
        if (a?.xhtml_body && k === 'lex') out[k] = { url: a.url, titel: a.title, tekst: strip(a.xhtml_body).slice(0, 6000) };
      }
    }
    for (const s of [...new Set([slug(da), da.toLowerCase().replace(/ /g, '-')])]) {
      const u = `https://naturhistoriskmuseum.dk/viden-forskning/naturlex/fugle/${s}`;
      const h = await get(u, 'text');
      if (h && /Beskrivelse/i.test(h)) { out.naturlex = { url: u, tekst: strip(h).replace(/^[\s\S]*?(?=Beskrivelse)/, '').slice(0, 4000) }; break; }
    }
    fs.writeFileSync(path.join(OUT, 'kilder', `${d.key}.json`), JSON.stringify(out, null, 1));
    if (i % 50 === 0) console.log(`tekst ${i}/${dk.length}`);
  }
}
// ---------- 4. Wikipedia: afsnittet om udseende (en + da) ----------
if (only.includes('wiki')) {
  const dk = species.filter((d) => d.region === 'dk' && d.wikidata?.id);
  const ud = [];
  for (const [i, d] of dk.entries()) {
    const wd = await get(`https://www.wikidata.org/wiki/Special:EntityData/${d.wikidata.id}.json`);
    const links = wd?.entities?.[d.wikidata.id]?.sitelinks || {};
    const out = { key: d.key, da: d.names.da, sci: d.names.accepted };
    for (const lang of ['da', 'en']) {
      const title = links[`${lang}wiki`]?.title; if (!title) continue;
      const api = `https://${lang}.wikipedia.org/w/api.php?format=json&formatversion=2&action=parse&page=${q(title)}`;
      const secs = (await get(`${api}&prop=sections`))?.parse?.sections || [];
      const want = lang === 'en' ? /^(description|identification|appearance|plumage|characteristics)/i : /^(kendetegn|udseende|beskrivelse|dragt|fjerdragt)/i;
      const hits = secs.filter((x) => want.test(x.line.replace(/<[^>]+>/g, '')));
      let tekst = '';
      for (const h of hits.slice(0, 3)) {
        const html = (await get(`${api}&prop=text&section=${h.index}`))?.parse?.text || '';
        tekst += strip(html.replace(/<sup[\s\S]*?<\/sup>/g, '').replace(/<table[\s\S]*?<\/table>/g, '')) + '\n';
      }
      if (tekst.trim()) out[lang] = { url: `https://${lang}.wikipedia.org/wiki/${q(title.replace(/ /g, '_'))}`, titel: title, tekst: tekst.slice(0, 8000) };
    }
    ud.push(out);
    if (i % 50 === 0) { console.log(`wiki ${i}/${dk.length}`); save('wiki.json', ud); }
  }
  save('wiki.json', ud);
}
console.log('Færdig.');
