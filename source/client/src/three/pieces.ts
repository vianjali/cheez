import * as THREE from "three";
import type { Color, PieceType } from "../../../server/src/chess";

// Premium turned-wood style 3D models for every chess piece — clean
// Staunton silhouettes that stay crisp and readable at board scale.
// Bodies are LatheGeometry profiles (like a real set turned on a lathe),
// the knight is an extruded horse-head profile, and each piece carries
// only its defining regalia in gold and jewel: king's crown arches +
// cross, queen's coronet, rook's battlements, bishop's mitre slit,
// knight's gold mane, pawn's crest. Captures draw a real 3D sword
// (buildSword) and strike with it.

export interface PieceMaterials {
  body: THREE.Material;
  accent: THREE.Material; // gold trim
  dark: THREE.Material; // slit / eye inlay
  gem: THREE.Material; // ruby jewel
  felt: THREE.Material; // green felt under the base
  pearl: THREE.Material; // pearl beads
  steel: THREE.Material; // polished sword blade
  leather: THREE.Material; // sword grip / straps
  crimson: THREE.Material; // plume / banner cloth
  emerald: THREE.Material;
  sapphire: THREE.Material;
  amethyst: THREE.Material;
  velvet: THREE.Material; // crimson royal cape cloth
  royal: THREE.Material; // deep purple queen's cape cloth
  flame: THREE.Material; // rook torch flames (flicker-animated)
}

let cached: Record<Color, PieceMaterials> | null = null;
let lowQuality = false;
/** Software-GL devices get standard materials (far cheaper to compile). */
export function setLowQualityMaterials(low: boolean) {
  if (!cached) lowQuality = low;
}

export function pieceMaterials(color: Color): PieceMaterials {
  if (!cached) {
    const gold = lowQuality
      ? new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.3, metalness: 0.7 })
      : new THREE.MeshPhysicalMaterial({
          color: 0xd9a83c, roughness: 0.22, metalness: 1,
          clearcoat: 0.3, clearcoatRoughness: 0.2,
        });
    const dark = new THREE.MeshStandardMaterial({ color: 0x14100a, roughness: 0.6 });
    const gem = new THREE.MeshStandardMaterial({
      color: 0xc1122f, roughness: 0.15, metalness: 0.15,
      emissive: 0x66041a, emissiveIntensity: 0.55,
    });
    const emerald = new THREE.MeshStandardMaterial({
      color: 0x0e9f6e, roughness: 0.15, metalness: 0.15,
      emissive: 0x034d33, emissiveIntensity: 0.55,
    });
    const sapphire = new THREE.MeshStandardMaterial({
      color: 0x1d4ed8, roughness: 0.15, metalness: 0.15,
      emissive: 0x0a2470, emissiveIntensity: 0.55,
    });
    const felt = new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 1 });
    const pearl = new THREE.MeshStandardMaterial({
      color: 0xf7f1e3, roughness: 0.18, metalness: 0.35,
    });
    const steel = new THREE.MeshStandardMaterial({
      color: 0xdfe6ee, roughness: 0.16, metalness: 0.85,
    });
    const leather = new THREE.MeshStandardMaterial({ color: 0x3b2314, roughness: 0.85 });
    const crimson = new THREE.MeshStandardMaterial({
      color: 0x9f1239, roughness: 0.55,
    });
    const amethyst = new THREE.MeshStandardMaterial({
      color: 0x9333ea, roughness: 0.15, metalness: 0.15,
      emissive: 0x4c1d95, emissiveIntensity: 0.55,
    });
    const velvet = lowQuality
      ? new THREE.MeshStandardMaterial({ color: 0x7f1d2d, roughness: 0.9, side: THREE.DoubleSide })
      : new THREE.MeshPhysicalMaterial({
          color: 0x7f1d2d, roughness: 0.92, sheen: 1,
          sheenColor: new THREE.Color(0xe11d48), sheenRoughness: 0.5,
          side: THREE.DoubleSide,
        });
    const royal = lowQuality
      ? new THREE.MeshStandardMaterial({ color: 0x3b1470, roughness: 0.9, side: THREE.DoubleSide })
      : new THREE.MeshPhysicalMaterial({
          color: 0x3b1470, roughness: 0.92, sheen: 1,
          sheenColor: new THREE.Color(0xa855f7), sheenRoughness: 0.5,
          side: THREE.DoubleSide,
        });
    const flame = new THREE.MeshStandardMaterial({
      color: 0xff8c1a, emissive: 0xff6a00, emissiveIntensity: 2.6,
      roughness: 0.4, transparent: true, opacity: 0.92,
    });
    const shared = {
      accent: gold, dark, gem, felt, pearl, steel, leather, crimson,
      emerald, sapphire, amethyst, velvet, royal, flame,
    };
    cached = {
      w: {
        body: lowQuality
          ? new THREE.MeshStandardMaterial({ color: 0xf4e8cf, roughness: 0.32, metalness: 0.05 })
          : new THREE.MeshPhysicalMaterial({
              color: 0xfbf3df, roughness: 0.26, metalness: 0.02,
              clearcoat: 0.6, clearcoatRoughness: 0.22,
            }),
        ...shared,
      },
      b: {
        body: lowQuality
          ? new THREE.MeshStandardMaterial({ color: 0x26222e, roughness: 0.3, metalness: 0.3 })
          : new THREE.MeshPhysicalMaterial({
              color: 0x2e2a3a, roughness: 0.3, metalness: 0.25,
              clearcoat: 0.6, clearcoatRoughness: 0.2,
            }),
        ...shared,
        dark: new THREE.MeshStandardMaterial({ color: 0x05050a, roughness: 0.5 }),
      },
    };
  }
  return cached[color];
}

type Pt = [number, number];

function lathe(points: Pt[], material: THREE.Material): THREE.Mesh {
  const pts = points.map(([x, y]) => new THREE.Vector2(Math.max(x, 0.0001), y));
  const geo = new THREE.LatheGeometry(pts, 40);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const ballGeoCache = new Map<number, THREE.SphereGeometry>();
function ball(r: number, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
  let geo = ballGeoCache.get(r);
  if (!geo) {
    geo = new THREE.SphereGeometry(r, 20, 14);
    ballGeoCache.set(r, geo);
  }
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

const ringGeoCache = new Map<string, THREE.TorusGeometry>();
function ring(radius: number, tube: number, y: number, material: THREE.Material): THREE.Mesh {
  const key = `${radius}:${tube}`;
  let geo = ringGeoCache.get(key);
  if (!geo) {
    geo = new THREE.TorusGeometry(radius, tube, 10, 36);
    ringGeoCache.set(key, geo);
  }
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = y;
  mesh.castShadow = true;
  return mesh;
}

function box(
  w: number, h: number, d: number,
  x: number, y: number, z: number,
  material: THREE.Material,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A ring of small beads (pearl collar / gold studs) around the stem. */
function beadRing(g: THREE.Group, n: number, radius: number, y: number, r: number, material: THREE.Material) {
  let geo = ballGeoCache.get(r);
  if (!geo) {
    geo = new THREE.SphereGeometry(r, 14, 10);
    ballGeoCache.set(r, geo);
  }
  const inst = new THREE.InstancedMesh(geo, material, n);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    matrix.makeTranslation(Math.cos(a) * radius, y, Math.sin(a) * radius);
    inst.setMatrixAt(i, matrix);
  }
  inst.castShadow = true;
  g.add(inst);
}

/** Green felt disc, gold pinstripe and gem studs under every base. */
function feltBase(g: THREE.Group, m: PieceMaterials, baseR: number) {
  const felt = new THREE.Mesh(new THREE.CylinderGeometry(baseR * 0.97, baseR * 0.97, 0.025, 44), m.felt);
  felt.position.y = 0.012;
  g.add(felt);
  g.add(ring(baseR * 0.99, 0.012, 0.055, m.accent));
}

/** Colour-coded gem studs around the base — each rank has its own jewel. */
function gemStuds(g: THREE.Group, baseR: number, material: THREE.Material) {
  beadRing(g, 6, baseR * 0.94, 0.075, 0.026, material);
}

export const PIECE_GEM: Record<PieceType, "gem" | "amethyst" | "emerald" | "sapphire"> = {
  k: "gem", q: "amethyst", r: "gem", b: "emerald", n: "sapphire", p: "emerald",
};

/**
 * The capture sword: polished steel blade with a fuller groove and bright
 * edge, gold crossguard, leather grip with gold wire, jeweled pommel.
 * Pivot sits at the grip so the swing rotates naturally; blade along +Y.
 */
export function buildSword(color: Color): THREE.Group {
  const m = pieceMaterials(color);
  const g = new THREE.Group();

  // Blade: tapered extruded profile with a pointed tip.
  const s = new THREE.Shape();
  s.moveTo(-0.045, 0.14);
  s.lineTo(0.045, 0.14);
  s.lineTo(0.036, 1.02);
  s.quadraticCurveTo(0.03, 1.18, 0, 1.3);
  s.quadraticCurveTo(-0.03, 1.18, -0.036, 1.02);
  s.closePath();
  const blade = new THREE.Mesh(
    new THREE.ExtrudeGeometry(s, {
      depth: 0.022, bevelEnabled: true,
      bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2,
    }),
    m.steel,
  );
  blade.position.z = -0.011;
  blade.castShadow = true;
  g.add(blade);
  // Fuller (blood groove) down the middle of the blade.
  const fuller = box(0.014, 0.82, 0.006, 0, 0.58, 0.02, m.dark);
  g.add(fuller);
  const fullerBack = box(0.014, 0.82, 0.006, 0, 0.58, -0.02, m.dark);
  g.add(fullerBack);
  // Glowing rune gem set into the blade base.
  g.add(ball(0.026, 0, 0.24, 0.022, color === "w" ? m.sapphire : m.gem));

  // Crossguard: gold bar with ball finials.
  const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.34, 16), m.accent);
  guard.rotation.z = Math.PI / 2;
  guard.position.y = 0.12;
  guard.castShadow = true;
  g.add(guard);
  g.add(ball(0.04, -0.18, 0.12, 0, m.accent));
  g.add(ball(0.04, 0.18, 0.12, 0, m.accent));
  g.add(ball(0.045, 0, 0.12, 0, m.accent));

  // Leather grip with gold wire wraps.
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.24, 18), m.leather);
  grip.position.y = -0.02;
  grip.castShadow = true;
  g.add(grip);
  for (let i = 0; i < 4; i++) {
    g.add(ring(0.037, 0.007, -0.11 + i * 0.06, m.accent));
  }
  // Pommel: gold disc + big jewel.
  const pommel = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.04, 0.045, 20), m.accent);
  pommel.position.y = -0.16;
  pommel.castShadow = true;
  g.add(pommel);
  g.add(ball(0.042, 0, -0.215, 0, color === "w" ? m.sapphire : m.gem));
  return g;
}

// Shared turned base every Staunton piece stands on.
function baseProfile(baseR: number): Pt[] {
  return [
    [0, 0],
    [baseR * 0.92, 0],
    [baseR, 0.03],
    [baseR, 0.09],
    [baseR * 0.9, 0.14],
    [baseR * 0.78, 0.17],
    [baseR * 0.82, 0.22],
    [baseR * 0.7, 0.27],
  ];
}

function buildPawn(m: PieceMaterials): THREE.Group {
  const g = new THREE.Group();
  g.add(lathe([
    ...baseProfile(0.3),
    [0.17, 0.34], [0.145, 0.44], [0.19, 0.5], [0.2, 0.55], [0.15, 0.6], [0.1, 0.63], [0, 0.64],
  ], m.body));
  g.add(ring(0.185, 0.018, 0.525, m.accent));
  beadRing(g, 12, 0.175, 0.47, 0.022, m.accent);
  g.add(ball(0.165, 0, 0.76, 0, m.body));
  g.add(ring(0.163, 0.014, 0.76, m.accent));
  // Helmet crest sweeping front-to-back over the head.
  const crest = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.03, 12, 32, Math.PI), m.accent);
  crest.rotation.y = Math.PI / 2;
  crest.position.y = 0.78;
  crest.castShadow = true;
  g.add(crest);
  g.add(ball(0.04, 0, 0.95, 0, m.emerald));
  feltBase(g, m, 0.3);
  return g;
}

function buildRook(m: PieceMaterials): THREE.Group {
  const g = new THREE.Group();
  g.add(lathe([
    ...baseProfile(0.33),
    [0.21, 0.36], [0.195, 0.52], [0.21, 0.62], [0.26, 0.68], [0.27, 0.74],
    [0.27, 0.92], [0.24, 0.92], [0.24, 0.86], [0, 0.86],
  ], m.body));
  g.add(ring(0.225, 0.02, 0.65, m.accent));
  // Merlons (battlements) around the rim.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const merlon = box(0.13, 0.15, 0.09, Math.cos(a) * 0.215, 0.975, Math.sin(a) * 0.215, m.body);
    merlon.rotation.y = -a + Math.PI / 2;
    g.add(merlon);
    g.add(ball(0.026, Math.cos(a) * 0.215, 1.065, Math.sin(a) * 0.215, m.accent));
  }
  g.add(ring(0.245, 0.016, 0.9, m.accent));
  beadRing(g, 14, 0.215, 0.6, 0.02, m.pearl);
  // Arrow slits on the tower walls.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const slit = box(0.04, 0.2, 0.03, Math.cos(a) * 0.255, 0.78, Math.sin(a) * 0.255, m.dark);
    slit.rotation.y = -a + Math.PI / 2;
    g.add(slit);
  }
  gemStuds(g, 0.33, m.gem);
  feltBase(g, m, 0.33);
  return g;
}

function buildBishop(m: PieceMaterials): THREE.Group {
  const g = new THREE.Group();
  g.add(lathe([
    ...baseProfile(0.32),
    [0.19, 0.36], [0.155, 0.52], [0.2, 0.6], [0.21, 0.66], [0.16, 0.71],
    [0.19, 0.8], [0.2, 0.92], [0.16, 1.05], [0.09, 1.16], [0.035, 1.22], [0, 1.23],
  ], m.body));
  g.add(ring(0.2, 0.02, 0.63, m.accent));
  // The diagonal mitre slit, inlaid dark with a gold edge.
  const slit = box(0.045, 0.34, 0.3, 0, 0.98, 0, m.dark);
  slit.rotation.z = 0.7;
  g.add(slit);
  const slitTrim = box(0.02, 0.36, 0.31, 0.035, 0.98, 0, m.accent);
  slitTrim.rotation.z = 0.7;
  g.add(slitTrim);
  beadRing(g, 14, 0.2, 0.7, 0.022, m.pearl);
  g.add(ring(0.185, 0.016, 0.82, m.accent));
  // Emerald band around the mitre.
  beadRing(g, 10, 0.185, 0.88, 0.026, m.emerald);
  g.add(ball(0.055, 0, 1.28, 0, m.accent));
  g.add(ball(0.034, 0, 1.37, 0, m.emerald));
  gemStuds(g, 0.32, m.emerald);
  feltBase(g, m, 0.32);
  return g;
}

function buildQueen(m: PieceMaterials): THREE.Group {
  const g = new THREE.Group();
  g.add(lathe([
    ...baseProfile(0.35),
    [0.21, 0.38], [0.16, 0.58], [0.145, 0.74], [0.2, 0.84], [0.21, 0.9],
    [0.15, 0.96], [0.17, 1.04], [0.24, 1.14], [0.27, 1.24], [0.25, 1.3],
    [0.16, 1.26], [0.08, 1.24], [0, 1.24],
  ], m.body));
  g.add(ring(0.2, 0.02, 0.87, m.accent));
  // Coronet: gold balls on points, ruby drops hanging between them.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.add(ball(0.042, Math.cos(a) * 0.245, 1.345, Math.sin(a) * 0.245, m.accent));
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.11, 12), m.body);
    spike.position.set(Math.cos(a) * 0.245, 1.29, Math.sin(a) * 0.245);
    spike.castShadow = true;
    g.add(spike);
    const a2 = a + Math.PI / 8;
    g.add(ball(0.03, Math.cos(a2) * 0.26, 1.22, Math.sin(a2) * 0.26, m.gem));
  }
  // Crown arches meeting at the center jewel.
  for (const rotY of [0, Math.PI / 2]) {
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.02, 12, 36, Math.PI), m.accent);
    arch.rotation.y = rotY;
    arch.position.y = 1.3;
    arch.castShadow = true;
    g.add(arch);
  }
  g.add(ball(0.065, 0, 1.47, 0, m.accent));
  g.add(ball(0.052, 0, 1.56, 0, m.amethyst));
  beadRing(g, 16, 0.205, 0.93, 0.026, m.pearl);
  beadRing(g, 12, 0.165, 0.78, 0.02, m.accent);
  // Sapphire necklace drop at the front.
  g.add(ball(0.04, 0, 0.86, 0.21, m.sapphire));
  gemStuds(g, 0.35, m.amethyst);
  feltBase(g, m, 0.35);
  return g;
}

function buildKing(m: PieceMaterials): THREE.Group {
  const g = new THREE.Group();
  g.add(lathe([
    ...baseProfile(0.36),
    [0.22, 0.4], [0.17, 0.62], [0.155, 0.8], [0.21, 0.9], [0.22, 0.97],
    [0.16, 1.03], [0.19, 1.12], [0.23, 1.22], [0.22, 1.32], [0.15, 1.4],
    [0.07, 1.44], [0, 1.45],
  ], m.body));
  g.add(ring(0.21, 0.022, 0.935, m.accent));
  g.add(ring(0.215, 0.016, 1.27, m.accent));
  // Crown arches rising to the cross.
  for (const rotY of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.024, 12, 36, Math.PI), m.accent);
    arch.rotation.y = rotY;
    arch.position.y = 1.34;
    arch.castShadow = true;
    g.add(arch);
  }
  beadRing(g, 8, 0.2, 1.36, 0.03, m.gem);
  // Gold cross finial with a ruby at its heart.
  g.add(box(0.055, 0.26, 0.055, 0, 1.62, 0, m.accent));
  g.add(box(0.17, 0.055, 0.055, 0, 1.64, 0, m.accent));
  g.add(ball(0.042, 0, 1.64, 0, m.gem));
  beadRing(g, 16, 0.215, 1.0, 0.027, m.pearl);
  beadRing(g, 12, 0.175, 0.84, 0.02, m.accent);
  g.add(ball(0.045, 0, 0.92, 0.22, m.gem));
  gemStuds(g, 0.36, m.gem);
  feltBase(g, m, 0.36);
  return g;
}

function buildKnight(m: PieceMaterials): THREE.Group {
  const g = new THREE.Group();
  g.add(lathe([
    ...baseProfile(0.33),
    [0.24, 0.3], [0.26, 0.36], [0.2, 0.4], [0, 0.4],
  ], m.body));
  g.add(ring(0.245, 0.02, 0.33, m.accent));

  // Horse-head profile facing -x, extruded with a bevel.
  const s = new THREE.Shape();
  s.moveTo(-0.3, 0.34); // muzzle underside
  s.quadraticCurveTo(-0.38, 0.4, -0.37, 0.52); // nose front
  s.quadraticCurveTo(-0.36, 0.62, -0.26, 0.72); // face
  s.quadraticCurveTo(-0.18, 0.86, -0.1, 0.94); // forehead
  s.lineTo(-0.13, 1.1); // front ear
  s.lineTo(-0.02, 1.0);
  s.lineTo(0.06, 1.12); // back ear
  s.lineTo(0.13, 0.98);
  s.quadraticCurveTo(0.3, 0.9, 0.34, 0.68); // mane curve
  s.quadraticCurveTo(0.37, 0.48, 0.3, 0.34); // back of neck
  s.lineTo(0.28, 0.3);
  s.lineTo(-0.08, 0.3); // chest base
  s.quadraticCurveTo(-0.14, 0.44, -0.2, 0.5); // jaw / throat
  s.quadraticCurveTo(-0.26, 0.44, -0.3, 0.34);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.3,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.04,
    bevelSegments: 3,
    curveSegments: 24,
  });
  geo.translate(0, 0, -0.15);
  const head = new THREE.Mesh(geo, m.body);
  head.position.y = 0.12;
  head.castShadow = true;
  head.receiveShadow = true;
  g.add(head);

  // Mane ridge: a thinner extruded crest along the back of the neck.
  const mane = new THREE.Shape();
  mane.moveTo(0.1, 1.06);
  mane.quadraticCurveTo(0.34, 0.94, 0.39, 0.66);
  mane.quadraticCurveTo(0.42, 0.46, 0.34, 0.3);
  mane.lineTo(0.24, 0.32);
  mane.quadraticCurveTo(0.3, 0.55, 0.27, 0.78);
  mane.quadraticCurveTo(0.24, 0.95, 0.1, 1.06);
  const maneGeo = new THREE.ExtrudeGeometry(mane, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 2,
    curveSegments: 20,
  });
  maneGeo.translate(0, 0, -0.06);
  const maneMesh = new THREE.Mesh(maneGeo, m.accent);
  maneMesh.position.y = 0.12;
  maneMesh.castShadow = true;
  g.add(maneMesh);

  // Eyes + nostrils, with gold eye-rings.
  for (const side of [-1, 1]) {
    g.add(ball(0.028, -0.13, 1.0, side * 0.185, m.dark));
    g.add(ball(0.02, -0.34, 0.6, side * 0.13, m.dark));
    const eyeRing = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 10, 24), m.accent);
    eyeRing.position.set(-0.13, 1.0, side * 0.19);
    g.add(eyeRing);
  }
  // Chest medallion.
  g.add(ball(0.05, -0.16, 0.42, 0, m.gem));
  beadRing(g, 14, 0.25, 0.37, 0.021, m.pearl);
  gemStuds(g, 0.33, m.sapphire);
  feltBase(g, m, 0.33);
  return g;
}

const BUILDERS: Record<PieceType, (m: PieceMaterials) => THREE.Group> = {
  p: buildPawn,
  n: buildKnight,
  b: buildBishop,
  r: buildRook,
  q: buildQueen,
  k: buildKing,
};

/** Build one detailed 3D piece model. Origin at the centre of its base. */
export function buildPiece(type: PieceType, color: Color): THREE.Group {
  const group = BUILDERS[type](pieceMaterials(color));
  group.traverse((obj) => {
    obj.userData.pieceType = type;
    obj.userData.pieceColor = color;
  });
  return group;
}

export const PIECE_HEIGHT: Record<PieceType, number> = {
  p: 0.99, n: 1.24, b: 1.41, r: 1.09, q: 1.62, k: 1.75,
};

export const PIECE_INFO: Record<PieceType, { name: string; move: string }> = {
  k: { name: "King", move: "Moves 1 square in any direction. Protecting the king is the whole game — checkmate means defeat." },
  q: { name: "Queen", move: "The most powerful piece — moves any number of squares straight or diagonally." },
  r: { name: "Rook", move: "Moves any number of squares forward, backward, left or right. Guards the king in castling." },
  b: { name: "Bishop", move: "Moves any number of squares diagonally. One bishop stays on light squares, the other on dark squares." },
  n: { name: "Knight", move: "Moves in an L-shape — 2 squares straight, 1 square to the side. It can jump over other pieces." },
  p: { name: "Pawn", move: "Moves 1 square forward (2 on its first move) and captures diagonally. On the last rank it can promote to a Queen." },
};
