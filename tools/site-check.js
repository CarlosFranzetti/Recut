#!/usr/bin/env node
/* tools/site-check.js (N1, Brand team): checks the demo site in headless Chromium. For the root page, the machines page and every page under
 * site/, at 1280 and 390 px wide: it loads with no console error or page error, no failed request (network failure or
 * HTTP status 400 or more), no horizontal overflow; every internal link (a, link, img, source, video, track, script)
 * resolves to a file the site would serve. Also: every page has the icon, apple-touch-icon, manifest, theme-color and
 * Open Graph tags, and every file those tags name exists.
 * The stand-in server reads .vercelignore and answers 404 for what it ignores, as Vercel would not upload it.
 * Screenshots go to tools/out/site-check/<page>-<width>.png (git-ignored).
 * Usage: node tools/site-check.js [--no-shots]        Exit 0 when every check passes. */
'use strict';
var fs = require('fs'), path = require('path'), http = require('http');
var ROOT = path.resolve(__dirname, '..'), OUT = path.join(ROOT, 'tools', 'out', 'site-check');
var SHOTS = process.argv.indexOf('--no-shots') < 0;
var WIDTHS = [1280, 390];
var passed = 0, failed = [];
function ok(c, m) { if (c) passed++; else { failed.push(m); console.log('FAIL: ' + m); } }

function ignored() { // .vercelignore, gitignore-style (the subset it uses: anchored paths, bare names, # comments)
  var rules = [];
  fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8').split('\n').forEach(function (l) {
    l = l.trim(); if (!l || l[0] === '#') return;
    rules.push({ anchored: l[0] === '/', p: l.replace(/^\//, '').replace(/\/$/, '') });
  });
  return function (rel) {
    return rules.some(function (r) {
      if (r.anchored) return rel === r.p || rel.indexOf(r.p + '/') === 0;
      if (r.p.indexOf('*') >= 0) { var re = new RegExp('^' + r.p.replace(/[.+]/g, '\\$&').replace(/\*/g, '.*') + '$'); return rel.split('/').some(function (s) { return re.test(s); }); }
      return rel.split('/').indexOf(r.p) >= 0;
    });
  };
}
var types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webm': 'video/webm', '.mp4': 'video/mp4', '.vtt': 'text/vtt', '.wav': 'audio/wav',
  '.WAV': 'audio/wav', '.md': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
function serve() {
  var isIgn = ignored();
  var srv = http.createServer(function (req, res) {
    var u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/api/separate') { res.setHeader('content-type', 'application/json'); return res.end(fs.readFileSync(path.join(ROOT, 'hosted', 'separate.json'))); }
    var rel = u.replace(/^\//, '');
    var f = path.join(ROOT, rel);
    try {
      if (isIgn(rel.replace(/\/$/, ''))) throw new Error('ignored');
      if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
      var b = fs.readFileSync(f); res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream'); res.end(b);
    } catch (e) { res.statusCode = 404; res.end('not found'); }
  });
  return new Promise(function (r) { srv.listen(0, '127.0.0.1', function () { r(srv); }); });
}

(async function () {
  var pages = ['index.html', 'machines/index.html'].concat(fs.readdirSync(path.join(ROOT, 'site')).filter(function (f) { return /\.html$/.test(f); }).sort().map(function (f) { return 'site/' + f; }));
  var pw = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright');
  fs.mkdirSync(OUT, { recursive: true });
  var srv = await serve(), base = 'http://127.0.0.1:' + srv.address().port;
  var browser = await pw.chromium.launch();
  var checkedLinks = {};
  try {
    for (var pg of pages) for (var w of WIDTHS) {
      var tag = pg + ' @' + w;
      var page = await browser.newPage({ viewport: { width: w, height: 800 } });
      var errs = [], bad = [];
      page.on('console', function (m) { if (m.type() === 'error') errs.push(m.text()); });
      page.on('pageerror', function (e) { errs.push('pageerror: ' + e.message); });
      page.on('requestfailed', function (r) { bad.push('failed ' + r.url() + ' ' + (r.failure() || {}).errorText); });
      page.on('response', function (r) { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
      await page.goto(base + '/' + pg, { waitUntil: 'load' });
      await page.waitForTimeout(700);
      ok(errs.length === 0, tag + ': console errors: ' + errs.join(' | '));
      ok(bad.length === 0, tag + ': failed requests: ' + bad.join(' | '));
      var ov = await page.evaluate(function () { return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; });
      ok(ov.sw <= ov.cw, tag + ': horizontal overflow (scrollWidth ' + ov.sw + ' > ' + ov.cw + ')');
      if (w === WIDTHS[0]) {
        var meta = await page.evaluate(function () {
          var q = function (s) { return !!document.querySelector(s); };
          return { icon: q('link[rel=icon][href$=".svg"]'), ico: q('link[rel=icon][href$=".ico"]'), touch: q('link[rel=apple-touch-icon]'), man: q('link[rel=manifest]'), th: q('meta[name=theme-color]'),
            ogt: q('meta[property="og:title"]'), ogd: q('meta[property="og:description"]'), ogi: q('meta[property="og:image"]'), d: q('meta[name=description]'), title: document.title };
        });
        Object.keys(meta).forEach(function (k) { if (k !== 'title') ok(meta[k], tag + ': head tag missing: ' + k); });
        ok(meta.title.length > 2, tag + ': empty title');
        // every internal reference resolves (the browser's own loads were counted above; this also covers links never fetched)
        var refs = await page.evaluate(function () {
          var out = []; document.querySelectorAll('a[href],link[href],img[src],source[src],video[src],video[poster],track[src],script[src],meta[property="og:image"]').forEach(function (e) {
            var v = e.getAttribute('href') || e.getAttribute('src') || e.getAttribute('poster') || e.getAttribute('content'); if (v) out.push(new URL(v, document.baseURI).href);
          }); return out; });
        for (var u of refs) {
          if (u.indexOf(base) !== 0) continue;
          var clean = u.split('#')[0]; if (checkedLinks[clean] !== undefined) continue;
          var r = await page.request.get(clean); checkedLinks[clean] = r.status();
          ok(r.status() === 200, tag + ': link ' + clean.replace(base, '') + ' answers ' + r.status());
          if (/#/.test(u) && /\.html$|\/$/.test(clean)) { /* anchors are checked below for same-site pages */ }
        }
        // in-page anchors
        var anchors = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('a[href^="#"]'), function (a) { return a.getAttribute('href'); }).filter(function (h) { return h.length > 1; }); });
        for (var a of anchors) ok(await page.evaluate(function (h) { return !!document.getElementById(h.slice(1)); }, a), tag + ': anchor ' + a + ' has no target');
      }
      if (SHOTS) await page.screenshot({ path: path.join(OUT, pg.replace(/\//g, '_').replace(/\.html$/, '') + '-' + w + '.png'), fullPage: true });
      await page.close();
    }
    // credits: the table must have been drawn from THIRD_PARTY.md (at least one card, no error text)
    var cp = await browser.newPage({ viewport: { width: 390, height: 800 } });
    await cp.goto(base + '/site/credits.html'); await cp.waitForTimeout(800);
    var n = await cp.evaluate(function () { return document.querySelectorAll('#credits .credit').length; });
    var rows = fs.readFileSync(path.join(ROOT, 'THIRD_PARTY.md'), 'utf8').split('\n').filter(function (l) { return /^\s*\|/.test(l); }).length - 2;
    ok(n === rows, 'credits.html draws ' + n + ' cards, THIRD_PARTY.md has ' + rows + ' rows');
    // video page: the timed list has one entry per caption
    var vp = await browser.newPage({ viewport: { width: 390, height: 800 } });
    await vp.goto(base + '/site/video.html'); await vp.waitForTimeout(800);
    var caps = JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'video', 'captions.json'), 'utf8')).length;
    ok(await vp.evaluate(function () { return document.querySelectorAll('#timed li button').length; }) === caps, 'video.html timed list has one line per caption (' + caps + ')');
  } finally { await browser.close(); srv.close(); }
  console.log(failed.length ? failed.length + ' FAILED, ' + passed + ' passed' : 'OK: ' + passed + ' checks passed');
  process.exit(failed.length ? 1 : 0);
})().catch(function (e) { console.error(e && e.stack || e); process.exit(2); });
