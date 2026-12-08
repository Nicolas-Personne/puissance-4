// =====================================================
// Rendu 3D du plateau avec WebGL (via Three.js)
// =====================================================
const Scene3D = (() => {
  const COLORS = { 1: 0xec3b2e, 2: 0xffc61a };
  const BOARD_COLOR = 0x2346d6;
  const BOARD_DARK = 0x1a33a3;
  const BG = 0xf3efe6;

  const DISC_R = 0.36;    // rayon d'un jeton
  const DISC_T = 0.32;    // épaisseur d'un jeton
  const HOLE_R = 0.44;    // rayon des trous (avant biseau)
  const GAP = 0.4;        // espace entre les deux plaques (où glissent les jetons)
  const DROP_Y = 7.6;     // hauteur d'où tombent les jetons
  const GRAVITY = 40;

  // Rayon de lumière : d'où il part, où il vise, et son ouverture
  const SHAFT = {
    from: new THREE.Vector3(8, 24, 4.5),
    to: new THREE.Vector3(0, 2.6, 0),
    angle: 0.29,
  };

  // Colonne / ligne de la grille -> position 3D
  const colX = c => c - 3;
  const rowY = r => 6 - r;

  let renderer, scene, camera, container, discGeo, ghost;
  let handlers = {};
  let discs = new Map();   // "r,c" -> mesh
  let falling = [];        // jetons en cours de chute
  let winners = [];        // jetons de la ligne gagnante
  let time = 0;

  // Caméra en orbite autour du plateau (valeurs cibles + valeurs lissées)
  const DEFAULT_VIEW = { yaw: -0.35, pitch: 0.22, dist: 18.5 };
  const cam = { yaw: -1.1, pitch: 0.6, dist: 22, ...prefix(DEFAULT_VIEW), fit: 1 };
  const target = new THREE.Vector3(0, 3.3, 0);

  const raycaster = new THREE.Raycaster();
  const boardPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const clock = new THREE.Clock();

  function prefix(v) { return { tYaw: v.yaw, tPitch: v.pitch, tDist: v.dist }; }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function webglAvailable() {
    try {
      const c = document.createElement("canvas");
      return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
    } catch (e) { return false; }
  }

  // ---------- Initialisation ----------
  function init(el, h) {
    container = el;
    handlers = h;
    if (!window.THREE || !webglAvailable()) return false;

    THREE.ColorManagement.legacyMode = false;
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();

    camera = new THREE.PerspectiveCamera(38, 1, 0.1, 400);

    buildLights();
    Forest.build(scene);   // décor : forêt, rivière, ciel (js/forest.js)
    buildBoard();
    buildDiscGeometry();
    buildGhost();
    buildButterflies();
    buildLeaves();
    bindEvents();

    resize();
    new ResizeObserver(resize).observe(container);
    renderer.setAnimationLoop(loop);
    return true;
  }

  function buildLights() {
    // Sous-bois : lumière ambiante très faible, un peu verte
    scene.add(new THREE.HemisphereLight(0x5f8a72, 0x0b120a, 0.35));

    // Lumière froide et diffuse venant de l'arrière, pour détacher les silhouettes
    const back = new THREE.DirectionalLight(0x8fb0d0, 0.3);
    back.position.set(-8, 10, -12);
    scene.add(back);

    // Le rayon de lumière qui tombe sur le plateau à travers les arbres
    const spot = new THREE.SpotLight(0xffeec4, 4.2, 0, SHAFT.angle, 0.5, 1);
    spot.position.copy(SHAFT.from);
    spot.target.position.copy(SHAFT.to);
    spot.castShadow = true;
    spot.shadow.mapSize.set(2048, 2048);
    spot.shadow.camera.near = 8;
    spot.shadow.camera.far = 50;
    spot.shadow.bias = -0.0004;
    spot.shadow.normalBias = 0.02;
    scene.add(spot, spot.target);

    buildLightShaft();
  }

  function roundedRect(shape, x, y, w, h, r) {
    shape.moveTo(x + r, y);
    shape.lineTo(x + w - r, y);
    shape.quadraticCurveTo(x + w, y, x + w, y + r);
    shape.lineTo(x + w, y + h - r);
    shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    shape.lineTo(x + r, y + h);
    shape.quadraticCurveTo(x, y + h, x, y + h - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
  }

  // Le plateau est construit comme le vrai jeu :
  // deux plaques percées (avant / arrière) séparées par un espace où glissent les jetons,
  // un cadre en U (côtés + fond) et des cloisons entre les colonnes.
  // Le haut reste ouvert : ce sont les 7 fentes par lesquelles on glisse les jetons.
  function buildBoard() {
    const boardMat = new THREE.MeshStandardMaterial({
      color: BOARD_COLOR, roughness: 0.32, metalness: 0.05,
    });
    const add = (geo, mat = boardMat) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      return m;
    };

    // --- Plaques avant et arrière, percées de 42 trous ---
    const plate = new THREE.Shape();
    roundedRect(plate, -4, 0.3, 8, 6.4, 0.35);
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 7; c++) {
        const hole = new THREE.Path();
        hole.absarc(colX(c), rowY(r), HOLE_R, 0, Math.PI * 2, true);
        plate.holes.push(hole);
      }
    }
    // épaisseur totale d'une plaque = depth + 2 × bevelThickness = 0.2
    const plateGeo = new THREE.ExtrudeGeometry(plate, {
      depth: 0.12, curveSegments: 40,
      bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 3,
    });
    add(plateGeo.clone().translate(0, 0, GAP / 2 + 0.04));        // avant
    add(plateGeo.clone().translate(0, 0, -GAP / 2 - 0.16));       // arrière

    // --- Cadre en U entre les plaques (côtés + fond, haut ouvert) ---
    const IN_X = 3.55, IN_Y = 0.62, TOP = 6.7, R = 0.35;
    const frame = new THREE.Shape();
    frame.moveTo(-IN_X, TOP);
    frame.lineTo(-4 + R, TOP);
    frame.quadraticCurveTo(-4, TOP, -4, TOP - R);
    frame.lineTo(-4, 0.3 + R);
    frame.quadraticCurveTo(-4, 0.3, -4 + R, 0.3);
    frame.lineTo(4 - R, 0.3);
    frame.quadraticCurveTo(4, 0.3, 4, 0.3 + R);
    frame.lineTo(4, TOP - R);
    frame.quadraticCurveTo(4, TOP, 4 - R, TOP);
    frame.lineTo(IN_X, TOP);
    frame.lineTo(IN_X, IN_Y);
    frame.lineTo(-IN_X, IN_Y);
    frame.lineTo(-IN_X, TOP);
    const frameGeo = new THREE.ExtrudeGeometry(frame, { depth: GAP, bevelEnabled: false, curveSegments: 16 });
    add(frameGeo.translate(0, 0, -GAP / 2));

    // --- Cloisons entre les colonnes ---
    const wallGeo = new THREE.BoxGeometry(0.1, TOP - IN_Y, GAP);
    for (let c = 1; c < 7; c++) {
      add(wallGeo).position.set(colX(c) - 0.5, (TOP + IN_Y) / 2, 0);
    }

    // --- Montants et pieds ---
    const footMat = new THREE.MeshStandardMaterial({ color: BOARD_DARK, roughness: 0.4 });
    for (const x of [-4.25, 4.25]) {
      add(new THREE.BoxGeometry(0.35, 7.2, 0.7), footMat).position.set(x, 2.95, 0);
      add(new THREE.BoxGeometry(0.55, 0.25, 3), footMat).position.set(x, -0.475, 0);
    }
  }

  function buildDiscGeometry() {
    // Profil d'un jeton (avec arêtes arrondies et faces légèrement creusées), tourné autour de l'axe
    const R = DISC_R, t = DISC_T / 2, b = 0.05;
    const pts = [
      [0, -t + 0.02], [R * 0.72, -t + 0.02], [R * 0.78, -t], [R - b, -t],
      [R, -t + b], [R, t - b],
      [R - b, t], [R * 0.78, t], [R * 0.72, t - 0.02], [0, t - 0.02],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    discGeo = new THREE.LatheGeometry(pts, 48);
    discGeo.rotateX(Math.PI / 2); // l'axe du jeton devient perpendiculaire au plateau
  }

  // Les jetons émettent leur propre lumière pour bien ressortir dans la forêt sombre
  const DISC_GLOW = 0.75;
  const GLOW_COLORS = { 1: 0xc8140a, 2: 0xffb400 }; // lueur un peu plus profonde pour que le rouge reste rouge

  function discMaterial(player) {
    return new THREE.MeshStandardMaterial({
      color: COLORS[player], roughness: 0.3, metalness: 0,
      emissive: GLOW_COLORS[player], emissiveIntensity: DISC_GLOW,
    });
  }

  // Halo lumineux (dégradé radial) affiché devant et derrière chaque jeton
  let haloMats;
  function haloMaterials() {
    if (haloMats) return haloMats;
    const cv = document.createElement("canvas");
    cv.width = cv.height = 128;
    const ctx = cv.getContext("2d");
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,0.55)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const map = new THREE.CanvasTexture(cv);
    haloMats = {};
    for (const p of [1, 2]) {
      haloMats[p] = new THREE.SpriteMaterial({
        map, color: COLORS[p], transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
    }
    return haloMats;
  }

  function addHalo(mesh, player) {
    for (const z of [0.55, -0.55]) {
      const halo = new THREE.Sprite(haloMaterials()[player]);
      halo.position.z = z;
      halo.scale.setScalar(1.5);
      halo.userData.halo = true;
      mesh.add(halo);
    }
  }

  function buildGhost() {
    const mat = discMaterial(1);
    mat.transparent = true;
    mat.opacity = 0.6;
    mat.emissiveIntensity = 0.4;
    ghost = new THREE.Mesh(discGeo, mat);
    ghost.position.set(0, DROP_Y, 0);
    ghost.visible = false;
    ghost.userData.targetX = 0;
    scene.add(ghost);
  }

  // ---------- Faisceau de lumière visible + poussière ----------
  let shaftMat, dust, dustBase = [];

  function buildLightShaft() {
    // Point où le rayon touche le sol, dans l'axe du projecteur
    const dir = SHAFT.to.clone().sub(SHAFT.from).normalize();
    const t = (-0.6 - SHAFT.from.y) / dir.y;
    const ground = SHAFT.from.clone().addScaledVector(dir, t);
    const length = SHAFT.from.distanceTo(ground);
    const radius = Math.tan(SHAFT.angle) * length * 0.85;

    // Cône ouvert : clair au sommet, de plus en plus transparent vers le sol et sur les bords
    const geo = new THREE.CylinderGeometry(0.5, radius, length, 64, 1, true);
    shaftMat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(0xffe6b0) }, opacity: { value: 0.3 }, time: { value: 0 } },
      vertexShader: `
        varying vec2 vUv; varying vec3 vN; varying vec3 vView;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vView = normalize(-mv.xyz);
          vN = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 color; uniform float opacity; uniform float time;
        varying vec2 vUv; varying vec3 vN; varying vec3 vView;
        void main() {
          float edge = pow(abs(dot(normalize(vN), normalize(vView))), 1.6);
          float along = smoothstep(0.0, 0.35, vUv.y) * (0.4 + 0.6 * vUv.y);
          float shimmer = 0.85 + 0.15 * sin(time * 0.6 + vUv.x * 18.0) * sin(time * 0.4 + vUv.x * 7.0);
          gl_FragColor = vec4(color, opacity * edge * along * shimmer);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(geo, shaftMat);
    beam.position.copy(SHAFT.from).add(ground).multiplyScalar(0.5);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), SHAFT.from.clone().sub(ground).normalize());
    beam.renderOrder = 10;
    scene.add(beam);

    // Grains de poussière dorés qui flottent dans le rayon
    const cv = document.createElement("canvas");
    cv.width = cv.height = 32;
    const ctx = cv.getContext("2d");
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);

    const COUNT = 350, positions = new Float32Array(COUNT * 3);
    const side = new THREE.Vector3(1, 0, 0).cross(dir).normalize();
    const side2 = dir.clone().cross(side).normalize();
    for (let i = 0; i < COUNT; i++) {
      const k = 0.3 + Math.random() * 0.7;                  // position le long du rayon
      const rr = Math.sqrt(Math.random()) * radius * k * 0.8;
      const a = Math.random() * Math.PI * 2;
      const p = SHAFT.from.clone().addScaledVector(dir, length * k)
        .addScaledVector(side, Math.cos(a) * rr).addScaledVector(side2, Math.sin(a) * rr);
      dustBase.push({ p, phase: Math.random() * 10, speed: 0.2 + Math.random() * 0.4 });
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
      size: 0.07, map: new THREE.CanvasTexture(cv), color: 0xfff0c8,
      transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    scene.add(dust);
  }

  function updateLightShaft() {
    shaftMat.uniforms.time.value = time;
    const pos = dust.geometry.attributes.position;
    dustBase.forEach((d, i) => {
      const t = time * d.speed + d.phase;
      pos.setXYZ(i,
        d.p.x + Math.sin(t) * 0.35,
        d.p.y + Math.sin(t * 0.7) * 0.5,
        d.p.z + Math.cos(t * 0.9) * 0.35);
    });
    pos.needsUpdate = true;
  }

  // ---------- Célébration : envol de feuilles (doux, pour rester zen) ----------
  const LEAF_COUNT = 160;
  const LEAF_LIFE = 9;          // durée de vie d'une feuille (secondes)
  const LEAF_GROUND = -0.55;      // hauteur où les feuilles se posent
  let leafMesh, leaves = [];
  const _leafObj = new THREE.Object3D();
  const _leafCol = new THREE.Color();

  function buildLeaves() {
    const geo = buildLeafGeometry();
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, side: THREE.DoubleSide, roughness: 0.6, flatShading: true,
      emissive: 0x1c1c1c,   // un soupçon de lumière propre pour les voir dans l'ombre
    });
    leafMesh = new THREE.InstancedMesh(geo, mat, LEAF_COUNT);
    leafMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    leafMesh.frustumCulled = false;
    leafMesh.castShadow = true;
    for (let i = 0; i < LEAF_COUNT; i++) {
      leaves.push({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3() });
      hideLeaf(i);
      leafMesh.setColorAt(i, _leafCol.setHex(0xffffff));
    }
    scene.add(leafMesh);
  }

  // Feuille low-poly : contour anguleux, nervure centrale en relief, limbe plié en V,
  // légère cambrure, une petite épaisseur (tranche) et un pétiole coudé.
  function buildLeafGeometry() {
    const pos = [];
    const tri = (a, b, c) => pos.push(...a, ...b, ...c);
    const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
    const THICK = 0.012;

    // Stations le long de la nervure (0 = base, 1 = pointe) et demi-largeur du limbe
    const LEN = 0.4;
    const stations = [0, 0.14, 0.34, 0.58, 0.8, 1];
    const halfW = [0.022, 0.1, 0.125, 0.1, 0.045, 0];
    // Colonnes en travers : bord, mi-limbe, nervure (bande étroite), mi-limbe, bord
    const cols = [-1, -0.5, -0.06, 0.06, 0.5, 1];
    const fold = [-0.045, -0.016, 0.006, 0.006, -0.016, -0.045]; // pli en V : les bords retombent

    const grid = stations.map((t, i) => cols.map((c, j) => {
      const w = halfW[i];
      const x = c * w;
      const curl = 0.05 * Math.sin(Math.PI * t);                // cambrure sur la longueur
      const k = Math.min(1, w / 0.06);                          // le pli s'efface vers la pointe
      return [Math.abs(c) < 0.1 ? Math.sign(c) * Math.min(0.007, w) : x, t * LEN, curl + fold[j] * k];
    }));
    const down = p => [p[0], p[1], p[2] - THICK];

    for (let i = 0; i < stations.length - 1; i++) {
      for (let j = 0; j < cols.length - 1; j++) {
        const a = grid[i][j], b = grid[i][j + 1], c = grid[i + 1][j + 1], d = grid[i + 1][j];
        quad(a, b, c, d);                                       // dessus
        quad(down(d), down(c), down(b), down(a));               // dessous
      }
      // Tranches gauche et droite
      const L0 = grid[i][0], L1 = grid[i + 1][0];
      const R0 = grid[i][cols.length - 1], R1 = grid[i + 1][cols.length - 1];
      quad(L0, L1, down(L1), down(L0));
      quad(R1, R0, down(R0), down(R1));
    }
    // Tranche à la base du limbe
    for (let j = 0; j < cols.length - 1; j++) {
      const a = grid[0][j], b = grid[0][j + 1];
      quad(b, a, down(a), down(b));
    }

    // Pétiole : deux segments en prisme, légèrement coudé
    const stem = [[0, 0.01, 0.006], [0.012, -0.06, 0.0], [0.04, -0.11, -0.006]];
    const SW = 0.008;
    for (let k = 0; k < stem.length - 1; k++) {
      const p0 = stem[k], p1 = stem[k + 1];
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
      const l = Math.hypot(dx, dy), nx = -dy / l * SW, ny = dx / l * SW;
      const a = [p0[0] - nx, p0[1] - ny, p0[2]], b = [p0[0] + nx, p0[1] + ny, p0[2]];
      const c = [p1[0] + nx, p1[1] + ny, p1[2]], d = [p1[0] - nx, p1[1] - ny, p1[2]];
      quad(a, b, c, d);
      quad(down(d), down(c), down(b), down(a));
      quad(b, down(b), down(c), c);
      quad(d, down(d), down(a), a);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    geo.translate(0, -0.13, 0);   // centre de rotation au milieu de la feuille
    return geo;
  }

  function hideLeaf(i) {
    _leafObj.position.set(0, -100, 0);
    _leafObj.scale.setScalar(0);
    _leafObj.updateMatrix();
    leafMesh.setMatrixAt(i, _leafObj.matrix);
  }

  // Lance une gerbe de feuilles depuis les jetons gagnants
  function celebrate(cells, player) {
    const greens = [0x7fb53a, 0x9cc94a, 0x5e9e2e, 0xb5d65a, 0x4f8a2a];
    const autumn = [0xe0a32a, 0xd9542b, 0xf0c341];
    const origins = cells.map(([r, c]) => new THREE.Vector3(colX(c), rowY(r), 0.7));
    const r = (a, b) => a + Math.random() * (b - a);

    let spawned = 0;
    for (let i = 0; i < LEAF_COUNT && spawned < 130; i++) {
      const L = leaves[i];
      if (L.alive) continue;
      spawned++;
      const o = origins[spawned % origins.length];
      L.alive = true;
      L.age = -r(0, 0.9);                                    // les feuilles s'envolent en douceur, pas d'un coup
      L.landed = false;
      L.p.copy(o).add(new THREE.Vector3(r(-0.3, 0.3), r(-0.3, 0.3), r(-0.1, 0.1)));
      L.v.set(r(-2.2, 2.2), r(2, 4.5), r(0.3, 2.2));       // montée lente, comme soulevées par une brise
      L.r.set(r(0, 6.28), r(0, 6.28), r(0, 6.28));
      L.w.set(r(-3, 3), r(-3, 3), r(-3, 3));               // rotation lente
      L.size = r(1.3, 2.1);
      L.sway = r(1.2, 2.4);
      L.phase = r(0, 6.28);
      const roll = Math.random();
      const hex = roll < 0.06 ? COLORS[player] : roll < 0.18 ? autumn[Math.floor(Math.random() * 3)] : greens[Math.floor(Math.random() * 5)];
      leafMesh.setColorAt(i, _leafCol.setHex(hex));
    }
    leafMesh.instanceColor.needsUpdate = true;
  }

  function updateLeaves(dt) {
    let any = false;
    for (let i = 0; i < LEAF_COUNT; i++) {
      const L = leaves[i];
      if (!L.alive) continue;
      any = true;
      L.age += dt;
      if (L.age < 0) { hideLeaf(i); continue; }          // pas encore lancée
      if (L.age > LEAF_LIFE) { L.alive = false; hideLeaf(i); continue; }

      if (!L.landed) {
        // Gravité, résistance de l'air, chute plafonnée : les feuilles planent en zigzag
        L.v.y -= 4 * dt;
        L.v.multiplyScalar(Math.max(0, 1 - 1.0 * dt));
        if (L.v.y < -0.7) L.v.y = -0.7;                    // descente très lente
        const sway = Math.sin(L.age * L.sway + L.phase);
        L.p.x += (L.v.x + sway * 0.7) * dt;
        L.p.y += L.v.y * dt;
        L.p.z += (L.v.z + Math.cos(L.age * L.sway * 0.8 + L.phase) * 0.5) * dt;
        L.r.x += L.w.x * dt * (L.v.y < 0 ? 0.5 : 1);
        L.r.y += L.w.y * dt;
        L.r.z += L.w.z * dt * (L.v.y < 0 ? 0.5 : 1) + sway * 0.04;
        if (L.p.y <= LEAF_GROUND) {                        // posée au sol, à plat
          L.p.y = LEAF_GROUND;
          L.landed = true;
          L.r.set(-Math.PI / 2 + (Math.random() - 0.5) * 0.4, L.r.y, 0);
        }
      }

      // Apparition rapide, puis la feuille rétrécit à la fin de sa vie
      const grow = Math.min(1, L.age / 0.4);
      const fade = 1 - Math.max(0, (L.age - (LEAF_LIFE - 2)) / 2);
      _leafObj.position.copy(L.p);
      _leafObj.rotation.copy(L.r);
      _leafObj.scale.setScalar(L.size * grow * fade);
      _leafObj.updateMatrix();
      leafMesh.setMatrixAt(i, _leafObj.matrix);
    }
    if (any) leafMesh.instanceMatrix.needsUpdate = true;
  }

  function clearLeaves() {
    leaves.forEach((L, i) => { L.alive = false; hideLeaf(i); });
    leafMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- Papillons ----------
  // Des petits papillons rouges et jaunes qui volent autour du plateau en battant des ailes.
  const BUTTERFLY_COUNT = 12;
  let butterflies = [];

  function buildWingGeometry() {
    // Aile droite (x > 0), dessinée à plat ; l'avant du papillon est vers +y
    const s = new THREE.Shape();
    s.moveTo(0, 0.1);
    s.bezierCurveTo(0.2, 0.55, 0.6, 0.62, 0.64, 0.36);   // aile avant
    s.bezierCurveTo(0.66, 0.15, 0.42, 0.04, 0.2, 0.0);
    s.bezierCurveTo(0.46, -0.1, 0.52, -0.42, 0.3, -0.52); // aile arrière
    s.bezierCurveTo(0.15, -0.57, 0.05, -0.32, 0, -0.15);
    s.lineTo(0, 0.1);
    const geo = new THREE.ShapeGeometry(s, 12);
    geo.rotateX(Math.PI / 2); // à plat, l'avant vers +z
    return geo;
  }

  function buildSpotGeometry() {
    // Petite tache claire décorative sur l'aile avant
    const geo = new THREE.CircleGeometry(0.09, 16);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0.4, 0.004, 0.3);
    return geo;
  }

  function buildButterflies() {
    const wingGeo = buildWingGeometry();
    const spotGeo = buildSpotGeometry();
    const bodyGeo = new THREE.CapsuleGeometry(0.035, 0.36, 4, 8).rotateX(Math.PI / 2);
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c1b1a, roughness: 0.6 });
    const spotMat = new THREE.MeshStandardMaterial({ color: 0xfff6e0, roughness: 0.6, side: THREE.DoubleSide });
    const antennaGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.08, 0.1, 0.42), new THREE.Vector3(0, 0, 0.2), new THREE.Vector3(-0.08, 0.1, 0.42),
    ]);
    const antennaMat = new THREE.LineBasicMaterial({ color: 0x1c1b1a });
    const rand = (a, b) => a + Math.random() * (b - a);

    for (let i = 0; i < BUTTERFLY_COUNT; i++) {
      const color = i % 2 ? COLORS[2] : COLORS[1];
      const wingMat = new THREE.MeshStandardMaterial({
        color, roughness: 0.5, side: THREE.DoubleSide,
      });

      const group = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, darkMat);
      body.castShadow = true;
      group.add(body, new THREE.Line(antennaGeo, antennaMat));

      const wings = [1, -1].map(side => {
        const pivot = new THREE.Group();
        const wing = new THREE.Mesh(wingGeo, wingMat);
        const spot = new THREE.Mesh(spotGeo, spotMat);
        wing.castShadow = true;
        pivot.add(wing, spot);
        pivot.scale.x = side; // aile gauche = aile droite en miroir
        group.add(pivot);
        return { pivot, side };
      });

      group.scale.setScalar(rand(0.38, 0.5));
      scene.add(group);

      butterflies.push({
        group, wings,
        phase: rand(0, Math.PI * 2),
        speed: rand(0.14, 0.3) * (Math.random() < 0.5 ? -1 : 1), // sens de rotation autour du jeu
        rx: rand(5.2, 7.5),     // rayon de l'orbite en largeur
        rz: rand(2.4, 4.5),     // rayon de l'orbite en profondeur
        h: rand(1.2, 7.8),      // hauteur moyenne
        amp: rand(0.5, 1.2),    // amplitude des montées / descentes
        bob: rand(0.4, 0.9),
        wob: rand(0.2, 0.5),
        flap: rand(13, 18),     // vitesse des battements d'ailes
      });
    }
  }

  const _p = new THREE.Vector3(), _next = new THREE.Vector3();

  function butterflyPos(b, t, out) {
    const a = b.phase + t * b.speed;
    const rx = b.rx + Math.sin(t * b.wob + b.phase) * 0.8;
    return out.set(
      Math.cos(a) * rx,
      b.h + Math.sin(t * b.bob + b.phase * 2) * b.amp + Math.sin(t * 2.3 + b.phase) * 0.2,
      Math.sin(a) * b.rz
    );
  }

  function updateButterflies() {
    for (const b of butterflies) {
      const flap = Math.sin(time * b.flap + b.phase);
      butterflyPos(b, time, _p);
      butterflyPos(b, time + 0.1, _next);
      b.group.position.copy(_p);
      b.group.position.y += flap * 0.04;         // le corps monte un peu à chaque battement
      b.group.lookAt(_next);                      // regarde dans le sens du vol
      b.group.rotateX(-0.25);                     // légèrement cabré
      const angle = 0.25 + flap * 0.95;           // ailes de presque à plat à presque fermées
      for (const w of b.wings) w.pivot.rotation.z = angle * w.side;
    }
  }

  // ---------- Interactions (souris, tactile, molette) ----------
  function pickColumn(e) {
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    const p = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(boardPlane, p)) return null;
    if (p.x < -3.5 || p.x > 3.5 || p.y < -0.5 || p.y > 8.8) return null;
    return Math.round(p.x + 3);
  }

  function bindEvents() {
    const el = renderer.domElement;
    let down = null, dragging = false;

    el.addEventListener("pointerdown", e => {
      down = { x: e.clientX, y: e.clientY, yaw: cam.tYaw, pitch: cam.tPitch };
      dragging = false;
      el.setPointerCapture(e.pointerId);
    });

    el.addEventListener("pointermove", e => {
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (!dragging && Math.hypot(dx, dy) > 6) {
          dragging = true;
          el.classList.add("dragging");
          handlers.onHover && handlers.onHover(null);
        }
        if (dragging) {
          cam.tYaw = clamp(down.yaw - dx * 0.008, -1.2, 1.2);
          cam.tPitch = clamp(down.pitch + dy * 0.006, -0.05, 1.0);
          return;
        }
      }
      handlers.onHover && handlers.onHover(pickColumn(e));
    });

    el.addEventListener("pointerup", e => {
      if (down && !dragging) {
        const c = pickColumn(e);
        if (c !== null && handlers.onClick) handlers.onClick(c);
      }
      down = null;
      dragging = false;
      el.classList.remove("dragging");
    });

    el.addEventListener("pointerleave", () => {
      if (!down && handlers.onHover) handlers.onHover(null);
    });

    el.addEventListener("wheel", e => {
      e.preventDefault();
      cam.tDist = clamp(cam.tDist + e.deltaY * 0.01, 9, 26);
    }, { passive: false });
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // Sur écran étroit (portrait), on élargit d'abord l'angle de vue (jusqu'à 70°),
    // puis seulement on recule la caméra, pour garder tout le plateau visible
    // sans s'éloigner dans la brume.
    const BASE_FOV = 38, MAX_FOV = 70;
    const need = Math.max(1, 1.25 / camera.aspect);
    const baseTan = Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2));
    const tan = Math.min(baseTan * need, Math.tan(THREE.MathUtils.degToRad(MAX_FOV / 2)));
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tan));
    cam.fit = (baseTan * need) / tan;
    camera.updateProjectionMatrix();
  }

  // ---------- Boucle d'animation ----------
  function loop() {
    const dt = Math.min(clock.getDelta(), 1 / 30);
    time += dt;

    // Caméra (mouvement lissé)
    const k = Math.min(1, dt * 6);
    cam.yaw += (cam.tYaw - cam.yaw) * k;
    cam.pitch += (cam.tPitch - cam.pitch) * k;
    cam.dist += (cam.tDist - cam.dist) * k;
    const d = cam.dist * cam.fit;
    camera.position.set(
      target.x + Math.sin(cam.yaw) * Math.cos(cam.pitch) * d,
      target.y + Math.sin(cam.pitch) * d,
      target.z + Math.cos(cam.yaw) * Math.cos(cam.pitch) * d
    );
    camera.lookAt(target);

    // Jeton fantôme au-dessus de la colonne visée
    ghost.position.x += (ghost.userData.targetX - ghost.position.x) * Math.min(1, dt * 18);
    ghost.position.y = DROP_Y + Math.sin(time * 4) * 0.08;

    // Chute des jetons (gravité + petits rebonds)
    for (let i = falling.length - 1; i >= 0; i--) {
      const f = falling[i];
      f.vy -= GRAVITY * dt;
      f.mesh.position.y += f.vy * dt;
      if (f.mesh.position.y <= f.targetY) {
        f.mesh.position.y = f.targetY;
        if (handlers.onImpact) handlers.onImpact(f.col, Math.abs(f.vy)); // son de l'impact
        if (f.bounces < 2 && Math.abs(f.vy) > 3) {
          f.vy = -f.vy * 0.28;
          f.bounces++;
        } else {
          falling.splice(i, 1);
          f.resolve();
        }
      }
    }

    // Jetons gagnants : ils sortent du plateau et pulsent
    for (const m of winners) {
      m.position.z += (0.55 - m.position.z) * Math.min(1, dt * 8);
      const pulse = 0.5 + 0.5 * Math.sin(time * 7);
      m.material.emissiveIntensity = DISC_GLOW + 0.8 * pulse;
      m.children.forEach(h => h.scale.setScalar(1.6 + 0.9 * pulse));
    }

    updateButterflies();
    updateLeaves(dt);
    updateLightShaft(dt);
    Forest.update(dt);

    renderer.render(scene, camera);
  }

  // ---------- API utilisée par main.js ----------
  function setGhost(col, player) {
    if (col === null || col === undefined) { ghost.visible = false; return; }
    if (!ghost.visible) ghost.position.x = colX(col); // pas de glissement à l'apparition
    ghost.visible = true;
    ghost.userData.targetX = colX(col);
    ghost.material.color.setHex(COLORS[player]);
  }

  function dropDisc(row, col, player) {
    return new Promise(resolve => {
      const mesh = new THREE.Mesh(discGeo, discMaterial(player));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.position.set(colX(col), DROP_Y, 0);
      addHalo(mesh, player);
      scene.add(mesh);
      discs.set(`${row},${col}`, mesh);
      falling.push({ mesh, col, vy: 0, targetY: rowY(row), bounces: 0, resolve });
    });
  }

  function highlight(cells) {
    winners = cells.map(([r, c]) => discs.get(`${r},${c}`)).filter(Boolean);
  }

  function clear() {
    falling.forEach(f => f.resolve());
    falling = [];
    winners = [];
    discs.forEach(m => { scene.remove(m); m.material.dispose(); });
    discs.clear();
    clearLeaves();
  }

  function resetView() {
    Object.assign(cam, prefix(DEFAULT_VIEW));
  }

  return { init, setGhost, dropDisc, highlight, celebrate, clear, resetView };
})();
