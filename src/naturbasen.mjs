// Henter Naturbasens artssider for fugle (afsnittene Kendetegn og Variation) – kun til internt brug som kilde
import fs from 'node:fs';
const UA = 'DagensFugl/1.0 (https://dagensfugl.dk; dagensfugl1@gmail.com)';
const [fra, til] = (process.env.IDS || '1-1600').split('-').map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (h) => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n)).replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ');
const afsnit = (t, navn) => { const m = t.match(new RegExp(navn + ' : ([\\s\\S]*?) Rediger afsnit')); return m ? m[1].trim() : null; };
fs.mkdirSync('tjek', { recursive: true });
const ud = [];
for (let id = fra; id <= til; id++) {
  try {
    const r = await fetch(`https://www.naturbasen.dk/art/${id}/x`, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    if (r.ok && /\/art\/\d+/.test(r.url)) {
      const t = strip(await r.text());
      if (/Dyreriget \/ Fugle \//.test(t)) {
        const titel = (t.match(/Riger \/ Dyreriget \/ Fugle \/ [^/]+ \/ [^/]+ \/ ([^:]+?) Kendetegn/) || [])[1] || null;
        const sci = (t.match(/<i>([A-Z][a-z]+ [a-z]+)<\/i>/) || [])[1] || (t.match(/\(([A-Z][a-z]+ [a-z]+)\)/) || [])[1] || null;
        ud.push({ id, url: r.url, titel, sci, kendetegn: afsnit(t, 'Kendetegn'), variation: afsnit(t, 'Variation'), hoved: t.slice(0, 400) });
      }
    }
  } catch (e) { console.log(id, e.message); }
  if (id % 100 === 0) { console.log(id, ud.length); fs.writeFileSync('tjek/naturbasen.json', JSON.stringify(ud, null, 1)); }
  await sleep(1200);
}
fs.writeFileSync('tjek/naturbasen.json', JSON.stringify(ud, null, 1));
console.log('Færdig', ud.length);
