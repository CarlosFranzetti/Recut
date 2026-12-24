#!/usr/bin/env node
/* tools/machines-check.js: the machines page (/machines/) and what app/solo/rack.js adds to every instrument page (the Main FX
 * dock, the saves, export and import), in headless Chromium.
 *   node tools/machines-check.js --resets [303,808]   only the double-click and double-tap of every knob and slider (run both)
 *   node tools/machines-check.js [--shots <dir>]      prints one line per row, "OK: N checks passed" and exits 0, or exits 1
 * Sound is read as numbers from an analyser in front of each page's output; nobody listens to anything here. */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const ROOT = path.resolve(__dirname, '..'), argv = process.argv.slice(2), SHOTS = argv.indexOf('--shots') >= 0 ? argv[argv.indexOf('--shots') + 1] : null;
const TMP = path.join(ROOT, 'tools', 'out', 'machines-check'); fs.mkdirSync(TMP, { recursive: true }); if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let pw; try { pw = require('playwright'); } catch (e) { pw = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright'); }
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.wav': 'audio/wav', '.WAV': 'audio/wav', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); const b = fs.readFileSync(f); r.setHeader('content-type', T[path.extname(f)] || 'application/octet-stream'); r.end(b); } catch (e) { r.statusCode = 404; r.end(); } });
let passed = 0; const failed = [];
function ok(c, name, info) { if (c) passed++; else failed.push(name); console.log((c ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? '  (' + (typeof info === 'string' ? info : JSON.stringify(info)) + ')' : '')); }
const IDS = [['rc-303', 'RC303', 'RC-303'], ['rc-d', 'RCD', 'RC-D'], ['rc-106', 'RC106', 'RC-106'], ['rc-808', 'RC808', 'RC-808'], ['rc-909', 'RC909', 'RC-909']];
const wait = (p, ms) => p.waitForTimeout(ms);
// peak of the output over ms, from an analyser on the sequencer's output
const peak = (p, id, ms) => p.evaluate(async ([id, ms]) => { const a = Machines.api(id), h = a.host(), c = h.context(), an = c.createAnalyser(); an.fftSize = 16384; h.engine().out.connect(an); const b = new Float32Array(an.fftSize); let pk = 0, bad = 0; const t0 = performance.now(); while (performance.now() - t0 < ms) { await new Promise(r => setTimeout(r, 100)); an.getFloatTimeDomainData(b); for (const x of b) { if (!isFinite(x)) bad++; else if (Math.abs(x) > pk) pk = Math.abs(x); } } try { h.engine().out.disconnect(an); } catch (e) {} return { pk, bad }; }, [id, ms]);
const states = p => p.evaluate(() => Machines.list.map(m => { const a = m.frame && Machines.api(m.id); return !!(a && a.host().transport.playing); }));

srv.listen(0, '127.0.0.1', async () => {
  const base = 'http://127.0.0.1:' + srv.address().port, browser = await pw.chromium.launch();         // the real autoplay rule: a tap is needed
  const errs = [], bad = [];
  function hook(p) { p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); p.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); }); return p; }
  async function machines(id) { const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }), p = hook(await ctx.newPage()); await p.goto(base + '/machines/' + (id ? '#' + id : '')); await p.waitForFunction(() => window.Machines && Machines.api() && Machines.api().rack); return { ctx, p, frame: i => p.frameLocator('#mc-' + i) }; }
  // four parts, each in a browser context of its own, at the same time
  const switching = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }), p = hook(await ctx.newPage());
    const frame = id => p.frameLocator('#mc-' + id);
    await p.goto(base + '/machines/'); await p.waitForFunction(() => window.Machines && Machines.api() && Machines.api().rack);
    ok(await p.locator('.mc-tab').count() === 5 && await p.evaluate(() => Machines.current()) === 'rc-909', 'five machines on the bar; the RC-909 is first');
    await frame('rc-909').locator('#so-start').click(); await p.waitForFunction(() => Machines.api().started());
    let r = await peak(p, 'rc-909', 1500); ok(r.pk > 0.02 && !r.bad, 'RC-909 sounds after one tap', r.pk.toFixed(3));

    // ---- one at a time, each starts without another tap
    for (const [id, , name] of IDS.slice(0, 4)) {
      await p.click('#tab-' + id); await p.waitForFunction(id => { const a = Machines.api(id); return a && a.started && a.started() && a.host().transport.playing; }, id, { timeout: 15000 }).catch(() => {});
      const st = await states(p); r = await peak(p, id, 1800);
      ok(st.filter(Boolean).length === 1 && st[IDS.findIndex(x => x[0] === id)], name + ': picked, it plays and the others are stopped', st);
      ok(r.pk > 0.01 && !r.bad, name + ': it sounds', r.pk.toFixed(3));
      ok((await p.evaluate(() => location.hash)) === '#' + id, name + ': the address names it');
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, id + '.png') });
    }
    await p.click('#tab-rc-909'); await wait(p, 600);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'rc-909.png') });
    ok((await states(p))[4], 'back on the RC-909: it plays again');
    await frame('rc-909').locator('#so-play').click(); await p.click('#tab-rc-808'); await wait(p, 500);
    ok(!(await states(p)).some(Boolean), 'a stopped machine does not start the next one');
    await p.focus('#tab-rc-808'); await p.keyboard.press('ArrowRight'); await wait(p, 300);
    ok(await p.evaluate(() => Machines.current()) === 'rc-909' && await p.evaluate(() => document.activeElement.id) === 'tab-rc-909', 'the arrow keys move along the bar');
    await p.click('#tab-rc-808'); await p.keyboard.press('Space'); await wait(p, 400);
    ok((await states(p))[3], 'after a click on the bar, Space plays the machine');

    await ctx.close();
  };
  const effects = async () => {
    const { ctx, p, frame } = await machines('rc-909'); let r;
    await frame('rc-909').locator('#so-start').click(); await p.waitForFunction(() => Machines.api().started());
    for (const [id] of IDS.slice(0, 4)) { await p.click('#tab-' + id); await p.waitForFunction(id => { const a = Machines.api(id); return a && a.started && a.started(); }, id); }
    // ---- Main FX on every machine: the units enter the path, in order, and change the sound
    for (const [id, , name] of IDS) {
      const x = await p.evaluate(async id => {
        Machines.show(id); await new Promise(r => setTimeout(r, 900)); const a = Machines.api(id), h = a.host(), k = a.rack, m = h.engine().master, out = { before: k.wired() };
        if (h.transport.playing) a.toggle(); await new Promise(r => setTimeout(r, 2500));
        const c = h.context(), an = c.createAnalyser(); an.fftSize = 2048; h.engine().out.connect(an); const b = new Float32Array(2048), lev = () => { an.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; return 10 * Math.log10(s / b.length + 1e-15); };
        async function tail() { h.setParam('bpm', 120); a.toggle(); await new Promise(r => setTimeout(r, 1500)); a.toggle(); await new Promise(r => setTimeout(r, 1500)); return lev(); }
        out.dry = await tail(); k.toggle('reverb'); out.wired = k.wired();
        const f = k.fx(); f.units.reverb.params.size = 6; f.units.reverb.params.mix = 0.6; k.setFx(f); await new Promise(r => setTimeout(r, 200)); out.wet = await tail();
        k.move('reverb', -1); k.move('reverb', -1); await new Promise(r => setTimeout(r, 120)); out.order = k.fx().order.join();
        k.toggle('compressor'); k.toggle('delay'); await new Promise(r => setTimeout(r, 60)); const P = k.procs(); out.on = ['compressor', 'delay', 'reverb'].map(t => !P[t]._bypassed);
        out.bpm = P.delay.params.bpm; h.setParam('bpm', 100); out.bpm2 = P.delay.params.bpm; return out;
      }, id);
      ok(x.before === false && x.wired === true, name + ': the effects are out of the path until one is switched on');
      ok(x.wet > x.dry + 20, name + ': with the reverb on the sound rings on 1.5 s after the stop', 'without ' + x.dry.toFixed(0) + ' dB, with ' + x.wet.toFixed(0) + ' dB');
      ok(x.order === 'reverb,compressor,delay' && x.on.every(Boolean), name + ': the chain is reordered and all three are on', x.order);
      ok(x.bpm === 120 && x.bpm2 === 100, name + ': the delay follows the tempo');
      if (id === 'rc-909') { r = await p.evaluate(() => { Machines.api().toggle(); }); r = await peak(p, id, 2500); ok(r.pk > 0.02 && r.pk <= 1 && !r.bad, name + ': all three on, the output stays under full scale', r.pk.toFixed(3)); }
    }
    // the compressor's own make-up gain is taken off: quiet sound passes at unity with Make-up at 0
    const g = await p.evaluate(async () => { const w = document.getElementById('mc-rc-909').contentWindow, res = []; for (const s of [[-20, 4], [-40, 10], [-10, 2], [-40, 20]]) { const c = new w.OfflineAudioContext(1, 44100, 44100), o = c.createOscillator(), v = c.createGain(); o.frequency.value = 1000; v.gain.value = 0.001; const u = w.Processors.create(c, 'compressor', w.SoloRack.toEngine('compressor', { threshold: s[0], ratio: s[1], attack: 0.01, release: 0.1, makeup: 0 })); o.connect(v); v.connect(u.input); u.output.connect(c.destination); o.start(); const b = (await c.startRendering()).getChannelData(0); let e = 0; for (let i = 22050; i < 44100; i++) e += b[i] * b[i]; res.push(20 * Math.log10(Math.sqrt(e / 22050) * Math.SQRT2 / 0.001)); } return res; });
    ok(g.every(x => Math.abs(x) < 0.3), 'compressor: quiet sound passes at unity with Make-up at 0 dB, at four settings', g.map(x => x.toFixed(2) + ' dB').join(', '));

    // ---- the dock closes, the units fold; by the page's own buttons
    const f9 = frame('rc-909'); const hgt = () => p.evaluate(() => Machines.api().dockHeight());
    if (await f9.locator('#rk-open').getAttribute('aria-expanded') === 'true') await f9.locator('#rk-open').click();
    const h0 = await hgt(); await f9.locator('#rk-open').click(); const h1 = await hgt(); await wait(p, 200);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'fx-open.png') });
    for (const u of ['Compressor', 'Delay', 'Reverb']) await f9.locator('button[aria-label="Show or fold the ' + u + ' controls"]').click();
    const h2 = await hgt(); ok(h0 < 60 && h1 > h0 + 80 && h2 < h1 - 60, 'Main FX opens and closes, and each unit folds to its title', [h0, h1, h2]);
    ok(await p.evaluate(() => { const w = document.getElementById('mc-rc-909').contentWindow, s = w.document.querySelector('.so-panel svg').getBoundingClientRect(), d = w.document.getElementById('rk-dock').getBoundingClientRect(); return w.scrollY === 0 && s.height >= 300 && s.top >= 0 && s.bottom <= d.top + 2 && Math.abs(d.bottom - w.innerHeight) < 1; }), 'with no scrolling, the dock stands at the foot of the window and the whole panel above it');

    await ctx.close();
  };
  const saves = async () => {
    const { ctx, p, frame } = await machines('rc-909'); await frame('rc-909').locator('#so-start').click(); await p.waitForFunction(() => Machines.api().started());
    // ---- save, export, start over, import: the round trip on every machine
    for (const [id, , name] of IDS) {
      await p.click('#tab-' + id); await p.waitForFunction(id => { const a = Machines.api(id); return a && a.saves && a.started(); }, id); await wait(p, 300); const F = frame(id); await p.evaluate(() => { const k = Machines.api().rack; k.move('reverb', -1); k.toggle('reverb'); k.toggle('delay'); });
      await p.evaluate(() => { const a = Machines.api(), h = a.host(), d = h.document(), t = d.tracks[0], ed = h.editor(); ed.group(e => { e.setStep(t.name, 'C', 5, t.kind === 'drum' ? { vel: 1 } : { note: 50, vel: 1, len: 1 }); return true; }); h.commit(); h.setParam('bpm', 111); });
      const want = await p.evaluate(() => { const s = Machines.api().saves.snapshot('x'); return JSON.stringify([s.song.tracks, s.song.bpm, s.fx]); });
      await F.locator('#rk-save').click(); await F.locator('.so-dlg input[type=text]').fill('Check one'); await F.locator('.so-dlg button:text-is("Save")').click();
      const [dl] = await Promise.all([p.waitForEvent('download'), F.locator('#rk-export').click()]), file = path.join(TMP, dl.suggestedFilename()); await dl.saveAs(file);
      await F.locator('#rk-manage').click(); await F.locator('.so-dlg button:text-is("Start over")').click(); await wait(p, 200);
      const now = () => p.evaluate(() => { const s = Machines.api().saves.snapshot('x'); return JSON.stringify([s.song.tracks, s.song.bpm, s.fx]); });
      const over = await now(); await F.locator('#rk-file').setInputFiles(file); await wait(p, 500); const back = await now();
      ok(over !== want && back === want, name + ': export, start over, import: every pattern, the sound, the tempo and the effects come back', dl.suggestedFilename());
      await p.evaluate(() => Machines.api().saves.startOver()); await F.locator('#rk-mine').selectOption({ label: 'Check one' }); await wait(p, 400);
      ok(await now() === want, name + ': the save in this browser brings the same back');
    }
    // ---- another machine's file, and bad files
    await p.evaluate(() => Machines.api('rc-303').saves.startOver()); await p.click('#tab-rc-808'); await wait(p, 300);
    await frame('rc-808').locator('#rk-file').setInputFiles(path.join(TMP, 'Check one.rc-303.recut.json')); await wait(p, 700);
    ok(await p.evaluate(() => Machines.current() === 'rc-303' && Machines.api().host().bpm() === 111), 'an RC-303 file opened on the RC-808 opens the RC-303 and loads there');
    const keep = await p.evaluate(() => JSON.stringify(Machines.api().host().document()));
    const seen = [];
    for (const [nm, tx] of [['not JSON', 'hello'], ['other JSON', '{"a":1}'], ['an empty machine', '{"app":"recut","kind":"machine","format":1,"machine":"RC-303","song":{"v":1,"tracks":[],"sections":[]}}'], ['a newer format', '{"app":"recut","kind":"machine","format":9,"machine":"RC-303"}']]) {
      const q = path.join(TMP, 'bad.json'); fs.writeFileSync(q, tx); await frame('rc-303').locator('#rk-file').setInputFiles(q); await wait(p, 200);
      const msg = await frame('rc-303').locator('.rk-msg').textContent(); seen.push(msg); ok(msg.length > 10 && seen.indexOf(msg) === seen.length - 1 && await p.evaluate(() => JSON.stringify(Machines.api().host().document())) === keep, 'a bad file (' + nm + ') is refused in words and changes nothing', msg);
    }
    const nf = await p.evaluate(() => document.getElementById('mc-rc-303').contentWindow.SoloRack.normFx({ order: ['delay', 'x', 'delay'], units: { delay: { on: 'yes', params: { feedback: 99, division: 'no', tone: 'x' } }, reverb: { on: true, params: { mix: -4 } } } }));
    ok(nf.order.join() === 'delay,compressor,reverb' && nf.units.delay.on === false && nf.units.delay.params.feedback === 0.9 && nf.units.delay.params.division === '3/16' && nf.units.reverb.params.mix === 0, 'effect settings from a file are held in range');
    // ---- the next visit
    await wait(p, 800); await p.reload(); await p.waitForFunction(() => window.Machines && Machines.api() && Machines.api().rack);
    ok(await p.evaluate(() => Machines.current() === 'rc-303' && Machines.api().host().bpm() === 111 && Machines.api().rack.fx().units.reverb.on), 'the next visit opens the last machine with what was on it');
    await frame('rc-303').locator('#so-start').click(); await p.waitForFunction(() => Machines.api().started()); ok(await p.evaluate(() => Machines.api().rack.wired()), 'and its effects are in the path from the first note');
    await ctx.close();

  };
  const phone = async () => {
    // ---- a phone
    const ph = await browser.newContext(Object.assign({}, pw.devices['iPhone 13'], { defaultBrowserType: undefined })), q = hook(await ph.newPage());
    await q.goto(base + '/machines/#rc-303'); await q.waitForFunction(() => window.Machines && Machines.api() && Machines.api().rack); await q.frameLocator('#mc-rc-303').locator('#so-start').tap(); await wait(q, 900);
    for (const [id, , name] of IDS) {
      await q.locator('#tab-' + id).tap(); await wait(q, 1100);
      const v = await q.evaluate(() => { const w = document.getElementById('mc-' + Machines.current()).contentWindow, d = w.document.documentElement, t = [...document.querySelectorAll('.mc-tab')].map(b => b.getBoundingClientRect()); return { top: document.documentElement.scrollWidth - innerWidth, inner: d.scrollWidth - w.innerWidth, layout: Machines.api().layout(), dock: w.document.getElementById('rk-dock').getBoundingClientRect().bottom <= w.innerHeight + 1, tabs: t.every(r => r.right <= innerWidth && r.width >= 44 && r.height >= 44) }; });
      ok(v.top <= 0 && v.inner <= 0 && v.layout === 'portrait' && v.tabs && v.dock, 'phone, ' + name + ': no sideways scroll, the phone arrangement, all five tabs in reach', v);
      if (SHOTS) await q.screenshot({ path: path.join(SHOTS, 'phone-' + id + '.png') });
    }
    await q.frameLocator('#mc-rc-909').locator('#rk-open').tap(); await wait(q, 300); if (SHOTS) await q.screenshot({ path: path.join(SHOTS, 'phone-fx.png') });
    await ph.close();
  };
  // every knob and slider: moved, then double-clicked (desk) or double-tapped (phone), it is back at the page's default, also
  // after an edit to the pattern and after a visit that brought a changed machine back
  // knobs are followed by their names (two of one name: by order), since a drum machine's trim knobs belong to the voice in hand;
  // the RC-808's INSTRUMENT SELECT is a voice picker, not a setting, and is left out
  const VALS = () => { const seen = {}, out = {}; for (const e of document.querySelectorAll('#so-panel [role=slider]')) { if (e.getAttribute('aria-disabled') === 'true' || !e.getBoundingClientRect().width || /instrument select/i.test(e.getAttribute('aria-label'))) continue; const l = e.getAttribute('aria-label'), k = l + '#' + (seen[l] = (seen[l] || 0) + 1); e.setAttribute('data-k', k); out[k] = [+e.getAttribute('aria-valuenow'), +e.getAttribute('aria-valuemax')]; } return out; };
  const K1 = (p, k) => p.locator('#so-panel [data-k=' + JSON.stringify(k) + ']');
  const near = (a, b) => Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b));
  const resets = async (id, page, name) => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } }), p = hook(await ctx.newPage()), W = 'window.' + IDS.find(x => x[0] === id)[1];
    const open = async () => { await p.click('#so-start'); await p.waitForFunction(w => eval(w).started(), W); await p.click('#so-play'); await wait(p, 300); };
    await p.goto(base + '/app/solo/' + page + '.html'); await open();
    const was = await p.evaluate(VALS), keys = Object.keys(was).sort((a, b) => /trim|DRIVE|SHIFT/i.test(b) - /trim|DRIVE|SHIFT/i.test(a));
    const move = async k => { await K1(p, k).focus(); await p.keyboard.press(near(was[k][0], was[k][1]) ? 'Home' : 'End'); };
    const edit = () => p.evaluate(w => { const h = eval(w).host(), t = h.document().tracks[0], e = h.editor(); e.group(x => { x.setStep(t.name, 'A', 7, Math.random() < 0.5 ? null : t.kind === 'drum' ? { vel: 1 } : { note: 50, vel: 1, len: 1 }); return true; }); h.commit(); }, W);
    const dbl = async k => { const b = await K1(p, k).boundingBox(); await p.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2); };
    let moved = 0, seen = 0; const left = [];
    for (const k of keys) { let v = await p.evaluate(VALS); if (!v[k]) continue; seen++; await move(k); await edit(); await wait(p, 40); v = await p.evaluate(VALS); if (!near(v[k][0], was[k][0])) moved++; await dbl(k); await wait(p, 30); v = await p.evaluate(VALS); if (v[k] && !near(v[k][0], was[k][0])) left.push(k); }
    ok(keys.length > 5 && seen >= keys.length * 0.7 && moved === seen && !left.length, name + ': a double-click puts every knob and slider back to its default, after a pattern edit too', moved + ' of ' + seen + ' moved, ' + keys.length + ' on the page' + ', not back: ' + (left.join(', ') || 'none'));
    let v = await p.evaluate(VALS); for (const k of keys) if (v[k]) { await move(k); }
    await wait(p, 900); await p.reload(); await open(); v = await p.evaluate(VALS); const ch = keys.filter(k => v[k] && !near(v[k][0], was[k][0])), still = [];
    for (const k of ch) { v = await p.evaluate(VALS); if (!v[k]) continue; await dbl(k); await wait(p, 30); v = await p.evaluate(VALS); if (v[k] && !near(v[k][0], was[k][0])) still.push(k); }
    ok(ch.length > 5 && !still.length, name + ': the same after a visit that brought the changed machine back', ch.length + ' came back changed, not reset: ' + (still.join(', ') || 'none'));
    if (await p.getAttribute('#rk-open', 'aria-expanded') !== 'true') await p.click('#rk-open'); const r = p.locator('.rk-ctl input[type=range]'), m = await r.count(), f0 = await r.evaluateAll(a => a.map(x => x.value)); let bad = 0;
    for (let i = 0; i < m; i++) { await r.nth(i).focus(); await p.keyboard.press('End'); const b = await r.nth(i).boundingBox(); await p.mouse.dblclick(b.x + 8, b.y + b.height / 2); await wait(p, 90); if (await r.nth(i).inputValue() !== f0[i]) bad++; }
    const dr = p.locator('#so-drive'); if (await dr.count()) { const b = await dr.boundingBox(); await p.mouse.click(b.x + b.width - 6, b.y + b.height / 2); const up = +(await dr.inputValue()); await wait(p, 600); await p.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2); await wait(p, 120); if (!(up > 0.5 && +(await dr.inputValue()) === 0)) bad++; }
    ok(m === 13 && !bad, name + ': so does every Main FX slider' + (await dr.count() ? ' and Drive' : ''), m + ' sliders, ' + bad + ' not back'); await ctx.close();
    // the phone: two taps of a finger, with the browser's own dblclick taken away (some send none)
    const ph = await browser.newContext(Object.assign({}, pw.devices['iPhone 13'], { defaultBrowserType: undefined })), q = hook(await ph.newPage());
    await q.addInitScript(() => window.addEventListener('dblclick', e => e.stopImmediatePropagation(), true));
    await q.goto(base + '/app/solo/' + page + '.html'); await q.tap('#so-start'); await q.waitForFunction(w => eval(w).started(), W); await q.tap('#so-play'); await wait(q, 300);
    const q0 = await q.evaluate(VALS), qk = Object.keys(q0), stuck = [];
    for (const k of qk) { let v = await q.evaluate(VALS); if (!v[k]) continue; await K1(q, k).focus(); await q.keyboard.press(near(q0[k][0], q0[k][1]) ? 'Home' : 'End'); await K1(q, k).evaluate(e => e.scrollIntoView({ block: 'center' })); const b = await K1(q, k).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2; await q.touchscreen.tap(x, y); await q.touchscreen.tap(x, y); v = await q.evaluate(VALS); if (v[k] && !near(v[k][0], q0[k][0])) stuck.push(k); }
    await q.tap('#rk-open'); const fx = q.locator('.rk-ctl input[type=range]'), v0 = await fx.nth(0).inputValue(); await fx.nth(0).focus(); await q.keyboard.press('End'); const vb = await fx.nth(0).boundingBox(); await q.touchscreen.tap(vb.x + 10, vb.y + vb.height / 2); await q.touchscreen.tap(vb.x + 10, vb.y + vb.height / 2); await wait(q, 150);
    ok(qk.length > 3 && !stuck.length && await fx.nth(0).inputValue() === v0, name + ', phone: a double-tap does the same', qk.length + ' knobs and sliders, not back: ' + (stuck.join(', ') || 'none')); await ph.close();
  };
  const allResets = async () => { const only = argv[argv.indexOf('--resets') + 1]; for (const x of [['rc-303', '303', 'RC-303'], ['rc-d', 'd', 'RC-D'], ['rc-106', '106', 'RC-106'], ['rc-808', '808', 'RC-808'], ['rc-909', '909', 'RC-909']]) if (!only || only.split(',').indexOf(x[1]) >= 0) await resets(...x); };
  const RESETS = argv.indexOf('--resets') >= 0;                  // the knobs alone (the rest of this file does not run then)
  // a script that does not arrive: the page says so, and its button loads the machine
  const dropped = async () => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 800 } }), p = await c.newPage(); let n = 0;
    await p.route('**/app/engine/host.js', rt => (n++ ? rt.continue() : rt.abort()));
    await p.goto(base + '/machines/#rc-303'); await p.waitForSelector('.mc-trouble'); const t = await p.textContent('.mc-trouble');
    await p.click('.mc-trouble button'); await p.waitForFunction(() => Machines.api() && Machines.api().rack); await wait(p, 300);
    ok(/did not load/.test(t) && await p.locator('.mc-trouble').count() === 0, 'a machine that did not load says so, and its button loads it', t); await c.close();
  };
  try {
    if (RESETS) await allResets(); else await Promise.all([switching(), effects(), saves(), phone(), dropped()]);
    ok(errs.length === 0, 'no page or console errors', errs.slice(0, 4)); ok(bad.length === 0, 'no failed request', bad.slice(0, 4));
  } catch (e) { ok(false, 'the check ran to its end', e.message.slice(0, 600)); }
  await browser.close(); srv.close();
  console.log(failed.length ? 'FAIL: ' + failed.length + ' of ' + (passed + failed.length) : 'OK: ' + passed + ' checks passed'); process.exit(failed.length ? 1 : 0);
});
