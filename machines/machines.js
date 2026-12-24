/* The machines page (/machines/): five instruments, one at a time. Global `Machines`.
 *
 * Each machine is its own page from app/solo/ in a frame of its own, with its own audio, sequencer, Main FX and saves; this page
 * only picks which one is in front. A machine is loaded the first time it is picked and kept after that, so what is on it is
 * still there when you come back. One plays at a time: leaving a machine stops it, and if it was playing the next one starts.
 * The address names the machine (/machines/#rc-909); without one the last machine used comes back.
 * A file exported from another machine opens that machine and loads there (rack.js, onOtherMachine).
 */
(function () {
  'use strict';
  var LIST = [
    { id: 'rc-303', name: 'RC-303', what: 'Bass line synth', page: '303.html', global: 'RC303' },
    { id: 'rc-d', name: 'RC-D', what: 'Mono synth', page: 'd.html', global: 'RCD' },
    { id: 'rc-106', name: 'RC-106', what: 'Poly synth', page: '106.html', global: 'RC106' },
    { id: 'rc-808', name: 'RC-808', what: 'Drum machine', page: '808.html', global: 'RC808' },
    { id: 'rc-909', name: 'RC-909', what: 'Drum machine', page: '909.html', global: 'RC909' }
  ];
  var LAST = 'hv.machines.last', tabs = document.getElementById('mc-tabs'), stage = document.getElementById('mc-stage'), cur = null;
  function find(x) { x = String(x || '').toLowerCase().replace(/^#/, ''); return LIST.filter(function (m) { return m.id === x || m.name.toLowerCase() === x; })[0] || null; }
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* a private window: the page works without it */ } }
  function apiOf(m) { try { return (m.frame && m.frame.contentWindow && m.frame.contentWindow[m.global]) || null; } catch (e) { return null; } }
  function hostOf(m) { var a = apiOf(m); return a && a.host ? a.host() : null; }
  function playing(m) { var h = hostOf(m); return !!(h && h.transport && h.transport.playing); }

  function rest(m) {                               // stop it, let the reverb ring out, then put its audio to sleep
    var a = apiOf(m), h = hostOf(m);
    if (a && a.started && a.started() && h.transport.playing) a.toggle();
    clearTimeout(m.nap);
    m.nap = setTimeout(function () { var c = m !== cur && h && h.context && h.context(); if (c && c.state === 'running') c.suspend().catch(function () {}); }, 9000);
  }
  function wake(m, play) {
    clearTimeout(m.nap);
    var a = apiOf(m), h = hostOf(m); if (!a || !h) return;
    if (a.started()) {
      var c = h.context(); if (c && c.state !== 'running' && c.state !== 'closed') c.resume().catch(function () {});
      if (play && !h.transport.playing) a.toggle();
    } else if (play) a.start();                    // the tap that picked the machine lets it sound; its own start button is there if not
    if (a.fit) a.fit();
  }
  function ready(m, fn) { if (apiOf(m)) fn(); else (m.waiting = m.waiting || []).push(fn); }
  function load(m) {
    if (m.frame) return;
    var f = m.frame = document.createElement('iframe');
    f.title = m.name + ', ' + m.what.toLowerCase(); f.allow = 'autoplay; clipboard-write'; f.id = 'mc-' + m.id; f.setAttribute('role', 'tabpanel'); f.setAttribute('aria-labelledby', 'tab-' + m.id);
    f.addEventListener('load', function () {
      var a = apiOf(m); trouble(m, !a); if (!a) return;
      a.onOtherMachine = function (name, text) {
        var o = find(name); if (!o || o === m) return false;
        show(o); ready(o, function () { var b = apiOf(o); if (b.saves) b.saves.importText(text); });
        return true;
      };
      (m.waiting || []).splice(0).forEach(function (fn) { fn(); });
    });
    f.src = '../app/solo/' + m.page + '?embed=1';
    stage.appendChild(f);
  }
  // a machine whose files did not all arrive (a dropped connection): say so and offer another try, not an empty window
  function trouble(m, yes) {
    if (!yes) { if (m.note) { m.note.remove(); m.note = null; } return; }
    if (m.note) return;
    var n = m.note = document.createElement('p'), b = document.createElement('button');
    n.className = 'mc-trouble'; n.setAttribute('role', 'alert'); n.textContent = 'The ' + m.name + ' did not load completely. '; n.hidden = m !== cur;
    b.type = 'button'; b.textContent = 'Load it again';
    b.addEventListener('click', function () { trouble(m, false); m.frame.contentWindow.location.reload(); });
    n.appendChild(b); stage.appendChild(n);
  }
  function show(m, o) {
    if (!m || m === cur) return;
    var was = cur, play = was ? playing(was) : false;
    cur = m;
    if (was) { rest(was); was.frame.hidden = true; }
    load(m); m.frame.hidden = false;
    LIST.forEach(function (x) { if (x.note) x.note.hidden = x !== m; x.tab.setAttribute('aria-selected', x === m ? 'true' : 'false'); x.tab.tabIndex = x === m ? 0 : -1; });
    document.title = m.name + ' \u00b7 ReCut machines';
    put(LAST, m.id);
    if (location.hash !== '#' + m.id) { try { history.replaceState(null, '', '#' + m.id); } catch (e) { /* ignore */ } }
    ready(m, function () { if (m !== cur) return; wake(m, play); if (o && o.focus) { try { m.frame.contentWindow.focus(); } catch (e) { /* ignore */ } } });
  }

  LIST.forEach(function (m, i) {
    var b = m.tab = document.createElement('button');
    b.type = 'button'; b.className = 'mc-tab'; b.id = 'tab-' + m.id; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'mc-' + m.id); b.setAttribute('aria-label', m.name + ', ' + m.what.toLowerCase());
    var n = document.createElement('b'), rc = document.createElement('i'), w = document.createElement('span');
    rc.textContent = 'RC-'; n.appendChild(rc); n.appendChild(document.createTextNode(m.name.slice(3))); w.textContent = m.what;
    b.appendChild(n); b.appendChild(w); tabs.appendChild(b);
    // a click with a pointer hands the keyboard to the machine (Space plays); the arrow keys stay on the bar
    b.addEventListener('click', function (e) { show(m, { focus: e.detail > 0 }); });
    b.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0, j = e.key === 'Home' ? 0 : e.key === 'End' ? LIST.length - 1 : d ? (i + d + LIST.length) % LIST.length : -1;
      if (j < 0) return; e.preventDefault(); LIST[j].tab.focus(); show(LIST[j]);
    });
  });
  window.addEventListener('hashchange', function () { show(find(location.hash)); });
  window.Machines = { list: LIST, show: function (id) { show(find(id)); }, current: function () { return cur && cur.id; }, api: function (id) { return apiOf(find(id) || cur); } };
  show(find(location.hash) || find(get(LAST)) || LIST[4]);
})();
