// Scrapes recomplauncher.com game pages for PC builds that are NOT in the
// public pc-catalog.json export (e.g. Longshot, Hookshot, Rekarina,
// Triforce — several live on self-hosted Forgejo instances rather than
// GitHub). Writes supplement.json in the same field shape as pc-catalog
// apps; Dante Launcher merges it add-only over the public catalog.
//
// Zero dependencies (Node >= 20 fetch). Parsing is defensive: any page
// that does not match the expected shape is skipped, and a failure here
// never affects the public catalog.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = 'https://recomplauncher.com';
const UA = 'dante-recomp-supplement/1.0 (+https://github.com/eisora08/dante-recomp-supplement)';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supplement.json');
const CONCURRENCY = 6;

async function fetchText(url, tries = 2) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } catch (e) {
      last = e;
      if (i + 1 < tries) await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw last;
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&rsquo;/g, '\u2019').replace(/&lsquo;/g, '\u2018')
    .replace(/&ldquo;/g, '\u201C').replace(/&rdquo;/g, '\u201D')
    .replace(/&mdash;/g, '\u2014').replace(/&ndash;/g, '\u2013').replace(/&hellip;/g, '\u2026')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function parsePage(html, slug) {
  const titleRaw = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const m = decodeEntities(titleRaw).match(/^(.+?) \u2014 PC recomp of (.+?) \u00b7 RecompLauncher\s*$/);
  let ld = null;
  const ldRaw = (html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s) || [])[1];
  if (ldRaw) { try { ld = JSON.parse(ldRaw); } catch {} }
  const name = (ld && ld.name) || (m && m[1].trim()) || '';
  const game = m ? m[2].trim() : '';
  const systems = String((ld && ld.operatingSystem) || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const blurb = decodeEntities((html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '');
  const ogImage = (html.match(/<meta property="og:image" content="([^"]*)"/) || [])[1] || '';
  // Repo candidates from outbound links, in page order. GitHub builds come
  // as github.com/<owner>/<repo>; self-hosted forges are linked through
  // github.com/git.<host>/<owner>/<repo> (their "Source on GitHub" link)
  // or directly as https://git.<host>/<owner>/<repo>. Both collapse to the
  // 3-segment ref <host>/<owner>/<repo> Dante resolves via the forge API.
  let repo = '';
  const hrefs = [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((x) => x[1]);
  for (const href of hrefs) {
    let u;
    try { u = new URL(href); } catch { continue; }
    const segs = u.pathname.split('/').filter(Boolean);
    if (u.hostname === 'github.com') {
      if (segs[0] === 'elripalda' || segs[1] === 'RecompLauncher') continue;
      if (segs[0] && segs[0].startsWith('git.') && segs.length >= 3) { repo = `${segs[0]}/${segs[1]}/${segs[2].replace(/\.git$/, '')}`; break; }
      if (segs.length === 2) { repo = `${segs[0]}/${segs[1].replace(/\.git$/, '')}`; break; }
    } else if (u.hostname.startsWith('git.') && segs.length >= 2) {
      repo = `${u.hostname}/${segs[0]}/${segs[1].replace(/\.git$/, '')}`;
      break;
    }
  }
  if (!name || !game || !repo) return null;
  if (!systems.includes('windows')) return { skip: 'non-windows' };
  const author = repo.split('/').slice(-2)[0] || '';
  return {
    id: slug,
    name,
    game,
    origin: 'pc',
    repo,
    author,
    systems,
    blurb,
    hero: ogImage,
    cover: ogImage,
    tags: [],
  };
}

async function main() {
  const home = await fetchText(SITE + '/');
  const slugs = [...new Set([...home.matchAll(/href="\/game\/([^"/]+)"/g)].map((x) => x[1]))];
  const catalog = JSON.parse(await fetchText(SITE + '/pc-catalog.json'));
  const knownIds = new Set((catalog.apps || []).map((a) => a.id));
  const knownRepos = new Set((catalog.apps || []).map((a) => String(a.repo || '').toLowerCase()).filter(Boolean));
  const missing = slugs.filter((s) => !knownIds.has(s) && !/(android|mobile|ios|apk)/i.test(s));
  console.log(`slugs=${slugs.length} catalog=${knownIds.size} missing(pc-filtered)=${missing.length}`);

  const apps = [];
  const seenRepos = new Set(knownRepos);
  const stats = { added: 0, nonWindows: 0, unparsed: 0, dupRepo: 0, fetchFailed: 0 };
  let next = 0;
  async function worker() {
    while (next < missing.length) {
      const slug = missing[next++];
      let html;
      try { html = await fetchText(`${SITE}/game/${slug}`); }
      catch { stats.fetchFailed++; continue; }
      const parsed = parsePage(html, slug);
      if (!parsed) { stats.unparsed++; continue; }
      if (parsed.skip) { stats.nonWindows++; continue; }
      const key = parsed.repo.toLowerCase();
      if (seenRepos.has(key)) { stats.dupRepo++; continue; }
      seenRepos.add(key);
      apps.push(parsed);
      stats.added++;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  apps.sort((a, b) => a.id.localeCompare(b.id));
  // Keep the previous timestamp when the app list is unchanged so scheduled
  // runs do not produce empty commits.
  let updated = new Date().toISOString();
  try {
    const prev = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    if (prev && JSON.stringify(prev.apps || []) === JSON.stringify(apps)) updated = prev.updated || updated;
  } catch {}
  const out = { updated, source: SITE, apps };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
  console.log('stats:', JSON.stringify(stats), '| wrote', apps.length, 'apps to supplement.json');
}

main().catch((e) => { console.error('scrape failed:', e.message); process.exit(1); });
