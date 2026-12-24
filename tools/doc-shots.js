#!/usr/bin/env node
/* tools/doc-shots.js (N1, Brand team): makes every file of docs/screenshots/ from the app as it is now, in headless
 * Chromium, so the set can be remade whenever the name, the logo or a panel changes. Each file keeps its pixel size:
 *   app-*.png            1440 x 900, /app/?demo=1 (the demo song), one view each
 *   panel-<n>.png        the panel's SVG on /app/solo/<n>.html at a 1280 x 816 window (its own size)
 *   solo-<n>-desktop.png 1280 x 816, /app/solo/<n>.html, playing
 *   solo-<n>-phone.png   390 px wide at deviceScaleFactor 3 (1170 px), the whole page
 *   studio-playing.png   1440 x 900, /legacy/dub-studio/ playing in mainA;  studio-rack.png  its processors rack
 * app-ab.png and app-import-report.png need a recording to import. None is in the repository, so the script first
 * renders 32 bars of the app's own demo song offline (Host.render, about half a minute) and imports that file through
 * the Import dialog; nothing is separated (the static server answers /api/separate as the hosted site does), so the
 * report is the mix-only one. Nobody has listened to any of this: these are pictures.
 *
 * Usage: node tools/doc-shots.js [--out <dir>] [--list] [name ...]      (names without .png; default: all of them)
 * Needs Playwright (PLAYWRIGHT_PATH, default /opt/node22/lib/node_modules/playwright). Exits 1 if a shot fails or its
 * size is not the one listed here; the other shots are still made. */
'use strict';
var fs = require('fs'), path = require('path'), http = require('http');
var ROOT = path.resolve(__dirname, '..');
var OUT = path.join(ROOT, 'docs', 'screenshots'), TMP = path.join(ROOT, 'tools', 'out', 'doc-shots');
var argv = process.argv.slice(2), only = [], LIST = false;
for (var ai = 0; ai < argv.length; ai++) {
  if (argv[ai] === '--out') OUT = path.resolve(argv[++ai]);
  else if (argv[ai] === '--list') LIST = true;
  else only.push(argv[ai].replace(/\.png$/, ''));
}

function serve() { // the same plain static server as tools/site-shots.js, on a free port
  var types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.wav': 'audio/wav', '.WAV': 'audio/wav', '.md': 'text/plain', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
  var srv = http.createServer(function (req, res) {
    var u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/api/separate') { res.setHeader('content-type', 'application/json'); return res.end(fs.readFileSync(path.join(ROOT, 'hosted', 'separate.json'))); }
    var f = path.join(ROOT, u); if (f.indexOf(ROOT) !== 0) { res.statusCode = 403; return res.end(); }
    try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); var b = fs.readFileSync(f);
      res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream'); res.end(b); } catch (e) { res.statusCode = 404; res.end('not found'); }
  });
  return new Promise(function (ok) { srv.listen(0, '127.0.0.1', function () { ok(srv); }); });
}
function pngSize(file) { var b = fs.readFileSync(file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; }

var base = '', browser = null, refWav = null;
var APP = { width: 1440, height: 900 }, SOLO = { width: 1280, height: 816 };

// ---- the app (demo song) ---------------------------------------------------------------------------------------
async function app(page) {
  await page.goto(base + '/app/?demo=1'); await page.waitForTimeout(1500);
  await page.click('#start-audio'); await page.waitForTimeout(1000);
}
var view = function (page, name) { return page.click('button[aria-label^="' + name + '"]'); };
var play = function (page) { return page.click('button[aria-label="Play"]'); };
async function addTrack(page, item) { await page.click('button:has-text("+ track")'); await page.waitForTimeout(400); await page.click('button:text-is("' + item + '")'); await page.waitForTimeout(1500); }
var unselect = function (page) { return page.evaluate(function () { window.getSelection().removeAllRanges(); }); }; // a double-click selects a word
// open the device window of a track's instrument: select the row, then double-click the head of its device box
async function openInstrument(page, track, viewName) {
  await page.locator('.se-row', { hasText: new RegExp('^' + track) }).first().locator('.se-name, .se-label, span').first().click({ timeout: 4000 }).catch(function () {});
  await page.waitForTimeout(500);
  var dev = page.locator('.se-chain .se-dev').nth(1);
  var bb = await dev.boundingBox();
  await page.mouse.dblclick(bb.x + 60, bb.y + 14); await page.waitForTimeout(1200); await unselect(page);
  if (viewName) { await page.locator('.wn-win button:text-is("' + viewName + '")').first().click({ timeout: 3000 }).catch(function () {}); await page.waitForTimeout(800); }
  await page.waitForTimeout(6000); // the toast about the new window goes first
}
async function launch(page, section) { // Sections view: the launch button of one section (jumps there and loops it)
  await page.locator('button.cv-launch').nth(section).click(); await page.waitForTimeout(400);
  if (await page.locator('button[aria-label="Play"]').count()) await play(page);
}
async function renderRef(page) { // 32 bars of the demo song (mainA) as a WAV in tools/out/doc-shots/, made once per run
  if (refWav) return refWav;
  fs.mkdirSync(TMP, { recursive: true });
  var file = path.join(TMP, 'demo-bars-40-72.wav');
  var b64 = await page.evaluate(async function () {
    var h = window.Host.create(); if (h.load && window.Song.document) h.load(window.Song.document());
    var buf = await h.render({ from: 40, to: 72, tail: 2 });
    var wav = new Uint8Array(h.wav(buf)), s = '';
    for (var i = 0; i < wav.length; i += 32768) s += String.fromCharCode.apply(null, wav.subarray(i, i + 32768));
    return btoa(s);
  });
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  return (refWav = file);
}
async function importRef(page) { // Import… with the rendered file, "Analyse the mix" where it asks about stems; waits for the import to land
  var file = await renderRef(page);
  var chooser = page.waitForEvent('filechooser', { timeout: 20000 });
  await page.click('#frame button:text-is("Import…")');
  var again = page.locator('button:text-is("Replace"), button:text-is("Discard"), button:text-is("Continue")'); // the demo song is unsaved
  await page.waitForTimeout(600);
  if (await again.count()) await again.first().click();
  await (await chooser).setFiles(file);
  var done = page.waitForFunction(function () { return /Imported demo-bars/.test(document.body.textContent); }, null, { timeout: 420000 });
  var mix = page.locator('button:text-is("Analyse the mix"), button:text-is("Skip: analyse the mix")');
  await Promise.race([mix.first().waitFor({ timeout: 120000 }).then(function () { return mix.first().click(); }).catch(function () {}), done]);
  await done; await page.waitForTimeout(1500);
}

var SHOTS = [];
function shot(name, size, vp, dsf, fn) { SHOTS.push({ name: name, size: size, vp: vp, dsf: dsf || 1, fn: fn }); }
var A = [1440, 900];

shot('app-system-editor', A, APP, 1, async function (p) { await app(p); await play(p); await p.waitForTimeout(2800); });
shot('app-step-view', A, APP, 1, async function (p) { await app(p); await view(p, 'Step View'); await play(p); await p.waitForTimeout(2800); });
shot('app-mixer', A, APP, 1, async function (p) { await app(p); await view(p, 'Mixer'); await play(p); await p.waitForTimeout(6200); });
shot('app-clips', A, APP, 1, async function (p) { await app(p); await view(p, 'Sections'); await launch(p, 3); await p.waitForTimeout(2600); });
shot('app-export', A, APP, 1, async function (p) {
  await app(p); await view(p, 'Sections'); await p.click('#frame button:text-is("Export…")'); await p.waitForTimeout(700);
  await p.check('input[name="xd-what"][value="pick"]'); await p.waitForTimeout(300);
  for (var t of ['kick', 'bass']) await p.locator('label', { hasText: new RegExp('^' + t + '$') }).first().click();
  await p.check('input[name="xd-span"][value="bars"]');
  var nums = p.locator('input[name="xd-span"][value="bars"]').locator('xpath=ancestor::*[.//input[@type="number"]][1]').locator('input[type=number]');
  await nums.nth(0).fill('33'); await nums.nth(1).fill('34'); await p.waitForTimeout(400);
});
shot('app-settings-audio', A, APP, 1, async function (p) { await app(p); await view(p, 'Sections'); await view(p, 'Settings'); await p.click('#hvs-tab-audio'); await p.waitForTimeout(900); });
shot('app-settings-view', A, APP, 1, async function (p) { await app(p); await view(p, 'Sections'); await view(p, 'Settings'); await p.click('#hvs-tab-view'); await p.waitForTimeout(900); });
shot('app-track-menu', A, APP, 1, async function (p) { await app(p); await p.click('button:has-text("+ track")'); await p.waitForTimeout(600); });
shot('app-device-window', A, APP, 1, async function (p) { // the sidechain on the kick, in its own window, Editor view
  await app(p);
  var dev = p.locator('.se-chain .se-dev[data-fam="dynamics"]').first(); await dev.scrollIntoViewIfNeeded();
  var bb = await dev.boundingBox(); await p.mouse.dblclick(bb.x + 60, bb.y + 14); await p.waitForTimeout(1200); await unselect(p);
  await p.locator('.wn-win button:text-is("Editor")').first().click({ timeout: 3000 }).catch(function () {}); await p.waitForTimeout(800);
});
shot('app-808-kit', A, APP, 1, async function (p) { await app(p); await addTrack(p, 'RC-808 kit'); await openInstrument(p, 'bd808', 'Editor'); });
shot('app-909-sampled', A, APP, 1, async function (p) { await app(p); await addTrack(p, 'RC-909 kit (sampled)'); await p.waitForTimeout(1500); await openInstrument(p, 'bd909s', 'Panel'); });
shot('app-presets', A, APP, 1, async function (p) {
  await app(p); await addTrack(p, 'Bass line synth (RC-303)'); await openInstrument(p, 'RC-303', 'Panel');
  await p.click('.wn-win .wn-preset'); await p.waitForTimeout(600);
});
shot('app-ab', A, APP, 1, async function (p) { // after an import: the reference lane, playing, the reference heard
  await app(p); await importRef(p); await p.keyboard.press('Escape'); await view(p, 'System Editor'); await play(p); await p.waitForTimeout(1500);
  await p.click('button[aria-label^="Hear the reference"]'); await p.waitForTimeout(9000); // the import's toast goes first
});
shot('app-import-report', A, APP, 1, async function (p) { await app(p); await importRef(p); await p.click('#frame button:text-is("Report")'); await p.waitForTimeout(1200); });

// ---- the instrument pages -----------------------------------------------------------------------------------------
async function solo(p, n) { await p.goto(base + '/app/solo/' + n + '.html'); await p.waitForTimeout(1500); await p.click('button:has-text("Tap to start")'); await p.waitForTimeout(1600); }
[['106', [1152, 577], 5247], ['303', [1054, 625], 4365], ['808', [992, 629], 3507], ['909', [1046, 629], 4020], ['d', [882, 573], 5838]].forEach(function (m) {
  var n = m[0];
  shot('panel-' + n, m[1], SOLO, 1, async function (p) { await solo(p, n); return p.locator('#so-panel .pn-root > svg').first(); });
  shot('solo-' + n + '-desktop', [1280, 816], SOLO, 1, async function (p) { await solo(p, n); });
  shot('solo-' + n + '-phone', [1170, m[2]], { width: 390, height: 844 }, 3, async function (p) { await solo(p, n); return 'full'; });
});

// ---- the machines page: the RC-909 in front, Main FX open, the delay and the reverb on
shot('machines', [1440, 900], { width: 1440, height: 900 }, 1, async function (p) {
  await p.goto(base + '/machines/#rc-909'); var f = p.frameLocator('#mc-rc-909'); await f.locator('#so-start').click(); await p.waitForTimeout(1500);
  if (await f.locator('#rk-open').getAttribute('aria-expanded') !== 'true') await f.locator('#rk-open').click();
  await f.locator('button[aria-label="Delay on or off"]').first().click(); await f.locator('button[aria-label="Reverb on or off"]').first().click(); await p.waitForTimeout(900);
});

// ---- the archived studio --------------------------------------------------------------------------------------------
async function studio(p) {
  await p.goto(base + '/legacy/dub-studio/'); await p.waitForTimeout(1000);
  await p.click('#play'); await p.waitForTimeout(1500);
  await p.click('#sections button:has-text("mainA (32)")'); await p.waitForTimeout(3200);
}
shot('studio-playing', A, APP, 1, async function (p) { await studio(p); });
shot('studio-rack', [1412, 471], APP, 1, async function (p) { await studio(p); return p.locator('section, div', { hasText: /^processors: sends and master/ }).last(); });

(async function () {
  if (LIST) { SHOTS.forEach(function (s) { console.log(s.name + '.png ' + s.size.join('x')); }); return; }
  var names = SHOTS.map(function (s) { return s.name; });
  only.forEach(function (n) { if (names.indexOf(n) < 0) { console.error('doc-shots: no shot named ' + n); process.exit(2); } });
  var pw = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright');
  fs.mkdirSync(OUT, { recursive: true });
  var srv = await serve(); base = 'http://127.0.0.1:' + srv.address().port;
  browser = await pw.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  var bad = 0;
  try {
    for (var s of SHOTS) {
      if (only.length && only.indexOf(s.name) < 0) continue;
      // a phone-sized shot is taken as a phone (touch, mobile): the instrument pages arrange for a phone only on a touch screen
      var ctx = await browser.newContext(Object.assign({ viewport: s.vp, deviceScaleFactor: s.dsf }, s.vp.width < 720 ? { isMobile: true, hasTouch: true } : {}));
      var page = await ctx.newPage(), errs = [];
      page.on('pageerror', function (e) { errs.push(e.message); });
      var file = path.join(OUT, s.name + '.png');
      try {
        var what = await s.fn(page);
        if (what === 'full') await page.screenshot({ path: file, fullPage: true });
        else if (what) await what.screenshot({ path: file });
        else await page.screenshot({ path: file });
        var sz = pngSize(file), same = sz[0] === s.size[0] && sz[1] === s.size[1];
        if (!same) bad++;
        console.log((same ? 'ok   ' : 'SIZE ') + s.name + '.png ' + sz.join('x') + (same ? '' : ' (listed ' + s.size.join('x') + ')') + (errs.length ? '  page errors: ' + errs.join(' | ') : ''));
      } catch (e) { bad++; console.log('FAIL ' + s.name + '.png: ' + String(e && e.message || e).split('\n')[0]);
        try { fs.mkdirSync(TMP, { recursive: true }); await page.screenshot({ path: path.join(TMP, s.name + '-failed.png') }); } catch (e2) { /* the page is gone */ } }
      await ctx.close();
    }
  } finally { await browser.close(); srv.close(); }
  if (bad) { console.log(bad + ' shot(s) failed or changed size'); process.exit(1); }
})().catch(function (e) { console.error(e && e.stack || e); process.exit(1); });
