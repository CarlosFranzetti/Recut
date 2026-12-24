/* ReCut app - ui/faces.js
 * Global `Faces`: the face registry and renderer. A face is DATA (facedefs.js): sections of parameter names in signal
 * order, one hero graph drawn from the parameters, a glyph, a few size hints. Min, max, unit and default are always read
 * from device.spec, never restated by a face, so a changed range in the engine reaches every face with no edit.
 *
 *   Faces.define(type, layout)
 *   Faces.render(device, density, host) -> {el, update(), dispose(), resize(w,h)}     density: chip | strip | face | window
 *   Faces.has(type)   Faces.fallback(device, density, host)   Faces.glyph(typeOrDevice, px)   Faces.lint(host)
 *   Faces.param(device, host, name)      value of one parameter for hero code (host.getParam, else the spec default)
 *   Faces.palette                        colours for the hero being drawn: {ink, dim, wash, fg, line, bg, on, dashed}
 *
 * layout: {
 *   glyph: '<svg-inner-markup for a 16x16 viewBox, stroke currentColor>',
 *   hero: function (ctx2d, w, h, device, host) {},  live: true to redraw every update() (meters), else only on change
 *   sections: [{title, params: ['cutoff', {p:'wave', widget:'select', label:'wave', options:[...]}], widget:'knob'|'slider'}],
 *   strip: [param names for the strip density], width: {strip, face, window}, height: {strip, face, window},
 *   heroH: {strip, face, window}, labels: {param: 'text'}, options: {param: [choices] | function (device, host) -> [choices]},
 *   skin: {ink, dim, wash} overrides the family colours for this face (the 808 and 909 looks); a spec entry with basis 'prior'
 *   (a guessed value, not fitted) gets a small dotted ring on its control,
 *   panels: [{density: ['window'], build: function ({device, host, density, width}) -> {el, update(), resize(w,h)?, dispose()?}}]
 *           extra DOM between the hero and the sections (the sampler's zone map, region panel and buttons),
 *   quick: [param names] shown instead of the sections at face density (like strip), live: true | function (device, host),
 *   sigExtra: function (device, host) -> string appended to the hero redraw signature,
 *   heroPointer: function (phase 'down'|'move'|'up', {x, y, w, h}, device, host, api) -> state|null  (drag handles on the hero;
 *                api.write(param, v) holds the path once per gesture and writes it)
 * }
 * Every control writes host.setParam(device.pathPrefix + '.' + param, v) and calls host.hold(path) when a drag starts.
 * Hold is released only by the host's "re-enable arranged", not here. Spec params that no section names go to a "more"
 * drawer, so no parameter is ever unreachable. A section may give `match: '^send\\.'` (a regexp source) instead of
 * `params`, to take every spec param whose name matches (used by the channel strip for its per-send levels).
 * Knob double-click home: the current section's `set` value, else the song document's value when the control was built, else spec.value.
 * Mute and solo toggles never call host.hold (session state). A numeric 0..1 flag (sampler loop, reverse) takes widget:'toggle' and writes 1 or 0.
 * Window density: no head of its own (the window owns the title bar); hero first, then the same sections and "more" drawer
 * as the face density. resize(w, h) there takes the whole body below the title bar: the hero gets the width and ~42% of the height.
 * Markup uses theme.css (A2) classes: .face[data-density] > .face-head (.face-glyph .face-title .face-sub) + .face-body
 * (.face-hero, .face-section > .face-section-title + .face-controls, details.face-more); head and title also carry
 * hv-head / hv-title (A4 hooks a double-click on them). The chip density is inline glyph + name with no border
 * (wrap it in button.chip for a slot). No stylesheet is injected from here.
 * Works in Node with a fake document; nothing throws on a missing host method.
 */
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : (typeof globalThis !== 'undefined' ? globalThis : this);

  var defs = {};
  var DENSITIES = ['chip', 'strip', 'face', 'window'];
  var FAM = {
    drums: { ink: '#fc9b6f', dim: '#9a5d40', wash: '#31180c' }, fx: { ink: '#d8b349', dim: '#836c28', wash: '#281e02' },
    time: { ink: '#21d1ca', dim: '#0c7f7a', wash: '#002624' }, keys: { ink: '#55c4fe', dim: '#30779c', wash: '#042232' },
    tone: { ink: '#9cb4fe', dim: '#5a6ca4', wash: '#171e35' }, bass: { ink: '#c4a4fe', dim: '#77629c', wash: '#231a32' },
    dynamics: { ink: '#ea97d8', dim: '#8f5a84', wash: '#2c1628' }, utility: { ink: '#b0b8c5', dim: '#6a6f77', wash: '#1d1f23' }
  };
  var FAMILY = {
    kick: 'drums', clap: 'drums', hat_closed: 'drums', hat_open: 'drums', shaker: 'drums', perc: 'drums', sub: 'bass', bass: 'bass',
    stab: 'keys', fm: 'keys', lead: 'keys', pad: 'keys', riser: 'fx', impact: 'fx', compressor: 'dynamics', limiter: 'dynamics', sidechain: 'dynamics', comp: 'dynamics', truepeak: 'dynamics', plate: 'time', room: 'time',
    delay: 'time', reverb: 'time', chorus: 'time', filter: 'tone', eq3: 'tone', saturator: 'tone', widener: 'utility', decorrelate: 'utility', bandwidth: 'utility', channel: 'utility', sampler: 'drums',
    bd808: 'drums', sd808: 'drums', cp808: 'drums', ch808: 'drums', oh808: 'drums', cy808: 'drums', cb808: 'drums', lt808: 'drums', mt808: 'drums', ht808: 'drums', lc808: 'drums', mc808: 'drums', hc808: 'drums', rs808: 'drums', cl808: 'drums', ma808: 'drums',
    bd909: 'drums', sd909: 'drums', lt909: 'drums', mt909: 'drums', ht909: 'drums', rs909: 'drums', cp909: 'drums', ch909: 'drums', oh909: 'drums', cr909: 'drums', rd909: 'drums'
  };
  var DEFAULT_W = { strip: 176, face: 380, window: 560 };
  var HERO_H = { strip: 40, face: 76, window: 170 };
  // choices for string params; a layout's `options` wins. Names are the engine's own.
  var OPTIONS = {
    wave: ['sine', 'square', 'sawtooth', 'triangle'],
    mode: ['lowpass', 'highpass', 'bandpass', 'notch', 'peaking', 'lowshelf', 'highshelf', 'allpass'],
    division: [{ value: '', label: 'free' }, '1/32', '1/16', '1/16d', '1/16t', '1/8', '3/16', '1/8d', '1/8t', '1/4', '1/4d', '1/4t', '1/2', '1/1'],
    algo: ['ir', 'freeverb'], curve: ['lin', 'db'],
    filter: ['off', 'lowpass', 'highpass', 'bandpass', 'notch', 'lp24', 'hp24'], lfoWave: ['sine', 'triangle', 'square', 'sawtooth']
  };

  // ------------------------------------------------------------------ small helpers
  function h(tag, cls, text) {
    var e = root.document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function add(parent, child) { if (parent && child) parent.appendChild(child); return parent; }
  function setAttr(e, k, v) { try { e.setAttribute(k, v); } catch (x) {} }
  function safe(fn, dflt) { try { var v = fn(); return v === undefined ? dflt : v; } catch (e) { return dflt; } }
  function keys(o) { var a = []; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) a.push(k); return a; }

  function kindOf(entry) {
    if (!entry) return null;
    if (typeof entry.min === 'number' && typeof entry.max === 'number') return 'num';
    if (typeof entry.value === 'boolean') return 'bool';
    if (typeof entry.value === 'string') return 'str';
    return null;
  }
  function isLog(e) { return e.min > 0 && e.max / e.min > 50; }
  function itemOf(it) { return (typeof it === 'string') ? { p: it } : it; }
  function familyOf(device) { return device.family || FAMILY[device.type] || 'utility'; }

  // ------------------------------------------------------------------ native fallbacks, used only if Widgets is absent
  var NATIVE = {
    knob: function (o) { return nativeRange(o); },
    slider: function (o) { return nativeRange(o); },
    toggle: function (o) {
      var el = h('label', 'hv-nat'), cb = h('input'); cb.type = 'checkbox'; cb.checked = !!o.value;
      cb.addEventListener('change', function () { if (o.onInput) o.onInput(!!cb.checked); });
      add(el, h('span', null, o.label || '')); add(el, cb);
      return { el: el, set: function (v) { cb.checked = !!v; }, setState: function () {} };
    },
    select: function (o) {
      var el = h('label', 'hv-nat'), sel = h('select'), i;
      for (i = 0; i < (o.options || []).length; i++) { var op = h('option', null, String(o.options[i])); op.value = o.options[i]; add(sel, op); }
      sel.value = o.value;
      sel.addEventListener('change', function () { if (o.onInput) o.onInput(sel.value); });
      add(el, h('span', null, o.label || '')); add(el, sel);
      return { el: el, set: function (v) { sel.value = v; }, setState: function () {} };
    },
    curve: function (o) {
      var cv = h('canvas', 'hv-curve'), dpr = Math.max(1, safe(function () { return root.devicePixelRatio; }, 1) || 1);
      cv.width = Math.round(o.width * dpr); cv.height = Math.round(o.height * dpr);
      cv.style.width = o.width + 'px'; cv.style.height = o.height + 'px';
      var api = { el: cv, redraw: function () {
        var c = cv.getContext && cv.getContext('2d'); if (!c) return;
        if (c.setTransform) c.setTransform(dpr, 0, 0, dpr, 0, 0);
        o.draw(c, o.width, o.height);
      } };
      api.redraw();
      return api;
    }
  };
  function nativeRange(o) {
    var el = h('label', 'hv-nat'), inp = h('input'), val = h('span', 'hv-nat-val');
    inp.type = 'range'; inp.min = o.min; inp.max = o.max; inp.step = (o.max - o.min) / 1000; inp.value = o.value;
    inp.addEventListener('pointerdown', function () { if (o.onHold) o.onHold(); });
    inp.addEventListener('input', function () { var v = parseFloat(inp.value); val.textContent = fmt(v, o.unit); if (o.onInput) o.onInput(v); });
    val.textContent = fmt(o.value, o.unit);
    add(el, h('span', null, o.label || '')); add(el, inp); add(el, val);
    return { el: el, set: function (v) { inp.value = v; val.textContent = fmt(v, o.unit); }, setState: function (s) { setAttr(el, 'data-state', s || ''); } };
  }
  function fmt(v, unit) { return (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 1000) / 1000) + (unit ? ' ' + unit : ''); }
  function widget(name) { var W = root.Widgets; return (W && typeof W[name] === 'function') ? W[name] : NATIVE[name]; }

  // ------------------------------------------------------------------ palette for hero code
  function readPalette(R, colors) {
    var fam = familyOf(R.device), f = FAM[fam] || FAM.utility, dashed = !!(R.device.ref && R.device.ref._bypassed), sk = R.layout.skin;
    if (sk) {
      f = sk;
      if (colors && colors.ink) colors = Object.assign({}, colors, { ink: sk.ink, famDim: sk.dim, wash: sk.wash });
      else return { ink: sk.ink, dim: sk.dim, wash: sk.wash, fg: '#d8d8e6', line: '#2a2a3a', bg: '#15151e', on: '#75f97f', dashed: dashed };
    }
    if (colors && colors.ink) {            // Widgets.curve passes resolved colours as the fourth draw argument
      return { ink: colors.ink, dim: colors.famDim || f.dim, wash: colors.wash || f.wash, fg: colors.fg || '#d8d8e6', line: colors.line || '#2a2a3a',
               bg: colors.panel || '#15151e', on: colors.on || '#75f97f', dashed: dashed };
    }
    var cs = null, el = R.root;
    if (el && root.getComputedStyle) cs = safe(function () { return root.getComputedStyle(el); }, null);
    function v(name, fb) { var x = cs && cs.getPropertyValue ? String(cs.getPropertyValue(name) || '').trim() : ''; return x || fb; }
    return { ink: v('--fam-ink', f.ink), dim: v('--fam-dim', f.dim), wash: v('--fam-wash', f.wash), fg: v('--fg', '#d8d8e6'), line: v('--line', '#2a2a3a'),
             bg: v('--panel', '#15151e'), on: v('--on', '#75f97f'), dashed: dashed };
  }

  function paramOf(device, host, name) {
    var v;
    if (host && host.getParam) v = safe(function () { return host.getParam(device.pathPrefix + '.' + name); }, undefined);
    if (v === undefined || v === null) { var e = device.spec && device.spec[name]; v = e ? e.value : undefined; }
    return v;
  }

  // ------------------------------------------------------------------ section state markers (shape only: set / ramp / held)
  // host.sections() clones the section list on every call, so it is cached for a short time per host and shared by all faces.
  var secCache = { host: null, t: 0, secs: null };
  function sectionsOf(host) {
    var t = Date.now();
    if (secCache.host === host && secCache.secs && t - secCache.t < 250) return secCache.secs;
    var secs = safe(function () { return host.sections(); }, null);
    secCache = { host: host, t: t, secs: secs };
    return secs;
  }
  function currentSection(host) {
    var secs = sectionsOf(host);
    if (!secs || !secs.length) return null;
    var pos = safe(function () { return host.transport.pos(); }, null), sec = null, i;
    if (pos && typeof pos.section === 'number' && secs[pos.section]) sec = secs[pos.section];
    else if (pos && pos.sectionName) for (i = 0; i < secs.length; i++) if (secs[i].name === pos.sectionName) { sec = secs[i]; break; }
    sec = sec || secs[0];
    var p = pos ? (pos.barInSection || 0) + (pos.step || 0) / 16 : 0;
    return { sec: sec, pos: p };
  }
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  // -> {state: 'held'|'ramp'|'set'|null, ramp: the ramp entry or null}
  function markerFor(R, cs, path) {
    var held = (typeof R.host.isHeld === 'function') ? safe(function () { return R.host.isHeld(path); }, false) : !!R.held[path];
    if (held) return { state: 'held', ramp: null };
    if (!cs || !cs.sec) return { state: null, ramp: null };
    var ramps = cs.sec.ramp || [], i;
    for (i = 0; i < ramps.length; i++) {
      var r = ramps[i];
      if ((r.param || r.path) !== path) continue;
      var a = r.bars ? r.bars[0] : 0, b = r.bars ? r.bars[1] : (cs.sec.bars || 0);
      if (cs.pos >= a && cs.pos <= b) return { state: 'ramp', ramp: r };
    }
    if (has(cs.sec.set, path)) return { state: 'set', ramp: null };
    return { state: null, ramp: null };
  }

  // ------------------------------------------------------------------ controls
  // What the song document holds for a parameter (track params, channel gain/pan, insert unit, sidechain, send return, master unit).
  function docValue(host, d, p) {
    var doc = safe(function () { return (typeof host.defaultDocument === 'function' && host.defaultDocument()) || host.document(); }, null), i, e, v;
    if (!doc) return undefined;
    function track() { var t = doc.tracks || []; for (i = 0; i < t.length; i++) if (t[i].name === d.track) return t[i]; return null; }
    function num(x) { return typeof x === 'number' ? x : undefined; }
    var tr;
    switch (d.kind) {
      case 'instrument': tr = track(); return tr && tr.params ? num(tr.params[p]) : undefined;
      case 'channel':
        tr = track(); if (!tr) return undefined;
        if (p.indexOf('send.') === 0) return tr.sends ? num(tr.sends[p.slice(5)]) : undefined;
        return num(tr[p]);
      case 'sidechain': tr = track(); return tr && tr.sidechain ? num(tr.sidechain[p]) : undefined;
      case 'insert':
        tr = track(); if (!tr || !tr.chain) return undefined;
        for (i = 0; i < tr.chain.length; i++) {
          e = tr.chain[i];
          if (Object.prototype.toString.call(e) === '[object Array]') { if (((e[1] && e[1].name) || e[0]) === d.name) return e[1] ? num(e[1][p]) : undefined; }
          else if (e && typeof e === 'object') { if ((e.name || e.type) === d.name) return num(e[p]); }
        }
        return undefined;
      case 'send': e = doc.sends && doc.sends[d.name]; return e && typeof e === 'object' ? num(e[p]) : undefined;
      case 'master': e = doc.master && doc.master[d.name]; return e ? num(e[p]) : undefined;
    }
    return undefined;
  }
  function labelFor(R, p, item) {
    if (item.label) return item.label;
    if (R.layout.labels && R.layout.labels[p]) return R.layout.labels[p];
    if (p === 'level' && R.device.kind === 'instrument') return 'trim';
    return p.indexOf('.') >= 0 ? p.slice(p.lastIndexOf('.') + 1) : p;
  }
  function optionsFor(R, p, item) {
    var o = item.options || (R.layout.options && R.layout.options[p]) || OPTIONS[p] || null;
    if (typeof o === 'function') o = safe(function () { return o(R.device, R.host); }, null);
    return o;
  }
  function isFlag(entry) { return kindOf(entry) === 'num' && entry.min === 0 && entry.max === 1; }
  function widgetFor(kind, item, section, dflt) {
    if (kind === 'bool') return 'toggle';
    if (kind === 'str') return 'select';
    var w = item.widget || (section && section.widget) || dflt || 'knob';
    if (w === 'toggle' && item.flag) return 'flag';
    return (w === 'knob' || w === 'slider') ? w : 'knob';
  }

  function makeControl(R, p, item, section, dflt) {
    var entry = R.device.spec && R.device.spec[p], kind = kindOf(entry);
    if (!kind) return null;
    var host = R.host, path = R.device.pathPrefix + '.' + p;
    if (kind === 'num' && (item.widget || (section && section.widget)) === 'toggle' && isFlag(entry)) item = { p: item.p, widget: 'toggle', flag: true, label: item.label };
    var wname = widgetFor(kind, item, section, dflt);
    var cur = safe(function () { return host.getParam(path); }, undefined);
    if (cur === undefined || cur === null) cur = entry.value;
    var c = { p: p, path: path, kind: kind, widget: wname, last: cur, state: null, rampKey: '', w: null, optsSig: null, optsFn: null };
    var noHold = (p === 'mute' || p === 'solo' || typeof item.write === 'function');      // session state, not arrangement parameters: never held
    function hold() { if (noHold) return; R.held[path] = true; if (typeof host.hold === 'function') safe(function () { host.hold(path); }); }
    function write(v) {
      c.last = v;
      if (typeof item.write === 'function') { safe(function () { item.write(v, R.device, R.host); }); return; }
      if (typeof host.setParam === 'function') safe(function () { host.setParam(path, v); });
    }
    var label = labelFor(R, p, item), size = R.density;
    var song = (kind === 'num') ? docValue(host, R.device, p) : undefined;     // the value the song was opened with (Host.defaultDocument)
    if (wname === 'toggle') {
      c.w = widget('toggle')({ label: label, value: !!cur, size: size, onInput: function (v) { hold(); write(!!v); } });
    } else if (wname === 'flag') {
      c.w = widget('toggle')({ label: label, value: cur >= 0.5, size: size, onInput: function (v) { hold(); write(v ? 1 : 0); } });
    } else if (wname === 'select') {
      var opts = optionsFor(R, p, item) || [String(cur)];
      var dyn = item.options || (R.layout.options && R.layout.options[p]);
      if (typeof dyn === 'function') { c.optsFn = function () { return optionsFor(R, p, item); }; c.optsSig = JSON.stringify(opts); }
      c.w = widget('select')({ label: label, options: opts.slice(), value: cur, size: size, onInput: function (v) { hold(); write(v); } });
    } else {
      var o = { label: label, min: entry.min, max: entry.max, value: cur, unit: entry.unit || '', log: isLog(entry), size: size, factory: entry.value,
                home: function () { var cs = R.cs; return (cs && cs.sec && has(cs.sec.set, path)) ? cs.sec.set[path] : (typeof song === 'number' ? song : entry.value); },
                onInput: function (v) { write(v); }, onHold: hold };
      if (wname === 'slider') o.orientation = item.orientation || 'h';
      c.w = widget(wname)(o);
      if (c.w && c.w.setStock) safe(function () { c.w.setStock(entry.value); });
    }
    c.el = c.w && c.w.el;
    if (c.el && entry.basis === 'prior') {                // a guessed value, not fitted: a small dotted ring, no words
      var ring = h('span', 'hv-prior');
      ring.style.cssText = 'position:absolute;top:1px;right:1px;width:7px;height:7px;box-sizing:border-box;border:1.5px dotted var(--fam-ink, currentColor);border-radius:50%;pointer-events:none';
      setAttr(ring, 'aria-hidden', 'true'); setAttr(ring, 'data-basis', 'prior');
      if (entry.label) setAttr(ring, 'title', entry.label);
      if (c.el.style && !c.el.style.position) c.el.style.position = 'relative';
      add(c.el, ring);
    }
    R.controls.push(c);
    return c;
  }

  // ------------------------------------------------------------------ glyph
  function glyphMarkup(type) {
    var d = defs[type];
    return '<svg viewBox="0 0 16 16" aria-hidden="true">' + ((d && d.glyph) || '<circle cx="8" cy="8" r="5"/>') + '</svg>';
  }
  function glyph(typeOrDevice, px, cls) {
    var type = typeof typeOrDevice === 'string' ? typeOrDevice : typeOrDevice.type;
    var el = h('span', (cls || 'face-glyph') + ' hv-glyph');
    if (px) { el.style.width = px + 'px'; el.style.height = px + 'px'; }
    el.innerHTML = glyphMarkup(type);
    setAttr(el, 'data-fam', typeof typeOrDevice === 'string' ? (FAMILY[type] || 'utility') : familyOf(typeOrDevice));
    return el;
  }

  // ------------------------------------------------------------------ hero
  function heroSize(R) {
    var L = R.layout, d = R.density;
    var w = (L.width && L.width[d]) || DEFAULT_W[d] || 380, hh = (L.heroH && L.heroH[d]) || HERO_H[d] || 76;
    var pad = d === 'strip' ? 18 : (d === 'window' ? 34 : 26);          // body padding (theme.css) plus border
    return { w: Math.max(60, w - pad), h: hh };
  }
  function buildHero(R, w, hh) {
    var curve = widget('curve')({ width: w, height: hh, draw: function (c, cw, ch, colors) { drawHero(R, c, cw, ch, colors); } });
    R.hero = curve; R.heroW = w; R.heroH = hh;
    return curve;
  }
  function drawHero(R, c, w, hh, colors) {
    var pal = readPalette(R, colors);
    try { c.fillStyle = pal.wash; c.fillRect(0, 0, w, hh); } catch (e) {}
    Faces.palette = pal;
    try { R.layout.hero(c, w, hh, R.device, R.host); }
    catch (e) { R.heroError = e; if (Faces.strict) throw e; }
  }
  function heroSig(R) {
    var spec = R.device.spec || {}, s = '', k;
    for (k in spec) if (has(spec, k)) s += paramOf(R.device, R.host, k) + '|';
    if (R.layout.sigExtra) s += safe(function () { return R.layout.sigExtra(R.device, R.host); }, '') + '|';
    return s + (R.device.ref && R.device.ref._bypassed ? 'b' : '');
  }

  // ------------------------------------------------------------------ render
  function stateOf(device, host, layout, density) {
    return { device: device, host: host, layout: layout, density: density, controls: [], held: {}, root: null, hero: null, heroWrap: null,
             cs: null, sig: null, heroError: null, disposed: false };
  }
  function tag(R, el, cls) {
    el.className = cls;
    setAttr(el, 'data-fam', familyOf(R.device)); setAttr(el, 'data-type', R.device.type); setAttr(el, 'data-device', R.device.id || '');
    var sk = R.layout.skin;
    if (sk && el.style && el.style.setProperty) { el.style.setProperty('--fam-ink', sk.ink); el.style.setProperty('--fam-dim', sk.dim); el.style.setProperty('--fam-wash', sk.wash); }
  }

  function renderChip(R) {
    var el = h('span'), nm = R.device.name || R.device.type;
    tag(R, el, 'face-chip hv-chip');
    el.style.display = 'inline-flex'; el.style.alignItems = 'center'; el.style.gap = '6px';
    add(el, glyph(R.device, 0, 'chip-glyph')); add(el, h('span', 'chip-name', nm));
    R.root = el;
    setAttr(el, 'title', nm + (R.device.name !== R.device.type ? ' (' + R.device.type + ')' : ''));
    return el;
  }

  // names a section takes: its explicit params, or every spec param matching its `match` regexp source
  function paramsOf(sec, spec) {
    if (sec.params) return sec.params;
    var out = [], re = null, k;
    try { re = new RegExp(sec.match || '$^'); } catch (e) { return out; }
    for (k in (spec || {})) if (has(spec, k) && re.test(k)) out.push(k);
    return out;
  }
  function sectionNode(R, sec) {
    var node = h('section', 'face-section'), ctls = h('div', 'face-controls'), list = paramsOf(sec, R.device.spec), i, any = false;
    if (sec.title) add(node, h('h4', 'face-section-title', sec.title));
    for (i = 0; i < list.length; i++) {
      var it = itemOf(list[i]), c = makeControl(R, it.p, it, sec);
      if (c) { add(ctls, c.el); any = true; }
    }
    add(node, ctls);
    return any ? node : null;
  }

  function placedSet(layout, spec) {
    var placed = {}, i, j, list;
    for (i = 0; i < (layout.sections || []).length; i++) {
      list = paramsOf(layout.sections[i], spec);
      for (j = 0; j < list.length; j++) placed[itemOf(list[j]).p] = true;
    }
    return placed;
  }
  function unplaced(device, layout) {
    var placed = placedSet(layout, device.spec), out = [], k, spec = device.spec || {};
    for (k in spec) if (has(spec, k) && !placed[k] && kindOf(spec[k])) out.push(k);
    return out;
  }
  function firstParams(L, spec, n) {
    var out = [], i, j, list;
    for (i = 0; i < (L.sections || []).length && out.length < n; i++) {
      list = paramsOf(L.sections[i], spec);
      for (j = 0; j < list.length && out.length < n; j++) out.push(itemOf(list[j]).p);
    }
    return out;
  }

  // drag handles on the hero (layout.heroPointer): one gesture = down, moves, up; the path is held once, writes go to the host
  function bindPointer(R, wrap) {
    var state = null, held = false;
    function api() {
      return { redraw: function () { if (R.hero && R.hero.redraw) R.hero.redraw(); }, write: function (param, v) {
        var path = R.device.pathPrefix + '.' + param;
        if (!held) { held = true; R.held[path] = true; if (typeof R.host.hold === 'function') safe(function () { R.host.hold(path); }); }
        else R.held[path] = true;
        if (typeof R.host.setParam === 'function') safe(function () { R.host.setParam(path, v); });
        if (R.hero && R.hero.redraw) R.hero.redraw();
      } };
    }
    function where(ev) {
      var el = R.hero && R.hero.el, r = (el && el.getBoundingClientRect) ? el.getBoundingClientRect() : { left: 0, top: 0 };
      return { x: (ev.clientX || 0) - r.left, y: (ev.clientY || 0) - r.top, w: R.heroW, h: R.heroH };
    }
    function call(phase, ev, st) { return safe(function () { return R.layout.heroPointer(phase, where(ev), R.device, R.host, api(), st); }, null); }
    wrap.style.cursor = 'ew-resize'; wrap.style.touchAction = 'none';
    wrap.addEventListener('pointerdown', function (ev) {
      if (ev.button) return;
      state = call('down', ev); held = false;
      if (state) { if (ev.preventDefault) ev.preventDefault(); if (wrap.setPointerCapture && ev.pointerId != null) safe(function () { wrap.setPointerCapture(ev.pointerId); }); }
    });
    wrap.addEventListener('pointermove', function (ev) { if (state) call('move', ev, state); });
    function end(ev) { if (state) { call('up', ev, state); state = null; } }
    wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);
  }

  function renderBody(R, generic) {
    var L = R.layout, d = R.density, el = h('div');
    tag(R, el, 'face hv-face hv-' + d + (generic ? ' hv-generic' : ''));
    setAttr(el, 'data-density', d);
    R.root = el;
    if (d !== 'window' && L.width && L.width[d]) el.style.width = L.width[d] + 'px';
    if (d === 'window') { el.style.border = '0'; el.style.borderRadius = '0'; el.style.minHeight = '100%'; }   // the window owns the frame and the title bar
    else {
      var head = h('div', 'face-head hv-head');
      add(head, glyph(R.device)); add(head, h('span', 'face-title hv-title', R.device.name || R.device.type));
      if (R.device.name && R.device.name !== R.device.type) add(head, h('span', 'face-sub hv-type', R.device.type));
      if (root.Info && root.Info.has(R.device.type)) {      // ui/info.js (Studio Crew I1): the manual of this machine or processor
        var acts = h('span', 'face-actions'), ib = h('button', 'btn face-info', 'Info'), inm = R.device.name || R.device.type;
        ib.type = 'button'; setAttr(ib, 'aria-label', 'Info: ' + inm); ib.title = 'Info: ' + inm;
        ['click', 'pointerdown', 'dblclick'].forEach(function (t) { ib.addEventListener(t, function (ev) { if (ev.stopPropagation) ev.stopPropagation(); }); });
        ib.addEventListener('click', function () { root.Info.open(R.device.type); });
        add(acts, ib); add(head, acts);
      }
      add(el, head);
    }
    var body = h('div', 'face-body');
    add(el, body);

    if (L.hero && !generic) {
      var hs = heroSize(R), wrap = h('div', 'face-hero hv-hero');
      R.heroWrap = wrap;
      add(wrap, buildHero(R, hs.w, hs.h).el);
      add(body, wrap);
      if (L.heroPointer) bindPointer(R, wrap);
    }
    var i, ctls;
    R.panels = [];
    if (!generic && L.panels) for (i = 0; i < L.panels.length; i++) {
      var pn = L.panels[i];
      if (pn.density && pn.density.indexOf(d) < 0) continue;
      var made = safe(function () { return pn.build({ device: R.device, host: R.host, density: d, width: heroSize(R).w }); }, null);
      if (made && made.el) { R.panels.push(made); add(body, made.el); }
    }
    if (generic) {
      var all = unplaced(R.device, L);
      ctls = h('div', 'face-controls');
      ctls.style.flexDirection = 'column'; ctls.style.alignItems = 'stretch'; ctls.style.flex = '1 1 100%';
      for (i = 0; i < all.length; i++) add(ctls, makeControl(R, all[i], { p: all[i] }, null, 'slider').el);
      add(body, ctls);
    } else if (d === 'strip' || (d === 'face' && L.quick)) {
      ctls = h('div', 'face-controls');
      var names = (d === 'face' && L.quick) ? L.quick : (L.strip || firstParams(L, R.device.spec, 4));
      for (i = 0; i < names.length; i++) { var itm = itemOf(names[i]), cc = makeControl(R, itm.p, itm, null); if (cc) add(ctls, cc.el); }
      add(body, ctls);
    } else {
      for (i = 0; i < (L.sections || []).length; i++) add(body, sectionNode(R, L.sections[i]));
      var rest = unplaced(R.device, L);
      if (rest.length) {
        var more = h('details', 'face-more hv-more');
        if (d === 'window') setAttr(more, 'open', 'open');
        add(more, h('summary', null, 'more (' + rest.length + ')'));
        var mc = h('div', 'face-controls');
        mc.style.flexDirection = 'column'; mc.style.alignItems = 'stretch';
        for (i = 0; i < rest.length; i++) add(mc, makeControl(R, rest[i], { p: rest[i] }, null, 'slider').el);
        add(more, mc); add(body, more);
      }
    }
    return el;
  }

  function make(device, density, host, layout, generic) {
    if (DENSITIES.indexOf(density) < 0) density = 'face';
    var R = stateOf(device, host || {}, layout, density);
    var el = density === 'chip' ? renderChip(R) : renderBody(R, generic);
    var bypassAttr = density === 'chip' ? 'data-bypass' : 'data-bypass';

    function update() {
      if (R.disposed) return;
      var h0 = R.host, i, cs = null;
      if (density !== 'chip') { cs = currentSection(h0); R.cs = cs; }
      if (typeof h0.isHeld !== 'function' && typeof h0.heldCount === 'function' && safe(function () { return h0.heldCount(); }, 0) === 0) R.held = {};
      var bypassed = !!(R.device.ref && R.device.ref._bypassed), muted = false;
      if (R.device.kind === 'instrument' || R.device.kind === 'channel') muted = !!safe(function () { return h0.getParam(R.device.track + '.mute'); }, false);
      setAttr(el, bypassAttr, bypassed ? 'true' : 'false'); setAttr(el, 'data-mute', muted ? 'true' : 'false');
      for (i = 0; i < R.controls.length; i++) {
        var c = R.controls[i], v = safe(function () { return h0.getParam(c.path); }, undefined);
        if (c.optsFn) {
          var ol = c.optsFn(), sg = JSON.stringify(ol);
          if (ol && sg !== c.optsSig) { c.optsSig = sg; if (c.w && c.w.setOptions) safe(function () { c.w.setOptions(ol); if (c.w.set) c.w.set(c.last); }); }
        }
        if (v !== undefined && v !== null && v !== c.last) { c.last = v; if (c.w && c.w.set) c.w.set(c.widget === 'flag' ? v >= 0.5 : v); }
        var m = markerFor(R, cs, c.path);
        if (m.state !== c.state) { c.state = m.state; if (c.w && c.w.setState) c.w.setState(m.state); }
        var rk = m.ramp ? m.ramp.from + '>' + m.ramp.to : '';
        if (rk !== c.rampKey) { c.rampKey = rk; if (m.ramp && c.w && c.w.setRamp) safe(function () { c.w.setRamp(m.ramp.from, m.ramp.to); }); }
      }
      for (i = 0; i < (R.panels || []).length; i++) { var pa = R.panels[i]; if (pa.update) safe(function () { pa.update(); }); }
      if (R.hero && R.hero.redraw) {
        var live = typeof R.layout.live === 'function' ? !!safe(function () { return R.layout.live(R.device, R.host); }, false) : !!R.layout.live;
        var sig = live ? null : heroSig(R);
        if (live || sig !== R.sig) { R.sig = sig; R.hero.redraw(); }
      }
    }
    function resize(w, hh) {
      if (R.disposed || !R.heroWrap || !R.layout.hero) return;
      w = Math.max(60, w | 0); hh = Math.max(24, hh | 0);
      // (w, hh) is the whole face area (the window body below the title bar), not the hero: the hero takes the width and at most
      // ~45% of the height (42% here, 60..340 px), the sections and the "more" drawer lay out below it and the body scrolls
      var wAll = Math.max(60, w - (R.density === 'window' ? 32 : R.density === 'strip' ? 18 : 26)), hAll = hh;
      w = wAll;
      hh = Math.round(Math.min(Math.max(hh * 0.42, 60), 340));
      R.heroW = w; R.heroH = hh;
      for (var pi = 0; pi < (R.panels || []).length; pi++) { var pr = R.panels[pi]; if (pr.resize) safe(function () { pr.resize(wAll, hAll); }); }
      if (R.hero && typeof R.hero.resize === 'function') { R.hero.resize(w, hh); R.sig = null; return; }
      var old = R.hero && R.hero.el, nh = buildHero(R, w, hh);
      if (old && R.heroWrap.replaceChild) R.heroWrap.replaceChild(nh.el, old); else add(R.heroWrap, nh.el);
      R.sig = null;
    }
    function dispose() {
      if (R.disposed) return;
      R.disposed = true;
      for (var pj = 0; pj < (R.panels || []).length; pj++) { var pd = R.panels[pj]; if (pd.dispose) safe(function () { pd.dispose(); }); }
      for (var i = 0; i < R.controls.length; i++) { var w = R.controls[i].w; if (w && typeof w.dispose === 'function') safe(function () { w.dispose(); }); }
      if (el.parentNode && el.parentNode.removeChild) el.parentNode.removeChild(el);
      R.controls.length = 0; R.hero = null;
    }
    var api = { el: el, update: update, dispose: dispose, resize: resize, device: device, density: density };
    api.error = function () { return R.heroError; };
    update();
    return api;
  }

  // ------------------------------------------------------------------ lint
  function checkLayout(type, L, spec, out, notes) {
    var placed = {}, i, j, name;
    function bad(msg) { out.push(type + ': ' + msg); }
    if (!L.glyph) bad('no glyph');
    if (typeof L.hero !== 'function') bad('no hero graph');
    if (!L.sections || !L.sections.length) bad('no sections');
    if (!L.width || !L.width.strip || !L.width.face || !L.width.window) bad('width needs strip, face and window');
    for (i = 0; i < (L.sections || []).length; i++) {
      var s = L.sections[i];
      if (!s.title) bad('section ' + i + ' has no title');
      var plist = paramsOf(s, spec);
      for (j = 0; j < plist.length; j++) {
        var it = itemOf(plist[j]), e = spec && spec[it.p];
        name = type + '.' + it.p;
        if (!e) { out.push(name + ': named in the layout but not in the spec'); continue; }
        if (placed[it.p]) out.push(name + ': placed twice');
        placed[it.p] = true;
        var kind = kindOf(e), w = it.widget || s.widget;
        if (!kind) out.push(name + ': spec entry has no min/max and is neither a string nor a boolean');
        if (kind === 'num' && (w === 'toggle' ? !(e.min === 0 && e.max === 1) : w === 'select')) out.push(name + ': ' + w + ' used for a numeric param' + (w === 'toggle' ? ' (a toggle needs a 0..1 flag)' : ''));
        if (kind === 'bool' && (w === 'knob' || w === 'slider' || w === 'select')) out.push(name + ': ' + w + ' used for a boolean (auto-mapped to a toggle)');
        if (kind === 'str' && (w === 'knob' || w === 'slider' || w === 'toggle')) out.push(name + ': ' + w + ' used for a string (auto-mapped to a select)');
        if (kind === 'str' && !(it.options || (L.options && L.options[it.p]) || OPTIONS[it.p])) out.push(name + ': string param has no option list (add layout.options.' + it.p + ')');
        if (kind === 'str') {
          var opts = it.options || (L.options && L.options[it.p]) || OPTIONS[it.p] || [];
          if (typeof opts === 'function') opts = [e.value];        // a dynamic list is built at render time; nothing to compare
          var vals = opts.map(function (o) { return (o && typeof o === 'object') ? o.value : o; });
          if (vals.length && vals.indexOf(e.value) < 0) out.push(name + ': default "' + e.value + '" is not in the option list');
        }
      }
    }
    for (i = 0; i < (L.strip || []).length; i++) { name = itemOf(L.strip[i]).p; if (!spec || !spec[name]) out.push(type + '.' + name + ': named in strip but not in the spec'); }
    for (i = 0; i < (L.quick || []).length; i++) { name = itemOf(L.quick[i]).p; if (!spec || !spec[name]) out.push(type + '.' + name + ': named in quick but not in the spec'); }
    for (name in (L.labels || {})) if (spec && !spec[name]) out.push(type + '.' + name + ': label for a param not in the spec');
    if (spec) for (name in spec) if (Object.prototype.hasOwnProperty.call(spec, name)) {
      if (!kindOf(spec[name])) out.push(type + '.' + name + ': spec param cannot be shown (no min/max, not a string or boolean): unreachable');
      else if (!placed[name]) notes.push(type + '.' + name + ': not placed in a section, shown in the "more" drawer');
    }
  }

  function lint(host) {
    var out = [], notes = [], specs = {}, devs = safe(function () { return host.devices(); }, []) || [], i, t;
    for (i = 0; i < devs.length; i++) if (devs[i].spec && !specs[devs[i].type]) specs[devs[i].type] = devs[i].spec;
    var S = root.Synths, P = root.Processors;
    if (S && S.types) { var ts = S.types(); for (i = 0; i < ts.length; i++) if (!specs[ts[i]]) specs[ts[i]] = S.spec(ts[i]); }
    if (P && P.types) { var tp = P.types(); for (i = 0; i < tp.length; i++) if (!specs[tp[i]]) specs[tp[i]] = P.spec(tp[i]); }
    var Dr = root.Drums;
    if (Dr && Dr.types) { var td = Dr.types(); for (i = 0; i < td.length; i++) if (!specs[td[i]]) specs[td[i]] = Dr.spec(td[i]); }
    for (t in defs) {
      if (!Object.prototype.hasOwnProperty.call(defs, t)) continue;
      if (!specs[t] && S && S.spec) specs[t] = S.spec(t);
      if (!specs[t] && P && P.spec) specs[t] = P.spec(t);
      if (!specs[t]) { notes.push(t + ': layout defined but no device of this type to check against'); continue; }
      checkLayout(t, defs[t], specs[t], out, notes);
    }
    for (i = 0; i < devs.length; i++) if (!defs[devs[i].type]) out.push((devs[i].id || devs[i].type) + ': no face definition for type "' + devs[i].type + '" (generic fallback used)');
    for (t in specs) if (Object.prototype.hasOwnProperty.call(specs, t) && !defs[t]) {
      var m = t + ': no face definition (generic fallback used)';
      if (out.indexOf(m) < 0 && !devs.some(function (d) { return d.type === t; })) out.push(m);
    }
    out.notes = notes;
    return out;
  }

  // ------------------------------------------------------------------ public API
  var Faces = {
    strict: false, palette: null, densities: DENSITIES.slice(), families: FAM, familyOf: FAMILY, options: OPTIONS,
    define: function (type, layout) { defs[type] = layout; return Faces; },
    has: function (type) { return Object.prototype.hasOwnProperty.call(defs, type); },
    layout: function (type) { return defs[type] || null; },
    types: function () { return keys(defs); },
    render: function (device, density, host) {
      if (!device) throw new Error('Faces.render: no device');
      var L = defs[device.type];
      return L ? make(device, density, host, L, false) : Faces.fallback(device, density, host);
    },
    fallback: function (device, density, host) {
      var L = { glyph: (defs[device.type] && defs[device.type].glyph) || null, sections: [], width: { strip: 200, face: 260, window: 320 } };
      return make(device, density, host, L, true);
    },
    glyph: glyph,
    param: paramOf,
    lint: lint
  };
  root.Faces = Faces;
})();
