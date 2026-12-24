/* ReCut app engine - host.js
 * Global `Host`: the one object the UI talks to. The UI never touches the Sequencer or the AudioContext directly,
 * so a native engine can replace this file later. Contract: app/CONTRACT.md, "Host (A1)".
 *
 *   var host = Host.create();                  // builds the song on a context-less engine: devices, params, editor work
 *   host.start().then(function (audio) {});    // on a user gesture: AudioContext, live rebuild; resolves true / false
 *   host.editor().setStepInSection('mainB', 'bass', 2, {vel: 0.6}); host.commit();
 *   host.setParam('stab.cutoff', 900); host.hold('stab.cutoff'); host.release('stab.cutoff');
 *   host.devices(); host.meter('track:kick'); host.meter('master');
 *   host.transport.play(); host.on('step', function (e) { e.step, e.bar, e.section });
 *
 * Device ids: track:<name> (instrument), track:<name>:<unit> (insert), track:<name>:sc, track:<name>:channel,
 * send:<name>, master:<unit>. meter('master') reads the final output.
 * Events: 'step' {step, bar, section, name, time}, 'section' {section, name}, 'play', 'stop',
 *         'document' {reason: 'start'|'load'|'commit', rebuilt}, 'param' {path, value, source: 'ui'|'arrangement'},
 *         'audio' {id, status: 'loaded'|'missing'|'unloaded'}, 'bypass' {id, on}.
 * Undo: every host.hold(path) (the start of a knob gesture) and host.bypass take one undo snapshot of the document.
 * Audio (sampler, CONTRACT "Sampler"): host.loadAudio(File|Blob|URL|ArrayBuffer, {id, name, src}) -> Promise<bufferId>,
 *   host.audio(), host.buffer(id), host.unloadAudio(id), host.reloadAudio({shell, base}), host.audioReady(),
 *   host.addSampler(source, {name, family, pattern}) -> Promise<trackName>. doc.audio holds references, never bytes.
 * Nothing throws without an AudioContext.
 */
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  var STEPS = 16;

  var FAMILY = {
    kick: 'drums', clap: 'drums', hat_closed: 'drums', hat_open: 'drums', shaker: 'drums', perc: 'drums',
    sub: 'bass', bass: 'bass', tb303: 'bass', modeld: 'bass', juno: 'keys', stab: 'keys', lead: 'keys', pad: 'keys', riser: 'fx', impact: 'fx', sampler: 'drums', audio: 'fx',
    compressor: 'dynamics', limiter: 'dynamics', sidechain: 'dynamics', delay: 'time', reverb: 'time', chorus: 'time',
    filter: 'tone', eq3: 'tone', saturator: 'tone', widener: 'utility', channel: 'utility'
  };
  var SEQ_EVENTS = ['step', 'section', 'play', 'stop', 'param'];
  var SILENT = { level: 0, peak: 0, reduction: null, correlation: null };

  function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
  function isArr(a) { return Object.prototype.toString.call(a) === '[object Array]'; }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  var FAMILIES = { drums: 1, bass: 1, keys: 1, fx: 1, dynamics: 1, time: 1, tone: 1, utility: 1 };
  function family(type) { return FAMILY[type] || 'utility'; }
  function isSamplerDef(t) { return !!t && (t.type === 'sampler' || t.inst === 'sampler'); }
  function isAudioDef(t) { return !!t && (t.type === 'audio' || t.inst === 'audio'); }
  function isBuf(x) { return Object.prototype.toString.call(x) === '[object ArrayBuffer]'; }
  function isView(x) { return typeof ArrayBuffer !== 'undefined' && typeof ArrayBuffer.isView === 'function' && ArrayBuffer.isView(x); }
  var URLISH = /^(https?:|blob:|data:)/i;
  function warn(msg) { try { if (typeof console !== 'undefined' && console.warn) console.warn('[Host] ' + msg); } catch (e) {} }

  // the document minus what commit() can apply in place (variants, sections, progression, name, key)
  function structKey(doc) {
    var tr = [], i, k;
    for (i = 0; i < (doc.tracks || []).length; i++) {
      var t = doc.tracks[i], o = {};
      for (k in t) if (has(t, k) && k !== 'variants' && k !== 'muted' && !(k === 'clips' && isAudioDef(t))) o[k] = t[k];   // clips and the saved mute apply in place
      tr.push(o);
    }
    return JSON.stringify({ bpm: doc.bpm, swing: doc.swing, sends: doc.sends, master: doc.master || null, tracks: tr });
  }
  // a doc chain entry -> its unit name, as Processors.chain names it (null for entries the chain skips)
  function entryName(s) {
    if (typeof s === 'string') return s;
    if (isArr(s)) return (s[1] && s[1].name) || s[0];
    if (s && s.input !== undefined && s.set) return s.name || s.type;
    if (s && s.type) return s.name || s.type;
    return null;
  }
  function entryObject(t, j) {
    var s = t.chain[j], o, k;
    if (typeof s === 'string') o = { type: s };
    else if (isArr(s)) { o = { type: s[0] }; if (s[1]) for (k in s[1]) if (has(s[1], k)) o[k] = s[1][k]; }
    else return s;
    t.chain[j] = o;
    return o;
  }
  function docTrack(doc, name) {
    for (var i = 0; i < (doc.tracks || []).length; i++) if (doc.tracks[i].name === name) return doc.tracks[i];
    return null;
  }
  function applyMaster(seq, doc) {
    var m = doc && doc.master;
    if (!m || typeof m !== 'object') return;
    for (var u in m) if (has(m, u) && m[u] && typeof m[u] === 'object') for (var p in m[u]) if (has(m[u], p) && p !== 'bypass') seq.setParam('master.' + u + '.' + p, m[u][p]);
  }

  // Editor operations the views asked for (A5) that songdoc.js does not have yet. They live here, on the editor the
  // Host hands out, until songdoc.js takes them over; each takes one undo snapshot like the built-in operations.
  function snapshot(ed) {
    ed._undo.push(JSON.stringify(ed.doc));
    if (ed._undo.length > ed.limit) ed._undo.shift();
    ed._redo.length = 0;
  }
  function extendEditor(ed) {
    // run several operations as one undo step: ed.group(function (ed) { ed.forkVariant(...); ed.setPlay(...); })
    ed.group = function (fn) {
      var n = ed._undo.length, limit = ed.limit, r;
      ed.limit = Infinity;
      try { r = fn(ed); }
      finally {
        ed.limit = limit;
        if (ed._undo.length > n + 1) ed._undo.splice(n + 1);
        while (ed._undo.length > limit) ed._undo.shift();
      }
      return r;
    };
    // section fx hits {bar, step, track, bars, vel}: index null adds one, patch null removes one, else merges the patch.
    // Returns the index of the hit, or -1.
    ed.setFx = function (section, index, patch) {
      var sec = ed.section(section); if (!sec) return -1;
      sec.fx = sec.fx || [];
      if (index == null) {
        if (!patch || !patch.track) return -1;
        snapshot(ed); sec.fx.push(clone(patch)); return sec.fx.length - 1;
      }
      if (index < 0 || index >= sec.fx.length) return -1;
      snapshot(ed);
      if (patch === null) { sec.fx.splice(index, 1); return index; }
      for (var k in patch) if (has(patch, k)) { if (patch[k] == null) delete sec.fx[index][k]; else sec.fx[index][k] = patch[k]; }
      return index;
    };
    // change a variant's length in bars. fill 'repeat' (default) loops the existing bars into the new ones, 'empty' leaves rests.
    ed.setVariantBars = function (track, variant, bars, fill) {
      var tr = ed.track(track); bars = bars | 0;
      if (!tr || bars < 1 || bars > 64) return false;
      snapshot(ed);
      var v = tr.variants[variant] || (tr.variants[variant] = SongDoc.emptyVariant(1)), old = v.bars, cells = [], i;
      for (i = 0; i < bars * STEPS; i++) {
        if (i < old * STEPS) cells.push(v.cells[i]);
        else cells.push(fill === 'empty' ? null : clone(v.cells[i % (old * STEPS)]));
      }
      v.bars = bars; v.cells = cells;
      if (v.steps != null && v.steps >= cells.length) delete v.steps;    // a loop length (B2's timing) longer than the cells is dropped
      return true;
    };
    return ed;
  }

  // bypass flags stored in the document: `bypass: true` on a chain entry, a track's sidechain, a send, a master unit
  function applyBypass(seq, doc) {
    var i, j, k, t, tr, n;
    for (i = 0; i < doc.tracks.length; i++) {
      t = doc.tracks[i]; tr = seq.tracks[t.name];
      if (!tr) continue;
      if (t.chain) for (j = 0, k = 0; j < t.chain.length; j++) {
        if (entryName(t.chain[j]) == null) continue;
        var pr = tr.chain.procs[k++], e = t.chain[j];
        if (pr && e && typeof e === 'object' && !isArr(e) && e.bypass) pr.bypass(true);
      }
      if (t.sidechain && t.sidechain.bypass && tr.sc) tr.sc.bypass(true);
    }
    for (n in (doc.sends || {})) if (has(doc.sends, n) && doc.sends[n] && doc.sends[n].bypass && seq.sends[n]) seq.sends[n].bypass(true);
    for (n in (doc.master || {})) if (has(doc.master, n) && doc.master[n] && doc.master[n].bypass && seq.master.get(n)) seq.master.get(n).bypass(true);
  }

  function create(opts) {
    opts = opts || {};
    var Sequencer = root.Sequencer, Song = root.Song, SongDoc = root.SongDoc;
    var host = { version: 1 };
    var ctx = null, live = false, startPromise = null;
    var seq = null, rawSet = null, ed = null, builtKey = null, devCache = null, devById = {};
    var listeners = {}, forwarders = {}, meters = {}, sendNow = {};
    var buffers = {}, decCtx = null, audioPromise = null, gen = 0, lastAudioOpts = opts;

    // ---------------------------------------------------------- events
    function emit(type, e) {
      var l = listeners[type]; if (!l) return;
      l = l.slice();
      for (var i = 0; i < l.length; i++) { try { l[i](e); } catch (x) { warn('listener for ' + type + ' threw: ' + (x && x.message)); } }
    }
    host.on = function (type, fn) { if (typeof fn === 'function') (listeners[type] = listeners[type] || []).push(fn); return host; };
    host.off = function (type, fn) {
      var l = listeners[type]; if (!l) return host;
      if (fn == null) { listeners[type] = []; return host; }
      var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); return host;
    };
    forwarders.step = function (e) {
      var sec = seq && seq.sections[e.section];
      emit('step', { step: e.step, bar: e.bar, section: e.section, name: sec ? sec.name : '', time: e.time });
    };
    forwarders.section = function (e) { emit('section', { section: e.section, name: e.name, time: e.time }); };
    forwarders.play = function (e) { emit('play', { step: e && e.step }); };
    forwarders.stop = function (e) { emit('stop', { step: e && e.step }); };
    forwarders.param = function (e) { emit('param', { path: e.path, value: e.value, source: e.source || 'arrangement', time: e.time }); };
    function attach(s) { for (var i = 0; i < SEQ_EVENTS.length; i++) s.on(SEQ_EVENTS[i], forwarders[SEQ_EVENTS[i]]); }
    function detach(s) { for (var i = 0; i < SEQ_EVENTS.length; i++) s.off(SEQ_EVENTS[i], forwarders[SEQ_EVENTS[i]]); }

    // arrangement writes (section set / ramp) reach seq.setParam with {at}; report them at their audio time
    function wrap(s) {
      var raw = s.setParam;
      s.setParam = function (path, v, o) {
        var r = raw(path, v, o);
        if (r && o && typeof o.at === 'number') {
          var parts = String(path).split('.');
          if (parts.length === 3 && parts[1] === 'send' && s.tracks[parts[0]]) sendNow[path] = clamp(Number(v), 0, 1.5);
          var e = { time: o.at, type: 'param', path: String(path), value: v, source: 'arrangement' };
          if (live && s.playing) s._events.push(e); else forwarders.param(e);
        }
        return r;
      };
      return raw;
    }

    // ---------------------------------------------------------- building
    function getBuffer(id) { var e = buffers[id]; return e ? e.buffer : null; }
    // Song.build with every sampler track's instrument made here, so it gets the Host's buffer resolver
    function buildSong(s, doc) {
      var def = doc, i, k;
      for (i = 0; i < doc.tracks.length; i++) if (isSamplerDef(doc.tracks[i]) || isAudioDef(doc.tracks[i])) break;
      if (i < doc.tracks.length) {
        def = {};
        for (k in doc) if (has(doc, k)) def[k] = doc[k];
        def.tracks = doc.tracks.map(function (t) {
          if (!isSamplerDef(t) && !isAudioDef(t)) return t;
          var t2 = {}, o = {}, q;
          for (q in t) if (has(t, q)) t2[q] = t[q];
          if (isAudioDef(t)) {                               // an audio track: clips on the timeline (audiotrack.js)
            if (root.AudioTrack) t2.inst = root.AudioTrack.create(s.ctx, { clips: t.clips, getBuffer: getBuffer });
            return t2;
          }
          if (t.params) for (q in t.params) if (has(t.params, q)) o[q] = t.params[q];
          o.getBuffer = getBuffer;
          o.getProgram = getProgram;
          t2.inst = root.Synths.create(s.ctx, 'sampler', o);
          return t2;
        });
      }
      Song.build(s, def);
      applyMaster(s, doc);
      applyBypass(s, doc);
    }
    function capture(s) {
      var st = { step: s._step, playing: !!s.playing, loop: s.loopSection, held: {}, mute: {}, solo: {}, seed: s.seed }, k;
      for (k in s.held) if (has(s.held, k)) st.held[k] = true;
      for (k in s.tracks) if (has(s.tracks, k)) { if (s.tracks[k].muted) st.mute[k] = true; if (s.tracks[k].solo) st.solo[k] = true; }
      return st;
    }
    function restore(s, st, keepTransport) {
      var k;
      s.seed = st.seed;
      for (k in st.held) if (has(st.held, k)) s.hold(k);
      for (k in st.mute) if (has(st.mute, k) && s.tracks[k]) s.mute(k, true);
      for (k in st.solo) if (has(st.solo, k) && s.tracks[k]) s.solo(k, true);
      if (!keepTransport) return;
      var max = s.totalBars * STEPS;
      s._step = (st.step >= 0 && st.step < max) ? st.step : 0;
      if (st.loop != null && s.section(st.loop)) s.loop(st.loop);
      if (st.playing && live) s.play();
    }
    function clearMeters() {
      for (var id in meters) if (has(meters, id)) {
        var m = meters[id];
        try { if (m.an) m.an.disconnect(); if (m.split) m.split.disconnect(); if (m.aL) m.aL.disconnect(); if (m.aR) m.aR.disconnect(); } catch (e) {}
      }
      meters = {};
    }
    // dispose the running sequencer and build the editor's document again. state: null (fresh) or {..., transport}
    function rebuild(keepTransport) {
      var doc = ed.doc, old = seq, st = old ? capture(old) : null;
      if (old) { detach(old); try { old.dispose(); } catch (e) {} }
      clearMeters();
      sendNow = {};
      var s = Sequencer.create(live ? ctx : null, { bpm: doc.bpm, swing: doc.swing, seed: st ? st.seed : (opts.seed || 1) });
      rawSet = wrap(s);
      hookReference(s);
      buildSong(s, doc);
      seq = s;
      if (st && keepTransport !== null) restore(s, st, keepTransport);
      syncSavedMutes(s, !(st && keepTransport !== null));
      attach(s);
      builtKey = structKey(doc);
      devCache = null;
    }
    // step, variant, section and progression edits: apply to the running sequencer, no rebuild, no gap
    function applyInPlace() {
      var doc = ed.doc, i, k;
      for (i = 0; i < doc.tracks.length; i++) {
        var t = doc.tracks[i], tr = seq.tracks[t.name];
        if (!tr) continue;
        var vs = {};
        for (k in t.variants) if (has(t.variants, k)) vs[k] = SongDoc.parseVariant(t.variants[k], tr.kind);
        tr.variants = vs;
        if (isAudioDef(t) && tr.inst && typeof tr.inst.setClips === 'function') tr.inst.setClips(t.clips);
      }
      seq.progression = (doc.progression || []).slice();
      seq.setArrangement(doc.sections);
      if (seq._step >= seq.totalBars * STEPS) seq._step = 0;
      if (seq.loopSection != null && !seq.section(seq.loopSection)) seq.loop(null);
      syncSavedMutes(seq, false);
    }
    // the saved mute (doc track muted: true, ruling 11). Song.build applies it as the starting mute; after an edit, undo or
    // redo that changes it, the track's mute follows the document. Only a change moves it: a session mute (M on a
    // track with no saved mute) is left alone. fresh: a new build, nothing to compare with.
    var savedMute = {};
    function syncSavedMutes(s, fresh) {
      var now = {}, i, n;
      for (i = 0; i < ed.doc.tracks.length; i++) if (ed.doc.tracks[i].muted === true) now[ed.doc.tracks[i].name] = true;
      if (!fresh) {
        var names = {}; for (n in now) if (has(now, n)) names[n] = 1; for (n in savedMute) if (has(savedMute, n)) names[n] = 1;
        for (n in names) if (has(names, n) && !!now[n] !== !!savedMute[n] && s.tracks[n]) { s.mute(n, !!now[n]); emit('param', { path: n + '.mute', value: !!now[n], source: 'document' }); }
      }
      savedMute = now;
    }
    // the user's mute (M, the mixer, a panel): what the user sees is what is saved, so unmuting a track that carries a
    // saved mute clears it (one undo step). Muting stays session-only.
    function userMute(track, b) {
      var r = seq.mute(track, b), t = ed.track(track);
      if (r === false && t && t.muted === true && ed.setMuted(track, false)) host.commit();
      return r;
    }

    // ---------------------------------------------------------- document
    function setDoc(d) {
      var doc = SongDoc.load(typeof d === 'string' ? d : (d || Song.document()));
      ed = extendEditor(SongDoc.createEditor(doc));
      normalizeDocPrograms();
      progSeen = programsJson();
      defaults = JSON.parse(JSON.stringify(doc));
    }
    // the song as it was opened: what a knob goes back to (double-click, double-tap, Delete). host.document() cannot say, as
    // setParam writes every change into it. setDefaults(doc): a page that puts a save back names its own starting song.
    var defaults = null;
    host.defaultDocument = function () { return defaults; };
    host.setDefaults = function (d) { defaults = JSON.parse(JSON.stringify(d)); return host; };
    host.document = function () { return ed.doc; };
    host.editor = function () { return ed; };
    // o: {shell, base} for reloading the document's audio (base: the folder of the project file, for relative paths)
    host.loadDocument = function (d, o) {
      setDoc(d);                                    // throws on a bad document, before anything is torn down
      gen++;
      keepBuffers();
      if (seq) { try { seq.stop(); } catch (e) {} }
      rebuild(null);                                // fresh: stopped, bar 0, nothing held, no mute or solo
      syncReference();
      emit('document', { reason: 'load', rebuilt: true });
      lastAudioOpts = o || opts;
      if (missingIds().length) host.reloadAudio(lastAudioOpts);
      else audioPromise = null;
      return ed.doc;
    };
    host.commit = function () {
      var rebuilt = false;
      if (structKey(ed.doc) === builtKey) applyInPlace();
      else { rebuild(true); rebuilt = true; }
      syncReference();
      emit('document', { reason: 'commit', rebuilt: rebuilt });
      programEvents();
      return rebuilt;
    };

    // ---------------------------------------------------------- audio
    // what a context needs before the document is built on it: Assets.ready (assets.js: the manifest, the sampled 909's
    // recordings, the 909 ROMs) or, without assets.js, Sampled909.load for the sampled types used (K1). null when
    // neither module is loaded, so nothing changes then. Never rejects.
    function assetsFor(c, doc) {
      var A = root.Assets, S9 = root.Sampled909, p = null;
      try {
        if (A && typeof A.ready === 'function') p = A.ready(c, doc);
        else if (S9 && typeof S9.load === 'function') { var ty = S9.typesIn(doc); if (ty.length) p = S9.load(c, { types: ty }); }
      } catch (e) { p = null; }
      return p ? Promise.resolve(p).then(null, function () {}) : null;
    }
    host.start = function () {
      if (startPromise) return startPromise;
      startPromise = new Promise(function (resolve) {
        try {
          if (!ctx) {
            ctx = opts.context || makeContext();     // latency hint and rate from setAudioOptions (or opts.audio)
            if (ctx && !opts.context && prefs.sinkId) applySink(ctx, prefs.sinkId);
          }
          if (!ctx) { startPromise = null; resolve(false); return; }
          // resume inside the user gesture; build only after the worklet modules resolved on ctx (worklets.js)
          var r = (ctx.state !== 'running' && ctx.resume) ? ctx.resume() : null;
          if (r && r.catch) r.catch(function () {});
          var W = root.Worklets, wl = (W && typeof W.load === 'function') ? W.load(ctx) : null;
          var as = assetsFor(ctx, ed.doc);                // sampled 909 recordings and ROMs the document uses (G1)
          if (as) wl = Promise.all([Promise.resolve(wl).then(null, function () {}), as]);
          var go = function () {
            try {
              live = true;
              measureLatency();
              rebuild(true);
              emit('document', { reason: 'start', rebuilt: true });
              if (missingIds().length) host.reloadAudio(lastAudioOpts);
              if (r && r.then) r.then(function () { resolve(true); }, function () { resolve(true); });
              else resolve(true);
            } catch (e2) { fail(e2); }
          };
          if (wl && wl.then) wl.then(go, go); else go();
        } catch (e) { fail(e); }
        function fail(e) {
          warn('start failed: ' + (e && e.message));
          ctx = null; live = false; startPromise = null;
          try { rebuild(true); } catch (e3) {}
          resolve(false);
        }
      });
      return startPromise;
    };
    host.started = function () { return live; };
    host.context = function () { return ctx; };
    host.analyser = function () { return seq.analyser || null; };
    host.dispose = function () {
      clearMeters();
      if (seq) { detach(seq); try { seq.dispose(); } catch (e) {} }
      if (ctx && ctx.close && !opts.context) { try { var p = ctx.close(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
      ctx = null; live = false; startPromise = null;
    };

    // ---------------------------------------------------------- transport
    var transport = {
      play: function () { return seq.play(); },
      pause: function () { return seq.pause(); },
      stop: function () { return seq.stop(); },
      toggle: function () { return seq.toggle(); },
      jump: function (ref) { return seq.jump(ref); },
      loop: function (ref) { return seq.loop(ref == null ? null : ref); },
      rewind: function () { return seq.rewind(); },
      pos: function () { var p = seq.pos(); p.playing = !!seq.playing; p.loop = seq.loopSection; return p; }
    };
    Object.defineProperty(transport, 'playing', { enumerable: true, get: function () { return !!(seq && seq.playing); } });
    Object.defineProperty(transport, 'loopSection', { enumerable: true, get: function () { return seq ? seq.loopSection : null; } });
    host.transport = transport;

    // ---------------------------------------------------------- parameters
    function sendPath(parts) { return parts.length === 3 && parts[1] === 'send' && seq.tracks[parts[0]]; }
    function mutePath(parts) {
      var tr = parts.length === 2 && seq.tracks[parts[0]];
      return !!tr && parts[1] === 'mute' && !(tr.inst.spec && has(tr.inst.spec, 'mute'));
    }
    host.getParam = function (path) {
      path = String(path);
      if (path === 'bpm') return seq.bpm;
      if (path === 'swing') return seq.swing;
      var parts = path.split('.');
      if (mutePath(parts)) return !!seq.tracks[parts[0]].muted;
      if (sendPath(parts)) return has(sendNow, path) ? sendNow[path] : seq.sendLevel(parts[0], parts[2]);
      return seq.getParam(path);
    };
    // write a UI value into the document too, so a rebuild keeps it and Save stores it
    function persist(path, parts, v) {
      var doc = ed.doc, clean = structKey(doc) === builtKey, t, i, j, k;
      if (parts.length === 1) { if (path === 'bpm') doc.bpm = seq.bpm; else if (path === 'swing') doc.swing = seq.swing; }
      else if (parts[0] === 'master') {
        if (parts.length < 3) return;
        doc.master = doc.master || {};
        (doc.master[parts[1]] = doc.master[parts[1]] || {})[parts[2]] = v;
      } else if (parts[0] === 'send') {
        var s = doc.sends && doc.sends[parts[1]];
        if (s == null) return;
        if (typeof s === 'string') s = doc.sends[parts[1]] = { type: s };
        s[parts[2]] = v;
      } else {
        t = docTrack(doc, parts[0]); var tr = seq.tracks[parts[0]];
        if (!t || !tr) return;
        if (parts.length === 2) {
          var p = parts[1];
          if (tr.inst.spec && has(tr.inst.spec, p)) { t.params = t.params || {}; t.params[p] = v; }
          else if (p === 'mute') return;
          else if (has(tr.channel.spec, p)) t[p] = v;
          else if (t.chain) {                              // a bare insert param goes to every unit that has it
            for (j = 0, k = 0; j < t.chain.length; j++) {
              if (entryName(t.chain[j]) == null) continue;
              var pr = tr.chain.procs[k++];
              if (pr && pr.spec && has(pr.spec, p)) entryObject(t, j)[p] = v;
            }
          }
        } else if (parts[1] === 'sc') { t.sidechain = t.sidechain || {}; t.sidechain[parts[2]] = v; }
        else if (parts[1] === 'send') { t.sends = t.sends || {}; t.sends[parts[2]] = v; }
        else if (t.chain) {
          for (i = 0; i < t.chain.length; i++) if (entryName(t.chain[i]) === parts[1]) { entryObject(t, i)[parts[2]] = v; break; }
        }
      }
      if (clean) builtKey = structKey(doc);          // the engine already has it; a pending structural edit still rebuilds
    }
    host.setParam = function (path, v) {
      try {
        path = String(path);
        var parts = path.split('.'), ok;
        if (mutePath(parts)) { userMute(parts[0], !!v); ok = true; }
        else if (sendPath(parts)) {
          var n = Number(v); if (n !== n) return false;
          n = clamp(n, 0, 1.5);
          ok = seq.setSend(parts[0], parts[2], n);
          if (!ok && !live && seq.sends[parts[2]]) ok = true;      // no context: the document holds the level
          if (ok) sendNow[path] = n;
        } else ok = rawSet(path, v);
        if (!ok) return false;
        var value = host.getParam(path);
        if (!mutePath(parts)) persist(path, parts, value === undefined ? v : value);
        if (has(seq._base, path)) seq._base[path] = value === undefined ? v : value;   // the pre-arrangement value is now this
        if (path === 'bpm' && seq.playing) startRef(seq._step, seq._next);              // the reference follows the new tempo
        emit('param', { path: path, value: value === undefined ? v : value, source: 'ui' });
        return true;
      } catch (e) { return false; }
    };
    // the arranged value of a path at the current position: the latest section `set` at or before it
    // the arranged value of a path at the current position (section sets and ramps, see seq.arranged)
    function arrangedValue(path) {
      var a = seq.arranged(seq._step);
      return has(a.values, path) ? { value: a.values[path] } : null;
    }
    // a knob gesture starts with hold(path) (A11's audit: once per drag, before the first value): one undo step each
    host.hold = function (path) { snapshot(ed); seq.hold(path); return host; };
    // re-enable arranged: the path follows the arrangement again, from now (ramps resume on the next step)
    host.release = function (path) {
      path = String(path);
      if (!seq.held[path]) return host;
      seq.release(path);
      var a = arrangedValue(path);
      if (a && rawSet(path, a.value)) emit('param', { path: path, value: host.getParam(path), source: 'arrangement' });
      return host;
    };
    host.releaseAll = function () {
      var paths = Object.keys(seq.held);
      for (var i = 0; i < paths.length; i++) host.release(paths[i]);
      seq.releaseAll();
      return host;
    };
    host.heldCount = function () { return seq.heldCount(); };
    host.isHeld = function (path) { return !!seq.held[String(path)]; };

    // ---------------------------------------------------------- bypass (inserts, sidechains, sends, master units)
    function bypassEntry(d) {
      var doc = ed.doc, t, j;
      if (d.kind === 'insert') {
        t = docTrack(doc, d.track); if (!t || !t.chain) return null;
        for (j = 0; j < t.chain.length; j++) if (entryName(t.chain[j]) === d.name) return entryObject(t, j);
        return null;
      }
      if (d.kind === 'sidechain') { t = docTrack(doc, d.track); if (!t) return null; return (t.sidechain = t.sidechain || {}); }
      if (d.kind === 'send') {
        if (!doc.sends || doc.sends[d.name] == null) return null;
        if (typeof doc.sends[d.name] === 'string') doc.sends[d.name] = { type: doc.sends[d.name] };
        return doc.sends[d.name];
      }
      if (d.kind === 'master') { doc.master = doc.master || {}; return (doc.master[d.name] = doc.master[d.name] || {}); }
      return null;
    }
    // bypass a processor device: live, stored in the document (rebuild, save, export keep it), one undo step
    host.bypass = function (id, on) {
      var d = host.device(id);
      if (!d || !d.ref || typeof d.ref.bypass !== 'function' || d.kind === 'instrument' || d.kind === 'channel') return false;
      on = !!on;
      var clean = structKey(ed.doc) === builtKey;
      snapshot(ed);
      d.ref.bypass(on);
      var e = bypassEntry(d);
      if (e) { if (on) e.bypass = true; else delete e.bypass; }
      if (clean) builtKey = structKey(ed.doc);
      emit('bypass', { id: id, on: on });
      return true;
    };
    host.isBypassed = function (id) { var d = host.device(id); return !!(d && d.ref && d.ref._bypassed); };
    host.mute = function (track, b) { var r = userMute(track, b); if (r !== undefined) emit('param', { path: track + '.mute', value: r, source: 'ui' }); return r; };
    host.solo = function (track, b) { var r = seq.solo(track, b); if (r !== undefined) emit('param', { path: track + '.solo', value: r, source: 'ui' }); return r; };
    // play one note on a track's live instrument now (a panel keyboard): no document change, no undo entry.
    // o: {midi, vel, dur}. False when audio has not started or the track is unknown.
    host.audition = function (track, o) {
      var tr = seq && seq.tracks ? seq.tracks[track] : null;
      if (!live || !ctx || !tr || !tr.inst || typeof tr.inst.trigger !== 'function') return false;
      o = o || {};
      var ev = { midi: typeof o.midi === 'number' ? o.midi : 48, vel: typeof o.vel === 'number' ? o.vel : 0.85, dur: typeof o.dur === 'number' && o.dur > 0 ? o.dur : 0.25 };
      try { tr.inst.trigger(ctx.currentTime, ev); } catch (e) { return false; }
      return true;
    };


    // ---------------------------------------------------------- audio files (sampler)
    function audioMap() { return ed.doc.audio || {}; }
    function missingIds() { var a = audioMap(), out = []; for (var id in a) if (has(a, id) && !buffers[id]) out.push(id); return out; }
    // who uses an audio file: sampler tracks by name, programs as 'program:<id>' (a program region keeps it alive)
    function usedBy(id) {
      var out = [], t = ed.doc.tracks, m = ed.doc.programs, pid, j;
      for (var i = 0; i < t.length; i++) {
        if (isSamplerDef(t[i]) && t[i].params && t[i].params.buffer === id) out.push(t[i].name);
        else if (isAudioDef(t[i]) && isArr(t[i].clips) && t[i].clips.some(function (c) { return c && c.audio === id; })) out.push(t[i].name);
      }
      if (ed.doc.reference && ed.doc.reference.audio === id) out.push('reference');
      var an = ed.doc.analysis;
      if (an && isArr(an.stems)) for (j = 0; j < an.stems.length; j++) if (an.stems[j] && an.stems[j].audio === id) { out.push('analysis'); break; }
      if (m) for (pid in m) if (has(m, pid) && m[pid] && m[pid].regions) {
        for (j = 0; j < m[pid].regions.length; j++) if (m[pid].regions[j] && m[pid].regions[j].buffer === id) { out.push('program:' + pid); break; }
      }
      return out;
    }
    // after a load: keep decoded buffers the new document names with the same file, drop the rest
    function keepBuffers() {
      var a = audioMap(), id, keep = {};
      for (id in buffers) if (has(buffers, id) && has(a, id) && a[id].name === buffers[id].name && (a[id].src || '') === (buffers[id].src || '')) keep[id] = buffers[id];
      buffers = keep;
    }
    function decoder() {
      if (live && ctx) return ctx;
      if (opts.context) return opts.context;
      if (decCtx) return decCtx;
      var OAC = root.OfflineAudioContext || root.webkitOfflineAudioContext;
      if (OAC) { try { decCtx = new OAC(2, 1, 44100); } catch (e) { decCtx = null; } }
      return decCtx;
    }
    function baseName(s) { s = String(s || ''); s = s.split(/[?#]/)[0]; var n = s.split(/[\\/]/).pop(); try { n = decodeURIComponent(n); } catch (e) {} return n || 'audio'; }
    function sourceInfo(src, o) {
      var name = null, path = null, sh = (o && o.shell) || root.RecutShell || null;
      if (typeof src === 'string') { name = baseName(src); path = src; }
      else if (src && !isBuf(src) && !isView(src) && hasBytes(src)) { name = src.name || baseName(src.path); path = src.path || null; }
      else if (src && !isBuf(src) && !isView(src) && typeof src === 'object') {
        name = src.name || null;
        try { path = (sh && typeof sh.pathForFile === 'function' && sh.pathForFile(src)) || src.path || null; } catch (e) { path = src.path || null; }
      }
      name = String((o && o.name) || name || 'audio');
      return { name: name, src: String((o && o.src) || path || name) };
    }
    // {name, path, bytes} as the shell gives a file: its bytes field holds the data. A browser File or Blob is not that:
    // newer browsers give every Blob a bytes() METHOD, which must not be mistaken for the field (it made every picked
    // file an "unsupported source").
    function hasBytes(src) { return !!src && typeof src === 'object' && src.bytes != null && typeof src.bytes !== 'function'; }
    function readBytes(src) {
      if (isBuf(src)) return Promise.resolve(src.slice(0));                     // decodeAudioData detaches its input
      if (isView(src)) return Promise.resolve(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength));
      if (hasBytes(src)) return readBytes(src.bytes);
      if (src && typeof src.arrayBuffer === 'function') return Promise.resolve(src.arrayBuffer());
      if (src && typeof root.FileReader === 'function' && typeof root.Blob === 'function' && src instanceof root.Blob) {
        return new Promise(function (resolve, reject) {
          var r = new root.FileReader();
          r.onload = function () { resolve(r.result); };
          r.onerror = function () { reject(r.error || new Error('Host.loadAudio: could not read the file')); };
          r.readAsArrayBuffer(src);
        });
      }
      if (typeof src === 'string') {
        if (typeof root.fetch !== 'function') return Promise.reject(new Error('Host.loadAudio: no fetch to load ' + src));
        return Promise.resolve(root.fetch(src)).then(function (r) {
          if (!r || (r.ok === false)) throw new Error('Host.loadAudio: could not load ' + src + (r ? ' (' + r.status + ')' : ''));
          return r.arrayBuffer();
        });
      }
      return Promise.reject(new Error('Host.loadAudio: unsupported source'));
    }
    function decode(dec, ab) {
      return new Promise(function (resolve, reject) {
        var done = false;
        function ok(b) { if (done) return; done = true; if (b) resolve(b); else reject(new Error('Host.loadAudio: the decoder returned nothing')); }
        function bad(e) { if (done) return; done = true; reject(new Error('Host.loadAudio: could not decode the audio' + (e && e.message ? ' (' + e.message + ')' : ''))); }
        try { var p = dec.decodeAudioData(ab, ok, bad); if (p && typeof p.then === 'function') p.then(ok, bad); } catch (e) { bad(e); }
      });
    }
    function slug(name) {
      var b = String(name || 'audio').replace(/\.[A-Za-z0-9]{1,5}$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
      return b || 'audio';
    }
    function newId(name) {
      var a = audioMap(), b = slug(name), id = b, n = 2;
      while (has(a, id) || has(buffers, id)) id = b + '_' + (n++);
      return id;
    }
    // a missing entry with the same file name: re-adding the file on the web relinks it
    function relinkId(name) { var a = audioMap(); for (var id in a) if (has(a, id) && !buffers[id] && a[id].name === name) return id; return null; }
    var ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
    function programUses(pid, bufId) {
      var p = getProgram(pid);
      if (!p || !p.regions) return false;
      for (var j = 0; j < p.regions.length; j++) if (p.regions[j] && p.regions[j].buffer === bufId) return true;
      return false;
    }
    // a file arrived or went: samplers that play it (directly or through a program region) re-read it
    function refreshSamplers(id) {
      for (var n in seq.tracks) if (has(seq.tracks, n)) {
        var inst = seq.tracks[n].inst;
        if (inst && inst.type === 'audio' && typeof inst.resync === 'function') { inst.resync(); continue; }
        if (!inst || inst.type !== 'sampler' || !inst.params) continue;
        try {
          if (inst.params.buffer === id) inst.set('buffer', id);
          if (inst.params.program && programUses(inst.params.program, id) && inst.spec && has(inst.spec, 'program')) inst.set('program', inst.params.program);
        } catch (e) {}
      }
    }
    // WAV header metadata (B1 §7.4), read before decodeAudioData detaches the bytes. Programs.readWavMeta when
    // programs.js is loaded; until then this fallback reads fmt (rate), smpl (unity note, fraction, loops) and acid (root).
    function wavMeta(ab) {
      var M = root.Programs;
      if (M && typeof M.readWavMeta === 'function') {
        try {
          var r = M.readWavMeta(ab);                         // always an object; empty (rate 0) when it is not a WAV
          if (!r || (!(r.rate > 0) && r.root == null && !(r.loops && r.loops.length))) return null;
          var o = {};
          for (var k in r) if (has(r, k) && r[k] != null && !(isArr(r[k]) && !r[k].length)) o[k] = r[k];
          return o;
        } catch (e) { return null; }
      }
      try {
        if (!isBuf(ab) || ab.byteLength < 12) return null;
        var dv = new DataView(ab), len = ab.byteLength;
        var tag = function (o) { return String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3)); };
        if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
        var m = {}, any = false, p = 12, acidRoot = null;
        while (p + 8 <= len) {
          var id = tag(p), size = dv.getUint32(p + 4, true), b = p + 8, end = Math.min(len, b + size);
          if (id === 'fmt ' && end - b >= 8) { m.rate = dv.getUint32(b + 4, true); any = true; }
          else if (id === 'smpl' && end - b >= 36) {
            m.root = dv.getUint32(b + 12, true); m.fraction = dv.getUint32(b + 16, true) / 4294967296;
            var n = dv.getUint32(b + 28, true), loops = [];
            for (var i = 0; i < n && b + 36 + 24 * (i + 1) <= end; i++) { var q = b + 36 + 24 * i; loops.push([dv.getUint32(q + 8, true), dv.getUint32(q + 12, true)]); }
            m.loops = loops; any = true;
          } else if (id === 'acid' && end - b >= 6) { acidRoot = dv.getUint16(b + 4, true); any = true; }
          p = b + size + (size & 1);
        }
        if (m.root == null && acidRoot != null) m.root = acidRoot;
        return any ? m : null;
      } catch (e) { return null; }
    }
    // pitch analysis (Programs.detectPitch) after decoding; null without programs.js or for a failed run
    function analyze(buf) {
      var M = root.Programs;
      if (!M || typeof M.detectPitch !== 'function' || !buf || typeof buf.getChannelData !== 'function') return null;
      try {
        var r = M.detectPitch(buf.getChannelData(0), buf.sampleRate) || {};
        var hz = r.hz > 0 ? r.hz : 0;                        // Programs.autoMap reads analysis.hz and analysis.root
        return { pitch: hz || null, hz: hz, root: hz ? (r.root == null ? null : r.root) : null, midi: hz ? r.midi : null, cents: hz ? (r.cents || 0) : 0, clarity: r.clarity || 0 };
      } catch (e) { return null; }
    }
    function clone2(o) { var c = {}; for (var k in o) if (has(o, k)) c[k] = o[k]; return c; }
    // re-run pitch detection on a loaded file (the face's "Re-detect pitch"); writes doc.audio[id].analysis, emits 'audio'
    host.detectPitch = function (id) {
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try {
            needP('detectPitch');
            var buf = getBuffer(id), a = audioMap()[id];
            if (!buf || !a) throw new Error('Host.detectPitch: ' + id + ' is not loaded');
            var an = analyze(buf);
            if (!an) throw new Error('Host.detectPitch: the analysis failed');
            a.analysis = an;
            emit('audio', { id: id, status: 'analysed' });
            resolve({ hz: an.hz, midi: an.midi, cents: an.cents, confidence: an.clarity });
          } catch (e) { reject(e); }
        }, 0);
      });
    };
    function store(buf, info, o, g, meta) {
      var id = (o.id && ID_RE.test(String(o.id))) ? String(o.id) : (relinkId(info.name) || newId(info.name));
      if (g !== gen) return id;                                // the document changed while this was decoding
      var dur = typeof buf.duration === 'number' ? buf.duration : buf.length / buf.sampleRate;
      buffers[id] = { buffer: buf, name: info.name, src: info.src };
      var doc = ed.doc;
      doc.audio = doc.audio || {};
      var entry = { name: info.name, src: info.src, duration: dur, sampleRate: buf.sampleRate, channels: buf.numberOfChannels };
      if (meta) entry.meta = meta;
      var an = o.analyze === false ? null : analyze(buf);
      if (an) entry.analysis = an;
      doc.audio[id] = entry;
      refreshSamplers(id);
      emit('audio', { id: id, status: 'loaded' });
      return id;
    }
    host.loadAudio = function (source, o) {
      o = o || {};
      var g = gen;
      return new Promise(function (resolve) {
        var dec = decoder();
        if (!dec) throw new Error('Host.loadAudio: no AudioContext to decode with');
        var info = sourceInfo(source, o);
        var meta = null;
        resolve(readBytes(source).then(function (ab) { meta = wavMeta(ab); return decode(dec, ab); }).then(function (buf) { return store(buf, info, o, g, meta); }));
      });
    };
    host.buffer = function (id) { return getBuffer(id); };
    host.audio = function () {
      var a = audioMap(), out = [], id;
      for (id in a) if (has(a, id)) {
        var e = a[id];
        out.push({ id: id, name: e.name, src: e.src, hash: e.hash || null, duration: e.duration, sampleRate: e.sampleRate, channels: e.channels, loaded: !!buffers[id], missing: !buffers[id], usedBy: usedBy(id) });
      }
      for (id in buffers) if (has(buffers, id) && !has(a, id)) {
        var b = buffers[id], bf = b.buffer;
        out.push({ id: id, name: b.name, src: b.src, duration: bf.duration, sampleRate: bf.sampleRate, channels: bf.numberOfChannels, loaded: true, missing: false, usedBy: usedBy(id) });
      }
      return out;
    };
    // drop a decoded buffer; the document keeps the reference while a track still uses it (then it lists as missing)
    host.unloadAudio = function (id) {
      var a = audioMap();
      if (!has(buffers, id) && !has(a, id)) return false;
      delete buffers[id];
      if (!usedBy(id).length && ed.doc.audio) delete ed.doc.audio[id];
      refreshSamplers(id);
      emit('audio', { id: id, status: 'unloaded' });
      return true;
    };
    // load every audio entry of the document that has no buffer: URLs through fetch, file paths through
    // RecutShell.readFile(path, {base}) (Electron). Anything else is missing: the track stays silent. Never rejects.
    host.reloadAudio = function (o) {
      o = o || lastAudioOpts || {};
      var a = audioMap(), ids = missingIds(), sh = o.shell || root.RecutShell || null, res = { loaded: [], missing: [] }, g = gen;
      var page = root.location && /^https?:$/.test(root.location.protocol || '');
      var jobs = ids.map(function (id) {
        var e = a[id], src = e.src || '', p, lo = { id: id, name: e.name, src: src };
        if (URLISH.test(src) || (page && !sh && src.indexOf('/') >= 0)) p = host.loadAudio(src, lo);
        else if (sh && typeof sh.readFile === 'function' && src) {
          p = Promise.resolve(sh.readFile(src, o.base ? { base: o.base } : {})).then(function (bytes) {
            if (!bytes) throw new Error('unreadable');
            return host.loadAudio(bytes, lo);
          });
        } else p = Promise.reject(new Error('no readable source'));
        return p.then(function () { res.loaded.push(id); }, function () {
          res.missing.push(id);
          if (g === gen) emit('audio', { id: id, status: 'missing' });
        });
      });
      audioPromise = Promise.all(jobs).then(function () { return res; });
      return audioPromise;
    };
    host.audioReady = function () { return audioPromise || Promise.resolve({ loaded: [], missing: missingIds() }); };
    // load a file and add a sampler track that plays it (pattern default: one hit at the start of each bar). Commits.
    // a new sampler track: one file (single-sample path), or o.program (an id in doc.programs), or an array of files /
    // a {relativePath: File} folder map (auto-mapped into a program first). Resolves the track name. Commits.
    function addSamplerTrack(base, params, o) {
      var name = String(base).replace(/[^A-Za-z0-9_-]+/g, '_') || 'sample', b = name, n = 2;
      while (ed.track(name) || name === 'send' || name === 'master') name = b + '_' + (n++);
      var t = { name: name, type: 'sampler', inst: 'sampler', gain: o.gain == null ? 0.8 : o.gain, params: params, variants: { A: o.pattern || 'x...............' } };
      if (o.family && has(FAMILIES, o.family)) t.family = o.family;
      ed.addTrack(t);
      host.commit();
      return name;
    }
    function programParams(id) {
      var g = (getProgram(id) || {}).global || {}, spec = root.Synths && root.Synths.spec ? root.Synths.spec('sampler') : null, out = { buffer: '', program: id };
      for (var k in g) if (has(g, k) && k !== 'program' && k !== 'buffer' && (!spec || has(spec, k))) out[k] = g[k];
      return out;
    }
    host.addSampler = function (source, o) {
      o = o || {};
      if (o.program) {
        if (!getProgram(o.program)) return Promise.reject(new Error('Host.addSampler: no program ' + o.program));
        return Promise.resolve(addSamplerTrack(o.name || getProgram(o.program).name || o.program, programParams(o.program), o));
      }
      if (isArr(source) || (source && typeof source === 'object' && !isBuf(source) && !isView(source) && !hasBytes(source) && typeof source.arrayBuffer !== 'function' && !(typeof root.Blob === 'function' && source instanceof root.Blob))) {
        return host.mapFiles(source, o).then(function (pid) { return addSamplerTrack(o.name || getProgram(pid).name || pid, programParams(pid), o); });
      }
      return host.loadAudio(source, o.id ? { id: o.id, name: o.fileName, src: o.src } : { name: o.fileName, src: o.src }).then(function (id) {
        return addSamplerTrack(o.name || id, { buffer: id }, o);
      });
    };


    // ---------------------------------------------------------- programs (batch 1, B1 §6 and §7)
    var progSeen = {};
    function getProgram(id) { var m = ed && ed.doc.programs; return (m && id && has(m, id)) ? m[id] : null; }
    function needP(fn) {
      var M = root.Programs;
      if (!M || typeof M[fn] !== 'function') throw new Error('Host: Programs is not loaded (Programs.' + fn + ')');
      return M;
    }
    function normProg(p) {
      var M = root.Programs;
      if (M && typeof M.normalize === 'function') { try { var n = M.normalize(p); if (n) return n; } catch (e) {} }
      return p;
    }
    function normalizeDocPrograms() {
      var m = ed.doc.programs, M = root.Programs;
      if (!m || !M || typeof M.normalize !== 'function') return;
      for (var id in m) if (has(m, id)) { try { var n = M.normalize(m[id]); if (n) m[id] = n; } catch (e) {} }
    }
    function programsJson() {
      var m = ed.doc.programs, out = {};
      if (m) for (var id in m) if (has(m, id)) out[id] = JSON.stringify(m[id]);
      return out;
    }
    // after a commit: 'program' events for programs added, changed or removed by editor operations (or undo)
    function programEvents() {
      var now = programsJson(), id;
      for (id in now) if (has(now, id)) { if (!has(progSeen, id)) emit('program', { id: id, status: 'added' }); else if (progSeen[id] !== now[id]) emit('program', { id: id, status: 'changed' }); }
      for (id in progSeen) if (has(progSeen, id) && !has(now, id)) emit('program', { id: id, status: 'removed' });
      progSeen = now;
    }
    function programTracks(id) {
      var out = [], t = ed.doc.tracks;
      for (var i = 0; i < t.length; i++) if (isSamplerDef(t[i]) && t[i].params && t[i].params.program === id) out.push(t[i].name);
      return out;
    }
    function newProgramId(name) {
      var m = ed.doc.programs || {}, b = slug(name || 'program'), id = b, n = 2;
      while (has(m, id)) id = b + '_' + (n++);
      return id;
    }
    host.programs = function () {
      var m = ed.doc.programs || {}, out = [], id, i;
      for (id in m) if (has(m, id)) {
        var p = m[id], miss = 0;
        for (i = 0; i < p.regions.length; i++) if (!buffers[p.regions[i].buffer]) miss++;
        out.push({ id: id, name: p.name, kind: p.kind || null, regions: p.regions.length, missing: miss, usedBy: programTracks(id) });
      }
      return out;
    };
    host.program = function (id) { var p = getProgram(id); return p ? clone(p) : null; };
    // store a program in doc.programs (normalised by Programs.normalize when loaded); one undo step. Returns the id or null.
    host.addProgram = function (program, o) {
      o = o || {};
      if (!program || typeof program !== 'object') return null;
      var id = (o.id && ID_RE.test(String(o.id)) && !getProgram(o.id)) ? String(o.id) : newProgramId(program.name);
      var r = ed.addProgram(id, normProg(program));
      if (r) { progSeen[id] = JSON.stringify(getProgram(id)); emit('program', { id: id, status: 'added' }); }
      return r;
    };
    // refused while a track plays it
    host.removeProgram = function (id) {
      if (!ed.removeProgram(id)) return false;
      delete progSeen[id];
      emit('program', { id: id, status: 'removed' });
      return true;
    };
    // a sampler track plays a program: params.program = id and program.global copied into its params (one undo step), commit
    host.assignProgram = function (track, id) {
      var t = ed.track(track);
      if (!t || !isSamplerDef(t) || (id && !getProgram(id))) return false;
      var g = id ? (getProgram(id).global || {}) : {}, spec = root.Synths && root.Synths.spec ? root.Synths.spec('sampler') : null;
      ed.group(function () {
        ed.setTrackParam(track, 'program', id || '');
        for (var k in g) if (has(g, k) && k !== 'program' && k !== 'buffer' && (!spec || has(spec, k))) ed.setTrackParam(track, k, g[k]);
      });
      host.commit();
      return true;
    };
    // ---- import: SFZ text, a File, the shell's {name, path, text|bytes}, or a URL; samples from o.files, the shell or URLs
    function dirOf(p) { p = String(p || '').replace(/\\/g, '/'); var i = p.lastIndexOf('/'); return i >= 0 ? p.slice(0, i) : ''; }
    function joinPath(dir, p) {
      p = String(p || '').replace(/\\/g, '/');
      if (!dir || /^([a-z][a-z0-9+.-]*:|\/)/i.test(p)) return p;
      var parts = (dir + '/' + p).split('/'), out = [];
      for (var i = 0; i < parts.length; i++) { if (parts[i] === '..' && out.length && out[out.length - 1] !== '..') out.pop(); else if (parts[i] !== '.' && parts[i] !== '') out.push(parts[i]); else if (i === 0 && parts[i] === '') out.push(''); }
      return out.join('/');
    }
    // a key of a {relativePath: File|bytes} map: exact, then case-insensitive (SFZ libraries made on Windows)
    function fileKey(files, p) {
      if (!files) return null;
      p = String(p).replace(/\\/g, '/');
      if (has(files, p)) return p;
      var lp = p.toLowerCase();
      for (var k in files) if (has(files, k) && String(k).replace(/\\/g, '/').toLowerCase() === lp) return k;
      return null;
    }
    function textOf(x) {
      if (typeof x === 'string') return Promise.resolve(x);
      if (x && typeof x.text === 'string') return Promise.resolve(x.text);
      if (x && typeof x.text === 'function') return Promise.resolve(x.text());
      if (hasBytes(x)) x = x.bytes;
      if (isBuf(x) || isView(x)) {
        var u = isBuf(x) ? new Uint8Array(x) : new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
        if (typeof root.TextDecoder === 'function') return Promise.resolve(new root.TextDecoder('utf-8').decode(u));
        var s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return Promise.resolve(s);
      }
      return Promise.reject(new Error('Host.importProgram: cannot read the .sfz source'));
    }
    function sfzSource(source, o) {
      var path = o.path || null, name = o.name || null;
      if (typeof source === 'string' && /[\n<]/.test(source)) return Promise.resolve({ text: source, name: name || 'program.sfz', path: path, url: null });
      if (typeof source === 'string') {
        if (typeof root.fetch !== 'function') return Promise.reject(new Error('Host.importProgram: no fetch for ' + source));
        return Promise.resolve(root.fetch(source)).then(function (r) {
          if (!r || r.ok === false) throw new Error('Host.importProgram: could not load ' + source);
          return r.text();
        }).then(function (t) { return { text: t, name: name || baseName(source), path: path || source, url: source }; });
      }
      return textOf(source).then(function (t) {
        var rp = source && (source.webkitRelativePath || source.relativePath);
        return { text: t, name: name || (source && source.name) || 'program.sfz', path: path || rp || (source && source.path) || (source && source.name) || null, url: null };
      });
    }
    function isAbs(p) { return /^(\/|[A-Za-z]:[\\/])/.test(String(p || '')); }
    // read one file the .sfz names (a sample: bytes or File; an #include: text); resolves null when it cannot be found
    function readRel(rel, src, o, sh, asText) {
      var files = o.files, sfzDir = dirOf(src.path), full = joinPath(sfzDir, rel), k = fileKey(files, full) || fileKey(files, rel);
      if (k != null) return Promise.resolve(asText ? textOf(files[k]) : files[k]).then(function (x) { return { data: x, src: o.base ? joinPath(o.base, k) : k }; });
      if (src.url && typeof root.fetch === 'function') {
        var u; try { u = new root.URL(rel, src.url).href; } catch (e) { u = null; }
        if (u) return Promise.resolve(root.fetch(u)).then(function (r) {
          if (!r || r.ok === false) return null;
          return (asText ? r.text() : Promise.resolve(u)).then(function (x) { return { data: x, src: u }; });
        }, function () { return null; });
      }
      var abs = isAbs(full) ? full : (o.base ? joinPath(o.base, full) : null);
      if (!asText && sh && typeof sh.readFile === 'function' && abs) {
        return Promise.resolve(sh.readFile(abs, {})).then(function (b) { return b ? { data: b, src: abs } : null; }, function () { return null; });
      }
      if (asText && sh && typeof sh.readText === 'function' && abs) {
        // RecutShell.readText(path, {base}): .sfz .txt .json, 4 MiB, null when missing or refused (A6)
        return Promise.resolve(sh.readText(abs, {})).then(function (t) { return t == null ? null : { data: t, src: abs }; }, function () { return null; });
      }
      return Promise.resolve(null);
    }
    function prefetchIncludes(text, src, o, sh, map, depth) {
      if (depth > 8) return Promise.resolve();
      var re = /#include\s+"([^"]+)"/g, m, jobs = [];
      while ((m = re.exec(text))) {
        var p = m[1];
        if (has(map, p)) continue;
        map[p] = null;
        jobs.push((function (p) {
          return readRel(p, src, o, sh, true).then(function (r) {
            if (r && typeof r.data === 'string') { map[p] = r.data; return prefetchIncludes(r.data, src, o, sh, map, depth + 1); }
          });
        })(p));
      }
      return Promise.all(jobs);
    }
    // a placeholder entry for a sample that could not be read: the region keeps its id and plays when the file is re-added
    function missingAudio(name, src) {
      var a = ed.doc.audio = ed.doc.audio || {}, id = relinkId(name) || newId(name);
      if (!has(a, id)) a[id] = { name: name, src: src };
      return id;
    }
    // a dropped or picked file list ([File] with webkitRelativePath, or the shell's [{name, path, bytes}]) -> {relativePath: file}
    function filesMap(list) {
      if (!isArr(list)) return list || null;
      var m = {};
      list.forEach(function (f) { if (f) m[String(f.webkitRelativePath || f.relativePath || f.path || f.name).replace(/\\/g, '/')] = f; });
      return m;
    }
    host.importProgram = function (source, o) {
      o = o || {};
      if (o.files) { var fm = filesMap(o.files); o = clone2(o); o.files = fm; }
      var M;
      try { M = needP('parseSfz'); } catch (e) { return Promise.reject(e); }
      var sh = o.shell || root.RecutShell || null, g = gen;
      return sfzSource(source, o).then(function (src) {
        var incs = {};
        return prefetchIncludes(src.text, src, o, sh, incs, 0).then(function () {
          var unresolved = Object.keys(incs).filter(function (k) { return incs[k] == null; });
          var include = function (p) { var k = fileKey(incs, p); return k == null ? null : incs[k]; };
          var first = M.parseSfz(src.text, { resolve: function () { return null; }, include: include }) || {};
          var paths = [], seen = {}, ids = {}, missing = [];
          (first.samples || []).forEach(function (p) { if (!seen[p]) { seen[p] = 1; paths.push(p); } });
          return Promise.all(paths.map(function (p) {
            var name = baseName(p);
            return readRel(p, src, o, sh, false).then(function (r) {
              if (!r) throw new Error('missing');
              return host.loadAudio(r.data, { name: name, src: r.src, shell: sh });
            }).then(function (id) { ids[p] = id; }, function () {
              var fullSrc = isAbs(p) ? p : joinPath(o.base || dirOf(src.path), p);
              ids[p] = missingAudio(name, fullSrc); missing.push(ids[p]);
            });
          })).then(function () {
            if (g !== gen) throw new Error('Host.importProgram: the document changed during the import');
            var res = M.parseSfz(src.text, { resolve: function (p) { return has(ids, p) ? ids[p] : null; }, include: include }) || {};
            var program = res.program || { regions: [] };
            if (!program.name) program.name = String(src.name || 'program').replace(/\.sfz$/i, '');
            if (!program.source) program.source = { format: 'sfz', path: src.path || src.name };
            var id = host.addProgram(program, { id: o.id });
            missing.forEach(function (m) { emit('audio', { id: m, status: 'missing' }); });
            var warnings = (res.warnings || []).slice();
            unresolved.forEach(function (p) {
              if (!warnings.some(function (w) { return w && w.opcode === '#include' && String(w.why || '').indexOf(p) >= 0; })) warnings.push({ line: 0, opcode: '#include', why: 'include not found: ' + p });
            });
            return { id: id, warnings: warnings, missing: missing, unresolvedIncludes: unresolved };
          });
        });
      });
    };
    // auto-map files (B1 §4.3): sources = [File|bytes|{name, path, bytes}|URL] or {relativePath: File}; resolves the id
    host.mapFiles = function (sources, o) {
      o = o || {};
      var M;
      try { M = needP('autoMap'); } catch (e) { return Promise.reject(e); }
      var list = [];
      if (isArr(sources)) list = sources.map(function (s) { return { src: s, name: null }; });
      else if (sources && typeof sources === 'object') for (var k in sources) if (has(sources, k)) list.push({ src: sources[k], name: baseName(k), path: k });
      return Promise.all(list.map(function (x) {
        var lo = { shell: o.shell }; if (x.name) lo.name = x.name; if (x.path) lo.src = o.base ? joinPath(o.base, x.path) : x.path;
        return host.loadAudio(x.src, lo).then(function (id) { return id; }, function () { return null; });
      })).then(function (ids) {
        var a = audioMap(), entries = [];
        ids.forEach(function (id) { if (id && a[id]) entries.push({ id: id, name: a[id].name, analysis: a[id].analysis || null, meta: a[id].meta || null }); });
        if (!entries.length) throw new Error('Host.mapFiles: no file could be loaded');
        var program = M.autoMap(entries, { mode: o.mode || 'auto', keys: o.keys || 'mid' });
        if (o.name) program.name = o.name;
        return host.addProgram(program, { id: o.id });
      });
    };
    // one file into slices (B1 §4.3): regions on keys from 36, all on the same buffer
    host.sliceToProgram = function (bufferId, o) {
      o = o || {};
      var M = needP('slice'), buf = getBuffer(bufferId);
      if (!buf) throw new Error('Host.sliceToProgram: ' + bufferId + ' is not loaded');
      var regions = M.slice(bufferId, buf.getChannelData(0), buf.sampleRate, o) || [];
      regions.forEach(function (r) { r.buffer = bufferId; });
      var a = audioMap()[bufferId];
      return host.addProgram({ name: o.name || ((a && a.name) || bufferId).replace(/\.[A-Za-z0-9]{1,5}$/, '') + ' slices', kind: 'drums', global: { gate: 0 }, regions: regions }, { id: o.id });
    };
    // SFZ text for a program (or a track's program, with that track's params as <global>); Electron writes it when it can
    host.exportProgram = function (ref, o) {
      o = o || {};
      return new Promise(function (resolve) {
        var M = needP('toSfz'), id = ref, params = {};
        var t = ed.track(ref);
        if (t && isSamplerDef(t)) { id = t.params && t.params.program; params = clone(t.params || {}); }
        else { var users = programTracks(ref); if (users.length) params = clone(ed.track(users[0]).params || {}); }
        var p = getProgram(id);
        if (!p) throw new Error('Host.exportProgram: no program ' + ref);
        var aud = ed.doc.audio || {};
        var text = M.toSfz(p, { src: function (bid) { return (aud[bid] && aud[bid].src) || bid; }, defaultPath: o.defaultPath, params: params }), seen = {}, files = [];
        p.regions.forEach(function (r) { if (r.buffer && !seen[r.buffer]) { seen[r.buffer] = 1; files.push({ id: r.buffer, src: (audioMap()[r.buffer] || {}).src || null }); } });
        var sh = o.shell || root.RecutShell || null, out = { text: text, files: files, id: id };
        if (o.save !== false && sh && typeof sh.saveFile === 'function') {
          Promise.resolve(sh.saveFile({ name: String(p.name || id) + '.sfz', text: text, filters: [{ name: 'SFZ', extensions: ['sfz'] }] })).then(function (r) {
            if (r && r.path) out.path = r.path;
            resolve(out);
          }, function () { resolve(out); });
        } else resolve(out);
      });
    };

    // ---------------------------------------------------------- reference track and A/B (Dubplate Crew, D1)
    // doc.reference = {audio: <doc.audio id>, gain, offset}: the original, played in sync with the transport straight to
    // the destination (never through the master chain; host.render builds its own engine, so exports never hold it).
    // Graph on a live context: seq.out -> abSong -> destination; source -> per-source fade gain -> ref.gain
    // (doc.reference.gain) -> abRef -> destination. Reference time at song step s is offset + s * stepSec.
    var XFADE = 0.01, SRC_FADE = 0.004;
    var ref = { state: 'song', abSong: null, abRef: null, gain: null, cur: null, nodeCtx: null, latency: 0, latencyCtx: null };
    // the master chain delays the song (its compressors look ahead: 19.3 ms in Chromium, measured 2026-11-11), so the
    // reference starts that much later to line up with what is heard. Measured once per context: a click through a
    // fresh Processors.master on an OfflineAudioContext at the context's rate, first sample over 1 % of the peak.
    function measureLatency() {
      var OAC = root.OfflineAudioContext || root.webkitOfflineAudioContext, Pr = root.Processors;
      if (!OAC || !Pr || typeof Pr.master !== 'function' || !ctx || ref.latencyCtx === ctx) return;
      ref.latencyCtx = ctx;
      try {
        var sr = ctx.sampleRate || 44100, oc = new OAC(2, Math.round(sr * 0.25), sr), m = Pr.master(oc), b = oc.createBuffer(1, 32, sr), src = oc.createBufferSource(), d = b.getChannelData(0);
        for (var i = 0; i < 32; i++) d[i] = 0.5 * (1 - i / 32);
        src.buffer = b; src.connect(m.input); m.output.connect(oc.destination); src.start(0.02);
        var p = oc.startRendering(), done = function (out) {
          if (!out || typeof out.getChannelData !== 'function') return;
          var x = out.getChannelData(0), pk = 0, k;
          for (k = 0; k < x.length; k++) pk = Math.max(pk, Math.abs(x[k]));
          if (!(pk > 0)) return;
          for (k = 0; k < x.length; k++) if (Math.abs(x[k]) > 0.01 * pk) { ref.latency = clamp(k / sr - 0.02, 0, 0.1); break; }
        };
        if (p && p.then) p.then(done, function () {}); else oc.oncomplete = function (e) { done(e.renderedBuffer); };
      } catch (e) { warn('latency measurement failed: ' + (e && e.message)); }
    }
    function refDoc() { var r = ed && ed.doc.reference; return (r && typeof r === 'object' && r.audio) ? r : null; }
    function num(v, d) { v = Number(v); return v === v && isFinite(v) ? v : d; }
    function rampTo(p, v, now, dur) {
      try {
        if (typeof p.cancelScheduledValues === 'function') p.cancelScheduledValues(now);
        if (typeof p.setValueAtTime === 'function') p.setValueAtTime(p.value, now);
        if (typeof p.linearRampToValueAtTime === 'function') p.linearRampToValueAtTime(v, now + dur); else p.value = v;
      } catch (e) { try { p.value = v; } catch (e2) {} }
    }
    function ensureRefNodes() {
      if (!live || !ctx) return false;
      if (ref.nodeCtx === ctx && ref.abSong) return true;
      try {
        ref.abSong = ctx.createGain(); ref.abRef = ctx.createGain(); ref.gain = ctx.createGain();
        ref.abSong.gain.value = ref.state === 'song' ? 1 : 0;
        ref.abRef.gain.value = ref.state === 'reference' ? 1 : 0;
        var r = refDoc(); ref.gain.gain.value = r ? num(r.gain, 1) : 1;
        ref.abSong.connect(ctx.destination); ref.gain.connect(ref.abRef); ref.abRef.connect(ctx.destination);
        ref.nodeCtx = ctx; ref.cur = null;
        return true;
      } catch (e) { ref.abSong = ref.abRef = ref.gain = null; warn('reference nodes failed: ' + (e && e.message)); return false; }
    }
    // the song's output goes through abSong instead of straight to the destination (the analyser stays on seq.out)
    function routeSong(s) {
      if (!live || !s.out || !ensureRefNodes()) return;
      try { s.out.disconnect(); if (s.analyser) s.out.connect(s.analyser); s.out.connect(ref.abSong); } catch (e) { warn('A/B routing failed: ' + (e && e.message)); }
    }
    function fadeOutRef(c, t) {
      if (!c) return;
      try {
        c.g.gain.cancelScheduledValues(t); c.g.gain.setValueAtTime(t >= c.on ? 1 : 0, t); c.g.gain.linearRampToValueAtTime(0, t + SRC_FADE);
        c.src.stop(t + SRC_FADE + 0.002);
      } catch (e) { try { c.src.stop(); } catch (e2) {} }
    }
    function stopRef() { if (ref.cur && ctx) fadeOutRef(ref.cur, ctx.currentTime); ref.cur = null; }
    // ruling 18 (E1's wording, Studio Crew, 10 December): the master's true-peak stage ('tp', ruling 15) delays the song by
    // its latency while it is on; the reference waits as long, so A/B stays aligned. Seconds; 0 when off or absent
    function tpDelay() {
      var m = seq && seq.master, q = m && typeof m.get === 'function' ? m.get('tp') : null, sr = ctx && ctx.sampleRate;
      return q && sr > 0 ? (Number(q.latency) || 0) / sr : 0;
    }
    // (re)start the reference so that song step `step` sounds at audio time t; the previous source fades out at t
    function startRef(step, t) {
      var r = refDoc(), buf = r ? getBuffer(r.audio) : null;
      if (!live || !ctx || !seq) return;
      var now = ctx.currentTime;
      if (!(t >= now)) t = now;
      fadeOutRef(ref.cur, t + ref.latency + tpDelay()); ref.cur = null;
      if (!buf || !ensureRefNodes()) return;
      t += ref.latency + tpDelay();
      var pos = num(r.offset, 0) + step * seq.stepSec(), dur = typeof buf.duration === 'number' ? buf.duration : buf.length / buf.sampleRate;
      if (pos >= dur) return;
      try {
        var src = ctx.createBufferSource(), g = ctx.createGain(), on = pos >= 0 ? t : t - pos;
        src.buffer = buf; src.connect(g); g.connect(ref.gain);
        g.gain.setValueAtTime(0, on); g.gain.linearRampToValueAtTime(1, on + SRC_FADE);
        if (pos >= 0) src.start(t, pos); else src.start(on, 0);
        var c = { src: src, g: g, on: on, pos: pos, step: step, t: t, buffer: r.audio };
        src.onended = function () { try { g.disconnect(); } catch (e) {} if (ref.cur === c) ref.cur = null; };
        ref.cur = c;
      } catch (e) { warn('reference start failed: ' + (e && e.message)); }
    }
    // per sequencer: play starts the reference at the first scheduled step, every jump or loop wrap while playing
    // (seq.chase with a time) re-seeks it at that time, stop and pause fade it out
    function hookReference(s) {
      var rawChase = s.chase;
      s.chase = function (absStep, t) {
        var r = rawChase.apply(s, arguments);
        if (s === seq && s.playing && typeof t === 'number') startRef(absStep, t);
        return r;
      };
      s.on('play', function () { if (s === seq || !seq) startRef(s._step, s._next); });
      s.on('stop', function () { if (s === seq) stopRef(); });
      if (live && s.out) routeSong(s);
    }
    // after the document changed (commit, load, undo, setReference): gain, and the source when the file changed
    function syncReference() {
      var r = refDoc();
      if (!r && ref.state === 'reference') { ref.state = 'song'; applyAB(); emit('ab', { state: 'song' }); }
      if (!live || !ctx || !ref.gain) return;
      rampTo(ref.gain.gain, r ? num(r.gain, 1) : 1, ctx.currentTime, XFADE);
      var playing = seq && seq.playing;
      if (!r || !getBuffer(r.audio)) { if (ref.cur) stopRef(); return; }
      if (playing && (!ref.cur || ref.cur.buffer !== r.audio)) startRef(seq._step, seq._next);
    }
    function applyAB() {
      if (!live || !ctx || !ref.abSong) return;
      var now = ctx.currentTime;
      rampTo(ref.abSong.gain, ref.state === 'song' ? 1 : 0, now, XFADE);
      rampTo(ref.abRef.gain, ref.state === 'reference' ? 1 : 0, now, XFADE);
    }
    host.reference = function () {
      var r = refDoc(); if (!r) return null;
      var a = audioMap()[r.audio] || {}, b = getBuffer(r.audio);
      return { id: r.audio, name: a.name || r.audio, duration: b ? b.duration : (a.duration == null ? null : a.duration), gain: num(r.gain, 1), offset: num(r.offset, 0), ready: !!b, latency: ref.latency };
    };
    // source: as host.loadAudio takes, or the id of an entry already in doc.audio; null removes the reference.
    // One undo step. Resolves true when the document changed.
    host.setReference = function (source, o) {
      o = o || {};
      if (source == null) {
        var cur = refDoc();
        if (!cur) return Promise.resolve(false);
        snapshot(ed);
        delete ed.doc.reference;
        if (!usedBy(cur.audio).length) { delete buffers[cur.audio]; if (ed.doc.audio) delete ed.doc.audio[cur.audio]; }
        syncReference();
        emit('reference', { status: 'removed', id: cur.audio });
        return Promise.resolve(true);
      }
      var p = (typeof source === 'string' && has(audioMap(), source)) ? Promise.resolve(source) : host.loadAudio(source, { name: o.name, src: o.src, analyze: false });
      return p.then(function (id) {
        var prev = refDoc();
        snapshot(ed);
        ed.doc.reference = { audio: id, gain: Math.max(0, num(o.gain, prev ? num(prev.gain, 1) : 1)), offset: num(o.offset, prev ? num(prev.offset, 0) : 0) };
        syncReference();
        if (seq && seq.playing) startRef(seq._step, seq._next);
        emit('reference', { status: 'set', id: id });
        return true;
      });
    };
    // live and stored in the document (no undo step of its own: a knob gesture takes one through host.hold)
    host.setReferenceParam = function (name, v) {
      var r = refDoc(); if (!r) return false;
      v = Number(v); if (v !== v || !isFinite(v)) return false;
      if (name === 'gain') { r.gain = clamp(v, 0, 16); if (live && ctx && ref.gain) rampTo(ref.gain.gain, r.gain, ctx.currentTime, XFADE); }
      else if (name === 'offset') { r.offset = clamp(v, -3600, 3600); if (seq && seq.playing) startRef(seq._step, seq._next); }
      else return false;
      emit('reference', { status: 'param', name: name, value: r[name] });
      return true;
    };
    // 'song' or 'reference': what is heard. Switching crossfades over 10 ms and never moves the playhead.
    host.ab = function (v) {
      if (v === undefined) return ref.state;
      var next = v === 'toggle' ? (ref.state === 'song' ? 'reference' : 'song') : v;
      if (next !== 'song' && next !== 'reference') return ref.state;
      if (next === 'reference' && !refDoc()) next = 'song';
      if (next === ref.state) return ref.state;
      ref.state = next;
      applyAB();
      emit('ab', { state: next });
      return next;
    };
    // level match: render the song (o.section, or bars o.from..o.to, at most o.maxBars), measure it and the same span of
    // the reference with BS.1770-4 integrated loudness, set doc.reference.gain so both read the same (one undo step)
    host.matchLevel = function (o) {
      o = o || {};
      var r = refDoc(), buf = r ? getBuffer(r.audio) : null, I = root.Importer;
      if (!r || !buf || !I || typeof I.loudness !== 'function') return Promise.resolve(null);
      var from, to, s;
      if (o.section != null) { s = seq.section(o.section); if (!s) return Promise.resolve(null); from = s.start; to = s.start + s.bars; }
      else { from = Math.max(0, o.from | 0); to = o.to == null ? seq.totalBars : Math.min(seq.totalBars, o.to | 0); }
      if (o.maxBars > 0) to = Math.min(to, from + (o.maxBars | 0));
      if (!(to > from)) return Promise.resolve(null);
      var bs = seq.barSec(), off = num(r.offset, 0), rs = off + from * bs, re = off + to * bs, dur = buf.duration;
      var a = Math.max(rs, 0), b = Math.min(re, dur);
      if (b - a < 0.5) return Promise.resolve(null);
      var g = gen;
      return host.render({ from: from, to: to, tail: 0 }).then(function (song) {
        var t0 = 0.05, sl = I.loudness(song, { start: t0 + (a - rs), end: t0 + (b - rs) }), rl = I.loudness(buf, { start: a, end: b });
        if (g !== gen || !isFinite(sl.lufs) || !isFinite(rl.lufs) || refDoc() !== r) return null;
        var gainDb = clamp(sl.lufs - rl.lufs, -60, 24), lin = Math.pow(10, gainDb / 20);
        snapshot(ed);
        r.gain = Math.round(lin * 10000) / 10000;
        if (live && ctx && ref.gain) rampTo(ref.gain.gain, r.gain, ctx.currentTime, XFADE);
        emit('reference', { status: 'param', name: 'gain', value: r.gain });
        return { gainDb: Math.round(gainDb * 100) / 100, songLufs: sl.lufs, referenceLufs: rl.lufs, measure: sl.measure, from: from, to: to, seconds: Math.round((b - a) * 100) / 100 };
      });
    };

    // ---------------------------------------------------------- analysis and import (Dubplate Crew, D1)
    host.analysis = function () { return ed.doc.analysis || null; };
    var ROLES = { drums: 1, bass: 1, other: 1, vocals: 1 };
    var BANDS = [['kick', 0, 150], ['snare', 150, 5000], ['hats', 6000, null]];
    function later(v) { return new Promise(function (res) { setTimeout(function () { res(v); }, 0); }); }
    function cleanJson(o) { return JSON.parse(JSON.stringify(o, function (k, v) { if (k === '_tail' || k === 'frames') return undefined; if (typeof v === 'number' && !isFinite(v)) return null; return v; })); }
    function chans(b) { return { L: b.getChannelData(0), R: b.numberOfChannels > 1 ? b.getChannelData(1) : null, sr: b.sampleRate }; }
    // the loudest stretch of at most `secs` seconds (the classifier reads an excerpt; the patterns read the whole stem)
    function excerpt(c, secs) {
      var n = c.L.length, w = Math.round(secs * c.sr);
      if (n <= w) return { L: c.L, R: c.R, sr: c.sr, start: 0, end: n / c.sr };
      var hop = Math.round(c.sr), best = 0, bi = 0, e = [], i, k;
      for (i = 0; i + hop <= n; i += hop) { var s = 0; for (k = i; k < i + hop; k += 4) s += c.L[k] * c.L[k]; e.push(s); }
      var span = Math.floor(w / hop), run = 0;
      for (i = 0; i < e.length; i++) { run += e[i]; if (i >= span) run -= e[i - span]; if (i >= span - 1 && run > best) { best = run; bi = i - span + 1; } }
      var a = bi * hop;
      return { L: c.L.subarray(a, a + w), R: c.R ? c.R.subarray(a, a + w) : null, sr: c.sr, start: a / c.sr, end: (a + w) / c.sr };
    }
    function stemBuffer(st) {
      if (st.buffer && typeof st.buffer.getChannelData === 'function') {
        var id = newId(st.name || 'stem'), b = st.buffer;
        buffers[id] = { buffer: b, name: st.name || id, src: st.name || id };
        var doc = ed.doc; doc.audio = doc.audio || {};
        doc.audio[id] = { name: String(st.name || id), src: String(st.src || st.name || id), duration: b.duration, sampleRate: b.sampleRate, channels: b.numberOfChannels };
        return Promise.resolve(id);
      }
      if (typeof st.id === 'string' && getBuffer(st.id)) return Promise.resolve(st.id);
      if (st.source == null) return Promise.reject(new Error('Host.analyze: stem ' + st.name + ' has no source'));
      if (typeof st.source === 'string' && getBuffer(st.source)) return Promise.resolve(st.source);
      return host.loadAudio(st.source, { name: st.fileName || undefined, analyze: false });
    }
    // stems: [{name, source | id | buffer}] (names drums, bass, other, vocals, or mix for a file with no stems).
    // Loads, reads the tempo, runs Analysis.report on each stem (a drums stem or a lone mix in three bands), builds
    // tracks with Importer.build, stores doc.analysis and commits (one undo step). o: {onProgress, source, separator,
    // unverified, tempo, maxSeconds, signal}. An aborted signal stops it at the next stage (AbortError), before any edit. A document with no tracks takes the analysis's tempo and its one section;
    // otherwise the tracks are added and the section appended. Tracks an earlier analysis built are replaced.
    // o.stemTracks (true): each stem (or the lone mix) also goes on the timeline as an audio track named stem_<name>,
    // one clip at bar 0 that starts at the first downbeat of the file (the audio before it is not placed), recorded as
    // analysis.stems[i].track. o.recreations (false): no instrument track is built from the elements (each element's
    // track stays null and its suggested recreation stays in the report; host.applyRecreation builds one on request).
    // o.extraAudio ([{name, source}], with stemTracks): files placed as audio tracks beside the stems and not analysed
    // (the separator's residual: what the stems leave out of the mix), recorded as analysis.extra [{name, audio, track}].
    host.analyze = function (stems, o) {
      o = o || {};
      var A = root.Analysis, I = root.Importer;
      if (!A || !A.report || !A.dsp || !I) return Promise.reject(new Error('Host.analyze: load app/analysis/ (dsp, features, decide, drumlib, report) and engine/importer.js'));
      if (!isArr(stems) || !stems.length) return Promise.reject(new Error('Host.analyze: no stems'));
      var progWarned = false;
      function prog(stage, done, total, note) {
        if (typeof o.onProgress !== 'function') return;
        try { o.onProgress({ stage: stage, done: done, total: total, note: note }); }
        catch (e) { if (!progWarned) { progWarned = true; warn('analyze: onProgress threw (' + (e && e.message) + '); further throws are not logged'); } }
        if (o.signal && o.signal.aborted && !(stage === 'build' && done > 0)) { var ae = new Error('Host.analyze: cancelled'); ae.name = 'AbortError'; throw ae; }
      }
      var g = gen, list = stems.map(function (s) { return { name: String(s.name || 'mix').toLowerCase(), raw: s }; }), ids = [], extras = [], extraFailed = [];
      prog('decode', 0, list.length, 'loading stems');
      return list.reduce(function (p, st, i) {
        return p.then(function () { return stemBuffer(st.raw); }).then(function (id) { st.id = id; st.buf = getBuffer(id); prog('decode', i + 1, list.length, st.name); });
      }, Promise.resolve()).then(function () {
        // files that ride along unanalysed; one that cannot be loaded is left out and named in the report
        var ex = o.stemTracks && isArr(o.extraAudio) ? o.extraAudio.filter(function (x) { return x && x.source != null; }) : [];
        return ex.reduce(function (p, x) {
          return p.then(function () { return host.loadAudio(x.source, { name: x.fileName || undefined, analyze: false }); }).then(function (id) { extras.push({ name: String(x.name || 'extra').toLowerCase(), audio: id }); },
            function (e) { extraFailed.push(String(x.name || 'extra') + ' (' + ((e && e.message) || e) + ')'); });
        }, Promise.resolve());
      }).then(function () {
        if (g !== gen) throw new Error('Host.analyze: the document changed during the analysis');
        prog('tempo', 0, 1, '');
        return later();
      }).then(function () {
        var pick = null, k;
        for (k = 0; k < list.length; k++) if (list[k].name === 'drums') pick = list[k];
        if (!pick) for (k = 0; k < list.length; k++) if (list[k].name === 'mix') pick = list[k];
        var tp = o.tempo || I.tempo(pick ? pick.buf : sumOf(list.map(function (x) { return x.buf; }))), gridNote = null;
        // M1's grid over it (Studio Crew D1, 10 December), read from the drums stem or the lone mix only, never from bass
        // or other; the rules are in Importer.withGrid. A given o.tempo is kept as it is.
        if (!o.tempo && typeof I.withGrid === 'function') {
          var gr = null;
          if (pick && A.grid && typeof A.grid.read === 'function') {
            var bassSt = list.filter(function (x) { return x.name === 'bass'; })[0];
            try { gr = A.grid.read(pick.buf, bassSt ? { bass: bassSt.buf } : {}); } catch (e) { gridNote = 'the grid reader failed (' + ((e && e.message) || e) + '): the Importer\'s tempo is used'; }
          } else if (A.grid) gridNote = 'no drums stem or mix to read the grid from: the Importer\'s tempo is used';
          tp = I.withGrid(tp, gr, { from: pick && pick.name === 'drums' ? 'drums' : 'mix' });
        }
        prog('tempo', 1, 1, tp.bpm + ' BPM (confidence ' + tp.confidence + ')');
        var unver = (o.unverified || []).slice(), elements = [], reps = [], bufs = {}, alone = list.length === 1;
        var src = o.source || null;
        if (!src) { var sb = (list.filter(function (x) { return x.name === 'mix'; })[0] || list[0]).buf; src = { name: (audioMap()[list[0].id] || {}).name || list[0].name, duration: sb.duration, sampleRate: sb.sampleRate }; }
        var chain = later();
        list.forEach(function (st, si) {
          chain = chain.then(function () {
            prog('analyse', si, list.length, st.name);
            var c = chans(st.buf), role = ROLES[st.name] ? st.name : (st.name === 'mix' && alone ? 'drums' : 'auto');
            var ex = excerpt(c, o.maxSeconds || 30), res = A.report.stem(ex.L, ex.R, ex.sr, { name: st.name, role: role });
            res.elements.forEach(function (rep, ei) {
              var band = role === 'drums' ? BANDS[ei] : null, id = st.name + (band ? '-' + band[0] : '');
              var lohi = band ? [band[1], band[2] == null ? c.sr / 2 : band[2]] : null;
              bufs[id] = band ? { L: A.dsp.band(c.L, lohi[0], lohi[1], c.sr, 4), R: c.R ? A.dsp.band(c.R, lohi[0], lohi[1], c.sr, 4) : null, sr: c.sr } : c;
              reps.push(rep);
              elements.push({ id: id, name: rep.name, stem: st.name, band: lohi, bandKey: band ? band[0] : null, role: rep.role, hits: rep.hits, decisions: rep.decisions, recreation: rep.recreation,
                              unverified: (rep.unverified || []).concat(['decisions read from ' + Math.round(ex.end - ex.start) + ' s of the stem (' + Math.round(ex.start) + ' to ' + Math.round(ex.end) + ' s)']),
                              source: { audio: st.id, band: lohi }, excerpt: [Math.round(ex.start * 100) / 100, Math.round(ex.end * 100) / 100], track: null });
            });
            prog('analyse', si + 1, list.length, st.name);
            return later();
          });
        });
        return chain.then(function () {
          try { A.report.shared(reps); } catch (e) { unver.push('shared-or-specific reverb decision failed: ' + (e && e.message)); }
          elements.forEach(function (el, i) { el.decisions = reps[i].decisions; });
          if (alone && list[0].name === 'mix') unver.push('no stems: each element is a frequency band of the full mix; pitched parts are not separated and are not read');
          unver.push('tempo, steps and notes are a first pass read from audio; see track.analysis for each pattern\'s confidence');
          if (gridNote) unver.push(gridNote);
          (tp.notes || []).forEach(function (n) { unver.push(n); });
          if (tp.barOneSettled === false || (tp.barOneSettled == null && tp.downbeatConfidence < 0.3)) unver.push(BAR_ONE_NOTE);
          // M1's sections (app/analysis/sections.js) on the mix with the stems, on this grid; the trust rules are in
          // Importer.sectionsFrom (Studio Crew D1, 10 December)
          var secRead = null;
          if (A.sections && typeof A.sections.read === 'function' && typeof I.sectionsFrom === 'function') {
            try {
              var mixB = null, stemsIn = {}, nS = 0;
              list.forEach(function (x) { if (x.name === 'mix') mixB = x.buf; else if (ROLES[x.name]) { stemsIn[x.name] = x.buf; nS++; } });
              if (!mixB && o.mix != null) mixB = typeof o.mix === 'string' ? getBuffer(o.mix) : o.mix;
              var secIn = nS ? { mix: mixB, stems: stemsIn } : mixB;
              if (secIn) secRead = I.sectionsFrom(A.sections.read(secIn, { bpm: tp.bpm, offset: tp.offset }), 0, { downbeatKnown: tp.downbeatKnown });
              if (secRead) secRead.notes.forEach(function (n) { unver.push(n); });
            } catch (e) { secRead = null; unver.push('the section reader failed (' + ((e && e.message) || e) + '): one section'); }
          }
          var bpmRec = { value: tp.bpm, confidence: tp.confidence, offset: tp.offset, downbeatConfidence: tp.downbeatConfidence, peakRatio: tp.peakRatio };
          if (tp.barOneSettled != null) { bpmRec.swing = tp.swing || 0; if (tp.shuffled) bpmRec.shuffled = true; bpmRec.beatKnown = tp.beatKnown; bpmRec.downbeatKnown = tp.downbeatKnown; bpmRec.barOneSettled = tp.barOneSettled; bpmRec.importer = tp.importer; if (tp.grid) bpmRec.grid = tp.grid; }
          var analysis = cleanJson({ version: 1, source: src, bpm: bpmRec,
            elements: elements, separator: o.separator || null, stems: list.map(function (x) { return { name: x.name, audio: x.id }; }), unverified: unver });
          prog('build', 0, 1, '');
          if (g !== gen) throw new Error('Host.analyze: the document changed during the analysis');
          var old = ed.doc.analysis, oldTracks = {};
          if (old && isArr(old.elements)) old.elements.forEach(function (e) { if (e && e.track) oldTracks[e.track] = true; });
          if (old && isArr(old.stems)) old.stems.forEach(function (e) { if (e && e.track) oldTracks[e.track] = true; });
          if (old && isArr(old.extra)) old.extra.forEach(function (e) { if (e && e.track) oldTracks[e.track] = true; });
          if (extras.length) analysis.extra = extras;
          extraFailed.forEach(function (x) { analysis.unverified.push('not placed on the timeline: ' + x); });
          var wantRec = o.recreations !== false, wantStems = !!o.stemTracks;
          var existing = ed.doc.tracks.map(function (t) { return t.name; }).filter(function (n) { return !oldTracks[n]; });
          var fresh = !existing.length;
          // ruling 20: a real drums stem is also handed over whole, for Analysis.drumSteps (a lone mix is not: its bands
          // stay with Importer.steps)
          var whole = {};
          list.forEach(function (x) { if (x.name === 'drums' && ROLES[x.name]) whole[x.name] = chans(x.buf); });
          var built = I.build(analysis, { buffers: bufs, whole: whole, existing: existing, section: fresh ? 'import' : uniqueSection('import'), spans: secRead && !secRead.flat ? secRead.spans : null });
          (built.notes || []).forEach(function (n) { analysis.unverified.push(n); });
          if (secRead) analysis.sectionRead = cleanJson({ kept: secRead.kept, left: secRead.left, crowded: secRead.crowded, flat: secRead.flat, spans: built.spans || null });
          ed.group(function () {
            snapshot(ed);
            Object.keys(oldTracks).forEach(function (n) { if (ed.track(n)) ed.removeTrack(n); });
            if (fresh) {
              ed.doc.bpm = tp.bpm;
              if (tp.swing > 0) ed.doc.swing = Math.min(1, tp.swing);     // the sequencer plays swing 0 to 1
              ed.doc.sections = [];
            }
            // the stems themselves, as audio on the timeline: bar 0 is the file's first downbeat
            var taken = {};
            ed.doc.tracks.forEach(function (t) { taken[t.name] = true; });
            built.tracks.forEach(function (t) { if (wantRec) taken[t.name] = true; });
            if (wantStems) list.forEach(function (st, si) {
              var base = (st.name === 'mix' ? 'mix' : 'stem_' + st.name).replace(/[^A-Za-z0-9_-]+/g, '_') || 'stem', nm = base, n = 2;
              while (taken[nm] || nm === 'send' || nm === 'master') nm = base + '_' + (n++);
              taken[nm] = true;
              var fam = st.name === 'drums' ? 'drums' : (st.name === 'bass' ? 'bass' : 'keys');
              var tr = ed.addTrack({ name: nm, type: 'audio', inst: 'audio', gain: 1, pan: 0, variants: {}, family: fam, sidechain: { depth: 0 },
                                     clips: [{ audio: st.id, bar: 0, offset: Math.max(0, Number(tp.offset) || 0), length: 0, gain: 1 }] });
              analysis.stems[si].track = tr ? tr.name : null;
            });
            if (wantStems) extras.forEach(function (x) {
              var base = String(x.name).replace(/[^A-Za-z0-9_-]+/g, '_') || 'extra', nm = base, n = 2;
              while (taken[nm] || nm === 'send' || nm === 'master') nm = base + '_' + (n++);
              taken[nm] = true;
              var tr = ed.addTrack({ name: nm, type: 'audio', inst: 'audio', gain: 1, pan: 0, variants: {}, family: 'fx', sidechain: { depth: 0 },
                                     clips: [{ audio: x.audio, bar: 0, offset: Math.max(0, Number(tp.offset) || 0), length: 0, gain: 1 }] });
              x.track = tr ? tr.name : null;
            });
            // with the stems on the timeline, the instrument tracks built from them come in muted in the document (ruling 11):
            // the song plays as the lanes do, nulls against the recording and does not add the two (it clipped on export)
            analysis.mutedTracks = wantRec && wantStems ? built.tracks.length : 0;
            if (wantRec) built.tracks.forEach(function (t, i) { if (wantStems) t.muted = true; var tr = ed.addTrack(t); analysis.elements[i].track = tr ? tr.name : null; if (tr) analysis.elements[i].cellsKey = cellsKey(tr); });
            else { built.sections.forEach(function (sc) { sc.play = {}; }); analysis.elements.forEach(function (e) { e.track = null; }); }
            built.sections.forEach(function (sc) { if (ed.section(sc.name)) sc.name = uniqueSection(sc.name); ed.doc.sections.push(sc); });
            analysis.section = built.sections[0].name;
            analysis.sections = built.sections.map(function (sc) { return sc.name; });
            analysis.elements.forEach(function (e) { delete e.bandKey; });
            ed.doc.analysis = analysis;
          });
          // ruling 17: each built track's level matched to its own stem (or band), inside the import's undo step. Only when
          // asked (o.matchTracks true; the owner's word of 12 December 2026): it renders the whole song once and adds 90 to
          // 110 s to an import of a full record. Not asked, the built tracks keep the gain Importer.build gave them.
          var lv = wantRec && o.matchTracks === true ? matchTrackLevels(analysis, bufs, tp, function (d, t, note) { prog('build', 0.5 + 0.4 * d / Math.max(1, t), 1, note); }, o.levelTrim) : Promise.resolve(null);
          return lv.then(function () {
            host.commit();
            prog('build', 1, 1, (wantRec ? built.tracks.length : 0) + ' instrument tracks' + (wantStems ? ', ' + list.length + ' audio' : ''));
            emit('analysis', { status: 'done', elements: analysis.elements.length });
            return analysis;
          });
        });
      });
    };
    // said in the report and the finishing message when bar 1 is a guess; host.shiftBarOne (below) moves it, from the
    // buttons on the reference row (ImportView.lane, ruling 16)
    var BAR_ONE_NOTE = 'bar 1 is not settled: the tempo and the beat are read, but which beat starts the bar is a guess, so every pattern may sit one to three beats off; move it with the \u2039 beat and beat \u203a buttons on the REFERENCE row of the System Editor (one beat per press; Undo puts it back)';
    // ruling 16 (Studio Crew D1, 10 December): move the import's bar 1 by whole beats against its audio. beats: +1 puts
    // bar 1 one beat later in the recording, -1 one beat earlier. The reference's offset and every clip on the audio tracks
    // the import made (stems, the mix lane, the residual) move together, so the audio stays aligned with itself and only
    // the bar lines move. The instrument tracks the import built were read on the old bar lines: their steps rotate by the
    // same beat (4 sixteenths a beat, wrapping within each variant) when they are as the import left them (a fingerprint
    // taken at the import and after each shift); a track edited since, or from an import before this, is left alone and
    // named. One undo step. -> {ok, beats, offset (s of the recording at bar 1), moved: [audio tracks], rotated: [tracks],
    // left: [tracks], why} or {ok: false, why}.
    host.shiftBarOne = function (beats) {
      beats = Math.round(Number(beats));
      if (!(beats === 1 || beats === -1)) return { ok: false, why: 'shift by one beat: +1 or -1' };
      var doc = ed.doc, an = doc.analysis, r = refDoc(), names = [];
      if (an && isArr(an.stems)) an.stems.forEach(function (x) { if (x && x.track) names.push(x.track); });
      if (an && isArr(an.extra)) an.extra.forEach(function (x) { if (x && x.track) names.push(x.track); });
      names = names.filter(function (n, i) { var t = ed.track(n); return names.indexOf(n) === i && t && isArr(t.clips) && t.clips.length; });
      if (!r && !names.length) return { ok: false, why: 'there is no reference and no imported audio to move bar 1 against' };
      var bpm = clamp(num(doc.bpm, 120), 20, 400), beat = 60 / bpm, bar = 4 * beat, d = beats * beat;
      function rd(x) { return Math.round(x * 1e6) / 1e6; }
      var rot = [], left = [];
      if (an && isArr(an.elements)) an.elements.forEach(function (e) {
        var t = e && e.track ? ed.track(e.track) : null;
        if (!t || isAudioDef(t)) return;
        if (e.cellsKey && e.cellsKey === cellsKey(t)) rot.push({ e: e, t: t }); else left.push(t.name);
      });
      ed.group(function () {
        snapshot(ed);
        if (r) r.offset = rd(num(r.offset, 0) + d);
        names.forEach(function (n) {
          ed.track(n).clips.forEach(function (c) {
            // the recording's time at song time 0, a0 = offset - bar * barSeconds, moves by d; then back to bar >= 0, offset >= 0
            var a0 = rd(num(c.offset, 0) - num(c.bar, 0) * bar + d), end = c.length > 0 ? num(c.offset, 0) + c.length : null;
            if (a0 >= 0) { c.bar = 0; c.offset = a0; } else { c.bar = Math.round(-a0 / bar * 1e9) / 1e9; c.offset = 0; }
            if (end != null) c.length = rd(Math.max(0.001, end - c.offset));
          });
        });
        rot.forEach(function (x) {
          var vs = x.t.variants || {};
          Object.keys(vs).forEach(function (k) {
            var cells = vs[k] && vs[k].cells; if (!isArr(cells) || !cells.length) return;
            var n = cells.length, sh = ((4 * beats) % n + n) % n;
            vs[k].cells = cells.slice(sh).concat(cells.slice(0, sh));
          });
          x.e.cellsKey = cellsKey(x.t);
        });
        if (an) {
          if (an.bpm && typeof an.bpm.offset === 'number') an.bpm.offset = rd(an.bpm.offset + d);
          an.barShift = (an.barShift || 0) + beats;
          if (!an.barShift) delete an.barShift;
        }
      });
      host.commit();
      if (r && seq && seq.playing) startRef(seq._step, seq._next);
      var out = { ok: true, beats: beats, offset: r ? r.offset : (an && an.bpm ? an.bpm.offset : null), moved: names, rotated: rot.map(function (x) { return x.t.name; }), left: left };
      emit('barone', out);
      return out;
    };
    // what an import left in a track's steps (a short string hash of its variants): a shift rotates only tracks that match
    function cellsKey(t) {
      var s = JSON.stringify(t && t.variants || {}), h = 5381;
      for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
      return s.length + ':' + h.toString(36);
    }
    // ruling 17 (Studio Crew D1, 10 December): each instrument track the import built is rendered alone over the 8 bars
    // where its own audio (the stem, or the band of the mix) is loudest, and its gain is set so its integrated loudness
    // (ITU-R BS.1770-4, Importer.loudness) matches that audio's over the same bars; a second render checks it and corrects
    // once when it is more than 1 LU off (a channel strip that is not linear). The fader ends at 2 (+7.96 dB from 0.8):
    // when a track wants more, every track comes down by what it lacks, so the balance is kept. A want over +12 dB or
    // under -24 dB is clamped and named. The gain is the track's level in the document (track.gain). No OfflineAudioContext (Node): the
    // fixed 0.8 stays and the report says so. Then the built tracks are rendered together over the whole song, and when
    // that peaks over -1 dBFS all of them come down by the same amount (D1, 10 December evening: on Guidance without
    // stems the matched kick, snare and hats clipped together at +1.3 dBFS).
    // analysis.levels: [{track, gain, gainDb (the final ones), from, to, stemLufs, trackLufs (at the fixed 0.8), after
    // (what the track reads at its final gain: the second render plus the gain changes since, not rendered again),
    // clamped (the gain the match wanted) and under (LU under its place) when the track does not keep its place
    // | silent}], analysis.levelTrim: {from, to, peakDb, ceilingDb, db (the peak trim, 0 or negative), balanceDb (what
    // every track came down by for the neediest, 0 or negative), totalDb (both), heldBy, seconds}, analysis.levelSeconds.
    // Host.analyze runs it only with o.matchTracks true; o.levelTrim false skips the render together and the trim.
    var LEVEL_BARS = 8, LEVEL_MAX_DB = 12, LEVEL_MIN_DB = -24, LEVEL_CEIL_DB = -1, LEVEL_GAIN_MAX = 2, LEVEL_SILENT = -60;
    function matchTrackLevels(analysis, bufs, tp, onStep, trim) {
      var OAC = root.OfflineAudioContext || root.webkitOfflineAudioContext, I = root.Importer;
      var jobs = (analysis.elements || []).filter(function (e) { var t = e.track && ed.track(e.track); return t && !isAudioDef(t) && bufs[e.id]; });
      if (!jobs.length) return Promise.resolve(null);
      if (!OAC || !I || typeof I.loudness !== 'function') { analysis.unverified.push('the instrument tracks\' levels were not matched to their stems (no offline render here): each keeps the fixed level 0.8'); return Promise.resolve(null); }
      var bpm = clamp(num(ed.doc.bpm, 120), 20, 400), barSec = 240 / bpm, off = num(tp.offset, 0), total = 0, t0 = Date.now(), out = [], LEAD = 0.05;
      (ed.doc.sections || []).forEach(function (sc) { total += sc.bars | 0; });
      var sr = (ctx && ctx.sampleRate) || 44100;
      // how many steps the track plays in each bar of the song, from the sections' play maps and its variants
      function barsPlayed(t) {
        var outB = [];
        (ed.doc.sections || []).forEach(function (sc) {
          var key = sc.play && sc.play[t.name], v = key != null && t.variants ? t.variants[key] : null, vb = v && isArr(v.cells) ? Math.max(1, v.bars | 0 || Math.ceil(v.cells.length / 16)) : 0;
          for (var b = 0; b < (sc.bars | 0); b++) { var n = 0; if (vb) for (var i = 0; i < 16; i++) if (v.cells[(b % vb) * 16 + i]) n++; outB.push(n); }
        });
        return outB;
      }
      function renderOf(names, from, to) {
        // the other tracks are left out of the render, not muted in it: a muted track still plays every voice into its
        // closed strip, and each audio lane a whole stem (on Guidance with stems six instruments and four lanes were
        // rendered to hear one). Only when a track ducks another (def.duck: its triggers move the other's level) are
        // they kept and muted, so that the level read is the level in the song.
        var doc = clone(ed.doc), ducks = doc.tracks.some(function (t) { return isArr(t.duck) && t.duck.length; });
        if (ducks) doc.tracks.forEach(function (t) { if (names.indexOf(t.name) >= 0) delete t.muted; else t.muted = true; });
        else { doc.tracks = doc.tracks.filter(function (t) { return names.indexOf(t.name) >= 0; }); doc.tracks.forEach(function (t) { delete t.muted; }); }
        return Sequencer.render(function (s2) { buildSong(s2, doc); s2.seed = 1; }, { from: from, to: to, sampleRate: sr, tail: 0, seed: 1 });
      }
      function renderAlone(name, from, to) { return renderOf([name], from, to).then(function (b) { return I.loudness(b, { start: LEAD, end: LEAD + (to - from) * barSec }).lufs; }); }
      function peakOf(b) { var p = 0; for (var c = 0; c < b.numberOfChannels; c++) { var d = b.getChannelData(c); for (var i = 0; i < d.length; i++) { var v = d[i] < 0 ? -d[i] : d[i]; if (v > p) p = v; } } return p; }
      return jobs.reduce(function (p, e, ji) {
        return p.then(function () {
          var t = ed.track(e.track), src = bufs[e.id], m, i;
          try { m = src.getChannelData ? { x: src.getChannelData(0), sr: src.sampleRate } : { x: src.L || src.data, sr: src.sr || src.sampleRate }; } catch (x) { return; }
          // per-bar energy of the track's own audio from bar 1; the loudest 8 bars (within the song)
          var nb = Math.max(1, Math.min(total || 1, Math.floor((m.x.length / m.sr - off) / barSec))), en = [];
          for (var b = 0; b < nb; b++) { var a0 = Math.max(0, Math.round((off + b * barSec) * m.sr)), a1 = Math.min(m.x.length, Math.round((off + (b + 1) * barSec) * m.sr)), s3 = 0; for (i = a0; i < a1; i++) s3 += m.x[i] * m.x[i]; en.push(s3); }
          // the 8 bars are chosen where the track itself plays: a bar counts with its audio's energy only when the track
          // has a step in it. (The loudest bars of a band are not where a sparse track plays: on Guidance the snare
          // track, 273 steps that begin in bar 38, was held against bars 1-8 of its band, where the kick's knock is,
          // and the match asked for +47 dB.) A track with no step in any bar falls back to the audio's loudest bars.
          var W = Math.min(LEVEL_BARS, nb), best = -1, from = 0, run = 0, plays = barsPlayed(t), any = plays.some(function (n) { return n > 0; });
          for (b = 0; b < nb; b++) { run += any && !plays[b] ? 0 : en[b]; if (b >= W) run -= any && !plays[b - W] ? 0 : en[b - W]; if (b >= W - 1 && run > best) { best = run; from = b - W + 1; } }
          var to = from + W, ref = I.loudness(src, { start: Math.max(0, off + from * barSec), end: off + to * barSec }).lufs, g0 = num(t.gain, 0.8);
          onStep(ji, jobs.length, 'level of ' + t.name);
          if (!isFinite(ref)) { out.push({ track: t.name, gain: g0, silent: 'its audio is silent over bars ' + (from + 1) + ' to ' + to }); return; }
          return renderAlone(t.name, from, to).then(function (l1) {
            if (!isFinite(l1) || l1 < LEVEL_SILENT) { out.push({ track: t.name, gain: g0, from: from, to: to, stemLufs: r2(ref), silent: 'the track is silent over bars ' + (from + 1) + ' to ' + to + (isFinite(l1) ? ' (it reads ' + r2(l1) + ' LUFS)' : '') }); return; }
            // the most a track's gain can give: the channel strip's fader ends at 2 (Processors.channel's spec), so from
            // 0.8 that is +7.96 dB (a gain over 2 in the document was played as 2: the snare of Guidance without stems
            // was written 3.18 and read 3.3 LU under its band, with no word of it)
            var hiDb = 20 * Math.log(LEVEL_GAIN_MAX / g0) / Math.LN10;
            var want = ref - l1, dB = clamp(want, LEVEL_MIN_DB, hiDb);
            t.gain = Math.round(g0 * Math.pow(10, dB / 20) * 10000) / 10000;
            // a second render at that gain: a strip that is not linear shows here, and the gain wanted is corrected once
            return renderAlone(t.name, from, to).then(function (l2) {
              var miss = ref - l2;
              if (isFinite(l2) && Math.abs(miss) > 1 && dB === want) want = dB + miss;
              out.push({ track: t.name, g0: g0, from: from, to: to, stemLufs: ref, trackLufs: l1, want: want, hiDb: hiDb, atDb: dB, at: isFinite(l2) ? l2 : l1 + dB });
            });
          });
        });
      }, Promise.resolve()).then(function () {
        // the balance: a track that wants more than its fader gives would be left under the others (on both recordings
        // two of the six: a default bd909 or perc at 2 is still under a mastered record's drum). So every track comes
        // down by what the neediest one lacks, and that one sits at the fader's end: the built tracks keep the balance
        // of their stems, lower. A want over +12 dB is not followed (it is clamped and named): a reading that far off
        // is more likely a pattern that does not play where its audio does than a level.
        var live = out.filter(function (x) { return !x.silent; }), down = 0, heldBy = null;
        live.forEach(function (x) { x.wantC = clamp(x.want, LEVEL_MIN_DB, LEVEL_MAX_DB); if (x.wantC - x.hiDb > down) { down = x.wantC - x.hiDb; heldBy = x.track; } });
        live.forEach(function (x) {
          var t = ed.track(x.track); if (!t) return;
          x.dB = clamp(x.wantC - down, LEVEL_MIN_DB, x.hiDb);
          t.gain = Math.round(x.g0 * Math.pow(10, x.dB / 20) * 10000) / 10000;
        });
        analysis.levelTrim = { from: 0, to: total, peakDb: null, ceilingDb: LEVEL_CEIL_DB, db: 0, balanceDb: down ? -r2(down) : 0, totalDb: down ? -r2(down) : 0, heldBy: heldBy };
        // the built tracks together: a record's stems sum to a limited master, the rebuilt tracks at the same loudness
        // do not (their peaks are not limited), and an import's master has nothing switched on that holds a peak. So
        // the tracks are rendered together once over the whole song, and when the sample peak is over -1 dBFS every
        // one of them is lowered by the same amount (their balance is kept) and it is named. The whole song, because
        // 8 bars chosen by the stems' energy missed the loudest bars of the rebuilt tracks (Guidance without stems,
        // 10 December: trimmed on bars 76-83, bars 33-48 still clipped). A track's gain is a plain gain after its
        // instrument and an import gives a track no inserts, so the peak after the trim is the peak before plus the
        // trim; it is not rendered again.
        var names = jobs.map(function (e) { return e.track; });
        if (!total || trim === false || !live.length) return;
        onStep(jobs.length, jobs.length + 1, 'the built tracks together');
        var tT = Date.now();
        return renderOf(names, 0, total).then(function (buf) {
          var pk = peakOf(buf), rec = analysis.levelTrim, ceil = Math.pow(10, LEVEL_CEIL_DB / 20);
          rec.peakDb = r2(20 * Math.log(Math.max(pk, 1e-9)) / Math.LN10); rec.seconds = Math.round((Date.now() - tT) / 100) / 10;
          if (!(pk > ceil)) return;
          var k = ceil / pk, kDb = 20 * Math.log(k) / Math.LN10;
          rec.db = r2(kDb); rec.totalDb = r2(kDb - down);
          out.forEach(function (x) { var t = ed.track(x.track); if (!t) return; t.gain = Math.round(num(t.gain, 0.8) * k * 10000) / 10000; if (x.silent) x.gain = t.gain; else x.dB += kDb; });
        });
      }).then(function () {
        var tr = analysis.levelTrim || { db: 0, balanceDb: 0, totalDb: 0 };
        analysis.levels = out.map(function (x) {
          if (x.silent) return x;
          var t = ed.track(x.track), rec = { track: x.track, gain: t ? t.gain : null, gainDb: r2(x.dB), from: x.from, to: x.to, stemLufs: r2(x.stemLufs), trackLufs: r2(x.trackLufs), after: r2(x.at + (x.dB - x.atDb)) };
          // under: how far the track ends under its own audio beyond what every track came down by (0 when it keeps its place)
          var under = (x.stemLufs + tr.totalDb) - (x.at + (x.dB - x.atDb));
          if (x.want > LEVEL_MAX_DB || x.want < LEVEL_MIN_DB || Math.abs(under) > 1) { rec.clamped = r2(x.want); rec.under = r2(under); }
          return rec;
        });
        analysis.levelSeconds = Math.round((Date.now() - t0) / 100) / 10;
        function sg(v) { return (v >= 0 ? '+' : '') + v; }
        var line = 'levels matched to each track\'s own audio (the 8 bars where that audio is loudest among the bars the track plays in; integrated loudness; a drum track\'s audio is a band of the drums, which holds the other drums\' sound in that range too; nobody has listened): ' +
          analysis.levels.map(function (x) { return x.track + ' ' + (x.silent ? 'kept at ' + x.gain + ' (' + x.silent + ')' : 'gain ' + x.gain + ' (' + sg(x.gainDb) + ' dB, bars ' + (x.from + 1) + '-' + x.to + (x.clamped != null ? '; the match wanted ' + sg(x.clamped) + ' dB, which is not followed that far: it stays ' + x.under + ' LU ' + (x.under >= 0 ? 'under' : 'over') + ' its place' : '') + ')'); }).join('; ');
        if (tr.balanceDb < 0) line += '. A track\'s level ends at 2 and ' + tr.heldBy + ' wanted more, so every track is ' + (-tr.balanceDb) + ' dB lower and the tracks keep the balance of their stems';
        if (tr.db < 0) line += '. Played together over the whole song they peaked at ' + sg(tr.peakDb) + ' dBFS and nothing on an import\'s master holds a peak, so every one is ' + (-tr.db) + ' dB lower again';
        else if (tr.peakDb != null) line += '. Played together over the whole song they peak at ' + tr.peakDb + ' dBFS';
        if (tr.totalDb < 0) line += '. In all each track sits ' + (-tr.totalDb) + ' dB under its own audio (the gains above are the final ones)';
        analysis.unverified.push(line);
      }, function (e2) { analysis.unverified.push('matching the instrument tracks\' levels failed (' + ((e2 && e2.message) || e2) + '): the levels read so far are kept'); });
    }
    function r2(x) { return Math.round(x * 100) / 100; }
    function uniqueSection(base) { var n = base, k = 2; while (ed.section(n)) n = base + '_' + (k++); return n; }
    function sumOf(bs) {
      var b0 = bs[0], n = 0, i, j; bs.forEach(function (b) { n = Math.max(n, b.length); });
      var x = new Float32Array(n);
      bs.forEach(function (b) { for (var c = 0; c < b.numberOfChannels; c++) { var d = b.getChannelData(c), w = 1 / b.numberOfChannels; for (j = 0; j < d.length; j++) x[j] += d[j] * w; } });
      return { data: x, sampleRate: b0.sampleRate };
    }
    // swap the track built for an element (recreation {type, params}), or remove it (null). One undo step, commits.
    // The pattern is read again from the element's audio when it is loaded; otherwise the old pattern is kept (and
    // converted between steps and notes when the kind changes).
    host.applyRecreation = function (elementId, rec) {
      var an = ed.doc.analysis, I = root.Importer, A = root.Analysis;
      if (!an || !isArr(an.elements) || !I) return false;
      var el = null, i;
      for (i = 0; i < an.elements.length; i++) if (an.elements[i] && an.elements[i].id === elementId) el = an.elements[i];
      if (!el) return false;
      var old = el.track ? ed.track(el.track) : null;
      if (rec === null) {
        if (!old) return false;
        ed.group(function () { snapshot(ed); ed.removeTrack(old.name); var e2 = elementOf(elementId); if (e2) { e2.track = null; e2.loaded = null; } });
        host.commit();
        return true;
      }
      if (!rec || typeof rec !== 'object' || !rec.type || !I.knownType(rec.type)) return false;
      var b = el.source && el.source.audio ? getBuffer(el.source.audio) : null, audio = null;
      if (b) {
        var c = chans(b);
        audio = el.band && A && A.dsp ? { L: A.dsp.band(c.L, el.band[0], el.band[1], c.sr, 4), R: c.R ? A.dsp.band(c.R, el.band[0], el.band[1], c.sr, 4) : null, sr: c.sr } : c;
      }
      var sec = an.section ? ed.section(an.section) : null, bars = sec ? sec.bars : undefined;
      var el2 = clone(el); el2.recreation = { type: rec.type, params: rec.params || {}, confidence: 'chosen', why: ['chosen by the user'] };
      var others = ed.doc.tracks.map(function (t) { return t.name; }).filter(function (n) { return !old || n !== old.name; });
      // a band of a drums stem is read again as the import read it: by Analysis.drumSteps on the whole stem (ruling 20)
      var whole = {}; if (b && el.band && el.stem === 'drums') whole[el.stem] = chans(b);
      var def = I.build({ version: 1, bpm: an.bpm, source: an.source, elements: [el2] }, { buffers: audio ? (function () { var m = {}; m[el.id] = audio; return m; })() : {}, whole: whole, existing: others, bars: bars }).tracks[0];
      if (!audio && old) {                                        // no audio: keep the pattern, converted if needed
        var v = clone(old.variants), k;
        if (old.kind !== def.kind) for (k in v) if (has(v, k)) v[k].cells = v[k].cells.map(function (cl) {
          if (!cl) return null;
          return def.kind === 'melody' ? { note: (rec.params && rec.params.root) || 36, len: 1, vel: cl.vel == null ? 0.85 : cl.vel } : { vel: cl.vel == null ? 0.85 : cl.vel };
        });
        def.variants = v;
        def.analysis.pattern.method = 'kept from the previous track';
        def.analysis.unverified.push('the element\'s audio is not loaded: the previous pattern was kept');
      }
      ed.group(function () {
        snapshot(ed);
        var e2 = elementOf(elementId);
        if (old) {
          var t = ed.track(old.name);
          ['inst', 'type', 'kind', 'params', 'variants', 'analysis', 'gate', 'family'].forEach(function (key) { if (has(def, key)) t[key] = clone(def[key]); else delete t[key]; });
          if (def.type !== 'sampler') { delete t.type; }
          e2.track = t.name;
        } else {
          var tr = ed.addTrack(def);
          e2.track = tr ? tr.name : null;
          var s2 = an.section ? ed.section(an.section) : ed.doc.sections[0];
          if (tr && s2) { s2.play = s2.play || {}; s2.play[tr.name] = 'A'; }
        }
        e2.loaded = { type: rec.type, params: clone(rec.params || {}), by: 'user' };
      });
      host.commit();
      return true;
    };
    function elementOf(id) { var an = ed.doc.analysis; if (!an || !isArr(an.elements)) return null; for (var i = 0; i < an.elements.length; i++) if (an.elements[i] && an.elements[i].id === id) return an.elements[i]; return null; }

    // ---------------------------------------------------------- devices
    function device(id, type, kind, track, name, spec, prefix, ref, fam) {
      return { id: id, type: type, kind: kind, track: track, name: name, family: fam || family(type), spec: spec, pathPrefix: prefix, ref: ref };
    }
    // a track's family: the document's `family` when it names one, else the instrument's (samplers default to drums)
    function trackFamily(tr) {
      if (tr.def && has(FAMILIES, tr.def.family)) return tr.def.family;
      return isSamplerDef(tr.def) ? 'drums' : family(tr.inst.type);
    }
    function channelSpec(tr) {
      var out = {}, k, sp = tr.channel.spec;
      for (k in sp) if (has(sp, k)) out[k] = sp[k];
      for (var i = 0; i < seq.sendOrder.length; i++) {
        var n = seq.sendOrder[i];
        out['send.' + n] = { min: 0, max: 1.5, value: seq.sendLevel(tr.name, n) };
      }
      return out;
    }
    function buildDevices() {
      var list = [], i, j, name, tr, p;
      for (i = 0; i < seq.order.length; i++) {
        name = seq.order[i]; tr = seq.tracks[name];
        list.push(device('track:' + name, tr.inst.type, 'instrument', name, name, tr.inst.spec, name, tr.inst, trackFamily(tr)));
        for (j = 0; j < tr.chain.procs.length; j++) {
          p = tr.chain.procs[j];
          if (tr.chain.byName[p.name] !== p) continue;      // a duplicate unit name has no path of its own
          list.push(device('track:' + name + ':' + p.name, p.type, 'insert', name, p.name, p.spec, name + '.' + p.name, p));
        }
        list.push(device('track:' + name + ':sc', 'sidechain', 'sidechain', name, 'sidechain', tr.sc.spec, name + '.sc', tr.sc));
        list.push(device('track:' + name + ':channel', 'channel', 'channel', name, 'channel', channelSpec(tr), name, tr.channel));
      }
      for (i = 0; i < seq.sendOrder.length; i++) {
        name = seq.sendOrder[i]; p = seq.sends[name];
        list.push(device('send:' + name, p.type, 'send', null, name, p.spec, 'send.' + name, p));
      }
      for (i = 0; i < seq.master.procs.length; i++) {
        p = seq.master.procs[i];
        list.push(device('master:' + p.name, p.type, 'master', null, p.name, p.spec, 'master.' + p.name, p));
      }
      devById = {};
      for (i = 0; i < list.length; i++) devById[list[i].id] = list[i];
      devCache = list;
    }
    host.devices = function () { if (!devCache) buildDevices(); return devCache.slice(); };
    host.device = function (id) { if (!devCache) buildDevices(); return devById[id] || null; };

    // ---------------------------------------------------------- meters
    function outputOf(id) {
      if (id === 'master') return { out: seq.out, dev: null, corr: true };
      if (id === 'reference') return ref.gain ? { out: ref.gain, dev: null, corr: true } : null;
      var d = host.device(id); if (!d) return null;
      return { out: d.kind === 'instrument' ? d.ref.out : d.ref.output, dev: d, corr: d.kind === 'master' };
    }
    function makeMeter(id) {
      var o = outputOf(id); if (!o || !o.out) return null;
      var m = { dev: o.dev, an: null, buf: null, split: null, aL: null, aR: null };
      try {
        m.an = ctx.createAnalyser(); m.an.fftSize = 1024;
        o.out.connect(m.an);
        m.buf = new Float32Array(m.an.fftSize);
        if (o.corr && typeof ctx.createChannelSplitter === 'function') {
          m.split = ctx.createChannelSplitter(2);
          m.aL = ctx.createAnalyser(); m.aR = ctx.createAnalyser(); m.aL.fftSize = m.aR.fftSize = 1024;
          o.out.connect(m.split); m.split.connect(m.aL, 0); m.split.connect(m.aR, 1);
          m.bufL = new Float32Array(1024); m.bufR = new Float32Array(1024);
        }
      } catch (e) { return null; }
      return m;
    }
    function readTime(an, buf) {
      if (typeof an.getFloatTimeDomainData === 'function') { an.getFloatTimeDomainData(buf); return buf; }
      var b = buf._bytes || (buf._bytes = new Uint8Array(buf.length)), i;
      for (i = 0; i < b.length; i++) b[i] = 128;
      if (typeof an.getByteTimeDomainData === 'function') an.getByteTimeDomainData(b);
      for (i = 0; i < b.length; i++) buf[i] = (b[i] - 128) / 128;
      return buf;
    }
    function reductionOf(d) {
      if (!d || !d.ref || !d.ref.node) return null;
      if (d.type === 'compressor' || d.type === 'limiter' || d.type === 'comp' || d.type === 'truepeak') {
        var r = d.ref.node.reduction;                // comp, truepeak: dB (<= 0) from the worklet's meter message (E1)
        if (typeof r === 'number') return r;
        if (r && typeof r.value === 'number') return r.value;
        return null;
      }
      if (d.type === 'sidechain') {
        var g = d.ref.node.gain && d.ref.node.gain.value;
        return typeof g === 'number' ? 20 * Math.log(Math.max(g, 1e-5)) / Math.LN10 : null;
      }
      return null;
    }
    // the key input of a track's insert (E1, ruling 9): index is the entry's place in the document's chain of that track;
    // source is another track's name, or null / '' / 'self' for the insert's own input. tap: 'post' (default, after the
    // source's fader and mute) or 'pre'. Stored on the entry as key (and keyTap when 'pre'), one undo step, rebuilt.
    host.setKey = function (track, index, source, tap) {
      var t = docTrack(ed.doc, track);
      if (!t || !t.chain || !(index >= 0 && index < t.chain.length) || entryName(t.chain[index]) == null) return false;
      if (source === 'self' || source === '') source = null;
      if (source != null && (typeof source !== 'string' || source === track)) return false;
      snapshot(ed);
      var e = entryObject(t, index);
      if (source == null) { delete e.key; delete e.keyTap; }
      else { e.key = source; if (tap === 'pre') e.keyTap = 'pre'; else delete e.keyTap; }
      host.commit();
      return true;
    };
    // a track's inserts (E1, ruling 12). index is the place in the document's chain of that track. A key is stored on
    // the keyed entry as the SOURCE TRACK's name (key: 'kick'), never as an index, so adding, removing or moving
    // inserts on any track leaves every key pointing where it did; a key whose track is gone falls back to Self at build.
    // Each is one undo step, then a commit (rebuild). addInsert returns the new entry's index, or -1.
    function insertType(type) {
      var P = root.Processors;
      return typeof type === 'string' && type !== 'sidechain' && !!(P && P.spec && P.spec(type));
    }
    host.addInsert = function (track, type, index) {
      var t = docTrack(ed.doc, track);
      if (!t || !insertType(type)) return -1;
      var chain = t.chain || [], names = {}, j, name = type, n = 2;
      for (j = 0; j < chain.length; j++) { var nm = entryName(chain[j]); if (nm != null) names[nm] = true; }
      while (names[name]) name = type + n++;              // a duplicate name would have no device id of its own
      if (index == null || !(index >= 0) || index > chain.length) index = chain.length;
      index = index | 0;
      snapshot(ed);
      t.chain = chain;
      t.chain.splice(index, 0, name === type ? { type: type } : { type: type, name: name });
      host.commit();
      return index;
    };
    host.removeInsert = function (track, index) {
      var t = docTrack(ed.doc, track);
      if (!t || !t.chain || !(index >= 0 && index < t.chain.length)) return false;
      snapshot(ed);
      t.chain.splice(index | 0, 1);
      host.commit();
      return true;
    };
    host.moveInsert = function (track, from, to) {
      var t = docTrack(ed.doc, track);
      if (!t || !t.chain || !(from >= 0 && from < t.chain.length) || !(to >= 0 && to < t.chain.length)) return false;
      from = from | 0; to = to | 0;
      if (from === to) return true;
      snapshot(ed);
      var e = t.chain.splice(from, 1)[0];
      t.chain.splice(to, 0, e);
      host.commit();
      return true;
    };
    host.meter = function (id) {
      try {
        if (!live || !ctx) return { level: 0, peak: 0, reduction: null, correlation: null };
        var m = meters[id];
        if (m === undefined) m = meters[id] = makeMeter(id);
        if (!m) return { level: 0, peak: 0, reduction: null, correlation: null };
        var b = readTime(m.an, m.buf), pk = 0, i;
        for (i = 0; i < b.length; i++) { var a = b[i] < 0 ? -b[i] : b[i]; if (a > pk) pk = a; }
        var corr = null;
        if (m.aL) {
          var l = readTime(m.aL, m.bufL), r = readTime(m.aR, m.bufR), sl = 0, sr = 0, x = 0;
          for (i = 0; i < l.length; i++) { x += l[i] * r[i]; sl += l[i] * l[i]; sr += r[i] * r[i]; }
          corr = (sl > 1e-9 && sr > 1e-9) ? clamp(x / Math.sqrt(sl * sr), -1, 1) : 0;
        }
        return { level: Math.min(1, pk), peak: pk, reduction: reductionOf(m.dev), correlation: corr };
      } catch (e) { return { level: 0, peak: 0, reduction: null, correlation: null }; }
    };

    // ---------------------------------------------------------- song facts
    host.sections = function () {
      var out = [];
      for (var i = 0; i < seq.sections.length; i++) {
        var s = seq.sections[i];
        out.push({ index: i, name: s.name, start: s.start, bars: s.bars, play: clone(s.play), set: clone(s.set), ramp: clone(s.ramp), fx: clone(s.fx), progression: s.progression ? s.progression.slice() : null });
      }
      return out;
    };
    host.tracks = function () {
      var out = [];
      for (var i = 0; i < seq.order.length; i++) {
        var tr = seq.tracks[seq.order[i]], sends = {};
        for (var j = 0; j < seq.sendOrder.length; j++) sends[seq.sendOrder[j]] = host.getParam(tr.name + '.send.' + seq.sendOrder[j]);
        out.push({ name: tr.name, type: tr.inst.type, kind: tr.kind, family: trackFamily(tr), muted: !!tr.muted, solo: !!tr.solo, sampler: isSamplerDef(tr.def), audio: isAudioDef(tr.def), clips: isAudioDef(tr.def) ? clone((docTrack(ed.doc, tr.name) || {}).clips || []) : undefined,
                   gate: tr.gate, sends: sends, inserts: tr.chain.procs.map(function (p) { return p.name; }), device: 'track:' + tr.name });
      }
      return out;
    };
    host.sends = function () {
      return seq.sendOrder.map(function (n) { return { name: n, type: seq.sends[n].type, family: family(seq.sends[n].type), device: 'send:' + n }; });
    };
    host.bpm = function (v) { if (arguments.length) host.setParam('bpm', v); return seq.bpm; };
    host.swing = function (v) { if (arguments.length) host.setParam('swing', v); return seq.swing; };
    host.totalBars = function () { return seq.totalBars; };
    host.describe = function () { return seq.describe(); };
    // the running Sequencer, for tools and the self-check only: UI code must not use it (CONTRACT: Host)
    host.engine = function () { return seq; };

    // ---------------------------------------------------------- export
    function barOf(ref, end) {
      if (ref == null) return undefined;
      if (typeof ref === 'number') return ref;
      var s = seq.section(ref);
      if (!s) return NaN;
      return end ? s.start + s.bars : s.start;
    }
    // render options beyond {from, to, sampleRate, tail}: seed (Math.random seeded for the render, so two renders
    // with the same seed are identical; see seeded()), onProgress(fraction)
    host.render = function (o) {
      o = o || {};
      var from = barOf(o.from, false), to = barOf(o.to, true);
      if (from !== from || to !== to) return Promise.reject(new Error('Host.render: unknown section'));
      var doc = clone(ed.doc), st = capture(seq);
      var run = function () {
        return Sequencer.render(function (s) {
          buildSong(s, doc);
          var k;
          for (k in st.mute) if (has(st.mute, k) && s.tracks[k]) s.mute(k, true);
          for (k in st.solo) if (has(st.solo, k) && s.tracks[k]) s.solo(k, true);
          for (k in st.held) if (has(st.held, k)) s.hold(k);     // export keeps what the user is holding, like playback
          s.seed = st.seed;
        }, { from: from || 0, to: to, sampleRate: o.sampleRate || (ctx && ctx.sampleRate) || 44100, tail: o.tail, onProgress: o.onProgress, seed: st.seed });
      };
      return o.seed == null ? run() : seeded(o.seed, run);
    };
    // host.wav(buffer) is the 16-bit writer as before; host.wav(buffer, {bitDepth: 16|24|32, dither, seed}) the new
    // writers (Sequencer.wav: 16-bit with TPDF dither by default, 24-bit, 32-bit float)
    host.wav = function (buffer, o) { return o && typeof o === 'object' ? Sequencer.wav(buffer, o) : Sequencer.wav(buffer); };

    // ---------------------------------------------------------- audio export (Pressing Crew, V1)
    // Math.random is replaced by a seeded generator for the length of one render, then restored. Every render of an
    // export draws the same numbers in the same order (noise buffers, noise offsets, drum spread), so stems and the mix
    // carry the same noise. Renders are queued, so two never overlap. Anything else drawing random numbers meanwhile
    // (live playback's noise voices) shifts the stream: exact sums assume the transport is stopped.
    var renderQueue = Promise.resolve();
    function seeded(seed, fn) {
      var job = renderQueue.then(function () {
        var M = Math, orig = M.random, rnd = Sequencer.rng ? Sequencer.rng(seed) : null, p;
        if (rnd) M.random = rnd;
        var undo = function () { if (M.random === rnd) M.random = orig; };
        try { p = Promise.resolve(fn()); } catch (e) { undo(); return Promise.reject(e); }
        return p.then(function (v) { undo(); return v; }, function (e) { undo(); throw e; });
      });
      renderQueue = job.then(function () {}, function () {});
      return job;
    }
    function scopeOf(sc) {
      var tb = seq.totalBars, s;
      if (sc == null || sc === 'song') return { from: 0, to: tb, label: '' };
      if (typeof sc === 'object' && sc.section != null) {
        s = seq.section(sc.section);
        if (!s) throw new Error('Host.exportAudio: unknown section ' + sc.section);
        return { from: s.start, to: s.start + s.bars, label: s.name };
      }
      if (typeof sc === 'object' && (sc.from != null || sc.to != null)) {
        var a = Math.max(0, Math.floor(Number(sc.from) || 0)), b = sc.to == null ? tb : Math.min(tb, Math.floor(Number(sc.to)));
        if (!(b > a)) throw new Error('Host.exportAudio: empty bar range');
        return { from: a, to: b, label: 'bars ' + (a + 1) + '-' + b };
      }
      throw new Error('Host.exportAudio: scope is \'song\', {section} or {from, to}');
    }
    function audible(st) {
      var anySolo = false, k, out = {};
      for (k in st.solo) if (has(st.solo, k)) anySolo = true;
      for (var i = 0; i < seq.order.length; i++) { k = seq.order[i]; if (!st.mute[k] && (!anySolo || st.solo[k])) out[k] = true; }
      return out;
    }
    // the build of one export render. plan: {pull: {track: true} (instruments that feed their strip; the others are
    // disconnected but still triggered), dry (channels feed the master input), wet: null | '*' | sendName (which send
    // gains stay connected), master (the master chain, or its input straight to the output)}
    function exportBuild(doc, st, plan) {
      return function (s) {
        buildSong(s, doc);
        var k;
        for (k in st.held) if (has(st.held, k)) s.hold(k);
        s.seed = st.seed;
        if (!s.ctx) return;                                    // the dry pass reads the arrangement only
        var wetOk = function (send) { return plan.wet === '*' || plan.wet === send; };
        for (var i = 0; i < s.order.length; i++) {
          var name = s.order[i], tr = s.tracks[name], g;
          try {
            if (!plan.pull[name] && tr.inst.out) tr.inst.out.disconnect();
            if (!plan.dry) {
              tr.channel.output.disconnect();
              for (g in tr.sendGains) if (has(tr.sendGains, g)) tr.channel.output.connect(tr.sendGains[g]);
            }
            for (g in tr.sendGains) if (has(tr.sendGains, g) && !wetOk(g)) tr.sendGains[g].disconnect();
          } catch (e) { warn('export routing: ' + (e && e.message)); }
        }
        var rawSend = s.setSend;                               // a send gain the arrangement creates later follows the plan
        s.setSend = function (track, send, level) {
          var tr2 = s.tracks[track], had = !!(tr2 && tr2.sendGains[send]), r = rawSend.apply(s, arguments);
          if (tr2 && !had && tr2.sendGains[send] && !wetOk(send)) { try { tr2.sendGains[send].disconnect(); } catch (e) {} }
          return r;
        };
        if (!plan.master) { try { s.master.output.disconnect(); s.master.input.connect(s.out); } catch (e) { warn('export master bypass: ' + (e && e.message)); } }
      };
    }
    function fileBase(doc, label) {
      var n = String(doc.name || 'song');
      if (label) n += ' - ' + label;
      return n.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' - ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'song';
    }
    // the export's frames of a rendered buffer: from the song's first sample (Sequencer.render starts it 0.05 s in)
    function cut(buf, start, frames) {
      var chans = [], c;
      for (c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c).subarray(start, start + frames));
      return { numberOfChannels: buf.numberOfChannels, length: Math.min(frames, buf.length - start), sampleRate: buf.sampleRate, getChannelData: function (i) { return chans[i]; } };
    }
    // o: {scope: 'song' | {section} | {from, to}, what: 'mix' | 'stems' | [trackNames], bitDepth: 16 | 24 | 32 (24),
    //     sampleRate (the context's, else 44100), tailSeconds (2), master (mix: true, stems: false), sends (stems: true),
    //     dither (16-bit: true), seed (1), onProgress({index, total, name, part, stage, fraction}), onFile(file) (awaited;
    //     it may set file.bytes = null to drop the bytes once written), signal (AbortSignal, checked between files)}
    // Resolves [{name, part, bytes, seconds, frames, sampleRate, bitDepth, peak, peakDb, lufs, clipped, master}]. One
    // render per file, one file at a time. Every file of one call starts at the span's first bar and has the same
    // length (span + tail). lufs: BS.1770-4 integrated loudness when importer.js is loaded, else null; nothing is
    // normalised. Never includes the reference track.
    host.exportAudio = function (o) {
      o = o || {};
      var sc, doc, st, plan = [], what = o.what == null ? 'mix' : o.what;
      try {
        sc = scopeOf(o.scope);
        doc = clone(ed.doc); st = capture(seq);
        var bits = o.bitDepth === 16 || o.bitDepth === 32 ? o.bitDepth : 24;
        var sr = Math.round(Number(o.sampleRate) || (ctx && ctx.sampleRate) || 44100);
        if (!(sr >= 8000 && sr <= 384000)) throw new Error('Host.exportAudio: sample rate out of range ' + sr);
        var tail = o.tailSeconds == null ? 2 : Math.max(0, Number(o.tailSeconds) || 0), base = fileBase(doc, sc.label);
        var all = {}, i;
        for (i = 0; i < seq.order.length; i++) all[seq.order[i]] = true;
        if (what === 'mix') plan.push({ part: 'mix', name: base + ' - mix.wav', pull: audible(st), dry: true, wet: '*', master: o.master !== false });
        else {
          var names = what === 'stems' ? seq.order.filter(function (n) { return audible(st)[n]; }) : (isArr(what) ? what.map(String) : null);
          if (!names) throw new Error('Host.exportAudio: what is \'mix\', \'stems\' or a list of track names');
          var set = {}, master = o.master === true;
          names.forEach(function (n) { if (!all[n]) throw new Error('Host.exportAudio: no track ' + n); set[n] = true; });
          names.forEach(function (n) { var p = {}; p[n] = true; plan.push({ part: n, name: base + ' - ' + n + '.wav', pull: p, dry: true, wet: null, master: master }); });
          if (o.sends !== false) seq.sendOrder.forEach(function (sn) { plan.push({ part: 'send:' + sn, name: base + ' - return-' + sn + '.wav', pull: set, dry: false, wet: sn, master: master, dropSilent: true }); });
        }
      } catch (e) { return Promise.reject(e); }
      var bs = 240 / clamp(Number(doc.bpm) || 120, 40, 300), lead = Math.round(0.05 * sr), frames = Math.round(((sc.to - sc.from) * bs + tail) * sr);
      var out = [], total = plan.length, seed = o.seed == null ? 1 : o.seed;
      function prog(i, p, stage, f) {
        if (typeof o.onProgress !== 'function') return;
        try { o.onProgress({ index: i, total: total, name: p.name, part: p.part, stage: stage, fraction: f }); } catch (e) {}
      }
      var chain = Promise.resolve();
      plan.forEach(function (p, i) {
        chain = chain.then(function () {
          if (o.signal && o.signal.aborted) { var ae = new Error('Host.exportAudio: cancelled'); ae.name = 'AbortError'; throw ae; }
          prog(i, p, 'render', 0);
          return seeded(seed, function () {
            return Sequencer.render(exportBuild(doc, st, p), { from: sc.from, to: sc.to, sampleRate: sr, tail: tail, seed: st.seed, onProgress: function (f) { prog(i, p, 'render', f); } });
          }).then(function (buf) {
            prog(i, p, 'encode', 1);
            var c = cut(buf, lead, frames), bytes = Sequencer.wav(c, { bitDepth: bits, dither: o.dither, seed: i + 1 }), info = Sequencer.wav.info || {};
            buf = null;
            if (p.dropSilent && !(info.peak > 0)) { prog(i, p, 'skipped', 1); return null; }
            var lufs = null, I = root.Importer;                // BS.1770-4 integrated loudness (importer.js), when it is loaded; no normalisation
            if (I && typeof I.loudness === 'function') { try { var lu = I.loudness(c); lufs = isFinite(lu.lufs) ? lu.lufs : null; } catch (e) { lufs = null; } }
            var f = { name: p.name, part: p.part, bytes: bytes, seconds: frames / sr, frames: frames, sampleRate: sr, bitDepth: bits, peak: info.peak, lufs: lufs,
                      peakDb: info.peak > 0 ? Math.round(2000 * Math.log(info.peak) / Math.LN10) / 100 : -Infinity, clipped: info.clipped || 0, master: p.master };
            out.push(f);
            c = null;
            return Promise.resolve(typeof o.onFile === 'function' ? o.onFile(f) : null).then(function () { prog(i, p, 'done', 1); });
          });
        });
      });
      return chain.then(function () { return out; });
    };

    // ---------------------------------------------------------- audio tracks (Pressing Crew, V1)
    // load a file and add a track of type 'audio' with one clip at o.bar (0-based); o.gain is the track's channel gain
    // (default 1). One undo step, commits, resolves the track name.
    host.addAudioTrack = function (source, o) {
      o = o || {};
      return host.loadAudio(source, { name: o.fileName, src: o.src, analyze: false }).then(function (id) {
        var a = audioMap()[id] || {}, b = String(o.name || String(a.name || id).replace(/\.[A-Za-z0-9]{1,5}$/, '')).replace(/[^A-Za-z0-9_-]+/g, '_') || 'audio', name = b, n = 2;
        while (ed.track(name) || name === 'send' || name === 'master') name = b + '_' + (n++);
        var bar = Number(o.bar); bar = bar >= 0 && isFinite(bar) ? bar : 0;
        var t = { name: name, type: 'audio', inst: 'audio', gain: o.gain == null ? 1 : clamp(Number(o.gain) || 0, 0, 2), pan: 0, variants: {},
                  clips: [{ audio: id, bar: bar, offset: 0, length: typeof a.duration === 'number' ? a.duration : 0, gain: 1 }] };
        if (o.family && has(FAMILIES, o.family)) t.family = o.family;
        if (!ed.addTrack(t)) throw new Error('Host.addAudioTrack: the track could not be added');
        host.commit();
        return name;
      });
    };

    // ---------------------------------------------------------- audio options (Pressing Crew, V1)
    // latencyHint and sampleRate apply when the context is made (start) or by making a new one (setAudioOptions);
    // sinkId through AudioContext.setSinkId where the browser has it.
    var prefs = { latencyHint: (opts.audio && opts.audio.latencyHint) || 'interactive', sampleRate: (opts.audio && opts.audio.sampleRate) || 0, sinkId: (opts.audio && opts.audio.sinkId) || '' };
    var HINTS = { interactive: 1, balanced: 1, playback: 1 };
    function makeContext() {
      var AC = opts.AudioContext || root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      var co = { latencyHint: prefs.latencyHint };
      if (prefs.sampleRate > 0) co.sampleRate = prefs.sampleRate;
      try { return new AC(co); }
      catch (e) { warn('AudioContext(' + JSON.stringify(co) + ') failed (' + (e && e.message) + '); using the defaults'); return new AC({ latencyHint: 'interactive' }); }
    }
    function applySink(c, id) {
      if (!c || typeof c.setSinkId !== 'function') return Promise.resolve(!id);
      try { return Promise.resolve(c.setSinkId(id || '')).then(function () { return true; }, function (e) { warn('setSinkId failed: ' + (e && e.message)); return false; }); }
      catch (e) { return Promise.resolve(false); }
    }
    function sinkOf(c) {
      if (!c || c.sinkId == null) return prefs.sinkId || '';
      if (typeof c.sinkId === 'string') return c.sinkId;
      return c.sinkId.type === 'none' ? 'none' : (prefs.sinkId || '');
    }
    host.audioOptions = function () {
      var num2 = function (v) { return typeof v === 'number' && isFinite(v) ? v : null; };
      return { sinkId: sinkOf(ctx), latencyHint: prefs.latencyHint, sampleRate: ctx ? ctx.sampleRate : (prefs.sampleRate || null),
               baseLatency: ctx ? num2(ctx.baseLatency) : null, outputLatency: ctx ? num2(ctx.outputLatency) : null,
               state: ctx ? (ctx.state || 'running') : 'none', canSetSink: !!(ctx ? typeof ctx.setSinkId === 'function' : (root.AudioContext && root.AudioContext.prototype && typeof root.AudioContext.prototype.setSinkId === 'function')) };
    };
    // o: {sinkId, latencyHint: 'interactive'|'balanced'|'playback'|seconds, sampleRate (0 = the device's)}. Before start
    // the values are kept for it. A new latency hint or rate makes a new context: the transport stops where it is, the
    // document, held paths, mute and solo stay, the worklet module is loaded on the new context before the engine is
    // built again, and 'document' {reason: 'audio', rebuilt: true} and 'audiooptions' are emitted. Resolves false when
    // something could not be applied (a context given in create's opts cannot be replaced; setSinkId missing or refused).
    host.setAudioOptions = function (o) {
      o = o || {};
      var next = { latencyHint: prefs.latencyHint, sampleRate: prefs.sampleRate, sinkId: prefs.sinkId };
      if (o.latencyHint != null) {
        if (HINTS[o.latencyHint] || (typeof o.latencyHint === 'number' && o.latencyHint >= 0 && o.latencyHint <= 2)) next.latencyHint = o.latencyHint;
        else return Promise.resolve(false);
      }
      if (o.sampleRate != null) {
        var r = Math.round(Number(o.sampleRate) || 0);
        if (r !== 0 && !(r >= 8000 && r <= 384000)) return Promise.resolve(false);
        next.sampleRate = r;
      }
      if (o.sinkId != null) next.sinkId = String(o.sinkId);
      if (!live || !ctx) { prefs = next; return Promise.resolve(true); }
      var rateChange = next.sampleRate !== prefs.sampleRate && !(next.sampleRate > 0 && next.sampleRate === ctx.sampleRate);
      var newCtx = next.latencyHint !== prefs.latencyHint || rateChange;
      if (!newCtx) {
        if (next.sinkId === sinkOf(ctx)) { prefs = next; return Promise.resolve(true); }
        return applySink(ctx, next.sinkId).then(function (ok) { if (ok) prefs.sinkId = next.sinkId; emit('audiooptions', host.audioOptions()); return ok; });
      }
      if (opts.context) return Promise.resolve(false);
      var old = ctx, oldPrefs = prefs, c;
      try { seq.stop(); } catch (e) {}
      stopRef();
      prefs = next;
      try { c = makeContext(); } catch (e) { c = null; }
      if (!c) { prefs = oldPrefs; return Promise.resolve(false); }
      try { var rs = c.resume && c.resume(); if (rs && rs.catch) rs.catch(function () {}); } catch (e) {}
      var W = root.Worklets, wl = (W && typeof W.load === 'function') ? W.load(c) : null;
      var as = assetsFor(c, ed.doc);                    // the new context decodes the recordings again: no silent first hits
      if (as) wl = Promise.all([Promise.resolve(wl).then(null, function () {}), as]);
      return Promise.resolve(wl).then(null, function () {}).then(function () {
        ctx = c;
        ref.cur = null;
        measureLatency();
        rebuild(true);                                   // stopped (seq.stop above), position, loop, held, mute, solo kept
        if (old && old !== c && old.close) { try { var p = old.close(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
        startPromise = Promise.resolve(true);
        return next.sinkId ? applySink(c, next.sinkId) : true;
      }).then(function (ok) {
        emit('document', { reason: 'audio', rebuilt: true });
        emit('audiooptions', host.audioOptions());
        return ok !== false;
      });
    };
    // [{id, label, named}] of the audio outputs; id '' is the system default. Without a media permission Chromium lists
    // no outputs by name (one entry with an empty id and label), so the list is the default only. o.ask: first ask for
    // microphone access (getUserMedia, stopped at once), which is what makes Chromium list every output with its label.
    host.outputDevices = function (o) {
      var nav = root.navigator, md = nav && nav.mediaDevices, dflt = [{ id: '', label: 'System default', named: true }];
      if (!md || typeof md.enumerateDevices !== 'function') return Promise.resolve(dflt);
      var pre = (o && o.ask && typeof md.getUserMedia === 'function')
        ? Promise.resolve(md.getUserMedia({ audio: true })).then(function (s) { try { s.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} }, function () {})
        : Promise.resolve();
      return pre.then(function () { return md.enumerateDevices(); }).then(function (list) {
        var out = dflt.slice(), seen = { '': 1, 'default': 1 };
        (list || []).forEach(function (d) {
          if (!d || d.kind !== 'audiooutput' || seen[d.deviceId || '']) return;
          seen[d.deviceId] = 1;
          out.push({ id: d.deviceId, label: d.label || ('Output ' + out.length), named: !!d.label });
        });
        return out;
      }, function () { return dflt; });
    };

    // ---------------------------------------------------------- go
    setDoc(opts.doc || null);
    rebuild(null);
    if (missingIds().length) host.reloadAudio(opts);
    return host;
  }

  root.Host = { create: create, FAMILY: FAMILY, family: family };
})();
