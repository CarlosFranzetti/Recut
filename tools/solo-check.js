#!/usr/bin/env node
/* Check for the solo pages (app/solo/303.html, d.html, 106.html on the shared framework solo.js) in Node: a fake DOM, the real
 * engine, Host and panels.
 *   node tools/solo-check.js        prints "OK: N checks passed" and exits 0, else names the failing check and exits 1.
 * Each page: every script and stylesheet it names exists relative to app/solo/ and nothing comes from another host; the title and
 * no maker marks; Solo.boot builds a Host with the page's device track (its stored patterns as variants A..), the muted kick and
 * the bypassed drive where the page has them, one looping section; the real panel mounts (landscape at 1280 px) and renders in
 * portrait with every spec row; a pattern button switches the section; kick, drive, BPM, undo. The 303 keeps its first page's
 * behaviour. RC-D: the sequencer's keyboard writes the selected step and moves on, accent, glide, ratchet (cell.rep, which the
 * sequencer plays as repeats), tie, rest, length 16/32, transpose, clear, one undo entry each. RC-106: keys toggle chord notes
 * (cell.notes), COPY, and a chord step reaches the juno as one trigger with several notes (ev.notes).
 */
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var APP = path.join(__dirname, '..', 'app'), SOLO = path.join(APP, 'solo');
var passed = 0;
function ok(c, m) { if (!c) { console.log('FAIL: ' + m); process.exit(1); } passed++; }
var MARKS = /Roland|TB-303|TR-?808|TR-?909|Moog|Minimoog|Behringer|Juno-?106|\bJuno\b|Poly ?D\b/;

// ---- fake DOM
var reg = null;
function N(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.parentNode = null; this.style = {}; this.attrs = {}; this.className = ''; this._text = ''; this.listeners = {}; this.hidden = false; this.value = ''; this.disabled = false; var s = this; this.style.setProperty = function (k, v) { s.style[k] = v; }; }
N.prototype.appendChild = function (c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; };
N.prototype.insertBefore = function (c, r) { if (c.parentNode) c.parentNode.removeChild(c); var i = this.children.indexOf(r); c.parentNode = this; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; };
N.prototype.removeChild = function (c) { var i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; };
Object.defineProperty(N.prototype, 'firstChild', { get: function () { return this.children[0] || null; } });
Object.defineProperty(N.prototype, 'lastChild', { get: function () { return this.children[this.children.length - 1] || null; } });
Object.defineProperty(N.prototype, 'textContent', { get: function () { return this._text + this.children.map(function (c) { return c.textContent; }).join(''); }, set: function (v) { this.children = []; this._text = String(v); } });
Object.defineProperty(N.prototype, 'clientWidth', { get: function () { return this._cw || 900; } });
N.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); if (k === 'id') reg[String(v)] = this; };
N.prototype.getAttribute = function (k) { return k === 'class' ? this.className : (k in this.attrs ? this.attrs[k] : null); };
N.prototype.removeAttribute = function (k) { delete this.attrs[k]; };
N.prototype.addEventListener = function (t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); };
N.prototype.removeEventListener = function (t, f) { var l = this.listeners[t] || [], i = l.indexOf(f); if (i >= 0) l.splice(i, 1); };
N.prototype.getBoundingClientRect = function () { return { left: 0, top: 120, width: 900, height: 20 }; };
N.prototype.focus = function () {}; N.prototype.select = function () {};
N.prototype.fire = function (t, ev) { ev = ev || {}; ev.preventDefault = function () {}; ev.stopPropagation = function () {}; (this.listeners[t] || []).slice().forEach(function (f) { f(ev); }); };
N.prototype.walk = function (fn) { fn(this); this.children.forEach(function (c) { c.walk(fn); }); };
N.prototype.find = function (p) { var o = []; this.walk(function (n) { if (p(n)) o.push(n); }); return o; };

function boot(file, width, premade, pre) {
  reg = {};
  var html = fs.readFileSync(path.join(SOLO, file), 'utf8'), refs = [];
  html.replace(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g, function (m, u) { refs.push(u); return m; });
  var body = new N('body');
  var fdoc = { createElement: function (t) { return new N(t); }, createElementNS: function (n, t) { return new N(t); }, getElementById: function (id) { return reg[id] || null; },
    activeElement: null, body: body, head: new N('head'), listeners: {},
    addEventListener: function (t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    querySelector: function (sel) { var c = sel.replace(/^\./, ''); return body.find(function (n) { return n.className.split(/\s+/).indexOf(c) >= 0; })[0] || null; } };
  if (premade) {                                   // the markup a page ships (303.html): the framework finds it by id
    var nav = new N('nav'); nav.className = 'so-bar'; body.appendChild(nav);
    premade.forEach(function (id) { var n = new N(id === 'so-bpm' || id === 'so-drive' ? 'input' : 'div'); n.setAttribute('id', id); (/^so-(play|patterns|tempo|bpm|drum|drive|slower|faster)$/.test(id) ? nav : body).appendChild(n); });
  }
  var sb = { console: console, Math: Math, JSON: JSON, Date: Date, Float32Array: Float32Array, Uint8Array: Uint8Array, Promise: Promise, setTimeout: setTimeout, clearTimeout: clearTimeout,
    requestAnimationFrame: function () { return 0; }, cancelAnimationFrame: function () {}, innerWidth: width || 1280, innerHeight: 800, scrollY: 0, addEventListener: function () {} };
  sb.window = sb; sb.document = fdoc; sb.globalThis = sb;
  if (pre) pre(sb);
  vm.createContext(sb);
  refs.filter(function (u) { return /\.js$/.test(u); }).forEach(function (u) { vm.runInContext(fs.readFileSync(path.join(SOLO, u), 'utf8'), sb, { filename: u }); });
  return { html: html, refs: refs, sb: sb, body: body, reg: reg };
}
function files(file, page) {
  var P = boot.cache = boot.cache || {};
  var html = fs.readFileSync(path.join(SOLO, file), 'utf8'), refs = [];
  html.replace(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g, function (m, u) { refs.push(u); return m; });
  ok(refs.length >= 14, file + ': names its scripts and stylesheets (' + refs.length + ')');
  ok(refs.every(function (u) { return !/^(https?:)?\/\//.test(u) && u.charAt(0) !== '/'; }), file + ': every URL is relative (no CDN, no absolute path)');
  ok(refs.every(function (u) { return fs.existsSync(path.join(SOLO, u)); }), file + ': every file exists next to the page: ' + refs.filter(function (u) { return !fs.existsSync(path.join(SOLO, u)); }).join(', '));
  ok(['../ui/panels.js', '../engine/classics.js', '../engine/host.js', '../engine/worklets.js', 'solo.js', page.js].every(function (u) { return refs.indexOf(u) >= 0; }), file + ': the real engine, Host, panel and framework are loaded, not copies');
  var text = html + refs.filter(function (u) { return /^[^.].*\.js$/.test(u); }).map(function (u) { return fs.readFileSync(path.join(SOLO, u), 'utf8'); }).join('');
  ok(new RegExp('<title>' + page.title + '</title>').test(html) && !MARKS.test(text), file + ': title ' + page.title + ', no maker marks');
}
ok(fs.existsSync(path.join(APP, 'engine', 'worklets', 'classics-processor.js')), 'the worklet module ../engine/worklets/classics-processor.js exists');

// a panel's controls by aria label
function lab(root, re) { return root.find(function (n) { return re.test(n.attrs['aria-label'] || ''); }); }
function common(pg, page) {
  var A = pg.sb[page.global], host = A.host(), d = host.document();
  ok(A && typeof A.host === 'function' && pg.sb.Solo && typeof pg.sb.Solo.boot === 'function', page.title + ': Solo.boot exposes ' + page.global + '.host()');
  var dev = d.tracks.filter(function (t) { return t.name === page.device; })[0];
  ok(dev && dev.kind === 'melody' && dev.type === page.device, page.title + ': one ' + page.device + ' melody track');
  var vs = dev.variants, letters = 'ABCDEFGHIJ'.slice(0, page.patterns).split('');
  ok(Object.keys(vs).join() === letters.join(), page.title + ': ' + page.patterns + ' stored patterns as variants ' + letters.join(''));
  ok(d.sections.length === 1 && d.sections[0].name === 'loop' && d.sections[0].bars === page.bars, page.title + ': one looping section of ' + page.bars + ' bar(s)');
  ok(!!host.getParam('bd909.mute') && d.tracks[d.tracks.length - 1].type === 'bd909', page.title + ': the kick track starts muted');
  if (page.drive) ok(host.isBypassed('track:' + page.device + ':drive') === true, page.title + ': the drive saturator starts bypassed');
  var box = pg.reg['so-panel'];
  ok(box.find(function (n) { return n.className === 'pn-root'; }).length === 1 && A.panel().key === page.panel, page.title + ': the real ' + page.panel + ' panel is mounted');
  ok(box.find(function (n) { return n.tagName === 'SVG'; })[0].attrs.viewBox === page.land, page.title + ': landscape arrangement at 1280 px (' + page.land + ')');
  var pr = pg.sb.Panels.render(host.device('track:' + page.device), host, { layout: 'portrait', rec: true });
  ok(pr.el.children[0].attrs.viewBox === page.port, page.title + ': portrait arrangement ' + page.port);
  var have = {}; pr.el.walk(function (n) { if (n.attrs['data-param']) have[n.attrs['data-param']] = 1; });
  var miss = Object.keys(host.device('track:' + page.device).spec).filter(function (p) { return !have[p]; });
  ok(!miss.length, page.title + ': portrait carries every spec row (missing: ' + miss.join(', ') + ')');
  ok(lab(pr.el, /^Step \d+/).length === 16, page.title + ': portrait shows sixteen step keys');
  pr.dispose();
  var pats = pg.reg['so-patterns'].children;
  ok(pats.length === page.patterns, page.title + ': ' + page.patterns + ' pattern buttons');
  pats[2].fire('click');
  ok(host.document().sections[0].play[page.device] === 'C' && pats[2].attrs['aria-checked'] === 'true', page.title + ': pattern 3 makes the loop play variant C');
  pats[0].fire('click');
  pg.reg['so-drum'].fire('click');
  ok(!host.getParam('bd909.mute') && pg.reg['so-drum'].attrs['aria-pressed'] === 'true', page.title + ': the kick button unmutes the bd909');
  if (page.drive) {
    pg.reg['so-drive'].value = '0.6'; pg.reg['so-drive'].fire('input');
    ok(host.isBypassed('track:' + page.device + ':drive') === false && Math.abs(host.getParam(page.device + '.drive.drive') - 0.6) < 1e-9, page.title + ': drive above 0 enables the saturator');
    pg.reg['so-drive'].value = '0'; pg.reg['so-drive'].fire('input');
    ok(host.isBypassed('track:' + page.device + ':drive') === true, page.title + ': drive at 0 bypasses it');
  } else ok(!pg.reg['so-drive'], page.title + ': no drive control');
  pg.reg['so-bpm'].value = '138'; pg.reg['so-bpm'].fire('change');
  ok(host.bpm() === 138, page.title + ': the BPM field sets the tempo');
  ok(pg.reg['so-undo'] && pg.reg['so-redo'], page.title + ': undo and redo buttons');
  ok(pg.sb.Presets === undefined ? A.presets && !A.presets.patch && !A.presets.pattern && !pg.body.find(function (n) { return n.className === 'so-group so-menu'; }).length
    : A.presets.patch && A.presets.pattern && pg.body.find(function (n) { return n.className === 'so-group so-menu'; }).length === 2,
    page.title + ': the patch and pattern menus follow the Presets global (' + (pg.sb.Presets ? 'present' : 'absent: hidden') + ')');
  return { A: A, host: host, panel: A.panel() };
}
function cellsOf(host, name) { var d = host.document(), L = d.sections[0].play[name], t = d.tracks.filter(function (x) { return x.name === name; })[0]; return t.variants[L].cells; }
function undoN(host) { return host.editor()._undo.length; }

// ================================================================= RC-303 (its own markup)
var P303 = { title: 'RC-303', global: 'RC303', device: 'tb303', panel: 'rc303', patterns: 6, bars: 1, drive: true, js: '303.js', land: '0 0 1200 710', port: '0 0 560 1338' };
files('303.html', P303);
var g3 = boot('303.html', 1280, ['so-status', 'so-play', 'so-patterns', 'so-tempo', 'so-bpm', 'so-drum', 'so-drive', 'so-panel', 'so-gate', 'so-gate-note', 'so-slower', 'so-faster', 'so-start']);
var r3 = common(g3, P303), vs3 = r3.host.document().tracks[0].variants;
ok(Object.keys(vs3).every(function (k) { return vs3[k].cells.length === 16 && vs3[k].cells.some(function (c) { return c && c.acc; }) && vs3[k].cells.some(function (c) { return c && c.slide; }); }), 'RC-303: six 16-step patterns, each with accents and slides');
ok(Object.keys(vs3).every(function (k) { return vs3[k].cells.every(function (c) { return c === null || (c.note >= 24 && c.note <= 60); }); }), 'RC-303: notes in the bass range (C1..C4)');
var u3 = undoN(r3.host);
lab(r3.panel.el, /^Step 1:/)[0].fire('click', { shiftKey: true });
ok(undoN(r3.host) === u3 + 1, 'RC-303: a panel step edit is one undo entry');
g3.reg['so-undo'].fire('click');
ok(undoN(r3.host) === u3, 'RC-303: the Undo button takes it back');
// Operator Crew B2: chaining from the panel (Shift on a second key of the same block, A1 2.9), played as one section per pattern
var h3 = r3.host, uC = undoN(h3);
lab(r3.panel.el, /^Pattern 3 \(/)[0].fire('click', { shiftKey: true });
var secs3 = h3.document().sections;
ok(secs3.length === 3 && secs3.map(function (x) { return x.play.tb303; }).join('') === 'ABC' && secs3[0].name === 'loop' && undoN(h3) === uC + 1, 'RC-303: Shift on pattern key 3 chains A, B, C as three sections, one undo entry');
ok(g3.sb.RC303.chained() && g3.sb.RC303.chained().join('') === 'ABC' && h3.document().sections.every(function (x) { return x.play.bd909 === 'A'; }), 'RC-303: the page reports the chain and the kick plays in every section of it');
g3.reg['so-patterns'].children[1].fire('click');
ok(h3.document().sections.length === 1 && h3.document().sections[0].play.tb303 === 'B' && !g3.sb.RC303.chained(), 'RC-303: a pattern button on the bar ends the chain and plays that pattern');
lab(r3.panel.el, /^Pattern 1 \(/)[0].fire('click', {});
ok(h3.document().sections.length === 1 && h3.document().sections[0].play.tb303 === 'A', 'RC-303: pattern key 1 on the panel (stopped) plays A at once');
lab(r3.panel.el, /^Pattern 2 \(/)[0].fire('click', { shiftKey: true }); g3.reg['so-undo'].fire('click');
ok(h3.document().sections.length === 1 && !g3.sb.RC303.chained(), 'RC-303: undo takes a chain back');
ok(lab(r3.panel.el, /^(Write|Pitch|Time) mode/).length === 3 && lab(r3.panel.el, /^Time: make the selected step a note/).length === 1, 'RC-303: the page panel has the write modes and the NOTE time key');
if (g3.sb.SongDoc.TIMING) {
  r3.panel.update(); lab(r3.panel.el, /^Pattern length one step shorter/)[0].fire('click', {}); lab(r3.panel.el, /^Triplet/)[0].fire('click', {});
  var vEng = h3.engine().tracks.tb303.variants.A, vDoc = cellsOf(h3, 'tb303') && h3.document().tracks[0].variants.A;
  ok(vDoc.steps === 12 && vDoc.div === 12 && vEng.steps === 12 && vEng.div === 12, 'RC-303: LENGTH and TRIPLET on the page reach the document and the running sequencer (steps 12, div 12)');
  g3.reg['so-undo'].fire('click'); g3.reg['so-undo'].fire('click');
  ok(h3.document().tracks[0].variants.A.steps == null && h3.engine().tracks.tb303.variants.A.div == null, 'RC-303: two undos take them back');
} else ok(lab(r3.panel.el, /^Triplet/)[0].attrs['aria-disabled'] === 'true', 'RC-303: without the engine timing TRIPLET is unavailable');
var pr3 = g3.sb.Panels.render(h3.device('track:tb303'), h3, { layout: 'portrait' });
ok(lab(pr3.el, /^Pattern \d \(/).length === 8 && lab(pr3.el, /^(Write|Pitch|Time) mode/).length === 3 && lab(pr3.el, /^Pattern length one step/).length === 2 && lab(pr3.el, /^Triplet/).length === 1, 'RC-303 portrait: pattern keys, write modes, length and triplet');
pr3.dispose();

// ================================================================= RC-D (chrome built by the framework)
var PD = { title: 'RC-D', global: 'RCD', device: 'modeld', panel: 'rcd', patterns: 6, bars: 2, drive: true, js: 'd.js', land: '0 0 1400 908', port: '0 0 560 2082' };
files('d.html', PD);
var gD = boot('d.html', 1280);
ok(gD.reg['so-panel'] && gD.reg['so-start'] && gD.reg['so-status'] && /RC-D/.test(gD.body.textContent), 'RC-D: the framework builds the header, bar, panel box and start gate');
var rD = common(gD, PD), hD = rD.host, pD = rD.panel;
var vD = hD.document().tracks[0].variants;
ok(Object.keys(vD).some(function (k) { return vD[k].bars === 2; }) && Object.keys(vD).some(function (k) { return vD[k].cells.some(function (c) { return c && c.rep > 1; }); }) &&
   Object.keys(vD).some(function (k) { return vD[k].cells.some(function (c) { return c && c.len > 1; }); }), 'RC-D: stored patterns use 32 steps, ratchets and ties');
ok(Object.keys(vD).every(function (k) { return vD[k].cells.every(function (c) { return !c || !c.acc || c.vel === 1; }); }), 'RC-D: accented steps carry vel 1 (the modeld reads velocity, not the accent flag)');
pD.update();
ok(pD.el.find(function (n) { return n.attrs['data-midi'] != null; }).length === 44 && pD.el.find(function (n) { return n.attrs['data-midi'] === '41'; }).length === 1 && pD.el.find(function (n) { return n.attrs['data-midi'] === '84'; }).length === 1, 'RC-D page: the keyboard has 44 keys, F (41) to C (84), as the manual says of the original');
ok(pD.el.find(function (n) { return n.attrs['data-param'] === 'cutoff'; }).length === 1 && pD.el.find(function (n) { return n.attrs['data-inactive'] === 'true'; }).length === (hD.device('track:modeld').spec.pitchWheel ? 0 : 1), 'RC-D page: the pitch wheel is dim and marked while the engine has no pitchWheel row, live when it has');
var kD = function (re) { return lab(pD.el, re)[0]; };
var sk = lab(pD.el, /^Step \d+/);
ok(sk.length === 16 && /Step 1: C2/.test(sk[0].attrs['aria-label']), 'RC-D: sixteen step keys on the panel, step 1 reads C2 (' + sk[0].attrs['aria-label'] + ')');
sk[3].fire('click', {}); pD.update();
var u = undoN(hD);
ok(/selected/.test(sk[3].attrs['aria-label']) && u === undoN(hD), 'RC-D: a step key selects (no edit)');
var keyE3 = pD.el.find(function (n) { return n.attrs['data-midi'] === '52'; })[0];
keyE3.fire('pointerdown', {}); keyE3.fire('pointerup', {}); pD.update();
ok(cellsOf(hD, 'modeld')[3].note === 52 && undoN(hD) === u + 1 && /selected/.test(sk[4].attrs['aria-label']), 'RC-D: with REC the keyboard writes E3 into step 4 in one undo entry and selects step 5');
sk[3].fire('click', {});
kD(/^Accent on the selected/).fire('click', {});
ok(cellsOf(hD, 'modeld')[3].acc === true && cellsOf(hD, 'modeld')[3].vel === 1 && undoN(hD) === u + 2, 'RC-D: ACCENT sets acc and vel 1, one undo entry');
kD(/^Glide from/).fire('click', {});
ok(cellsOf(hD, 'modeld')[3].slide === true && undoN(hD) === u + 3, 'RC-D: GLIDE sets the cell\'s slide');
kD(/^Ratchet/).fire('click', {}); kD(/^Ratchet/).fire('click', {});
ok(cellsOf(hD, 'modeld')[3].rep === 3 && undoN(hD) === u + 5, 'RC-D: RATCHET twice gives rep 3, one undo entry each');
kD(/^Ratchet/).fire('click', {}); kD(/^Ratchet/).fire('click', {});
ok(cellsOf(hD, 'modeld')[3].rep == null, 'RC-D: RATCHET cycles 2, 3, 4, off');
pD.update();
ok(/Step 4: E3, accent, glide/.test(sk[3].attrs['aria-label']), 'RC-D: the key reads note, accent, glide (' + sk[3].attrs['aria-label'] + ')');
// ratchet is played: rep 3 on a step -> three triggers inside it
kD(/^Ratchet/).fire('click', {}); kD(/^Ratchet/).fire('click', {});
var seqD = hD.engine(), trigs = [];
seqD.tracks.modeld.inst.trigger = function (t, ev) { trigs.push([t, ev]); };
seqD.scheduleStep(3, 0, true);
ok(trigs.length === 3 && trigs[0][1].midi === 52 && trigs[1][0] > trigs[0][0], 'RC-D: the sequencer plays the ratchet step as three triggers of E3 (' + trigs.length + ')');
u = undoN(hD);
sk[4].fire('click', {}); kD(/^Tie the selected step/).fire('click', {});
ok(cellsOf(hD, 'modeld')[3].len === 2 && cellsOf(hD, 'modeld')[4] === null && undoN(hD) === u + 1, 'RC-D: TIE on step 5 lengthens step 4 to 2 steps, one undo entry');
var len0 = cellsOf(hD, 'modeld').length;
kD(/^Pattern length/).fire('click', {});
ok(cellsOf(hD, 'modeld').length === (len0 === 16 ? 32 : 16) && undoN(hD) === u + 2, 'RC-D: LENGTH switches the variant between 16 and 32 steps (' + len0 + ' -> ' + cellsOf(hD, 'modeld').length + ')');
if (cellsOf(hD, 'modeld').length === 16) kD(/^Pattern length/).fire('click', {});
pD.update();
kD(/^Show steps/).fire('click', {}); pD.update();
ok(/^Step 17/.test(sk[0].attrs['aria-label']), 'RC-D: PAGE shows steps 17 to 32');
kD(/^Show steps/).fire('click', {}); pD.update();
var before = cellsOf(hD, 'modeld').map(function (c) { return c && c.note; });
kD(/semitone up/).fire('click', {});
ok(cellsOf(hD, 'modeld').every(function (c, i) { return !c || c.note === before[i] + 1; }), 'RC-D: transpose +1 moves every note');
sk[0].fire('click', {}); kD(/^Make the selected step a rest/).fire('click', {});
ok(cellsOf(hD, 'modeld')[0] === null, 'RC-D: REST empties the selected step');
u = undoN(hD);
kD(/^Clear the whole pattern/).fire('click', {});
ok(cellsOf(hD, 'modeld').every(function (c) { return c === null; }) && undoN(hD) === u + 1, 'RC-D: CLEAR empties the pattern in one undo entry');
gD.reg['so-undo'].fire('click');
ok(cellsOf(hD, 'modeld').some(function (c) { return c; }), 'RC-D: Undo restores it');
ok(pD.el.find(function (n) { return n.attrs['data-midi'] != null; }).length === 44, 'RC-D landscape: the 44-key keyboard');

// ---- RC-D: W1's Presets on the page (patch and pattern menus, save, load, copy as text, paste text)
if (gD.sb.Presets) {
  var menus = gD.body.find(function (n) { return n.className === 'so-group so-menu'; });
  var patMenu = menus.filter(function (m) { return m.attrs['aria-label'] === 'Pattern bank'; })[0], patchMenu = menus.filter(function (m) { return m.attrs['aria-label'] === 'Patch presets'; })[0];
  var btnIn = function (root, t) { return root.find(function (n) { return n.tagName === 'BUTTON' && n.textContent === t; })[0]; };
  var dlg = function () { return gD.body.find(function (n) { return n.className === 'so-dlg-back'; }).pop(); };
  ok(patMenu && patchMenu && patMenu.find(function (n) { return n.tagName === 'SELECT'; }).length === 1, 'RC-D: patch and pattern menus with a select each');
  var factoryPats = gD.sb.Presets.patterns.list('modeld').length;
  var cellsSaved = JSON.stringify(cellsOf(hD, 'modeld'));
  btnIn(patMenu, 'Save').fire('click');
  var dl = dlg(); dl.find(function (n) { return n.tagName === 'INPUT'; })[0].value = 'Check line';
  btnIn(dl, 'Save').fire('click');
  var mine = gD.sb.Presets.patterns.list('modeld').filter(function (x) { return x.name === 'Check line'; })[0];
  ok(mine && gD.sb.Presets.patterns.list('modeld').length === factoryPats + 1 && !dl.parentNode, 'RC-D: Save stores the pattern under its name and closes the dialog');
  kD(/^Clear the whole pattern/).fire('click', {});
  var selP = patMenu.find(function (n) { return n.tagName === 'SELECT'; })[0];
  selP.value = mine.id; selP.fire('change');
  ok(JSON.stringify(cellsOf(hD, 'modeld')) === cellsSaved, 'RC-D: choosing the stored pattern loads it back (one undo entry)');
  btnIn(patMenu, 'Copy as text').fire('click');
  var dl2 = dlg(), txt = dl2.find(function (n) { return n.tagName === 'TEXTAREA'; })[0].value;
  ok(/"format":"pattern"/.test(txt) && /load it again with Paste text/.test(dl2.textContent), 'RC-D: Copy as text shows the pattern as JSON text and says why (' + txt.length + ' chars)');
  btnIn(dl2, 'Close').fire('click');
  kD(/^Clear the whole pattern/).fire('click', {});
  btnIn(patMenu, 'Paste text').fire('click');
  var dl3 = dlg(); dl3.find(function (n) { return n.tagName === 'TEXTAREA'; })[0].value = txt;
  btnIn(dl3, 'Load').fire('click');
  ok(JSON.stringify(cellsOf(hD, 'modeld')) === cellsSaved && !dl3.parentNode, 'RC-D: Paste text imports the pattern and loads it');
  btnIn(patMenu, 'Paste text').fire('click');
  var dl4 = dlg(); dl4.find(function (n) { return n.tagName === 'TEXTAREA'; })[0].value = 'not a pattern';
  btnIn(dl4, 'Load').fire('click');
  ok(dl4.parentNode && /Not understood/.test(dl4.textContent), 'RC-D: Paste text refuses text it does not understand, and says so');
  btnIn(dl4, 'Close').fire('click');
  var cut0 = hD.getParam('modeld.cutoff');
  btnIn(patchMenu, 'Save').fire('click');
  var dl5 = dlg(); dl5.find(function (n) { return n.tagName === 'INPUT'; })[0].value = 'Check patch'; btnIn(dl5, 'Save').fire('click');
  var myPatch = gD.sb.Presets.list('modeld').filter(function (x) { return x.name === 'Check patch'; })[0];
  hD.setParam('modeld.cutoff', cut0 > 0 ? cut0 * 0.5 : 1);
  var selQ = patchMenu.find(function (n) { return n.tagName === 'SELECT'; })[0];
  selQ.value = myPatch.id; selQ.fire('change');
  ok(myPatch && Math.abs(hD.getParam('modeld.cutoff') - cut0) < 1e-9, 'RC-D: a saved patch applies back through the Host (cutoff ' + cut0 + ')');
}

// ================================================================= RC-106
var PJ = { title: 'RC-106', global: 'RC106', device: 'juno', panel: 'rc106', patterns: 5, bars: 2, drive: false, js: '106.js', land: '0 0 1600 800', port: '0 0 560 1824' };
files('106.html', PJ);
var gJ = boot('106.html', 1280);
var rJ = common(gJ, PJ), hJ = rJ.host, pJ = rJ.panel;
var vJ = hJ.document().tracks[0].variants;
ok(Object.keys(vJ).every(function (k) { return vJ[k].cells.some(function (c) { return c && c.notes && c.notes.length >= 3 && c.notes.length <= 6 && c.note === c.notes[0]; }); }), 'RC-106: every stored pattern holds chords (3 to 6 notes, note = the lowest)');
pJ.update();
var skJ = lab(pJ.el, /^Step \d+/), kJ = function (re) { return lab(pJ.el, re)[0]; };
ok(skJ.length === 16 && /Step 3: Cm7/.test(skJ[2].attrs['aria-label']), 'RC-106: step keys name the chord (' + skJ[2].attrs['aria-label'] + ')');
skJ[0].fire('click', {});
var uj = undoN(hJ);
[57, 60, 64].forEach(function (m) { var k = pJ.el.find(function (n) { return n.attrs['data-midi'] === String(m); })[0]; k.fire('pointerdown', {}); k.fire('pointerup', {}); });
var c0 = cellsOf(hJ, 'juno')[0];
ok(c0 && c0.notes && c0.notes.join() === '57,60,64' && c0.note === 57 && undoN(hJ) === uj + 3, 'RC-106: three key taps build A minor on step 1, one undo entry each');
pJ.update();
ok(/Step 1: Am \(A3 C4 E4\)/.test(skJ[0].attrs['aria-label']), 'RC-106: the key reads Am (' + skJ[0].attrs['aria-label'] + ')');
var k60 = pJ.el.find(function (n) { return n.attrs['data-midi'] === '60'; })[0]; k60.fire('pointerdown', {}); k60.fire('pointerup', {});
ok(cellsOf(hJ, 'juno')[0].notes.join() === '57,64', 'RC-106: a second tap removes a note from the chord');
k60.fire('pointerdown', {}); k60.fire('pointerup', {});
kJ(/^Copy the selected chord/).fire('click', {});
ok(cellsOf(hJ, 'juno')[1] && cellsOf(hJ, 'juno')[1].notes.join() === '57,60,64' && undoN(hJ) === uj + 6, 'RC-106: COPY puts the chord on step 2 in one undo entry');
pJ.update();
ok(/selected/.test(skJ[1].attrs['aria-label']), 'RC-106: COPY selects the next step');
var c2 = pJ.el.find(function (n) { return n.attrs['data-midi'] === '48'; })[0]; c2.fire('pointerdown', { shiftKey: true }); c2.fire('pointerup', {});
ok(cellsOf(hJ, 'juno')[1].notes.join() === '48,52,55,57,60,64', 'RC-106: Shift on a key adds a major triad (six notes)');
var c7 = pJ.el.find(function (n) { return n.attrs['data-midi'] === '70'; })[0]; c7.fire('pointerdown', {}); c7.fire('pointerup', {});
ok(cellsOf(hJ, 'juno')[1].notes.length === 6, 'RC-106: a step holds at most six notes');
kJ(/^Tie the selected step/).fire('click', {});
ok(cellsOf(hJ, 'juno')[0].len === 2 && cellsOf(hJ, 'juno')[1] === null, 'RC-106: TIE on step 2 holds the chord of step 1 over it');
kJ(/semitone up/).fire('click', {});
ok(cellsOf(hJ, 'juno')[0].notes.join() === '58,61,65' && cellsOf(hJ, 'juno')[0].note === 58, 'RC-106: transpose moves every chord note');
// the chord reaches the instrument as one trigger with several notes
var seqJ = hJ.engine(), tj = [];
seqJ.tracks.juno.inst.trigger = function (t, ev) { tj.push(ev); };
seqJ.scheduleStep(0, 0, true);
ok(tj.length === 1 && tj[0].notes && tj[0].notes.join() === '58,61,65' && tj[0].dur > seqJ.stepSec() * 1.5, 'RC-106: the sequencer triggers the juno once with ev.notes = the chord, held over the tie');
ok(pJ.el.find(function (n) { return n.attrs['data-midi'] != null; }).length === 49, 'RC-106 landscape: the 49-key keyboard');

// ================================================================= RC-808 and RC-909 (Showroom Crew W3: 808.html, 909.html, drums-solo.js)
// The whole kit as tracks; the song is the pattern bank (variants A..P, sections A and B); the real machine panel.
[['808', ['bd', 'sd', 'lt', 'mt', 'ht', 'lc', 'mc', 'hc', 'rs', 'cl', 'cp', 'ma', 'cb', 'cy', 'oh', 'ch']], ['909', ['bd', 'sd', 'lt', 'mt', 'ht', 'rs', 'cp', 'ch', 'oh', 'cr', 'rd']]].forEach(function (mk) {
  var m = mk[0], kit = mk[1].map(function (v) { return v + m; }), T = 'RC-' + m, file = m + '.html';
  var html = fs.readFileSync(path.join(SOLO, file), 'utf8'), refs = [];
  html.replace(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g, function (x, u) { refs.push(u); return x; });
  ok(refs.every(function (u) { return !/^(https?:)?\/\//.test(u) && u.charAt(0) !== '/' && fs.existsSync(path.join(SOLO, u)); }), T + ': every file the page names is relative and exists (' + refs.join(' ') + ')');
  ok(['../engine/drums.js', '../engine/host.js', '../ui/panels.js', 'solo.js', 'drums-solo.js'].every(function (u) { return refs.indexOf(u) >= 0; }) && new RegExp('data-machine="' + m + '"').test(html), T + ': the real engine, Host, panel and framework; body data-machine=' + m);
  ok(new RegExp('<title>' + T + '</title>').test(html) && !MARKS.test(html + fs.readFileSync(path.join(SOLO, 'drums-solo.js'), 'utf8')), T + ': title ' + T + ', no maker marks');
  var ga = N.prototype.getAttribute;
  N.prototype.getAttribute = function (k) { return k === 'data-machine' && this.tagName === 'BODY' ? m : ga.call(this, k); };
  var g = boot(file, 1280);
  N.prototype.getAttribute = ga;
  var A = g.sb['RC' + m], host = A.host(), d = host.document();
  ok(d.tracks.map(function (t) { return t.name; }).join() === kit.join() && d.tracks.every(function (t) { return t.type === t.name && t.kind === 'drum'; }), T + ': the whole kit as tracks (' + kit.length + ')');
  ok(d.sections.length === 2 && d.sections[0].name === 'A' && d.sections[1].name === 'B' && kit.every(function (t) { return d.sections[0].play[t] === 'A' && d.sections[1].play[t] === 'B'; }), T + ': sections A and B play pattern 1\'s A and B on every voice');
  ok(d.tracks.every(function (t) { return Object.keys(t.variants).join('') === 'ABCDEFGHIJKL'; }), T + ': six stored grooves as variants A..L (slot k = 2k-1, 2k)');
  ok(A.grooves.length === 6 && A.grooves.every(function (gr, i) {
    var a = d.tracks.map(function (t) { return JSON.stringify(t.variants['ABCDEFGHIJKL'.charAt(i * 2)]); }).join(), b = d.tracks.map(function (t) { return JSON.stringify(t.variants['ABCDEFGHIJKL'.charAt(i * 2 + 1)]); }).join();
    return a !== b && d.tracks.some(function (t) { return t.variants['ABCDEFGHIJKL'.charAt(i * 2)].cells.some(Boolean); });
  }), T + ': every groove has hits, and its A and B differ');
  var box = g.reg['so-panel'], pn = A.panel();
  ok(pn && pn.key === 'rc' + m && box.find(function (n) { return n.tagName === 'SVG'; })[0].attrs.viewBox === (m === '808' ? '0 0 1200 760' : '0 0 1200 720'), T + ': the real rc' + m + ' panel, landscape at 1280 px');
  var M = A.machine();
  ok(M && M.bank() && M.slot() === 0, T + ': the panel\'s machine sees the bank, pattern 1');
  ok(!g.reg['so-patterns'] || !g.reg['so-patterns'].parentNode, T + ': the bar\'s pattern buttons are removed (the slots are on the panel)');
  ok(!!g.sb.Presets === !!g.reg['so-presets'], T + ': the Kits & patterns button follows the Presets global (' + (g.sb.Presets ? 'present' : 'absent') + ')');
  var u0 = host.editor()._undo.length, keys = lab(pn.el, /^Step \d+/);
  M.setMode('A'); M.select(kit[2]); pn.update();
  keys[7].fire('click', {});
  var lt = host.document().tracks[2].variants.A.cells;
  ok(lt[7] && host.editor()._undo.length === u0 + 1, T + ': a step key on the page adds a ' + kit[2] + ' hit to pattern 1 A, one undo entry');
  g.reg['so-undo'].fire('click');
  ok(!host.document().tracks[2].variants.A.cells[7], T + ': the bar\'s Undo takes it back');
  var pp = g.sb.Panels.render(host.device('track:' + kit[0]), host, { layout: 'portrait' });
  ok(pp.el.children[0].attrs.viewBox.split(' ')[2] === '560' && lab(pp.el, /^Step \d+/).length === 16 && lab(pp.el, /^Pattern \d$/).length === 8, T + ': portrait for phones: 560 wide, sixteen keys, eight slots');
  pp.dispose();
});

// ---- the RC-909's voice source at start (Pressing Crew G2): the manifest decides; Solo.boot's sections option
(function () {
  var asked = [];
  function withManifest(m) {
    return function (sb) {
      sb.fetch = function (u) {
        asked.push(String(u));
        if (/manifest\.json$/.test(u)) return Promise.resolve({ ok: true, json: function () { return Promise.resolve(m); } });
        return Promise.resolve({ ok: false, status: 404, arrayBuffer: function () { return Promise.resolve(null); } });
      };
    };
  }
  var N0 = N.prototype.getAttribute;
  N.prototype.getAttribute = function (k) { return k === 'data-machine' && this.tagName === 'BODY' ? '909' : N0.call(this, k); };
  var g = boot('909.html', 1280, null, withManifest({ 'tr909-rom': false, 'tr909-robroy': true }));
  N.prototype.getAttribute = N0;
  var A = g.sb.RC909, host = A.host();
  ok(g.refs.indexOf('../engine/sampled909.js') > g.refs.indexOf('../engine/drums.js') && g.refs.indexOf('../engine/assets.js') > g.refs.indexOf('../engine/sampled909.js'), 'RC-909 page: sampled909.js and assets.js after drums.js');
  ok(host.document().sections.map(function (x) { return x.name; }).join() === 'A,B' && host.editor()._undo.length === 0, 'RC-909 page: the bank song comes from Solo.boot\'s sections option (two sections, no undo entry)');
  return A.sourceReady.then(function () {
    var d = host.document();
    ok(d.tracks.every(function (t) { return t.type === t.name + 's' && t.inst === t.type; }) && host.editor()._undo.length === 0, 'RC-909 page: with the Rob Roy set in the manifest it opens on SAMPLE (' + d.tracks[0].type + '), no undo entry');
    ok(d.sections.length === 2 && d.tracks.every(function (t) { return Object.keys(t.variants).join('') === 'ABCDEFGHIJKL'; }), 'RC-909 page: the bank is unchanged by the source');
    ok(asked.length === 1 && /manifest\.json$/.test(asked[0]), 'RC-909 page: only the manifest is requested before a tap (' + asked.join(' ') + ')');
    var src = A.panel() && A.panel().kit.source;
    ok(src && src.value() === 'SAMPLE' && src.reason('SAMPLE') === '' && src.reason('ROM') === 'no ROM images loaded', 'RC-909 page: the panel reads SAMPLE; ROM unavailable with its reason');
    asked.length = 0;
    N.prototype.getAttribute = function (k) { return k === 'data-machine' && this.tagName === 'BODY' ? '909' : N0.call(this, k); };
    var g2 = boot('909.html', 390, null, withManifest({ 'tr909-rom': false, 'tr909-robroy': false }));
    N.prototype.getAttribute = N0;
    return g2.sb.RC909.sourceReady.then(function () {
      var d2 = g2.sb.RC909.host().document();
      ok(d2.tracks.every(function (t) { return t.type === t.name; }), 'RC-909 page: without the set it stays on SYNTH');
      var s2 = g2.sb.RC909.panel().kit.source;
      ok(s2.reason('SAMPLE') === 'the sample files are not installed' || s2.reason('SAMPLE') === 'the sample files are not loaded', 'RC-909 page: SAMPLE unavailable with its reason (' + s2.reason('SAMPLE') + ')');
    });
  });
})().then(function () { return u1(); }).then(function () { console.log('OK: ' + passed + ' checks passed'); process.exit(0); }, function (e) { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });

// ================================================================= Operator Crew U1: Space, one control one place, the phone bar
// (C1 findings 5, 6 and 7 for the pages). The fake document has no capture phase, so what is checked is the mechanism: the
// framework's listener takes the key (preventDefault and stopPropagation, which keep a focused button from clicking) and its keyup.
function fireKey(g, o) {
  var ev = Object.assign({ type: 'keydown', key: ' ', code: 'Space', target: g.body, ctrlKey: false, metaKey: false, altKey: false, repeat: false, defaultPrevented: false, stopped: false }, o || {});
  ev.preventDefault = function () { ev.defaultPrevented = true; }; ev.stopPropagation = function () { ev.stopped = true; };
  ((g.sb.document.listeners || {})[ev.type] || []).slice().forEach(function (f) { f(ev); });
  return ev;
}
function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
function spacePage(T, file, machine, premade, global, hasTempo, hasPatterns) {
  var ga = N.prototype.getAttribute;
  if (machine) N.prototype.getAttribute = function (k) { return k === 'data-machine' && this.tagName === 'BODY' ? machine : ga.call(this, k); };
  var g = boot(file, 1280, premade);
  N.prototype.getAttribute = ga;
  var A = g.sb[global], h = A.host(), Tr = h.transport, calls = [];
  Tr.play = function () { calls.push('play'); }; Tr.stop = function () { calls.push('stop'); };
  var e0 = fireKey(g);
  ok(calls.length === 0 && !e0.defaultPrevented, T + ': Space before the audio has started does nothing (the start button keeps the key)');
  h.start = function () { return Promise.resolve(true); };
  g.reg['so-start'].fire('click');
  return tick().then(tick).then(function () {
    ok(A.started(), T + ': started (host.start stood in for the audio)');
    calls.length = 0;
    var e1 = fireKey(g);
    ok(calls.join() === 'play' && e1.defaultPrevented && e1.stopped, T + ': Space on the page starts it, and the event is taken (' + calls.join() + ')');
    var kup = fireKey(g, { type: 'keyup' });
    ok(kup.defaultPrevented && kup.stopped, T + ': the key\'s keyup is swallowed too (a browser that clicks a button on keyup does not)');
    var kup2 = fireKey(g, { type: 'keyup' });
    ok(!kup2.defaultPrevented, T + ': a keyup with no Space before it is left alone');
    var n = calls.length, fld = ['input', 'textarea', 'select'].map(function (t) { return fireKey(g, { target: new N(t) }); });
    ok(calls.length === n && fld.every(function (e) { return !e.defaultPrevented; }), T + ': Space in an input, a textarea or a select is left to the field');
    var dlg = new N('div'); dlg.setAttribute('role', 'dialog'); var db = new N('button'); dlg.appendChild(db);
    var eD = fireKey(g, { target: db });
    var mn = new N('div'); mn.setAttribute('role', 'menu'); var mb = new N('button'); mn.appendChild(mb);
    var eM = fireKey(g, { target: mb });
    ok(calls.length === n && !eD.defaultPrevented && !eM.defaultPrevented, T + ': Space on a button inside a dialog or a menu keeps its own click');
    fireKey(g, { ctrlKey: true }); fireKey(g, { metaKey: true }); fireKey(g, { altKey: true });
    ok(calls.length === n, T + ': Ctrl, Meta and Alt with Space are not the page\'s');
    var eR = fireKey(g, { repeat: true });
    ok(calls.length === n && eR.defaultPrevented, T + ': holding Space toggles once (the repeat is taken, not acted on)');
    var eB = fireKey(g, { target: A.el.play });
    ok(calls.length === n + 1 && eB.defaultPrevented && eB.stopped, T + ': Space with the Play button focused toggles once and stops the event, so the button does not also click');
    var pb = A.panel().el.find(function (x) { return x.attrs.role === 'button' || x.attrs.role === 'radio'; })[0];
    var eP = fireKey(g, { target: pb });
    ok(pb && calls.length === n + 2 && eP.defaultPrevented && eP.stopped, T + ': Space with a panel key focused toggles once and stops the event (' + (pb && pb.attrs['aria-label']) + ')');
    A.el.play.fire('click');
    ok(calls.length === n + 3 && calls.slice(-3).join() === 'play,play,play', T + ': the Play button and Space are the same toggle');
    var tmp = A.el.tempo, pat = A.el.patterns;
    ok(hasTempo ? !!tmp && tmp.attrs.hidden === 'hidden' : (!tmp || tmp.attrs.hidden == null), T + ': the bar\'s tempo group is ' + (hasTempo ? 'hidden (the panel has a TEMPO knob)' : 'shown (the panel has no tempo control)'));
    ok(hasPatterns === 'removed' ? !pat || !pat.parentNode : hasPatterns ? !!pat && pat.attrs.hidden === 'hidden' : (!pat || pat.attrs.hidden == null), T + ': the bar\'s pattern buttons are ' + (hasPatterns === 'removed' ? 'gone (the panel has the slots)' : hasPatterns ? 'hidden (the panel has pattern keys)' : 'shown or absent (the panel has none)'));
    return A;
  });
}
function u1() {
  var cssText = fs.readFileSync(path.join(SOLO, 'solo.css'), 'utf8');
  var ps = ['so-status', 'so-play', 'so-patterns', 'so-tempo', 'so-bpm', 'so-drum', 'so-drive', 'so-panel', 'so-gate', 'so-gate-note', 'so-slower', 'so-faster', 'so-start'];
  return spacePage('RC-303 page', '303.html', null, ps, 'RC303', true, true).then(function (A) {
    ok(A.el.drum.textContent === 'Backing kick: off' && /id="so-drum"[^>]*title="A kick drum under the line[^"]*">Backing kick: off</.test(fs.readFileSync(path.join(SOLO, '303.html'), 'utf8')), 'RC-303 page: the kick button says what it is, "Backing kick: off", with a title (page and framework)');
    A.el.drum.fire('click');
    ok(A.el.drum.textContent === 'Backing kick: on', 'RC-303 page: and "Backing kick: on" once it is on');
    ok(/aria-label="Drive: distortion on the line, not the volume"/.test(fs.readFileSync(path.join(SOLO, '303.html'), 'utf8')) && /Drive: distortion on the line, not the volume/.test(fs.readFileSync(path.join(SOLO, 'solo.js'), 'utf8')), 'RC-303 page and framework: Drive says it is distortion, not the volume');
    ok(/title="Play or stop \(Space\)"/.test(fs.readFileSync(path.join(SOLO, '303.html'), 'utf8')) && /id="so-tempo"/.test(fs.readFileSync(path.join(SOLO, '303.html'), 'utf8')), '303.html: the Play button\'s title names Space and the tempo group has its id');
    return spacePage('RC-D page', 'd.html', null, null, 'RCD', false, false);
  }).then(function () { return spacePage('RC-106 page', '106.html', null, null, 'RC106', false, false); })
    .then(function () { return spacePage('RC-808 page', '808.html', '808', null, 'RC808', true, 'removed'); })
    .then(function () { return spacePage('RC-909 page', '909.html', '909', null, 'RC909', true, 'removed'); })
    .then(function () {
      // the presets: one box, one button on a phone (finding 5)
      var g = boot('d.html', 390);
      var wrap = g.reg['so-presets-wrap'], tg = g.reg['so-presets-toggle'], body = g.reg['so-presets-body'];
      ok(wrap && tg && body && g.sb.Presets, 'RC-D page: the Patch and Pattern rows sit in one box with a Presets button');
      var menus = body.find(function (n) { return n.className === 'so-group so-menu'; });
      ok(menus.length === 2 && menus.every(function (m) { return m.parentNode === body; }), 'RC-D page: both menu rows are inside that box');
      ok(tg.attrs['aria-expanded'] === 'false' && tg.attrs['aria-controls'] === 'so-presets-body' && wrap.attrs['data-open'] == null, 'the Presets button starts closed (aria-expanded false, aria-controls the box)');
      tg.fire('click');
      ok(tg.attrs['aria-expanded'] === 'true' && wrap.attrs['data-open'] === 'true', 'it opens the rows');
      tg.fire('click');
      ok(tg.attrs['aria-expanded'] === 'false' && wrap.attrs['data-open'] == null, 'and closes them again');
      // the style sheet: shown whole on a desk, behind the button under 720 px, hidden elements really hidden, no sideways scroll
      var mq = /@media \(max-width: 719px\) \{([\s\S]*?)\n\}/.exec(cssText), base = cssText.replace(mq ? mq[0] : '', '');
      ok(/\[hidden\] \{ display: none !important; \}/.test(cssText), 'solo.css: a hidden bar control is really hidden');
      ok(/\.so-presets-toggle \{ display: none; \}/.test(base) && /\.so-presets-body \{ display: contents; \}/.test(base), 'solo.css: on a desk the Presets button is hidden and the rows show as before');
      ok(mq && /\.so-presets-toggle \{ display: inline-block; \}/.test(mq[1]) && /\.so-presets-body \{ display: none; \}/.test(mq[1]) && /\.so-presets\[data-open\] \.so-presets-body \{ display: flex/.test(mq[1]), 'solo.css: under 720 px the rows are behind the button and open with it');
      ok(/html \{ overflow-x: hidden;/.test(cssText) && /body \{[^}]*overflow-x: hidden/.test(cssText), 'solo.css: the page does not scroll sideways');
    });
}

