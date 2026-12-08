// =====================================================
// Logique du Puissance 4 : grille, victoire, ordinateur
// (aucun lien avec l'affichage)
// =====================================================
const Game = (() => {
  const ROWS = 6, COLS = 7;
  const EMPTY = 0, P1 = 1, P2 = 2;

  // Niveaux de difficulté :
  // - depth  : nombre de coups que l'ordinateur anticipe
  // - errors : probabilité de jouer un coup au hasard
  const LEVELS = {
    facile:    { depth: 1, errors: 0.4 },
    moyen:     { depth: 3, errors: 0.1 },
    difficile: { depth: 6, errors: 0 },
  };

  // On explore d'abord les colonnes centrales (meilleur élagage)
  const ORDER = [3, 2, 4, 1, 5, 0, 6];

  function createGrid() {
    return Array.from({ length: ROWS }, () => Array(COLS).fill(EMPTY));
  }

  function lowestRow(g, c) {
    for (let r = ROWS - 1; r >= 0; r--) if (g[r][c] === EMPTY) return r;
    return -1;
  }

  function isFull(g) {
    return g[0].every(v => v !== EMPTY);
  }

  // Renvoie la liste des cases alignées si le coup (r, c) gagne, sinon null
  function winningLine(g, r, c) {
    const p = g[r][c];
    const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
    for (const [dr, dc] of dirs) {
      const line = [[r, c]];
      for (const s of [1, -1]) {
        let rr = r + dr * s, cc = c + dc * s;
        while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && g[rr][cc] === p) {
          line.push([rr, cc]);
          rr += dr * s; cc += dc * s;
        }
      }
      if (line.length >= 4) return line;
    }
    return null;
  }

  // --- IA : minimax avec élagage alpha-bêta ---
  function scoreWindow(w, p) {
    const o = p === P1 ? P2 : P1;
    const mine = w.filter(v => v === p).length;
    const theirs = w.filter(v => v === o).length;
    const empty = w.filter(v => v === EMPTY).length;
    if (mine === 4) return 1000;
    if (mine === 3 && empty === 1) return 6;
    if (mine === 2 && empty === 2) return 2;
    if (theirs === 3 && empty === 1) return -5;
    return 0;
  }

  function evaluate(g, p) {
    let s = 0;
    for (let r = 0; r < ROWS; r++) if (g[r][3] === p) s += 3;
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        if (c + 3 < COLS) s += scoreWindow([g[r][c], g[r][c+1], g[r][c+2], g[r][c+3]], p);
        if (r + 3 < ROWS) s += scoreWindow([g[r][c], g[r+1][c], g[r+2][c], g[r+3][c]], p);
        if (r + 3 < ROWS && c + 3 < COLS) s += scoreWindow([g[r][c], g[r+1][c+1], g[r+2][c+2], g[r+3][c+3]], p);
        if (r + 3 < ROWS && c - 3 >= 0) s += scoreWindow([g[r][c], g[r+1][c-1], g[r+2][c-2], g[r+3][c-3]], p);
      }
    return s;
  }

  function minimax(g, depth, alpha, beta, maximizing, lastR, lastC) {
    if (lastR !== undefined && winningLine(g, lastR, lastC)) {
      return maximizing ? -100000 - depth : 100000 + depth;
    }
    const moves = ORDER.filter(c => g[0][c] === EMPTY);
    if (moves.length === 0) return 0;
    if (depth === 0) return evaluate(g, P2) - evaluate(g, P1);

    let best = maximizing ? -Infinity : Infinity;
    for (const c of moves) {
      const r = lowestRow(g, c);
      g[r][c] = maximizing ? P2 : P1;
      const s = minimax(g, depth - 1, alpha, beta, !maximizing, r, c);
      g[r][c] = EMPTY;
      if (maximizing) { best = Math.max(best, s); alpha = Math.max(alpha, best); }
      else            { best = Math.min(best, s); beta = Math.min(beta, best); }
      if (alpha >= beta) break;
    }
    return best;
  }

  function bestMove(grid, level) {
    const { depth, errors } = LEVELS[level];
    const valid = ORDER.filter(c => grid[0][c] === EMPTY);
    if (Math.random() < errors) {
      return valid[Math.floor(Math.random() * valid.length)];
    }
    const g = grid.map(row => row.slice());
    let bestScore = -Infinity, choices = [];
    for (const c of valid) {
      const r = lowestRow(g, c);
      g[r][c] = P2;
      const s = minimax(g, depth - 1, -Infinity, Infinity, false, r, c);
      g[r][c] = EMPTY;
      if (s > bestScore) { bestScore = s; choices = [c]; }
      else if (s === bestScore) choices.push(c);
    }
    return choices[Math.floor(Math.random() * choices.length)];
  }

  return { ROWS, COLS, EMPTY, P1, P2, createGrid, lowestRow, isFull, winningLine, bestMove };
})();
