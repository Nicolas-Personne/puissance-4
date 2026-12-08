// =====================================================
// Sound design — tous les sons sont synthétisés en direct
// avec la Web Audio API (aucun fichier audio)
//  - ambiance : vent dans les arbres, rivière, oiseaux, hibou
//  - jeu : jeton glissé dans la fente, impacts et rebonds,
//          survol des colonnes, victoire, défaite, match nul
// =====================================================
const Sound = (() => {
  let ctx = null;
  let master, ambBus, sfxBus, noiseBuf;
  let muted = false;
  let started = false;
  let musicBus, reverb;

  // Mixeur : niveaux de 0 à 100 (70 = niveau de référence de AMB_VOL / MUSIC_VOL)
  const AMB_VOL = 0.7, MUSIC_VOL = 0.55, REF_LEVEL = 70;
  // Réglage par défaut : forêt 40 %, musique 80 %
  const levels = { forest: 40, music: 80 };
  // Courbe « au carré » : le curseur réagit de façon plus naturelle à l'oreille
  const levelGain = (base, v) => base * Math.pow(v / REF_LEVEL, 2);

  try {
    muted = localStorage.getItem("p4-muted") === "1";
    for (const ch of ["forest", "music"]) {
      const v = localStorage.getItem("p4-vol-" + ch);
      if (v !== null && !isNaN(+v)) levels[ch] = Math.max(0, Math.min(100, +v));
    }
  } catch (e) {}

  const rnd = (a, b) => a + Math.random() * (b - a);
  const now = () => ctx.currentTime;

  // ---------- Démarrage (les navigateurs exigent un geste de l'utilisateur) ----------
  function unlock() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      comp.connect(ctx.destination);

      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.9;
      master.connect(comp);

      ambBus = ctx.createGain(); ambBus.gain.value = levelGain(AMB_VOL, levels.forest); ambBus.connect(master);
      sfxBus = ctx.createGain(); sfxBus.gain.value = 1;    sfxBus.connect(master);
      musicBus = ctx.createGain(); musicBus.gain.value = 0; musicBus.connect(master);

      noiseBuf = makeNoise(3);
    }
    if (ctx.state === "suspended") ctx.resume();
    if (!started) { started = true; startAmbience(); startMusic(); }
  }

  function makeNoise(seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function noiseSource(loop = false) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = loop;
    if (!loop) src.loopStart = 0;
    return src;
  }

  // Oscillateur lent (LFO) qui fait varier un paramètre audio
  function lfo(param, rate, depth) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = rate;
    g.gain.value = depth;
    o.connect(g).connect(param);
    o.start();
  }

  function panner(value) {
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) p.pan.value = Math.max(-1, Math.min(1, value));
    return p;
  }

  // Branche une chaîne de nœuds (en ignorant les nuls) et renvoie le dernier
  function chain(...nodes) {
    const list = nodes.filter(Boolean);
    for (let i = 0; i < list.length - 1; i++) list[i].connect(list[i + 1]);
    return list[list.length - 1];
  }

  // ---------- Ambiance ----------
  function startAmbience() {
    // Vent dans les feuillages : bruit filtré grave, qui monte et redescend lentement
    {
      const src = noiseSource(true);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass"; lp.frequency.value = 500; lp.Q.value = 0.5;
      const g = ctx.createGain(); g.gain.value = 0.13;
      chain(src, lp, g, ambBus);
      lfo(lp.frequency, 0.06, 260);
      lfo(g.gain, 0.09, 0.06);
      src.start(0, rnd(0, 2));
    }
    // Feuilles qui bruissent : bruit aigu très léger
    {
      const src = noiseSource(true);
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass"; hp.frequency.value = 4500;
      const g = ctx.createGain(); g.gain.value = 0.012;
      chain(src, hp, g, ambBus);
      lfo(g.gain, 0.13, 0.009);
      src.start(0, rnd(0, 2));
    }
    // Rivière : deux bandes de bruit modulées rapidement pour l'effet de clapotis
    for (const [f, q, vol, r1, r2] of [[700, 0.7, 0.028, 2.3, 3.7], [2200, 1.6, 0.012, 5.1, 7.3]]) {
      const src = noiseSource(true);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.frequency.value = f; bp.Q.value = q;
      const g = ctx.createGain(); g.gain.value = vol;
      chain(src, bp, g, ambBus);
      lfo(g.gain, r1, vol * 0.35);
      lfo(g.gain, r2, vol * 0.25);
      lfo(bp.frequency, 0.4, f * 0.15);
      src.start(0, rnd(0, 2));
    }
    scheduleBird();
    scheduleOwl();
  }

  // Oiseau : une petite série de pépiements à une position stéréo aléatoire
  function bird() {
    const t0 = now() + 0.05;
    const pan = panner(rnd(-0.9, 0.9));
    const out = ctx.createGain(); out.gain.value = rnd(0.025, 0.05);
    chain(out, pan, ambBus);
    const base = rnd(2600, 4200);
    const notes = Math.floor(rnd(2, 6));
    for (let i = 0; i < notes; i++) {
      const t = t0 + i * rnd(0.09, 0.16);
      const o = ctx.createOscillator();
      o.type = "sine";
      const f = base * rnd(0.9, 1.15);
      o.frequency.setValueAtTime(f * 0.8, t);
      o.frequency.exponentialRampToValueAtTime(f * 1.25, t + 0.03);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.07);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(1, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      chain(o, g, out);
      o.start(t); o.stop(t + 0.1);
    }
  }
  function scheduleBird() {
    setTimeout(() => { if (ctx) bird(); scheduleBird(); }, rnd(3500, 11000));
  }

  // Hibou lointain : deux « hou » graves et feutrés
  function owl() {
    const t0 = now() + 0.05;
    const pan = panner(rnd(-0.8, 0.8));
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = 900;
    const out = ctx.createGain(); out.gain.value = 0.05;
    chain(lp, out, pan, ambBus);
    [[0, 0.35], [0.55, 0.7]].forEach(([dt, len]) => {
      const t = t0 + dt;
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.setValueAtTime(390, t);
      o.frequency.linearRampToValueAtTime(350, t + len);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(1, t + 0.08);
      g.gain.setValueAtTime(1, t + len - 0.12);
      g.gain.linearRampToValueAtTime(0, t + len);
      chain(o, g, lp);
      o.start(t); o.stop(t + len + 0.05);
    });
  }
  function scheduleOwl() {
    setTimeout(() => { if (ctx) owl(); scheduleOwl(); }, rnd(18000, 40000));
  }

  // ---------- Musique : nappe de synthé apaisante ----------
  // Accords lents en ré majeur, sons de « saw » désaccordés et filtrés,
  // longue réverbération, et quelques notes de clochette par-dessus.
  const CHORDS = [
    [50, 57, 61, 64, 66],   // Ré maj9
    [47, 54, 57, 61, 62],   // Si m9
    [43, 50, 54, 59, 61],   // Sol maj7(#11)
    [45, 52, 59, 61, 64],   // La sus2
  ];
  const CHORD_LEN = 9;      // secondes par accord
  const BELLS = [74, 76, 78, 81, 83, 86];  // pentatonique de ré, octave haute
  const midi = n => 440 * Math.pow(2, (n - 69) / 12);
  let chordIndex = 0, nextChordAt = 0;

  // Réverbération : réponse impulsionnelle synthétique (bruit qui s'éteint en 5 s)
  function makeReverb(seconds = 5) {
    const conv = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    conv.buffer = buf;
    return conv;
  }

  function startMusic() {
    reverb = makeReverb();
    const wet = ctx.createGain(); wet.gain.value = 0.9;
    reverb.connect(wet).connect(musicBus);
    musicBus.gain.setValueAtTime(0, now());
    musicBus.gain.linearRampToValueAtTime(levelGain(MUSIC_VOL, levels.music), now() + 6); // entrée en fondu
    nextChordAt = now() + 0.2;
    musicTick();
    scheduleBell();
  }

  // Planifie les accords un peu à l'avance
  function musicTick() {
    while (nextChordAt < now() + 2) {
      padChord(CHORDS[chordIndex % CHORDS.length], nextChordAt);
      chordIndex++;
      nextChordAt += CHORD_LEN;
    }
    setTimeout(musicTick, 1000);
  }

  function padChord(notes, t) {
    const attack = 3.5, release = 4.5, hold = CHORD_LEN - attack + 1;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(1, t + attack);
    env.gain.setValueAtTime(1, t + attack + hold);
    env.gain.linearRampToValueAtTime(0, t + attack + hold + release);

    // Filtre passe-bas qui « respire » lentement
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.Q.value = 0.6;
    lp.frequency.setValueAtTime(650, t);
    lp.frequency.linearRampToValueAtTime(1300, t + attack + 2);
    lp.frequency.linearRampToValueAtTime(700, t + attack + hold + release);

    const dry = ctx.createGain(); dry.gain.value = 0.35;
    chain(env, lp);
    lp.connect(dry).connect(musicBus);
    lp.connect(reverb);

    const end = t + attack + hold + release + 0.1;
    notes.forEach((n, i) => {
      const vol = i === 0 ? 0.06 : 0.04;   // basse un peu plus présente
      for (const detune of [-8, 7]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = midi(n);
        o.detune.value = detune;
        const g = ctx.createGain(); g.gain.value = vol;
        const pan = panner((i % 2 ? 1 : -1) * 0.35 * (detune > 0 ? 1 : -1));
        chain(o, g, pan, env);
        o.start(t); o.stop(end);
      }
    });
    // Sous-basse douce
    const sub = ctx.createOscillator();
    sub.type = "sine"; sub.frequency.value = midi(notes[0] - 12);
    const sg = ctx.createGain(); sg.gain.value = 0.08;
    chain(sub, sg, env);
    sub.start(t); sub.stop(end);
  }

  // Notes de clochette éparses, noyées dans la réverbération
  function bell() {
    const t = now() + 0.05;
    const f = midi(BELLS[Math.floor(Math.random() * BELLS.length)]);
    const pan = panner(rnd(-0.6, 0.6));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 3);
    for (const [mult, type] of [[1, "sine"], [2.01, "sine"], [3, "triangle"]]) {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = f * mult;
      const og = ctx.createGain(); og.gain.value = mult === 1 ? 1 : 0.2;
      chain(o, og, g);
      o.start(t); o.stop(t + 3.1);
    }
    chain(g, pan);
    (pan || g).connect(reverb);
    const dry = ctx.createGain(); dry.gain.value = 0.4;
    (pan || g).connect(dry).connect(musicBus);
  }
  function scheduleBell() {
    setTimeout(() => { if (levels.music > 0 && !muted) bell(); scheduleBell(); }, rnd(2500, 7000));
  }

  // Réglage du mixeur : channel = "forest" ou "music", value = 0 à 100
  function setVolume(channel, value) {
    levels[channel] = value;
    try { localStorage.setItem("p4-vol-" + channel, String(value)); } catch (e) {}
    if (!ctx) return;
    const bus = channel === "forest" ? ambBus : musicBus;
    const base = channel === "forest" ? AMB_VOL : MUSIC_VOL;
    if (!bus) return;
    bus.gain.cancelScheduledValues(now());
    bus.gain.setTargetAtTime(levelGain(base, value), now(), 0.08);
  }
  const getVolume = channel => levels[channel];

  // ---------- Effets du jeu ----------
  // Petit bruit filtré bref (clic, frottement…)
  function burst({ t = now(), dur = 0.03, type = "bandpass", freq = 2500, q = 1, vol = 0.3, pan = 0 }) {
    const src = noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    chain(src, f, g, panner(pan), sfxBus);
    src.start(t, rnd(0, 2), dur + 0.02);
  }

  // Note brève avec attaque nette et décroissance (son « plastique » ou « cloche »)
  function tone({ t = now(), freq = 440, type = "sine", dur = 0.2, vol = 0.2, pan = 0, dest = sfxBus }) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    chain(o, g, panner(pan), dest);
    o.start(t); o.stop(t + dur + 0.02);
  }

  const colPan = col => (col - 3) / 4;

  // Jeton glissé dans la fente
  function slot(col) {
    if (!ready()) return;
    const pan = colPan(col), t = now();
    burst({ t, dur: 0.06, type: "highpass", freq: 3000, vol: 0.12, pan });
    burst({ t: t + 0.05, dur: 0.12, type: "bandpass", freq: 1800, q: 0.7, vol: 0.06, pan });
  }

  // Impact du jeton (strength = vitesse au moment du choc)
  function impact(col, strength) {
    if (!ready()) return;
    const k = Math.min(1, strength / 16);
    const pan = colPan(col), t = now();
    burst({ t, dur: 0.035, freq: 2400, q: 1.4, vol: 0.45 * k, pan });
    const f = rnd(480, 560);
    tone({ t, freq: f, type: "triangle", dur: 0.09, vol: 0.22 * k, pan });
    tone({ t, freq: f * 1.62, type: "sine", dur: 0.06, vol: 0.1 * k, pan });
    tone({ t, freq: 140, type: "sine", dur: 0.12, vol: 0.18 * k, pan }); // un peu de corps
  }

  // Survol d'une nouvelle colonne
  function hover(col) {
    if (!ready()) return;
    tone({ freq: 1500 + col * 60, type: "sine", dur: 0.035, vol: 0.025, pan: colPan(col) });
  }

  // Clic sur un bouton de l'interface
  function ui() {
    if (!ready()) return;
    burst({ dur: 0.02, freq: 3200, q: 2, vol: 0.12 });
    tone({ freq: 880, type: "sine", dur: 0.05, vol: 0.05 });
  }

  // Nouvelle partie : souffle qui monte
  function newGame() {
    if (!ready()) return;
    const t = now();
    const src = noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(3000, t + 0.45);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.2);
    g.gain.linearRampToValueAtTime(0, t + 0.5);
    chain(src, bp, g, sfxBus);
    src.start(t, 0, 0.55);
  }

  // Écho doux pour les jingles
  function echo() {
    const d = ctx.createDelay(1);
    d.delayTime.value = 0.23;
    const fb = ctx.createGain(); fb.gain.value = 0.35;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3500;
    const out = ctx.createGain(); out.gain.value = 0.5;
    d.connect(lp).connect(fb).connect(d);
    lp.connect(out).connect(sfxBus);
    const input = ctx.createGain();
    input.connect(sfxBus);
    input.connect(d);
    return input;
  }

  // Victoire : arpège de cloches qui monte, avec écho
  function win() {
    if (!ready()) return;
    const t0 = now() + 0.05, bus = echo();
    [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((f, i) => {
      const t = t0 + i * 0.09;
      tone({ t, freq: f, type: "triangle", dur: 1.2, vol: 0.12, dest: bus });
      tone({ t, freq: f * 2, type: "sine", dur: 0.6, vol: 0.05, dest: bus });
    });
    tone({ t: t0 + 0.55, freq: 1046.5, type: "sine", dur: 1.8, vol: 0.08, dest: bus });
    tone({ t: t0 + 0.55, freq: 1318.5, type: "sine", dur: 1.8, vol: 0.06, dest: bus });
  }

  // Envol de feuilles : léger souffle de brise puis bruissement doux qui s'éteint
  function leaves() {
    if (!ready()) return;
    const t = now();
    // Souffle de l'explosion
    const src = noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(900, t);
    bp.frequency.exponentialRampToValueAtTime(2200, t + 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.35);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.4);
    chain(src, bp, g, sfxBus);
    src.start(t, rnd(0, 1), 1.5);
    // Bruissement des feuilles qui retombent (frémissement rapide)
    const src2 = noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = "bandpass"; hp.frequency.value = 4200; hp.Q.value = 0.5;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0, t);
    g2.gain.linearRampToValueAtTime(0.035, t + 0.6);
    g2.gain.linearRampToValueAtTime(0.02, t + 1.6);
    g2.gain.linearRampToValueAtTime(0, t + 2.9);
    const flutter = ctx.createGain(); flutter.gain.value = 0.6;
    const o = ctx.createOscillator(); o.frequency.value = 11;
    const od = ctx.createGain(); od.gain.value = 0.25;
    o.connect(od).connect(flutter.gain);
    chain(src2, hp, g2, flutter, sfxBus);
    src2.start(t, rnd(0, 1), 3.3); o.start(t); o.stop(t + 3.3);
  }

  // Défaite contre l'ordinateur : trois notes qui descendent
  function lose() {
    if (!ready()) return;
    const t0 = now() + 0.05, bus = echo();
    [392, 311.13, 261.63].forEach((f, i) => {
      tone({ t: t0 + i * 0.22, freq: f, type: "triangle", dur: 0.7, vol: 0.13, dest: bus });
    });
  }

  // Match nul : deux notes neutres
  function draw() {
    if (!ready()) return;
    const t0 = now() + 0.05, bus = echo();
    tone({ t: t0, freq: 440, type: "triangle", dur: 0.5, vol: 0.12, dest: bus });
    tone({ t: t0 + 0.2, freq: 440, type: "triangle", dur: 0.7, vol: 0.1, dest: bus });
  }

  function ready() { return ctx && ctx.state === "running"; }

  // ---------- Couper / remettre le son ----------
  function setMuted(m) {
    muted = m;
    try { localStorage.setItem("p4-muted", m ? "1" : "0"); } catch (e) {}
    if (ctx) master.gain.setTargetAtTime(m ? 0 : 0.9, now(), 0.05);
  }
  const isMuted = () => muted;

  return { unlock, slot, impact, hover, ui, newGame, win, lose, draw, leaves, setMuted, isMuted, setVolume, getVolume };
})();
