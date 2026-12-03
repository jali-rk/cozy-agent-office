/* Cozy Agent Office music: calm lo-fi made live in the browser (Web Audio, no audio files, nothing to license),
   rain and fireplace ambience, and your own music from a folder. Settings are kept in localStorage. */
'use strict';
(() => {
  const KEY = 'agentOffice.music';
  const st = Object.assign({ on: false, source: 'lofi', vol: 0.55, amb: 0.45, rain: false, fire: false }, safeJSON(localStorage.getItem(KEY)));
  function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };

  let ac = null, musicBus, ambBus, noiseBuf, lofi = null, rain = null, fire = null;
  let audioEl = null, files = [], folder = '', fileIdx = 0, nowText = '';

  // ---------- audio basics ----------
  function audio() {
    if (ac) return ac;
    ac = new (window.AudioContext || window.webkitAudioContext)();
    musicBus = ac.createGain(); ambBus = ac.createGain();
    musicBus.gain.value = 0; ambBus.gain.value = st.amb;
    musicBus.connect(ac.destination); ambBus.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return ac;
  }
  function applyVolumes() {
    if (ac) {
      musicBus.gain.setTargetAtTime(st.on && st.source === 'lofi' ? st.vol * 0.9 : 0, ac.currentTime, 0.4);
      ambBus.gain.setTargetAtTime(st.amb, ac.currentTime, 0.3);
    }
    if (audioEl) audioEl.volume = Math.min(1, st.vol);
  }
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function noise(t, dur, filters, gain, peak, decay, dest) {
    const src = ac.createBufferSource(); src.buffer = noiseBuf;
    src.loop = dur > 3.9; src.playbackRate.value = 0.9 + Math.random() * 0.2;
    let node = src;
    for (const [type, f, q] of filters) { const bq = ac.createBiquadFilter(); bq.type = type; bq.frequency.value = f; if (q) bq.Q.value = q; node.connect(bq); node = bq; }
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    node.connect(g); g.connect(dest || gain);
    src.start(t, Math.random() * 3); src.stop(t + Math.max(dur, decay) + 0.05);
  }
  function impulse(seconds) {
    const len = ac.sampleRate * seconds, buf = ac.createBuffer(2, len, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    return buf;
  }

  // ---------- lo-fi generator ----------
  const CHORD = { maj7: [0, 4, 7, 11, 14], m7: [0, 3, 7, 10, 14], dom7: [0, 4, 7, 10, 14], m9: [0, 3, 7, 10, 14, 17], sus: [0, 5, 7, 10, 14] };
  const PROGS = [
    [[2, 'm7'], [7, 'dom7'], [0, 'maj7'], [9, 'm7']],
    [[0, 'maj7'], [9, 'm7'], [2, 'm9'], [7, 'sus']],
    [[5, 'maj7'], [4, 'm7'], [2, 'm7'], [0, 'maj7']],
    [[9, 'm9'], [5, 'maj7'], [0, 'maj7'], [7, 'sus']],
    [[0, 'maj7'], [4, 'm7'], [5, 'maj7'], [7, 'dom7']],
    [[2, 'm9'], [5, 'maj7'], [9, 'm7'], [7, 'sus']],
  ];
  const PENTA = [0, 2, 4, 7, 9];
  function Lofi() {
    const out = ac.createGain(); out.gain.value = 0.0001;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; lp.Q.value = 0.4;
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 3;
    const verb = ac.createConvolver(); verb.buffer = impulse(2.6);
    const wet = ac.createGain(); wet.gain.value = 0.3;
    const bus = ac.createGain();
    bus.connect(lp); bus.connect(verb); verb.connect(wet); wet.connect(lp);
    lp.connect(comp); comp.connect(out); out.connect(musicBus);
    out.gain.exponentialRampToValueAtTime(1, ac.currentTime + 3);
    // tape wobble: a slow wander in pitch on the piano
    const wob = ac.createOscillator(); wob.frequency.value = 0.4; const wobG = ac.createGain(); wobG.gain.value = 7;
    wob.connect(wobG); wob.start();
    // vinyl hiss
    const hiss = ac.createBufferSource(); hiss.buffer = noiseBuf; hiss.loop = true;
    const hf = ac.createBiquadFilter(); hf.type = 'bandpass'; hf.frequency.value = 3500; hf.Q.value = 0.5;
    const hg = ac.createGain(); hg.gain.value = 0.012;
    hiss.connect(hf); hf.connect(hg); hg.connect(out); hiss.start();

    let song, bar = 0, step = 0, next = ac.currentTime + 0.15;
    function newSong() {
      const bpm = 68 + Math.floor(Math.random() * 10);
      song = { root: 48 + Math.floor(Math.random() * 6), prog: PROGS[Math.floor(Math.random() * PROGS.length)], six: 60 / bpm / 4, swing: 0.28 + Math.random() * 0.12, bars: 0 };
      bar = 0; step = 0;
      nowText = 'Lo-fi · made live · ' + ['C', 'C♯', 'D', 'E♭', 'E', 'F'][song.root - 48] + ' major · ' + bpm + ' bpm';
      updateUI();
    }
    function ep(m, t, dur, vel) {
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vel, t + 0.025);
      g.gain.exponentialRampToValueAtTime(vel * 0.45, t + 0.6);
      g.gain.setValueAtTime(vel * 0.45, t + dur);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.8);
      for (const [type, mul, lvl] of [['sine', 1, 1], ['triangle', 2, 0.12], ['sine', 3.01, 0.04]]) {
        const o = ac.createOscillator(); o.type = type; o.frequency.value = mtof(m) * mul;
        wobG.connect(o.detune);
        const og = ac.createGain(); og.gain.value = lvl;
        o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 0.9);
      }
      g.connect(bus);
    }
    function bass(m, t, dur) {
      const o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = mtof(m);
      const o2 = ac.createOscillator(); o2.type = 'triangle'; o2.frequency.value = mtof(m);
      const g = ac.createGain(), g2 = ac.createGain(); g2.gain.value = 0.15;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.26, t + 0.02);
      g.gain.setValueAtTime(0.22, t + dur); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.15);
      o.connect(g); o2.connect(g2); g2.connect(g); g.connect(lp);
      o.start(t); o2.start(t); o.stop(t + dur + 0.2); o2.stop(t + dur + 0.2);
    }
    function kick(t, v) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.55 * v, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g); g.connect(lp); o.start(t); o.stop(t + 0.4);
    }
    const snare = (t, v) => { noise(t, 0.2, [['bandpass', 1700, 0.8]], null, 0.16 * v, 0.2, bus); };
    const hat = (t, v) => { noise(t, 0.06, [['highpass', 7500]], null, 0.035 * v, 0.045, lp); };
    function bell(m, t) {
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      for (const [mul, lvl] of [[1, 1], [2, 0.2]]) { const o = ac.createOscillator(); o.frequency.value = mtof(m) * mul; const og = ac.createGain(); og.gain.value = lvl; o.connect(og); og.connect(g); o.start(t); o.stop(t + 1.7); }
      g.connect(bus);
    }
    function crackle(t) { if (Math.random() < 0.18) noise(t, 0.01, [['highpass', 2000]], null, 0.02 + Math.random() * 0.03, 0.008, out); }

    function scheduleStep(t) {
      const s = step % 16;
      const time = t + (s % 4 === 2 ? song.six * song.swing : 0);
      const [deg, q] = song.prog[bar % song.prog.length];
      const root = song.root + deg;
      const tones = CHORD[q];
      const intro = song.bars < 4, breakdown = song.bars % 16 >= 12 && song.bars % 32 >= 28;
      if (s === 0) {
        // piano chord, voiced around middle C, softly strummed
        const voice = tones.slice(1).map((x) => root + 12 + x).map((m) => (m > 76 ? m - 12 : m));
        voice.forEach((m, i) => ep(m, time + i * 0.018 + Math.random() * 0.01, song.six * 12, 0.055));
        if (!intro) bass(root - 12, time, song.six * 6);
      }
      if (s === 10 && Math.random() < 0.55) {
        const m = root + 12 + tones[1 + Math.floor(Math.random() * 3)];
        ep(m > 76 ? m - 12 : m, time, song.six * 4, 0.035);
      }
      if (s === 10 && !intro) bass(root - 12 + (Math.random() < 0.5 ? 7 : 0), time, song.six * 4);
      if (!intro && !breakdown) {
        if (s === 0 || (s === 10 && Math.random() < 0.7) || (s === 7 && Math.random() < 0.25)) kick(time, s === 0 ? 1 : 0.75);
        if (s === 4 || s === 12) snare(time, 0.9 + Math.random() * 0.2);
        if (s % 2 === 0) hat(time, s % 4 === 0 ? 1 : 0.6 + Math.random() * 0.3);
      }
      if (!intro && song.bars % 8 >= 4 && (s === 2 || s === 6 || s === 9 || s === 14) && Math.random() < 0.3) {
        bell(song.root + 24 + PENTA[Math.floor(Math.random() * PENTA.length)], time);
      }
      crackle(t);
      step++;
      if (step % 16 === 0) { bar++; song.bars++; if (song.bars >= 48) newSong(); }
    }
    newSong();
    const timer = setInterval(() => {
      if (ac.state !== 'running') return;
      if (next < ac.currentTime) next = ac.currentTime + 0.05;
      while (next < ac.currentTime + 0.3) { scheduleStep(next); next += song.six; }
    }, 60);
    return {
      skip() { newSong(); },
      stop() {
        clearInterval(timer);
        out.gain.cancelScheduledValues(ac.currentTime);
        out.gain.setTargetAtTime(0.0001, ac.currentTime, 0.4);
        setTimeout(() => { try { out.disconnect(); hiss.stop(); wob.stop(); } catch {} }, 2500);
      },
    };
  }

  // ---------- ambience ----------
  function Rain() {
    const out = ac.createGain(); out.gain.value = 0.0001; out.connect(ambBus);
    out.gain.setTargetAtTime(1, ac.currentTime, 1.2);
    const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200;
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 500;
    const g = ac.createGain(); g.gain.value = 0.16;
    src.connect(hp); hp.connect(lp); lp.connect(g); g.connect(out);
    const src2 = ac.createBufferSource(); src2.buffer = noiseBuf; src2.loop = true; src2.playbackRate.value = 0.5;
    const lp2 = ac.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 300;
    const g2 = ac.createGain(); g2.gain.value = 0.22;
    src2.connect(lp2); lp2.connect(g2); g2.connect(out);
    src.start(); src2.start();
    const timer = setInterval(() => {   // droplets on the window
      const t = ac.currentTime + 0.05;
      for (let k = 0; k < 4; k++) if (Math.random() < 0.6) noise(t + Math.random() * 0.12, 0.02, [['bandpass', 2000 + Math.random() * 4000, 4]], null, 0.03 + Math.random() * 0.05, 0.02 + Math.random() * 0.02, out);
    }, 120);
    return { stop() { clearInterval(timer); out.gain.setTargetAtTime(0.0001, ac.currentTime, 0.5); setTimeout(() => { try { src.stop(); src2.stop(); out.disconnect(); } catch {} }, 2500); } };
  }
  function Fire() {
    const out = ac.createGain(); out.gain.value = 0.0001; out.connect(ambBus);
    out.gain.setTargetAtTime(1, ac.currentTime, 1);
    const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const g = ac.createGain(); g.gain.value = 0.2;
    const lfo = ac.createOscillator(); lfo.frequency.value = 0.3; const lg = ac.createGain(); lg.gain.value = 0.07;
    lfo.connect(lg); lg.connect(g.gain); lfo.start();
    src.connect(lp); lp.connect(g); g.connect(out); src.start();
    const timer = setInterval(() => {   // pops and crackles, sometimes in little bursts
      const t = ac.currentTime + 0.05;
      const n = Math.random() < 0.12 ? 3 + Math.floor(Math.random() * 5) : Math.random() < 0.5 ? 1 : 0;
      for (let k = 0; k < n; k++) noise(t + Math.random() * 0.15, 0.01, [['highpass', 1200 + Math.random() * 2500]], null, 0.05 + Math.random() * 0.2, 0.004 + Math.random() * 0.01, out);
    }, 140);
    return { stop() { clearInterval(timer); out.gain.setTargetAtTime(0.0001, ac.currentTime, 0.5); setTimeout(() => { try { src.stop(); lfo.stop(); out.disconnect(); } catch {} }, 2500); } };
  }

  // ---------- your own music ----------
  async function loadFiles() {
    try {
      const r = await fetch('/api/music');
      const j = await r.json();
      files = j.files || []; folder = j.folder || '';
      for (let i = files.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [files[i], files[k]] = [files[k], files[i]]; }
    } catch { files = []; }
    updateUI();
  }
  function playFile() {
    if (!files.length) { nowText = 'No music files yet'; updateUI(); return; }
    if (!audioEl) { audioEl = new Audio(); audioEl.addEventListener('ended', () => { fileIdx = (fileIdx + 1) % files.length; playFile(); }); }
    const f = files[fileIdx % files.length];
    audioEl.src = '/music/' + encodeURIComponent(f);
    audioEl.volume = Math.min(1, st.vol);
    audioEl.play().catch(() => {});
    nowText = '♪ ' + f.replace(/\.[^.]+$/, '');
    updateUI();
  }

  // ---------- start / stop ----------
  function sync() {
    const wantSound = st.on || st.rain || st.fire;
    if (wantSound) { audio(); if (ac.state === 'suspended') ac.resume().catch(() => {}); }
    if (!ac) { updateUI(); return; }
    const lofiOn = st.on && st.source === 'lofi', fileOn = st.on && st.source === 'mine';
    if (lofiOn && !lofi) lofi = Lofi();
    if (!lofiOn && lofi) { lofi.stop(); lofi = null; }
    if (fileOn && (!audioEl || audioEl.paused)) playFile();
    if (!fileOn && audioEl) audioEl.pause();
    if (st.rain && !rain) rain = Rain(); if (!st.rain && rain) { rain.stop(); rain = null; }
    if (st.fire && !fire) fire = Fire(); if (!st.fire && fire) { fire.stop(); fire = null; }
    if (!st.on) nowText = '';
    applyVolumes(); save(); updateUI();
  }

  // ---------- panel ----------
  const btn = document.getElementById('btn-music');
  const box = document.getElementById('music');
  box.innerHTML = `
    <header><b>Music</b><button class="x" title="Close">×</button></header>
    <div class="m-row"><button class="m-play"></button><div class="m-now"></div><button class="m-next" title="Next song">⏭</button></div>
    <div class="m-seg"><button data-src="lofi">Lo-fi (made live)</button><button data-src="mine">My music</button></div>
    <label class="m-slider"><span>Music</span><input type="range" min="0" max="1" step="0.01" class="m-vol"></label>
    <h4>Ambience</h4>
    <div class="m-seg"><button data-amb="rain">🌧️ Rain</button><button data-amb="fire">🔥 Fireplace</button></div>
    <label class="m-slider"><span>Ambience</span><input type="range" min="0" max="1" step="0.01" class="m-amb"></label>
    <p class="m-hint"></p>`;
  const $ = (s) => box.querySelector(s);
  function updateUI() {
    $('.m-play').textContent = st.on ? '❚❚ Pause' : '▶ Play';
    $('.m-now').textContent = st.on ? (nowText || '…') : (st.source === 'lofi' ? 'Calm lo-fi, made live in your browser' : files.length + ' file' + (files.length === 1 ? '' : 's') + ' in your music folder');
    box.querySelectorAll('[data-src]').forEach((b) => b.classList.toggle('on', b.dataset.src === st.source));
    box.querySelector('[data-src="mine"]').textContent = 'My music' + (files.length ? ` (${files.length})` : '');
    box.querySelectorAll('[data-amb]').forEach((b) => b.classList.toggle('on', !!st[b.dataset.amb]));
    $('.m-vol').value = st.vol; $('.m-amb').value = st.amb;
    $('.m-hint').innerHTML = folder
      ? `My music plays audio files (MP3, M4A, OGG, WAV, FLAC) from <code>${folder.replace(/[&<>]/g, '')}</code>. Add files there, then reopen this panel.`
      : '';
    btn.textContent = st.on || st.rain || st.fire ? '♫ Playing' : '♫ Music';
    btn.classList.toggle('active', st.on || st.rain || st.fire);
  }
  btn.onclick = () => { box.hidden = !box.hidden; if (!box.hidden) loadFiles(); };
  $('.x').onclick = () => { box.hidden = true; };
  $('.m-play').onclick = () => { st.on = !st.on; sync(); };
  $('.m-next').onclick = () => {
    if (st.source === 'lofi') { if (lofi) lofi.skip(); else { st.on = true; sync(); } }
    else if (files.length) { fileIdx = (fileIdx + 1) % files.length; st.on = true; playFile(); sync(); }
  };
  box.querySelectorAll('[data-src]').forEach((b) => { b.onclick = () => { st.source = b.dataset.src; sync(); }; });
  box.querySelectorAll('[data-amb]').forEach((b) => { b.onclick = () => { st[b.dataset.amb] = !st[b.dataset.amb]; sync(); }; });
  $('.m-vol').oninput = (e) => { st.vol = +e.target.value; applyVolumes(); save(); };
  $('.m-amb').oninput = (e) => { st.amb = +e.target.value; applyVolumes(); save(); };
  // Browsers only allow sound after a click: if music was on last time, start again on the first click.
  if (st.on || st.rain || st.fire) window.addEventListener('pointerdown', () => sync(), { once: true });
  loadFiles();
  updateUI();
  window.agentOfficeMusic = () => ({ audio: ac ? ac.state : 'not started', lofi: !!lofi, rain: !!rain, fire: !!fire, now: nowText });
})();
