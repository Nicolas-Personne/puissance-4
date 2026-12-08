// =====================================================
// Déroulement de la partie et interface (boutons, score…)
// =====================================================
(() => {
  const { EMPTY, P1, P2, COLS } = Game;

  let grid, current, gameOver, busy;
  let vsAI = false;
  let level = "moyen";
  let hoverCol = null;
  let gameId = 0;         // sert à ignorer les animations d'une partie abandonnée
  let starter = P1;
  const scores = { 1: 0, 2: 0 };

  const stage = document.getElementById("stage");
  const statusEl = document.getElementById("status");

  const ok = Scene3D.init(stage, {
    onHover: c => setHover(c),
    onClick: c => humanPlay(c),
    onImpact: (c, strength) => Sound.impact(c, strength),
  });
  if (!ok) {
    stage.innerHTML = '<p class="no-webgl">Ton navigateur ne prend pas en charge WebGL : impossible d\'afficher le plateau en 3D.</p>';
    return;
  }

  const other = p => (p === P1 ? P2 : P1);

  function name(p) {
    if (vsAI) return p === P1 ? "Toi" : "L'ordinateur";
    return p === P1 ? "Rouge" : "Jaune";
  }

  function canHumanPlay() {
    return !gameOver && !busy && !(vsAI && current === P2);
  }

  function setHover(c) {
    if (c !== null && c !== hoverCol && canHumanPlay()) Sound.hover(c);
    hoverCol = c;
    refreshGhost();
  }

  function refreshGhost() {
    const show = canHumanPlay() && hoverCol !== null && grid[0][hoverCol] === EMPTY;
    Scene3D.setGhost(show ? hoverCol : null, current);
  }

  function reset() {
    gameId++;
    grid = Game.createGrid();
    current = starter;
    starter = other(starter); // alterne qui commence
    gameOver = false;
    busy = false;
    Scene3D.clear();
    Sound.newGame();
    updateUI();
    if (vsAI && current === P2) aiTurn();
  }

  function updateUI() {
    document.getElementById("name1").textContent = name(P1);
    document.getElementById("name2").textContent = name(P2);
    document.getElementById("score1").textContent = scores[1];
    document.getElementById("score2").textContent = scores[2];
    document.getElementById("p1").classList.toggle("current", !gameOver && current === P1);
    document.getElementById("p2").classList.toggle("current", !gameOver && current === P2);
    if (!gameOver) {
      statusEl.textContent = vsAI
        ? (current === P1 ? "À toi de jouer" : "L'ordinateur réfléchit…")
        : `Au tour de ${name(current)}`;
    }
    refreshGhost();
  }

  function humanPlay(c) {
    if (canHumanPlay()) play(c);
  }

  async function play(c) {
    const r = Game.lowestRow(grid, c);
    if (r < 0) return;
    const id = gameId;
    grid[r][c] = current;
    busy = true;
    Sound.slot(c);
    refreshGhost();

    await Scene3D.dropDisc(r, c, current);
    if (id !== gameId) return; // la partie a été relancée pendant la chute
    busy = false;

    const line = Game.winningLine(grid, r, c);
    if (line) {
      gameOver = true;
      scores[current]++;
      Scene3D.highlight(line);
      if (vsAI && current === P2) {
        Sound.lose();
      } else {
        Sound.win();
        Scene3D.celebrate(line, current);   // explosion de feuilles
        Sound.leaves();
      }
      statusEl.textContent = vsAI
        ? (current === P1 ? "Bravo, tu as gagné ! 🎉" : "L'ordinateur gagne…")
        : `${name(current)} gagne ! 🎉`;
    } else if (Game.isFull(grid)) {
      gameOver = true;
      statusEl.textContent = "Match nul !";
      Sound.draw();
    } else {
      current = other(current);
    }
    updateUI();
    if (!gameOver && vsAI && current === P2) aiTurn();
  }

  function aiTurn() {
    busy = true;
    refreshGhost();
    const id = gameId;
    setTimeout(() => {
      if (id !== gameId) return;
      const c = Game.bestMove(grid, level);
      busy = false;
      play(c);
    }, 400);
  }

  // ---------- Boutons ----------
  const btn2p = document.getElementById("mode-2p");
  const btnAI = document.getElementById("mode-ai");
  const difficultyEl = document.getElementById("difficulty");

  function setMode(ai) {
    if (vsAI === ai) return;
    vsAI = ai;
    btn2p.classList.toggle("active", !ai);
    btnAI.classList.toggle("active", ai);
    difficultyEl.hidden = !ai;
    scores[1] = scores[2] = 0;
    starter = P1;
    reset();
  }
  btn2p.addEventListener("click", () => setMode(false));
  btnAI.addEventListener("click", () => setMode(true));
  document.getElementById("restart").addEventListener("click", reset);
  document.getElementById("reset-view").addEventListener("click", Scene3D.resetView);

  difficultyEl.querySelectorAll("button").forEach(btn => {
    btn.addEventListener("click", () => {
      if (btn.dataset.level === level) return;
      level = btn.dataset.level;
      difficultyEl.querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn));
      scores[1] = scores[2] = 0;
      starter = P1;
      reset();
    });
  });

  // ---------- Son ----------
  // Le navigateur n'autorise le son qu'après un premier geste (clic, touche…)
  ["pointerdown", "keydown"].forEach(ev => document.addEventListener(ev, Sound.unlock));

  const soundBtn = document.getElementById("sound-btn");
  function updateSoundBtn() {
    soundBtn.textContent = Sound.isMuted() ? "🔇 Son coupé" : "🔊 Son";
    soundBtn.classList.toggle("active", Sound.isMuted());
  }
  soundBtn.addEventListener("click", () => { Sound.setMuted(!Sound.isMuted()); updateSoundBtn(); });
  updateSoundBtn();

  // Mixeur : volume de la forêt et de la musique
  const mixer = document.getElementById("mixer");
  const mixerBtn = document.getElementById("mixer-btn");
  mixerBtn.addEventListener("click", () => {
    mixer.hidden = !mixer.hidden;
    mixerBtn.classList.toggle("active", !mixer.hidden);
  });
  for (const ch of ["forest", "music"]) {
    const input = document.getElementById(`vol-${ch}`);
    const out = document.getElementById(`vol-${ch}-val`);
    const show = () => { out.textContent = input.value + " %"; input.style.setProperty("--fill", input.value + "%"); };
    input.value = Sound.getVolume(ch);
    show();
    input.addEventListener("input", () => { Sound.setVolume(ch, +input.value); show(); });
  }

  // Petit clic sonore sur tous les boutons (sauf celui du son)
  document.querySelectorAll("button").forEach(b => {
    if (b !== soundBtn) b.addEventListener("click", () => Sound.ui());
  });

  // ---------- Clavier ----------
  document.addEventListener("keydown", e => {
    if (e.target.tagName === "INPUT") return; // les flèches servent alors aux curseurs du mixeur
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const step = e.key === "ArrowLeft" ? -1 : 1;
      setHover(((hoverCol === null ? 3 - step : hoverCol) + step + COLS) % COLS);
    } else if ((e.key === "Enter" || e.key === " ") && e.target.tagName !== "BUTTON") {
      e.preventDefault();
      if (gameOver) reset();
      else if (hoverCol !== null) humanPlay(hoverCol);
    }
  });

  reset();
})();
