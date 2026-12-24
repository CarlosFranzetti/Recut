/* ReCut app - ui/panels.js
 * Global `Panels`: hardware-style instrument panels for the floating device windows (Patch Crew, P4).
 * A panel is one SVG drawn after the original machine (looks, not marks: no maker's logo or model badge; the ReCut
 * logo and a plain RC model name), whose controls are live: they write the same parameters as the faces.
 *
 *   Panels.define(key, def)                 def: {label, size: {w, h} (viewBox units), win: {w} (default window width, px),
 *                                                 match(device, host) -> bool, build(P) -> {update?(), dispose?()}?}
 *   Panels.for(device, host) -> key|null    which panel, if any, a device belongs to (instrument devices only)
 *   Panels.render(device, host, opts) -> {el, update(), resize(w, h), dispose(), key}
 *   Panels.keys()  Panels.get(key)
 *
 * build(P) receives the panel kit: P.host, P.device, P.svg, P.g(parent, attrs), P.el(tag, attrs, parent), P.text(parent,
 * x, y, str, attrs), P.voice(type) -> {type, dev, path(param), entry(param)} (dev null when no track uses that voice; a
 * single-device panel uses P.voice(null) = the window's own device), P.knob(parent, o), P.button(parent, o), P.slide(parent, o),
 * P.onUpdate(fn), P.onDispose(fn), P.listen(node, type, fn), P.addVoice(type), P.steps (see machine panels), P.frame.
 * P.place(g, dx, dy, s) moves a group of controls drawn in another arrangement's coordinates (readouts follow it).
 * Layouts: rc303, rcd and rc106 have opts.layout 'landscape' (the default size) and 'portrait'; the RC-D and RC-106 carry a
 * step sequencer (synthSeq below); opts.rec starts its REC on (the solo pages), so the keyboard writes the selected step.
 * So a single-device panel (303, Model D, Juno) is a define() whose build draws its face and calls P.knob(g, {param: 'cutoff', ...}).
 *
 * Controls behave like Widgets (ui/widgets.js): role="slider", aria-valuenow/min/max/valuetext, vertical drag (200 px for the
 * whole range, Shift x0.1), wheel on the focused control, arrows 1 % (Shift 0.1 %), PageUp/Down 10 %, Home/End, double-click
 * returns to the song's value (the current section's `set`, else the document's value when the panel was built, else spec.value),
 * Delete too. One host.hold(path) per gesture (at its first change), then host.setParam(path, v). A spec entry with basis
 * 'prior' carries a dotted ring. A value readout shows while adjusting or focused. Everything goes through the host the window
 * was given (the Electron bridge host has no document/editor/commit/transport.play: step keys, add and start/stop are drawn
 * disabled there). update() runs every frame and only touches the DOM when something changed.
 */
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  var NS = 'http://www.w3.org/2000/svg';
  var DRAG_PX = 200, FINE = 0.1, KEY = 0.01, TIP_MS = 900;
  var A0 = 135, SWEEP = 270;              // knob travel: degrees clockwise from +x (y down), as Widgets
  var STEPS = 16, DEFAULT_VEL = 0.85, EMPTY = '................';

  var defs = {}, order = [];

  // ------------------------------------------------------------------ helpers
  function safe(fn, dflt) { try { var v = fn(); return v === undefined ? dflt : v; } catch (e) { return dflt; } }
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function isFn(f) { return typeof f === 'function'; }
  function doc() { return root.document; }
  function attrs(e, a) { if (a) for (var k in a) if (has(a, k) && a[k] != null) e.setAttribute(k, String(a[k])); return e; }
  // The ReCut logo's path data, the same as app/assets/brand/recut-logo.svg (viewBox 402 x 100): the mark, then the five
  // letters of the wordmark (capital R, e, capital C, u, t) as monoline paths, each [x offset, d] inside translate(118 25).
  var BRAND = {
    w: 402,
    mark: 'M2 16.8 20 16.8 20 53.8 2 59.2ZM2 69.6 20 64.2 20 83.2 2 83.2ZM28 0.8 46 0.8 46 46 28 51.4ZM28 61.8 46 56.4 46 99.2 28 99.2ZM54 6.8 72 6.8 72 38.2 54 43.6ZM54 54 72 48.6 72 93.2 54 93.2ZM80 20.8 98 20.8 98 30.4 80 35.8ZM80 46.2 98 40.8 98 79.2 80 79.2Z',
    word: [[0, 'M5 -14V50M5 -9.5H26C37 -9.5 44 -3 44 6.5C44 16 37 22.5 26 22.5H5M26 22.5L42.4 47.5'],
           [60, 'M5 27H45C45 12 36 4.5 25 4.5C13 4.5 5 13 5 25C5 38 13 45.5 25 45.5C33 45.5 39 42 42 37'],
           [121, 'M51 3C46 -5 38 -9.5 29 -9.5C15 -9.5 5 2 5 18C5 34 15 45.5 29 45.5C38 45.5 46 41 51 33'],
           [188, 'M5 0V30C5 40 13 45.5 25 45.5C37 45.5 45 40 45 30M45 0V50'],
           [249, 'M17 -14V37C17 45 22 45.5 31 45.5M3 4.5H31']]
  };
  function sv(tag, a, parent) { var e = attrs(doc().createElementNS(NS, tag), a); if (parent) parent.appendChild(e); return e; }
  function pt(cx, cy, r, deg) { var a = deg * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
  function f2(x) { return Math.round(x * 100) / 100; }
  function scaleOf(e) {
    var min = e && isNum(e.min) ? e.min : 0, max = e && isNum(e.max) ? e.max : 1;
    var lg = min > 0 && max / min > 50, lmin = lg ? Math.log(min) : 0, ls = lg ? Math.log(max) - lmin : 0, span = max - min;
    return {
      min: min, max: max,
      toPos: function (v) { if (!(span > 0)) return 0; return clamp(lg ? (Math.log(Math.max(v, min)) - lmin) / ls : (v - min) / span, 0, 1); },
      fromPos: function (p) { p = clamp(p, 0, 1); return lg ? Math.exp(lmin + p * ls) : min + p * span; }
    };
  }
  function fmt(v, unit) {
    var a = Math.abs(v), t = a >= 100 ? String(Math.round(v)) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
    if (t.indexOf('.') >= 0) t = t.replace(/0+$/, '').replace(/\.$/, '');
    if (t === '-0') t = '0';
    return unit ? t + (unit === '%' ? '' : ' ') + unit : t;
  }

  // ------------------------------------------------------------------ document helpers (as the System Editor reads them)
  function findTrack(d, name) { var t = (d && d.tracks) || []; for (var i = 0; i < t.length; i++) if (t[i].name === name) return t[i]; return null; }
  function variantName(sec, name) { var p = sec && sec.play && sec.play[name]; return p === true ? 'A' : (p || null); }
  function curIndex(p, secs) {
    var i = p && p.section;
    if (typeof i === 'number' && i >= 0 && i < secs.length) return i;
    if (p && p.sectionName) for (var k = 0; k < secs.length; k++) if (secs[k].name === p.sectionName) return k;
    return 0;
  }
  function canEdit(h) { return !!h && isFn(h.document) && isFn(h.editor) && isFn(h.commit); }
  // the panel column a voice type belongs to: a sampled 909 voice (engine/sampled909.js, 'bd909s') is drawn and edited as
  // its synthesized twin ('bd909'); parameter names and ranges are the same. Every other type is its own column.
  function voiceType(t) {
    var S9 = root.Sampled909, s = (S9 && isFn(S9.synthOf) && typeof t === 'string') ? safe(function () { return S9.synthOf(t); }, null) : null;
    return s || t;
  }

  // ------------------------------------------------------------------ render
  function render(device, host, opts) {
    if (!device) throw new Error('Panels.render: no device');
    opts = opts || {};
    host = host || {};
    var key = Panels.for(device, host);
    if (!key) throw new Error('Panels.render: no panel for ' + device.type);
    var def = defs[key], layout = (opts.layout && def.layouts && def.layouts[opts.layout]) ? opts.layout : null;
    var sz = layout ? def.layouts[layout] : def.size, W = sz.w, H = sz.h;
    var D = doc();
    var el = D.createElement('div');
    el.className = 'pn-root';
    el.setAttribute('data-panel', key);
    var natW = (def.win && def.win.w) || 960;
    el.style.width = natW + 'px';
    el.style.height = Math.round(natW * H / W) + 'px';
    var svg = sv('svg', { 'class': 'pn-svg', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'xMidYMid meet', width: natW, height: Math.round(natW * H / W),
      role: 'group', 'aria-label': def.label || key });
    el.appendChild(svg);

    var listeners = [], updaters = [], disposers = [], controls = [];
    var state = { disposed: false, frame: 0, docRev: 0, devs: null, devRev: 0, focus: null };

    function listen(node, type, fn, o) { var rec = [node, type, fn, o]; node.addEventListener(type, fn, o); listeners.push(rec); return rec; }
    function unlisten(rec) { var i = listeners.indexOf(rec); if (i >= 0) listeners.splice(i, 1); safe(function () { rec[0].removeEventListener(rec[1], rec[2], rec[3]); }); }

    // ---- devices: refetched on the host's 'document' event (refs change on a rebuild) and every 90 frames
    var listenAll = listen;
    function refreshDevices() {
      var list = safe(function () { return host.devices(); }, []) || [];
      state.devs = list.filter(function (d) { return d && d.kind === 'instrument'; });
      state.devRev++;
    }
    function onDoc() { state.docRev++; refreshDevices(); }
    if (isFn(host.on)) { safe(function () { host.on('document', onDoc); }); disposers.push(function () { if (isFn(host.off)) safe(function () { host.off('document', onDoc); }); }); }
    refreshDevices();

    function voice(type) {
      var dev = null, i;
      if (!type || type === voiceType(device.type)) {
        for (i = 0; i < state.devs.length; i++) if (state.devs[i].id === device.id) { dev = state.devs[i]; break; }
        if (!dev && (!type || type === voiceType(device.type))) dev = type ? null : device;
        if (!dev && type) for (i = 0; i < state.devs.length; i++) if (voiceType(state.devs[i].type) === type) { dev = state.devs[i]; break; }
      } else {
        for (i = 0; i < state.devs.length; i++) if (voiceType(state.devs[i].type) === type) { dev = state.devs[i]; break; }
      }
      var spec = (dev && dev.spec) || safe(function () { return root.Drums && root.Drums.has && root.Drums.has(type) ? root.Drums.spec(type) : null; }, null) || {};
      return {
        type: type || device.type, dev: dev, spec: spec,
        path: function (p) { return dev ? dev.pathPrefix + '.' + p : null; },
        entry: function (p) { return spec[p] || null; }
      };
    }

    // the song as it was opened (Host.defaultDocument; a host without it: the song now), and its value of an instrument
    // param: what a double-click or double-tap goes back to, after the section's set
    function homeDoc() { return safe(function () { return (isFn(host.defaultDocument) && host.defaultDocument()) || host.document(); }, null); }
    function docValue(dev, p) {
      if (!dev || !isFn(host.document)) return undefined;
      var tr = findTrack(homeDoc(), dev.track);
      var v = tr && tr.params ? tr.params[p] : undefined;
      return isNum(v) ? v : undefined;
    }
    function sectionSet(path) {
      var secs = safe(function () { return host.sections(); }, null), pos = safe(function () { return host.transport.pos(); }, null);
      if (!secs || !secs.length) return undefined;
      var sec = secs[curIndex(pos, secs)];
      return sec && sec.set && has(sec.set, path) && isNum(sec.set[path]) ? sec.set[path] : undefined;
    }

    // ---- shared readout callout (drawn last, on top)
    var tipG = null, tipRect = null, tipText = null, tipTimer = null;
    function ensureTip() {
      if (tipG) return;
      tipG = sv('g', { 'class': 'pn-tip', 'aria-hidden': 'true', display: 'none', 'pointer-events': 'none' }, svg);
      tipRect = sv('rect', { rx: 4, ry: 4, height: 22 }, tipG);
      tipText = sv('text', { 'text-anchor': 'middle', y: 15 }, tipG);
    }
    function showTip(c, sticky) {
      ensureTip();
      if (tipG.parentNode === svg) svg.appendChild(tipG);       // keep on top
      var t = c.label + '  ' + c.text();
      tipText.textContent = t;
      var w = Math.max(60, t.length * 6.6 + 16);
      var a = anchor(c), x = clamp(a[0], w / 2 + 2, W - w / 2 - 2), y = a[1] - c.r * a[2] - 34;
      if (y < 2) y = a[1] + c.r * a[2] + 10;
      tipRect.setAttribute('width', f2(w)); tipRect.setAttribute('x', f2(-w / 2));
      tipG.setAttribute('transform', 'translate(' + f2(x) + ' ' + f2(y) + ')');
      tipG.setAttribute('display', 'inline');
      if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
      if (!sticky) tipTimer = setTimeout(function () { tipTimer = null; if (state.focus !== c && tipG) tipG.setAttribute('display', 'none'); }, TIP_MS);
    }
    function hideTip() { if (tipG) tipG.setAttribute('display', 'none'); }
    // a control inside groups placed with P.place: its position in the panel's viewBox and the scale it is drawn at
    function anchor(c) {
      var x = c.x, y = c.y, s = 1;
      for (var n = c.g && c.g.parentNode; n && n !== svg; n = n.parentNode) if (n._pl) { x = n._pl.dx + n._pl.s * x; y = n._pl.dy + n._pl.s * y; s *= n._pl.s; }
      return [x, y, s];
    }
    function place(g, dx, dy, s) {
      s = s == null ? 1 : s; g._pl = { dx: dx, dy: dy, s: s };
      if (dx || dy || s !== 1) g.setAttribute('transform', 'translate(' + f2(dx) + ' ' + f2(dy) + ')' + (s !== 1 ? ' scale(' + s + ')' : ''));
      return g;
    }
    disposers.push(function () { if (tipTimer) clearTimeout(tipTimer); });

    // ---- a slider-role control (knob, trimmer, rotary); o: {x, y, r, label, voice (type|null), param, draw(pos, c), kind,
    //      value: {get(), set(v), min, max, unit, label} for a non-device value (tempo)}
    function control(parent, o) {
      if (missing(o)) return null;
      var c = { x: o.x, y: o.y, r: o.r || 16, label: o.label || o.param || '', o: o, v: null, pos: 0, sc: null, entry: null, path: null, dev: null,
                held: false, dragging: false, raw: 0, lastY: 0, pid: null, wheelT: null, rev: -1, home: undefined, disabled: false };
      var g = sv('g', { 'class': 'pn-ctl pn-' + (o.kind || 'knob'), role: 'slider', tabindex: 0, 'aria-label': c.label, transform: 'translate(' + f2(o.x) + ' ' + f2(o.y) + ')' }, parent);
      c.g = g;
      if (o.param || o.dataParam) g.setAttribute('data-param', o.param || o.dataParam);
      var own = [];
      function listen(node, type, fn, opt) { own.push(listenAll(node, type, fn, opt)); }
      if (o.hit) {
        sv('rect', { 'class': 'pn-hit', x: -o.hit.w / 2, y: -o.hit.h / 2, width: o.hit.w, height: o.hit.h, fill: 'transparent' }, g);
        sv('rect', { 'class': 'pn-focus', x: -o.hit.w / 2 - 3, y: -o.hit.h / 2 - 3, width: o.hit.w + 6, height: o.hit.h + 6, rx: 4 }, g);
      } else {
        sv('circle', { 'class': 'pn-hit', r: c.r + 7, fill: 'transparent' }, g);
        sv('circle', { 'class': 'pn-focus', r: c.r + 5 }, g);
      }
      c.art = sv('g', null, g);
      c.ring = null;

      function bind() {
        c.rev = state.devRev;
        if (o.value) {
          c.entry = { min: o.value.min, max: o.value.max, unit: o.value.unit || '', value: o.value.get(), basis: o.value.basis };
          c.path = o.value.path || null; c.dev = null; c.disabled = !o.value.set || !!o.value.disabled;
        } else {
          var vo = voice(o.voice || null);
          c.dev = vo.dev; c.path = vo.path(o.param); c.entry = vo.entry(o.param);
          c.disabled = !c.dev || !c.entry || !isFn(host.setParam);
          c.home = c.dev ? docValue(c.dev, o.param) : undefined;
        }
        c.sc = scaleOf(c.entry);
        var prior = !!(c.entry && c.entry.basis === 'prior');
        if (prior && !c.ring) { c.ring = sv('circle', o.hit ? { 'class': 'pn-prior', r: 4.5, cx: 0, cy: -o.hit.h / 2 - 4, 'data-basis': 'prior' } : { 'class': 'pn-prior', r: c.r + 3, 'data-basis': 'prior' }, g); if (g.firstChild) g.insertBefore(c.ring, c.art); }
        if (c.ring) c.ring.setAttribute('display', prior ? 'inline' : 'none');
        g.setAttribute('aria-disabled', c.disabled ? 'true' : 'false');
        g.setAttribute('tabindex', c.disabled ? '-1' : '0');
        if (c.entry) { g.setAttribute('aria-valuemin', c.sc.min); g.setAttribute('aria-valuemax', c.sc.max); }
        c.v = null;
        read();
      }
      function current() {
        if (o.value) return safe(function () { return o.value.get(); }, undefined);
        if (!c.path) return c.entry ? c.entry.value : undefined;
        var v = safe(function () { return host.getParam(c.path); }, undefined);
        return isNum(v) ? v : (c.entry ? c.entry.value : undefined);
      }
      function paint() {
        c.pos = c.sc.toPos(c.v);
        o.draw(c.art, c.pos, c);
        g.setAttribute('aria-valuenow', f2(c.v * 1000) / 1000);
        g.setAttribute('aria-valuetext', c.text());
      }
      function read() {
        var v = current();
        if (!isNum(v) || v === c.v) return;
        c.v = v; paint();
      }
      c.text = function () { return isNum(c.v) ? (o.format ? o.format(c.v) : fmt(c.v, c.entry && c.entry.unit)) : ''; };
      function write(v) {
        if (c.disabled) return;
        v = clamp(v, c.sc.min, c.sc.max);
        if (o.step) v = clamp(c.sc.min + Math.round((v - c.sc.min) / o.step) * o.step, c.sc.min, c.sc.max);
        if (v === c.v) return;
        if (!c.held) {
          c.held = true;
          if (o.value) { if (o.value.hold) safe(function () { o.value.hold(); }); }
          else if (isFn(host.hold)) safe(function () { host.hold(c.path); });
        }
        c.v = v; paint();
        if (o.value) safe(function () { o.value.set(v); });
        else safe(function () { host.setParam(c.path, v); });
        showTip(c, state.focus === c || c.dragging);
      }
      function setPos(p) { write(c.sc.fromPos(clamp(p, 0, 1))); }
      function homeValue() {
        if (o.value) return o.value.home != null ? o.value.home : undefined;
        var s = sectionSet(c.path);
        if (isNum(s)) return s;
        if (isNum(c.home)) return c.home;
        return c.entry ? c.entry.value : undefined;
      }
      function goHome() { var hv = homeValue(); if (isNum(hv)) { c.held = false; write(hv); c.held = false; } }

      listen(g, 'pointerdown', function (e) {
        if (c.disabled || (e.button != null && e.button !== 0)) return;
        safe(function () { g.focus(); });
        c.dragging = true; c.held = false; c.lastY = e.clientY; c.raw = c.pos; c.pid = e.pointerId;
        safe(function () { if (g.setPointerCapture && c.pid != null) g.setPointerCapture(c.pid); });
        showTip(c, true);
        if (e.preventDefault) e.preventDefault();
      });
      listen(g, 'pointermove', function (e) {
        if (!c.dragging) return;
        var dy = c.lastY - e.clientY; c.lastY = e.clientY;
        if (!dy) return;
        c.raw = clamp(c.raw + dy / DRAG_PX * (e.shiftKey ? FINE : 1), 0, 1);
        setPos(c.raw);
      });
      // two quick taps with a finger reset too: a browser need not send dblclick for touch (a second reset changes nothing)
      var tapT = 0, tapY = 0, downY = 0;
      listen(g, 'pointerdown', function (e) { downY = e.clientY; });
      listen(g, 'pointerup', function (e) {
        if (c.disabled || e.pointerType !== 'touch') return;
        var t = Date.now(), still = Math.abs(e.clientY - downY) < 8;
        if (still && t - tapT < 400 && Math.abs(e.clientY - tapY) < 24) { tapT = 0; goHome(); } else { tapT = still ? t : 0; tapY = e.clientY; }
      });
      function up() {
        if (!c.dragging) return;
        c.dragging = false; c.held = false;
        safe(function () { if (g.releasePointerCapture && c.pid != null) g.releasePointerCapture(c.pid); });
        c.pid = null;
        showTip(c, state.focus === c);
      }
      listen(g, 'pointerup', up); listen(g, 'pointercancel', up);
      listen(g, 'dblclick', function () { if (!c.disabled) goHome(); });
      listen(g, 'wheel', function (e) {
        if (c.disabled || D.activeElement !== g) return;
        var dy = e.deltaY || 0; if (!dy) return;
        if (e.deltaMode === 1) dy *= 33;
        if (e.preventDefault) e.preventDefault();
        if (c.wheelT) clearTimeout(c.wheelT); else c.held = false;
        c.wheelT = setTimeout(function () { c.wheelT = null; c.held = false; }, 300);
        if (o.step) write(c.v + (dy < 0 ? o.step : -o.step));
        else setPos(c.pos + clamp(-dy / 100, -3, 3) * KEY * (e.shiftKey ? FINE : 1));
      }, { passive: false });
      listen(g, 'keydown', function (e) {
        if (c.disabled) return;
        var k = e.key, used = true;
        if (o.step && (k === 'ArrowUp' || k === 'ArrowRight')) write(c.v + o.step);
        else if (o.step && (k === 'ArrowDown' || k === 'ArrowLeft')) write(c.v - o.step);
        else if (k === 'ArrowUp' || k === 'ArrowRight') setPos(c.pos + (e.shiftKey ? KEY * FINE : KEY));
        else if (k === 'ArrowDown' || k === 'ArrowLeft') setPos(c.pos - (e.shiftKey ? KEY * FINE : KEY));
        else if (k === 'PageUp') setPos(c.pos + 0.1);
        else if (k === 'PageDown') setPos(c.pos - 0.1);
        else if (k === 'Home') write(c.sc.min);
        else if (k === 'End') write(c.sc.max);
        else if (k === 'Delete' || k === 'Backspace') goHome();
        else used = false;
        if (used && e.preventDefault) e.preventDefault();
      });
      listen(g, 'keyup', function () { c.held = false; });
      listen(g, 'focus', function () { state.focus = c; if (!c.disabled) showTip(c, true); });
      listen(g, 'blur', function () { c.held = false; if (state.focus === c) state.focus = null; hideTip(); });
      disposers.push(function () { if (c.wheelT) clearTimeout(c.wheelT); });
      c.destroy = function () {
        own.forEach(unlisten); own.length = 0;
        var i = controls.indexOf(c); if (i >= 0) controls.splice(i, 1);
        if (state.focus === c) { state.focus = null; hideTip(); }
        if (g.parentNode) g.parentNode.removeChild(g);
      };

      c.update = function () {
        if (c.rev !== state.devRev) bind();
        else if (!c.dragging) read();
      };
      bind();
      controls.push(c);
      return c;
    }

    // a single-device panel draws a control only for spec rows that exist (a renamed param then fails panels-check
    // instead of leaving a dead knob); machine panels keep absent voices' controls (dimmed, with an add button)
    function missing(o) { return !o.value && o.param && !o.voice && !voice(null).entry(o.param); }

    // ---- knob art
    function knob(parent, o) {
      if (missing(o)) return null;
      var st = o.style || {}, r = o.r || 16, sw = st.sweep || SWEEP, a0 = 270 - sw / 2;
      o.r = r;
      o.draw = o.draw || function (art, pos, c) {
        if (!c.built) {
          c.built = true;
          var ticks = st.ticks == null ? 11 : st.ticks, i;
          if (ticks) {
            var tg = sv('g', { 'class': 'pn-ticks', stroke: st.tick || '#d8d8d0', 'stroke-width': st.tickW || 1.4, 'stroke-linecap': 'round' }, art);
            for (i = 0; i < ticks; i++) {
              var a = a0 + sw * i / (ticks - 1), p0 = pt(0, 0, r + 4, a), p1 = pt(0, 0, r + ((i === 0 || i === ticks - 1 || i === (ticks - 1) / 2) ? 9 : 7), a);
              sv('line', { x1: f2(p0[0]), y1: f2(p0[1]), x2: f2(p1[0]), y2: f2(p1[1]) }, tg);
            }
          }
          sv('circle', { r: r + 1.5, fill: 'rgba(0,0,0,.45)', cy: 1.5 }, art);                                   // shadow
          if (o.numbers) o.numbers.forEach(function (t, i) {
            var q = pt(0, 0, r + (st.numR || 17), a0 + sw * i / (o.numbers.length - 1));
            P.text(art, q[0], q[1] + 3, t, { fill: st.tick || '#d8d8d0', 'font-size': st.numSize || 8 });
          });
          // numbersAt: [[value, text, colour?]] puts each printed number where the VALUE sits on the knob (a dial whose printing is
          // not evenly spaced, or a printed scale that is not the row's own range)
          if (o.numbersAt && c.sc) o.numbersAt.forEach(function (n) {
            var q = pt(0, 0, r + (st.numR || 17), a0 + sw * c.sc.toPos(n[0]));
            P.text(art, q[0], q[1] + 3, n[1], { fill: n[2] || st.tick || '#d8d8d0', 'font-size': st.numSize || 8 });
          });
          sv('circle', { r: r, fill: st.skirt || '#1b1b1b', stroke: st.edge || '#000', 'stroke-width': 1 }, art);  // skirt
          if (st.flutes) for (var fi = 0; fi < st.flutes; fi++) {
            var fa = 360 * fi / st.flutes, f0 = pt(0, 0, r * (st.fluteIn || 0.74), fa), f1 = pt(0, 0, r - 1, fa);
            sv('line', { x1: f2(f0[0]), y1: f2(f0[1]), x2: f2(f1[0]), y2: f2(f1[1]), stroke: st.flute || 'rgba(255,255,255,.12)', 'stroke-width': 1.6 }, art);
          }
          if (st.cap) sv('circle', { r: r * (st.capR || 0.72), fill: st.cap, stroke: st.capEdge || 'rgba(0,0,0,.35)', 'stroke-width': 1 }, art);
          if (st.capShine) sv('circle', { r: r * (st.capR || 0.72) * 0.6, cx: -r * 0.08, cy: -r * 0.1, fill: st.capShine }, art);
          if (st.shine !== false) sv('ellipse', { rx: r * 0.42, ry: r * 0.22, cx: -r * 0.2, cy: -r * 0.42, fill: 'rgba(255,255,255,.16)' }, art);
          c.rot = sv('g', null, art);
          if (st.wedge) {                 // a wedge pointer knob (range and waveform selectors): pointing along +x, rotated
            sv('path', { d: 'M' + f2(r * 1.18) + ' 0 L' + f2(-r * 0.55) + ' ' + f2(-r * 0.62) + ' Q' + f2(-r * 0.9) + ' 0 ' + f2(-r * 0.55) + ' ' + f2(r * 0.62) + ' Z', fill: st.wedge, stroke: '#000', 'stroke-width': 1 }, c.rot);
            sv('line', { x1: 0, y1: 0, x2: f2(r * 1.05), y2: 0, stroke: st.pointer || '#efe6c8', 'stroke-width': st.pointerW || 2.4, 'stroke-linecap': 'round' }, c.rot);
          } else if (st.dot) sv('circle', { cx: f2(r * (st.dotR || 0.62)), cy: 0, r: st.dotSize || 2.2, fill: st.pointer || '#fff' }, c.rot);
          else sv('line', { x1: f2(st.slot ? -r * 0.8 : r * 0.12), y1: 0, x2: f2(r * (st.slot ? 0.8 : 0.92)), y2: 0, stroke: st.pointer || '#f4f1e8', 'stroke-width': st.pointerW || 2.4, 'stroke-linecap': 'round' }, c.rot);
        }
        c.rot.setAttribute('transform', 'rotate(' + f2(a0 + sw * pos) + ')');
      };
      var c = control(parent, o);
      if (o.caption) {
        var cy = o.captionY != null ? o.captionY : -(r + 15);
        P.text(c.g, 0, cy, o.caption, { 'class': 'pn-cap', fill: st.label || '#e9e6dc', 'font-size': o.captionSize || 10.5 });
      }
      return c;
    }

    // ---- button: role=button (or switch with aria-pressed); o: {x, y, w, h, rx, label, aria, onClick(e), fill, ink}
    function button(parent, o) {
      var g = sv('g', { 'class': 'pn-btn ' + (o.cls || ''), role: o.role || 'button', tabindex: 0, 'aria-label': o.aria || o.label || '', transform: 'translate(' + f2(o.x) + ' ' + f2(o.y) + ')' }, parent);
      var b = { g: g, disabled: false };
      g.setAttribute('aria-disabled', 'false');
      b.rect = sv('rect', { x: 0, y: 0, width: o.w, height: o.h, rx: o.rx == null ? 3 : o.rx, fill: o.fill || '#ddd', stroke: o.stroke || 'rgba(0,0,0,.5)', 'stroke-width': 1 }, g);
      sv('rect', { 'class': 'pn-focus', x: -3, y: -3, width: o.w + 6, height: o.h + 6, rx: (o.rx == null ? 3 : o.rx) + 2, fill: 'none' }, g);
      if (o.label) b.txt = P.text(g, o.w / 2, o.h / 2 + (o.size || 10) * 0.36, o.label, { fill: o.ink || '#111', 'font-size': o.size || 10, 'font-weight': 700 });
      function act(e) { if (!b.disabled && o.onClick) o.onClick(e || {}); }
      listen(g, 'click', function (e) { act(e); });
      listen(g, 'keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { if (e.preventDefault) e.preventDefault(); act(e); } });
      listen(g, 'pointerdown', function (e) { if (e.stopPropagation) e.stopPropagation(); });
      b.setDisabled = function (d) {
        d = !!d; if (d === b.disabled) return; b.disabled = d;
        g.setAttribute('aria-disabled', d ? 'true' : 'false'); g.setAttribute('tabindex', d ? '-1' : '0');
        g.setAttribute('opacity', d ? '0.4' : '1');
      };
      return b;
    }

    // ---- two-position slide switch (vertical); o: {x, y, aria, labels: [up, down], get() -> 0|1, set(i)}
    function slide(parent, o) {
      var g = sv('g', { 'class': 'pn-slide', role: 'switch', tabindex: 0, 'aria-label': o.aria || '', transform: 'translate(' + f2(o.x) + ' ' + f2(o.y) + ')' }, parent);
      sv('rect', { 'class': 'pn-focus', x: -12, y: -17, width: 24, height: 34, rx: 4, fill: 'none' }, g);
      sv('rect', { x: -6, y: -14, width: 12, height: 28, rx: 2, fill: '#0b0b0b', stroke: '#555', 'stroke-width': 1 }, g);
      var thumb = sv('rect', { x: -5, width: 10, height: 13, rx: 1.5, fill: o.thumb || '#cfcac0', stroke: '#222', 'stroke-width': 0.8 }, g);
      sv('rect', { x: -12, y: -17, width: 24, height: 34, fill: 'transparent' }, g);
      var s = { g: g, last: -1 };
      s.update = function () {
        var i = o.get() ? 1 : 0;
        if (i === s.last) return;
        s.last = i;
        thumb.setAttribute('y', i ? 0 : -13);
        g.setAttribute('aria-checked', i ? 'true' : 'false');
        g.setAttribute('aria-valuetext', o.labels ? o.labels[i] : String(i));
      };
      function flip() { o.set(o.get() ? 0 : 1); s.update(); }
      listen(g, 'click', flip);
      listen(g, 'keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { if (e.preventDefault) e.preventDefault(); flip(); } });
      s.update();
      updaters.push(s.update);
      return s;
    }

    // ---- single-device helpers: read and write one param of a voice (null = the window's own device)
    function pval(type, p) {
      var vo = voice(type), path = vo.path(p), v;
      if (path) v = safe(function () { return host.getParam(path); }, undefined);
      if (v === undefined || v === null) { var e = vo.entry(p); v = e ? e.value : undefined; }
      return v;
    }
    function pwrite(type, p, v, holdIt) {
      var path = voice(type).path(p);
      if (!path || !isFn(host.setParam)) return false;
      if (holdIt && isFn(host.hold)) safe(function () { host.hold(path); });
      safe(function () { host.setParam(path, v); });
      return true;
    }
    function optionsOf(type, p, fallback) {
      var e = voice(type).entry(p);
      if (e && e.options && e.options.length) return e.options.slice();
      return fallback ? fallback.slice() : (e ? [e.value] : []);
    }
    function same(a, b) { return a === b || String(a) === String(b); }

    // ---- a stepped selector over a string (or listed) param: a knob whose positions are the options.
    //      o: {x, y, r, voice, param, options (fallback), labels {value: text}, style, caption, sweep}
    function choice(parent, o) {
      if (missing(o)) return null;
      var opts = optionsOf(o.voice || null, o.param, o.options), n = Math.max(1, opts.length);
      var vo = voice(o.voice || null), path = vo.path(o.param), e = vo.entry(o.param);
      function idx(v) { for (var i = 0; i < opts.length; i++) if (same(opts[i], v)) return i; return 0; }
      function lab(i) { var v = opts[clamp(Math.round(i), 0, n - 1)]; return (o.names && o.names[v] != null) ? o.names[v] : (o.labels && o.labels[v] != null) ? o.labels[v] : String(v); }   // the reading (aria-valuetext)
      var song = vo.dev ? docValue(vo.dev, o.param) : undefined;
      var kn = knob(parent, { x: o.x, y: o.y, r: o.r, label: o.label, dataParam: o.param, caption: o.caption, captionY: o.captionY, captionSize: o.captionSize, kind: 'choice', step: 1,
        style: Object.assign({ sweep: o.sweep || Math.min(300, 40 * (n - 1)), ticks: n }, o.style || {}), format: lab,
        value: { min: 0, max: n - 1, basis: e && e.basis, disabled: !path || !e,
          get: function () { return idx(pval(o.voice || null, o.param)); },
          set: function (v) { pwrite(o.voice || null, o.param, opts[clamp(Math.round(v), 0, n - 1)], false); },
          hold: function () { if (path && isFn(host.hold)) safe(function () { host.hold(path); }); },
          home: idx(song !== undefined ? song : (e ? e.value : opts[0])) } });
      if (o.legends !== false) {
        var sw = (o.style && o.style.sweep) || o.sweep || Math.min(300, 40 * (n - 1)), a0 = 270 - sw / 2, rr = o.r + (o.legendR || 17);
        opts.forEach(function (v, i) {
          var a = n > 1 ? a0 + sw * i / (n - 1) : 270, q = pt(o.x, o.y, rr, a);
          var gd = isFn(o.glyph) ? o.glyph(v) : null;      // a small drawing instead of the text (the waveform selectors)
          if (gd) sv('path', { 'class': 'pn-glyph', d: gd, transform: 'translate(' + f2(q[0]) + ' ' + f2(q[1]) + ')', fill: 'none', stroke: (o.style && o.style.label) || '#eee', 'stroke-width': 1.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'data-legend': String(v) }, parent);
          else P.text(parent, q[0], q[1] + 3.5, (o.labels && o.labels[v] != null) ? o.labels[v] : String(v), { 'font-size': o.legendSize || 9, fill: (o.style && o.style.label) || '#eee', 'font-weight': 600 });
        });
      }
      return kn;
    }

    // ---- an on/off switch over a 0..1 flag or a boolean param; o: {x, y, w, h, voice, param, label, draw(art, on, b)}
    function toggle(parent, o) {
      if (missing(o)) return null;
      var g = sv('g', { 'class': 'pn-sw ' + (o.cls || ''), role: 'switch', tabindex: 0, 'aria-label': o.label || o.param, transform: 'translate(' + f2(o.x) + ' ' + f2(o.y) + ')' }, parent);
      var w = o.w || 22, h = o.h || 34, t = { g: g, on: null, art: sv('g', null, g) };
      g.setAttribute('data-param', o.param);
      sv('rect', { 'class': 'pn-focus', x: -w / 2 - 4, y: -h / 2 - 4, width: w + 8, height: h + 8, rx: 4 }, g);
      sv('rect', { x: -w / 2 - 4, y: -h / 2 - 4, width: w + 8, height: h + 8, fill: 'transparent' }, g);
      var two = o.values || null;            // a string param with two settings: [off, on]
      if (!two) { var e0 = voice(o.voice || null).entry(o.param); if (e0 && typeof e0.value === 'string') two = optionsOf(o.voice || null, o.param, ['off', 'on']).slice(0, 2); }
      function isOn(v) { if (two) return same(v, two[1]); return v === true || (isNum(v) && v >= 0.5) || v === 'on'; }
      function flip() {
        var vo = voice(o.voice || null), e = vo.entry(o.param);
        if (!vo.dev || !e) return;
        var on = !isOn(pval(o.voice || null, o.param));
        pwrite(o.voice || null, o.param, two ? two[on ? 1 : 0] : typeof e.value === 'boolean' ? on : (on ? 1 : 0), true);
        t.update();
      }
      listen(g, 'click', flip);
      listen(g, 'keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { if (ev.preventDefault) ev.preventDefault(); flip(); } });
      t.update = function () {
        var vo = voice(o.voice || null), e = vo.entry(o.param), on = isOn(pval(o.voice || null, o.param)), dis = !vo.dev || !e;
        if (on === t.on && dis === t.dis) return;
        t.on = on; t.dis = dis;
        g.setAttribute('aria-checked', on ? 'true' : 'false');
        g.setAttribute('aria-disabled', dis ? 'true' : 'false');
        g.setAttribute('tabindex', dis ? '-1' : '0');
        g.setAttribute('opacity', dis ? '0.35' : '1');
        while (t.art.firstChild) t.art.removeChild(t.art.firstChild);
        o.draw(t.art, on, { w: w, h: h });
      };
      t.update();
      updaters.push(t.update);
      return t;
    }

    // ---- one button per option of a param (chorus, range, modes); o: {x, y, w, h, gap, vertical, voice, param, options (fallback),
    //      labels, fill, ink, led, ledOff, caption}
    function radio(parent, o) {
      if (missing(o)) return null;
      var opts = optionsOf(o.voice || null, o.param, o.options), btns = [], last = null;
      var grp = sv('g', { 'class': 'pn-radio', role: 'radiogroup', 'aria-label': o.label || o.param, 'data-param': o.param }, parent);
      opts.forEach(function (v, i) {
        var bx = o.vertical ? o.x : o.x + i * (o.w + (o.gap == null ? 6 : o.gap)), by = o.vertical ? o.y + i * (o.h + (o.gap == null ? 6 : o.gap)) : o.y;
        var lbl = (o.labels && o.labels[v] != null) ? o.labels[v] : String(v);
        var b = button(grp, { x: bx, y: by, w: o.w, h: o.h, rx: o.rx == null ? 2 : o.rx, label: lbl, size: o.size || 10, fill: o.fill || '#cfcfcb', ink: o.ink || '#151515',
          role: 'radio', aria: (o.label || o.param) + ' ' + lbl, onClick: function () { pwrite(o.voice || null, o.param, v, true); last = null; upd(); } });
        b.led = sv('circle', { cx: o.w / 2, cy: o.ledY == null ? -6 : o.ledY, r: 3.2, fill: o.ledOff || '#3a1510' }, b.g);
        btns.push(b);
      });
      function upd() {
        var cur = pval(o.voice || null, o.param), vo = voice(o.voice || null), dis = !vo.dev || !vo.entry(o.param), sig = String(cur) + dis;
        if (sig === last) return;
        last = sig;
        btns.forEach(function (b, i) {
          var on = same(opts[i], cur);
          b.g.setAttribute('aria-checked', on ? 'true' : 'false');
          b.led.setAttribute('fill', on ? (o.led || '#ff3b22') : (o.ledOff || '#3a1510'));
          b.setDisabled(dis);
        });
      }
      upd();
      updaters.push(upd);
      return { g: grp, buttons: btns, update: upd };
    }

    // ---- vertical fader; o: {x, y (centre), len, voice, param, label, caption, cap colour, step}
    function fader(parent, o) {
      if (missing(o)) return null;
      var len = o.len || 120, half = len / 2;
      o.r = half; o.hit = { w: 30, h: len + 20 }; o.kind = 'fader';
      o.draw = function (art, pos, c) {
        if (!c.built) {
          c.built = true;
          for (var i = 0; i <= 10; i++) { var ty = half - len * i / 10; sv('line', { x1: -13, x2: i % 5 ? -9 : -15, y1: f2(ty), y2: f2(ty), stroke: o.tick || '#9a9a9a', 'stroke-width': 1 }, art); sv('line', { x1: 9, x2: i % 5 ? 13 : 15, y1: f2(ty), y2: f2(ty), stroke: o.tick || '#9a9a9a', 'stroke-width': 1 }, art); }
          sv('rect', { x: -2.5, y: -half - 4, width: 5, height: len + 8, rx: 2, fill: '#050505', stroke: '#2a2a2a' }, art);
          c.thumb = sv('g', null, art);
          sv('rect', { x: -9, y: -7, width: 18, height: 14, rx: 2, fill: o.cap || '#bdbdb8', stroke: '#111', 'stroke-width': 1 }, c.thumb);
          sv('line', { x1: -9, x2: 9, y1: 0, y2: 0, stroke: o.index || '#111', 'stroke-width': 2 }, c.thumb);
        }
        c.thumb.setAttribute('transform', 'translate(0 ' + f2(half - len * pos) + ')');
      };
      var c = control(parent, o);
      if (o.caption) P.text(c.g, 0, half + 22, o.caption, { fill: o.labelInk || '#e8e8e8', 'font-size': o.captionSize || 10, 'font-weight': 700 });
      return c;
    }

    // ---- tempo and transport for any panel
    function tempoValue(range) {
      return { min: range[0], max: range[1], unit: 'BPM', path: 'bpm',
        get: function () { var b = safe(function () { return host.getParam('bpm'); }, undefined); if (!isNum(b)) b = safe(function () { return host.bpm(); }, 120); return b; },
        set: isFn(host.setParam) ? function (v) { host.setParam('bpm', Math.round(v * 10) / 10); } : null,
        hold: isFn(host.hold) ? function () { host.hold('bpm'); } : null,
        home: safe(function () { var d = homeDoc(); return d && isNum(d.bpm) ? d.bpm : undefined; }, undefined) };
    }
    function transportToggle() {
      var tr = host.transport || {};
      if (isFn(tr.toggle)) safe(function () { tr.toggle(); });
      else if (tr.playing && isFn(tr.stop)) safe(function () { tr.stop(); });
      else if (isFn(tr.play)) safe(function () { tr.play(); });
    }
    function canTransport() { var tr = host.transport || {}; return isFn(tr.toggle) || isFn(tr.play); }
    function playStep() {
      if (!safe(function () { return host.transport.playing; }, false)) return -1;
      var p = safe(function () { return host.transport.pos(); }, null);
      return p && isNum(p.step) ? p.step % STEPS : -1;
    }

    // ---- add a track for a voice type, the way the System Editor's kit menu does (one undo entry)
    function addVoice(type) {
      if (!canEdit(host)) return null;
      var ed = safe(function () { return host.editor(); }, null);
      if (!ed || !isFn(ed.addTrack)) return null;
      var made = null;
      var run = function (e) {
        var name = type, n = 2;
        while (e.track(name) || name === 'send' || name === 'master') name = type + '_' + (n++);
        if (e.addTrack({ name: name, type: type, inst: type, family: 'drums', gain: 0.8, variants: { A: EMPTY } })) made = name;
        return made;
      };
      if (isFn(ed.group)) ed.group(run); else run(ed);
      if (made) { safe(function () { host.commit(); }); refreshDevices(); }
      return made;
    }

    // ---- steps of a voice in the section being viewed or played (System Editor semantics)
    function stepView(type) {
      var vo = voice(type), dev = vo.dev;
      if (!dev || !isFn(host.document)) return null;
      var d = safe(function () { return host.document(); }, null);
      if (!d || !d.sections || !d.sections.length) return null;
      var p = safe(function () { return host.transport.pos(); }, null) || { section: 0, barInSection: 0 };
      var si = curIndex(p, d.sections), sec = d.sections[si], tr = findTrack(d, dev.track);
      if (!tr) return null;
      var vn = variantName(sec, tr.name), v = vn && tr.variants ? tr.variants[vn] : null, cells = [], i, bar = 0;
      if (v) {
        bar = (p.barInSection || 0) % Math.max(1, v.bars || 1);
        for (i = 0; i < STEPS; i++) cells.push(v.cells[bar * STEPS + i] || null);
      } else for (i = 0; i < STEPS; i++) cells.push(null);
      return { dev: dev, track: tr.name, section: sec.name, si: si, variant: vn, bar: bar, bars: v ? v.bars : 0, cells: cells, tr: tr };
    }
    function editStep(type, i, accent) {
      return editCell(type, i, function (cell) {
        if (accent) return (cell && cell.acc) ? { acc: null, vel: DEFAULT_VEL } : { acc: true, vel: 1 };
        return cell ? null : { vel: DEFAULT_VEL };
      });
    }
    // patchFn(cell) -> patch (null clears the step, undefined does nothing); one ed.group = one undo entry, then host.commit
    function editCell(type, i, patchFn) {
      if (!canEdit(host)) return false;
      var vw = stepView(type); if (!vw) return false;
      var ed = safe(function () { return host.editor(); }, null); if (!ed) return false;
      var start = null, cell = vw.cells[i], bar = vw.bar;
      if (!vw.variant || !vw.tr.variants[vw.variant]) {
        var ks = vw.tr.variants ? Object.keys(vw.tr.variants).sort() : [];
        if (!ks.length) return false;
        start = has(vw.tr.variants, 'A') ? 'A' : ks[0];
        var v0 = vw.tr.variants[start]; cell = v0.cells[i] || null; bar = 0;
      }
      var patch = patchFn(cell);
      if (patch === undefined) return false;
      var run = function (e) {
        if (start) e.setPlay(vw.section, vw.track, start);
        return e.setStepInSection(vw.section, vw.track, bar * STEPS + i, patch);
      };
      if (isFn(ed.group)) ed.group(run); else run(ed);
      safe(function () { host.commit(); });
      return true;
    }

    // several cells of the viewed bar in one edit: listFn(cells16) -> [[index, patch], ...] (empty or undefined: nothing);
    // one ed.group = one undo entry, then host.commit
    function editCells(type, listFn) {
      if (!canEdit(host)) return false;
      var vw = stepView(type); if (!vw) return false;
      var ed = safe(function () { return host.editor(); }, null); if (!ed) return false;
      var start = null, cells = vw.cells, bar = vw.bar;
      if (!vw.variant || !vw.tr.variants[vw.variant]) {
        var ks = vw.tr.variants ? Object.keys(vw.tr.variants).sort() : [];
        if (!ks.length) return false;
        start = has(vw.tr.variants, 'A') ? 'A' : ks[0];
        cells = vw.tr.variants[start].cells.slice(0, STEPS).map(function (c) { return c || null; }); bar = 0;
      }
      var list = listFn(cells);
      if (!list || !list.length) return false;
      var run = function (e) {
        if (start) e.setPlay(vw.section, vw.track, start);
        list.forEach(function (it) { e.setStepInSection(vw.section, vw.track, bar * STEPS + it[0], it[1]); });
        return true;
      };
      if (isFn(ed.group)) ed.group(run); else run(ed);
      safe(function () { host.commit(); });
      return true;
    }

    var P = {
      host: host, device: device, svg: svg, W: W, H: H, key: key, opts: opts, state: state, layout: layout,
      el: function (tag, a, parent) { return sv(tag, a, parent); },
      g: function (parent, a) { return sv('g', a, parent || svg); },
      text: function (parent, x, y, str, a) {
        var t = sv('text', { x: f2(x), y: f2(y), 'text-anchor': 'middle' }, parent || svg);
        attrs(t, a); t.textContent = str; return t;
      },
      // the ReCut logo (mark in o.fill, wordmark in o.ink), drawn from the path data of app/assets/brand/recut-logo.svg.
      // x, y: where a line of text of font-size o.size would sit (y is its baseline); o.anchor 'start' | 'end'.
      brand: function (parent, x, y, o) {
        o = o || {};
        var fs = o.size || 18, hh = fs * 1.5, k = hh / 100, w = BRAND.w * k;
        var x0 = o.anchor === 'end' ? x - w : (o.anchor === 'middle' ? x - w / 2 : x), y0 = y - fs * 0.36 - hh / 2;
        var g = sv('g', { 'class': 'pn-brand', role: 'img', 'aria-label': 'ReCut', transform: 'translate(' + f2(x0) + ' ' + f2(y0) + ') scale(' + (Math.round(k * 10000) / 10000) + ')' }, parent || svg);
        sv('title', null, g).textContent = 'ReCut';
        sv('path', { d: BRAND.mark, fill: o.fill || '#ff5fa2' }, g);
        var wg = sv('g', { transform: 'translate(118 25)', fill: 'none', stroke: o.ink || o.fill || '#d8d8e6', 'stroke-width': 9, 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter' }, g);
        BRAND.word.forEach(function (l) { sv('path', { transform: 'translate(' + l[0] + ' 0)', d: l[1] }, wg); });
        return g;
      },
      voice: voice, knob: knob, control: control, button: button, slide: slide, addVoice: addVoice,
      choice: choice, toggle: toggle, radio: radio, fader: fader, pval: pval, pwrite: pwrite, options: optionsOf,
      homeDoc: homeDoc, tempoValue: tempoValue, transportToggle: transportToggle, canTransport: canTransport, playStep: playStep,
      stepView: stepView, editStep: editStep, editCell: editCell, editCells: editCells, canEdit: function () { return canEdit(host); },
      listen: listen, onUpdate: function (fn) { updaters.push(fn); }, onDispose: function (fn) { disposers.push(fn); },
      refresh: refreshDevices, place: place
    };
    var built = def.build(P) || {};

    function update() {
      if (state.disposed) return;
      state.frame++;
      if (state.frame % 90 === 0) refreshDevices();
      var i;
      for (i = 0; i < controls.length; i++) controls[i].update();
      for (i = 0; i < updaters.length; i++) { var u = updaters[i]; safe(function () { u(state.frame); }); }
      if (built.update) safe(function () { built.update(state.frame); });
    }
    function resize(w, h) {
      if (state.disposed) return;
      w = Math.max(60, w | 0); h = Math.max(40, h | 0);
      var s = Math.min(w / W, h / H), pw = Math.floor(W * s), ph = Math.floor(H * s);
      el.style.width = '100%'; el.style.height = '100%';
      svg.setAttribute('width', pw); svg.setAttribute('height', ph);
    }
    function dispose() {
      if (state.disposed) return;
      state.disposed = true;
      var i;
      for (i = 0; i < disposers.length; i++) { var d = disposers[i]; safe(function () { d(); }); }
      if (built.dispose) safe(function () { built.dispose(); });
      for (i = 0; i < listeners.length; i++) { var l = listeners[i]; safe(function () { l[0].removeEventListener(l[1], l[2], l[3]); }); }
      listeners.length = 0; controls.length = 0; updaters.length = 0;
      if (el.parentNode) el.parentNode.removeChild(el);
    }
    update();
    return { el: el, update: update, resize: resize, dispose: dispose, key: key, kit: P, listenerCount: function () { return listeners.length; }, controls: controls };
  }

  // ------------------------------------------------------------------ registry
  var Panels = {
    define: function (key, def) {
      if (!def || !isFn(def.build) || !def.size) throw new Error('Panels.define: def needs build and size');
      if (!has(defs, key)) order.push(key);
      defs[key] = def;
      return Panels;
    },
    get: function (key) { return defs[key] || null; },
    keys: function () { return order.slice(); },
    for: function (device, host) {
      if (!device) return null;
      for (var i = 0; i < order.length; i++) {
        var d = defs[order[i]];
        if (safe(function () { return !!d.match(device, host); }, false)) return order[i];
      }
      return null;
    },
    render: render,
    util: { findTrack: findTrack, variantName: variantName, curIndex: curIndex, fmt: fmt, scale: scaleOf, A0: A0, SWEEP: SWEEP, pt: pt }
  };

  // ==================================================================== drum machine panels (RC-808, RC-909)
  var V808 = ['bd808', 'sd808', 'cp808', 'ch808', 'oh808', 'cy808', 'cb808', 'lt808', 'mt808', 'ht808', 'lc808', 'mc808', 'hc808', 'rs808', 'cl808', 'ma808'];
  var V909 = ['bd909', 'sd909', 'lt909', 'mt909', 'ht909', 'rs909', 'cp909', 'ch909', 'oh909', 'cr909', 'rd909'];
  var VNAME = { bd: 'Bass Drum', sd: 'Snare Drum', lt: 'Low Tom', mt: 'Mid Tom', ht: 'Hi Tom', lc: 'Low Conga', mc: 'Mid Conga', hc: 'Hi Conga',
    rs: 'Rim Shot', cl: 'CLaves', cp: 'Hand ClaP', ma: 'MAracas', cb: 'Cow Bell', cy: 'CYmbal', oh: 'Open Hihat', ch: 'Closed Hihat', cr: 'Crash', rd: 'Ride', AC: 'ACcent' };
  // short legends for the engine-only trimmers
  var TRIM = { drive: 'DRIVE', tune: 'TUNE', shift: 'SHIFT', shiftTime: 'SHIFT T', droop: 'DROOP', click: 'CLICK', tone: 'TONE', ratio: 'RATIO',
    noiseDecay: 'N.DECAY', q: 'Q', bursts: 'BURSTS', spacing: 'SPACING', burstDecay: 'B.DECAY', tail: 'TAIL', spread: 'SPREAD', hp: 'HPF',
    fast: 'FAST', sweep: 'SWEEP', noise: 'NOISE', decay: 'DECAY', start: 'START', end: 'END', hold: 'HOLD', attack: 'ATTACK', clickDecay: 'CLK DEC',
    clickLp: 'CLK LPF', snappy: 'SNAPPY', base: 'BASE', bodyDecay: 'BODY DEC', glide: 'GLIDE', glideTime: 'GLIDE T', hpf: 'HPF', depth: 'DEPTH',
    pitchDecay: 'P.DECAY', crush: 'CRUSH', level: 'LEVEL' };
  function abbr(t) { return t.slice(0, 2).toUpperCase(); }
  function vname(t) { return VNAME[t.slice(0, 2)] || t; }

  // 808-style legend: capitals large, the rest small capitals
  function capsText(P, parent, x, y, str, a) {
    var t = P.text(parent, x, y, '', a);
    t.textContent = '';
    var run = '', big = null, i;
    function flush() { if (!run) return; var s = sv('tspan', { 'font-size': big ? 13 : 8.5 }, t); s.textContent = run.toUpperCase(); run = ''; }
    for (i = 0; i < str.length; i++) {
      var ch = str.charAt(i), b = ch !== ' ' && ch === ch.toUpperCase() && ch !== ch.toLowerCase();
      if (b !== big && run) flush();
      big = b; run += ch;
    }
    flush();
    return t;
  }

  // ---- machine functions (Showroom Crew W3): pattern slots with A and B variations, play modes, accent row, mute, clear, copy.
  // Pattern bank on the song document: slot k (1..8) variation A is variant letter LET[2(k-1)] of every kit track, variation B
  // is LET[2(k-1)+1] (slot 1 = A/B, slot 2 = C/D ... slot 8 = O/P). A machine page's document has two one-bar sections named
  // 'A' and 'B' (in that order): section A plays every kit track's slot-A variant and section B its slot-B variant, so a slot
  // change is setPlay on both sections. Play modes are the transport: A = loop('A'), B = loop('B'), A then B = loop(null)
  // (the song loops). In any other song (the main app) the bank works on the section being viewed or played: a slot or an
  // A / B press makes that section play the slot's variant on every kit track; A then B needs the two sections and is off.
  // The accent row is cell.acc on the hits (the engine has no separate accent track): AC selected, a key sets or clears the
  // accent of every hit on that step; a new hit on a lit accent step is accented. Every edit is one ed.group = one undo entry.
  var LET = 'ABCDEFGHIJKLMNOP', SLOTS = 8, AC = 'AC';
  var MODES = ['A', 'B', 'AB'], MODE_LABEL = { A: 'A', B: 'B', AB: 'A▸B' };

  // shared machine logic: selection, step keys, running light, transport, trims, add, pattern bank
  function machine(P, cfg) {
    var host = P.host, st = { sel: null, cellsSig: '', lastStep: -2, playing: null, bpm: null, mode: null, pending: null };
    var present = function (t) { return t === AC ? kit().length > 0 : !!P.voice(t).dev; };
    st.sel = (cfg.voices.indexOf(voiceType(P.device.type)) >= 0) ? voiceType(P.device.type) : cfg.voices[0];
    var api = { st: st, onSelect: [], AC: AC };
    P.machine = api;                                   // pages reach it as panel.kit.machine
    api.select = function (t) {
      if ((cfg.voices.indexOf(t) < 0 && t !== AC) || st.sel === t) return;
      st.sel = t; st.cellsSig = ''; buildTrims();
      api.onSelect.forEach(function (f) { f(t); });
    };
    api.present = present;

    // ---- the document as the machine sees it
    function D() { return safe(function () { return host.document(); }, null); }
    function kit() {                                   // the kit's tracks, in document order: [{name, type}]
      var d = D(), out = [];
      if (!d || !d.tracks) return out;
      d.tracks.forEach(function (t) { var vt = voiceType(t.type); if (cfg.voices.indexOf(vt) >= 0) out.push({ name: t.name, type: vt }); });
      return out;
    }
    function trackOf(type) { var vo = P.voice(type); return vo.dev ? vo.dev.track : null; }
    function bank() {                                  // the machine page's two sections, else null
      var d = D(), s = d && d.sections;
      return s && s.length === 2 && s[0].name === 'A' && s[1].name === 'B' ? s : null;
    }
    function pos() { return safe(function () { return host.transport.pos(); }, null) || { section: 0, barInSection: 0, step: 0 }; }
    function playingNow() { return !!safe(function () { return host.transport.playing; }, false); }
    function curSection() { var d = D(); if (!d || !d.sections || !d.sections.length) return null; return d.sections[curIndex(pos(), d.sections)]; }
    function letterIndex(v) { return typeof v === 'string' && v.length === 1 ? LET.indexOf(v) : -1; }
    api.bank = function () { return !!bank(); };
    api.kit = kit;
    // the slot (0..7) the machine shows: the variant the first kit track plays in section A (song: in the current section)
    api.slot = function () {
      var k = kit(); if (!k.length) return -1;
      var sec = bank() ? bank()[0] : curSection(), sel = trackOf(st.sel) || k[0].name, li = letterIndex(variantName(sec, sel));
      return li >= 0 && li < SLOTS * 2 ? Math.floor(li / 2) : -1;
    };
    api.mode = function () {
      if (bank()) {
        if (!st.mode) { var ls = safe(function () { return host.transport.loopSection; }, null); st.mode = ls === 'A' || ls === 'B' ? ls : 'AB'; }
        return st.mode;
      }
      var li = letterIndex(variantName(curSection(), trackOf(st.sel) || (kit()[0] || {}).name));
      return li >= 0 && li % 2 ? 'B' : 'A';
    };
    // the variation the keys edit: the mode's, or in A then B the one under the transport's position
    api.editVar = function () {
      var m = api.mode();
      if (m !== 'AB') return m;
      return pos().sectionName === 'B' ? 'B' : 'A';
    };
    function editLetter() { var s = api.slot(); return LET.charAt(Math.max(0, s) * 2 + (api.editVar() === 'B' ? 1 : 0)); }

    // cells of one voice in what the keys edit: {track, variant, cells[16], bar, section} or null
    function view(type) {
      if (type === AC) return null;
      if (!bank()) {
        var vw = P.stepView(type);
        return vw ? { track: vw.track, variant: vw.variant, cells: vw.cells, bar: vw.bar, bars: vw.bars, section: vw.section, si: vw.si } : null;
      }
      var name = trackOf(type), d = D(), tr = name && findTrack(d, name);
      if (!tr) return null;
      var vn = editLetter(), v = tr.variants && tr.variants[vn], cells = [], i;
      for (i = 0; i < STEPS; i++) cells.push(v ? (v.cells[i] || null) : null);
      return { track: name, variant: vn, cells: cells, bar: 0, bars: 1, section: null, si: -1 };
    }
    function views() { return kit().map(function (k) { return view(k.type); }).filter(function (v) { return v && v.variant; }); }
    function accentAt(i, vs) { vs = vs || views(); for (var k = 0; k < vs.length; k++) { var c = vs[k].cells[i]; if (c && c.acc) return true; } return false; }
    api.view = view;
    api.accentRow = function () { var vs = views(), out = []; for (var i = 0; i < STEPS; i++) out.push(accentAt(i, vs) ? { acc: true, vel: 1 } : null); return out; };

    // one undo entry for a list of [view, index, patch] writes (patch null clears; {replace: cell} sets a whole cell)
    function write(list) {
      if (!P.canEdit() || !list.length) return false;
      var ed = safe(function () { return host.editor(); }, null); if (!ed) return false;
      var run = function (e) {
        list.forEach(function (it) {
          var vw = it[0], idx = vw.bar * STEPS + it[1], patch = it[2];
          var one = function (p) {
            if (vw.section) e.setStepInSection(vw.section, vw.track, idx, p);
            else e.setStep(vw.track, vw.variant, idx, p);
          };
          if (patch && patch.replace !== undefined) { one(null); if (patch.replace) one(clone(patch.replace)); }
          else one(patch);
        });
        return true;
      };
      if (isFn(ed.group)) ed.group(run); else run(ed);
      safe(function () { host.commit(); });
      st.cellsSig = '';
      return true;
    }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }

    // ---- trims of the selected voice: every spec param the columns do not carry (portrait: a grid of every param)
    var trimG = null, trimLabel = null, trimCtl = [];
    function buildTrims() {
      if (!cfg.trimLayer) return;
      trimCtl.forEach(function (c) { c.destroy(); }); trimCtl = [];
      if (trimG && trimG.parentNode) trimG.parentNode.removeChild(trimG);
      trimG = P.g(cfg.trimLayer, { 'class': 'pn-trims' });
      var acc = st.sel === AC, vo = acc ? { spec: {}, dev: null } : P.voice(st.sel), spec = vo.spec || {}, shown = acc ? [] : cfg.columnParams(st.sel), list = [], k;
      for (k in spec) if (has(spec, k) && isNum(spec[k].min) && shown.indexOf(k) < 0) list.push(k);
      if (trimLabel) trimLabel.textContent = acc ? 'ACCENT · the keys set the accent of every hit on a step' : ((cfg.trimTitle || 'VOICE TRIM') + ' · ' + abbr(st.sel) + (vo.dev ? '' : ' (no track)'));
      var tb = cfg.trimBox, n = list.length, per = tb.perRow || n, step = tb.perRow ? tb.w / tb.perRow : Math.min(tb.step, n > 1 ? tb.w / n : tb.step);
      list.forEach(function (p, i) {
        var col = tb.perRow ? i % per : i, row = tb.perRow ? Math.floor(i / per) : 0;
        var c = P.knob(trimG, { x: tb.x + step * (col + 0.5), y: tb.y + row * (tb.rowH || 0), r: tb.r || 11, voice: st.sel, param: p, label: abbr(st.sel) + ' ' + (TRIM[p] || p), kind: 'trim',
          style: tb.style || { skirt: '#9a9a96', edge: '#3a3a38', cap: null, ticks: 0, slot: true, pointer: '#2a2a28', pointerW: 2.2, shine: true },
          caption: TRIM[p] || p, captionY: tb.captionY || 26, captionSize: tb.captionSize || 9.5 });
        c.g.setAttribute('class', c.g.getAttribute('class') + ' pn-trim');
        c.capEl = c.g.lastChild; c.capEl.setAttribute('fill', cfg.trimInk);
        trimCtl.push(c);
        if (!vo.dev) c.g.setAttribute('opacity', '0.4');
      });
    }
    api.trimTitle = function (parent, x, y, a) { trimLabel = P.text(parent, x, y, '', a); };
    api.buildTrimsInto = function (layer) { cfg.trimLayer = layer; buildTrims(); };

    // ---- step keys
    var keys = [];
    api.key = function (k) { keys.push(k); };
    function cellsSig(vw, cells) { return (!vw ? 'none' : vw.si + ':' + vw.variant + ':' + vw.bar) + ':' + (cells || []).map(function (c) { return !c ? '.' : c.acc ? 'X' : 'x'; }).join(''); }
    api.stepInfo = null;
    api.clickKey = function (i, e) {
      if (!P.canEdit() || !present(st.sel)) return;
      var shift = !!(e && e.shiftKey);
      if (st.sel === AC) {                                   // the accent row: every hit on step i
        var vs = views(), on = !accentAt(i, vs), list = [];
        vs.forEach(function (vw) { var c = vw.cells[i]; if (c && !!c.acc !== on) list.push([vw, i, on ? { acc: true, vel: 1 } : { acc: null, vel: DEFAULT_VEL }]); });
        write(list);
        return;
      }
      var vw = view(st.sel);
      if (!bank() && (!vw || !vw.variant)) {                 // song: the section does not play the voice yet (makes it play)
        P.editStep(st.sel, i, shift); st.cellsSig = ''; return;
      }
      if (!vw) return;
      var cell = vw.cells[i], patch;
      if (shift) patch = (cell && cell.acc) ? { acc: null, vel: DEFAULT_VEL } : { acc: true, vel: 1 };
      else patch = cell ? null : (accentAt(i) ? { acc: true, vel: 1 } : { vel: DEFAULT_VEL });
      write([[vw, i, patch]]);
    };
    // clear the selected voice (AC: every accent) in what the keys edit
    api.clearVoice = function () {
      var list = [];
      if (st.sel === AC) views().forEach(function (vw) { vw.cells.forEach(function (c, i) { if (c && c.acc) list.push([vw, i, { acc: null, vel: DEFAULT_VEL }]); }); });
      else { var vw = view(st.sel); if (vw && vw.variant) vw.cells.forEach(function (c, i) { if (c) list.push([vw, i, null]); }); }
      return write(list);
    };
    // clear every kit voice in what the keys edit (the variation being edited)
    api.clearPattern = function () {
      var list = [];
      views().forEach(function (vw) { vw.cells.forEach(function (c, i) { if (c) list.push([vw, i, null]); }); });
      return write(list);
    };
    // copy the slot's A onto its B, every kit voice (page bank only)
    api.copyAB = function () {
      if (!bank() || !P.canEdit()) return false;
      var s = Math.max(0, api.slot()), a = LET.charAt(s * 2), b = LET.charAt(s * 2 + 1), d = D(), list = [];
      kit().forEach(function (k) {
        var tr = findTrack(d, k.name), va = tr.variants[a], vb = tr.variants[b], i;
        for (i = 0; i < STEPS; i++) {
          var ca = va ? (va.cells[i] || null) : null, cb = vb ? (vb.cells[i] || null) : null;
          if (JSON.stringify(ca) !== JSON.stringify(cb)) list.push([{ track: k.name, variant: b, bar: 0, section: null }, i, { replace: ca }]);
        }
      });
      return write(list);
    };
    api.canCopy = function () { return !!bank() && P.canEdit(); };
    // pattern slot k (0..7): every kit track plays the slot's variants (made empty when missing): one undo entry
    api.selectSlot = function (k) {
      if (!P.canEdit() || k < 0 || k >= SLOTS) return false;
      var ed = safe(function () { return host.editor(); }, null), b = bank(), cur = curSection(); if (!ed || (!b && !cur)) return false;
      var vi = api.mode() === 'B' ? 1 : 0, ks = kit(); if (!ks.length) return false;
      var run = function (e) {
        ks.forEach(function (t) {
          var tr = e.track(t.name); if (!tr) return;
          [0, 1].forEach(function (j) { var L = LET.charAt(k * 2 + j); if (!tr.variants[L] && isFn(e.setVariantBars)) e.setVariantBars(t.name, L, 1, 'empty'); });
          if (b) { e.setPlay('A', t.name, LET.charAt(k * 2)); e.setPlay('B', t.name, LET.charAt(k * 2 + 1)); }
          else e.setPlay(cur.name, t.name, LET.charAt(k * 2 + vi));
        });
        return true;
      };
      if (isFn(ed.group)) ed.group(run); else run(ed);
      safe(function () { host.commit(); });
      st.cellsSig = '';
      return true;
    };
    // play mode: A, B or A then B ('AB'). Page bank: the transport's loop (switched at the section's end while playing).
    // Song: A and B make the current section play the slot's A or B variants (one undo entry); AB is not available.
    api.canMode = function (m) { return m === 'AB' ? !!bank() : (bank() ? true : P.canEdit()); };
    api.setMode = function (m) {
      if (MODES.indexOf(m) < 0 || !api.canMode(m)) return false;
      if (!bank()) {
        var cur = curSection(), s = Math.max(0, api.slot()), L = LET.charAt(s * 2 + (m === 'B' ? 1 : 0)), ed = host.editor(), ks = kit();
        var run = function (e) {
          ks.forEach(function (t) { var tr = e.track(t.name); if (tr && !tr.variants[L] && isFn(e.setVariantBars)) e.setVariantBars(t.name, L, 1, 'empty'); e.setPlay(cur.name, t.name, L); });
          return true;
        };
        if (isFn(ed.group)) ed.group(run); else run(ed);
        safe(function () { host.commit(); });
        st.cellsSig = '';
        return true;
      }
      st.mode = m; st.pending = null; st.cellsSig = '';
      applyMode();
      return true;
    };
    function applyMode() {
      var tr = host.transport || {}, m = api.mode();
      if (!isFn(tr.loop)) return;
      if (!playingNow()) {
        safe(function () { tr.loop(m === 'AB' ? null : m); });
        if (isFn(tr.jump)) safe(function () { tr.jump(m === 'B' ? 'B' : 'A'); });
        return;
      }
      if (m === 'AB') { safe(function () { tr.loop(null); }); return; }
      if (pos().sectionName === m) safe(function () { tr.loop(m); });
      else { safe(function () { tr.loop(null); }); st.pending = m; }        // finish this bar, then stay in the other
    }
    // the pending loop is set when the other section starts (the Host's 'section' event), or by update() when the frame sees it
    function settle(e) { if (st.pending && e && e.name === st.pending) { var m2 = st.pending; st.pending = null; safe(function () { host.transport.loop(m2); }); } }
    if (isFn(host.on)) { safe(function () { host.on('section', settle); }); P.onDispose(function () { if (isFn(host.off)) safe(function () { host.off('section', settle); }); }); }

    // ---- mute (the engine's track mute: not in the document, no undo entry)
    function tracksOf(type) { return kit().filter(function (k) { return k.type === type; }).map(function (k) { return k.name; }); }
    api.muted = function (type) { var n = tracksOf(type); return n.length > 0 && n.every(function (t) { return !!safe(function () { return host.getParam(t + '.mute'); }, false); }); };
    api.toggleMute = function (type) {
      if (type === AC || !isFn(host.mute)) return false;
      var on = !api.muted(type);
      tracksOf(type).forEach(function (t) { safe(function () { host.mute(t, on); }); });
      return true;
    };
    // shuffle: the document's swing (0..1, odd steps late by swing * a third of a step), six positions like the hardware's
    api.swing = function () {
      return { min: 0, max: 1, unit: '', path: 'swing',
        get: function () { var s = safe(function () { return host.getParam('swing'); }, undefined); return isNum(s) ? s : 0; },
        set: isFn(host.setParam) ? function (v) { host.setParam('swing', Math.round(v * 100) / 100); } : null,
        hold: isFn(host.hold) ? function () { host.hold('swing'); } : null,
        home: safe(function () { var d = P.homeDoc(); return d && isNum(d.swing) ? d.swing : 0; }, 0) };
    };

    api.update = function () {
      var selType = st.sel === AC ? '' : safe(function () { var vo = P.voice(st.sel); return vo.dev ? String(vo.dev.type) : ''; }, '');
      if (selType !== st.selType) { var first = st.selType === undefined; st.selType = selType; if (!first) buildTrims(); }   // a voice source switch changes the trims
      var acc = st.sel === AC, fresh = (P.state.frame % 4 === 0 || st.cellsSig === '');
      var vw = fresh ? view(st.sel) : st.vw, cells = fresh ? (acc ? api.accentRow() : (vw ? vw.cells : null)) : st.cells;
      st.vw = vw; st.cells = cells;
      var b = !!bank(), slot = api.slot(), mode = api.mode(), ev = api.editVar();
      var sig = cellsSig(vw, cells) + '|' + st.sel + '|' + P.canEdit() + '|' + present(st.sel) + '|' + b + slot + mode + ev;
      if (sig !== st.cellsSig) {
        st.cellsSig = sig;
        var editable = P.canEdit() && present(st.sel);
        keys.forEach(function (k, i) { k.set(cells ? cells[i] : null, editable, acc); });
        if (api.stepInfo) {
          var t = abbr(st.sel) + ' · ' + vname(st.sel) + '  —  ';
          if (!present(st.sel)) t += 'no track: press + to add';
          else if (b) t += 'pattern ' + (slot + 1) + ' ' + ev + '  ·  play ' + MODE_LABEL[mode] + (acc ? '  ·  accent row' : '');
          else if (acc) t += 'accent row' + (curSection() ? '  ·  section ' + curSection().name : '');
          else if (!vw) t += P.canEdit() ? '' : 'step editing is in the main window';
          else t += 'section ' + vw.section + (vw.variant ? '  ·  pattern ' + (slot >= 0 ? (slot + 1) + ' ' + mode : vw.variant) + (vw.bars > 1 ? '  ·  bar ' + (vw.bar + 1) + '/' + vw.bars : '') : '  ·  not playing here yet');
          api.stepInfo.textContent = t;
        }
        api.onBank.forEach(function (f) { safe(function () { f(); }); });
      }
      var playing = playingNow();
      var step = -1;
      if (playing) { var p = pos(); step = p && isNum(p.step) ? p.step % STEPS : -1; }
      if (step !== st.lastStep) { keys.forEach(function (k, i) { k.cursor(i === step); }); st.lastStep = step; }
      if (playing !== st.playing) { st.playing = playing; if (api.onPlaying) api.onPlaying(playing); }
      if (st.pending && playing && pos().sectionName === st.pending) { var m2 = st.pending; st.pending = null; safe(function () { host.transport.loop(m2); }); }
    };
    api.onBank = [];
    api.transport = function () {
      var tr = host.transport || {};
      if (bank() && !tr.playing) applyMode();
      if (isFn(tr.toggle)) safe(function () { tr.toggle(); });
      else if (tr.playing && isFn(tr.stop)) safe(function () { tr.stop(); });
      else if (isFn(tr.play)) safe(function () { tr.play(); });
    };
    api.canTransport = function () { var tr = host.transport || {}; return isFn(tr.toggle) || isFn(tr.play); };
    api.tempo = function () {
      return { min: cfg.tempo[0], max: cfg.tempo[1], unit: 'BPM', path: 'bpm',
        get: function () { var b = safe(function () { return host.getParam('bpm'); }, undefined); if (!isNum(b)) b = safe(function () { return host.bpm(); }, 120); return b; },
        set: isFn(host.setParam) ? function (v) { host.setParam('bpm', Math.round(v * 10) / 10); } : null,
        hold: isFn(host.hold) ? function () { host.hold('bpm'); } : null,
        home: safe(function () { var d = P.homeDoc(); return d && isNum(d.bpm) ? d.bpm : undefined; }, undefined) };
    };
    return api;
  }

  // a dimmed-voice "+" button; o: {x, y, type, w}
  function addButton(P, parent, x, y, type, M, w) {
    var b = P.button(parent, { x: x - (w || 44) / 2, y: y, w: w || 44, h: 18, rx: 9, label: '+ ' + abbr(type), size: 10, fill: '#ff5fa2', ink: '#16060d', stroke: '#16060d',
      cls: 'pn-add', aria: 'Add a ' + vname(type) + ' track (' + type + ')',
      onClick: function () { var n = P.addVoice(type); if (n) M.select(type); } });
    return b;
  }

  // the pattern bank's buttons: slots 1..8, A / B / A then B, clear voice, clear pattern, copy A to B.
  // o: {slots: {x, y, w, h, gap}, modes: {x, y, w, h, gap}, tools: [{x, y, w, h}] (clear voice, clear pattern, copy), size, C: colours}
  function bankButtons(P, M, parent, o) {
    var C = o.C, slotB = [], modeB = {}, tools = {};
    function paintBtn(b, on, dis) {
      b.rect.setAttribute('fill', on ? C.on : C.btn);
      if (b.txt) b.txt.setAttribute('fill', on ? C.onInk : C.btnInk);
      b.g.setAttribute('aria-checked', on ? 'true' : 'false');
      b.setDisabled(dis);
    }
    for (var k = 0; k < SLOTS; k++) (function (k) {
      var s = o.slots, b = P.button(parent, { x: s.x + k * (s.w + s.gap), y: s.y, w: s.w, h: s.h, rx: 3, label: String(k + 1), size: o.size || 12, fill: C.btn, ink: C.btnInk, stroke: C.edge,
        role: 'radio', cls: 'pn-slot', aria: 'Pattern ' + (k + 1), onClick: function () { M.selectSlot(k); } });
      slotB.push(b);
    })(k);
    MODES.forEach(function (m, i) {
      var s = o.modes, b = P.button(parent, { x: s.x + i * (s.w + s.gap), y: s.y, w: s.w, h: s.h, rx: 3, label: MODE_LABEL[m], size: o.size || 12, fill: C.btn, ink: C.btnInk, stroke: C.edge,
        role: 'radio', cls: 'pn-mode', aria: m === 'AB' ? 'Play A then B' : 'Variation ' + m, onClick: function () { M.setMode(m); } });
      modeB[m] = b;
    });
    [['clearVoice', 'CLR VOICE', 'Clear the selected voice'], ['clearPattern', 'CLR PTN', 'Clear the pattern (this variation, every voice)'], ['copyAB', 'COPY A▸B', 'Copy variation A onto B']].forEach(function (t, i) {
      var g = o.tools[i]; if (!g) return;
      tools[t[0]] = P.button(parent, { x: g.x, y: g.y, w: g.w, h: g.h, rx: 3, label: t[1], size: o.toolSize || 11, fill: C.tool || C.btn, ink: C.toolInk || C.btnInk, stroke: C.edge,
        cls: 'pn-tool', aria: t[2], onClick: function () { M[t[0]](); } });
    });
    var last = '';
    function upd() {
      var slot = M.slot(), mode = M.mode(), ed = P.canEdit(), sig = slot + mode + ed + M.bank() + M.present(M.st.sel);
      if (sig === last) return;
      last = sig;
      slotB.forEach(function (b, k) { paintBtn(b, k === slot, !ed); });
      MODES.forEach(function (m) { paintBtn(modeB[m], m === mode && (M.bank() || m !== 'AB'), !M.canMode(m)); });
      if (tools.clearVoice) tools.clearVoice.setDisabled(!ed || !M.present(M.st.sel));
      if (tools.clearPattern) tools.clearPattern.setDisabled(!ed);
      if (tools.copyAB) tools.copyAB.setDisabled(!M.canCopy());
    }
    M.onBank.push(upd);
    P.onUpdate(upd);
    return { slots: slotB, modes: modeB, tools: tools, update: upd };
  }

  // a mute button for one voice; o: {x, y, w, h, type() -> voice type, C}
  function muteButton(P, M, parent, o) {
    var C = o.C, b = P.button(parent, { x: o.x, y: o.y, w: o.w, h: o.h, rx: 2, label: o.label || 'MUTE', size: o.size || 8.5, fill: C.btn, ink: C.btnInk, stroke: C.edge,
      cls: 'pn-mute', aria: 'Mute', onClick: function () { M.toggleMute(o.type()); } });
    var led = P.el('circle', { cx: o.led === false ? -99 : Math.min(10, o.w * 0.12), cy: o.h / 2, r: 2.6, fill: C.ledOff }, b.g);
    var last = '';
    P.onUpdate(function () {
      var t = o.type(), on = M.muted(t), pres = t !== AC && M.present(t), sig = t + on + pres;
      if (sig === last) return;
      last = sig;
      b.g.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.g.setAttribute('aria-label', 'Mute ' + (t === AC ? 'accent' : vname(t)) + (on ? ' (muted)' : ''));
      b.rect.setAttribute('fill', on ? C.mute : C.btn);
      if (b.txt) b.txt.setAttribute('fill', on ? C.onInk : C.btnInk);
      led.setAttribute('fill', on ? C.led : C.ledOff);
      b.setDisabled(!pres);
    });
    return b;
  }

  // ------------------------------------------------------------------ portrait arrangement (phones), both machines
  // o: {model, grid: [AC, voices...], C: colours, swing: bool, tempoRange, W, H}
  function portraitMachine(P, M, o) {
    var svg = P.svg, C = o.C, W = 560, X0 = 24, IW = 512;
    P.el('rect', { x: 0, y: 0, width: W, height: P.H, rx: 14, fill: C.bg }, svg);
    P.text(svg, X0, 42, o.model, { 'text-anchor': 'start', fill: C.ink, 'font-size': 28, 'font-weight': 800, 'font-style': 'italic' });
    P.brand(svg, X0 + IW, 40, { anchor: 'end', fill: C.brand, ink: C.ink, size: 18 });
    // instrument grid: tap selects; a red lamp = muted; dim = no track
    var cols = 6, cw = (IW - (cols - 1) * 4) / cols, ch = 42, gy = 62 + (o.headH || 0), cells = [];
    if (o.head) o.head(svg, X0, 62, IW);
    o.grid.forEach(function (t, i) {
      var x = X0 + (i % cols) * (cw + 4), y = gy + Math.floor(i / cols) * (ch + 6);
      var b = P.button(svg, { x: x, y: y, w: cw, h: ch, rx: 4, label: t === AC ? 'AC' : abbr(t), size: 15, fill: C.btn, ink: C.btnInk, stroke: C.edge,
        role: 'radio', cls: 'pn-inst', aria: 'Select ' + (t === AC ? 'accent' : vname(t)), onClick: function () { M.select(t); } });
      b.lamp = P.el('circle', { cx: cw - 8, cy: 8, r: 3.4, fill: 'none' }, b.g);
      cells.push({ t: t, b: b });
    });
    var rows = Math.ceil(o.grid.length / cols), Y = gy + rows * (ch + 6) + 6;
    // mute and add for the selected voice, info line
    var mute = muteButton(P, M, svg, { x: X0, y: Y, w: 120, h: 40, size: 13, label: 'MUTE', C: C, type: function () { return M.st.sel; } });
    var addB = P.button(svg, { x: X0 + 132, y: Y, w: 120, h: 40, rx: 4, label: '+ ADD', size: 13, fill: '#ff5fa2', ink: '#16060d', stroke: '#16060d', cls: 'pn-add',
      aria: 'Add a track for the selected voice', onClick: function () { var t = M.st.sel; if (t !== AC && P.addVoice(t)) M.select(t); } });
    // knobs of the selected voice: every spec param
    var KY = Y + 56;
    var kl = P.g(svg, { 'class': 'pn-trimrow' });
    M.trimTitle(kl, X0, KY + 8, { 'text-anchor': 'start', fill: C.ink, 'font-size': 13, 'font-weight': 700, 'letter-spacing': 1 });
    var TY = KY + 252;
    // tempo, shuffle, start / stop
    var tempo = P.knob(svg, { x: X0 + 34, y: TY + 44, r: 28, label: 'Tempo', value: M.tempo(), kind: 'tempo', caption: 'TEMPO', captionSize: 12,
      style: { skirt: C.knob, cap: C.knobTop, capR: 0.7, pointer: C.pointer, pointerW: 3, ticks: 15, tick: C.ink, label: C.ink } });
    P.el('rect', { x: X0 + 76, y: TY + 22, width: 104, height: 44, rx: 3, fill: '#1a0606', stroke: '#111', 'stroke-width': 2 }, svg);
    var bpmTxt = P.text(svg, X0 + 128, TY + 54, '', { fill: '#ff3b22', 'font-size': 26, 'font-family': 'ui-monospace,Menlo,Consolas,monospace', 'font-weight': 700, 'class': 'pn-bpm' });
    if (o.swing) P.knob(svg, { x: X0 + 236, y: TY + 44, r: 24, label: 'Shuffle', value: M.swing(), kind: 'swing', step: 0.2, caption: 'SHUFFLE', captionSize: 12,
      format: function (v) { return String(Math.round(v * 5) + 1); }, style: { skirt: C.knob, cap: C.knobTop, capR: 0.7, pointer: C.pointer, pointerW: 3, ticks: 6, tick: C.ink, label: C.ink } });
    var ss = P.button(svg, { x: X0 + 300, y: TY + 12, w: IW - 300, h: 64, rx: 4, label: 'START / STOP', size: 16, fill: C.key0, ink: '#1a1a1a', aria: 'Start or stop the song',
      onClick: function () { M.transport(); } });
    var ssLed = P.el('circle', { cx: 16, cy: 16, r: 5, fill: C.ledOff }, ss.g);
    ss.setDisabled(!M.canTransport());
    M.onPlaying = function (on) { ssLed.setAttribute('fill', on ? C.led : C.ledOff); };
    // info line and the sixteen keys in two rows of eight
    var IY = TY + 92;
    P.el('rect', { x: X0, y: IY, width: IW, height: 30, rx: 3, fill: C.info }, svg);
    M.stepInfo = P.text(svg, X0 + 10, IY + 20, '', { 'text-anchor': 'start', fill: C.infoInk, 'font-size': 13, 'font-weight': 600, 'class': 'pn-info' });
    var KY2 = IY + 42, kw = (IW - 7 * 4) / 8, kh = 78;
    for (var i = 0; i < STEPS; i++) (function (i) {
      var r = Math.floor(i / 8), x = X0 + (i % 8) * (kw + 4), y = KY2 + r * (kh + 12);
      var b = P.button(svg, { x: x, y: y, w: kw, h: kh, rx: 4, fill: C.keyFill(i), cls: 'pn-key', aria: 'Step ' + (i + 1), onClick: function (e) { M.clickKey(i, e); } });
      b.g.setAttribute('aria-pressed', 'false');
      var led = P.el('rect', { x: kw / 2 - 8, y: 9, width: 16, height: 8, rx: 1.5, fill: C.ledOff, stroke: 'rgba(0,0,0,.4)', 'stroke-width': 0.6 }, b.g);
      var acc = P.el('circle', { cx: kw / 2, cy: 28, r: 4, fill: 'none', stroke: '#6a675f', 'stroke-width': 1.2 }, b.g);
      P.text(b.g, kw / 2, kh - 12, String(i + 1), { fill: '#1a1a1a', 'font-size': 15, 'font-weight': 700, 'pointer-events': 'none' });
      var cur = P.el('rect', { x: x - 3, y: y - 3, width: kw + 6, height: kh + 6, rx: 6, fill: 'none', stroke: C.cursor, 'stroke-width': 3, display: 'none', 'pointer-events': 'none' }, svg);
      M.key({
        set: function (cell, editable, accRow) {
          led.setAttribute('fill', cell ? (accRow ? C.accLed : C.led) : C.ledOff);
          acc.setAttribute('fill', cell && cell.acc ? C.led : 'none');
          b.g.setAttribute('aria-pressed', cell ? 'true' : 'false');
          b.g.setAttribute('aria-label', 'Step ' + (i + 1) + (accRow ? (cell ? ', accent on' : ', accent off') : (cell ? (cell.acc ? ', on, accent' : ', on') : ', off')));
          b.setDisabled(!editable);
        },
        cursor: function (on) { cur.setAttribute('display', on ? 'inline' : 'none'); }
      });
    })(i);
    // the pattern bank
    var BY = KY2 + 2 * kh + 12 + 22, sw = (IW - 7 * 4) / 8;
    P.text(svg, X0, BY - 6, 'PATTERN', { 'text-anchor': 'start', fill: C.ink, 'font-size': 11, 'font-weight': 700, 'letter-spacing': 1 });
    bankButtons(P, M, svg, { C: C, size: 16, toolSize: 13,
      slots: { x: X0, y: BY, w: sw, h: 46, gap: 4 },
      modes: { x: X0, y: BY + 58, w: 72, h: 46, gap: 4 },
      tools: [{ x: X0 + 3 * 76 + 8, y: BY + 58, w: 128, h: 46 }, { x: X0 + 3 * 76 + 140, y: BY + 58, w: IW - (3 * 76 + 140), h: 46 }, { x: X0, y: BY + 116, w: 160, h: 46 }] });
    P.text(svg, X0 + 172, BY + 136, 'tap a key: step on / off', { 'text-anchor': 'start', fill: C.dim, 'font-size': 12 });
    P.text(svg, X0 + 172, BY + 154, 'AC selected: the keys set accents', { 'text-anchor': 'start', fill: C.dim, 'font-size': 12 });
    M.buildTrimsInto(kl);
    var sig = '';
    P.onUpdate(function () {
      var s = M.st.sel + '|' + o.grid.map(function (t) { return (t === AC || M.present(t) ? 1 : 0) + (t !== AC && M.muted(t) ? 'm' : ''); }).join('') + P.canEdit();
      if (s !== sig) {
        sig = s;
        cells.forEach(function (c) {
          var on = c.t === M.st.sel, pres = c.t === AC || M.present(c.t);
          c.b.rect.setAttribute('fill', on ? C.on : C.btn);
          c.b.txt.setAttribute('fill', on ? C.onInk : (pres ? C.btnInk : C.dim));
          c.b.g.setAttribute('aria-checked', on ? 'true' : 'false');
          c.b.lamp.setAttribute('fill', c.t !== AC && M.muted(c.t) ? C.led : 'none');
        });
        var absent = M.st.sel !== AC && !M.present(M.st.sel);
        addB.g.setAttribute('display', absent ? 'inline' : 'none');
        addB.setDisabled(!absent || !P.canEdit());
        mute.g.setAttribute('display', M.st.sel === AC ? 'none' : 'inline');
      }
      M.update();
      var b = tempo.v, t = isNum(b) ? String(Math.round(b)) : '--';
      if (bpmTxt.textContent !== t) bpmTxt.textContent = t;
    });
    return {};
  }
  // portrait trim grid: six knobs a row (the most a voice has is 11)
  function portraitTrims(KY, C) {
    return { x: 24, y: KY + 58, w: 512, perRow: 6, rowH: 92, r: 19, captionY: 36, captionSize: 11,
      style: { skirt: C.knob, cap: C.knobTop, capR: 0.72, pointer: C.pointer, pointerW: 2.6, ticks: 11, tick: C.ink, edge: '#000' } };
  }
  // the portrait's heights: grid rows of 48, then 6 + 56 + 252 + 92 + 42 + two key rows (90 + 78) + 34 + 58 + 46 + 70
  function portraitH(n) { return 62 + Math.ceil(n / 6) * 48 + 6 + 56 + 252 + 92 + 42 + 90 + 78 + 34 + 58 + 46 + 70 + 12; }

  // ------------------------------------------------------------------ RC-808
  var COL808 = [
    { id: 'AC', voices: [], knobs: [] },
    { id: 'BD', voices: ['bd808'], knobs: [['LEVEL', 'level'], ['TONE', 'tone'], ['DECAY', 'decay']] },
    { id: 'SD', voices: ['sd808'], knobs: [['LEVEL', 'level'], ['TONE', 'tone'], ['SNAPPY', 'snappy']] },
    { id: 'LT', voices: ['lt808', 'lc808'], knobs: [['LEVEL', 'level'], ['TUNING', 'tune']] },
    { id: 'MT', voices: ['mt808', 'mc808'], knobs: [['LEVEL', 'level'], ['TUNING', 'tune']] },
    { id: 'HT', voices: ['ht808', 'hc808'], knobs: [['LEVEL', 'level'], ['TUNING', 'tune']] },
    { id: 'RS', voices: ['rs808', 'cl808'], knobs: [['LEVEL', 'level']] },
    { id: 'CP', voices: ['cp808', 'ma808'], knobs: [['LEVEL', 'level']] },
    { id: 'CB', voices: ['cb808'], knobs: [['LEVEL', 'level']] },
    { id: 'CY', voices: ['cy808'], knobs: [['LEVEL', 'level'], ['TONE', 'tone'], ['DECAY', 'decay']] },
    { id: 'OH', voices: ['oh808'], knobs: [['LEVEL', 'level'], null, ['DECAY', 'decay']] },
    { id: 'CH', voices: ['ch808'], knobs: [['LEVEL', 'level']] }
  ];
  var C808 = { face: '#1d1d1f', case: '#0c0c0d', line: '#e8e4d8', legend: '#ece8dc', tile: '#d8d4c8', tileInk: '#141414', lower: '#c9c7bf', lowerInk: '#1e1e1e',
    keys: ['#d8382c', '#ee8a1e', '#efd033', '#ebe5d2'], led: '#ff3b22', ledOff: '#3a1712', capLevel: '#e6672f', capTone: '#ece6d4', capDecay: '#f1c93a' };
  var GRID808 = [AC, 'bd808', 'sd808', 'lt808', 'mt808', 'ht808', 'rs808', 'cp808', 'cb808', 'cy808', 'oh808', 'ch808', 'lc808', 'mc808', 'hc808', 'cl808', 'ma808'];
  var GRID909 = [AC].concat(V909);
  var P808 = { bg: '#1d1d1f', ink: '#ece8dc', brand: '#ff5fa2', btn: '#2c2c2e', btnInk: '#ece8dc', edge: '#000', on: '#ff8a3a', onInk: '#1a0d04', dim: '#8a877e',
    mute: '#b8281c', led: '#ff3b22', ledOff: '#3a1712', accLed: '#ffd23a', knob: '#141414', knobTop: '#e6672f', pointer: '#111', info: '#efece4', infoInk: '#1e1e1e',
    key0: '#e8e5dc', cursor: '#ffffff', tool: '#c9c7bf', toolInk: '#1e1e1e', keyFill: function (i) { return C808.keys[Math.floor(i / 4)]; } };

  Panels.define('rc808', {
    label: 'RC-808 rhythm machine', size: { w: 1200, h: 760 }, win: { w: 1080 },
    page: { tempo: true },                          // its TEMPO knob: the solo page's bar has no second tempo field
    layouts: { landscape: { w: 1200, h: 760 }, portrait: { w: 560, h: portraitH(GRID808.length) } },
    match: function (d) { return d.kind === 'instrument' && V808.indexOf(d.type) >= 0; },
    build: function (P) {
      var svg = P.svg, C = C808;
      if (P.layout === 'portrait') {
        var Mp = machine(P, { voices: V808, tempo: [40, 300], trimInk: P808.ink, columnParams: function () { return []; }, trimTitle: 'VOICE', trimLayer: null,
          trimBox: portraitTrims(62 + Math.ceil(GRID808.length / 6) * 48 + 6 + 56, P808) });
        return portraitMachine(P, Mp, { model: 'RC-808', grid: GRID808, C: P808, swing: false });
      }
      var colX0 = 236, colW = 78, ROW = [112, 200, 288];
      var colOf = { AC: 0 }, pairSel = {};
      COL808.forEach(function (col, i) { col.voices.forEach(function (v) { colOf[v] = i; }); });
      var M = machine(P, {
        voices: V808, tempo: [40, 300], trimInk: '#e3dfd3',
        columnParams: function (t) { var col = COL808[colOf[t]]; return col ? col.knobs.filter(Boolean).map(function (k) { return k[1]; }) : []; },
        trimLayer: null, trimBox: { x: 236, y: 446, w: 640, step: 80 }
      });
      // pairs: show the selected voice if it is in the pair, else the one that has a track, else the first
      COL808.forEach(function (col) {
        if (col.voices.length < 2) return;
        var s = col.voices.indexOf(M.st.sel);
        if (s < 0) s = (!M.present(col.voices[0]) && M.present(col.voices[1])) ? 1 : 0;
        pairSel[col.id] = s;
      });

      // ---- case and face
      P.el('rect', { x: 0, y: 0, width: 1200, height: 760, rx: 14, fill: C.case }, svg);
      P.el('rect', { x: 8, y: 6, width: 1184, height: 16, rx: 6, fill: '#3a3a3c' }, svg);                 // top rail
      for (var sx = 60; sx < 1200; sx += 270) P.el('circle', { cx: sx, cy: 14, r: 3.2, fill: '#8a8a8a' }, svg);
      P.el('rect', { x: 18, y: 30, width: 1164, height: 446, rx: 4, fill: C.face, stroke: '#000', 'stroke-width': 1 }, svg);
      // the ReCut logo top left over the select; model name in the strip below the voices
      P.brand(svg, 30, 62, { anchor: 'start', fill: '#ff5fa2', ink: '#ece8dc', size: 19 });

      // ---- left block: instrument select, tempo
      var lb = P.g(svg, { 'class': 'pn-left' });
      P.el('rect', { x: 30, y: 80, width: 192, height: 384, rx: 3, fill: 'none', stroke: C.line, 'stroke-width': 1, opacity: 0.6 }, lb);
      P.text(lb, 126, 98, 'INSTRUMENT SELECT', { fill: C.legend, 'font-size': 10, 'font-weight': 700, 'letter-spacing': 1 });
      var SEL = ['AC', 'BD', 'SD', 'LT', 'MT', 'HT', 'RS', 'CP', 'CB', 'CY', 'OH', 'CH'];
      var scx = 126, scy = 178, selLbl = [];
      var selArc = function (i) { return 140 + i * (260 / (SEL.length - 1)); };
      var rot = P.g(lb, { 'class': 'pn-ctl pn-rotary', role: 'slider', tabindex: 0, 'aria-label': 'Instrument select', 'aria-valuemin': 0, 'aria-valuemax': SEL.length - 1 });
      P.el('circle', { 'class': 'pn-focus', cx: scx, cy: scy, r: 34 }, rot);
      P.el('circle', { cx: scx, cy: scy + 2, r: 29, fill: 'rgba(0,0,0,.5)' }, rot);
      P.el('circle', { cx: scx, cy: scy, r: 28, fill: '#1a1a1a', stroke: '#000' }, rot);
      P.el('circle', { cx: scx, cy: scy, r: 20, fill: '#e9e3d1' }, rot);
      var rptr = P.el('line', { stroke: '#151515', 'stroke-width': 3, 'stroke-linecap': 'round' }, rot);
      SEL.forEach(function (s, i) {
        var a = selArc(i), q = pt(scx, scy, 50, a), dot = pt(scx, scy, 34, a);
        P.el('circle', { cx: f2(dot[0]), cy: f2(dot[1]), r: 1.6, fill: C.legend }, lb);
        var t = P.text(lb, q[0], q[1] + 4, s, { fill: C.legend, 'font-size': 10.5, 'font-weight': 700, 'class': 'pn-sel', cursor: 'pointer' });
        P.listen(t, 'click', function () { selCol(i); });
        selLbl.push(t);
      });
      function colVoice(ci) { var col = COL808[ci]; if (!col.voices.length) return AC; return col.voices.length > 1 ? col.voices[pairSel[col.id] || 0] : col.voices[0]; }
      function selCol(ci) { var v = colVoice(ci); if (v) M.select(v); }
      function selIndex() { return colOf[M.st.sel] || 0; }
      function paintSel() {
        var i = selIndex(), a = selArc(i), q0 = pt(scx, scy, 4, a), q1 = pt(scx, scy, 26, a);
        rptr.setAttribute('x1', f2(q0[0])); rptr.setAttribute('y1', f2(q0[1])); rptr.setAttribute('x2', f2(q1[0])); rptr.setAttribute('y2', f2(q1[1]));
        selLbl.forEach(function (t, k) { t.setAttribute('fill', k === i ? '#ff8a3a' : C.legend); });
        rot.setAttribute('aria-valuenow', i); rot.setAttribute('aria-valuetext', SEL[i] + ' ' + vname(M.st.sel));
      }
      P.listen(rot, 'keydown', function (e) {
        var i = selIndex(), n = i;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') n = i + 1; else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') n = i - 1;
        else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = SEL.length - 1; else return;
        if (e.preventDefault) e.preventDefault();
        selCol(clamp(n, 0, SEL.length - 1));
      });
      var rdrag = null;
      P.listen(rot, 'pointerdown', function (e) { rdrag = { y: e.clientY, i: selIndex() }; safe(function () { rot.focus(); rot.setPointerCapture(e.pointerId); }); });
      P.listen(rot, 'pointermove', function (e) { if (!rdrag) return; var n = clamp(rdrag.i + Math.round((rdrag.y - e.clientY) / 14), 0, SEL.length - 1); if (n !== selIndex()) selCol(n); });
      P.listen(rot, 'pointerup', function () { rdrag = null; });
      P.listen(rot, 'pointercancel', function () { rdrag = null; });

      P.text(lb, 126, 272, 'TEMPO', { fill: C.legend, 'font-size': 11, 'font-weight': 700, 'letter-spacing': 2 });
      var tempo = P.knob(lb, { x: 126, y: 338, r: 40, label: 'Tempo', value: M.tempo(), kind: 'tempo',
        style: { skirt: '#151515', cap: '#d9d4c4', capR: 0.62, pointer: '#141414', pointerW: 3.4, ticks: 21, tick: C.legend } });
      P.el('rect', { x: 86, y: 404, width: 80, height: 26, rx: 3, fill: '#120404', stroke: '#444' }, lb);
      var bpmTxt = P.text(lb, 126, 423, '', { fill: '#ff3b22', 'font-size': 17, 'font-family': 'ui-monospace,Menlo,Consolas,monospace', 'font-weight': 700, 'class': 'pn-bpm' });
      P.text(lb, 126, 448, 'BPM', { fill: C.legend, 'font-size': 9, 'letter-spacing': 2 });

      // ---- voice columns
      var colG = P.g(svg, { 'class': 'pn-cols' });
      P.el('line', { x1: colX0, y1: 80, x2: colX0 + colW * 12, y2: 80, stroke: C.line, 'stroke-width': 1.2 }, colG);
      var colState = [];
      var MC = { btn: '#2c2c2e', btnInk: '#ece8dc', edge: '#000', mute: '#b8281c', onInk: '#ffffff', led: C.led, ledOff: C.ledOff };
      COL808.forEach(function (col, ci) {
        var x = colX0 + colW * ci, cx = x + colW / 2, g = P.g(colG, { 'class': 'pn-col', 'data-col': col.id });
        P.el('line', { x1: x, y1: 80, x2: x, y2: 400, stroke: C.line, 'stroke-width': 1, opacity: 0.7 }, g);
        if (ci === 11) P.el('line', { x1: x + colW, y1: 80, x2: x + colW, y2: 400, stroke: C.line, 'stroke-width': 1, opacity: 0.7 }, g);
        var hi = P.el('rect', { x: x + 2, y: 82, width: colW - 4, height: 316, rx: 2, fill: 'rgba(255,138,58,.10)', stroke: '#ff8a3a', 'stroke-width': 1.2, display: 'none' }, g);
        var cs = { col: col, g: g, hi: hi, groups: [], tiles: [], adds: [] };
        if (!col.voices.length) {                 // accent: the engine's accent ratios are fixed (drums.js), so no knob
          P.text(g, cx, 102, 'ACCENT', { fill: C.legend, 'font-size': 10.5, 'font-weight': 700 });
          P.text(g, cx, 200, 'select AC:', { fill: '#a8a59c', 'font-size': 9.5 });
          P.text(g, cx, 213, 'keys = accent', { fill: '#a8a59c', 'font-size': 9.5 });
          var acTile = P.g(g, { 'class': 'pn-tile', cursor: 'pointer' });
          P.el('rect', { x: x + 6, y: 372, width: colW - 12, height: 24, rx: 2, fill: C.tile }, acTile);
          capsText(P, acTile, cx, 389, 'ACcent', { fill: C.tileInk });
          P.listen(acTile, 'click', function () { M.select(AC); });
          colState.push(cs); return;
        }
        // per-column mute (the voice the column shows)
        muteButton(P, M, g, { x: x + 8, y: 38, w: colW - 16, h: 17, C: MC, type: function () { return colVoice(ci); } });
        col.voices.forEach(function (v, vi) {
          var vg = P.g(g, { 'class': 'pn-voice', 'data-voice': v });
          col.knobs.forEach(function (k, ri) {
            if (!k) return;
            var cap = ri === 0 ? C.capLevel : ri === 1 ? C.capTone : C.capDecay;
            P.knob(vg, { x: cx, y: ROW[ri], r: 17, voice: v, param: k[1], label: col.id + ' ' + k[0].toLowerCase() + ' (' + v + ')', caption: k[0],
              style: { skirt: '#141414', cap: cap, pointer: '#111', ticks: 11, tick: C.legend, label: C.legend } });
          });
          var tile = P.g(g, { 'class': 'pn-tile', cursor: 'pointer' });
          P.el('rect', { x: x + 6, y: 372, width: colW - 12, height: 24, rx: 2, fill: C.tile }, tile);
          capsText(P, tile, cx, 389, vname(v), { fill: C.tileInk });
          P.listen(tile, 'click', function () { M.select(v); });
          var add = addButton(P, g, cx, 236, v, M, 52);
          cs.groups.push(vg); cs.tiles.push(tile); cs.adds.push(add);
        });
        if (col.voices.length > 1) {
          P.text(g, cx - 20, 326, abbr(col.voices[0]), { fill: C.legend, 'font-size': 9 });
          P.text(g, cx - 20, 352, abbr(col.voices[1]), { fill: C.legend, 'font-size': 9 });
          P.slide(g, { x: cx + 4, y: 339, aria: vname(col.voices[0]) + ' / ' + vname(col.voices[1]) + ' switch', labels: [col.voices[0], col.voices[1]],
            get: function () { return pairSel[col.id] || 0; }, set: function (i) { pairSel[col.id] = i; M.select(col.voices[i]); cs.sig = ''; } });
        }
        colState.push(cs);
      });

      // ---- model strip and trims
      P.el('line', { x1: colX0, y1: 400, x2: colX0 + colW * 12, y2: 400, stroke: C.line, 'stroke-width': 1.2 }, svg);
      P.text(svg, 1166, 462, 'RC-808', { 'text-anchor': 'end', fill: C.legend, 'font-size': 30, 'font-style': 'italic', 'font-weight': 300, 'letter-spacing': 1 });
      var trimLayer = P.g(svg, { 'class': 'pn-trimrow' });
      M.trimTitle(trimLayer, 236, 418, { 'text-anchor': 'start', fill: '#bdb9ae', 'font-size': 10.5, 'font-weight': 700, 'letter-spacing': 1 });

      // ---- lower section
      var low = P.g(svg, { 'class': 'pn-lower' });
      P.el('rect', { x: 18, y: 486, width: 1164, height: 258, rx: 4, fill: C.lower, stroke: '#000' }, low);
      P.el('rect', { x: 18, y: 486, width: 1164, height: 5, fill: '#e6e3da' }, low);
      // pre-scale style band (decoration) carries the step-view info line
      P.el('rect', { x: 236, y: 498, width: 936, height: 26, rx: 2, fill: '#efece4', stroke: '#9c998f' }, low);
      M.stepInfo = P.text(low, 248, 516, '', { 'text-anchor': 'start', fill: C.lowerInk, 'font-size': 12, 'font-weight': 600, 'class': 'pn-info' });
      P.text(low, 220, 540, 'STEP NO', { 'text-anchor': 'end', fill: C.lowerInk, 'font-size': 9.5, 'font-weight': 700 });
      var ss = P.button(low, { x: 40, y: 562, w: 150, h: 74, rx: 3, label: 'START / STOP', size: 12, fill: '#e8e5dc', ink: '#1a1a1a', aria: 'Start or stop the song',
        onClick: function () { M.transport(); } });
      var ssLed = P.el('circle', { cx: 115, cy: 576, r: 4.5, fill: C.ledOff }, low);
      ss.setDisabled(!M.canTransport());
      M.onPlaying = function (on) { ssLed.setAttribute('fill', on ? C.led : C.ledOff); };
      var kw = 936 / 16;
      for (var i = 0; i < STEPS; i++) (function (i) {
        var kx = 236 + kw * i + (kw - 46) / 2, col = C.keys[Math.floor(i / 4)];
        P.text(low, kx + 23, 540, String(i + 1), { fill: C.lowerInk, 'font-size': 11, 'font-weight': 700 });
        var acc = P.el('circle', { cx: kx + 23, cy: 552, r: 3.2, fill: 'none', stroke: '#6a675f', 'stroke-width': 1 }, low);
        var b = P.button(low, { x: kx, y: 562, w: 46, h: 74, rx: 3, fill: col, cls: 'pn-key', aria: 'Step ' + (i + 1),
          onClick: function (e) { M.clickKey(i, e); } });
        b.g.setAttribute('aria-pressed', 'false');
        var led = P.el('rect', { x: 17, y: 10, width: 12, height: 7, rx: 1, fill: C.ledOff, stroke: 'rgba(0,0,0,.4)', 'stroke-width': 0.6 }, b.g);
        var cur = P.el('rect', { x: kx - 3, y: 559, width: 52, height: 80, rx: 5, fill: 'none', stroke: '#ffffff', 'stroke-width': 2.4, display: 'none', 'pointer-events': 'none' }, low);
        P.text(low, kx + 23, 654, String(i + 1), { fill: C.lowerInk, 'font-size': 13, 'font-weight': 500 });
        M.key({
          set: function (cell, editable, accRow) {
            led.setAttribute('fill', cell ? (accRow ? '#ffd23a' : C.led) : C.ledOff);
            acc.setAttribute('fill', cell && cell.acc ? C.led : 'none');
            b.g.setAttribute('aria-pressed', cell ? 'true' : 'false');
            b.g.setAttribute('aria-label', 'Step ' + (i + 1) + (accRow ? (cell ? ', accent on' : ', accent off') : (cell ? (cell.acc ? ', on, accent' : ', on') : ', off')) + ' (click toggles, Shift-click accent)');
            b.setDisabled(!editable);
          },
          cursor: function (on) { cur.setAttribute('display', on ? 'inline' : 'none'); }
        });
      })(i);
      // pattern bank: variation (A, B, A then B) at the left, slots 1..8, clear and copy
      P.text(low, 115, 662, 'VARIATION', { fill: C.lowerInk, 'font-size': 9, 'font-weight': 700, 'letter-spacing': 1 });
      P.text(low, 224, 688, 'PTN', { 'text-anchor': 'end', fill: C.lowerInk, 'font-size': 9.5, 'font-weight': 700 });
      bankButtons(P, M, low, { C: { btn: '#e8e5dc', btnInk: '#1a1a1a', edge: '#5c5a54', on: '#ff8a3a', onInk: '#1a0d04', tool: '#2a2a2a', toolInk: '#e8e5dc' }, size: 12, toolSize: 10.5,
        slots: { x: 236, y: 668, w: 52, h: 34, gap: 6 }, modes: { x: 40, y: 668, w: 46, h: 34, gap: 6 },
        tools: [{ x: 724, y: 668, w: 140, h: 34 }, { x: 876, y: 668, w: 140, h: 34 }, { x: 1028, y: 668, w: 144, h: 34 }] });
      P.el('rect', { x: 236, y: 712, width: 936, height: 18, rx: 2, fill: '#2a2a2a' }, low);
      P.text(low, 248, 725, 'click a key: step on / off   ·   shift-click: accent   ·   AC on the select: the keys set accents   ·   double-click a knob: default', { 'text-anchor': 'start', fill: '#e8e5dc', 'font-size': 10 });

      M.buildTrimsInto(trimLayer);

      var sig = '';
      function paintCols() {
        var s = M.st.sel + '|' + COL808.map(function (col) { return col.voices.map(function (v) { return M.present(v) ? 1 : 0; }).join('') + (pairSel[col.id] || 0); }).join(',') + '|' + P.canEdit();
        if (s === sig) return;
        sig = s;
        colState.forEach(function (cs) {
          var col = cs.col;
          if (!col.voices.length) { cs.hi.setAttribute('display', M.st.sel === AC ? 'inline' : 'none'); return; }
          var showI = col.voices.length > 1 ? (pairSel[col.id] || 0) : 0;
          col.voices.forEach(function (v, vi) {
            var vis = vi === showI, pres = M.present(v);
            cs.groups[vi].setAttribute('display', vis ? 'inline' : 'none');
            cs.groups[vi].setAttribute('opacity', pres ? '1' : '0.32');
            cs.tiles[vi].setAttribute('display', vis ? 'inline' : 'none');
            cs.tiles[vi].setAttribute('opacity', pres ? '1' : '0.45');
            cs.adds[vi].g.setAttribute('display', vis && !pres ? 'inline' : 'none');
            cs.adds[vi].setDisabled(!P.canEdit());
          });
          cs.hi.setAttribute('display', col.voices.indexOf(M.st.sel) >= 0 ? 'inline' : 'none');
        });
        paintSel();
      }
      M.onSelect.push(function (t) { var ci = colOf[t], col = COL808[ci]; if (col && col.voices.length > 1) pairSel[col.id] = col.voices.indexOf(t); sig = ''; });
      P.onUpdate(function () {
        paintCols();
        M.update();
        var b = tempo.v;
        var t = isNum(b) ? (Math.round(b * 10) / 10).toFixed(1) : '--';
        if (bpmTxt.textContent !== t) bpmTxt.textContent = t;
      });
      return {};
    }
  });


  // ------------------------------------------------------------------ RC-909 voice source (G2): SYNTH / SAMPLE / ROM
  // SYNTH: every voice synthesized (drums.js; the four ROM voices with their rom row off when a chip is loaded).
  // SAMPLE: every 909 track switched to its sampled twin (engine/sampled909.js, Rob Roy's recordings of a 909; Sampled909.
  //   sampledOf / synthOf; the parameters carry over because names and ranges match). Needs the sample files.
  // ROM: the four voices the machine plays from its sample ROMs (closed and open hat, crash, ride) play the owner's chip
  //   images through drums.js's rom row (Drums.loadRom); the other seven voices keep their source. Needs ROM images: with
  //   none loaded, ROM opens a file picker; each file's bytes go to Drums.loadRom, which verifies the checksum. Nothing is
  //   uploaded: the bytes stay in the page.
  // A switch that changes the document (a track's type, a rom row) is one undo entry. The panel shows which source each
  // group (drums; hats and cymbals) is using, and the chips present. P.source on the panel (panel.kit.source) is the API.
  var ROMV909 = ['ch909', 'oh909', 'cr909', 'rd909'], CHIP909 = { ch909: 'hat', oh909: 'hat', cr909: 'crash', rd909: 'ride' };
  var SOURCES = ['SYNTH', 'SAMPLE', 'ROM'], SRC_HEAD_H = 110;
  var SRC_HELP = 'SYNTH: synthesized voices  \u00b7  SAMPLE: recordings of a real 909 (Rob Roy set)  \u00b7  ROM: hats and cymbals from the 909\u2019s own chips';
  var manifest909;                                     // undefined: not asked; null: none; else app/assets/manifest.json (engine/assets.js)
  function readManifest909() {
    if (manifest909 !== undefined) return;
    manifest909 = null;
    var A = root.Assets;
    if (A && isFn(A.manifest)) safe(function () { A.manifest().then(function (m) { manifest909 = m || null; }, function () {}); });
  }
  function source909(P) {
    var host = P.host, S = { msg: '', results: null }, input = null;
    readManifest909();
    function Dr() { return root.Drums || null; }
    function S9() { return root.Sampled909 || null; }
    function tracks() {
      var d = safe(function () { return host.document(); }, null), out = [];
      if (d && d.tracks) d.tracks.forEach(function (t) { if (V909.indexOf(voiceType(t.type)) >= 0) out.push(t); });
      return out;
    }
    S.chips = function () {
      var D0 = Dr(), st = D0 && isFn(D0.romStatus) ? safe(function () { return D0.romStatus(); }, null) : null, out = {};
      ['hat', 'crash', 'ride'].forEach(function (c) { var x = st && st.chips ? st.chips[c] : null; out[c] = x && x.loaded ? (x.verified ? 'verified' : 'unverified') : null; });
      return out;
    };
    function chipOn(base) { return !!S.chips()[CHIP909[base]]; }
    function romRow(t) { var v = t.params && t.params.rom; return v == null ? 1 : Number(v); }
    S.of = function (t) {                               // one track's source
      var b = voiceType(t.type);
      if (b !== t.type) return 'SAMPLE';
      if (ROMV909.indexOf(b) >= 0 && chipOn(b) && romRow(t) >= 0.5) return 'ROM';
      return 'SYNTH';
    };
    function groupOf(list) { var seen = {}, n = 0, v = null; list.forEach(function (t) { var s = S.of(t); if (!seen[s]) { seen[s] = 1; n++; v = s; } }); return !n ? null : n === 1 ? v : 'MIXED'; }
    S.groups = function () {
      var ts = tracks();
      return { drums: groupOf(ts.filter(function (t) { return ROMV909.indexOf(voiceType(t.type)) < 0; })),
               hats: groupOf(ts.filter(function (t) { return ROMV909.indexOf(voiceType(t.type)) >= 0; })) };
    };
    S.value = function () {                             // the kit's source, or null when the groups differ (other than ROM)
      var g = S.groups(), hs = tracks().filter(function (t) { return ROMV909.indexOf(voiceType(t.type)) >= 0; });
      var romNow = hs.filter(function (t) { return S.of(t) === 'ROM'; }).length, romable = hs.filter(function (t) { return chipOn(voiceType(t.type)); }).length;
      if (romNow && romNow === romable) return 'ROM';    // every voice whose chip is loaded plays it (a missing chip leaves its voice as it was)
      if (g.drums && g.hats && g.drums !== g.hats) return null;
      return g.drums || g.hats;
    };
    // why a source cannot be chosen now ('' = it can)
    S.reason = function (s) {
      if (!P.canEdit()) return 'switch it in the main window';
      if (s === 'SAMPLE') {
        var X = S9();
        if (!X || !isFn(X.sampledOf)) return 'the sampled kit is not on this page';
        if (isFn(X.available) && X.available()) return '';
        if (manifest909 && manifest909['tr909-robroy'] === true) return '';
        return manifest909 && manifest909['tr909-robroy'] === false ? 'the sample files are not installed' : 'the sample files are not loaded';
      }
      if (s === 'ROM') {
        var D0 = Dr();
        if (!D0 || !isFn(D0.loadRom)) return 'this engine has no ROM voices';
        var c = S.chips();
        return (c.hat || c.crash || c.ride) ? '' : 'no ROM images loaded';
      }
      return '';
    };
    S.say = function (t) { S.msg = String(t || ''); };
    function snap(e) {                                  // one undo snapshot, as the editor's own operations take
      if (isFn(e.snapshot)) { e.snapshot(); return; }
      if (e._undo && e.doc) { e._undo.push(JSON.stringify(e.doc)); if (e._redo) e._redo.length = 0; }
    }
    // switch the kit; returns true when the document now uses that source. o.quiet: no message
    S.set = function (s, o) {
      o = o || {};
      if (SOURCES.indexOf(s) < 0) return false;
      var why = S.reason(s);
      if (s === 'ROM' && why === 'no ROM images loaded') { S.pick(); return false; }
      if (why) { S.say(s + ' is not available: ' + why + '.'); return false; }
      var ed = safe(function () { return host.editor(); }, null); if (!ed) return false;
      var X = S9(), plan = [];
      tracks().forEach(function (t) {
        var b = voiceType(t.type), isRom = ROMV909.indexOf(b) >= 0, type = t.type, rom = null;
        if (s === 'SYNTH') { type = b; if (isRom && chipOn(b) && romRow(t) >= 0.5) rom = 0; }
        else if (s === 'SAMPLE') type = (X && safe(function () { return X.sampledOf(b); }, null)) || t.type;
        else if (isRom && chipOn(b)) { type = b; if (romRow(t) < 0.5) rom = 1; }
        if (type !== t.type || rom != null) plan.push({ name: t.name, type: type, rom: rom });
      });
      if (plan.length) {
        var run = function (e) {
          snap(e);
          plan.forEach(function (p) {
            var tr = e.track(p.name); if (!tr) return;
            if (tr.inst == null || tr.inst === tr.type) tr.inst = p.type;
            tr.type = p.type;
            if (p.rom != null) { tr.params = tr.params || {}; tr.params.rom = p.rom; }
          });
          return true;
        };
        if (isFn(ed.group)) ed.group(run); else run(ed);
        safe(function () { host.commit(); });
        P.refresh();
      }
      if (!o.quiet) {
        var g = S.groups();
        S.say(plan.length ? 'Source: drums ' + (g.drums || '—') + ', hats and cymbals ' + (g.hats || '—') + ' (Undo takes it back).' : 'The kit already plays ' + s + '.');
      }
      return true;
    };
    // the ROM file picker: an <input type=file> the panel keeps (removed with the panel)
    S.pick = function () {
      var D0 = Dr(), d = doc();
      if (!D0 || !isFn(D0.loadRom) || !d || !d.body || !P.canEdit()) return false;
      if (!input) {
        input = d.createElement('input');
        input.type = 'file'; input.multiple = true; input.accept = '.ic62,.ic69,.ic54,.bin,.rom';
        input.className = 'pn-romfile'; input.setAttribute('aria-label', 'Load 909 ROM files');
        input.style.position = 'fixed'; input.style.left = '-10000px'; input.style.top = '0'; input.style.width = '1px'; input.style.height = '1px'; input.style.opacity = '0';
        input.addEventListener('change', function () {
          var fl = []; for (var i = 0; input.files && i < input.files.length; i++) fl.push(input.files[i]);
          try { input.value = ''; } catch (e) { /* ignore */ }
          if (fl.length) S.loadFiles(fl);
        });
        d.body.appendChild(input);
        P.onDispose(function () { if (input && input.parentNode) input.parentNode.removeChild(input); input = null; });
      }
      S.say('Choose the ROM chip files (hn61256p__c42.ic62, __c43.ic69, __c44.ic54; 32 KB each). They are read here and never uploaded.');
      safe(function () { input.click(); });
      return true;
    };
    S.input = function () { return input; };
    function bytesOf(f) {
      if (f && isFn(f.arrayBuffer)) return f.arrayBuffer();
      return new Promise(function (res, rej) { var r = new root.FileReader(); r.onload = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; r.readAsArrayBuffer(f); });
    }
    function describe(r) {
      if (!r) return 'refused';
      if (r.chips) return r.chips.map(describe).join(', ');
      if (r.ok) return r.chip + ' chip ' + (r.verified ? 'verified by checksum' : 'loaded, NOT verified');
      var e = String(r.error || '');
      if (/^size /.test(e)) return 'refused: ' + (r.size != null ? r.size : '?') + ' bytes, a 909 sample ROM has 32768';
      if (/checksum/.test(e)) return 'refused: its checksum matches none of the three 909 sample ROMs';
      return 'refused: ' + (e || 'not read');
    }
    // files: File objects (or {name, arrayBuffer()}) -> Promise<[{name, result, text}]>; a verified chip switches its voices to ROM
    S.loadFiles = function (files) {
      var D0 = Dr();
      if (!D0 || !isFn(D0.loadRom)) return Promise.resolve([]);
      return Promise.all((files || []).map(function (f) {
        var name = (f && f.name) || 'file';
        return Promise.resolve().then(function () { return bytesOf(f); }).then(function (ab) { return { name: name, result: D0.loadRom(ab) }; },
          function () { return { name: name, result: { ok: false, error: 'could not be read' } }; });
      })).then(function (res) {
        res.forEach(function (x) { x.text = x.name + ': ' + describe(x.result); });
        S.results = res;
        var any = res.some(function (x) { return x.result && x.result.ok; });
        if (any) S.set('ROM', { quiet: true });
        S.say(res.map(function (x) { return x.text; }).join('  ·  '));
        return res;
      });
    };
    S.status = function () {                            // the text lines the panel draws
      var g = S.groups(), c = S.chips(), mark = function (k) { return k + (c[k] === 'verified' ? ' ✓' : c[k] ? ' (unverified)' : ' —'); };
      var why = [];
      ['SAMPLE', 'ROM'].forEach(function (s) { var r = S.reason(s); if (r && r !== 'switch it in the main window') why.push(s + ': ' + r); });
      function said(v, rom) {                           // MIXED spelled out per voice: 'ROM CH OH, SYNTH CR RD'
        if (v !== 'MIXED') return v || '—';
        var by = {}, order = [];
        tracks().forEach(function (t) { if ((ROMV909.indexOf(voiceType(t.type)) >= 0) !== rom) return; var k = S.of(t); if (!by[k]) { by[k] = []; order.push(k); } by[k].push(voiceType(t.type).slice(0, 2).toUpperCase()); });
        return order.map(function (k) { return k + ' ' + by[k].join(' '); }).join(', ');
      }
      return { drums: 'DRUMS: ' + said(g.drums, false), hats: 'HATS + CYMBALS: ' + said(g.hats, true),
               chips: 'ROM chips: ' + mark('hat') + '  ' + mark('crash') + '  ' + mark('ride') + (why.length ? '   ·   ' + why.join('   ·   ') : ''),
               msg: S.msg || SRC_HELP };
    };
    P.source = S;
    return S;
  }
  // wrap a line at about n characters
  function wrapText(t, n) {
    var out = [], line = '';
    String(t).split(' ').forEach(function (w) { if ((line + ' ' + w).trim().length > n && line) { out.push(line); line = w; } else line = (line ? line + ' ' : '') + w; });
    if (line) out.push(line);
    return out;
  }
  // the source control: three segments, LOAD ROM…, the group sources, the chips and a help or message line.
  // o: {portrait, x, y, w, C}
  function sourceBlock(P, S, parent, o) {
    var C = o.C, g = P.g(parent, { 'class': 'pn-source', role: 'radiogroup', 'aria-label': 'Voice source of the kit' }), btn = {}, i;
    var L = o.portrait
      ? { by: o.y, bh: 40, size: 14, ws: [104, 116, 84], load: 192, gap: 4, lines: [o.y + 57, o.y + 73, o.y + 88, o.y + 103], fs: [13, 11.5, 11.5, 11.5], wrap: 82 }
      : { by: o.y, bh: 26, size: 11, ws: [62, 72, 50], load: 92, gap: 4, lines: [o.y + 12, o.y + 26, o.y + 41, o.y + 54], fs: [10.5, 10.5, 10, 10], wrap: 140 };
    var x = o.x;
    SOURCES.forEach(function (s, k) {
      btn[s] = P.button(g, { x: x, y: L.by, w: L.ws[k], h: L.bh, rx: 3, label: s, size: L.size, fill: C.btn, ink: C.btnInk, stroke: C.edge,
        role: 'radio', cls: 'pn-src', aria: s === 'SYNTH' ? 'Source: synthesized voices' : s === 'SAMPLE' ? 'Source: sampled voices (recordings of a 909)' : 'Source: ROM hats and cymbals',
        onClick: function () { S.set(s); } });
      btn[s].g.setAttribute('data-source', s);
      x += L.ws[k] + L.gap;
    });
    var load = P.button(g, { x: x, y: L.by, w: L.load, h: L.bh, rx: 3, label: 'LOAD ROM…', size: L.size - 1, fill: C.tool || C.btn, ink: C.toolInk || C.btnInk, stroke: C.edge,
      cls: 'pn-romload', aria: 'Load ROM files (the three 909 sample chip images)', onClick: function () { S.pick(); } });
    var tx = [], lx = o.portrait ? o.x : x + L.load + 12;
    if (o.portrait) {
      for (i = 0; i < 4; i++) tx.push(P.text(g, o.x, L.lines[i], '', { 'text-anchor': 'start', fill: i === 0 ? C.ink : (C.dim || C.ink), 'font-size': L.fs[i], 'font-weight': i === 0 ? 700 : 500, 'class': 'pn-src-line' }));
    } else {
      tx.push(P.text(g, lx, L.lines[0], '', { 'text-anchor': 'start', fill: C.ink, 'font-size': L.fs[0], 'font-weight': 700, 'class': 'pn-src-line' }));
      tx.push(P.text(g, lx, L.lines[1], '', { 'text-anchor': 'start', fill: C.ink, 'font-size': L.fs[1], 'font-weight': 700, 'class': 'pn-src-line' }));
      tx.push(P.text(g, o.x - 200, L.lines[2], '', { 'text-anchor': 'start', fill: C.dim || C.ink, 'font-size': L.fs[2], 'class': 'pn-src-line' }));
      tx.push(P.text(g, o.x - 200, L.lines[3], '', { 'text-anchor': 'start', fill: C.ink, 'font-size': L.fs[3], 'class': 'pn-src-line pn-src-msg' }));
    }
    var last = '';
    function paint() {
      var v = S.value(), st = S.status(), ed = P.canEdit();
      var sig = v + '|' + st.drums + st.hats + st.chips + st.msg + ed;
      if (sig === last) return;
      last = sig;
      SOURCES.forEach(function (s) {
        var b = btn[s], on = v === s, why = S.reason(s), loader = s === 'ROM' && why === 'no ROM images loaded';
        b.rect.setAttribute('fill', on ? C.on : C.btn);
        if (b.txt) b.txt.setAttribute('fill', on ? C.onInk : C.btnInk);
        b.g.setAttribute('aria-checked', on ? 'true' : 'false');
        if (loader) {                                    // unavailable, but a tap offers the file picker
          b.setDisabled(false);
          b.g.setAttribute('aria-disabled', 'true'); b.g.setAttribute('opacity', '0.55');
          b.g.setAttribute('aria-label', 'Source: ROM hats and cymbals (unavailable: ' + why + '; tap to load ROM files)');
        } else {
          b.setDisabled(!!why);
          b.g.setAttribute('aria-disabled', why ? 'true' : 'false'); b.g.setAttribute('opacity', why ? '0.4' : '1');
          b.g.setAttribute('aria-label', (s === 'SYNTH' ? 'Source: synthesized voices' : s === 'SAMPLE' ? 'Source: sampled voices (recordings of a 909)' : 'Source: ROM hats and cymbals') + (why ? ' (unavailable: ' + why + ')' : ''));
        }
        b.g.setAttribute('data-reason', why || '');
      });
      load.setDisabled(!ed || S.reason('ROM') === 'this engine has no ROM voices');
      if (o.portrait) {
        tx[0].textContent = st.drums + '   ·   ' + st.hats;
        var rest = [st.chips].concat(wrapText(st.msg, L.wrap));
        for (var k = 1; k < 4; k++) tx[k].textContent = rest[k - 1] || '';
        if (rest.length > 3) tx[3].textContent = rest.slice(2).join(' ').slice(0, L.wrap - 1) + '…';
      } else {
        tx[0].textContent = st.drums; tx[1].textContent = st.hats;
        tx[2].textContent = st.chips;
        var m = st.msg; tx[3].textContent = m.length > L.wrap ? m.slice(0, L.wrap - 1) + '…' : m;
      }
      tx[tx.length - 1].setAttribute('data-full', st.msg);
      g.setAttribute('aria-description', st.drums + '; ' + st.hats + '; ' + st.chips + '; ' + st.msg);
    }
    P.onUpdate(paint);
    paint();
    return { buttons: btn, load: load, lines: tx, paint: paint };
  }

  // ------------------------------------------------------------------ RC-909
  // groups of knob columns, as on the hardware: [col, row, legend, voice, param]
  var GRP909 = [
    { title: 'ACCENT', cols: 1, voices: [], knobs: [] },
    { title: 'BASS DRUM', cols: 2, voices: ['bd909'], knobs: [[0, 0, 'TUNE', 'bd909', 'tune'], [1, 0, 'LEVEL', 'bd909', 'level'], [0, 1, 'ATTACK', 'bd909', 'attack'], [1, 1, 'DECAY', 'bd909', 'decay']] },
    { title: 'SNARE DRUM', cols: 2, voices: ['sd909'], knobs: [[0, 0, 'TUNE', 'sd909', 'tune'], [1, 0, 'LEVEL', 'sd909', 'level'], [0, 1, 'TONE', 'sd909', 'tone'], [1, 1, 'SNAPPY', 'sd909', 'snappy']] },
    { title: 'LOW TOM', cols: 2, voices: ['lt909'], knobs: [[0, 0, 'TUNE', 'lt909', 'tune'], [1, 0, 'LEVEL', 'lt909', 'level'], [0, 1, 'DECAY', 'lt909', 'decay']] },
    { title: 'MID TOM', cols: 2, voices: ['mt909'], knobs: [[0, 0, 'TUNE', 'mt909', 'tune'], [1, 0, 'LEVEL', 'mt909', 'level'], [0, 1, 'DECAY', 'mt909', 'decay']] },
    { title: 'HI TOM', cols: 2, voices: ['ht909'], knobs: [[0, 0, 'TUNE', 'ht909', 'tune'], [1, 0, 'LEVEL', 'ht909', 'level'], [0, 1, 'DECAY', 'ht909', 'decay']] },
    { title: 'RIM SHOT  ·  HAND CLAP', cols: 2, voices: ['rs909', 'cp909'], knobs: [[0, 0, 'RS LEVEL', 'rs909', 'level'], [1, 0, 'CP LEVEL', 'cp909', 'level']] },
    { title: 'HI HAT', cols: 2, voices: ['ch909', 'oh909'], knobs: [[0, 0, 'CH LEVEL', 'ch909', 'level'], [1, 0, 'OH LEVEL', 'oh909', 'level'], [0, 1, 'CH DECAY', 'ch909', 'decay'], [1, 1, 'OH DECAY', 'oh909', 'decay']] },
    { title: 'CYMBAL', cols: 2, voices: ['cr909', 'rd909'], knobs: [[0, 0, 'CRASH LVL', 'cr909', 'level'], [1, 0, 'RIDE LVL', 'rd909', 'level'], [0, 1, 'CRASH TUNE', 'cr909', 'tune'], [1, 1, 'RIDE TUNE', 'rd909', 'tune']] }
  ];
  var C909 = { face: '#d9d6cc', faceEdge: '#b9b5aa', ink: '#1c1c1c', orange: '#e8641e', lower: '#47474a', lowerEdge: '#2c2c2e', key: '#c9c7c0', keyIvory: '#ece6d4',
    led: '#ff3b22', ledOff: '#4a1d16', knob: '#1b1b1c', knobTop: '#3a3a3c' };
  var P909 = { bg: '#d9d6cc', ink: '#1c1c1c', brand: '#d9407e', btn: '#2e2e30', btnInk: '#ece6d4', edge: '#1a1a1a', on: '#e8641e', onInk: '#16060d', dim: '#6a675f',
    mute: '#b8281c', led: '#ff3b22', ledOff: '#4a1d16', accLed: '#ffd23a', knob: '#1b1b1c', knobTop: '#3a3a3c', pointer: '#f2efe6', info: '#2e2e30', infoInk: '#ece6d4',
    key0: '#ece6d4', cursor: '#e8641e', tool: '#47474a', toolInk: '#ece6d4', keyFill: function (i) { return i % 4 === 0 ? C909.keyIvory : C909.key; } };

  Panels.define('rc909', {
    label: 'RC-909 rhythm machine', size: { w: 1200, h: 720 }, win: { w: 1080 },
    page: { tempo: true },
    layouts: { landscape: { w: 1200, h: 720 }, portrait: { w: 560, h: portraitH(GRID909.length) + SRC_HEAD_H } },
    match: function (d) { return d.kind === 'instrument' && V909.indexOf(voiceType(d.type)) >= 0; },
    build: function (P) {
      if (P.layout === 'portrait') {
        var Mp = machine(P, { voices: V909, tempo: [37, 290], trimInk: P909.ink, columnParams: function () { return []; }, trimTitle: 'VOICE', trimLayer: null,
          trimBox: portraitTrims(62 + SRC_HEAD_H + Math.ceil(GRID909.length / 6) * 48 + 6 + 56, P909) });
        var Sp = source909(P);
        return portraitMachine(P, Mp, { model: 'RC-909', grid: GRID909, C: P909, swing: true, headH: SRC_HEAD_H,
          head: function (svg, x, y, w) { sourceBlock(P, Sp, svg, { portrait: true, x: x, y: y, w: w, C: P909 }); } });
      }
      var svg = P.svg, C = C909, colW = 64, x0 = 52, ROWY = [150, 238];
      var colParams = {};
      GRP909.forEach(function (g) { g.knobs.forEach(function (k) { (colParams[k[3]] = colParams[k[3]] || []).push(k[4]); }); });
      var M = machine(P, { voices: V909, tempo: [37, 290], trimInk: C.ink,
        columnParams: function (t) { return colParams[t] || []; }, trimBox: { x: 300, y: 352, w: 660, step: 82 } });

      P.el('rect', { x: 0, y: 0, width: 1200, height: 720, rx: 12, fill: '#2a2a2b' }, svg);
      P.el('rect', { x: 10, y: 10, width: 1180, height: 410, rx: 6, fill: C.face, stroke: C.faceEdge, 'stroke-width': 2 }, svg);
      // model name top left (plain), wordmark top right
      P.text(svg, 40, 56, 'RC-909', { 'text-anchor': 'start', fill: C.ink, 'font-size': 34, 'font-weight': 800, 'letter-spacing': 1, 'font-style': 'italic' });
      P.el('rect', { x: 210, y: 28, width: 180, height: 6, fill: C.orange }, svg);
      P.el('rect', { x: 210, y: 38, width: 180, height: 2, fill: C.orange }, svg);
      sourceBlock(P, source909(P), svg, { portrait: false, x: 410, y: 14, w: 540, C: P909 });
      P.brand(svg, 1160, 54, { anchor: 'end', fill: '#d9407e', ink: '#1c1c1c', size: 22 });

      var gx = x0, grpState = [];
      var knobStyle = { skirt: C.knob, cap: C.knobTop, capR: 0.78, pointer: '#f2efe6', pointerW: 2.6, ticks: 11, tick: '#3a3a3a', label: C.ink, edge: '#000' };
      GRP909.forEach(function (grp) {
        var w = grp.cols * colW, g = P.g(svg, { 'class': 'pn-grp' });
        P.el('rect', { x: gx + 3, y: 76, width: w - 6, height: 20, fill: 'none', stroke: C.ink, 'stroke-width': 1 }, g);
        P.text(g, gx + w / 2, 90, grp.title, { fill: C.ink, 'font-size': grp.title.length > 14 ? 8.5 : 10, 'font-weight': 700, 'letter-spacing': 0.5 });
        var hi = P.el('rect', { x: gx + 2, y: 100, width: w - 4, height: 196, rx: 3, fill: 'rgba(232,100,30,.10)', stroke: C.orange, 'stroke-width': 1.4, display: 'none' }, g);
        var gs = { grp: grp, hi: hi, vg: {}, adds: {} };
        if (!grp.voices.length) {
          P.text(g, gx + w / 2, 196, 'select AC:', { fill: '#5a5850', 'font-size': 9.5 });
          P.text(g, gx + w / 2, 209, 'keys = accent', { fill: '#5a5850', 'font-size': 9.5 });
          var acHit = P.el('rect', { x: gx + 3, y: 76, width: w - 6, height: 220, fill: 'transparent', cursor: 'pointer' }, g);
          P.listen(acHit, 'click', function () { M.select(AC); });
        }
        grp.voices.forEach(function (v) {
          var vg = P.g(g, { 'class': 'pn-voice', 'data-voice': v }), colIdx = 0;
          grp.knobs.forEach(function (k) {
            if (k[3] !== v) return;
            if (k[4] === 'level') colIdx = k[0];
            P.knob(vg, { x: gx + colW * k[0] + colW / 2, y: ROWY[k[1]], r: 16, voice: v, param: k[4], label: abbr(v) + ' ' + k[2].replace(/^(RS|CP|CH|OH|CRASH|RIDE) /, '').replace(/ LVL$/, ' LEVEL').toLowerCase() + ' (' + v + ')', caption: k[2], captionSize: 9.5, style: knobStyle });
          });
          var hit = P.el('rect', { x: gx + colW * colIdx + 4, y: 100, width: grp.voices.length > 1 ? colW - 8 : w - 8, height: 14, fill: 'transparent', cursor: 'pointer' }, g);
          P.listen(hit, 'click', function () { M.select(v); });
          gs.vg[v] = vg;
          gs.adds[v] = addButton(P, g, gx + colW * colIdx + colW / 2, 272, v, M, 48);
        });
        grpState.push(gs);
        gx += w;
      });

      // middle band: tempo, display, trims, shuffle
      var mid = P.g(svg, { 'class': 'pn-mid' });
      P.el('line', { x1: 30, y1: 306, x2: 1170, y2: 306, stroke: C.ink, 'stroke-width': 1 }, mid);
      P.text(mid, 70, 326, 'TEMPO', { fill: C.ink, 'font-size': 10, 'font-weight': 700 });
      var tempo = P.knob(mid, { x: 70, y: 370, r: 26, label: 'Tempo', value: M.tempo(), kind: 'tempo', style: { skirt: C.knob, cap: C.knobTop, capR: 0.8, pointer: '#f2efe6', pointerW: 3, ticks: 15, tick: '#3a3a3a' } });
      P.el('rect', { x: 128, y: 344, width: 120, height: 44, rx: 3, fill: '#1a0606', stroke: '#111', 'stroke-width': 2 }, mid);
      var bpmTxt = P.text(mid, 188, 376, '', { fill: '#ff3b22', 'font-size': 28, 'font-family': 'ui-monospace,Menlo,Consolas,monospace', 'font-weight': 700, 'class': 'pn-bpm' });
      P.text(mid, 188, 402, 'BPM', { fill: C.ink, 'font-size': 9, 'letter-spacing': 2 });
      P.text(mid, 1060, 326, 'SHUFFLE', { fill: C.ink, 'font-size': 10, 'font-weight': 700 });
      P.knob(mid, { x: 1060, y: 370, r: 24, label: 'Shuffle', value: M.swing(), kind: 'swing', step: 0.2, numbers: ['1', '2', '3', '4', '5', '6'],
        format: function (v) { return String(Math.round(v * 5) + 1); }, style: { skirt: C.knob, cap: C.knobTop, capR: 0.8, pointer: '#f2efe6', pointerW: 3, ticks: 6, tick: '#3a3a3a', numR: 15 } });
      var trimLayer = P.g(svg, { 'class': 'pn-trimrow' });
      M.trimTitle(trimLayer, 300, 326, { 'text-anchor': 'start', fill: C.ink, 'font-size': 9.5, 'font-weight': 700, 'letter-spacing': 1 });
      M.buildTrimsInto(trimLayer);

      // lower section
      var low = P.g(svg, { 'class': 'pn-lower' });
      P.el('rect', { x: 10, y: 428, width: 1180, height: 282, rx: 6, fill: C.lower, stroke: C.lowerEdge, 'stroke-width': 2 }, low);
      P.el('rect', { x: 200, y: 436, width: 970, height: 26, rx: 2, fill: '#2e2e30' }, low);
      M.stepInfo = P.text(low, 212, 454, '', { 'text-anchor': 'start', fill: '#ece6d4', 'font-size': 12, 'font-weight': 600, 'class': 'pn-info' });
      var ss = P.button(low, { x: 30, y: 486, w: 70, h: 62, rx: 3, label: 'START', size: 11, fill: C.keyIvory, ink: '#1a1a1a', aria: 'Start or stop the song', onClick: function () { M.transport(); } });
      var st2 = P.button(low, { x: 110, y: 486, w: 70, h: 62, rx: 3, label: 'STOP', size: 11, fill: C.key, ink: '#1a1a1a', aria: 'Stop the song',
        onClick: function () { var tr = P.host.transport || {}; if (isFn(tr.stop)) safe(function () { tr.stop(); }); else if (tr.playing) M.transport(); } });
      ss.setDisabled(!M.canTransport()); st2.setDisabled(!M.canTransport());
      var ssLed = P.el('circle', { cx: 65, cy: 476, r: 4.5, fill: C.ledOff }, low);
      M.onPlaying = function (on) { ssLed.setAttribute('fill', on ? C.led : C.ledOff); };
      var kw = 970 / 16;
      for (var i = 0; i < STEPS; i++) (function (i) {
        var kx = 200 + kw * i + (kw - 48) / 2;
        var led = P.el('circle', { cx: kx + 24, cy: 476, r: 4.5, fill: C.ledOff, stroke: 'rgba(0,0,0,.5)', 'stroke-width': 0.8 }, low);
        var acc = P.el('rect', { x: kx + 34, y: 472, width: 8, height: 8, rx: 1, fill: 'none', stroke: '#8a8880', 'stroke-width': 1 }, low);
        var b = P.button(low, { x: kx, y: 486, w: 48, h: 62, rx: 3, fill: i % 4 === 0 ? C.keyIvory : C.key, cls: 'pn-key', aria: 'Step ' + (i + 1), onClick: function (e) { M.clickKey(i, e); } });
        b.g.setAttribute('aria-pressed', 'false');
        var cur = P.el('rect', { x: kx - 3, y: 483, width: 54, height: 68, rx: 5, fill: 'none', stroke: '#ff8a3a', 'stroke-width': 2.6, display: 'none', 'pointer-events': 'none' }, low);
        P.text(low, kx + 24, 564, String(i + 1), { fill: '#ece6d4', 'font-size': 12, 'font-weight': 600 });
        M.key({
          set: function (cell, editable, accRow) {
            led.setAttribute('fill', cell ? (accRow ? '#ffd23a' : C.led) : C.ledOff);
            acc.setAttribute('fill', cell && cell.acc ? C.led : 'none');
            b.g.setAttribute('aria-pressed', cell ? 'true' : 'false');
            b.g.setAttribute('aria-label', 'Step ' + (i + 1) + (accRow ? (cell ? ', accent on' : ', accent off') : (cell ? (cell.acc ? ', on, accent' : ', on') : ', off')) + ' (click toggles, Shift-click accent)');
            b.setDisabled(!editable);
          },
          cursor: function (on) { cur.setAttribute('display', on ? 'inline' : 'none'); }
        });
      })(i);
      // instrument select: the hardware prints the voices under the step keys (AC first); a mute row under it
      P.text(low, 190, 591, 'INST', { 'text-anchor': 'end', fill: '#ece6d4', 'font-size': 9.5, 'font-weight': 700 });
      P.text(low, 190, 620, 'MUTE', { 'text-anchor': 'end', fill: '#ece6d4', 'font-size': 9.5, 'font-weight': 700 });
      var selBtns = {}, sel9 = GRID909, sw = 970 / sel9.length;
      var MC = { btn: '#2e2e30', btnInk: '#ece6d4', edge: '#1a1a1a', mute: '#b8281c', onInk: '#ffffff', led: C.led, ledOff: C.ledOff };
      sel9.forEach(function (v, k) {
        var b = P.button(low, { x: 200 + sw * k + 4, y: 576, w: sw - 8, h: 22, rx: 2, label: v === AC ? 'AC' : abbr(v), size: 10.5, fill: '#2e2e30', ink: '#ece6d4', stroke: '#1a1a1a',
          role: 'radio', aria: 'Select ' + (v === AC ? 'accent' : vname(v)), onClick: function () { M.select(v); } });
        selBtns[v] = b;
        if (v !== AC) muteButton(P, M, low, { x: 200 + sw * k + 4, y: 606, w: sw - 8, h: 20, C: MC, type: function () { return v; } });
      });
      bankButtons(P, M, low, { C: { btn: C.key, btnInk: '#1a1a1a', edge: '#1a1a1a', on: C.orange, onInk: '#16060d', tool: '#2e2e30', toolInk: '#ece6d4' }, size: 12, toolSize: 10.5,
        slots: { x: 200, y: 636, w: 52, h: 32, gap: 6 }, modes: { x: 30, y: 636, w: 46, h: 32, gap: 6 },
        tools: [{ x: 680, y: 636, w: 150, h: 32 }, { x: 840, y: 636, w: 150, h: 32 }, { x: 1000, y: 636, w: 170, h: 32 }] });
      P.text(low, 105, 630, 'VARIATION', { fill: '#ece6d4', 'font-size': 9, 'font-weight': 700, 'letter-spacing': 1 });
      P.el('rect', { x: 200, y: 680, width: 970, height: 18, rx: 2, fill: '#2e2e30' }, low);
      P.text(low, 212, 693, 'click a key: step on / off   ·   shift-click: accent   ·   AC: the keys set accents   ·   double-click a knob: default', { 'text-anchor': 'start', fill: '#ece6d4', 'font-size': 10 });

      var sig = '';
      function paint() {
        var s = M.st.sel + '|' + V909.map(function (v) { return M.present(v) ? 1 : 0; }).join('') + '|' + P.canEdit();
        if (s === sig) return;
        sig = s;
        grpState.forEach(function (gs) {
          gs.hi.setAttribute('display', (gs.grp.voices.length ? gs.grp.voices.indexOf(M.st.sel) >= 0 : M.st.sel === AC) ? 'inline' : 'none');
          gs.grp.voices.forEach(function (v) {
            var pres = M.present(v);
            gs.vg[v].setAttribute('opacity', pres ? '1' : '0.3');
            gs.adds[v].g.setAttribute('display', pres ? 'none' : 'inline');
            gs.adds[v].setDisabled(!P.canEdit());
          });
        });
        sel9.forEach(function (v) {
          var b = selBtns[v], on = v === M.st.sel;
          b.rect.setAttribute('fill', on ? C.orange : '#2e2e30');
          b.txt.setAttribute('fill', on ? '#16060d' : (v === AC || M.present(v) ? '#ece6d4' : '#8a8880'));
          b.g.setAttribute('aria-checked', on ? 'true' : 'false');
        });
      }
      M.onSelect.push(function () { sig = ''; });
      P.onUpdate(function () {
        paint();
        M.update();
        var b = tempo.v, t = isNum(b) ? String(Math.round(b)) : '--';
        if (bpmTxt.textContent !== t) bpmTxt.textContent = t;
      });
      return {};
    }
  });

  // ==================================================================== synth panels (RC-303, RC-D, RC-106)
  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function noteName(m) { return isNum(m) ? NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1) : '—'; }
  function rocker(colour) {          // a two-position rocker in a black opening; the pressed half is darker
    return function (art, on, b) {
      var w = b.w, h = b.h;
      sv('rect', { x: -w / 2 - 2, y: -h / 2 - 2, width: w + 4, height: h + 4, rx: 3, fill: '#050505' }, art);
      sv('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: 2, fill: colour, stroke: '#000', 'stroke-width': 0.8 }, art);
      sv('rect', { x: -w / 2, y: on ? 0 : -h / 2, width: w, height: h / 2, rx: 2, fill: 'rgba(0,0,0,.38)' }, art);
      sv('line', { x1: -w / 2 + 3, x2: w / 2 - 3, y1: on ? -h / 2 + 4 : h / 2 - 4, y2: on ? -h / 2 + 4 : h / 2 - 4, stroke: 'rgba(255,255,255,.55)', 'stroke-width': 1.4 }, art);
    };
  }
  function lampButton(fill, ink, label, led) {   // a push button with a lamp, lit when on
    return function (art, on, b) {
      sv('rect', { x: -b.w / 2, y: -b.h / 2, width: b.w, height: b.h, rx: 2, fill: fill, stroke: '#111' }, art);
      var t = sv('text', { x: 0, y: 4, 'text-anchor': 'middle', fill: ink, 'font-size': 10, 'font-weight': 700 }, art); t.textContent = label;
      sv('circle', { cx: 0, cy: -b.h / 2 - 7, r: 3.4, fill: on ? (led || '#ff3b22') : '#3a1510' }, art);
    };
  }

  // a keyboard strip that auditions the window's track through host.audition(track, {midi, vel, dur}) when the host has it
  // (Shift plays a major triad on a poly). Without the hook the keys are drawn inert and aria-hidden. o: {x, y, w, h, lo, hi, dur,
  // chord, white, black, onNotes(midis, e) (a step sequencer's entry, called on every press even without audition), lit colour}.
  // Returns {g, shift(semitones) (moves every key, data-midi follows), offset(), mark([midi]) (keys drawn lit)}.
  function keyboard(P, parent, o) {
    var host = P.host, aud = typeof host.audition === 'function', live = aud || !!o.onNotes, WHITE = [0, 2, 4, 5, 7, 9, 11], m, wi = 0, nw = 0, blk = [];
    var off = 0, lit = {}, recs = [];
    for (m = o.lo; m <= o.hi; m++) if (WHITE.indexOf(m % 12) >= 0) nw++;
    var ww = o.w / nw, kb = P.g(parent, { 'class': 'pn-keys', role: live ? 'group' : null, 'aria-label': live ? 'Audition keyboard' : null, 'aria-hidden': live ? null : 'true' });
    function paint(rc) { rc.r.setAttribute('fill', rc.down ? '#f09a5c' : lit[rc.m + off] ? (o.lit || '#e2742a') : rc.fill); }
    function bind(r, mm, fill) {
      var rc = { r: r, m: mm, fill: fill, down: false };
      recs.push(rc);
      r.setAttribute('data-midi', mm);
      if (!live) return;
      r.setAttribute('role', 'button'); r.setAttribute('aria-label', 'Play ' + noteName(mm)); r.setAttribute('cursor', 'pointer');
      P.listen(r, 'pointerdown', function (e) {
        var n0 = mm + off, notes = (o.chord && e && e.shiftKey) ? [n0, n0 + 4, n0 + 7] : [n0], okAll = true;
        if (aud) notes.forEach(function (n) { var ok = safe(function () { return host.audition(P.device.track, { midi: n, vel: 0.85, dur: o.dur || 0.4 }); }, false); okAll = okAll && !!ok; });
        else okAll = false;
        P.state.lastAudition = { midi: notes, ok: okAll };
        rc.down = true; paint(rc);
        if (o.onNotes) safe(function () { o.onNotes(notes, e || {}); });
      });
      var up = function () { rc.down = false; paint(rc); };
      P.listen(r, 'pointerup', up); P.listen(r, 'pointerleave', up);
    }
    for (m = o.lo; m <= o.hi; m++) {
      if (WHITE.indexOf(m % 12) >= 0) {
        var r = P.el('rect', { x: f2(o.x + wi * ww), y: o.y, width: f2(ww - 1.5), height: o.h, rx: 2, fill: o.white || '#ece8dc', stroke: '#222' }, kb);
        bind(r, m, o.white || '#ece8dc'); wi++;
      } else blk.push([m, o.x + wi * ww - ww * 0.3]);
    }
    blk.forEach(function (b) {
      var r = P.el('rect', { x: f2(b[1]), y: o.y, width: f2(ww * 0.6), height: o.h * 0.62, rx: 2, fill: o.black || '#151515', stroke: '#000' }, kb);
      bind(r, b[0], o.black || '#151515');
    });
    return {
      g: kb,
      offset: function () { return off; },
      shift: function (d) {
        var n = clamp(off + d, -o.lo + 12, 108 - o.hi);
        if (n === off) return off;
        off = n;
        recs.forEach(function (rc) { rc.r.setAttribute('data-midi', rc.m + off); if (live) rc.r.setAttribute('aria-label', 'Play ' + noteName(rc.m + off)); paint(rc); });
        return off;
      },
      mark: function (list) {
        var nl = {}, same = true, k;
        (list || []).forEach(function (n) { nl[n] = true; });
        for (k in nl) if (!lit[k]) same = false;
        for (k in lit) if (!nl[k]) same = false;
        if (same) return;
        lit = nl; recs.forEach(paint);
      }
    };
  }

  // ------------------------------------------------------------------ RC-303
  var LETTERS303 = 'ABCDEFGH';
  var C303 = { cheek: '#121212', panel: '#c7cace', panelLo: '#b4b7bc', ink: '#161616', orange: '#e8671a', led: '#ff4a1a', ledOff: '#55301c',
    key: '#2a2a2c', keyInk: '#ecebe6', white: '#e9e9e4', black: '#1c1c1e', btn: '#3a3a3d' };
  // Two arrangements of the same controls, after P1's second pass (P1-303-second-pass.md section 3, the procedure card's
  // front-panel diagram): band 1 = waveform switch, then the six knobs TUNING..ACCENT; band 2 = TEMPO at the far left,
  // VOLUME at the far right, the model legend between; band 3 = the keys on a black bar: RUN/STOP and CLEAR at the left,
  // the one-octave key row, then DOWN/UP, ACCENT, SLIDE, the time keys (here TIE and REST) and BACK above WRITE/NEXT at
  // the far right. Not drawn: the track/pattern-group and mode rotaries, D.C., BAR RESET, FUNCTION, the jacks (this app has
  // no tracks, groups or modes). Added for a screen: the sixteen step keys and the pattern transpose in band 2.
  // Operator Crew B2 (8 December): a sequencer row between band 2 and the keys (write mode STEP / PITCH / TIME, pattern keys
  // 1 to 8, pattern length and the triplet setting, and the filter tier switch when the engine has one), and a NOTE time key
  // beside TIE and REST. The row is inserted by moving everything from band 3 down (shift303 below).
  var L303 = {
    landscape: { w: 1200, h: 640, band2: [206, 300], band3: 300, bar: [30, 456, 1140, 178], word: [56, 40, 15], model: [760, 268, 36],
      wave: [92, 142], sep1: 162, sep2: 920, knobs: [[240, 142], [360, 142], [480, 142], [600, 142], [720, 142], [840, 142]], slide: [1000, 142],
      tempo: [86, 253, 30], vol: [1112, 253, 30], trans: { x0: 236, y: 236, w: 56, h: 38, pitch: 62, legend: [359, 226] },
      info: [40, 312, 1120, 28, 12.5], keys: { x0: 160, pitch: 980 / 16, w: 50, h: 46, rows: [380], per: 16 },
      notes: { x0: 160, y: 470, wk: 56, h: 150, bw: 34, bh: 92 },
      btn: { clear: [40, 470, 100, 34], run: [40, 542, 100, 72], note: [640, 478, 70, 40], tie: [722, 478, 70, 40], rest: [804, 478, 70, 40], back: [1060, 478, 100, 40],
             down: [640, 556, 70, 46], up: [722, 556, 70, 46], accent: [804, 556, 70, 46], slide: [886, 556, 70, 46], next: [1060, 532, 100, 72] },
      legends: [['TIME', 757, 472], ['OCTAVE', 716, 550], ['STEP', 1110, 472]], oct: [990, 600], hint: [990, 620],
      row: { dy: 70, y: 300, legendY: 314, by: 322, bh: 36, mode: [40, 70, 6], pat: [290, 46, 6], len: [730, 40], tri: [890, 90], filt: [1010, 150] } },
    portrait: { w: 560, h: 1188, band2: [352, 470], band3: 470, bar: [4, 784, 552, 398], word: [24, 40, 14], model: [540, 42, 26],
      wave: [70, 152], sep1: 0, sep2: 0, knobs: [[210, 152], [350, 152], [490, 152], [70, 292], [210, 292], [350, 292]], slide: [490, 292],
      tempo: [56, 412, 28], vol: [504, 412, 28], trans: { x0: 166, y: 396, w: 54, h: 44, pitch: 59, legend: [282, 384] },
      info: [8, 480, 544, 34, 13], keys: { x0: 8, pitch: 68, w: 62, h: 62, rows: [560, 684], per: 8 },
      notes: { x0: 8, y: 798, wk: 68, h: 170, bw: 42, bh: 104 },
      btn: { clear: [8, 992, 84, 56], note: [99, 992, 84, 56], tie: [190, 992, 84, 56], rest: [281, 992, 84, 56], back: [372, 992, 84, 56], next: [463, 992, 89, 56],
             down: [8, 1082, 100, 56], up: [117, 1082, 100, 56], accent: [226, 1082, 100, 56], slide: [335, 1082, 100, 56], run: [444, 1082, 108, 56] },
      legends: [], oct: [140, 1166], hint: [380, 1166],
      row: { dy: 150, y: 470, legendY: 486, by: 494, bh: 48, mode: [8, 64, 6], len: [220, 36], tri: [354, 66], filt: [428, 124], patY: 572, pat: [8, 62, 6] } }
  };
  // move band 3 (and everything drawn in it) down by L.row.dy, making room for the sequencer row
  function shift303(L) {
    var o = JSON.parse(JSON.stringify(L)), d = o.row.dy, k;
    o.h += d; o.band3 += d; o.bar[1] += d; o.info[1] += d; o.notes.y += d; o.oct[1] += d; o.hint[1] += d;
    o.keys.rows = o.keys.rows.map(function (y) { return y + d; });
    for (k in o.btn) if (has(o.btn, k)) o.btn[k][1] += d;
    o.legends.forEach(function (lg) { lg[2] += d; });
    return o;
  }
  L303 = { landscape: shift303(L303.landscape), portrait: shift303(L303.portrait) };
  // a variant's timing (Operator Crew B2, needs D1's SongDoc change: v.steps = loop length in steps, v.div = steps per bar,
  // 16 or 12): the length the panel shows and the step the playhead is on
  function timingOf(v) {
    var n = v && v.cells ? v.cells.length : STEPS;
    return { steps: v && v.steps >= 1 && v.steps <= n ? v.steps | 0 : n, div: v && v.div === 12 ? 12 : 16 };
  }
  function timingStep(v, barInSection, step) {
    var t = timingOf(v), p = (barInSection || 0) * STEPS + (step || 0);
    if (!v || (t.div === 16 && t.steps === v.cells.length)) return ((barInSection || 0) % Math.max(1, (v && v.bars) || 1)) * STEPS + (step || 0);
    return Math.floor(p * t.div / 16) % t.steps;
  }
  function canTiming(ed) { return !!(root.SongDoc && root.SongDoc.TIMING && ed && isFn(ed.setVariantTiming)); }
  function tiesOf(cells) {              // cont[i] = index of the note whose len runs through rest step i, else null
    var cont = [], end = -1, from = -1;
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i];
      if (c && isNum(c.note)) { from = i; end = i + Math.max(1, Math.round(c.len || 1)) - 1; cont.push(null); }
      else if (!c && i <= end) cont.push(from);
      else { cont.push(null); if (c) end = -1; }
    }
    return cont;
  }
  Panels.define('rc303', {
    label: 'RC-303 bass line synthesizer', size: { w: 1200, h: 710 }, win: { w: 1040 },
    page: { tempo: true, patterns: true },          // the solo page's bar leaves out what this panel already has (solo.js)
    layouts: { landscape: { w: 1200, h: 710 }, portrait: { w: 560, h: 1338 } },
    match: function (d) { return d.kind === 'instrument' && d.type === 'tb303'; },
    build: function (P) {
      var svg = P.svg, C = C303, host = P.host, L = L303[P.layout === 'portrait' ? 'portrait' : 'landscape'], W = L.w, H = L.h, wide = W > 600;
      var px = wide ? 30 : 4, pw = W - 2 * px;
      P.el('rect', { x: 0, y: 0, width: W, height: H, rx: 14, fill: C.cheek }, svg);
      P.el('rect', { x: px, y: 6, width: pw, height: L.band2[0] - 6, fill: C.panel }, svg);                       // band 1
      P.el('rect', { x: px, y: L.band2[0], width: pw, height: L.band2[1] - L.band2[0], fill: '#b2b5ba' }, svg);   // band 2
      P.el('rect', { x: px, y: L.row.y, width: pw, height: L.row.dy, fill: '#a9acb1' }, svg);                     // the sequencer row
      P.el('rect', { x: px, y: L.band3, width: pw, height: H - L.band3 - 6, fill: C.panelLo }, svg);               // band 3
      for (var gy = 10; gy < H - 8; gy += 4) P.el('line', { x1: px, x2: W - px, y1: gy, y2: gy, stroke: 'rgba(255,255,255,.06)', 'stroke-width': 1 }, svg);   // brushed metal
      P.el('line', { x1: px, x2: W - px, y1: L.band2[0], y2: L.band2[0], stroke: '#8d9095', 'stroke-width': 1.2 }, svg);
      P.el('line', { x1: px, x2: W - px, y1: L.band3, y2: L.band3, stroke: '#8d9095', 'stroke-width': 1.2 }, svg);
      P.el('rect', { x: L.bar[0], y: L.bar[1], width: L.bar[2], height: L.bar[3], rx: 4, fill: '#161618' }, svg);   // the black bar behind the keys
      P.brand(svg, L.word[0], L.word[1], { anchor: 'start', fill: '#c8336f', ink: C.ink, size: L.word[2] });
      P.text(svg, L.model[0], L.model[1], 'RC-303', { 'text-anchor': wide ? 'middle' : 'end', fill: C.ink, 'font-size': L.model[2], 'font-weight': 800, 'font-style': 'italic' });
      if (L.sep1) { P.el('line', { x1: L.sep1, x2: L.sep1, y1: 60, y2: 196, stroke: C.ink, 'stroke-width': 1 }, svg); P.el('line', { x1: L.sep2, x2: L.sep2, y1: 60, y2: 196, stroke: C.ink, 'stroke-width': 1 }, svg); }

      // band 1: waveform switch, the six knobs; the engine's slide time as a trimmer (the original has no such knob)
      var ks = { skirt: '#161616', cap: '#2e2e30', capR: 0.7, pointer: '#f4f4f0', pointerW: 2.8, ticks: 11, tick: C.ink, label: C.ink, edge: '#000', numSize: 8.5 };
      var N10 = ['0', '2', '4', '6', '8', '10'], wx = L.wave[0], wy = L.wave[1];
      P.text(svg, wx - 4, wy - 48, 'WAVEFORM', { fill: C.ink, 'font-size': 10.5, 'font-weight': 700 });
      var waves = P.options(null, 'wave', ['saw', 'square']);
      P.text(svg, wx - 22, wy - 16, 'SAW', { 'text-anchor': 'end', fill: C.ink, 'font-size': 9.5, 'font-weight': 600 });
      P.text(svg, wx - 22, wy + 18, 'SQR', { 'text-anchor': 'end', fill: C.ink, 'font-size': 9.5, 'font-weight': 600 });
      P.toggle(svg, { x: wx, y: wy, w: 14, h: 40, param: 'wave', values: [waves[0], waves[1]], label: 'Waveform saw / square',
        draw: function (art, on) {
          sv('rect', { x: -9, y: -24, width: 18, height: 48, rx: 3, fill: '#0b0b0b', stroke: '#555' }, art);
          sv('rect', { x: -7, y: on ? 2 : -22, width: 14, height: 20, rx: 2, fill: '#d9d9d4', stroke: '#222' }, art);
        } });
      var row = [['TUNING', 'tune'], ['CUT OFF FREQ', 'cutoff'], ['RESONANCE', 'resonance'], ['ENV MOD', 'envMod'], ['DECAY', 'decay'], ['ACCENT', 'accent']];
      row.forEach(function (k, i) {
        P.knob(svg, { x: L.knobs[i][0], y: L.knobs[i][1], r: 30, param: k[1], label: k[0].charAt(0) + k[0].slice(1).toLowerCase(), caption: k[0], captionY: -58, captionSize: 11, style: ks, numbers: N10 });
      });
      P.knob(svg, { x: L.slide[0], y: L.slide[1], r: 16, param: 'slideTime', label: 'Slide time', caption: 'SLIDE TIME', captionY: -40, captionSize: 9.5, kind: 'trim',
        style: { skirt: '#9a9a96', edge: '#3a3a38', ticks: 0, slot: true, pointer: '#2a2a28', label: C.ink } });

      // band 2: tempo far left, volume far right (as on the card), the pattern transpose between
      var T = L.tempo;
      var tempo = P.knob(svg, { x: T[0], y: T[1], r: T[2], label: 'Tempo', value: P.tempoValue([40, 300]), kind: 'tempo', style: Object.assign({}, ks, { numSize: 8 }) });
      P.text(svg, T[0] + T[2] + 14, T[1] - 6, 'TEMPO', { 'text-anchor': 'start', fill: C.ink, 'font-size': 10.5, 'font-weight': 700 });
      var bpm = P.text(svg, T[0] + T[2] + 14, T[1] + 12, '', { 'text-anchor': 'start', fill: C.ink, 'font-size': 12, 'font-weight': 700, 'class': 'pn-bpm' });
      var V = L.vol;
      P.knob(svg, { x: V[0], y: V[1], r: V[2], param: 'level', label: 'Volume', style: ks });
      P.text(svg, V[0] - V[2] - 14, V[1] + 4, 'VOLUME', { 'text-anchor': 'end', fill: C.ink, 'font-size': 10.5, 'font-weight': 700 });
      var TR = L.trans;
      P.text(svg, TR.legend[0], TR.legend[1], 'TRANSPOSE PATTERN', { fill: C.ink, 'font-size': 10, 'font-weight': 700 });
      var tbtn = [['−OCT', -12, 'Transpose the whole pattern an octave down'], ['−1', -1, 'Transpose the whole pattern a semitone down'], ['+1', 1, 'Transpose the whole pattern a semitone up'], ['+OCT', 12, 'Transpose the whole pattern an octave up']].map(function (t, j) {
        return P.button(svg, { x: TR.x0 + j * TR.pitch, y: TR.y, w: TR.w, h: TR.h, rx: 4, label: t[0], size: 11, fill: C.btn, ink: C.keyInk, aria: t[2], cls: 'pn-trans', onClick: function () { transpose(t[1]); } });
      });

      // band 3: the info line, the sixteen step keys (a screen's addition), then the keys on the black bar
      var st = { sel: 0, oct: 36, sig: '', vw: null, cur: -2, playing: null, cont: [], mode: 'step', pi: 0, plist: null, pkey: '', msg: '', latch: 0, pend: null };
      P.el('line', { x1: px, x2: W - px, y1: L.row.y, y2: L.row.y, stroke: '#8d9095', 'stroke-width': 1.2 }, svg);
      P.el('rect', { x: L.info[0], y: L.info[1], width: L.info[2], height: L.info[3], rx: 2, fill: '#2b2b2d' }, svg);
      var info = P.text(svg, L.info[0] + 12, L.info[1] + L.info[3] / 2 + L.info[4] * 0.36, '', { 'text-anchor': 'start', fill: '#f0efe9', 'font-size': L.info[4], 'font-weight': 600, 'class': 'pn-info' });
      var K = L.keys, keys = [];
      for (var i = 0; i < STEPS; i++) (function (i) {
        var ky = K.rows[Math.floor(i / K.per)], kx = K.x0 + K.pitch * (i % K.per) + (K.pitch - K.w) / 2, cx = kx + K.w / 2;
        var nm = P.text(svg, cx, ky - 24, '', { fill: C.ink, 'font-size': 10.5, 'font-weight': 700 });
        var led = P.el('circle', { cx: cx, cy: ky - 10, r: 4, fill: C.ledOff }, svg);
        var b = P.button(svg, { x: kx, y: ky, w: K.w, h: K.h, rx: 4, fill: C.key, cls: 'pn-key', label: String(i + 1), size: 12, ink: C.keyInk, aria: 'Step ' + (i + 1),
          onClick: function (e) {
            if (i >= len()) return;
            if (st.mode === 'pitch') { st.pi = i; st.sig = ''; return; }
            st.sel = i; st.sig = '';
            if (st.mode === 'step') { if (e && e.shiftKey) cmd('accent'); else if (e && e.altKey) cmd('slide'); }
          } });
        var tie = P.el('rect', { x: kx - (K.pitch - K.w) / 2 - 2, y: ky + K.h / 2 - 3, width: (K.pitch - K.w) + 4, height: 6, rx: 3, fill: C.orange, display: 'none', 'pointer-events': 'none' }, svg);
        var sel = P.el('rect', { x: kx - 3, y: ky - 3, width: K.w + 6, height: K.h + 6, rx: 6, fill: 'none', stroke: C.orange, 'stroke-width': 2.6, display: 'none', 'pointer-events': 'none' }, svg);
        var cur = P.el('rect', { x: kx + 4, y: ky + K.h + 4, width: K.w - 8, height: 3, fill: '#ffffff', display: 'none' }, svg);
        var ma = P.text(svg, cx - 10, ky + K.h + 20, 'A', { fill: '#7a7c80', 'font-size': 10, 'font-weight': 800 });
        var ms = P.text(svg, cx + 10, ky + K.h + 20, 'S', { fill: '#7a7c80', 'font-size': 10, 'font-weight': 800 });
        keys.push({ b: b, nm: nm, led: led, sel: sel, cur: cur, ma: ma, ms: ms, tie: tie });
      })(i);

      var N = L.notes, wk = N.wk, wx0 = N.x0, lowY = N.y, whites = [0, 2, 4, 5, 7, 9, 11, 12], blacks = [[1, 0], [3, 1], [6, 3], [8, 4], [10, 5]];
      var noteKeys = [];
      whites.forEach(function (semi, j) {
        var b = P.button(svg, { x: wx0 + j * wk, y: lowY, w: wk - 4, h: N.h, rx: 3, fill: C.white, aria: 'Note ' + NOTE_NAMES[semi % 12] + (semi === 12 ? ' (octave up)' : ''), cls: 'pn-note',
          onClick: function () { setNote(semi); } });
        P.text(b.g, (wk - 4) / 2, N.h - 10, NOTE_NAMES[semi % 12], { fill: C.ink, 'font-size': 11, 'font-weight': 700 });
        noteKeys.push({ semi: semi, b: b, fill: C.white });
      });
      blacks.forEach(function (bk) {
        var b = P.button(svg, { x: wx0 + (bk[1] + 1) * wk - N.bw / 2 - 2, y: lowY, w: N.bw, h: N.bh, rx: 3, fill: C.black, aria: 'Note ' + NOTE_NAMES[bk[0]], cls: 'pn-note',
          onClick: function () { setNote(bk[0]); } });
        noteKeys.push({ semi: bk[0], b: b, fill: '#2a2a2c' });
      });
      var FN = { clear: ['CLEAR', 'Clear the whole pattern'], run: ['RUN / STOP', 'Start or stop the song'], tie: ['TIE', 'Tie the selected step to the note before it (press again to untie)'],
        note: ['NOTE', 'Time: make the selected step a note'],
        rest: ['REST', 'Make the selected step a rest'], back: ['BACK', 'Select the previous step'], next: ['NEXT', 'Select the next step'],
        down: ['DOWN', 'Selected step an octave down'], up: ['UP', 'Selected step an octave up'], accent: ['ACCENT', 'Accent on the selected step'], slide: ['SLIDE', 'Slide from the selected step'] };
      var fbtn = {};
      Object.keys(FN).forEach(function (k) {
        var r = L.btn[k];
        var b = P.button(svg, { x: r[0], y: r[1], w: r[2], h: r[3], rx: 4, label: FN[k][0], size: 11, fill: k === 'next' || k === 'run' ? '#55575c' : C.btn, ink: C.keyInk, aria: FN[k][1], cls: 'pn-fn',
          onClick: k === 'run' ? P.transportToggle : function () { cmd(k); } });
        if (k === 'accent' || k === 'slide' || k === 'tie' || k === 'run') b.led = P.el('circle', { cx: r[0] + r[2] - 10, cy: r[1] + 10, r: 4, fill: C.ledOff }, svg);
        fbtn[k] = b;
      });
      fbtn.run.setDisabled(!P.canTransport());
      L.legends.forEach(function (lg) { P.text(svg, lg[1], lg[2], lg[0], { fill: '#cfd0d2', 'font-size': 9, 'font-weight': 700, 'letter-spacing': 1 }); });
      var octTxt = P.text(svg, L.oct[0], L.oct[1], '', { fill: '#e8e8e4', 'font-size': 11, 'font-weight': 700 });
      var hint = P.text(svg, L.hint[0], L.hint[1], '', { fill: '#a8a9ad', 'font-size': 10 });
      var HINT = { step: wide ? 'click a step, then a note' : 'tap a step, then a note', pitch: 'note keys write pitches in order; NEXT moves on',
        time: 'NOTE, TIE or REST for each step in turn' };

      // the sequencer row: write mode, pattern keys, length and triplet, filter tier
      var R = L.row, RC = { btn: '#3a3a3d', on: '#e8671a', ink: '#ecebe6' };
      var lgA = { fill: C.ink, 'font-size': 9.5, 'font-weight': 700, 'letter-spacing': 1, 'text-anchor': 'start' };
      P.text(svg, R.mode[0], R.legendY, 'WRITE MODE', lgA);
      var MODES = [['step', 'STEP', 'Write mode: edit any step directly'], ['pitch', 'PITCH', 'Pitch mode: the note keys write the pattern\'s pitches in order, with accent, slide and octave'],
        ['time', 'TIME', 'Time mode: NOTE, TIE or REST for each step in turn']];
      var modeBtn = MODES.map(function (m, j) {
        var b = P.button(svg, { x: R.mode[0] + j * (R.mode[1] + R.mode[2]), y: R.by, w: R.mode[1], h: R.bh, rx: 4, label: m[1], size: 11, fill: RC.btn, ink: RC.ink, aria: m[2], role: 'radio', cls: 'pn-mode',
          onClick: function () { setMode(m[0]); } });
        b.mode = m[0]; return b;
      });
      var patY = R.patY != null ? R.patY : R.by, patLegY = R.patY != null ? R.patY - 8 : R.legendY;
      P.text(svg, R.pat[0], patLegY, 'PATTERN', lgA);
      var patBtn = [];
      for (var pj = 0; pj < 8; pj++) (function (j) {
        var b = P.button(svg, { x: R.pat[0] + j * (R.pat[1] + R.pat[2]), y: patY, w: R.pat[1], h: R.bh, rx: 4, label: String(j + 1), size: 12, fill: RC.btn, ink: RC.ink,
          aria: 'Pattern ' + (j + 1) + ' (' + LETTERS303.charAt(j) + ')', role: 'radio', cls: 'pn-pat', onClick: function (e) { selectPattern(j, e); } });
        b.led = P.el('circle', { cx: R.pat[0] + j * (R.pat[1] + R.pat[2]) + R.pat[1] - 7, cy: patY + 7, r: 3, fill: C.ledOff, 'pointer-events': 'none' }, svg);
        patBtn.push(b);
      })(pj);
      P.text(svg, R.len[0], R.legendY, 'LENGTH', lgA);
      var lenDown = P.button(svg, { x: R.len[0], y: R.by, w: R.len[1], h: R.bh, rx: 4, label: '−', size: 14, fill: RC.btn, ink: RC.ink, aria: 'Pattern length one step shorter', cls: 'pn-len', onClick: function () { setLength(-1); } });
      var lenTxt = P.text(svg, R.len[0] + R.len[1] * 1.75, R.by + R.bh / 2 + 5, '16', { fill: C.ink, 'font-size': 14, 'font-weight': 800, 'class': 'pn-len-n' });
      var lenUp = P.button(svg, { x: R.len[0] + R.len[1] * 2.5, y: R.by, w: R.len[1], h: R.bh, rx: 4, label: '+', size: 14, fill: RC.btn, ink: RC.ink, aria: 'Pattern length one step longer', cls: 'pn-len', onClick: function () { setLength(1); } });
      var triBtn = P.button(svg, { x: R.tri[0], y: R.by, w: R.tri[1], h: R.bh, rx: 4, label: 'TRIPLET', size: 11, fill: RC.btn, ink: RC.ink, role: 'switch', aria: 'Triplet: three steps to a beat', cls: 'pn-tri', onClick: function () { setTriplet(); } });
      triBtn.led = P.el('circle', { cx: R.tri[0] + R.tri[1] - 8, cy: R.by + 8, r: 3, fill: C.ledOff, 'pointer-events': 'none' }, svg);
      // the filter tier (B1's 'filterModel' row): drawn only when the engine's spec has it
      if (P.voice(null).entry('filterModel')) {
        var fm = P.options(null, 'filterModel', ['draft', 'circuit']);
        P.text(svg, R.filt[0], R.legendY, 'FILTER', lgA);
        P.radio(svg, { x: R.filt[0], y: R.by, w: (R.filt[1] - 6) / 2, h: R.bh, ledY: 8, fill: RC.btn, ink: RC.ink, size: 10, param: 'filterModel', options: fm, label: 'Filter tier', labels: { draft: 'DRAFT', circuit: 'CIRCUIT' } });
      }

      function cellAt(i) { return st.vw ? st.vw.cells[i] : null; }
      function len() { return st.vw && st.vw.timing ? st.vw.timing.steps : STEPS; }
      function audition(n) { if (isFn(host.audition)) safe(function () { host.audition(P.device.track, { midi: n, vel: DEFAULT_VEL, dur: 0.25 }); }); }
      // ---- the machine's way of writing (Operator Crew B2): a pattern is a list of pitches (with accent, slide and octave)
      // and a list of time values (note, tie, rest), one per step. Playing, the k-th note step takes the k-th pitch, so a time
      // edit moves the pitches along. The document holds only the result (cells); pitches that no note step uses yet are kept
      // by the panel (st.plist) while the window is open.
      function timeOf(cells, n) {
        var cont = tiesOf(cells), out = [];
        for (var i = 0; i < n; i++) out.push(cells[i] && isNum(cells[i].note) ? 'note' : cont[i] != null ? 'tie' : 'rest');
        return out;
      }
      function pitchesOf(cells, n) {
        var out = [];
        for (var i = 0; i < n; i++) { var c = cells[i]; if (c && isNum(c.note)) out.push({ note: c.note, acc: !!c.acc, slide: !!c.slide }); }
        return out;
      }
      function samePitch(a, b) { return !!a && !!b && a.note === b.note && a.acc === b.acc && a.slide === b.slide; }
      function syncPitches() {                    // the document's pitches first, then the panel's spare ones
        st.vw = view();
        var vw = st.vw, key = vw ? vw.track + ':' + vw.variant : '', cells = vw ? vw.cells : [], have = pitchesOf(cells, len());
        if (key !== st.pkey || !st.plist) { st.pkey = key; st.plist = have; return st.plist; }
        var tail = st.plist.slice(have.length);
        st.plist = have.concat(tail);
        return st.plist;
      }
      // the cells for a time list and a pitch list; returns [[index, patch|null], ...] for editCells
      function flow(cells, time, plist, rebuild) {   // rebuild: a time edit at step rebuild (the quirks of a rebuilt list apply up to it)
        var out = [], k = 0, n = time.length;
        for (var i = 0; i < n; i++) {
          if (time[i] === 'note') {
            var p = plist[k] || (plist[k] = { note: st.oct, acc: false, slide: false }), L = 1, j = i + 1;
            k++;
            for (;;) {
              while (j < n && time[j] === 'tie') { L++; j++; }
              // a slide into the same pitch is a tie (A3, from the firmware study quoted in jc303's sequencer notes): the second
              // note joins the first and keeps the first's accent and slide
              if (rebuild != null && p.slide && j < n && j <= rebuild && time[j] === 'note' && plist[k] && plist[k].note === p.note) { plist.splice(k, 1); time[j] = 'tie'; continue; }
              break;
            }
            var nx = j < n ? j : 0;                // the step that plays next (the pattern's first step at its end)
            if (rebuild != null && p.slide && nx <= rebuild && time[nx] === 'rest') p.slide = false;                  // a slide into a rest loses its flag (A3, same source)
            var c = cells[i], patch = c && isNum(c.note) ? {} : { vel: DEFAULT_VEL };
            patch.note = p.note; patch.acc = p.acc ? true : null; patch.slide = p.slide ? true : null; patch.len = L > 1 ? L : null;
            var same = c && c.note === patch.note && !!c.acc === p.acc && !!c.slide === p.slide && Math.max(1, Math.round(c.len || 1)) === L;
            if (!same) out.push([i, patch]);
          } else if (cells[i]) out.push([i, null]);
        }
        return out;
      }
      function writeTime(v) {                     // TIME mode: NOTE, TIE or REST on the selected step, then the next step
        var i = st.sel, n = len();
        syncPitches();
        P.editCells(null, function (cells) {
          var time = timeOf(cells, n);
          if (v === 'tie' && i === 0) { st.msg = 'a tie on the first step is written as a note'; v = 'note'; }     // A1 2.4 item 19
          else if (v === 'tie' && time[i - 1] === 'rest') { st.msg = 'a tie after a rest holds nothing: written as a rest'; v = 'rest'; }
          time[i] = v;
          for (var j = i + 1; j < n && time[j] === 'tie' && v === 'rest'; j++) time[j] = 'rest';   // a tie after a new rest has nothing to hold
          return flow(cells, time, st.plist, i);
        });
        st.sel = (i + 1) % n; st.sig = '';
        if (i + 1 >= n) { st.mode = 'step'; st.sel = 0; st.msg = 'time written: back to STEP'; }     // A1 2.4 item 20: back to normal after the last step
      }
      function writePitch(patchFn) {              // PITCH mode: change pitch st.pi; it sounds where its note step is
        var pl = syncPitches(), k = st.pi, p = pl[k] ? { note: pl[k].note, acc: pl[k].acc, slide: pl[k].slide } : { note: st.oct, acc: false, slide: false };
        for (var f = pl.length; f < k; f++) pl[f] = { note: st.oct, acc: false, slide: false };
        patchFn(p); pl[k] = p;
        var noteSteps = 0;
        P.editCells(null, function (cells) {
          var time = timeOf(cells, len());
          time.forEach(function (t) { if (t === 'note') noteSteps++; });
          return flow(cells, time, pl);
        });
        if (k >= noteSteps) st.msg = 'pitch ' + (k + 1) + ' kept: it plays once TIME gives the pattern ' + (k + 1) + ' note steps (now ' + noteSteps + ')';
        st.sig = '';
        return p;
      }
      function setMode(m) { st.mode = m; if (m === 'pitch') { syncPitches(); st.pi = 0; } if (m === 'time') st.sel = 0; st.sig = ''; }
      function setNote(semi) {
        st.vw = view();
        if (st.mode === 'time') { audition(clamp(st.oct + semi, 0, 127)); return; }
        if (st.mode === 'pitch') {
          var lt = st.latch;                       // DOWN or UP held for this key (A1 2.3 item 13); a rewritten pitch loses its accent and slide (item 16)
          var p = writePitch(function (q) { q.note = clamp(st.oct + semi + lt, 0, 127); q.acc = false; q.slide = false; });
          st.latch = 0; audition(p.note);
          st.pi = Math.min(STEPS - 1, st.pi + 1); st.sig = '';
          return;
        }
        var c = cellAt(st.sel), base2 = c && isNum(c.note) ? Math.floor(c.note / 12) * 12 : st.oct, n = clamp(base2 + semi, 0, 127), i = st.sel;
        st.oct = base2;
        P.editCells(null, function (cells) {
          var cont = tiesOf(cells), out = [];
          if (cont[i] != null) out.push([cont[i], { len: i - cont[i] > 1 ? i - cont[i] : null }]);      // a note on a tied step ends the tie there
          out.push([i, cells[i] ? { note: n } : { note: n, vel: DEFAULT_VEL, len: 1 }]);
          return out;
        });
        st.sig = '';
      }
      function transpose(d) {
        P.editCells(null, function (cells) {
          var out = [];
          cells.forEach(function (c, i) { if (c && isNum(c.note)) out.push([i, { note: clamp(c.note + d, 0, 127) }]); });
          return out;
        });
        if (st.plist) st.plist.forEach(function (p) { p.note = clamp(p.note + d, 0, 127); });
        st.oct = clamp(st.oct + d - (d % 12), 0, 120);
        st.sig = '';
      }
      // ---- pattern keys 1..8 = the track's variants A..H in the section being viewed (one undo entry; a new letter starts empty)
      function selectPattern(j, e) {
        if (e && e.shiftKey) { if (isFn(P.opts.chain)) return chainTo(j); st.msg = 'in a song, the arrangement chains patterns (one per section)'; st.sig = ''; return false; }
        if (isFn(P.opts.chain) && chainOn()) { safe(function () { P.opts.chain([LETTERS303.charAt(j)]); }); st.plist = null; st.sig = ''; return true; }
        if (safe(function () { return host.transport.playing; }, false) && !st.pendNow) { st.pend = j; st.msg = 'pattern ' + (j + 1) + ' starts with the next measure'; st.sig = ''; return true; }
        st.pendNow = false;
        st.vw = view();
        var Lt = LETTERS303.charAt(j), vw = st.vw;
        if (!P.canEdit() || !vw) return false;
        var ed = safe(function () { return host.editor(); }, null); if (!ed) return false;
        if (vw.variant === Lt && vw.tr.variants[Lt]) return true;
        var run = function (e) {
          if (!e.track(vw.track).variants[Lt] && isFn(e.setVariantBars)) e.setVariantBars(vw.track, Lt, 1, 'empty');
          e.setPlay(vw.section, vw.track, Lt);
          return true;
        };
        if (isFn(ed.group)) ed.group(run); else run(ed);
        safe(function () { host.commit(); });
        st.sel = 0; st.pi = 0; st.plist = null; st.sig = '';
        return true;
      }
      // two keys of one block (1-4 or 5-8) chain the patterns between them, lower to higher (A1 2.9 items 41, 42): Shift-click
      // (Shift+Enter) the second key. The page that hosts the panel plays the chain (opts.chain(letters)); in a song the
      // arrangement does this, so a device window shows a note instead.
      function chainTo(j) {
        var d = safe(function () { return host.document(); }, null), s0 = d && d.sections && d.sections[0], cur = s0 ? LETTERS303.indexOf(variantName(s0, P.device.track)) : -1;
        if (cur < 0 || Math.floor(cur / 4) !== Math.floor(j / 4) || cur === j) { st.msg = 'a chain runs from a lower to a higher key of the same block (1-4 or 5-8)'; st.sig = ''; return false; }
        var a = Math.min(cur, j), b = Math.max(cur, j), list = [];
        for (var q = a; q <= b; q++) list.push(LETTERS303.charAt(q));
        st.plist = null; st.sig = '';
        safe(function () { P.opts.chain(list); });
        return true;
      }
      function chainOn() { var d = safe(function () { return host.document(); }, null); return !!(d && d.sections && d.sections.length > 1); }
      function chainList() {
        if (!isFn(P.opts.chain) || !chainOn()) return [];
        return host.document().sections.map(function (x) { return variantName(x, P.device.track); });
      }
      // ---- length and triplet: need the engine's variant timing (feature-tested); a variant of one bar only
      function timingReason() {
        var ed = safe(function () { return host.editor(); }, null), vw = st.vw;
        if (!P.canEdit() || !ed) return 'step editing is in the main window';
        if (!canTiming(ed)) return 'this engine has no pattern length yet';
        if (!vw || !vw.variant) return 'no pattern plays here';
        if (vw.bars > 1) return 'a pattern of more than one bar';
        return '';
      }
      function setTiming(patch, also) {          // also(e, vw, letter): more edits in the same undo entry
        if (timingReason()) return false;
        var vw = st.vw, ed = host.editor(), ok = false;
        var run = function (e) {
          var Lt = vw.variant;
          if (isFn(e.variantUsage) && e.variantUsage(vw.track, Lt).length > 1 && isFn(e.forkVariant)) { var f = e.forkVariant(vw.track, Lt); if (f) { e.setPlay(vw.section, vw.track, f); Lt = f; } }
          ok = e.setVariantTiming(vw.track, Lt, patch) != null;
          if (also) also(e, vw, Lt);
          return ok;
        };
        if (isFn(ed.group)) ed.group(run); else run(ed);
        safe(function () { host.commit(); });
        st.sig = '';
        return ok;
      }
      // A1 2.7: up to 16 steps in sixteenths, 15 in triplets; triplet mode sets 12 steps and only CLEAR returns to sixteenths
      function setLength(d) {
        st.vw = view();
        var t = st.vw && st.vw.timing || { steps: STEPS, div: 16 }, max = t.div === 12 ? 15 : STEPS, n = clamp(t.steps + d, 1, max);
        if (n === t.steps) return;
        setTiming({ steps: n === STEPS ? null : n });
        if (st.sel >= n) st.sel = n - 1;
      }
      function setTriplet() {
        st.vw = view();
        var t = st.vw && st.vw.timing || { div: 16 };
        if (t.div === 12) { st.msg = 'back to sixteenths: CLEAR the pattern (as the machine)'; st.sig = ''; return; }
        setTiming({ div: 12, steps: 12 });
        if (st.sel >= 12) st.sel = 11;
      }
      function cmd(k) {
        st.vw = view();
        var c = cellAt(st.sel), i = st.sel, n = len();
        if (k === 'next' || k === 'back') {
          if (st.mode === 'pitch') { st.pi = (st.pi + (k === 'next' ? 1 : STEPS - 1)) % STEPS; var pp0 = syncPitches()[st.pi]; if (pp0) audition(pp0.note); }
          else st.sel = (st.sel + (k === 'next' ? 1 : n - 1)) % n;
          st.sig = ''; return;
        }
        if (st.mode === 'time' && (k === 'note' || k === 'tie' || k === 'rest')) { writeTime(k); return; }
        if (st.mode === 'pitch' && (k === 'down' || k === 'up' || k === 'accent' || k === 'slide')) {
          if (k === 'down' || k === 'up') { var want = k === 'up' ? 12 : -12; st.latch = st.latch === want ? 0 : want; st.sig = ''; return; }
          if (!(syncPitches()[st.pi])) { st.msg = 'pitch ' + (st.pi + 1) + ' is not written yet'; st.sig = ''; return; }
          writePitch(function (q) { if (k === 'accent') q.acc = !q.acc; else q.slide = !q.slide; });
          return;
        }
        if (k === 'down' || k === 'up') {
          var d = k === 'up' ? 12 : -12;
          if (c && isNum(c.note)) P.editCell(null, i, function (cell) { return cell && isNum(cell.note) ? { note: clamp(cell.note + d, 0, 127) } : undefined; });
          else st.oct = clamp(st.oct + d, 0, 120);
        } else if (k === 'accent' || k === 'slide') {
          var f = k === 'accent' ? 'acc' : 'slide';
          P.editCell(null, i, function (cell) { if (!cell) return undefined; var o = {}; o[f] = cell[f] ? null : true; return o; });
        } else if (k === 'note') {
          P.editCells(null, function (cells) {
            if (cells[i] && isNum(cells[i].note)) return [];
            var cont = tiesOf(cells), out = [];
            if (cont[i] != null) out.push([cont[i], { len: i - cont[i] > 1 ? i - cont[i] : null }]);
            out.push([i, { note: st.oct, vel: DEFAULT_VEL, len: 1 }]);
            return out;
          });
        } else if (k === 'rest') {
          P.editCells(null, function (cells) {
            var cont = tiesOf(cells);
            if (cont[i] != null) return [[cont[i], { len: i - cont[i] > 1 ? i - cont[i] : null }]];     // a rest inside a tie ends the tie before it
            return cells[i] ? [[i, null]] : [];
          });
        } else if (k === 'tie') {
          P.editCells(null, function (cells) {
            var cont = tiesOf(cells);
            if (cont[i] != null) return [[cont[i], { len: i - cont[i] > 1 ? i - cont[i] : null }]];     // already tied: untie from here
            if (i === 0) return [];
            var from = (cells[i - 1] && isNum(cells[i - 1].note)) ? i - 1 : cont[i - 1];
            if (from == null) return [];
            var out = [[from, { len: i - from + 1 }]];
            if (cells[i]) out.push([i, null]);
            return out;
          });
        } else if (k === 'clear') {               // A1 2.2 item 8: clearing also sets sixteenth steps and 16 steps
          var vt = st.vw && st.vw.timing, reset = vt && (vt.steps !== STEPS || vt.div !== 16) && !timingReason();
          if (reset) setTiming({ steps: null, div: null }, function (e, vw, Lt) { for (var j = 0; j < STEPS; j++) if (vw.cells[j]) e.setStep(vw.track, Lt, j, null); });
          else P.editCells(null, function (cells) { var out = []; cells.forEach(function (c2, j) { if (c2) out.push([j, null]); }); return out; });
          st.plist = []; st.pi = 0; st.sel = 0;
        }
        st.sig = '';
      }
      function view() {
        var vw = P.stepView(null);
        if (vw && vw.variant && vw.tr && vw.tr.variants[vw.variant]) vw.timing = timingOf(vw.tr.variants[vw.variant]);
        return vw;
      }
      function curStep() {
        if (!safe(function () { return host.transport.playing; }, false)) return -1;
        var vw = st.vw, v = vw && vw.variant && vw.tr ? vw.tr.variants[vw.variant] : null;
        if (!v || !vw.timing || (vw.timing.div === 16 && vw.timing.steps === v.cells.length)) return P.playStep();
        var p = safe(function () { return host.transport.pos(); }, null);
        return p && isNum(p.step) ? timingStep(v, p.barInSection, p.step % STEPS) : -1;
      }
      P.onUpdate(function () {
        if (P.state.frame % 4 === 0 || st.sig === '') st.vw = view();
        var vw = st.vw, edit = P.canEdit() && !!vw, n = len(), pm = st.mode === 'pitch', tm = st.mode === 'time';
        if (st.sel >= n) st.sel = n - 1;
        var tr = timingReason(), tmg = (vw && vw.timing) || { steps: STEPS, div: 16 };
        var sig = (vw ? vw.si + ':' + vw.variant + ':' + vw.bar + ':' + JSON.stringify(vw.cells) + ':' + tmg.steps + '/' + tmg.div : 'none') + '|' + st.sel + '|' + st.oct + '|' + edit + '|' + st.mode + '|' + st.pi + '|' + tr + '|' + st.msg + '|' + st.pend + '|' + st.latch + '|' + chainList().join('');
        if (sig !== st.sig) {
          st.sig = sig;
          var cells = vw ? vw.cells : [], cont = tiesOf(cells), pl = pm ? syncPitches() : null, used = 0;
          if (pm) cells.forEach(function (c2, j) { if (j < n && c2 && isNum(c2.note)) used++; });
          st.cont = cont;
          keys.forEach(function (k, i) {
            var c = cells[i] || null, note = c && isNum(c.note) ? c.note : null, tied = cont[i] != null, out = i >= n;
            if (pm) {                                   // the keys show the pitch list: slot i, used by a note step or waiting
              var p = pl[i] || null;
              k.nm.textContent = p ? noteName(p.note) : '·';
              k.nm.setAttribute('fill', p ? (i < used ? C.ink : '#6c6e72') : '#8a8c90');
              k.led.setAttribute('fill', p && i < used ? C.led : C.ledOff);
              k.tie.setAttribute('display', 'none');
              k.sel.setAttribute('display', i === st.pi ? 'inline' : 'none');
              k.ma.setAttribute('fill', p && p.acc ? C.orange : '#8a8c90');
              k.ms.setAttribute('fill', p && p.slide ? C.orange : '#8a8c90');
              k.b.g.setAttribute('aria-pressed', i === st.pi ? 'true' : 'false');
              k.b.g.setAttribute('aria-label', 'Pitch ' + (i + 1) + ': ' + (p ? noteName(p.note) + (p.acc ? ', accent' : '') + (p.slide ? ', slide' : '') + (i < used ? '' : ', waiting for a note step') : 'not written') + (i === st.pi ? ' (selected)' : ''));
            } else {
              k.nm.textContent = out ? '' : c ? noteName(note != null ? note : st.oct) : tied ? 'tie' : 'rest';
              k.nm.setAttribute('fill', c ? C.ink : tied ? C.orange : '#6c6e72');
              k.nm.setAttribute('font-weight', c ? '700' : '500');
              k.led.setAttribute('fill', out ? C.ledOff : c ? C.led : tied ? '#a8471a' : C.ledOff);
              k.tie.setAttribute('display', tied && !out ? 'inline' : 'none');
              k.sel.setAttribute('display', i === st.sel ? 'inline' : 'none');
              k.ma.setAttribute('fill', c && c.acc ? C.orange : '#8a8c90');
              k.ms.setAttribute('fill', c && c.slide ? C.orange : '#8a8c90');
              k.b.g.setAttribute('aria-pressed', i === st.sel ? 'true' : 'false');
              k.b.g.setAttribute('aria-label', 'Step ' + (i + 1) + ': ' + (out ? 'beyond the pattern length' : c ? noteName(note) + (c.acc ? ', accent' : '') + (c.slide ? ', slide' : '') + (c.len > 1 ? ', tied over ' + (Math.round(c.len) - 1) : '') : tied ? 'tie from step ' + (cont[i] + 1) : 'rest') + (i === st.sel ? ' (selected)' : ''));
            }
            k.b.g.setAttribute('opacity', out ? '0.35' : '1');
          });
          var c = cellAt(st.sel), selNote = c && isNum(c.note) ? c.note : null, selTied = cont[st.sel] != null;
          var pp = pm ? pl[st.pi] || null : null, litNote = pm ? (pp ? pp.note : null) : selNote;
          noteKeys.forEach(function (nk) {
            var lit = litNote != null && (litNote % 12) === (nk.semi % 12) && nk.semi !== 12;
            nk.b.rect.setAttribute('fill', lit ? '#f09a5c' : nk.fill);
            nk.b.setDisabled(!edit);
          });
          fbtn.accent.led.setAttribute('fill', (pm ? pp && pp.acc : c && c.acc) ? C.led : C.ledOff);
          fbtn.slide.led.setAttribute('fill', (pm ? pp && pp.slide : c && c.slide) ? C.led : C.ledOff);
          fbtn.tie.led.setAttribute('fill', !pm && selTied ? C.led : C.ledOff);
          fbtn.down.rect.setAttribute('fill', pm && st.latch < 0 ? RC.on : C.btn); fbtn.up.rect.setAttribute('fill', pm && st.latch > 0 ? RC.on : C.btn);
          ['down', 'up', 'accent', 'slide'].forEach(function (k) { fbtn[k].setDisabled(!edit || tm); });
          ['note', 'rest', 'tie'].forEach(function (k) { fbtn[k].setDisabled(!edit || pm); });
          fbtn.clear.setDisabled(!edit);
          ['back', 'next'].forEach(function (k) { fbtn[k].setDisabled(false); });
          fbtn.next.txt.textContent = tm || pm ? 'WRITE / NEXT' : 'NEXT';
          tbtn.forEach(function (b) { b.setDisabled(!edit); });
          modeBtn.forEach(function (b) { var on = b.mode === st.mode; b.g.setAttribute('aria-checked', on ? 'true' : 'false'); b.rect.setAttribute('fill', on ? RC.on : RC.btn); b.setDisabled(!P.canEdit()); });
          var curL = vw && vw.variant ? vw.variant : null, chl = chainList();
          patBtn.forEach(function (b, j) {
            var Lt = LETTERS303.charAt(j), on = curL === Lt, has_ = !!(vw && vw.tr && vw.tr.variants && vw.tr.variants[Lt]), inCh = chl.indexOf(Lt) >= 0, pend = st.pend === j;
            // a key whose pattern holds nothing (no variant yet) is drawn empty: a darker face, a dashed edge and a dim number
            // (still pressable: it starts that pattern), not like a key that failed to draw
            var empty = !has_ && !on && !inCh;
            b.g.setAttribute('aria-checked', on ? 'true' : 'false'); b.rect.setAttribute('fill', on ? RC.on : inCh ? '#8a4a22' : empty ? '#2a2a2c' : RC.btn);
            b.rect.setAttribute('stroke', pend ? RC.on : empty ? '#77777c' : 'rgba(0,0,0,.5)'); b.rect.setAttribute('stroke-width', pend ? 3 : 1);
            b.rect.setAttribute('stroke-dasharray', empty && !pend ? '4 3' : '');
            if (b.txt) b.txt.setAttribute('fill', empty ? '#8d8d92' : RC.ink);
            b.led.setAttribute('fill', has_ ? C.led : C.ledOff);
            b.g.setAttribute('aria-label', 'Pattern ' + (j + 1) + ' (' + Lt + (has_ ? '' : ', empty') + (inCh ? ', in the chain' : '') + (pend ? ', next' : '') + ')');
            b.setDisabled(!P.canEdit() || !vw);
          });
          lenTxt.textContent = String(tmg.steps);
          lenDown.setDisabled(!!tr || tmg.steps <= 1); lenUp.setDisabled(!!tr || tmg.steps >= STEPS);
          triBtn.setDisabled(!!tr);
          triBtn.g.setAttribute('aria-checked', tmg.div === 12 ? 'true' : 'false');
          triBtn.led.setAttribute('fill', tmg.div === 12 ? C.led : C.ledOff);
          [lenDown, lenUp, triBtn].forEach(function (b) { b.g.setAttribute('aria-description', tr ? 'unavailable: ' + tr : ''); });
          // the keys' octave, in the step names' own convention (scientific pitch: C4 = middle C = MIDI 60, so MIDI 36 is C2).
          // It is where the next note key writes: in STEP mode the selected step's octave (a rest: the last one used), in PITCH
          // and TIME mode the fixed key octave (st.oct) moved by a pending DOWN or UP. The pitch under the cursor can sit in
          // another octave, so it is not what this reads.
          var ko = pm || tm ? clamp(st.oct + (pm ? st.latch : 0), 0, 127) : (selNote != null ? Math.floor(selNote / 12) * 12 : st.oct);
          var on_ = Math.floor(ko / 12) - 1;
          octTxt.textContent = 'OCTAVE ' + on_;
          hint.textContent = 'keys C' + on_ + ' to B' + on_ + ' · ' + HINT[st.mode];
          var t;
          if (pm) t = 'PITCH ' + (st.pi + 1) + '  ·  ' + (pp ? noteName(pp.note) + (pp.acc ? '  ·  accent' : '') + (pp.slide ? '  ·  slide' : '') : 'not written') + '  ·  ' + used + ' note steps';
          else t = (tm ? 'TIME ' : 'STEP ') + (st.sel + 1) + (n < STEPS ? '/' + n : '') + '  ·  ' + (c ? noteName(selNote) + (c.acc ? '  ·  accent' : '') + (c.slide ? '  ·  slide' : '') + (c.len > 1 ? '  ·  tied over ' + (Math.round(c.len) - 1) : '') : selTied ? 'tie from step ' + (cont[st.sel] + 1) : 'rest');
          t += '   —   ';
          if (!vw) t += P.canEdit() ? 'no pattern' : 'step editing is in the main window';
          else t += 'section ' + vw.section + (vw.variant ? '  ·  pattern ' + vw.variant + (vw.bars > 1 ? '  ·  bar ' + (vw.bar + 1) + '/' + vw.bars : '') + (tmg.div === 12 ? '  ·  triplet' : '') : '  ·  not playing here yet');
          if (st.msg) { t += '  ·  ' + st.msg; st.msg = ''; }
          info.textContent = t;
        }
        var step = curStep();
        if (st.pend != null && (step === 0 && st.cur !== 0 || !safe(function () { return host.transport.playing; }, false))) { var pj = st.pend; st.pend = null; st.pendNow = true; selectPattern(pj); }
        if (step !== st.cur) { st.cur = step; keys.forEach(function (k, i) { k.cur.setAttribute('display', i === step ? 'inline' : 'none'); k.led.setAttribute('stroke', i === step ? '#fff' : 'none'); }); }
        var pl2 = step >= 0 || !!safe(function () { return host.transport.playing; }, false);
        if (pl2 !== st.playing) { st.playing = pl2; fbtn.run.led.setAttribute('fill', pl2 ? C.led : C.ledOff); }
        var bt = isNum(tempo.v) ? (Math.round(tempo.v * 10) / 10).toFixed(1) + ' BPM' : '';
        if (bpm.textContent !== bt) bpm.textContent = bt;
      });
      return { st: st, mode: setMode, pattern: selectPattern, length: setLength, triplet: setTriplet, cmd: cmd };
    }
  });

  Panels.b3 = true;                     // the RC-303 draws B1's filterModel row (FILTER DRAFT / CIRCUIT on the sequencer row)

  // ------------------------------------------------------------------ step sequencer for the RC-D (mono) and RC-106 (poly)
  // On the panel in the manner of current analogue monos: up to 32 steps (the variant's bars, 1 or 2) shown 16 at a time with a
  // PAGE key; per step a note (mono) or a chord of up to six notes (poly: cell.notes, cell.note = the lowest), rest, tie (the note
  // before gets a longer len), accent (vel 1), glide (cell.slide) and ratchet (cell.rep 2..4) on the mono, COPY (chord memory:
  // the step's chord to the next step) on the poly; transpose, clear, length; REC makes the panel's keyboard write the selected
  // step (the solo pages pass opts.rec; a DAW window starts with it off). Every edit is one ed.group = one undo entry, then commit.
  var CHORDS = [[[0, 4, 7], ''], [[0, 3, 7], 'm'], [[0, 4, 7, 10], '7'], [[0, 4, 7, 11], 'maj7'], [[0, 3, 7, 10], 'm7'], [[0, 2, 7], 'sus2'],
    [[0, 5, 7], 'sus4'], [[0, 3, 6], 'dim'], [[0, 4, 8], 'aug'], [[0, 4, 7, 9], '6'], [[0, 3, 7, 9], 'm6'], [[0, 2, 4, 7, 10], '9'],
    [[0, 2, 3, 7, 10], 'm9'], [[0, 2, 4, 7, 11], 'maj9'], [[0, 2, 4, 7], 'add9'], [[0, 3, 6, 10], 'm7b5'], [[0, 3, 6, 9], 'dim7'],
    [[0, 5, 7, 10], '7sus4'], [[0, 2, 3, 7], 'madd9'], [[0, 7], '5']];
  function chordName(notes) {
    if (!notes || !notes.length) return '';
    var ns = notes.slice().sort(function (a, b) { return a - b; }), bass = ((ns[0] % 12) + 12) % 12, pcs = [];
    ns.forEach(function (n) { var p = ((n % 12) + 12) % 12; if (pcs.indexOf(p) < 0) pcs.push(p); });
    if (pcs.length === 1) return noteName(ns[0]) + (ns.length > 1 ? ' oct' : '');
    for (var pass = 0; pass < 2; pass++) for (var i = 0; i < pcs.length; i++) {      // pass 1: the fifth may be left out
      var r = pcs[i], rel = pcs.map(function (p) { return (p - r + 12) % 12; });
      if (pass && rel.indexOf(7) < 0) rel.push(7); else if (pass) continue;
      var set = rel.sort(function (a, b) { return a - b; }).join();
      for (var k = 0; k < CHORDS.length; k++) if (CHORDS[k][0].join() === set) return NOTE_NAMES[r] + CHORDS[k][1] + (r !== bass ? '/' + NOTE_NAMES[bass] : '');
    }
    return noteName(ns[0]) + '+' + (pcs.length - 1);
  }
  function notesOf(c) { return !c ? [] : (c.notes && c.notes.length ? c.notes.slice() : isNum(c.note) ? [c.note] : []); }
  function synthSeq(P, cfg) {
    var host = P.host, poly = !!cfg.poly, B = cfg.box, C = cfg.colours, svg = P.svg;
    var st = { sel: 0, page: 0, rec: !!P.opts.rec, sig: '', vw: null, cur: -2, playing: null, oct: cfg.oct || 48, msg: '' };
    var g = P.g(svg, { 'class': 'pn-seq', 'data-seq': poly ? 'poly' : 'mono' });
    P.el('rect', { x: B.x, y: B.y, width: B.w, height: B.h, rx: 4, fill: C.bed, stroke: '#000' }, g);
    P.el('rect', { x: B.x + 6, y: B.y + 6, width: B.w - 12, height: 26, rx: 2, fill: C.info }, g);
    var info = P.text(g, B.x + 16, B.y + 23, '', { 'text-anchor': 'start', fill: C.infoInk, 'font-size': 12.5, 'font-weight': 600, 'class': 'pn-info' });
    var per = B.per, rows = 16 / per, pitch = (B.w - 12) / per, kw = Math.min(pitch - 8, 96), kh = B.keyH, rowH = 36 + kh + 22, keys = [];
    for (var k = 0; k < 16; k++) (function (k) {
      var ky = B.y + 38 + Math.floor(k / per) * rowH + 30, kx = B.x + 6 + pitch * (k % per) + (pitch - kw) / 2, cx = kx + kw / 2;
      var nm = P.text(g, cx, ky - 18, '', { fill: C.ink, 'font-size': poly ? 11 : 11.5, 'font-weight': 700 });
      var led = P.el('circle', { cx: cx, cy: ky - 7, r: 3.6, fill: C.ledOff }, g);
      var b = P.button(g, { x: kx, y: ky, w: kw, h: kh, rx: 4, fill: k % 4 === 0 ? C.key4 : C.key, cls: 'pn-key pn-seqkey', label: '', size: 12, ink: C.keyInk, aria: 'Step',
        onClick: function (e) { st.sel = st.page * 16 + k; st.sig = ''; if (e && e.shiftKey && !poly) cmd('accent'); } });
      var num = P.text(b.g, kw / 2, kh / 2 + 4.5, '', { fill: C.keyInk, 'font-size': 12, 'font-weight': 700 });
      var tie = P.el('rect', { x: kx - (pitch - kw) / 2 - 2, y: ky + kh / 2 - 3, width: (pitch - kw) + 4, height: 6, rx: 3, fill: C.hot, display: 'none', 'pointer-events': 'none' }, g);
      var sel = P.el('rect', { x: kx - 3, y: ky - 3, width: kw + 6, height: kh + 6, rx: 6, fill: 'none', stroke: C.hot, 'stroke-width': 2.6, display: 'none', 'pointer-events': 'none' }, g);
      var cur = P.el('rect', { x: kx + 4, y: ky + kh + 3, width: kw - 8, height: 3, fill: '#ffffff', display: 'none' }, g);
      var fl = P.text(g, cx, ky + kh + 17, '', { fill: C.flag, 'font-size': 9.5, 'font-weight': 800, 'letter-spacing': 1 });
      keys.push({ b: b, nm: nm, led: led, sel: sel, cur: cur, tie: tie, fl: fl, num: num });
    })(k);
    // function keys: [cmd, label, aria]
    var FN = poly
      ? [['rec', 'REC', 'Record: the keyboard writes the selected step'], ['back', 'BACK', 'Select the previous step'], ['next', 'NEXT', 'Select the next step'],
         ['rest', 'REST', 'Make the selected step a rest'], ['tie', 'TIE', 'Tie the selected step to the chord before it (press again to untie)'],
         ['copy', 'COPY ▸', 'Copy the selected chord to the next step'], ['page', 'PAGE', 'Show steps 1 to 16 or 17 to 32'], ['length', 'LENGTH', 'Pattern length 16 or 32 steps'],
         ['t-12', '−OCT', 'Transpose the whole pattern an octave down'], ['t-1', '−1', 'Transpose the whole pattern a semitone down'], ['t1', '+1', 'Transpose the whole pattern a semitone up'],
         ['t12', '+OCT', 'Transpose the whole pattern an octave up'], ['clear', 'CLEAR', 'Clear the whole pattern'], ['run', 'RUN / STOP', 'Start or stop the song']]
      : [['rec', 'REC', 'Record: the keyboard writes the selected step'], ['back', 'BACK', 'Select the previous step'], ['next', 'NEXT', 'Select the next step'],
         ['rest', 'REST', 'Make the selected step a rest'], ['tie', 'TIE', 'Tie the selected step to the note before it (press again to untie)'],
         ['accent', 'ACCENT', 'Accent on the selected step'], ['glide', 'GLIDE', 'Glide from the selected step into the next note'], ['ratchet', 'RATCHET', 'Ratchet the selected step: 2, 3, 4 repeats, then off'],
         ['page', 'PAGE', 'Show steps 1 to 16 or 17 to 32'], ['length', 'LENGTH', 'Pattern length 16 or 32 steps'],
         ['t-12', '−OCT', 'Transpose the whole pattern an octave down'], ['t-1', '−1', 'Transpose the whole pattern a semitone down'], ['t1', '+1', 'Transpose the whole pattern a semitone up'],
         ['t12', '+OCT', 'Transpose the whole pattern an octave up'], ['clear', 'CLEAR', 'Clear the whole pattern'], ['run', 'RUN / STOP', 'Start or stop the song']];
    var cols = B.btnCols, bp = (B.w - 12) / cols, bw = bp - 8, by0 = B.y + 38 + rows * rowH + 4, fb = {};
    FN.forEach(function (f, i) {
      var bx = B.x + 6 + bp * (i % cols) + 4, byy = by0 + Math.floor(i / cols) * (B.btnH + 10);
      var b = P.button(g, { x: bx, y: byy, w: bw, h: B.btnH, rx: 4, label: f[1], size: B.btnSize || 10.5, fill: f[0] === 'run' || f[0] === 'rec' ? C.btnHi : C.btn, ink: C.btnInk || C.keyInk, aria: f[2], cls: 'pn-fn',
        onClick: f[0] === 'run' ? P.transportToggle : function () { cmd(f[0]); } });
      if (/^(rec|accent|glide|tie|ratchet|run|page|length)$/.test(f[0])) b.led = P.el('circle', { cx: bx + bw - 8, cy: byy + 8, r: 3.4, fill: C.ledOff }, g);
      fb[f[0]] = b;
    });
    fb.run.setDisabled(!P.canTransport());

    // ---- the document: the whole variant this section plays (1 or 2 bars)
    function view() {
      if (!P.canEdit() && !isFn(host.document)) return null;
      var d = safe(function () { return host.document(); }, null);
      if (!d || !d.sections || !d.sections.length) return null;
      var p = safe(function () { return host.transport.pos(); }, null) || { section: 0, barInSection: 0 };
      var si = curIndex(p, d.sections), sec = d.sections[si], tr = findTrack(d, P.device.track);
      if (!tr) return null;
      var vn = variantName(sec, tr.name), v = vn && tr.variants ? tr.variants[vn] : null, cells = [], i;
      var bars = v ? Math.max(1, Math.min(2, v.bars || 1)) : 1;
      for (i = 0; i < bars * STEPS; i++) cells.push(v ? (v.cells[i] || null) : null);
      return { section: sec.name, si: si, track: tr.name, variant: v ? vn : null, bars: bars, cells: cells, tr: tr };
    }
    function n() { return st.vw ? st.vw.cells.length : STEPS; }
    // fn(cells, bars) -> {list: [[index, cell|null, replace?]], bars} | null; one group, one undo entry
    function edit(fn) {
      if (!P.canEdit()) return false;
      var vw = view(); if (!vw) return false;
      var res = fn(vw.cells.slice(), vw.bars);
      if (!res || (!(res.list && res.list.length) && !res.bars)) return false;
      var ed = safe(function () { return host.editor(); }, null); if (!ed) return false;
      var run = function (e) {
        var L = vw.variant;
        if (!L) {
          var ks = vw.tr.variants ? Object.keys(vw.tr.variants).sort() : [];
          L = ks.indexOf('A') >= 0 || !ks.length ? 'A' : ks[0];
          e.setPlay(vw.section, vw.track, L);
          if (!e.track(vw.track).variants[L]) e.setVariantBars(vw.track, L, 1, 'empty');
        } else if (isFn(e.variantUsage) && e.variantUsage(vw.track, L).length > 1 && isFn(e.forkVariant)) {
          var f = e.forkVariant(vw.track, L); if (f) { e.setPlay(vw.section, vw.track, f); L = f; }
        }
        if (res.bars && res.bars !== vw.bars && isFn(e.setVariantBars)) e.setVariantBars(vw.track, L, res.bars, res.fill || 'repeat');
        (res.list || []).forEach(function (it) {
          if (it[2] || it[1] === null) e.setStep(vw.track, L, it[0], null);
          if (it[1]) e.setStep(vw.track, L, it[0], it[1]);
        });
        return true;
      };
      if (isFn(ed.group)) ed.group(run); else run(ed);
      safe(function () { host.commit(); });
      st.sig = '';
      return true;
    }
    function untie(cont, i) { return [cont[i], { len: i - cont[i] > 1 ? i - cont[i] : null }]; }
    function advance() { if (st.rec) st.sel = (st.sel + 1) % n(); }
    function enter(notes, e) {                  // the keyboard: mono sets the note and moves on; poly toggles chord notes
      if (!st.rec || !P.canEdit()) return;
      var i = st.sel;
      edit(function (cells) {
        var cont = tiesOf(cells), out = [], c = cells[i];
        if (cont[i] != null) out.push(untie(cont, i));
        if (!poly) { out.push([i, c ? { note: notes[0], notes: null } : { note: notes[0], vel: DEFAULT_VEL, len: 1 }]); return { list: out }; }
        var cur = notesOf(c);
        if (notes.length > 1) notes.forEach(function (m) { if (cur.indexOf(m) < 0 && cur.length < 6) cur.push(m); });
        else if (cur.indexOf(notes[0]) >= 0) cur.splice(cur.indexOf(notes[0]), 1);
        else if (cur.length < 6) cur.push(notes[0]);
        else { st.msg = 'six notes is the most a step holds'; return null; }
        cur.sort(function (a, b) { return a - b; });
        if (!cur.length) out.push([i, null]);
        else out.push([i, c ? { note: cur[0], notes: cur.length > 1 ? cur : null } : { note: cur[0], notes: cur.length > 1 ? cur : null, vel: DEFAULT_VEL, len: 1 }]);
        return { list: out };
      });
      if (!poly) advance();
      st.page = Math.floor(st.sel / 16); st.sig = '';
    }
    function cmd(k) {
      var i = st.sel, N = n();
      if (k === 'next' || k === 'back') { st.sel = (i + (k === 'next' ? 1 : N - 1)) % N; st.page = Math.floor(st.sel / 16); st.sig = ''; return; }
      if (k === 'rec') { st.rec = !st.rec; st.sig = ''; return; }
      if (k === 'page') { if (N > 16) { st.page = st.page ? 0 : 1; st.sel = st.page * 16 + (st.sel % 16); } st.sig = ''; return; }
      if (k === 'length') {
        edit(function (cells, bars) { return { bars: bars === 2 ? 1 : 2, fill: 'repeat' }; });
        if (st.sel >= n()) st.sel = st.sel % 16;
        st.page = Math.floor(st.sel / 16);
      } else if (k === 'accent') {
        edit(function (cells) { var c = cells[i]; if (!c) return null; return { list: [[i, c.acc ? { acc: null, vel: DEFAULT_VEL } : { acc: true, vel: 1 }]] }; });
      } else if (k === 'glide') {
        edit(function (cells) { var c = cells[i]; if (!c) return null; return { list: [[i, { slide: c.slide ? null : true }]] }; });
      } else if (k === 'ratchet') {
        edit(function (cells) { var c = cells[i]; if (!c) return null; var r = c.rep > 1 ? c.rep : 1; return { list: [[i, { rep: r >= 4 ? null : r + 1 }]] }; });
      } else if (k === 'rest') {
        edit(function (cells) { var cont = tiesOf(cells); if (cont[i] != null) return { list: [untie(cont, i)] }; return cells[i] ? { list: [[i, null]] } : null; });
        advance();
      } else if (k === 'tie') {
        edit(function (cells) {
          var cont = tiesOf(cells);
          if (cont[i] != null) return { list: [untie(cont, i)] };
          if (i === 0) return null;
          var from = (cells[i - 1] && isNum(cells[i - 1].note)) ? i - 1 : cont[i - 1];
          if (from == null) return null;
          var out = [[from, { len: i - from + 1 }]];
          if (cells[i]) out.push([i, null]);
          return { list: out };
        });
        advance();
      } else if (k === 'copy') {
        var to = (i + 1) % N;
        edit(function (cells) { var c = cells[i]; return { list: [[to, c ? JSON.parse(JSON.stringify(c)) : null, true]] }; });
        st.sel = to;
      } else if (/^t-?\d+$/.test(k)) {
        var d = +k.slice(1);
        edit(function (cells) {
          var out = [];
          cells.forEach(function (c, j) {
            if (!c || !isNum(c.note)) return;
            var p = { note: clamp(c.note + d, 0, 127) };
            if (c.notes && c.notes.length) p.notes = c.notes.map(function (m) { return clamp(m + d, 0, 127); });
            out.push([j, p]);
          });
          return { list: out };
        });
        st.oct = clamp(st.oct + d - (d % 12), 0, 120);
      } else if (k === 'clear') {
        edit(function (cells) { var out = []; cells.forEach(function (c, j) { if (c) out.push([j, null]); }); return { list: out }; });
      }
      st.page = Math.floor(st.sel / 16);
      st.sig = '';
    }
    var api = { st: st, enter: enter, cmd: cmd, keyboard: null };
    P.onUpdate(function () {
      if (P.state.frame % 4 === 0 || st.sig === '') st.vw = view();
      var vw = st.vw, edit_ = P.canEdit() && !!vw, N = n();
      if (st.sel >= N) { st.sel = st.sel % 16; st.page = 0; }
      if (st.page * 16 >= N) st.page = 0;
      var sig = (vw ? vw.si + ':' + vw.variant + ':' + JSON.stringify(vw.cells) : 'none') + '|' + st.sel + '|' + st.page + '|' + st.rec + '|' + edit_ + '|' + st.msg;
      if (sig !== st.sig) {
        st.sig = sig;
        var cells = vw ? vw.cells : [], cont = tiesOf(cells);
        keys.forEach(function (kk, k) {
          var i = st.page * 16 + k, c = cells[i] || null, ns = notesOf(c), tied = cont[i] != null;
          kk.num.textContent = String(i + 1);
          kk.nm.textContent = c ? (poly ? chordName(ns) : noteName(ns[0])) : tied ? 'tie' : 'rest';
          kk.nm.setAttribute('fill', c ? C.ink : tied ? C.hot : C.dim);
          kk.led.setAttribute('fill', c ? C.led : tied ? C.ledTie : C.ledOff);
          kk.tie.setAttribute('display', tied ? 'inline' : 'none');
          kk.sel.setAttribute('display', i === st.sel ? 'inline' : 'none');
          kk.fl.textContent = !c ? '' : poly ? (ns.length > 1 ? ns.length + ' notes' : '1 note') : ((c.acc ? 'A ' : '') + (c.slide ? 'G ' : '') + (c.rep > 1 ? '×' + c.rep : '')).trim();
          kk.b.g.setAttribute('aria-pressed', i === st.sel ? 'true' : 'false');
          var desc = c ? (poly ? chordName(ns) + ' (' + ns.map(noteName).join(' ') + ')' : noteName(ns[0]) + (c.acc ? ', accent' : '') + (c.slide ? ', glide' : '') + (c.rep > 1 ? ', ratchet ' + c.rep : '')) + (c.len > 1 ? ', tied over ' + (Math.round(c.len) - 1) : '') : tied ? 'tie from step ' + (cont[i] + 1) : 'rest';
          kk.b.g.setAttribute('aria-label', 'Step ' + (i + 1) + ': ' + desc + (i === st.sel ? ' (selected)' : ''));
        });
        var c = cells[st.sel] || null, ns = notesOf(c), selTied = cont[st.sel] != null;
        if (api.keyboard) api.keyboard.mark(ns);
        var on = function (b, v) { if (b && b.led) b.led.setAttribute('fill', v ? C.led : C.ledOff); };
        on(fb.rec, st.rec); on(fb.tie, selTied); on(fb.accent, c && c.acc); on(fb.glide, c && c.slide); on(fb.ratchet, c && c.rep > 1);
        on(fb.page, st.page === 1); on(fb.length, N > 16);
        if (fb.ratchet) fb.ratchet.txt.textContent = c && c.rep > 1 ? 'RATCHET ×' + c.rep : 'RATCHET';
        fb.page.txt.textContent = N > 16 ? 'PAGE ' + (st.page + 1) + '/2' : 'PAGE 1/1';
        fb.length.txt.textContent = 'LENGTH ' + N;
        Object.keys(fb).forEach(function (kk) { if (kk !== 'run' && kk !== 'back' && kk !== 'next' && kk !== 'rec' && kk !== 'page') fb[kk].setDisabled(!edit_); });
        fb.rec.setDisabled(!P.canEdit());
        var t = 'STEP ' + (st.sel + 1) + '/' + N + '  ·  ' + (c ? (poly ? chordName(ns) + '  (' + ns.map(noteName).join(' ') + ')' : noteName(ns[0]) + (c.acc ? '  ·  accent' : '') + (c.slide ? '  ·  glide' : '') + (c.rep > 1 ? '  ·  ratchet ' + c.rep : '')) + (c.len > 1 ? '  ·  tied over ' + (Math.round(c.len) - 1) : '') : selTied ? 'tie from step ' + (cont[st.sel] + 1) : 'rest');
        if (!vw) t += '   —   ' + (P.canEdit() ? 'no pattern' : 'step editing is in the main window');
        else t += '   —   ' + (vw.variant ? 'pattern ' + vw.variant : 'not playing here yet') + (st.rec ? '  ·  REC: keys write' + (poly ? ' (tap to add or remove)' : '') : '  ·  keys audition');
        if (st.msg) { t += '  ·  ' + st.msg; st.msg = ''; }
        info.textContent = t;
      }
      var step = -1, playing = !!safe(function () { return host.transport.playing; }, false);
      if (playing) {
        var p = safe(function () { return host.transport.pos(); }, null);
        if (p && isNum(p.step)) step = ((p.barInSection || 0) % Math.max(1, N / 16)) * 16 + (p.step % 16);
      }
      if (step !== st.cur) {
        st.cur = step;
        keys.forEach(function (kk, k) { var on = st.page * 16 + k === step; kk.cur.setAttribute('display', on ? 'inline' : 'none'); kk.led.setAttribute('stroke', on ? '#fff' : 'none'); });
        if (fb.page.led && N > 16 && step >= 0) fb.page.led.setAttribute('fill', Math.floor(step / 16) === 1 ? C.led : C.ledOff);
      }
      if (playing !== st.playing) { st.playing = playing; fb.run.led.setAttribute('fill', playing ? C.led : C.ledOff); }
    });
    return api;
  }
  // octave shift keys for a keyboard strip (portrait arrangements show fewer keys)
  function octaveKeys(P, parent, x, y, w, h, kb, C, lo, hi) {
    var bw = Math.min(56, w / 3);
    P.text(parent, x + w / 2, y + h / 2 - 3, 'KEYS', { fill: C.ink, 'font-size': 9, 'font-weight': 700, 'letter-spacing': 1 });
    var lbl = P.text(parent, x + w / 2, y + h / 2 + 12, '', { fill: C.ink, 'font-size': 11, 'font-weight': 700 });
    function paint() { lbl.textContent = noteName(lo + kb.offset()) + '\u2013' + noteName(hi + kb.offset()); }
    P.button(parent, { x: x, y: y, w: bw, h: h, rx: 4, label: '\u2212OCT', size: 11, fill: '#3a3a3d', ink: '#eee', aria: 'Keyboard an octave down', onClick: function () { kb.shift(-12); paint(); } });
    P.button(parent, { x: x + w - bw, y: y, w: bw, h: h, rx: 4, label: '+OCT', size: 11, fill: '#3a3a3d', ink: '#eee', aria: 'Keyboard an octave up', onClick: function () { kb.shift(12); paint(); } });
    paint();
  }


  // ------------------------------------------------------------------ RC-D
  var CD = { wood: '#5a3520', woodHi: '#7a4a2c', woodLo: '#3e2414', face: '#141414', ink: '#ecebe4', line: '#bdbbb2', blue: '#3a6fc4', orange: '#e2742a', ivory: '#e9e1c8' };
  var SEQCOL = { bed: '#121110', info: '#2b2b2d', infoInk: '#f0efe9', ink: '#ecebe4', dim: '#77756e', key: '#2a2a2c', key4: '#3b3b40', keyInk: '#ecebe6', hot: '#e2742a',
    led: '#ff4a1a', ledOff: '#40261a', ledTie: '#a8471a', flag: '#f0a060', btn: '#2e2e31', btnHi: '#4a4a4f' };
  // Two arrangements. Landscape: the face as before (five sections in a row), the step sequencer strip, then the keyboard bed.
  // Portrait: the same five sections placed in three rows (oscillator bank + controllers, modifiers + output, mixer + the wheels
  // and the keyboard's octave keys), the sequencer (8 keys a row), then a shorter keyboard. Sections are drawn in their landscape
  // coordinates inside groups placed with P.place, so both arrangements carry the same controls.
  var LDD = {
    landscape: { w: 1400, h: 908, rows: [[62, 14, 1276, 452]], place: {},
      seq: { x: 62, y: 476, w: 1276, h: 200, per: 16, keyH: 46, btnCols: 16, btnH: 36, btnSize: 9.5 }, bed: 206 },
    portrait: { w: 560, h: 2082, rows: [[4, 10, 552, 452], [4, 466, 552, 452], [4, 922, 552, 452]],
      place: { osc: [-228, -4], ctrl: [314, -4], mod: [-842, 452], out: [-838, 452], mix: [-592, 908], wheels: [222, 452] },
      seq: { x: 4, y: 1380, w: 552, h: 490, per: 8, keyH: 56, btnCols: 4, btnH: 44, btnSize: 11 }, bedY: 1876, oct: [290, 1240, 240, 50] }
  };
  Panels.define('rcd', {
    label: 'RC-D mono synthesizer', size: { w: 1400, h: 908 }, win: { w: 1120 },
    layouts: { landscape: { w: 1400, h: 908 }, portrait: { w: 560, h: 2082 } },
    match: function (d) { return d.kind === 'instrument' && d.type === 'modeld'; },
    build: function (P) {
      var svg = P.svg, C = CD, port = P.layout === 'portrait', L = LDD[port ? 'portrait' : 'landscape'], W = L.w, H = L.h, G = svg;
      function cheek(x) {
        P.el('rect', { x: x, y: 0, width: 56, height: H, rx: 8, fill: C.wood }, svg);
        for (var k = 0; k < 9; k++) P.el('path', { d: 'M' + (x + 6 + k * 5.5) + ' 0 Q' + (x + 12 + k * 5) + ' ' + (H / 2) + ' ' + (x + 4 + k * 6) + ' ' + H, stroke: k % 2 ? C.woodHi : C.woodLo, 'stroke-width': 1.4, fill: 'none', opacity: 0.7 }, svg);
      }
      if (port) {
        P.el('rect', { x: 0, y: 0, width: W, height: H, rx: 10, fill: '#0c0a09' }, svg);
        P.el('rect', { x: 0, y: 0, width: W, height: 4, fill: C.wood }, svg); P.el('rect', { x: 0, y: H - 4, width: W, height: 4, fill: C.wood }, svg);
      } else { P.el('rect', { x: 40, y: 0, width: 1320, height: H, fill: '#0c0a09' }, svg); cheek(0); cheek(1344); }
      var defs = P.el('defs', null, svg), pat = P.el('pattern', { id: 'pn-tex-' + Math.floor(Math.random() * 1e9), width: 6, height: 6, patternUnits: 'userSpaceOnUse' }, defs);
      P.el('rect', { width: 6, height: 6, fill: C.face }, pat);
      P.el('circle', { cx: 1.5, cy: 1.5, r: 0.7, fill: '#1e1e1e' }, pat); P.el('circle', { cx: 4.5, cy: 4, r: 0.6, fill: '#0a0a0a' }, pat);
      L.rows.forEach(function (r) {
        P.el('rect', { x: r[0], y: r[1], width: r[2], height: r[3], rx: 3, fill: 'url(#' + pat.getAttribute('id') + ')', stroke: '#2a2a2a' }, svg);
        P.el('rect', { x: r[0], y: r[1] + r[3] - 36, width: r[2], height: 36, fill: 'rgba(255,255,255,.03)' }, svg);
      });
      function group(name) { var pl = L.place[name] || [0, 0]; G = P.place(P.g(svg, { 'class': 'pn-sec', 'data-sec': name }), pl[0], pl[1]); return G; }
      var ks = { skirt: '#1a1a1a', cap: '#c3c6ca', capR: 0.5, capShine: 'rgba(255,255,255,.35)', flutes: 18, dot: true, dotR: 0.38, dotSize: 2.1, pointer: '#ffffff', sweep: 300, ticks: 11, tick: C.line, label: C.ink, numSize: 8, numR: 16 };
      var big = Object.assign({}, ks, { capR: 0.58 }), N10 = ['0', '2', '4', '6', '8', '10'], N5 = ['-5', '-3', '-1', '+1', '+3', '+5'];
      var wedgeSt = { skirt: '#151515', wedge: '#1d1d1d', pointer: C.ivory, ticks: 6, tick: C.line, label: C.ink, shine: false };
      var K = function (x, y, p, cap, o) { o = o || {}; return P.knob(G, Object.assign({ x: x, y: y, r: o.r || 22, param: p, label: cap.toLowerCase(), caption: cap, captionY: -(o.r || 22) - 24, captionSize: 9.5, style: o.st || ks, numbers: o.numbers || N10 }, o.extra || {})); };
      var R = function (x, y, p, cap, colour, values, aria) {
        var t = P.toggle(G, { x: x, y: y, w: 18, h: 30, param: p, label: aria || cap.toLowerCase(), values: values, draw: rocker(colour) });
        if (t && cap) P.text(G, x, y + 30, cap, { fill: C.ink, 'font-size': 8.5, 'font-weight': 700 });
        return t;
      };
      // Printed scales as the reissue manual shows them (RM p.16 and p.28, rendered at 400 dpi and counted): numbers where the manual
      // prints them, ticks where it has ticks, the travel is the engine row's own. CUTOFF: 11 ticks, numbers -4 -2 0 2 4 (the end ticks,
      // -5 and +5, carry none); TUNE: 11 ticks, numbers -2 -1 0 1 2 on ticks 1, 3, 5, 7, 9 (the end ticks carry none); FREQUENCY: 17 ticks,
      // numbers -7 to 7 at the odd ticks (the end ticks, beyond 7, carry none). The manual's text gives no range for TUNE or FREQUENCY.
      function atPos(param, list) {      // [[position 0..1 along the travel, text]] -> [[value, text]] on the row's range
        var e = P.voice(null).entry(param); if (!e) return [];
        return list.map(function (n) { return [e.min + n[0] * (e.max - e.min), n[1]]; });
      }
      function signed(v) { var x = Math.round(v * 10) / 10; return (x > 0 ? '+' : '') + x.toFixed(1); }
      var CUT_AT = [-4, -2, 0, 2, 4].map(function (m) { return [m, String(m)]; });
      var TUNE_AT = atPos('tune', [[0.1, '-2'], [0.3, '-1'], [0.5, '0'], [0.7, '1'], [0.9, '2']]);
      var FREQ_AT = {}; [2, 3].forEach(function (n) { FREQ_AT[n] = atPos('osc' + n + 'Detune', [-7, -5, -3, -1, 1, 3, 5, 7].map(function (v) { return [(v + 8) / 16, String(v)]; })); });
      var SECS = '#e8a460';                         // the seconds half of the contour dials is printed apart from the milliseconds
      var TIME_AT = [[1, '10'], [2, '200'], [4, '600'], [6, '1', SECS], [8.5, '5', SECS], [10, '10', SECS]];   // M-SEC then SEC, where the engine reads them (timePts)
      var GLYPH = { tri: 'M-6 3 L-3 -3 L0 3 L3 -3 L6 3', shark: 'M-6 3 L-2 -3 L0 3 L4 -3 L6 3', revsaw: 'M-6 -3 L0 3 L0 -3 L6 3', saw: 'M-6 3 L0 -3 L0 3 L6 -3',
        square: 'M-6 3 V-3 H0 V3 H6 V-3', wide: 'M-6 3 V-3 H-2 V3 H6', narrow: 'M-6 3 V-3 H-4 V3 H6' };
      function glyph(v) { return GLYPH[v] || null; }
      var WNAME = { tri: 'Triangle', shark: 'Triangle / sawtooth', revsaw: 'Reverse sawtooth', saw: 'Sawtooth', square: 'Square (pulse 1)', wide: 'Wide rectangle (pulse 2)', narrow: 'Narrow rectangle (pulse 3)' };
      function section(x0, x1, title) {
        P.el('line', { x1: x0 + 8, x2: x1 - 8, y1: 444, y2: 444, stroke: C.line, 'stroke-width': 1 }, G);
        P.el('line', { x1: x0 + 8, x2: x0 + 8, y1: 436, y2: 444, stroke: C.line, 'stroke-width': 1 }, G);
        P.el('line', { x1: x1 - 8, x2: x1 - 8, y1: 436, y2: 444, stroke: C.line, 'stroke-width': 1 }, G);
        P.el('rect', { x: (x0 + x1) / 2 - title.length * 4.6 - 8, y: 436, width: title.length * 9.2 + 16, height: 18, fill: C.face }, G);
        P.text(G, (x0 + x1) / 2, 448, title, { fill: C.ink, 'font-size': 10.5, 'font-weight': 700, 'letter-spacing': 2 });
        if (x0 > 62 && !port) P.el('line', { x1: x0, x2: x0, y1: 28, y2: 420, stroke: '#3a3a3a', 'stroke-width': 1 }, G);
      }
      // CONTROLLERS
      group('ctrl'); section(62, 236, 'CONTROLLERS');
      K(120, 92, 'tune', 'TUNE', { numbers: [], extra: { numbersAt: TUNE_AT } });
      K(120, 212, 'glide', 'GLIDE');
      K(120, 332, 'modMix', 'MOD MIX', { numbers: ['OSC3', '', '', '', '', 'NOISE'] });
      R(198, 120, 'oscMod', 'OSC MOD', C.orange, null, 'oscillator modulation');
      R(198, 240, 'filterMod', 'FILT MOD', C.orange, null, 'filter modulation');
      R(198, 340, 'priority', 'LOW/LAST', C.ivory, P.options(null, 'priority', ['low', 'last']).slice(0, 2));   // note priority (engine row added 26 Nov)
      // OSCILLATOR BANK
      group('osc'); section(236, 600, 'OSCILLATOR BANK');
      var RL = { lo: 'LO', 32: "32'", 16: "16'", 8: "8'", 4: "4'", 2: "2'" };
      var WL = { tri: 'TRI', shark: 'SHK', revsaw: 'RSAW', saw: 'SAW', square: 'SQR', wide: 'WIDE', narrow: 'NAR' };
      [1, 2, 3].forEach(function (n, j) {
        var y = 96 + j * 118;
        P.text(G, 248, y - 44, 'OSC ' + n, { 'text-anchor': 'start', fill: C.ink, 'font-size': 9.5, 'font-weight': 700 });
        P.choice(G, { x: 300, y: y, r: 20, param: 'osc' + n + 'Range', options: ['lo', '32', '16', '8', '4', '2'], labels: RL, label: 'oscillator ' + n + ' range', style: wedgeSt, sweep: 220, legendR: 17, legendSize: 8 });
        if (n > 1) K(418, y, 'osc' + n + 'Detune', 'FREQUENCY', { r: 25, st: Object.assign({}, big, { ticks: 17, numSize: 7.5 }), numbers: [], extra: { label: 'oscillator ' + n + ' frequency', numbersAt: FREQ_AT[n] } });
        else R(418, y, 'osc3Keys', 'OSC 3 CONTROL', C.blue, null, 'oscillator 3 control');
        P.choice(G, { x: 536, y: y, r: 20, param: 'osc' + n + 'Wave', options: n === 3 ? ['tri', 'revsaw', 'saw', 'square', 'wide', 'narrow'] : ['tri', 'shark', 'saw', 'square', 'wide', 'narrow'], labels: WL, names: WNAME, glyph: glyph, label: 'oscillator ' + n + ' waveform', style: wedgeSt, sweep: 220, legendR: 17, legendSize: 8 });
      });
      // MIXER
      group('mix'); section(600, 850, 'MIXER');
      // As the manual lays it out (RM p.26): the three oscillators down the left, the external input and the noise on the right with
      // the overload lamp and the white / pink switch below; each source has a volume (0 to 10) and an ON/OFF rocker that keeps the
      // knob where it is. The rockers appear when the engine has the row (mixOsc1On ... mixFeedbackOn), the lamp lights when the
      // instrument reports overload (device.ref.overload); until then the rockers are not drawn and the lamp is drawn dim.
      var mkn = Object.assign({}, ks, { numR: 14, numSize: 7 });
      [['mixOsc1', 'OSC 1', 'mixOsc1On', 646, 100, 'oscillator 1'], ['mixOsc2', 'OSC 2', 'mixOsc2On', 646, 200, 'oscillator 2'], ['mixOsc3', 'OSC 3', 'mixOsc3On', 646, 300, 'oscillator 3'],
       ['mixFeedback', 'EXT INPUT', 'mixFeedbackOn', 756, 100, 'external input'], ['mixNoise', 'NOISE', 'mixNoiseOn', 756, 200, 'noise']].forEach(function (m) {
        if (K(m[3], m[4], m[0], '', { r: 17, st: mkn, extra: { label: m[5] + ' level' } })) {
          P.text(G, m[3], m[4] - 36, m[1], { fill: C.ink, 'font-size': 9.5, 'font-weight': 700 });
          P.toggle(G, { x: m[3] + 54, y: m[4], w: 18, h: 30, param: m[2], label: m[5] + ' on/off', draw: rocker(C.blue) });
        }
      });
      var ovLamp = P.el('circle', { 'class': 'pn-lamp', 'data-lamp': 'overload', cx: 756, cy: 258, r: 6, fill: '#3a1510', stroke: '#000', 'stroke-width': 1 }, G);
      P.text(G, 756, 278, 'OVERLOAD', { fill: C.ink, 'font-size': 8, 'font-weight': 700 });
      var ovTitle = P.el('title', null, ovLamp);
      P.onUpdate(function () {
        var d = P.device, ov = d && d.ref ? d.ref.overload : undefined, live = typeof ov === 'number' || typeof ov === 'boolean', lit = live && Number(ov) > 0;
        if (ovLamp.__live === live && ovLamp.__lit === lit) return;
        ovLamp.__live = live; ovLamp.__lit = lit;
        ovLamp.setAttribute('fill', lit ? '#ff3b22' : '#3a1510'); ovLamp.setAttribute('opacity', live ? '1' : '0.4');
        ovLamp.setAttribute('data-live', live ? 'true' : 'false');
        ovTitle.textContent = live ? 'Overload: lit while the mixer is driven into overload' : 'Overload lamp: the engine does not report overload yet';
      });
      R(756, 310, 'noiseType', 'WHITE/PINK', C.ivory, P.options(null, 'noiseType', ['white', 'pink']).slice(0, 2), 'noise white / pink');
      // MODIFIERS
      group('mod'); section(850, 1214, 'MODIFIERS');
      P.text(G, 1032, 40, 'FILTER', { fill: C.ink, 'font-size': 10, 'font-weight': 700, 'letter-spacing': 1 });
      K(930, 104, 'cutoff', 'CUTOFF', { r: 26, st: big, numbers: [], extra: { numbersAt: CUT_AT, format: signed } });
      K(1040, 104, 'emphasis', 'EMPHASIS', { r: 22 });
      K(1150, 104, 'contour', 'AMOUNT OF CONTOUR', { r: 22 });
      R(868, 186, 'keyTrack1', 'KBD 1', C.blue, null, 'keyboard control 1 (1/3 tracking)'); R(902, 186, 'keyTrack2', 'KBD 2', C.blue, null, 'keyboard control 2 (2/3 tracking)');
      P.text(G, 1032, 196, 'FILTER CONTOUR', { fill: C.ink, 'font-size': 9.5, 'font-weight': 700, 'letter-spacing': 1 });
      var TK = { numbers: [], extra: { numbersAt: TIME_AT } };
      K(960, 252, 'fAttack', 'ATTACK', TK); K(1060, 252, 'fDecay', 'DECAY', TK); K(1160, 252, 'fSustain', 'SUSTAIN');
      P.text(G, 1032, 316, 'LOUDNESS CONTOUR', { fill: C.ink, 'font-size': 9.5, 'font-weight': 700, 'letter-spacing': 1 });
      K(960, 372, 'attack', 'ATTACK', TK); K(1060, 372, 'decay', 'DECAY', TK); K(1160, 372, 'sustain', 'SUSTAIN');
      // OUTPUT
      group('out'); section(1214, 1338, 'OUTPUT');
      K(1276, 104, 'level', 'VOLUME', { r: 26, st: big });
      // MAIN OUTPUT and A-440 (RM p.33): drawn when the engine has the rows (mainOn, a440); the manual's PHONES jack, its own volume and the
      // POWER switch have no engine behind them (one output, no jacks in a browser) and are not drawn
      R(1250, 200, 'mainOn', 'MAIN OUT', C.ivory, null, 'main output on/off'); R(1302, 200, 'a440', 'A-440', C.ivory, null, 'A-440 reference tone');
      P.text(G, 1276, 300, 'RC-D', { fill: C.ink, 'font-size': 30, 'font-weight': 300, 'letter-spacing': 2 });

      // the step sequencer
      var SQ = synthSeq(P, { poly: false, box: L.seq, colours: SEQCOL, oct: 48 });

      // keyboard bed: the wheels block (decay and glide rockers, mod wheel = modAmount), the keys
      var bed = P.place(P.g(svg, { 'class': 'pn-bed' }), 0, port ? 0 : L.bed), kb;
      if (!port) {
        G = bed;
        P.el('rect', { x: 56, y: 476, width: 1288, height: 224, fill: '#0f0d0c' }, G);
        P.el('rect', { x: 62, y: 478, width: 1276, height: 26, fill: '#1a1715' }, G);
        P.brand(G, 80, 497, { anchor: 'start', fill: '#ff5fa2', ink: CD.ink, size: 15 });
      } else group('wheels');
      R(98, 548, 'decaySwitch', 'DECAY', C.ivory); R(150, 548, 'glideOn', 'GLIDE', C.ivory);
      // the two wheels. A wheel is one drawing (ridges that roll with the position, a white mark on the rim); the pitch wheel also
      // has a centre mark. The pitch wheel is live when the engine has the row (pitchWheel); until then it is drawn dim, marked
      // inactive and says so, as the RC-106's bend fader does.
      function wheelArt(centre) {
        return function (art, pos, c) {
          if (!c.built) {
            c.built = true;
            sv('rect', { x: -17, y: -48, width: 34, height: 96, rx: 4, fill: '#050505' }, art);
            sv('rect', { x: -11, y: -42, width: 22, height: 84, rx: 6, fill: '#2f2f2f' }, art);
            if (centre) sv('line', { x1: -17, x2: -12, y1: 0, y2: 0, stroke: '#e8e3d0', 'stroke-width': 1.4 }, art);
            c.ridges = sv('g', null, art);
          }
          while (c.ridges.firstChild) c.ridges.removeChild(c.ridges.firstChild);
          for (var k = 0; k < 9; k++) { var yy = -40 + ((k * 10 + (1 - pos) * 40) % 80); sv('line', { x1: -9, x2: 9, y1: f2(yy), y2: f2(yy), stroke: '#555', 'stroke-width': 1.2 }, c.ridges); }
          sv('rect', { x: -11, y: f2(-42 + 84 * (1 - pos) - 2), width: 22, height: 4, fill: '#e8e3d0' }, c.ridges);
        };
      }
      if (P.voice(null).entry('pitchWheel')) {
        P.control(G, { x: 95, y: 644, r: 42, hit: { w: 34, h: 96 }, param: 'pitchWheel', label: 'Pitch wheel (centre = no bend)', kind: 'wheel', draw: wheelArt(true) });
      } else {
        var pw = P.g(G, { 'class': 'pn-wheel-inactive', 'data-inactive': 'true', opacity: 0.45, transform: 'translate(95 644)', 'aria-description': 'inactive: the engine has no pitch-wheel row yet' });
        wheelArt(true)(pw, 0.5, {});
        P.el('title', null, pw).textContent = 'Pitch wheel: not connected, the engine has no pitch-wheel row yet';
      }
      P.text(G, 95, 592, 'PITCH', { fill: P.voice(null).entry('pitchWheel') ? C.ink : '#8a8880', 'font-size': 8, 'font-weight': P.voice(null).entry('pitchWheel') ? 700 : 400 });
      P.control(G, { x: 152, y: 644, r: 42, hit: { w: 34, h: 96 }, param: 'modAmount', label: 'Mod wheel (modulation amount)', kind: 'wheel', draw: wheelArt(false) });
      P.text(G, 152, 592, 'MOD', { fill: C.ink, 'font-size': 8, 'font-weight': 700 });
      var onNotes = P.canEdit() ? function (ns, e) { SQ.enter(ns, e); } : null;
      if (!port) kb = keyboard(P, bed, { x: 200, y: 512, w: 1130, h: 180, lo: 41, hi: 84, dur: 0.4, onNotes: onNotes });
      else {
        var by = L.bedY;
        P.el('rect', { x: 4, y: by, width: 552, height: 200, rx: 4, fill: '#0f0d0c' }, svg);
        P.brand(svg, 16, by + 20, { anchor: 'start', fill: '#ff5fa2', ink: CD.ink, size: 14 });
        P.text(svg, 544, by + 20, 'RC-D', { 'text-anchor': 'end', fill: C.ink, 'font-size': 14, 'font-weight': 300, 'letter-spacing': 2 });
        kb = keyboard(P, svg, { x: 8, y: by + 32, w: 544, h: 160, lo: 48, hi: 67, dur: 0.4, onNotes: onNotes });
        octaveKeys(P, svg, L.oct[0], L.oct[1], L.oct[2], L.oct[3], kb, C, 48, 67);
      }
      SQ.keyboard = kb;
      return {};
    }
  });

  // ------------------------------------------------------------------ RC-106
  var CJ = { body: '#29292b', strip: '#d9d6cc', ink: '#ecebe6', dark: '#151515', blue: '#3b7bd6', orange: '#e8781e', yellow: '#e2c21c', red: '#d63a2c', green: '#3aa35b',
    teal: '#2aa7a0', purple: '#8f62c8', btn: '#c9c7c0' };
  var SEQ106 = { bed: '#1c1c1e', info: '#111113', infoInk: '#ecebe6', ink: '#ecebe6', dim: '#7a7a7e', key: '#c9c7c0', key4: '#dedbd2', keyInk: '#151515', hot: '#e8781e',
    led: '#ff3b22', ledOff: '#3a1510', ledTie: '#a8471a', flag: '#e2c21c', btn: '#3a3a3d', btnHi: '#55575c', btnInk: '#ecebe6' };
  // Landscape: the fader face, the name strip, the polyphonic step sequencer, the keys. Portrait: the eight sections in three rows
  // (control + LFO + chorus; DCO + HPF + VCA at 0.94; VCF + ENV), the name strip, the sequencer (8 keys a row), a shorter keyboard.
  var L106 = {
    landscape: { w: 1600, h: 800, rows: [[10, 10, 1580, 368]], place: {}, strip: [10, 386, 1580, 74],
      seq: { x: 10, y: 466, w: 1580, h: 200, per: 16, keyH: 46, btnCols: 14, btnH: 36, btnSize: 10.5 }, bed: [10, 672, 1580, 120] },
    portrait: { w: 560, h: 1824, rows: [[4, 10, 552, 370], [4, 386, 552, 350], [4, 742, 552, 370]],
      place: { control: [-2, 0], lfo: [-2, 0], chorus: [-1062, 0], dco: [-349.2, 376.6, 0.94], hpf: [-349.2, 376.6, 0.94], vca: [-603, 376.6, 0.94], vcf: [-842, 732], env: [-952, 732] },
      strip: [4, 1118, 552, 54], seq: { x: 4, y: 1178, w: 552, h: 436, per: 8, keyH: 56, btnCols: 5, btnH: 44, btnSize: 10.5 }, bed: [4, 1620, 552, 198], oct: [196, 1123, 200, 44] }
  };
  Panels.define('rc106', {
    label: 'RC-106 polyphonic synthesizer', size: { w: 1600, h: 800 }, win: { w: 1200 },
    layouts: { landscape: { w: 1600, h: 800 }, portrait: { w: 560, h: 1824 } },
    match: function (d) { return d.kind === 'instrument' && d.type === 'juno'; },
    build: function (P) {
      var svg = P.svg, C = CJ, port = P.layout === 'portrait', L = L106[port ? 'portrait' : 'landscape'], W = L.w, H = L.h, G = svg;
      P.el('rect', { x: 0, y: 0, width: W, height: H, rx: 10, fill: '#111' }, svg);
      L.rows.forEach(function (r) { P.el('rect', { x: r[0], y: r[1], width: r[2], height: r[3], rx: 4, fill: C.body }, svg); });
      var S = L.strip;
      P.el('rect', { x: S[0], y: S[1], width: S[2], height: S[3], rx: 4, fill: '#1c1c1e' }, svg);
      P.brand(svg, S[0] + (port ? 12 : 30), S[1] + S[3] / 2 + (port ? 6 : 10), { anchor: 'start', fill: '#ff5fa2', ink: C.ink, size: port ? 16 : 22 });
      P.text(svg, S[0] + S[2] - (port ? 12 : 30), S[1] + S[3] / 2 + (port ? 8 : 12), 'RC-106', { 'text-anchor': 'end', fill: C.ink, 'font-size': port ? 22 : 30, 'font-weight': 300, 'letter-spacing': 2 });
      if (!port) P.text(svg, 800, S[1] + 46, 'POLYPHONIC SYNTHESIZER', { fill: '#8a8a8a', 'font-size': 11, 'letter-spacing': 6 });
      function section(x0, x1, title, colour, name) {
        var pl = L.place[name] || [0, 0];
        G = P.place(P.g(svg, { 'class': 'pn-sec', 'data-sec': name }), pl[0], pl[1], pl[2]);
        P.el('rect', { x: x0 + 4, y: 20, width: x1 - x0 - 8, height: 20, fill: C.strip }, G);
        P.text(G, (x0 + x1) / 2, 35, title, { fill: C.dark, 'font-size': 11, 'font-weight': 800, 'letter-spacing': 2 });
        P.el('rect', { x: x0 + 4, y: 42, width: x1 - x0 - 8, height: 5, fill: colour }, G);
      }
      var FL = 186, FY = 206;
      function F(x, p, cap, o) { o = o || {}; return P.fader(G, Object.assign({ x: x, y: FY, len: FL, param: p, label: cap.toLowerCase(), caption: cap, captionSize: 9.5, cap: o.cap || '#c4c3bd', labelInk: C.ink, tick: '#8a8a8a' }, o)); }
      function radio(x, y, p, opts, labels, o) { o = o || {}; return P.radio(G, Object.assign({ x: x, y: y, w: 46, h: 22, gap: 16, vertical: true, param: p, options: opts, labels: labels, size: 9.5, fill: C.btn, ink: C.dark, ledY: -6 }, o)); }
      function lamp(x, y, p, lbl) {
        return P.toggle(G, { x: x, y: y, w: 46, h: 22, param: p, label: lbl.toLowerCase(), draw: lampButton(C.btn, C.dark, lbl) });
      }
      // performance
      section(10, 250, 'CONTROL', C.purple, 'control');
      P.knob(G, { x: 60, y: 110, r: 20, param: 'tune', label: 'tune', caption: 'TUNE', captionY: -34, captionSize: 9.5, style: { skirt: '#111', cap: '#3a3a3c', pointer: '#fff', ticks: 11, tick: '#8a8a8a', label: C.ink } });
      var bendF = F(130, 'bend', 'BEND'); F(190, 'portamento', 'PORTA');
      if (bendF) {                     // stored in the song, not used by the engine yet: drawn dimmed, and says so
        bendF.g.setAttribute('opacity', '0.45'); bendF.g.setAttribute('data-inactive', 'true');
        var tt = P.el('title', null, bendF.g); tt.textContent = 'Bend range: stored with the song, but the engine does not use it yet';
        bendF.g.setAttribute('aria-description', 'inactive: stored, not used by the engine yet');
      }
      radio(36, 196, 'voiceMode', ['poly', 'unison'], { poly: 'POLY', poly1: 'POLY 1', poly2: 'POLY 2', unison: 'UNI' }, { gap: 18 });
      // LFO
      section(250, 380, 'LFO', C.blue, 'lfo');
      F(285, 'lfoRate', 'RATE'); F(345, 'lfoDelay', 'DELAY');
      lamp(315, 354, 'lfoAuto', 'AUTO');
      // DCO
      section(380, 770, 'DCO', C.orange, 'dco');
      F(410, 'dcoLfo', 'LFO'); F(460, 'pwm', 'PWM');
      P.text(G, 520, 90, 'PWM', { fill: C.ink, 'font-size': 9.5, 'font-weight': 700 });
      radio(497, 112, 'pwmMode', ['lfo', 'manual', 'env'], { lfo: 'LFO', man: 'MAN', manual: 'MAN', env: 'ENV' });
      P.text(G, 582, 90, 'RANGE', { fill: C.ink, 'font-size': 9.5, 'font-weight': 700 });
      radio(559, 112, 'range', [16, 8, 4], { 16: "16'", 8: "8'", 4: "4'" });
      lamp(645, 136, 'pulse', 'PULSE'); lamp(645, 196, 'saw', 'SAW');
      F(700, 'sub', 'SUB'); F(745, 'noise', 'NOISE');
      // HPF
      section(770, 850, 'HPF', C.yellow, 'hpf');
      F(810, 'hpf', 'FREQ', { step: 1 });
      // VCF
      section(850, 1120, 'VCF', C.red, 'vcf');
      F(880, 'cutoff', 'FREQ'); F(930, 'resonance', 'RES'); F(980, 'envAmt', 'ENV'); F(1030, 'vcfLfo', 'LFO'); F(1080, 'vcfKey', 'KYBD');
      // VCA
      section(1120, 1230, 'VCA', C.green, 'vca');
      radio(1132, 112, 'vcaMode', ['env', 'gate'], { env: 'ENV', gate: 'GATE' });
      F(1205, 'level', 'LEVEL');
      // ENV
      section(1230, 1440, 'ENV', C.teal, 'env');
      F(1265, 'attack', 'A'); F(1312, 'decay', 'D'); F(1359, 'sustain', 'S'); F(1406, 'release', 'R');
      // CHORUS
      section(1440, 1590, 'CHORUS', C.blue, 'chorus');
      radio(1468, 112, 'chorus', [0, 1, 2], { 0: 'OFF', 1: 'I', 2: 'II' }, { w: 56, h: 26 });
      if (P.voice(null).entry('chorusNoise')) P.knob(G, { x: 1560, y: 290, r: 13, param: 'chorusNoise', label: 'chorus noise', caption: 'HISS', captionY: -22, captionSize: 8.5, kind: 'trim',
        style: { skirt: '#9a9a96', edge: '#3a3a38', ticks: 0, slot: true, pointer: '#2a2a28', label: C.ink } });

      // the polyphonic step sequencer, then the keys (tap toggles a note of the selected step's chord while REC is on)
      var SQ = synthSeq(P, { poly: true, box: L.seq, colours: SEQ106, oct: 48 });
      var B = L.bed;
      P.el('rect', { x: B[0], y: B[1], width: B[2], height: B[3], rx: 4, fill: '#0b0b0c' }, svg);
      var onNotes = P.canEdit() ? function (ns, e) { SQ.enter(ns, e); } : null;
      var kb = port ? keyboard(P, svg, { x: B[0] + 6, y: B[1] + 8, w: B[2] - 12, h: B[3] - 16, lo: 48, hi: 67, chord: true, dur: 0.6, onNotes: onNotes, lit: '#e8781e' })
        : keyboard(P, svg, { x: 20, y: B[1] + 8, w: 1560, h: B[3] - 16, lo: 36, hi: 84, chord: true, dur: 0.6, onNotes: onNotes, lit: '#e8781e' });
      if (port) octaveKeys(P, svg, L.oct[0], L.oct[1], L.oct[2], L.oct[3], kb, { ink: C.ink }, 48, 67);
      SQ.keyboard = kb;
      return {};
    }
  });

  root.Panels = Panels;
})();
