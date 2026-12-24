/* ReCut solo pages (app/solo/*.html): the shared framework. Global `Solo`.
 *
 *   Solo.boot(opts) -> api        one call per page, after the engine and panel scripts
 *   Solo.parse(line) -> cells     note tokens for stored patterns (below)
 *
 * opts: {title, label, device (track name whose panel is shown), tracks (SongDoc track defs), patterns [{name, variant: {bars,
 *   cells}} | {name, voices: {track: {bars, cells}}}], section ('loop'), bars (section length; default the longest pattern),
 *   bpm, swing, kick ('bd909' | false), drive (bool), presets ({patch: type, pattern: type} | false), help, global, onStart(api),
 *   onFrame(api), panelOpts (extra Panels.render options; {rec: true} is passed so a sequencer's keyboard writes steps),
 *   sections ([{name, bars, play}] : the song's own sections, used as given; the tracks then carry their variants. Default:
 *   one looping section named `section` that plays the stored patterns. A machine page passes its two sections A and B)}
 * api: {host(), panel(), engine, started(), layout(), pattern(i), patterns, letters, el}
 *
 * Behaviour (as the first RC-303 page): audio starts on a tap (host.start makes and resumes the context in the gesture and
 * awaits the worklet module); the status line names the engine and warns in amber on the approximate fallback; the panel is
 * the real one from ui/panels.js in its portrait arrangement on a phone (under 720 px wide on a touch screen), else landscape, fitted to the width (and on a
 * desk to the height left under the bar); play and stop, pattern slots, tempo, the optional kick and drive, undo and redo, and
 * W1's Presets menus when that global exists (hidden otherwise). The page's markup is optional: missing nodes are built.
 *
 * Pattern tokens (Solo.parse): 'A1' note, '.' rest, '-' tie (the note before lasts one more step), suffixes '!' accent,
 * '~' slide (glide) into the next note, '*2'..'*4' ratchet (cell.rep); 'C3+D#3+G3' a chord (cell.notes, cell.note = lowest).
 */
(function () {
  'use strict';
  var root = window, doc = document;
  var LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  var NAMES = { C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, F: 5, 'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11 };

  function noteOf(tok) {
    var m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(tok);
    if (!m) return null;
    var k = m[1].toUpperCase() + (m[2] === '#' ? '#' : m[2] === 'b' ? 'B' : '');
    return NAMES[k] == null ? null : (parseInt(m[3], 10) + 1) * 12 + NAMES[k];
  }
  function parse(line) {
    var out = [], last = -1;
    String(line).trim().split(/\s+/).forEach(function (t) {
      if (t === '.') { out.push(null); last = -1; return; }
      if (t === '-') { out.push(null); if (last >= 0) out[last].len = (out[last].len || 1) + 1; return; }
      var m = /^([^!~*]+)([!~]*)(?:\*([2-4]))?([!~]*)$/.exec(t);
      if (!m) { out.push(null); last = -1; return; }
      var notes = m[1].split('+').map(noteOf).filter(function (n) { return n != null; });
      if (!notes.length) { out.push(null); last = -1; return; }
      notes.sort(function (a, b) { return a - b; });
      var fl = m[2] + m[4], c = { note: notes[0], vel: 0.85, len: 1 };
      if (notes.length > 1) c.notes = notes;
      if (fl.indexOf('!') >= 0) c.acc = true;
      if (fl.indexOf('~') >= 0) c.slide = true;
      if (m[3]) c.rep = +m[3];
      out.push(c); last = out.length - 1;
    });
    while (out.length % 16) out.push(null);
    return out;
  }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function variantOf(src) {
    if (typeof src === 'string') { var cells = parse(src); return { bars: cells.length / 16, cells: cells }; }
    var v = clone(src); v.bars = v.bars || Math.max(1, Math.ceil(v.cells.length / 16));
    while (v.cells.length < v.bars * 16) v.cells.push(null);
    return v;
  }

  // ---------------------------------------------------------------- page chrome (built when the page has none)
  function h(tag, attrs, parent, text) {
    var e = doc.createElement(tag), k;
    if (attrs) for (k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k) && attrs[k] != null) {
      if (k === 'className') e.className = attrs[k]; else e.setAttribute(k, attrs[k]);
    }
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  // the ReCut logo, inline (the same path data as app/assets/brand/recut-logo.svg): mark in currentColor, wordmark in --fg
  var LOGO_SVG = '<svg viewBox="0 0 402 100" role="img" aria-label="ReCut" focusable="false"><title>ReCut</title><path style="fill:currentColor" d="M2 16.8 20 16.8 20 53.8 2 59.2ZM2 69.6 20 64.2 20 83.2 2 83.2ZM28 0.8 46 0.8 46 46 28 51.4ZM28 61.8 46 56.4 46 99.2 28 99.2ZM54 6.8 72 6.8 72 38.2 54 43.6ZM54 54 72 48.6 72 93.2 54 93.2ZM80 20.8 98 20.8 98 30.4 80 35.8ZM80 46.2 98 40.8 98 79.2 80 79.2Z"/><g transform="translate(118 25)" fill="none" stroke-width="9" stroke-linecap="butt" stroke-linejoin="miter" style="stroke:var(--fg,#d8d8e6)"><path d="M5 -14V50M5 -9.5H26C37 -9.5 44 -3 44 6.5C44 16 37 22.5 26 22.5H5M26 22.5L42.4 47.5"/><path transform="translate(60 0)" d="M5 27H45C45 12 36 4.5 25 4.5C13 4.5 5 13 5 25C5 38 13 45.5 25 45.5C33 45.5 39 42 42 37"/><path transform="translate(121 0)" d="M51 3C46 -5 38 -9.5 29 -9.5C15 -9.5 5 2 5 18C5 34 15 45.5 29 45.5C38 45.5 46 41 51 33"/><path transform="translate(188 0)" d="M5 0V30C5 40 13 45.5 25 45.5C37 45.5 45 40 45 30M45 0V50"/><path transform="translate(249 0)" d="M17 -14V37C17 45 22 45.5 31 45.5M3 4.5H31"/></g></svg>';
  function logoInto(span) { try { span.innerHTML = LOGO_SVG; } catch (e) { span.textContent = 'ReCut'; } return span; }
  function chrome(o) {
    var body = doc.body, el = function (id) { return doc.getElementById(id); };
    if (!el('so-panel')) {
      var head = h('header', { className: 'so-head' }, body);
      logoInto(h('span', { className: 'so-mark' }, head));
      h('span', { className: 'so-model' }, head, o.title);
      if (o.label) h('span', { className: 'so-label' }, head, o.label);
      h('span', { className: 'so-status', id: 'so-status', role: 'status', 'aria-live': 'polite' }, head, 'not started');
      var bar = h('nav', { className: 'so-bar', 'aria-label': 'Playback' }, body);
      h('button', { type: 'button', id: 'so-play', className: 'so-btn so-play', 'aria-pressed': 'false', disabled: 'disabled', title: 'Play or stop (Space)' }, bar, 'Play');
      h('div', { className: 'so-group', role: 'radiogroup', 'aria-label': 'Pattern', id: 'so-patterns' }, bar);
      var tg = h('div', { className: 'so-group so-tempo', 'aria-label': 'Tempo', id: 'so-tempo' }, bar);
      h('button', { type: 'button', className: 'so-btn so-small', id: 'so-slower', 'aria-label': 'Slower' }, tg, '−');
      var lf = h('label', { className: 'so-field' }, tg); h('span', null, lf, 'BPM');
      h('input', { id: 'so-bpm', type: 'number', inputmode: 'decimal', min: '40', max: '300', step: '1', value: String(o.bpm || 120) }, lf);
      h('button', { type: 'button', className: 'so-btn so-small', id: 'so-faster', 'aria-label': 'Faster' }, tg, '+');
      if (o.kick) h('button', { type: 'button', id: 'so-drum', className: 'so-btn', 'aria-pressed': 'false', title: 'A kick drum under the line, to play against (starts off)' }, bar, 'Backing kick: off');
      if (o.drive) { var dl = h('label', { className: 'so-field so-drive', title: 'Distortion on the line (not the volume)' }, bar); h('span', null, dl, 'Drive'); h('input', { id: 'so-drive', type: 'range', min: '0', max: '1', step: '0.01', value: '0', 'aria-label': 'Drive: distortion on the line, not the volume' }, dl); }
      h('main', { id: 'so-panel', className: 'so-panel', 'aria-label': o.title + ' panel' }, body);
      if (o.help) h('p', { className: 'so-help' }, body, o.help);
      var gate = h('div', { id: 'so-gate', className: 'so-gate', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Start audio' }, body);
      var sb = h('button', { type: 'button', id: 'so-start', className: 'so-start' }, gate);
      logoInto(h('span', { className: 'so-start-mark' }, sb));
      h('span', { className: 'so-start-model' }, sb, o.title);
      h('span', { className: 'so-start-tap' }, sb, 'Tap to start');
      h('p', { className: 'so-gate-note', id: 'so-gate-note' }, gate, 'Browsers start audio only after a tap.');
    }
    var nav = doc.querySelector ? doc.querySelector('.so-bar') : null;
    if (nav && !el('so-undo')) {                    // undo and redo: every panel edit is one entry
      var ug = h('div', { className: 'so-group', 'aria-label': 'Undo' }, nav);
      h('button', { type: 'button', id: 'so-undo', className: 'so-btn', 'aria-label': 'Undo the last edit', title: 'Undo (Ctrl+Z)' }, ug, 'Undo');
      h('button', { type: 'button', id: 'so-redo', className: 'so-btn', 'aria-label': 'Redo', title: 'Redo (Ctrl+Shift+Z)' }, ug, 'Redo');
    }
    var ids = ['so-status', 'so-play', 'so-patterns', 'so-tempo', 'so-bpm', 'so-drum', 'so-drive', 'so-panel', 'so-gate', 'so-gate-note', 'so-slower', 'so-faster', 'so-start', 'so-undo', 'so-redo'], S = {};
    ids.forEach(function (id) { S[id.slice(3)] = el(id); });
    S.bar = nav;
    return S;
  }

  // double-click, or two quick taps with a finger (a browser need not send dblclick for touch): fn runs after the slider has
  // taken the click itself, so its own value does not win
  function onDouble(el, fn) {
    var t0 = 0, x0 = 0, dx = 0;
    function run() { setTimeout(fn, 0); setTimeout(fn, 60); }
    el.addEventListener('dblclick', function (e) { if (e.preventDefault) e.preventDefault(); run(); });
    el.addEventListener('pointerdown', function (e) { dx = e.clientX; });
    el.addEventListener('pointerup', function (e) {
      if (e.pointerType !== 'touch') return;
      var t = Date.now(), still = Math.abs(e.clientX - dx) < 8;
      if (still && t - t0 < 400 && Math.abs(e.clientX - x0) < 30) { t0 = 0; run(); } else { t0 = still ? t : 0; x0 = e.clientX; }
    });
  }

  // ---------------------------------------------------------------- the text dialog (copy as text / paste text)
  function dialog(o) {
    var back = h('div', { className: 'so-dlg-back', role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title }, doc.body);
    var box = h('div', { className: 'so-dlg' }, back);
    h('h2', null, box, o.title);
    if (o.note) h('p', { className: 'so-dlg-note' }, box, o.note);
    var name = null, ta = null;
    if (o.name != null) { var nl = h('label', { className: 'so-field' }, box); h('span', null, nl, 'Name'); name = h('input', { type: 'text', value: o.name, maxlength: '40' }, nl); }
    if (o.text != null) { ta = h('textarea', { rows: '8', spellcheck: 'false', 'aria-label': o.title }, box); ta.value = o.text; if (o.readOnly) ta.setAttribute('readonly', 'readonly'); }
    var row = h('div', { className: 'so-dlg-row' }, box), msg = h('p', { className: 'so-dlg-msg', role: 'status' }, box);
    function close() { if (back.parentNode) back.parentNode.removeChild(back); }
    (o.buttons || []).concat([['Close', close]]).forEach(function (b) {
      var btn = h('button', { type: 'button', className: 'so-btn' }, row, b[0]);
      btn.addEventListener('click', function () { var r = b[1]({ name: name ? name.value : null, text: ta ? ta.value : null, ta: ta, close: close }); if (typeof r === 'string') msg.textContent = r; });
    });
    back.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    setTimeout(function () { try { (name || ta || row.firstChild).focus(); if (ta && o.readOnly) ta.select(); } catch (e) { /* ignore */ } }, 0);
    return { close: close, el: back };
  }
  function copyText(ta, text) {
    var done = false;
    try { if (ta) { ta.removeAttribute('readonly'); ta.select(); done = doc.execCommand && doc.execCommand('copy'); ta.setAttribute('readonly', 'readonly'); } } catch (e) { done = false; }
    try { if (root.navigator && navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).catch(function () {}); done = true; } } catch (e) { /* ignore */ }
    return done ? 'Copied. Paste it anywhere to keep it.' : 'Select the text and copy it.';
  }

  // ---------------------------------------------------------------- boot
  function boot(o) {
    o = o || {};
    var S = chrome(o), api = { patterns: o.patterns || [], letters: LETTERS, el: S, engine: null };
    var host = null, panel = null, layout = null, started = false, panelKey = null;
    var section = o.section || 'loop', dev = o.device, kick = o.kick || null;
    function status(t, kind) { if (!S.status) return; S.status.textContent = t; S.status.setAttribute('data-kind', kind || ''); }

    // ---- the song: the page's tracks, the stored patterns as variants A.., one looping section
    function song() {
      var tracks = clone(o.tracks || []), play = {}, maxBars = 1, byName = {};
      tracks.forEach(function (t) { byName[t.name] = t; t.variants = t.variants || {}; });
      api.patterns.forEach(function (p, i) {
        var L = LETTERS[i], map = p.voices || {};
        if (p.variant) { map = {}; map[dev] = p.variant; }
        Object.keys(map).forEach(function (tn) { if (!byName[tn]) return; var v = variantOf(map[tn]); byName[tn].variants[L] = v; maxBars = Math.max(maxBars, v.bars); });
      });
      tracks.forEach(function (t) { if (Object.keys(t.variants).length) play[t.name] = t.variants.A ? 'A' : Object.keys(t.variants).sort()[0]; });
      if (o.drive && byName[dev]) {
        byName[dev].chain = (byName[dev].chain || []).concat([{ type: 'saturator', name: 'drive', drive: 0.35, mix: 1, tone: 12000, trim: 0.8, bypass: true }]);
      }
      if (kick) { tracks.push({ name: kick, type: kick, inst: kick, kind: 'drum', family: 'drums', gain: 0.75, variants: { A: 'x...x...x...x...' } }); play[kick] = 'A'; }
      return { v: 1, name: o.title, bpm: o.bpm || 120, swing: o.swing || 0, key: o.key || 'C', progression: [], sends: {}, tracks: tracks,
        sections: o.sections && o.sections.length ? clone(o.sections) : [{ name: section, bars: o.bars || maxBars, play: play }] };
    }
    try { host = root.Host.create({ doc: song() }); } catch (e) { status('The engine could not load: ' + (e && e.message ? e.message : e), 'fallback'); return api; }
    api.host = function () { return host; };
    api.panel = function () { return panel; };
    api.started = function () { return started; };
    api.layout = function () { return layout; };
    if (o.global) root[o.global] = api;
    if (kick) { try { host.mute(kick, true); } catch (e) { /* ignore */ } }
    var machine = api.patterns.some(function (p) { return !!p.voices; });

    // ---- one control, one place (finding 7): the panel says which bar controls it already carries (its definition's `page`
    // flags: tempo, patterns); the bar hides those, so a visitor never sees two tempo or two pattern selectors. What stays on
    // the bar is the page's own: play and stop (Space), undo, the backing kick, drive, the presets.
    var own = {};
    try { var dv0 = host.device('track:' + dev), pk0 = dv0 && root.Panels ? root.Panels.for(dv0, host) : null, pd0 = pk0 ? root.Panels.get(pk0) : null; own = (pd0 && pd0.page) || {}; } catch (e) { own = {}; }
    function hideBar(el) { if (el) { el.setAttribute('hidden', 'hidden'); el.setAttribute('data-panel-has', 'true'); } }
    if (own.tempo) hideBar(S.tempo);
    if (own.patterns) hideBar(S.patterns);
    api.panelHas = own;

    // ---- panel: the real one, arranged for the screen, fitted to the width
    function def() { return panelKey ? root.Panels.get(panelKey) : null; }
    function wantLayout() {
      var d = def(); if (!d || !d.layouts) return null;
      return phone() && d.layouts.portrait ? 'portrait' : (d.layouts.landscape ? 'landscape' : null);
    }
    // the portrait arrangement is for a phone: a narrow window on a touch screen. A computer with a mouse keeps the desk
    // arrangement at any width, scaled to fit (the owner's word of 14 December 2026). Without matchMedia (the checks'
    // sandbox) the width alone decides, as before.
    function phone() {
      if ((root.innerWidth || 1024) >= 720) return false;
      if (typeof root.matchMedia !== 'function') return true;
      try { return root.matchMedia('(pointer: coarse)').matches || root.matchMedia('(hover: none)').matches; } catch (e) { return true; }
    }
    function mount() {
      var device = host.device('track:' + dev);
      if (!device || !S.panel) return;
      panelKey = root.Panels.for(device, host);
      if (!panelKey) return;
      var lay = wantLayout();
      if (panel && lay === layout) { fit(); return; }
      if (panel) { try { panel.dispose(); } catch (e) { /* ignore */ } panel = null; }
      layout = lay;
      panel = root.Panels.render(device, host, Object.assign({ layout: lay || undefined, rec: true, chain: machine ? undefined : chain }, o.panelOpts || {}));
      S.panel.textContent = '';
      S.panel.appendChild(panel.el);
      fit();
    }
    function fit() {
      if (!panel) return;
      var d = def(), sz = (layout && d.layouts[layout]) || d.size, portrait = layout === 'portrait';
      var w = Math.max(200, S.panel.clientWidth - (portrait ? 8 : 16));
      var hh = Math.round(w * sz.h / sz.w);
      if (!portrait) {                                  // the desk: fit the width and the height left under the bar
        // the Main FX dock (rack.js) stands at the foot of the window: the panel is fitted above it
        var top = S.panel.getBoundingClientRect().top + (root.scrollY || 0), room = Math.max(320, (root.innerHeight || 800) - top - (api.dockHeight ? api.dockHeight() + 10 : 40));
        if (hh > room) { hh = room; w = Math.round(hh * sz.w / sz.h); }
      }
      panel.el.style.width = w + 'px'; panel.el.style.height = hh + 'px';
      panel.resize(w, hh);
      panel.el.style.width = w + 'px'; panel.el.style.height = hh + 'px';
    }
    var rzT = 0;
    root.addEventListener('resize', function () { if (rzT) clearTimeout(rzT); rzT = setTimeout(function () { rzT = 0; mount(); }, 120); });

    // ---- a chain of patterns (the panel's Shift-click on a second key of the same block; A1 2.9): one section per pattern,
    // named section, section2, ...; the song loops over all of them. One undo entry. chain([letter]) goes back to one section.
    function chain(letters) {
      if (!letters || !letters.length) return false;
      var ed = host.editor(), d = host.document();
      var run = function (e) {
        var first = e.doc.sections[0];
        e.setPlay(first.name, dev, letters[0]);                 // the undo snapshot for the whole change
        var base = clone(e.doc.sections[0]);
        e.doc.sections = letters.map(function (L, i) {
          var s = clone(base), t = e.track(dev), v = t && t.variants[L];
          s.name = i ? section + (i + 1) : section; s.play = clone(base.play); s.play[dev] = L; s.bars = v ? v.bars : 1;
          if (i) { delete s.set; delete s.ramp; delete s.fx; }
          return s;
        });
        return true;
      };
      if (ed.group) ed.group(run); else run(ed);
      host.commit();
      if (host.transport.playing) host.transport.loop(loopRef());
      paintBar();
      return true;
    }
    function chainedNow() {                                      // the letters of the chain the document holds, else null
      if (o.sections && o.sections.length) return null;
      var secs = host.document().sections;
      return secs.length > 1 ? secs.map(function (x) { return x.play && x.play[dev]; }) : null;
    }
    api.chain = chain; api.chained = chainedNow;
    function loopRef() { return chainedNow() ? null : section; }

    // ---- bar: play, patterns, tempo, kick, drive, undo
    function current() { var s = host.document().sections[0]; return (s.play && s.play[dev]) || 'A'; }
    function selectPattern(i) {
      var p = api.patterns[i]; if (!p) return;
      if (chainedNow() && !machine) { chain([LETTERS[i]]); return; }
      var ed = host.editor(), L = LETTERS[i], names = p.voices ? Object.keys(p.voices) : [dev];
      var run = function (e) { names.forEach(function (tn) { if (e.track(tn)) e.setPlay(section, tn, L); }); return true; };
      if (ed.group) ed.group(run); else run(ed);
      host.commit();
      paintBar();
    }
    api.pattern = selectPattern;
    var patBtns = api.patterns.map(function (p, i) {
      var b = doc.createElement('button');
      b.type = 'button'; b.className = 'so-btn so-pat'; b.textContent = String(i + 1);
      b.setAttribute('role', 'radio'); b.setAttribute('aria-label', 'Pattern ' + (i + 1) + ': ' + p.name); b.title = p.name;
      b.addEventListener('click', function () { selectPattern(i); });
      if (S.patterns) S.patterns.appendChild(b);
      return b;
    });
    function paintBar() {
      var cur = current(), playing = !!(host.transport && host.transport.playing);
      patBtns.forEach(function (b, i) { b.setAttribute('aria-checked', LETTERS[i] === cur ? 'true' : 'false'); });
      if (S.play) { S.play.setAttribute('aria-pressed', playing ? 'true' : 'false'); S.play.textContent = playing ? 'Stop' : 'Play'; }
      if (S.drum && kick) {
        var muted = false;
        try { muted = !!host.getParam(kick + '.mute'); } catch (e) { /* ignore */ }
        S.drum.setAttribute('aria-pressed', muted ? 'false' : 'true');
        S.drum.textContent = muted ? 'Backing kick: off' : 'Backing kick: on';
      }
      if (S.bpm) { var b = host.bpm(); if (doc.activeElement !== S.bpm && String(Math.round(b)) !== S.bpm.value) S.bpm.value = String(Math.round(b)); }
      var ed = host.editor();
      if (S.undo) S.undo.disabled = !ed.canUndo();
      if (S.redo) S.redo.disabled = !ed.canRedo();
    }
    // the page's one play/stop toggle: the Play button and the Space bar both come here (o.onToggle lets a page put its own
    // state back after a start, as the machine pages do with the panel's play mode)
    function toggle() {
      if (!started) return false;
      if (host.transport.playing) host.transport.stop();
      else { host.transport.loop(loopRef()); host.transport.play(); }
      paintBar();
      if (o.onToggle) { try { o.onToggle(api); } catch (e) { if (root.console) console.error(e); } }
      return true;
    }
    api.toggle = toggle;
    if (S.play) S.play.addEventListener('click', toggle);
    function setBpm(v) { v = Math.max(40, Math.min(300, Math.round(+v || o.bpm || 120))); host.setParam('bpm', v); paintBar(); }
    if (S.bpm) S.bpm.addEventListener('change', function () { setBpm(S.bpm.value); });
    if (S.slower) S.slower.addEventListener('click', function () { setBpm(host.bpm() - 1); });
    if (S.faster) S.faster.addEventListener('click', function () { setBpm(host.bpm() + 1); });
    if (S.drum && kick) S.drum.addEventListener('click', function () { var m = !!host.getParam(kick + '.mute'); host.mute(kick, !m); paintBar(); });
    function setDrive() {
      var v = +S.drive.value;
      host.bypass('track:' + dev + ':drive', v <= 0);
      if (v > 0) host.setParam(dev + '.drive.drive', v);
    }
    if (S.drive && o.drive) {
      S.drive.addEventListener('input', setDrive);
      onDouble(S.drive, function () { if (+S.drive.value !== 0) { S.drive.value = '0'; setDrive(); } });
    }
    function undo(redo) {
      var ed = host.editor();
      if (redo ? ed.redo() : ed.undo()) { host.commit(); if (host.transport.playing) host.transport.loop(loopRef()); }
      paintBar();
    }
    if (S.undo) S.undo.addEventListener('click', function () { undo(false); });
    if (S.redo) S.redo.addEventListener('click', function () { undo(true); });
    if (doc.addEventListener) doc.addEventListener('keydown', function (e) {
      var t = e.target && e.target.tagName;
      if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undo(!!e.shiftKey); }
    });
    // Space starts and stops, as in the app (Operator Crew U1, finding 6). It is left alone in a field, a select, an editable
    // element, a dialog or menu (their own buttons keep Space) and before the audio has started (the start button keeps it).
    // Anywhere else, a focused button or panel key does not also fire its own click: the listener runs first (capture), stops
    // the event, and swallows the matching keyup (some browsers click on keyup).
    function isSpace(e) { return e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space'; }
    function spaceOwned(el) {
      for (var n = el, k = 0; n && k < 40; n = n.parentNode, k++) {
        var tag = n.tagName, role = n.getAttribute ? n.getAttribute('role') : null;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'DIALOG') return true;
        if (n.isContentEditable || (n.getAttribute && n.getAttribute('contenteditable') === 'true')) return true;
        if (role === 'dialog' || role === 'menu' || role === 'listbox' || role === 'menuitem' || role === 'combobox' || role === 'textbox' || role === 'spinbutton') return true;
        if (n.className && typeof n.className === 'string' && /(^|\s)so-dlg-back(\s|$)/.test(n.className)) return true;
      }
      return false;
    }
    var spaceDown = false;
    api.space = function (e) {                      // true when the page took the key
      if (!isSpace(e) || e.ctrlKey || e.metaKey || e.altKey || !started) return false;
      if (spaceOwned(e.target)) return false;
      e.preventDefault(); if (e.stopPropagation) e.stopPropagation();
      if (!e.repeat) { spaceDown = true; toggle(); }
      return true;
    };
    if (doc.addEventListener) {
      doc.addEventListener('keydown', api.space, true);
      doc.addEventListener('keyup', function (e) {
        if (!spaceDown || !isSpace(e)) return;
        spaceDown = false; e.preventDefault(); if (e.stopPropagation) e.stopPropagation();
      }, true);
    }

    // ---- presets and patterns through W1's Presets (feature-detected; absent: hidden, the stored patterns stay)
    var PR = root.Presets;
    var hasPatch = !!(o.presets && o.presets.patch && PR && typeof PR.list === 'function' && typeof PR.apply === 'function' && typeof PR.capture === 'function' && typeof PR.save === 'function');
    var hasPat = !!(o.presets && o.presets.pattern && PR && PR.patterns && typeof PR.patterns.list === 'function' && typeof PR.patterns.get === 'function' && typeof PR.patterns.save === 'function');
    api.presets = { patch: hasPatch, pattern: hasPat };
    function capturePattern() {
      var d = host.document(), sec = d.sections[0];
      function vOf(tn) { var t = null; d.tracks.forEach(function (x) { if (x.name === tn) t = x; }); var L = sec.play && sec.play[tn]; if (L === true) L = 'A'; return t && L && t.variants[L] ? clone(t.variants[L]) : null; }
      if (!machine) return vOf(dev);
      var voices = {};
      d.tracks.forEach(function (t) { if (t.name !== kick) { var v = vOf(t.name); if (v) voices[t.type] = v; } });
      return { voices: voices, bpm: host.bpm(), swing: host.swing() };
    }
    function applyPattern(p) {
      if (!p) return false;
      var ed = host.editor(), d = host.document(), sec = d.sections[0], list = [];
      if (machine) { d.tracks.forEach(function (t) { if (p.voices && p.voices[t.type]) list.push([t.name, p.voices[t.type]]); }); }
      else list.push([dev, p]);
      var run = function (e) {
        list.forEach(function (it) {
          var tn = it[0], v = variantOf(it[1]), L = sec.play[tn] === true ? 'A' : (sec.play[tn] || 'A');
          if (!sec.play[tn]) e.setPlay(section, tn, L);
          e.setVariantBars(tn, L, v.bars, 'empty');
          for (var i = 0; i < v.bars * 16; i++) { e.setStep(tn, L, i, null); if (v.cells[i]) e.setStep(tn, L, i, v.cells[i]); }
          if (typeof e.setVariantTiming === 'function' && root.SongDoc && root.SongDoc.TIMING) e.setVariantTiming(tn, L, { steps: v.steps || null, div: v.div || null });   // pattern length and triplet (B2)
        });
        return true;
      };
      ed.group(run);
      if (machine && p.bpm) host.setParam('bpm', p.bpm);
      host.commit(); paintBar();
      return true;
    }
    api.capturePattern = capturePattern; api.applyPattern = applyPattern;
    // the patch and pattern rows share one box: always shown on a desk, behind one "Presets" button on a phone (solo.css)
    var presetBody = null;
    function presetsBox() {
      if (presetBody) return presetBody;
      var wrap = h('div', { className: 'so-presets', id: 'so-presets-wrap' }, S.bar);
      var tg = h('button', { type: 'button', className: 'so-btn so-presets-toggle', id: 'so-presets-toggle', 'aria-expanded': 'false', 'aria-controls': 'so-presets-body',
        title: 'Load, save, copy and paste patches and patterns' }, wrap, 'Presets');
      presetBody = h('div', { className: 'so-presets-body', id: 'so-presets-body' }, wrap);
      tg.addEventListener('click', function () {
        var open = tg.getAttribute('aria-expanded') !== 'true';
        tg.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) wrap.setAttribute('data-open', 'true'); else wrap.removeAttribute('data-open');
      });
      return presetBody;
    }
    function menu(kind) {
      var type = o.presets[kind], isPat = kind === 'pattern', store = isPat ? PR.patterns : PR;
      var g = h('div', { className: 'so-group so-menu', 'aria-label': isPat ? 'Pattern bank' : 'Patch presets' }, presetsBox());
      var lab = h('label', { className: 'so-field' }, g); h('span', null, lab, isPat ? 'Pattern' : 'Patch');
      var sel = h('select', { className: 'so-select', 'aria-label': isPat ? 'Stored pattern' : 'Patch preset' }, lab);
      function fill(keep) {
        sel.textContent = '';
        h('option', { value: '' }, sel, isPat ? 'Load a pattern…' : 'Load a patch…');
        var items = []; try { items = store.list(type) || []; } catch (e) { items = []; }
        items.forEach(function (it) { h('option', { value: it.id }, sel, (it.factory ? '' : '★ ') + it.name); });
        sel.value = keep || '';
      }
      fill();
      if (typeof PR.on === 'function') { try { PR.on('change', function () { fill(sel.value); }); } catch (e) { /* ignore */ } }
      sel.addEventListener('change', function () {
        var id = sel.value; if (!id) return;
        if (isPat) { var p = null; try { p = store.get(type, id); } catch (e) { p = null; } applyPattern(p && (p.pattern || p)); }
        else { try { PR.apply(host, dev, id); } catch (e) { /* ignore */ } paintBar(); }
      });
      var save = h('button', { type: 'button', className: 'so-btn', 'aria-label': isPat ? 'Save the pattern' : 'Save the patch' }, g, 'Save');
      save.addEventListener('click', function () {
        dialog({ title: isPat ? 'Save the pattern' : 'Save the patch', name: isPat ? 'My pattern' : 'My patch', buttons: [['Save', function (r) {
          var nm = (r.name || '').trim(); if (!nm) return 'Give it a name.';
          var id = null;
          try { id = isPat ? store.save(type, nm, capturePattern()) : PR.save(type, nm, PR.capture(host, dev)); } catch (e) { return 'Not saved: ' + (e && e.message ? e.message : e); }
          fill(id); r.close(); return '';
        }]] });
      });
      var cp = h('button', { type: 'button', className: 'so-btn', 'aria-label': isPat ? 'Copy the pattern as text' : 'Copy the patch as text' }, g, 'Copy as text');
      cp.addEventListener('click', function () {
        var text = '';
        try {
          var id = sel.value;
          if (!id) id = isPat ? store.save(type, 'Copied pattern', capturePattern()) : PR.save(type, 'Copied patch', PR.capture(host, dev));
          text = store.exportText(type, id);
          fill(id);
        } catch (e) { text = ''; }
        dialog({ title: isPat ? 'Pattern as text' : 'Patch as text', note: 'Copy this text and keep it, then load it again with Paste text. Export, in the bar, keeps the whole machine as a file.', text: text, readOnly: true,
          buttons: [['Copy', function (r) { return copyText(r.ta, text); }]] });
      });
      var ps = h('button', { type: 'button', className: 'so-btn', 'aria-label': isPat ? 'Paste a pattern as text' : 'Paste a patch as text' }, g, 'Paste text');
      ps.addEventListener('click', function () {
        dialog({ title: isPat ? 'Paste a pattern' : 'Paste a patch', note: 'Paste text copied from this page.', text: '', buttons: [['Load', function (r) {
          var got;
          try { got = store.importText(r.text || ''); } catch (e) { return 'Not understood: ' + (e && e.message ? e.message : e); }
          if (!got || !got.id) return 'Not understood.';
          if (got.type && got.type !== type) return 'That text is for ' + got.type + ', not this instrument.';
          fill(got.id);
          if (isPat) { var p = store.get(type, got.id); applyPattern(p && (p.pattern || p)); } else { PR.apply(host, dev, got.id); }
          r.close(); return '';
        }]] });
      });
      return g;
    }
    if (S.bar && hasPatch) menu('patch');
    if (S.bar && hasPat) menu('pattern');

    // ---- the engine (Studio Crew G1, 10 December). A classic synth page (303, D, 106) can run its instrument on the
    // AudioWorklet voice (the accurate one) or on plain Web Audio nodes, the kind of engine the 909 page uses (classics.js's
    // plain-node path, an approximation). The page picks with: #webaudio or #worklet in the address, else the visitor's last
    // choice (localStorage, a convenience), else o.engine, else 'worklet'. 'webaudio' wraps Worklets.load so the next
    // context resolves false without trying addModule: classics.js then builds its plain-node voice, as on a failed load.
    var W = root.Worklets, classic = !!(W && typeof W.load === 'function');
    var plain = false, origLoad = classic ? W.load : null;
    function storeGet(k) { try { return root.localStorage ? root.localStorage.getItem(k) : null; } catch (e) { return null; } }
    function storeSet(k, v) { try { if (root.localStorage) root.localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
    var ENGINE_KEY = 'hv.solo.engine.' + (o.global || o.title || 'page');
    if (classic) {
      var hash = String((root.location && root.location.hash) || '').replace(/^#/, '').toLowerCase();
      var want = hash === 'webaudio' || hash === 'plain' ? 'webaudio' : hash === 'worklet' ? 'worklet' : (storeGet(ENGINE_KEY) || o.engine || 'worklet');
      plain = want === 'webaudio';
      W.load = function (c) { return plain ? Promise.resolve(false) : origLoad.call(W, c); };
    }
    api.plain = function () { return plain; };

    // ---- start on a tap
    function engineKind() {
      try { var t = host.engine().tracks[dev]; if (!t || !t.inst) return 'none'; return t.inst.engine || 'webaudio'; } catch (e) { return 'none'; }
    }
    function sayEngine() {
      var kind = engineKind();
      if (kind === 'worklet') status('AudioWorklet engine', 'worklet');
      else if (kind === 'webaudio') status('Web Audio engine', 'worklet');
      else if (plain) status('Plain Web Audio engine (as the 909 page): an approximation of the ' + o.title + ' voice', 'plain');
      else status('Approximate fallback engine: the AudioWorklet did not load, so this is not the accurate ' + o.title + ' sound', 'fallback');
      api.engine = kind;
      if (S.engine) S.engine.value = plain ? 'webaudio' : 'worklet';
      return kind;
    }
    var starting = false;
    function start() {
      if (started) return;
      // a second tap while the context waits for a gesture (Safari, or a page opened inside the machines page): resume it
      if (starting) { try { var c0 = host.context(); if (c0 && c0.state !== 'running' && c0.resume) c0.resume().catch(function () {}); } catch (e) { /* ignore */ } return; }
      starting = true;
      if (S['gate-note']) S['gate-note'].textContent = 'Starting…';
      host.start().then(function (ok) {
        starting = false;
        if (!ok) { if (S['gate-note']) S['gate-note'].textContent = 'This browser could not start audio. Try another browser, or tap again.'; return; }
        started = true;
        if (S.gate) S.gate.hidden = true;
        if (S.play) S.play.disabled = false;
        sayEngine();
        mount();
        host.transport.loop(loopRef());
        host.transport.play();
        paintBar();
        watch.begin();
        if (o.onStart) { try { o.onStart(api); } catch (e) { if (root.console) console.error(e); } }
      });
    }
    if (S.start) S.start.addEventListener('click', start);
    api.start = start;

    // ---- a fresh audio context, on the engine `plain` names, keeping the document and the position (Host.setAudioOptions
    // builds a new context when the latency hint changes; the hint alternates between 'interactive' and 'balanced'). The
    // transport is started again if it was playing. Resolves true when the new context is in place.
    var rebuilding = false;
    function freshContext(why) {
      if (!started || rebuilding || typeof host.setAudioOptions !== 'function') return Promise.resolve(false);
      rebuilding = true;
      var was = host.transport.playing, cur = host.audioOptions ? host.audioOptions().latencyHint : 'interactive';
      return Promise.resolve(host.setAudioOptions({ latencyHint: cur === 'balanced' ? 'interactive' : 'balanced' })).then(function (ok) {
        rebuilding = false;
        sayEngine(); mount();
        if (was) { host.transport.loop(loopRef()); host.transport.play(); }
        paintBar(); watch.rewrap(); watch.note(why);
        if (o.onToggle) { try { o.onToggle(api); } catch (e) { /* ignore */ } }
        return !!ok;
      }, function () { rebuilding = false; watch.note(why + ' (failed)'); return false; });
    }
    function setEngine(kind) {                       // 'worklet' | 'webaudio', from the bar's select (a tap: a user gesture)
      if (!classic) return Promise.resolve(false);
      var p = kind === 'webaudio';
      storeSet(ENGINE_KEY, p ? 'webaudio' : 'worklet');
      if (p === plain) return Promise.resolve(true);
      plain = p;
      if (!started) { sayEngine(); return Promise.resolve(true); }
      return freshContext(p ? 'switched to the plain Web Audio engine' : 'switched to the AudioWorklet engine');
    }
    api.setEngine = setEngine;
    if (classic && S.bar && o.engineChoice !== false) {
      var eg = h('label', { className: 'so-field so-engine', title: 'AudioWorklet: the accurate voice. Plain Web Audio: native nodes, as the 909 page uses; an approximation.' }, S.bar);
      h('span', null, eg, 'Engine');
      S.engine = h('select', { id: 'so-engine', className: 'so-select', 'aria-label': 'Audio engine' }, eg);
      h('option', { value: 'worklet' }, S.engine, 'AudioWorklet (accurate)');
      h('option', { value: 'webaudio' }, S.engine, 'Plain Web Audio (as the 909)');
      S.engine.value = plain ? 'webaudio' : 'worklet';
      S.engine.addEventListener('change', function () { setEngine(S.engine.value); });
    }

    // ---- the watchdog and the state line (G1). Every 250 ms while started: the context's state, the engine, the time of the
    // last note the sequencer handed the instrument, the output level and any non-finite sample. A page that goes quiet says
    // why on the line, and recovers where it can:
    //   context suspended or interrupted while playing -> resume() now, and again on the next tap or key, or when visible;
    //   non-finite samples at the output, or silence for longer than the pattern can rest (notes were handed to the
    //   instrument during the window, the track is not muted, its level is above 0) -> a fresh context on the same
    //   engine; a second fault within 60 s on the AudioWorklet engine -> the plain Web Audio engine.
    S.state = doc.getElementById('so-state');
    if (!S.state && S.bar && S.bar.parentNode) {
      S.state = h('p', { id: 'so-state', className: 'so-state', role: 'status', 'aria-live': 'polite' });
      S.bar.parentNode.insertBefore(S.state, S.bar.nextSibling);
    }
    var watch = (function () {
      var timer = 0, an = null, anCtx = null, buf = null, wrapped = null, last = { t: -1, n: 0 }, hist = [], fault = null;
      var faults = [], recoveries = 0, quietSince = -1, lastMsg = '', armed = false;
      function ctx() { try { return host.context(); } catch (e) { return null; } }
      function rewrap() {                                         // count the notes handed to the page's instrument
        var inst = null;
        try { var t = host.engine().tracks[dev]; inst = t && t.inst; } catch (e) { inst = null; }
        if (!inst || inst === wrapped || typeof inst.trigger !== 'function') return;
        var orig = inst.trigger;
        inst.trigger = function (t, ev) { last.t = t; last.n++; hist.push(t); if (hist.length > 64) hist.shift(); return orig.apply(this, arguments); };
        wrapped = inst;
      }
      function analyser(c) {
        if (an && anCtx === c) return an;
        an = null; anCtx = c;
        try {
          var src = host.analyser();
          if (src && c) { an = c.createAnalyser(); an.fftSize = 16384; src.connect(an); buf = new Float32Array(an.fftSize); }
        } catch (e) { an = null; }
        return an;
      }
      function level(c) {                                         // peak of the last 16384 samples (over 250 ms: the reads overlap), and non-finite samples in it
        var a = analyser(c); if (!a) return { peak: -1, bad: 0 };
        var pk = 0, bad = 0;
        try { a.getFloatTimeDomainData(buf); } catch (e) { return { peak: -1, bad: 0 }; }
        for (var i = 0; i < buf.length; i++) { var x = buf[i]; if (x !== x || x === Infinity || x === -Infinity) bad++; else if (x > pk) pk = x; else if (-x > pk) pk = -x; }
        return { peak: pk, bad: bad };
      }
      function longestRest() {                                    // seconds the playing pattern of the device may be silent
        var sd = 60 / Math.max(40, host.bpm()) / 4, worst = 4;
        try {
          var d = host.document(), sec = d.sections[0], L = sec.play && sec.play[dev], t = null;
          d.tracks.forEach(function (x) { if (x.name === dev) t = x; });
          if (L === true) L = 'A';
          var v = t && L && t.variants[L], cells = v && v.cells;
          if (cells && cells.length) {
            var run = 0, best = 0, n = cells.length;
            for (var i = 0; i < 2 * n; i++) { var c = cells[i % n]; if (c) { run = 0; i += Math.max(1, c.len || 1) - 1; } else { run++; if (run > best) best = run; } }
            worst = Math.min(best, n) + 1;
          }
        } catch (e) { worst = 4; }
        return Math.max(1.5, worst * sd + 0.8);                   // the rest, one step, and 0.8 s for a release or a scheduling slip
      }
      function note(msg) { lastMsg = msg + ' at ' + new Date().toLocaleTimeString(); paint(); }
      function resumeNow() { var c = ctx(); if (c && c.state !== 'running' && c.state !== 'closed' && c.resume) { try { var r = c.resume(); if (r && r.catch) r.catch(function () {}); } catch (e) { /* ignore */ } } }
      function arm() {                                            // resume on the next gesture (iOS and Safari need one)
        if (armed) return; armed = true;
        var on = function () { resumeNow(); armed = false; ['pointerdown', 'keydown', 'touchend'].forEach(function (k) { doc.removeEventListener(k, on, true); }); };
        ['pointerdown', 'keydown', 'touchend'].forEach(function (k) { doc.addEventListener(k, on, true); });
      }
      function recover(why) {
        var now = Date.now();
        faults = faults.filter(function (t) { return now - t < 60000; }); faults.push(now);
        recoveries++;
        if (faults.length >= 2 && classic && !plain) { plain = true; storeSet(ENGINE_KEY, 'webaudio'); return freshContext(why + '; again within a minute: moved to the plain Web Audio engine'); }
        return freshContext(why + ': rebuilt the audio');
      }
      function tick() {
        if (!started || rebuilding) return;
        var c = ctx(); if (!c) return;
        rewrap();
        var playing = host.transport.playing, st = c.state, now = c.currentTime, lv = level(c);
        hist = hist.filter(function (t) { return t > now - 8; });
        fault = null;
        if (playing && st !== 'running') {
          fault = 'The browser ' + (st === 'interrupted' ? 'interrupted' : st === 'closed' ? 'closed' : 'suspended') + ' audio (context ' + st + '): tap anywhere to resume';
          resumeNow(); arm();
        } else if (playing && lv.bad) {
          fault = 'Non-finite samples at the output'; quietSince = -1; recover(fault + ' (' + lv.bad + ' of ' + buf.length + ')');
        } else if (playing && lv.peak >= 0) {
          if (lv.peak > 1e-4) quietSince = -1;
          else if (quietSince < 0) quietSince = now;
          var muted = false, lvl = 1;
          try { muted = !!host.getParam(dev + '.mute'); lvl = +host.getParam(dev + '.level'); } catch (e) { /* ignore */ }
          var win = longestRest(), handed = hist.filter(function (t) { return t >= quietSince && t <= now - 0.3; }).length;
          if (quietSince >= 0 && now - quietSince > win && handed >= 2 && !muted && !(lvl === 0)) {
            fault = 'Silent for ' + (now - quietSince).toFixed(1) + ' s while ' + handed + ' notes were played';
            quietSince = -1; recover(fault);
          }
        } else quietSince = -1;
        api.audioState = { context: st, engine: engineKind(), sampleRate: c.sampleRate, time: now, lastNote: last.t, notes: last.n, peak: lv.peak, nonFinite: lv.bad, fault: fault, recoveries: recoveries, message: lastMsg };
        paint();
      }
      function paint() {
        if (!S.state || !api.audioState) return;
        var a = api.audioState, db = a.peak > 0 ? (20 * Math.log10(a.peak)).toFixed(0) + ' dB' : (a.peak === 0 ? 'silent' : 'no meter');
        var lag = a.lastNote >= 0 ? (a.lastNote - a.time >= 0 ? 'next note in ' + (a.lastNote - a.time).toFixed(2) + ' s' : 'last note ' + (a.time - a.lastNote).toFixed(1) + ' s ago') : 'no note yet';
        var line = 'Audio: context ' + a.context + ' · ' + (a.engine === 'worklet' ? 'AudioWorklet' : a.engine === 'fallback' ? 'plain nodes' : 'Web Audio') + ' · ' + Math.round(a.sampleRate / 100) / 10 + ' kHz · ' + lag + ' · ' + db;
        if (a.fault) line = a.fault + '. ' + line;
        else if (a.message) line += ' · ' + a.message;
        S.state.textContent = line;
        S.state.setAttribute('data-kind', a.fault ? 'fault' : (a.message ? 'note' : ''));
      }
      function begin() {
        if (timer) return;
        var si = root.setInterval || (typeof setInterval === 'function' ? setInterval : null);
        if (!si) return;
        timer = si(tick, 250);
        if (doc.addEventListener) doc.addEventListener('visibilitychange', function () { if (!doc.hidden) resumeNow(); });
        rewrap(); tick();
      }
      return { begin: begin, rewrap: rewrap, note: note, tick: tick };
    })();
    api.watchdog = watch;

    // ---- frame loop
    var lastBar = 0;
    function frame(ts) {
      root.requestAnimationFrame(frame);
      if (panel) { try { panel.update(); } catch (e) { if (root.console) root.console.error(e); } }
      if (ts - lastBar > 250) { lastBar = ts; paintBar(); if (o.onFrame) { try { o.onFrame(api); } catch (e) { /* ignore */ } } }
    }
    mount();
    paintBar();
    root.requestAnimationFrame(frame);
    api.paint = paintBar;
    api.fit = fit;
    // a document put on the machine whole (rack.js: a save, a file, start over): the drive slider follows it, the panel
    // draws it, and the transport goes on if it was running
    api.afterLoad = function (wasPlaying) {
      if (S.drive && o.drive) {
        var dt = null; host.document().tracks.forEach(function (t) { if (t.name === dev) (t.chain || []).forEach(function (u) { if (u && u.name === 'drive') dt = u; }); });
        S.drive.value = dt && !dt.bypass ? String(dt.drive) : '0';
      }
      if (panel) { try { panel.dispose(); } catch (e) { /* ignore */ } panel = null; }
      mount();
      if (wasPlaying && started) { host.transport.loop(loopRef()); host.transport.play(); if (o.onToggle) { try { o.onToggle(api); } catch (e) { /* ignore */ } } }
      paintBar();
    };
    if (root.SoloRack && typeof root.SoloRack.attach === 'function') { try { root.SoloRack.attach(api, o); fit(); } catch (e) { if (root.console) console.error(e); } }
    return api;
  }

  // inside the machines page (/machines/): that page has the logo and the machine's name, so this one leaves them out
  try { if (doc.documentElement && /[?&]embed=1/.test(String(root.location && root.location.search))) doc.documentElement.setAttribute('data-embed', 'true'); } catch (e) { /* ignore */ }
  root.Solo = { boot: boot, parse: parse, note: noteOf, dialog: dialog, onDouble: onDouble, version: 1 };
})();
