// =====================================================
// Décor : clairière en forêt, avec une petite rivière
// qui passe entre les pieds du plateau
// =====================================================
const Forest = (() => {
  const BASE_Y = -0.6;        // niveau du sol sous le plateau
  const RIVER_HALF = 1.3;     // demi-largeur du lit de la rivière
  const WATER_Y = BASE_Y - 0.22;
  // Ambiance : sous-bois dense et sombre
  const SKY_TOP = 0x08110c;
  const SKY_HORIZON = 0x18251b;


  // Générateur pseudo-aléatoire « graine fixe » : la forêt est la même à chaque chargement
  function seeded(seed) {
    return () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rand = seeded(1234);
  const range = (a, b) => a + rand() * (b - a);
  const pick = list => list[Math.floor(rand() * list.length)];

  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  // Tracé de la rivière : bien droite sous le plateau, puis elle serpente au loin
  function riverX(z) {
    const az = Math.abs(z);
    return Math.sin(z * 0.18) * 2.2 * smooth(3, 12, az)
         + Math.sin(z * 0.07 + 1) * 3 * smooth(6, 22, az);
  }
  const distToRiver = (x, z) => Math.abs(x - riverX(z));

  // Hauteur du terrain en (x, z)
  function height(x, z) {
    const d = distToRiver(x, z);
    const channel = 1 - smooth(RIVER_HALF - 0.2, RIVER_HALF + 1.0, d);
    const r = Math.hypot(x, z);
    const hills = smooth(16, 45, r) * (2.5 + Math.sin(x * 0.15) * 1.5 + Math.cos(z * 0.12 + x * 0.05) * 1.5);
    const bumps = Math.sin(x * 0.9) * Math.cos(z * 0.7) * 0.06 * smooth(5, 9, r);
    return BASE_Y - channel * 0.55 + (hills + bumps) * (1 - channel);
  }

  // ---------- Ciel ----------
  function buildSky(scene) {
    const geo = new THREE.SphereGeometry(140, 32, 16);
    const top = new THREE.Color(SKY_TOP), horizon = new THREE.Color(SKY_HORIZON);
    const pos = geo.attributes.position, colors = [];
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = smooth(0, 0.5, pos.getY(i) / 140);
      c.copy(horizon).lerp(top, t);
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false,
    }));
    scene.add(sky);
    scene.background = horizon;
    scene.fog = new THREE.Fog(SKY_HORIZON, 14, 52);
  }

  // ---------- Sol ----------
  function buildGround(scene) {
    const geo = new THREE.PlaneGeometry(160, 160, 220, 220);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, colors = [];
    const grass = new THREE.Color(0x26401a), grassLight = new THREE.Color(0x3a5a25);
    const sand = new THREE.Color(0x6b5e44), bed = new THREE.Color(0x372d1f);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, height(x, z));
      const d = distToRiver(x, z);
      const n = 0.5 + 0.5 * Math.sin(x * 0.35 + Math.cos(z * 0.3) * 2) * Math.cos(z * 0.27);
      c.copy(grass).lerp(grassLight, n);
      c.lerp(sand, 1 - smooth(RIVER_HALF + 0.4, RIVER_HALF + 1.3, d)); // berges sableuses
      c.lerp(bed, 1 - smooth(RIVER_HALF - 0.4, RIVER_HALF + 0.3, d));  // fond de la rivière
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // ---------- Rivière ----------
  // Surface d'eau animée par un shader (greffé sur le matériau standard pour garder
  // l'éclairage, les ombres et la brume) :
  //  - ondulation réelle de la surface (vagues qui suivent le courant)
  //  - rides fines calculées par pixel (bruit fractal étiré dans le sens du courant)
  //  - couleur selon la profondeur : sombre au milieu, claire et transparente au bord
  //  - écume sur les berges et derrière les rochers, reflet rasant (Fresnel)
  let waterShader = null, waterTime = 0;
  const riverRocks = [];

  function placeRiverRocks() {
    for (let i = 0; i < 16; i++) {
      const z = range(-38, 30);
      if (Math.abs(z) < 1.4) continue;                     // pas sous le plateau
      riverRocks.push({ x: riverX(z) + range(-0.95, 0.95), z, r: range(0.22, 0.5) });
    }
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, flatShading: true });
    instanced(rockGeo, rockMat, riverRocks, (d, r) => {
      d.position.set(r.x, WATER_Y - 0.08, r.z);
      d.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      d.scale.set(r.r, r.r * range(0.6, 0.85), r.r * range(0.9, 1.3));
      return pick([0x4d4c47, 0x5a5852, 0x44433f]);
    });
  }

  function buildRiver(scene) {
    placeRiverRocks();

    const geo = new THREE.PlaneGeometry(4, 160, 32, 640);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const depth = new Float32Array(pos.count);
    const rockFoam = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const x = pos.getX(i) + riverX(z);
      pos.setX(i, x);
      pos.setY(i, WATER_Y);
      depth[i] = WATER_Y - height(x, z);                   // profondeur d'eau à cet endroit
      // Écume autour des rochers, étirée vers l'aval (le courant va vers +z)
      let f = 0;
      for (const r of riverRocks) {
        const dx = x - r.x;
        let dz = z - r.z;
        if (dz > 0) dz *= 0.45;
        f = Math.max(f, 1 - smooth(r.r * 0.85, r.r + 0.45, Math.hypot(dx, dz)));
      }
      rockFoam[i] = f;
    }
    geo.setAttribute("depth", new THREE.BufferAttribute(depth, 1));
    geo.setAttribute("rockFoam", new THREE.BufferAttribute(rockFoam, 1));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.14, metalness: 0, transparent: true,
    });
    mat.onBeforeCompile = shader => {
      shader.uniforms.uTime = { value: 0 };
      waterShader = shader;

      shader.vertexShader = `
        uniform float uTime;
        attribute float depth;
        attribute float rockFoam;
        varying float vDepth;
        varying float vFoam;
        varying vec3 vWPos;
      ` + shader.vertexShader.replace("#include <begin_vertex>", `
        vec3 transformed = vec3(position);
        vec4 wp0 = modelMatrix * vec4(position, 1.0);
        // Vagues : nulles sur la berge, plus marquées au milieu, qui avancent avec le courant
        float amp = 0.045 * smoothstep(0.0, 0.3, depth);
        transformed.y += amp * (
            sin(wp0.z * 1.6 - uTime * 2.4 + sin(wp0.x * 1.3))
          + 0.6 * sin(wp0.z * 3.3 + wp0.x * 2.1 - uTime * 3.6)
          + 0.35 * sin(wp0.z * 6.1 - wp0.x * 3.7 - uTime * 5.2));
        vDepth = depth;
        vFoam = rockFoam;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `);

      shader.fragmentShader = `
        uniform float uTime;
        varying float vDepth;
        varying float vFoam;
        varying vec3 vWPos;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                     mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        float fbm(vec2 p) {
          float s = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
          return s;
        }
        // Hauteur des rides : étirées dans le sens du courant et entraînées par lui
        float ripples(vec2 p) {
          vec2 q = vec2(p.x * 2.2, p.y * 0.9 - uTime * 1.3);
          return fbm(q * 1.5) + 0.45 * fbm(q * 3.4 + vec2(0.0, -uTime * 0.8));
        }
      ` + shader.fragmentShader
        .replace("#include <color_fragment>", `
          #include <color_fragment>
          float deep = smoothstep(0.0, 0.32, vDepth);
          vec3 shallowCol = vec3(0.10, 0.16, 0.10);
          vec3 deepCol = vec3(0.012, 0.07, 0.085);
          diffuseColor.rgb = mix(shallowCol, deepCol, deep);
          // Écume : liseré sur la berge + traînées derrière les rochers
          float fn = fbm(vec2(vWPos.x * 4.0, vWPos.z * 1.4 - uTime * 1.8));
          float shore = 1.0 - smoothstep(0.0, 0.05 + 0.07 * fn, vDepth);
          float foam = max(shore * 0.75, vFoam * 0.7 * smoothstep(0.45, 0.8, fn + vFoam * 0.25));
          foam = clamp(foam, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7, 0.76, 0.72), foam * 0.8);
          diffuseColor.a = max(mix(0.55, 0.94, deep), foam);
        `)
        .replace("#include <normal_fragment_maps>", `
          #include <normal_fragment_maps>
          {
            float e = 0.035;
            vec2 pw = vWPos.xz;
            float h0 = ripples(pw);
            float hx = ripples(pw + vec2(e, 0.0));
            float hz = ripples(pw + vec2(0.0, e));
            float k = 0.28 * (0.35 + 0.65 * deep) * (1.0 - foam * 0.7);
            vec3 nW = normalize(vec3(-(hx - h0) / e * k, 1.0, -(hz - h0) / e * k));
            normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
          }
        `)
        .replace("#include <output_fragment>", `
          // Reflet rasant : l'eau s'éclaircit quand on la regarde de biais
          float fres = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);
          outgoingLight += fres * vec3(0.07, 0.11, 0.09) * (1.0 - foam);
          #include <output_fragment>
        `);
    };

    const water = new THREE.Mesh(geo, mat);
    water.receiveShadow = true;
    scene.add(water);
  }

  // ---------- Placement d'objets (sans chevauchement) ----------
  function scatter(count, minDist, accept, maxTries = 6000) {
    const pts = [];
    for (let t = 0; t < maxTries && pts.length < count; t++) {
      const a = rand() * Math.PI * 2;
      const r = range(0, 55);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (!accept(x, z, r)) continue;
      if (minDist > 0 && pts.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < minDist * minDist)) continue;
      pts.push({ x, z, y: height(x, z) });
    }
    return pts;
  }

  // La zone devant la caméra reste dégagée pour bien voir le plateau
  const clearOfView = (x, z, r) => !(z > -1 && r < 30) && r > 6.5;
  const nearBoard = (x, z) => Math.abs(x) < 5.2 && Math.abs(z) < 2.2;

  function instanced(geo, mat, items, place, shadow = true) {
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    items.forEach((it, i) => {
      dummy.position.set(0, 0, 0); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
      const color = place(dummy, it);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (color !== undefined) mesh.setColorAt(i, col.setHex(color));
    });
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    scene_.add(mesh);
    return mesh;
  }
  let scene_;

  // ---------- Arbres ----------
  // Arbres low-poly modélisés par le code : tronc facetté qui ondule ou se tord,
  // branches, et couronne faite de blocs de feuillage à facettes (clair au-dessus,
  // sombre en dessous). Trois modèles :
  //  - « élancé »  : tronc fin et sinueux, couronne compacte
  //  - « parasol » : tronc torsadé qui se sépare en deux, large canopée qui retombe
  //  - « boule »   : tronc court et trapu, couronne ronde et dense
  // Chaque modèle existe en plusieurs variantes, ensuite répétées (instanciées) dans la forêt.

  // Teintes des buissons
  const GREENS = {
    dark:  [0x1a3820, 0x1f4426, 0x16301b],
    mid:   [0x2c5624, 0x37652b, 0x2a5022],
    light: [0x4a7a2e, 0x578a33, 0x426f29],
  };

  // Assemble plusieurs morceaux en une seule géométrie à facettes, avec une couleur par face
  function Merger() {
    const pos = [], col = [];
    const c = new THREE.Color();
    function tri(a, b, d, color, vary = 0.08) {
      c.copy(color).multiplyScalar(1 + (rand() * 2 - 1) * vary);
      for (const p of [a, b, d]) { pos.push(p.x, p.y, p.z); col.push(c.r, c.g, c.b); }
    }
    function add(geo, matrix, color, vary = 0.1) {
      const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(matrix);
      const p = g.attributes.position;
      const A = new THREE.Vector3(), B = new THREE.Vector3(), D = new THREE.Vector3();
      for (let i = 0; i < p.count; i += 3) {
        tri(A.fromBufferAttribute(p, i), B.fromBufferAttribute(p, i + 1), D.fromBufferAttribute(p, i + 2), color, vary);
      }
    }
    function build() {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      geo.computeVertexNormals();
      return geo;
    }
    return { tri, add, build };
  }

  // Tube facetté le long d'une suite de points (tronc ou branche), qui s'affine
  function tube(M, pts, radii, sides, color) {
    const rings = [];
    let n = null;
    pts.forEach((p, i) => {
      const t = (pts[i + 1] || p).clone().sub(pts[i - 1] || p).normalize();
      if (!n) {
        const ref = Math.abs(t.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        n = ref.cross(t).normalize();
      } else {
        n = n.clone().sub(t.clone().multiplyScalar(n.dot(t))).normalize(); // repère transporté le long du tube
      }
      const bn = t.clone().cross(n).normalize();
      const ring = [];
      for (let k = 0; k < sides; k++) {
        const ang = (k / sides) * Math.PI * 2 + i * 0.35;              // légère torsion
        const r = radii[i] * (1 + (rand() - 0.5) * 0.18);              // irrégularité low-poly
        ring.push(p.clone().addScaledVector(n, Math.cos(ang) * r).addScaledVector(bn, Math.sin(ang) * r));
      }
      rings.push(ring);
    });
    for (let i = 0; i < rings.length - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const a = rings[i][k], b = rings[i][(k + 1) % sides];
        const c = rings[i + 1][(k + 1) % sides], d = rings[i + 1][k];
        M.tri(a, b, c, color, 0.12);
        M.tri(a, c, d, color, 0.12);
      }
    }
    const tip = pts[pts.length - 1], last = rings[rings.length - 1];
    for (let k = 0; k < sides; k++) M.tri(last[k], last[(k + 1) % sides], tip, color, 0.12);
  }

  // Courbe d'une branche : part de p0, va dans la direction dir et se relève vers le haut
  function branchPts(p0, dir, len, lift, segs) {
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      pts.push(p0.clone().addScaledVector(dir, len * t).add(new THREE.Vector3(0, lift * len * t * t, 0)));
    }
    return pts;
  }
  const taper = (n, r0, r1) => Array.from({ length: n }, (_, i) => r0 + (r1 - r0) * (i / (n - 1)));

  const BARKS = [0x6b3f24, 0x7a4528, 0x5a3520, 0x8a4b2c];
  const LEAF_DARK = new THREE.Color(0x1d3d1b), LEAF_LIGHT = new THREE.Color(0x5c8e33);

  function makeTree(kind) {
    const T = Merger(), F = Merger();
    const bark = new THREE.Color(pick(BARKS));
    const tips = [];
    let crown;

    if (kind === "slender") {
      // Tronc fin en S, branches courtes dans le haut
      const h = range(3.0, 3.5), ph = rand() * 6.28;
      const pts = Array.from({ length: 7 }, (_, i) => {
        const t = i / 6;
        return new THREE.Vector3(0.35 * Math.sin(t * Math.PI * 1.3 + ph) - 0.35 * Math.sin(ph), h * t, 0.15 * Math.sin(t * Math.PI + ph));
      });
      tube(T, pts, taper(7, 0.17, 0.07), 6, bark);
      const top = pts[6];
      for (let k = 0; k < 4; k++) {
        const base = pts[4 + (k % 3)];
        const a = rand() * 6.28;
        const dir = new THREE.Vector3(Math.cos(a) * 0.8, 0.75, Math.sin(a) * 0.8).normalize();
        const bp = branchPts(base, dir, range(0.7, 1.1), 0.3, 3);
        tube(T, bp, taper(4, 0.06, 0.025), 5, bark);
        tips.push(bp[3]);
      }
      crown = { c: new THREE.Vector3(top.x, h + 0.6, top.z), r: new THREE.Vector3(1.05, 1.3, 1.05), n: 46, size: [0.34, 0.5], minY: -0.6, droop: 0 };
    }

    if (kind === "parasol") {
      // Tronc torsadé qui se sépare en deux grosses branches, sous-branches, canopée large
      const h = range(1.8, 2.3), ph = rand() * 6.28;
      const pts = Array.from({ length: 6 }, (_, i) => {
        const t = i / 5;
        return new THREE.Vector3(0.22 * Math.sin(t * Math.PI * 1.6 + ph) - 0.22 * Math.sin(ph), h * t, 0.1 * Math.cos(t * Math.PI + ph) - 0.1 * Math.cos(ph));
      });
      tube(T, pts, taper(6, 0.24, 0.14), 7, bark);
      const fork = pts[5];
      const az = rand() * 6.28;
      for (const side of [1, -1]) {
        const dir = new THREE.Vector3(side * 0.78 * Math.cos(az), 0.62, side * 0.78 * Math.sin(az) + range(-0.25, 0.25)).normalize();
        const limb = branchPts(fork, dir, range(1.5, 1.9), 0.18, 4);
        tube(T, limb, taper(5, 0.13, 0.05), 6, bark);
        tips.push(limb[4]);
        for (let k = 0; k < 2; k++) {
          const a = rand() * 6.28;
          const sd = dir.clone().add(new THREE.Vector3(Math.cos(a) * 0.6, 0.2, Math.sin(a) * 0.6)).normalize();
          const sb = branchPts(limb[2 + k], sd, range(0.6, 0.9), 0.25, 3);
          tube(T, sb, taper(4, 0.05, 0.02), 5, bark);
          tips.push(sb[3]);
        }
      }
      crown = { c: new THREE.Vector3(fork.x, h + 1.35, fork.z), r: new THREE.Vector3(2.3, 1.1, 1.9), n: 70, size: [0.42, 0.64], minY: -0.3, droop: 0.6 };
    }

    if (kind === "round") {
      // Tronc court et trapu, branches qui s'ouvrent en coupe, couronne ronde
      const h = range(1.4, 1.8);
      const pts = Array.from({ length: 4 }, (_, i) => new THREE.Vector3(range(-0.04, 0.04), h * i / 3, range(-0.04, 0.04)));
      pts[0].set(0, 0, 0);
      tube(T, pts, taper(4, 0.27, 0.17), 7, bark);
      const top = pts[3];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * 6.28 + rand() * 0.6;
        const dir = new THREE.Vector3(Math.cos(a) * 0.7, 0.75, Math.sin(a) * 0.7).normalize();
        const bp = branchPts(top, dir, range(0.9, 1.25), 0.2, 3);
        tube(T, bp, taper(4, 0.1, 0.04), 5, bark);
        tips.push(bp[3]);
      }
      crown = { c: new THREE.Vector3(0, h + 1.3, 0), r: new THREE.Vector3(1.65, 1.45, 1.65), n: 80, size: [0.38, 0.58], minY: -0.5, droop: 0 };
    }

    // Couronne : blocs de feuillage sur l'enveloppe de la couronne et au bout des branches
    const ico = new THREE.IcosahedronGeometry(1, 0), dode = new THREE.DodecahedronGeometry(1, 0);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3();
    const col = new THREE.Color();
    for (let i = 0; i < crown.n; i++) {
      let p;
      if (i < tips.length) {
        p = tips[i].clone();
      } else {
        let d;
        do { d = new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1); } while (d.lengthSq() > 1 || d.lengthSq() < 0.05 || d.normalize().y < crown.minY);
        const k = range(0.55, 1.0);   // aussi un peu à l'intérieur, pour une couronne bien pleine
        p = new THREE.Vector3(crown.c.x + d.x * crown.r.x * k, crown.c.y + d.y * crown.r.y * k, crown.c.z + d.z * crown.r.z * k);
        const out = Math.hypot(d.x, d.z);
        p.y -= crown.droop * out * out;                                  // la canopée retombe sur les bords
      }
      const size = range(crown.size[0], crown.size[1]);
      e.set(rand() * 6.28, rand() * 6.28, rand() * 6.28);
      m.compose(p, q.setFromEuler(e), sc.set(size, size * range(0.75, 0.95), size));
      const hf = (p.y - (crown.c.y - crown.r.y)) / (crown.r.y * 2);     // 0 = bas, 1 = haut
      col.copy(LEAF_DARK).lerp(LEAF_LIGHT, Math.min(1, Math.max(0, hf * 0.85 + rand() * 0.3)));
      F.add(rand() < 0.6 ? ico : dode, m, col, 0.14);
    }
    return { trunk: T.build(), leaves: F.build() };
  }

  function buildTrees() {
    const spots = scatter(560, 1.45, (x, z, r) =>
      clearOfView(x, z, r) && distToRiver(x, z) > RIVER_HALF + 1.6, 30000);

    // 3 modèles × 6 variantes
    const templates = [];
    for (const kind of ["slender", "parasol", "round"]) {
      for (let v = 0; v < 6; v++) templates.push(makeTree(kind));       // 6 variantes par modèle
    }

    const byTpl = templates.map(() => []);
    spots.forEach(s => {
      s.scale = range(0.8, 2.0) * (1 + smooth(20, 45, Math.hypot(s.x, s.z)) * 0.6); // plus grands au loin
      s.rot = rand() * Math.PI * 2;
      byTpl[Math.floor(rand() * templates.length)].push(s);
    });

    const trunkMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 });
    const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 });
    const tints = [0xffffff, 0xe8f0dc, 0xd4e0c4, 0xf2f6e4, 0xc9d8b8];   // légère variation de teinte par arbre

    templates.forEach((tpl, i) => {
      const list = byTpl[i];
      if (!list.length) return;
      // même transformation pour le tronc et le feuillage d'un même arbre
      list.forEach(s => {
        s.sy = range(0.7, 1.5);                 // hauteur : de trapu à très élancé
        s.sx = range(0.8, 1.2) * (s.sy > 1.2 ? 0.9 : 1);   // largeur, un peu plus fins quand ils sont hauts
        s.sz = s.sx * range(0.85, 1.15);
        s.tx = range(-0.14, 0.14);              // inclinaison (jusqu'à ~8°), pivot au pied de l'arbre
        s.tz = range(-0.14, 0.14);
        s.tint = pick(tints);
      });
      const placeSame = (d, s) => {
        d.position.set(s.x, s.y - 0.12, s.z);
        d.rotation.set(s.tx, s.rot, s.tz);
        d.scale.set(s.scale * s.sx, s.scale * s.sy, s.scale * s.sz);
      };
      instanced(tpl.trunk, trunkMat, list, (d, s) => { placeSame(d, s); return 0xffffff; });
      instanced(tpl.leaves, leafMat, list, (d, s) => { placeSame(d, s); return s.tint; });
    });

    // Buissons au pied des arbres et en lisière
    const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true });
    const bushes = scatter(260, 0.9, (x, z, r) =>
      r > 7 && !(z > -1 && r < 11) && !nearBoard(x, z) && distToRiver(x, z) > RIVER_HALF + 1.3, 12000);
    instanced(new THREE.IcosahedronGeometry(1, 1), bushMat, bushes, (d, s) => {
      const k = range(0.35, 0.8);
      d.position.set(s.x, s.y + k * 0.35, s.z);
      d.rotation.set(rand(), rand() * 3, rand());
      d.scale.set(k * range(1, 1.4), k * 0.75, k);
      return pick(rand() < 0.5 ? GREENS.mid : GREENS.light);
    });
  }

  // ---------- Touffe d'herbe ----------
  // Un brin = section triangulaire qui s'affine jusqu'à une pointe et se courbe vers l'extérieur.
  // Une touffe = un brin central haut et droit + des brins plus courts qui s'écartent.
  function buildTuft(bladeCount) {
    const positions = [], colors = [];
    const SEG = 3;
    for (let b = 0; b < bladeCount; b++) {
      const central = b === 0;
      const h = central ? range(0.75, 0.95) : range(0.3, 0.7);
      const w = central ? 0.075 : range(0.04, 0.06);
      const lean = central ? range(0, 0.12) : range(0.15, 0.4);    // écartement
      const angle = central ? rand() * 6.28 : (b / bladeCount) * 6.28 + range(-0.4, 0.4);
      const base = central ? [0, 0] : [Math.cos(angle) * range(0.03, 0.1), Math.sin(angle) * range(0.03, 0.1)];
      const twist = range(-0.6, 0.6);

      // Anneaux successifs le long du brin (triangle qui rétrécit), puis la pointe
      const rings = [];
      for (let i = 0; i <= SEG; i++) {
        const t = i / SEG;
        const out = lean * h * t * t;                              // courbure
        const cx = base[0] + Math.cos(angle) * out;
        const cz = base[1] + Math.sin(angle) * out;
        const cy = h * t;
        if (i === SEG) { rings.push([[cx, cy, cz]]); break; }
        const rad = w * Math.pow(1 - t, 0.8);
        const ring = [];
        for (let k = 0; k < 3; k++) {
          const a = twist * t + (k / 3) * Math.PI * 2;
          ring.push([cx + Math.cos(a) * rad, cy, cz + Math.sin(a) * rad * 0.6]); // section aplatie
        }
        rings.push(ring);
      }

      // Teinte plus sombre à la base, plus claire à la pointe
      const shade = y => 0.5 + 0.5 * Math.min(1, y / h);
      const tri = (p1, p2, p3) => {
        for (const p of [p1, p2, p3]) {
          positions.push(p[0], p[1], p[2]);
          const c = shade(p[1]);
          colors.push(c, c, c);
        }
      };
      for (let i = 0; i < SEG; i++) {
        const A = rings[i], B = rings[i + 1];
        for (let k = 0; k < 3; k++) {
          const k2 = (k + 1) % 3;
          if (B.length === 1) tri(A[k], A[k2], B[0]);
          else { tri(A[k], A[k2], B[k2]); tri(A[k], B[k2], B[k]); }
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  // ---------- Rochers, herbe, fleurs ----------
  function buildDetails() {
    // Rochers, surtout le long de la rivière
    const rocks = scatter(55, 0.6, (x, z, r) => {
      const d = distToRiver(x, z);
      return r < 40 && !nearBoard(x, z) && d > RIVER_HALF - 0.2 && (d < RIVER_HALF + 1.6 || rand() < 0.15);
    });
    const rockGeo = new THREE.DodecahedronGeometry(0.3, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
    const greys = [0x5d5c56, 0x6a675f, 0x4f4e49, 0x75716a];
    instanced(rockGeo, rockMat, rocks, (d, s) => {
      const k = range(0.5, 1.8);
      d.position.set(s.x, s.y + 0.05, s.z);
      d.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      d.scale.set(k, k * range(0.5, 0.8), k * range(0.8, 1.2));
      return greys[Math.floor(rand() * greys.length)];
    });

    // Touffes d'herbe low-poly (3 variantes), très denses
    const tuftGeos = [buildTuft(5), buildTuft(6), buildTuft(7)];
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.9, flatShading: true, vertexColors: true, side: THREE.DoubleSide,
    });
    const grassGreens = [0x3c6524, 0x4a7a2c, 0x568a33, 0x35591f, 0x628f38];
    const tufts = scatter(10800, 0, (x, z, r) =>
      r < 34 &&
      !(Math.abs(x) < 4.6 && Math.abs(z) < 0.7) &&           // pas à travers le plateau
      distToRiver(x, z) > RIVER_HALF + 0.9 &&               // pas dans l'eau ni sur le sable
      (r < 20 || rand() < 0.5), 80000);                       // un peu moins dense au loin
    const perVariant = [[], [], []];
    tufts.forEach((t, i) => perVariant[i % 3].push(t));
    perVariant.forEach((list, v) => {
      instanced(tuftGeos[v], grassMat, list, (d, s) => {
        const k = range(0.35, 1.05) * (1 + smooth(8, 25, Math.hypot(s.x, s.z)) * 0.4); // taille aléatoire (un peu plus haute au loin)
        d.position.set(s.x, s.y - 0.03, s.z);
        d.rotation.set(range(-0.15, 0.15), rand() * Math.PI * 2, range(-0.15, 0.15)); // rotation aléatoire
        d.scale.set(k * range(0.85, 1.15), k * range(0.8, 1.3), k * range(0.85, 1.15));
        return pick(grassGreens);
      }, false);
    });

    // Petites fleurs rouges, jaunes et blanches
    const flowers = scatter(180, 0.4, (x, z, r) =>
      r < 26 && !nearBoard(x, z) && distToRiver(x, z) > RIVER_HALF + 1.3);
    const flowerGeo = new THREE.IcosahedronGeometry(0.07, 0);
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
    const petals = [0xec3b2e, 0xffc61a, 0xfff6e8, 0xec3b2e, 0xffc61a];
    instanced(flowerGeo, flowerMat, flowers, (d, s) => {
      d.position.set(s.x, s.y + range(0.15, 0.3), s.z);
      return petals[Math.floor(rand() * petals.length)];
    }, false);
  }

  function build(scene) {
    scene_ = scene;
    buildSky(scene);
    buildGround(scene);
    buildRiver(scene);
    buildTrees();
    buildDetails();
  }

  function update(dt) {
    waterTime += dt;
    if (waterShader) waterShader.uniforms.uTime.value = waterTime; // le courant s'écoule
  }

  return { build, update };
})();
