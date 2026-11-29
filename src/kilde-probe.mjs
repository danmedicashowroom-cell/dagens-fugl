// Henter et par sider fra Naturbasen og DOF, så strukturen kan undersøges (kun internt brug)
import fs from 'node:fs';
const UA = 'DagensFugl/1.0 (https://dagensfugl.dk; dagensfugl1@gmail.com)';
fs.mkdirSync('tjek', { recursive: true });
const urls = process.argv.slice(2);
for (const [i, u] of urls.entries()) {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    const t = await r.text();
    fs.writeFileSync(`tjek/side-${i}.html`, `<!-- ${u} → ${r.url} ${r.status} -->\n` + t);
    console.log(i, r.status, r.url, t.length);
  } catch (e) { console.log(i, 'fejl', u, e.message); }
  await new Promise((r) => setTimeout(r, 1500));
}
