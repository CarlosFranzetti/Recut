/* ReCut instrument pages: the Main FX dock and the saves (app/solo/rack.js). Global `SoloRack`.
 *
 *   SoloRack.attach(api, opts)      called by Solo.boot at its end, when this file is loaded; everything here is per page
 *   api.rack: {fx(), setFx(state), wire(), procs(), dock}    api.saves: {snapshot(name), text(name), load(text | object), ...}
 *
 * MAIN FX. Three of the engine's own units (engine/processors.js), a compressor, a delay and a reverb, in a chain whose order
 * the player sets. They sit on the machine's output, after the master's saturator and before its limiter, so the limiter
 * still holds the level. Nothing goes in the path while every unit is off: the page then sounds as it did without the dock.
 * The dock closes to one line (the chain and its switches) and each unit folds to its title row.
 *   The browser's compressor adds a make-up gain of its own that cannot be switched off (Web Audio specification,
 *   DynamicsCompressorNode: (1 / the gain at full scale) ^ 0.6). autoGainDb works that out for the settings in use and the
 *   unit takes it off again, so Make-up 0 dB is unity for quiet sound.
 *
 * SAVES. One save holds the whole machine: every pattern slot, the sound, the tempo and the Main FX. "Save" keeps it in this
 * browser (localStorage); Export writes it as a file, <name>.<machine>.recut.json; Import reads such a file. What is on the
 * machine is also kept as you work and comes back at the next visit; Start over returns to the page's own patterns.
 * File: {app: 'recut', kind: 'machine', format: 1, machine: 'RC-909', name, savedAt, song: SongDoc v1, fx}.
 */
(function () {
  'use strict';
  var root = window, doc = document;
  var KEY = 'hv.solo.saves.v1', AUTO = 'hv.solo.last.', MAX_FILE = 4e6;

  // ---------------------------------------------------------------- the units
  function db(v) { return (v > 0 ? '+' : '') + (Math.round(v * 10) / 10) + ' dB'; }
  function ms(v) { return v < 1 ? Math.round(v * 1000) + ' ms' : (Math.round(v * 100) / 100) + ' s'; }
  function pct(v) { return Math.round(v * 100) + ' %'; }
  function hz(v) { return v >= 1000 ? (Math.round(v / 100) / 10) + ' kHz' : Math.round(v) + ' Hz'; }
  // [param, label, min, max, step, format, 'log']
  var UNITS = {
    compressor: { label: 'Compressor', short: 'Comp', params: [
      ['threshold', 'Threshold', -40, 0, 0.5, db], ['ratio', 'Ratio', 1, 20, 0.1, function (v) { return (Math.round(v * 10) / 10) + ' : 1'; }],
      ['attack', 'Attack', 0.001, 0.2, 0, ms, 'log'], ['release', 'Release', 0.02, 1, 0, ms, 'log'], ['makeup', 'Make-up', 0, 18, 0.5, db]],
      init: { threshold: -20, ratio: 4, attack: 0.01, release: 0.16, makeup: 4 } },
    delay: { label: 'Delay', short: 'Delay', params: [
      ['division', 'Time', [['1/16', '1/16'], ['1/8t', '1/8 triplet'], ['1/8', '1/8'], ['3/16', '1/8 dotted'], ['1/4', '1/4'], ['3/8', '1/4 dotted'], ['1/2', '1/2']]],
      ['feedback', 'Feedback', 0, 0.9, 0.01, pct], ['tone', 'Tone', 400, 16000, 0, hz, 'log'], ['mix', 'Mix', 0, 1, 0.01, pct], ['pingpong', 'Ping-pong', 'bool']],
      init: { division: '3/16', feedback: 0.4, tone: 3500, mix: 0.25, pingpong: true } },
    reverb: { label: 'Reverb', short: 'Reverb', params: [
      ['size', 'Length', 0.3, 8, 0, ms, 'log'], ['predelay', 'Pre-delay', 0, 0.15, 0.001, ms], ['damp', 'Tone', 800, 16000, 0, hz, 'log'], ['hp', 'Low cut', 20, 1000, 0, hz, 'log'], ['mix', 'Mix', 0, 1, 0.01, pct]],
      init: { size: 2.2, predelay: 0.012, damp: 5000, hp: 160, mix: 0.22 } }
  };
  var ORDER = ['compressor', 'delay', 'reverb'];
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function defaults() {
    var s = { v: 1, order: ORDER.slice(), units: {} };
    ORDER.forEach(function (t) { s.units[t] = { on: false, folded: false, params: clone(UNITS[t].init) }; });
    return s;
  }
  // any object -> a whole, in-range state (a file is written by someone else: nothing in it is trusted)
  function normFx(x) {
    var s = defaults(); if (!x || typeof x !== 'object') return s;
    if (Array.isArray(x.order)) {
      var o = x.order.filter(function (t, i) { return ORDER.indexOf(t) >= 0 && x.order.indexOf(t) === i; });
      ORDER.forEach(function (t) { if (o.indexOf(t) < 0) o.push(t); }); s.order = o;
    }
    ORDER.forEach(function (t) {
      var u = x.units && x.units[t]; if (!u || typeof u !== 'object') return;
      s.units[t].on = u.on === true; s.units[t].folded = u.folded === true;
      UNITS[t].params.forEach(function (p) {
        var v = u.params && u.params[p[0]]; if (v == null) return;
        if (p[2] === 'bool') s.units[t].params[p[0]] = v === true;
        else if (Array.isArray(p[2])) { if (p[2].some(function (c) { return c[0] === v; })) s.units[t].params[p[0]] = v; }
        else if (typeof v === 'number' && isFinite(v)) s.units[t].params[p[0]] = clamp(v, p[2], p[3]);
      });
    });
    return s;
  }

  // the compressor's built-in make-up gain in dB. The curve is the specification's: straight up to the threshold, an
  // exponential knee `knee` dB wide whose steepness k makes the slope 1/ratio at its end, then the slope 1/ratio.
  function autoGainDb(thresholdDb, kneeDb, ratio) {
    var T = Math.pow(10, thresholdDb / 20), slope = 1 / ratio, lin = function (d) { return Math.pow(10, d / 20); }, todb = function (l) { return 20 * Math.log10(l); };
    if (thresholdDb >= 0 || ratio <= 1) return 0;
    function curve(x, k) { return x < T ? x : T + (1 - Math.exp(-k * (x - T))) / k; }
    function slopeAt(x, k) { var x2 = x * 1.001; return (todb(curve(x2, k)) - todb(curve(x, k))) / (todb(x2) - todb(x)); }
    var end = lin(thresholdDb + kneeDb), lo = 0.1, hi = 10000, k = 5, i;
    for (i = 0; i < 24; i++) { if (slopeAt(end, k) < slope) hi = k; else lo = k; k = Math.sqrt(lo * hi); }
    var full = 1 < end ? todb(curve(1, k)) : todb(curve(end, k)) + slope * (0 - (thresholdDb + kneeDb));
    return -0.6 * full;
  }
  var KNEE = 6;
  // the page's settings -> the engine unit's own parameters
  function toEngine(type, p) {
    if (type !== 'compressor') { var o = clone(p); if (type === 'reverb') o.seed = 7; return o; }
    var off = -autoGainDb(p.threshold, KNEE, p.ratio), trim = Math.max(-12, off);        // the unit's trim ends at -12 dB: the rest goes on its make-up (24 dB in all, enough for the -40 dB the threshold ends at)
    return { threshold: p.threshold, ratio: p.ratio, attack: p.attack, release: p.release, knee: KNEE, autoTrim: trim, makeup: clamp(p.makeup + (off - trim), -12, 24) };
  }

  // ---------------------------------------------------------------- small helpers
  function h(tag, attrs, parent, text) {
    var e = doc.createElement(tag), k;
    if (attrs) for (k in attrs) if (has(attrs, k) && attrs[k] != null) { if (k === 'className') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function getStore(k) { try { return root.localStorage ? JSON.parse(root.localStorage.getItem(k)) : null; } catch (e) { return null; } }
  function putStore(k, v) { try { if (!root.localStorage) return false; if (v == null) root.localStorage.removeItem(k); else root.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

  function attach(api, o) {
    var host = api.host && api.host(); if (!host) return;
    var S = api.el || {}, MACHINE = o.title, id = o.global || MACHINE;
    var state = defaults(), wired = null, procs = {}, ui = {}, saveTimer = 0, first = clone(host.document());

    // ================================================================ the audio path
    function anyOn() { return ORDER.some(function (t) { return state.units[t].on; }); }
    function engineMaster() { try { return host.engine().master; } catch (e) { return null; } }
    function drop() {                                             // take the chain out and give the master its own wire back
      if (!wired) return;
      var w = wired; wired = null;
      try { w.from.disconnect(w.inp); } catch (e) { /* the engine was rebuilt */ }
      try { w.from.connect(w.to); } catch (e) { /* the same */ }
      ORDER.forEach(function (t) { if (procs[t]) { try { procs[t].dispose(); } catch (e) { /* ignore */ } } });
      [w.inp, w.out].forEach(function (n) { try { n.disconnect(); } catch (e) { /* ignore */ } });
      procs = {};
    }
    function link() {                                             // the units in the player's order; one that is off is passed through
      var last = wired.inp;
      try { wired.inp.disconnect(); } catch (e) { /* nothing connected yet */ }
      ORDER.forEach(function (t) { try { procs[t].output.disconnect(); } catch (e) { /* the same */ } });
      state.order.forEach(function (t) { last.connect(procs[t].input); last = procs[t].output; });
      last.connect(wired.out);
    }
    function wire() {
      var m = engineMaster(), c = host.context && host.context();
      if (!m || !c || !m.get || !(host.started && host.started())) return false;
      var from = m.get('sat'), to = m.get('limiter');
      if (!from || !to || !from.output || !to.input) return false;
      if (wired && wired.master === m) return true;
      wired = null; procs = {};                                   // a new engine: the old chain went with the old one
      if (!anyOn()) return false;
      ORDER.forEach(function (t) {
        var e = toEngine(t, state.units[t].params); e.bypass = !state.units[t].on;
        procs[t] = root.Processors.create(c, t, e);
      });
      if (procs.delay) procs.delay.set('bpm', host.bpm());
      wired = { master: m, from: from.output, to: to.input, inp: c.createGain(), out: c.createGain() };
      link();
      wired.out.connect(wired.to);
      wired.from.connect(wired.inp);
      wired.from.disconnect(wired.to);
      return true;
    }
    function push(type, names) {                                  // settings to the running unit
      if (!wired || !procs[type]) return;
      var e = toEngine(type, state.units[type].params);
      (names || Object.keys(e)).forEach(function (n) { if (e[n] !== undefined && procs[type].params[n] !== e[n]) procs[type].set(n, e[n]); });
    }
    function reorder() {                                          // a short dip, so a change of order does not click
      if (!wired) return;
      var w = wired, c = host.context(), g = w.out.gain;
      try { g.setTargetAtTime(0, c.currentTime, 0.006); } catch (e) { /* ignore */ }
      setTimeout(function () { if (wired !== w) return; link(); try { g.setTargetAtTime(1, c.currentTime, 0.01); } catch (e) { /* ignore */ } }, 40);
    }
    var irTimer = 0;
    function changed(type, name) {
      if (type === 'reverb' && (name === 'size' || name === 'hp')) {       // each change of these builds a new impulse: wait for the hand to rest
        clearTimeout(irTimer); irTimer = setTimeout(function () { push('reverb', [name]); }, 140);
      } else push(type, type === 'compressor' ? null : [name]);
      touch();
    }

    // ================================================================ the dock
    var dock = h('section', { className: 'rk-dock', id: 'rk-dock', 'aria-label': 'Main FX' }, doc.body);
    var head = h('div', { className: 'rk-head' }, dock);
    ui.open = h('button', { type: 'button', className: 'rk-title', id: 'rk-open', 'aria-controls': 'rk-units' }, head);
    h('span', { className: 'rk-caret', 'aria-hidden': 'true' }, ui.open);
    h('span', null, ui.open, 'Main FX');
    ui.chain = h('div', { className: 'rk-chain', role: 'group', 'aria-label': 'Effect chain, in the order the sound passes' }, head);
    ui.units = h('div', { className: 'rk-units', id: 'rk-units' }, dock);
    api.dockHeight = function () { try { return Math.round(dock.getBoundingClientRect().height) || 0; } catch (e) { return 0; } };
    var open = false, live = h('p', { className: 'rk-live', role: 'status', 'aria-live': 'polite' }, dock);
    function setOpen(v, quiet) {
      open = !!v; ui.open.setAttribute('aria-expanded', open ? 'true' : 'false'); ui.units.hidden = !open;
      if (open) ui.units.removeAttribute('hidden'); else ui.units.setAttribute('hidden', 'hidden');
      dock.setAttribute('data-open', open ? 'true' : 'false');
      if (!quiet) putStore('hv.solo.fxopen', open);
      relayout();
    }
    // the dock stands over the foot of the window: the page keeps that much room under its text and the panel fits above it
    function relayout() {
      if (doc.body && doc.body.style) doc.body.style.paddingBottom = api.dockHeight() + 'px';
      if (api.fit) api.fit();
    }
    ui.open.addEventListener('click', function () { setOpen(!open); });
    function toggleUnit(t) {
      state.units[t].on = !state.units[t].on;
      if (!wired) wire(); else if (procs[t]) procs[t].bypass(!state.units[t].on);
      paint(); touch();
    }
    function move(t, d) {
      var i = state.order.indexOf(t), j = i + d; if (j < 0 || j >= state.order.length) return;
      state.order.splice(i, 1); state.order.splice(j, 0, t);
      reorder(); build(); touch();
      live.textContent = 'Chain: ' + state.order.map(function (x) { return UNITS[x].label; }).join(', then ');
      var b = ui.cards[t] && ui.cards[t][d < 0 ? 'left' : 'right'], other = ui.cards[t] && ui.cards[t][d < 0 ? 'right' : 'left'];
      try { (b && !b.disabled ? b : other).focus(); } catch (e) { /* ignore */ }
    }
    function control(card, type, p) {
      var name = p[0], params = state.units[type].params, row = h('label', { className: 'rk-ctl' }, card);
      h('span', { className: 'rk-lab' }, row, p[1]);
      if (p[2] === 'bool') {
        var cb = h('input', { type: 'checkbox', 'aria-label': UNITS[type].label + ' ' + p[1] }, row); cb.checked = params[name] === true;
        cb.addEventListener('change', function () { params[name] = !!cb.checked; changed(type, name); }); return;
      }
      if (Array.isArray(p[2])) {
        var sel = h('select', { className: 'rk-sel', 'aria-label': UNITS[type].label + ' ' + p[1] }, row);
        p[2].forEach(function (c) { h('option', { value: c[0] }, sel, c[1]); });
        sel.value = params[name];
        sel.addEventListener('change', function () { params[name] = sel.value; changed(type, name); }); return;
      }
      var log = p[6] === 'log', lo = p[2], hi = p[3];
      function toPos(v) { return log ? Math.log(v / lo) / Math.log(hi / lo) : v; }
      function toVal(x) { return log ? lo * Math.pow(hi / lo, x) : x; }
      var r = h('input', { type: 'range', min: log ? 0 : lo, max: log ? 1 : hi, step: log ? 0.005 : p[4], 'aria-label': UNITS[type].label + ' ' + p[1] }, row);
      var out = h('output', { className: 'rk-val' }, row);
      function show() { var t = p[5](params[name]); out.textContent = t; r.setAttribute('aria-valuetext', t); }
      r.value = String(toPos(params[name])); show();
      r.addEventListener('input', function () { params[name] = clamp(toVal(+r.value), lo, hi); show(); changed(type, name); });
      root.Solo.onDouble(row, function () { var d = UNITS[type].init[name]; if (params[name] === d && Math.abs(+r.value - toPos(d)) < 1e-9) return; params[name] = d; r.value = String(toPos(d)); show(); changed(type, name); });   // double-click or double-tap: the default
    }
    function build() {
      ui.units.textContent = ''; ui.chain.textContent = ''; ui.cards = {}; ui.chips = {};
      h('span', { className: 'rk-end', 'aria-hidden': 'true' }, ui.chain, 'IN');
      state.order.forEach(function (t, i) {
        var U = UNITS[t], u = state.units[t];
        h('span', { className: 'rk-arrow', 'aria-hidden': 'true' }, ui.chain, '\u2192');
        var chip = h('button', { type: 'button', className: 'rk-chip', 'aria-label': U.label + ' on or off' }, ui.chain, U.short);
        chip.addEventListener('click', function () { toggleUnit(t); }); ui.chips[t] = chip;
        var card = h('div', { className: 'rk-card', role: 'group', 'aria-label': U.label + ', ' + (i + 1) + ' of 3 in the chain' }, ui.units), top = h('div', { className: 'rk-cardhead' }, card), c = {};
        c.el = card;
        c.on = h('button', { type: 'button', className: 'rk-on', 'aria-label': U.label + ' on or off' }, top);
        c.on.addEventListener('click', function () { toggleUnit(t); });
        c.fold = h('button', { type: 'button', className: 'rk-name', 'aria-label': 'Show or fold the ' + U.label + ' controls' }, top);
        h('span', { className: 'rk-caret', 'aria-hidden': 'true' }, c.fold); h('span', null, c.fold, U.label);
        c.left = h('button', { type: 'button', className: 'rk-move', 'aria-label': 'Move the ' + U.label + ' earlier in the chain', title: 'Earlier in the chain' }, top, '\u2190');
        c.right = h('button', { type: 'button', className: 'rk-move', 'aria-label': 'Move the ' + U.label + ' later in the chain', title: 'Later in the chain' }, top, '\u2192');
        if (i === 0) c.left.disabled = true; if (i === state.order.length - 1) c.right.disabled = true;
        c.left.addEventListener('click', function () { move(t, -1); }); c.right.addEventListener('click', function () { move(t, 1); });
        c.body = h('div', { className: 'rk-body' }, card);
        U.params.forEach(function (p) { control(c.body, t, p); });
        c.fold.addEventListener('click', function () { u = state.units[t]; u.folded = !u.folded; paint(); touch(); relayout(); });
        ui.cards[t] = c;
      });
      h('span', { className: 'rk-arrow', 'aria-hidden': 'true' }, ui.chain, '\u2192');
      h('span', { className: 'rk-end', 'aria-hidden': 'true' }, ui.chain, 'OUT');
      paint();
    }
    function paint() {
      ORDER.forEach(function (t) {
        var u = state.units[t], c = ui.cards[t], on = u.on ? 'true' : 'false';
        ui.chips[t].setAttribute('aria-pressed', on); c.on.setAttribute('aria-pressed', on); c.on.textContent = u.on ? 'On' : 'Off';
        c.el.setAttribute('data-on', on); c.fold.setAttribute('aria-expanded', u.folded ? 'false' : 'true');
        if (u.folded) c.body.setAttribute('hidden', 'hidden'); else c.body.removeAttribute('hidden');
        c.body.hidden = u.folded;
      });
    }
    function setFx(x) {
      state = normFx(x);
      if (wired) { ORDER.forEach(function (t) { push(t); if (procs[t]) procs[t].bypass(!state.units[t].on); }); reorder(); } else wire();
      build(); relayout();
    }
    if (root.addEventListener) root.addEventListener('resize', relayout);
    if (typeof root.ResizeObserver === 'function') {              // the bar wraps, the presets open, the state line fills: fit again
      var seen = 0, ro = new root.ResizeObserver(function () { var t = S.panel ? Math.round(S.panel.getBoundingClientRect().top + (root.scrollY || 0)) : 0, n = t * 10000 + api.dockHeight(); if (n !== seen) { seen = n; relayout(); } });
      [S.bar, S.state, dock].forEach(function (n) { if (n) ro.observe(n); });
    }
    host.on('document', function (e) { if (e && e.rebuilt) wire(); touch(); });
    host.on('param', function (e) { if (e && e.path === 'bpm' && procs.delay) procs.delay.set('bpm', host.bpm()); if (!e || e.source === 'ui') touch(); });

    // ================================================================ the saves
    function snapshot(name) {
      return { app: 'recut', kind: 'machine', format: 1, machine: MACHINE, name: String(name || MACHINE), savedAt: new Date().toISOString(), song: root.SongDoc.save(host.document()), fx: clone(state) };
    }
    // text or object -> the checked save, or an Error that says what is wrong in plain words
    function read(x) {
      var d = x;
      if (typeof x === 'string') { try { d = JSON.parse(x); } catch (e) { throw new Error('This is not a ReCut file (it is not JSON).'); } }
      if (!d || typeof d !== 'object' || d.app !== 'recut' || d.kind !== 'machine') throw new Error('This is not a ReCut machine file.');
      if (d.machine !== MACHINE) { var err = new Error('This file is for the ' + String(d.machine).slice(0, 20) + ', not the ' + MACHINE + '.'); err.machine = d.machine; throw err; }
      if (d.format !== 1) throw new Error('This file was written by a newer version of ReCut.');
      var song = root.SongDoc.load(d.song), names = {};
      song.tracks.forEach(function (t) { names[t.name] = true; });
      if (first.tracks.some(function (t) { return !names[t.name]; }) || song.tracks.length !== first.tracks.length || !song.sections.length) throw new Error('This file does not hold a whole ' + MACHINE + '.');
      return { name: String(d.name || MACHINE).slice(0, 60), song: song, fx: normFx(d.fx) };
    }
    function put(song, fx) {                                      // onto the machine; it goes on playing if it was
      var was = !!host.transport.playing;
      host.loadDocument(song);
      if (host.setDefaults) host.setDefaults(first);              // a knob resets to what the page came with, not to the save
      if (o.kick) host.mute(o.kick, true);
      setFx(fx);
      if (api.afterLoad) api.afterLoad(was);
    }
    function load(x) { var d = read(x); put(d.song, d.fx); api.restored = true; touch(); return d; }
    function all() { var m = getStore(KEY); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; }
    function mine() { var l = all()[MACHINE]; return Array.isArray(l) ? l : []; }
    function keep(list) { var m = all(); m[MACHINE] = list; return putStore(KEY, m); }
    function save(name) {                                         // the same name replaces the earlier save
      var s = snapshot(name), l = mine().filter(function (x) { return x && x.name !== s.name; }); l.unshift(s);
      return keep(l);
    }
    function untouched(s) { return JSON.stringify(s.song) === JSON.stringify(root.SongDoc.save(first)) && JSON.stringify(s.fx) === JSON.stringify(defaults()); }
    var loading = false;
    function touch() {                                            // the machine as it stands, kept as you work
      if (loading) return;
      clearTimeout(saveTimer); saveTimer = setTimeout(function () { var s = snapshot(MACHINE); putStore(AUTO + id, untouched(s) ? null : s); }, 500);
    }
    function fileName(name) { return (String(name).trim().replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').slice(0, 60) || MACHINE) + '.' + MACHINE.toLowerCase() + '.recut.json'; }
    function text(name) { return JSON.stringify(snapshot(name), null, 1); }
    function download(name) {
      var url = root.URL.createObjectURL(new root.Blob([text(name)], { type: 'application/json' })), a = h('a', { href: url, download: fileName(name) }, doc.body);
      a.click(); a.parentNode.removeChild(a); setTimeout(function () { root.URL.revokeObjectURL(url); }, 10000);
    }
    function say(t, bad) { ui.msg.textContent = t; ui.msg.setAttribute('data-kind', bad ? 'bad' : ''); clearTimeout(ui.msgT); ui.msgT = setTimeout(function () { ui.msg.textContent = ''; }, bad ? 9000 : 4000); }
    function importText(t) {
      try { var d = load(t); ui.name = d.name; fill(); say('Loaded \u201c' + d.name + '\u201d.'); return true; }
      catch (e) {
        // on the machines page a file for another machine opens that machine and loads there
        if (e.machine && typeof api.onOtherMachine === 'function' && api.onOtherMachine(e.machine, t)) return false;
        say(e.message || 'That file could not be read.', true); return false;
      }
    }
    function readFile(f) {
      if (!f) return; if (f.size > MAX_FILE) { say('That file is too large to be a ReCut machine file.', true); return; }
      var r = new root.FileReader(); r.onload = function () { importText(String(r.result)); }; r.onerror = function () { say('That file could not be read.', true); }; r.readAsText(f);
    }
    function fill() {
      ui.sel.textContent = ''; var l = mine();
      h('option', { value: '' }, ui.sel, 'My saves\u2026');
      l.forEach(function (s, i) { h('option', { value: String(i) }, ui.sel, s.name); });
      ui.sel.value = ''; ui.sel.hidden = !l.length; if (l.length) ui.sel.removeAttribute('hidden'); else ui.sel.setAttribute('hidden', 'hidden');
    }
    if (S.bar) {
      var g = h('div', { className: 'so-group rk-saves', role: 'group', 'aria-label': 'Save, export and import' }, S.bar);
      ui.sel = h('select', { className: 'so-select', id: 'rk-mine', 'aria-label': 'Open one of my saves' }, g);
      ui.save = h('button', { type: 'button', className: 'so-btn', id: 'rk-save', title: 'Keep every pattern, the sound and the Main FX in this browser' }, g, 'Save');
      ui.exp = h('button', { type: 'button', className: 'so-btn', id: 'rk-export', title: 'Download every pattern, the sound and the Main FX as a file' }, g, 'Export');
      ui.imp = h('button', { type: 'button', className: 'so-btn', id: 'rk-import', title: 'Load a file you exported' }, g, 'Import');
      ui.del = h('button', { type: 'button', className: 'so-btn', id: 'rk-manage', title: 'Delete saves, or go back to the patterns this page came with' }, g, 'Manage');
      ui.file = h('input', { type: 'file', accept: '.json,application/json', id: 'rk-file', hidden: 'hidden', tabindex: '-1', 'aria-hidden': 'true' }, g);
      ui.msg = h('span', { className: 'rk-msg', role: 'status', 'aria-live': 'polite' }, g);
      ui.sel.addEventListener('change', function () { var s = mine()[+ui.sel.value]; if (ui.sel.value === '' || !s) return; ui.name = s.name; importText(clone(s)); });
      ui.save.addEventListener('click', function () {
        root.Solo.dialog({ title: 'Save in this browser', note: 'Keeps every pattern on the ' + MACHINE + ', its sound, the tempo and the Main FX. The same name replaces the earlier save. Clearing this browser\u2019s site data removes it, so export what you want to keep.',
          name: ui.name || 'My ' + MACHINE, buttons: [['Save', function (r) {
            var n = String(r.name || '').trim(); if (!n) return 'Give it a name.';
            if (!save(n)) return 'This browser did not allow saving (private window, or its storage is full). Export a file instead.';
            ui.name = n; fill(); r.close(); say('Saved \u201c' + n + '\u201d in this browser.'); return '';
          }]] });
      });
      ui.exp.addEventListener('click', function () { var n = ui.name || 'My ' + MACHINE; try { download(n); say('Exported ' + fileName(n)); } catch (e) { say('This browser did not allow the download.', true); } });
      ui.imp.addEventListener('click', function () { ui.file.value = ''; ui.file.click(); });
      ui.file.addEventListener('change', function () { var f = ui.file.files && ui.file.files[0]; readFile(f); ui.file.value = ''; });   // cleared, so the same file can be chosen again
      ui.del.addEventListener('click', manage);
    } else { ui.sel = h('select'); ui.del = h('button'); ui.msg = h('span'); }
    function manage() {
      var l = mine(), buttons = l.slice(0, 20).map(function (s) {
        return ['Delete \u201c' + s.name + '\u201d', function (r) { keep(mine().filter(function (x) { return x.name !== s.name; })); fill(); r.close(); say('Deleted \u201c' + s.name + '\u201d.'); return ''; }];
      });
      buttons.push(['Start over', function (r) { startOver(); r.close(); return ''; }]);
      root.Solo.dialog({ title: 'Manage saves', note: 'Start over puts back the patterns and sound this page came with and switches the Main FX off. It leaves your saves alone.', buttons: buttons });
    }
    function startOver() { put(clone(first), defaults()); ui.name = ''; say('Back to the page\u2019s own patterns.'); }
    if (doc.addEventListener) {
      doc.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault(); });
      doc.addEventListener('drop', function (e) { var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!f || !/\.json$/i.test(f.name)) return; e.preventDefault(); readFile(f); });
    }

    api.rack = { fx: function () { return clone(state); }, setFx: setFx, wire: wire, procs: function () { return procs; }, wired: function () { return !!wired; }, dock: dock, open: setOpen, toggle: toggleUnit, move: move };
    api.saves = { snapshot: snapshot, text: text, load: load, read: read, list: mine, save: save, importText: importText, startOver: startOver, fileName: fileName };
    // the document the page came with (the RC-909's changes when its recordings are found, before the first tap)
    api.setFirst = function (d) { first = clone(d); if (host.setDefaults) host.setDefaults(first); };

    var fxOpen = getStore('hv.solo.fxopen');
    build(); fill();
    setOpen(fxOpen == null ? (root.innerHeight || 0) >= 880 && (root.innerWidth || 0) >= 1000 : fxOpen === true, true);
    var last = getStore(AUTO + id);
    if (last) { loading = true; try { var d = read(last); put(d.song, d.fx); api.restored = true; } catch (e) { putStore(AUTO + id, null); } loading = false; }
  }

  root.SoloRack = { attach: attach, normFx: normFx, defaults: defaults, autoGainDb: autoGainDb, toEngine: toEngine, UNITS: UNITS, ORDER: ORDER };
})();
