import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Color, GameState, Move, PieceType } from "../../../server/src/chess";
import { fileOf, rankOf } from "../../../server/src/chess";
import { buildPiece, buildSword, setLowQualityMaterials } from "./pieces";

export type ShowcaseAnim = { type: "move" | "capture" | "select"; nonce: number };

interface BoardProps {
  mode: "board";
  state: GameState;
  orientation: Color;
  selected: number | null;
  targets: Move[];
  lastMove: { from: number; to: number } | null;
  checkSquare: number | null;
  interactive: boolean;
  autoRotate?: boolean;
  /** Gold confetti celebration (player just won). */
  celebrate?: boolean;
  /** Suggested move to glow on the board (computer-game hint). */
  hintMove?: { from: number; to: number } | null;
  /** Bump to swing the camera back to the home angle. */
  viewReset?: number;
  onSquareTap?: (sq: number) => void;
}
interface ShowcaseProps {
  mode: "showcase";
  piece: PieceType;
  color: Color;
  anim: ShowcaseAnim | null;
  autoRotate: boolean;
}
export type SceneProps = BoardProps | ShowcaseProps;

const BOARD_TOP = 0.09;
const sqPos = (sq: number) =>
  new THREE.Vector3(fileOf(sq) - 3.5, BOARD_TOP, 3.5 - rankOf(sq));

interface Anim {
  obj: THREE.Object3D;
  from: THREE.Vector3;
  to: THREE.Vector3;
  start: number;
  dur: number;
  arc: number;
  topple?: boolean;
  fade?: boolean;
  onDone?: () => void;
  /** Custom per-frame driver (k = 0..1); overrides the default lerp. */
  update?: (k: number) => void;
}

interface SceneApi {
  setBoard: (state: GameState, lastMove: { from: number; to: number } | null) => void;
  setHighlights: (
    selected: number | null,
    targets: Move[],
    lastMove: { from: number; to: number } | null,
    checkSquare: number | null,
    hintMove?: { from: number; to: number } | null,
  ) => void;
  setOrientation: (o: Color) => void;
  setMode: (mode: "board" | "showcase") => void;
  setShowcase: (piece: PieceType, color: Color) => void;
  playShowcase: (type: ShowcaseAnim["type"]) => void;
  setAutoRotate: (on: boolean) => void;
  celebrate: () => void;
  resetView: (o: Color) => void;
  dispose: () => void;
}

function labelTexture(text: string): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#c9a227";
    g.font = "bold 72px Georgia, serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 64, 68);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/** Procedural marble texture: warm ivory with soft gold-grey veins. */
function marbleTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const g = canvas.getContext("2d");
  if (g) {
    const grad = g.createLinearGradient(0, 0, 256, 256);
    grad.addColorStop(0, "#f8ecd2");
    grad.addColorStop(0.5, "#f2dfba");
    grad.addColorStop(1, "#ecd3a4");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = `rgba(${150 + Math.random() * 60},${115 + Math.random() * 40},60,${0.08 + Math.random() * 0.16})`;
      g.lineWidth = 0.6 + Math.random() * 1.8;
      g.beginPath();
      let x = Math.random() * 256;
      let y = -10;
      g.moveTo(x, y);
      while (y < 266) {
        x += (Math.random() - 0.5) * 46;
        y += 22 + Math.random() * 30;
        g.lineTo(x, y);
      }
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Procedural walnut texture: rich brown grain streaks. */
function walnutTexture(base: string, streak: string, light: string): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = base;
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 90; i++) {
      const y = Math.random() * 256;
      g.strokeStyle = Math.random() > 0.35 ? streak : light;
      g.globalAlpha = 0.1 + Math.random() * 0.28;
      g.lineWidth = 0.7 + Math.random() * 3.2;
      g.beginPath();
      g.moveTo(-8, y);
      for (let x = 0; x <= 264; x += 24) {
        g.lineTo(x, y + Math.sin(x * 0.05 + i) * 3.5 + (Math.random() - 0.5) * 3);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function createScene(container: HTMLDivElement, onTap: (sq: number) => void): SceneApi {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  // Software rasterizers (headless/audit browsers, very old devices) get a
  // lighter pipeline so the page stays responsive everywhere.
  const glInfo = renderer.getContext().getExtension("WEBGL_debug_renderer_info");
  const glName = glInfo
    ? String(renderer.getContext().getParameter(glInfo.UNMASKED_RENDERER_WEBGL))
    : "";
  const softwareGL = /swiftshader|llvmpipe|software/i.test(glName);
  setLowQualityMaterials(softwareGL);
  renderer.setPixelRatio(softwareGL ? 0.8 : Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "none";

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0d16);
  // Studio environment reflections — gold, ivory and obsidian pick up
  // real specular highlights instead of looking flat.
  try {
    if (softwareGL) throw new Error("env off on software GL");
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.65;
    pmrem.dispose();
  } catch {
    // Environment is an enhancement; lights alone still carry the scene.
  }
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 6.4, 9.4);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.85;
  controls.zoomSpeed = 0.9;
  controls.enablePan = false;
  controls.minDistance = 5.5;
  controls.maxDistance = 17;
  controls.maxPolarAngle = 1.32;
  controls.minPolarAngle = 0.25;
  controls.autoRotateSpeed = 1.1;

  // Lights: warm key with shadows, cool fill, gold rim, candle glows.
  scene.add(new THREE.HemisphereLight(0xe8eeff, 0x2a1c10, 0.95));
  const key = new THREE.DirectionalLight(0xfff3da, 3.1);
  key.position.set(6, 11, 5);
  key.castShadow = !softwareGL;
  const shadowSize = !softwareGL && window.innerWidth >= 900 ? 2048 : 1024;
  key.shadow.mapSize.set(shadowSize, shadowSize);
  key.shadow.radius = 2;
  key.shadow.normalBias = 0.02;
  key.shadow.camera.left = -7;
  key.shadow.camera.right = 7;
  key.shadow.camera.top = 7;
  key.shadow.camera.bottom = -7;
  key.shadow.bias = -0.0004;
  scene.add(key);
  const rim = new THREE.PointLight(0xc9a227, 45, 30);
  rim.position.set(-7, 4.5, -6);
  scene.add(rim);
  const fill = new THREE.PointLight(0x8fb4ff, 18, 30);
  fill.position.set(7, 3.5, -5);
  scene.add(fill);
  // Two candle glows flanking the board; intensity flickers in the loop.
  const candles: THREE.PointLight[] = [];
  for (const cx of [-6.4, 6.4]) {
    const candle = new THREE.PointLight(0xff9a3c, 8, 16, 1.9);
    candle.position.set(cx, 1.6, 3.4);
    scene.add(candle);
    candles.push(candle);
  }
  // Ground fading into the backdrop.
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(34, 48),
    new THREE.MeshStandardMaterial({ color: 0x0d1019, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.62;
  ground.receiveShadow = true;
  scene.add(ground);
  // Circular podium stage the board sits on, with a glowing gold rim.
  const podium = new THREE.Mesh(
    new THREE.CylinderGeometry(7.6, 8.1, 0.34, 72),
    softwareGL
      ? new THREE.MeshStandardMaterial({ color: 0x141927, roughness: 0.45, metalness: 0.2 })
      : new THREE.MeshPhysicalMaterial({
          color: 0x141927, roughness: 0.28, metalness: 0.25,
          clearcoat: 0.7, clearcoatRoughness: 0.25,
        }),
  );
  podium.position.y = -0.46;
  podium.receiveShadow = true;
  scene.add(podium);
  const podiumRim = new THREE.Mesh(
    new THREE.TorusGeometry(7.62, 0.035, 12, 96),
    new THREE.MeshStandardMaterial({
      color: 0xc9a227, emissive: 0x8a6d14, emissiveIntensity: 0.45,
      roughness: 0.3, metalness: 0.8,
    }),
  );
  podiumRim.rotation.x = Math.PI / 2;
  podiumRim.position.y = -0.3;
  scene.add(podiumRim);

  // Floating gold dust.
  const dustCount = 70;
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 4 + Math.random() * 9;
    dustPos[i * 3] = Math.cos(a) * r;
    dustPos[i * 3 + 1] = Math.random() * 5.5;
    dustPos[i * 3 + 2] = Math.sin(a) * r;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const spriteCanvas = document.createElement("canvas");
  spriteCanvas.width = spriteCanvas.height = 64;
  const sg = spriteCanvas.getContext("2d");
  if (sg) {
    const grad = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,220,150,1)");
    grad.addColorStop(1, "rgba(255,220,150,0)");
    sg.fillStyle = grad;
    sg.fillRect(0, 0, 64, 64);
  }
  const dust = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({
      size: 0.11,
      map: new THREE.CanvasTexture(spriteCanvas),
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    }),
  );
  scene.add(dust);
  // Rising embers drifting up around the podium.
  const emberCount = 36;
  const emberPos = new Float32Array(emberCount * 3);
  const emberSpeed = new Float32Array(emberCount);
  for (let i = 0; i < emberCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 4.6 + Math.random() * 4.5;
    emberPos[i * 3] = Math.cos(a) * r;
    emberPos[i * 3 + 1] = Math.random() * 6;
    emberPos[i * 3 + 2] = Math.sin(a) * r;
    emberSpeed[i] = 0.25 + Math.random() * 0.55;
  }
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute("position", new THREE.BufferAttribute(emberPos, 3));
  const embers = new THREE.Points(
    emberGeo,
    new THREE.PointsMaterial({
      size: 0.09, color: 0xffa94d,
      map: new THREE.CanvasTexture(spriteCanvas),
      transparent: true, opacity: 0.45,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  scene.add(embers);

  // ---- Board ----
  const boardGroup = new THREE.Group();
  scene.add(boardGroup);
  const lightSq = softwareGL
    ? new THREE.MeshStandardMaterial({ map: marbleTexture(), roughness: 0.35 })
    : new THREE.MeshPhysicalMaterial({
        map: marbleTexture(), roughness: 0.3,
        clearcoat: 0.5, clearcoatRoughness: 0.25,
      });
  const darkSq = softwareGL
    ? new THREE.MeshStandardMaterial({
        map: walnutTexture("#4e2c14", "#301806", "#7a4a22"), roughness: 0.38,
      })
    : new THREE.MeshPhysicalMaterial({
        map: walnutTexture("#4e2c14", "#301806", "#7a4a22"), roughness: 0.34,
        clearcoat: 0.5, clearcoatRoughness: 0.25,
      });
  const squareGeo = new RoundedBoxGeometry(0.985, 0.18, 0.985, 2, 0.025);
  const squareMeshes: THREE.Mesh[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const mesh = new THREE.Mesh(squareGeo, (fileOf(sq) + rankOf(sq)) % 2 === 1 ? lightSq : darkSq);
    const pos = sqPos(sq);
    mesh.position.set(pos.x, 0, pos.z);
    mesh.receiveShadow = true;
    mesh.userData.square = sq;
    boardGroup.add(mesh);
    squareMeshes.push(mesh);
  }
  // Walnut frame with gold inlay lines.
  const frameTex = walnutTexture("#38200f", "#221104", "#5d3a1c");
  frameTex.repeat.set(3, 3);
  const frame = new THREE.Mesh(
    new RoundedBoxGeometry(9.5, 0.34, 9.5, 3, 0.06),
    softwareGL
      ? new THREE.MeshStandardMaterial({ map: frameTex, roughness: 0.38 })
      : new THREE.MeshPhysicalMaterial({
          map: frameTex, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.25,
        }),
  );
  frame.position.y = -0.15;
  frame.receiveShadow = true;
  frame.castShadow = true;
  boardGroup.add(frame);
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xc9a227, roughness: 0.3, metalness: 0.65,
  });
  for (const [w, d, x, z] of [
    [8.35, 0.045, 0, 4.18], [8.35, 0.045, 0, -4.18],
    [0.045, 8.35, 4.18, 0], [0.045, 8.35, -4.18, 0],
  ] as const) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, d), goldMat);
    trim.position.set(x, 0.03, z);
    boardGroup.add(trim);
  }
  // Gold corner finials + a lower gold skirt line around the frame.
  for (const [cx, cz] of [[-4.62, -4.62], [4.62, -4.62], [-4.62, 4.62], [4.62, 4.62]] as const) {
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 18), goldMat);
    finial.position.set(cx, 0.1, cz);
    finial.castShadow = true;
    boardGroup.add(finial);
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 16), goldMat);
    spike.position.set(cx, 0.3, cz);
    spike.castShadow = true;
    boardGroup.add(spike);
  }
  for (const [w, d, x, z] of [
    [9.52, 0.05, 0, 4.72], [9.52, 0.05, 0, -4.72],
    [0.05, 9.52, 4.72, 0], [0.05, 9.52, -4.72, 0],
  ] as const) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(w, 0.045, d), goldMat);
    skirt.position.set(x, -0.24, z);
    boardGroup.add(skirt);
  }
  // Coordinate labels (rotate with orientation).
  const labels = new THREE.Group();
  const labelGeo = new THREE.PlaneGeometry(0.34, 0.34);
  for (let f = 0; f < 8; f++) {
    const mat = new THREE.MeshBasicMaterial({
      map: labelTexture("abcdefgh"[f] as string), transparent: true,
    });
    const plane = new THREE.Mesh(labelGeo, mat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(f - 3.5, 0.035, 4.48);
    labels.add(plane);
  }
  for (let r = 0; r < 8; r++) {
    const mat = new THREE.MeshBasicMaterial({
      map: labelTexture(String(r + 1)), transparent: true,
    });
    const plane = new THREE.Mesh(labelGeo, mat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(-4.48, 0.035, 3.5 - r);
    labels.add(plane);
  }
  boardGroup.add(labels);

  const piecesGroup = new THREE.Group();
  boardGroup.add(piecesGroup);
  const highlightGroup = new THREE.Group();
  boardGroup.add(highlightGroup);

  // ---- Showcase pedestal ----
  const showcaseGroup = new THREE.Group();
  showcaseGroup.visible = false;
  scene.add(showcaseGroup);
  const pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(1.15, 1.35, 0.5, 48),
    new THREE.MeshStandardMaterial({
      map: walnutTexture("#2e1a0c", "#180b02", "#4c2f16"), roughness: 0.32,
    }),
  );
  pedestal.position.y = -0.05;
  pedestal.castShadow = true;
  pedestal.receiveShadow = true;
  showcaseGroup.add(pedestal);
  const pedTop = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.02, 0.06, 48), darkSq);
  pedTop.position.y = 0.23;
  pedTop.receiveShadow = true;
  showcaseGroup.add(pedTop);
  const pedRing = new THREE.Mesh(new THREE.TorusGeometry(1.16, 0.035, 16, 64), goldMat);
  pedRing.rotation.x = Math.PI / 2;
  pedRing.position.y = 0.2;
  showcaseGroup.add(pedRing);
  const heroHolder = new THREE.Group();
  heroHolder.position.y = 0.26;
  showcaseGroup.add(heroHolder);
  const selectRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.52, 0.035, 16, 64),
    new THREE.MeshStandardMaterial({
      color: 0x3fb68b, emissive: 0x3fb68b, emissiveIntensity: 1.4,
      transparent: true, opacity: 0,
    }),
  );
  selectRing.rotation.x = Math.PI / 2;
  selectRing.position.y = 0.29;
  showcaseGroup.add(selectRing);

  // ---- Animation engine ----
  const anims: Anim[] = [];
  const timers: number[] = [];
  let showcaseToken = 0;
  const later = (fn: () => void, ms: number) => {
    timers.push(window.setTimeout(fn, ms));
  };
  function animate(obj: THREE.Object3D, to: THREE.Vector3, dur: number, arc: number,
    opts: Partial<Anim> = {}) {
    anims.push({
      obj, from: obj.position.clone(), to: to.clone(),
      start: performance.now(), dur: reduced ? Math.min(dur, 250) : dur, arc, ...opts,
    });
  }
  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
  const easeIn = (t: number) => t * t * t;
  const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);
  const easeOutBack = (t: number) => {
    const c = 1.70158;
    return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
  };
  const easeOutBounce = (t: number) => {
    const n = 7.5625;
    const d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  };
  /** Damped spring oscillation for landing squash-and-settle. */
  const springWobble = (t: number) =>
    Math.sin(t * Math.PI * 3.2) * Math.pow(1 - t, 2.2);

  // ---- Impact FX: shattering shards, shockwave rings, camera shake ----
  const fxGroup = new THREE.Group();
  scene.add(fxGroup);
  interface Shard {
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    rotVel: THREE.Vector3;
    start: number;
    dur: number;
  }
  const shards: Shard[] = [];
  const rings: { mesh: THREE.Mesh; start: number; dur: number }[] = [];
  const sparks: Shard[] = [];
  const slashes: { mesh: THREE.Mesh; start: number; dur: number }[] = [];
  const flash = new THREE.PointLight(0xffd27a, 0, 9, 1.8);
  scene.add(flash);
  let shakeUntil = 0;
  let shakeAmp = 0;
  // Hit-stop: a brief freeze-frame at the moment of a capture strike.
  let hitStopUntil = 0;
  // Rook torch flames registered from built pieces, flickered per frame.
  let flames: { mesh: THREE.Mesh; phase: number }[] = [];
  function registerFlames(root: THREE.Object3D) {
    root.traverse((o) => {
      if (o.userData.flame) {
        flames.push({ mesh: o as THREE.Mesh, phase: Math.random() * Math.PI * 2 });
      }
    });
  }

  // Soft-particle pool: landing dust, capture smoke, magic sparkles, trails.
  const puffCanvas = document.createElement("canvas");
  puffCanvas.width = puffCanvas.height = 64;
  const pg = puffCanvas.getContext("2d");
  if (pg) {
    const grad = pg.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.55, "rgba(255,255,255,0.45)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    pg.fillStyle = grad;
    pg.fillRect(0, 0, 64, 64);
  }
  const puffTexture = new THREE.CanvasTexture(puffCanvas);
  interface Puff {
    sprite: THREE.Sprite;
    vel: THREE.Vector3;
    start: number;
    dur: number;
    fromScale: number;
    toScale: number;
    opacity: number;
    gravity: number;
  }
  const puffs: Puff[] = [];
  function spawnPuff(
    at: THREE.Vector3, color: number, opts: {
      count?: number; speed?: number; up?: number; size?: number;
      grow?: number; opacity?: number; dur?: number; gravity?: number;
      additive?: boolean;
    } = {},
  ) {
    const count = reduced ? Math.ceil((opts.count ?? 8) / 2) : (opts.count ?? 8);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: puffTexture, color, transparent: true,
        opacity: opts.opacity ?? 0.5, depthWrite: false,
        blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(at).add(new THREE.Vector3(
        (Math.random() - 0.5) * 0.24, Math.random() * 0.14, (Math.random() - 0.5) * 0.24,
      ));
      const size = (opts.size ?? 0.34) * (0.7 + Math.random() * 0.7);
      sprite.scale.setScalar(size);
      fxGroup.add(sprite);
      const a = Math.random() * Math.PI * 2;
      const speed = (opts.speed ?? 0.8) * (0.4 + Math.random() * 0.9);
      puffs.push({
        sprite,
        vel: new THREE.Vector3(
          Math.cos(a) * speed,
          (opts.up ?? 0.7) * (0.5 + Math.random()),
          Math.sin(a) * speed,
        ),
        start: performance.now(),
        dur: opts.dur ?? 700,
        fromScale: size,
        toScale: size * (opts.grow ?? 2.4),
        opacity: opts.opacity ?? 0.5,
        gravity: opts.gravity ?? -0.35,
      });
    }
  }
  /** Glowing trail dot left behind a gliding piece. */
  function spawnTrail(at: THREE.Vector3, color: number) {
    if (reduced) return;
    const mat = new THREE.SpriteMaterial({
      map: puffTexture, color, transparent: true, opacity: 0.32,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(at);
    sprite.scale.setScalar(0.3);
    fxGroup.add(sprite);
    puffs.push({
      sprite, vel: new THREE.Vector3(0, 0.12, 0),
      start: performance.now(), dur: 460,
      fromScale: 0.24, toScale: 0.05, opacity: 0.32, gravity: 0,
    });
  }

  // Victory confetti: gold / crimson / ivory flakes raining over the board.
  interface Confetti {
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    rotVel: THREE.Vector3;
    start: number;
    dur: number;
  }
  const confetti: Confetti[] = [];
  function spawnConfetti() {
    const colors = [0xd4af37, 0xf3ead8, 0x9f1239, 0x3fb68b, 0x7c6cff];
    const count = reduced ? 30 : 130;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.09, 0.15),
        new THREE.MeshBasicMaterial({
          color: colors[i % colors.length] as number,
          side: THREE.DoubleSide, transparent: true,
        }),
      );
      mesh.position.set(
        (Math.random() - 0.5) * 8.5,
        4.6 + Math.random() * 2.4,
        (Math.random() - 0.5) * 8.5,
      );
      mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      fxGroup.add(mesh);
      confetti.push({
        mesh,
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.7, -0.9 - Math.random() * 0.9, (Math.random() - 0.5) * 0.7),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9,
        ),
        start: performance.now() + Math.random() * 650,
        dur: 3400,
      });
    }
    spawnRing(new THREE.Vector3(0, BOARD_TOP, 0), 0xd4af37);
    spawnPuff(new THREE.Vector3(0, 1.1, 0), 0xffd27a, {
      count: 26, speed: 2.2, up: 1.6, size: 0.3, opacity: 0.7,
      dur: 1100, additive: true, gravity: -0.8,
    });
  }

  function spawnShards(at: THREE.Vector3, material: THREE.Material, count = 16) {
    for (let i = 0; i < count; i++) {
      const size = 0.05 + Math.random() * 0.09;
      const mesh = new THREE.Mesh(
        new THREE.TetrahedronGeometry(size),
        (material as THREE.MeshStandardMaterial).clone(),
      );
      (mesh.material as THREE.Material).transparent = true;
      mesh.position.copy(at).add(new THREE.Vector3(
        (Math.random() - 0.5) * 0.3, Math.random() * 0.55, (Math.random() - 0.5) * 0.3,
      ));
      mesh.castShadow = true;
      fxGroup.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const speed = 1.1 + Math.random() * 1.9;
      shards.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(a) * speed, 2.1 + Math.random() * 1.8, Math.sin(a) * speed),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14,
        ),
        start: performance.now(),
        dur: reduced ? 350 : 780,
      });
    }
  }

  function spawnRing(at: THREE.Vector3, color: number) {
    for (const [delay, tube, opacity] of [[0, 0.04, 0.95], [110, 0.022, 0.6]] as const) {
      const mesh = new THREE.Mesh(
        new THREE.TorusGeometry(0.3, tube, 12, 56),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
      );
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(at.x, BOARD_TOP + 0.05, at.z);
      fxGroup.add(mesh);
      rings.push({ mesh, start: performance.now() + delay, dur: reduced ? 300 : 640 });
    }
  }

  /** Golden sparks bursting from the sword cut. */
  function spawnSparks(at: THREE.Vector3) {
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (let i = 0; i < 42; i++) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.016, 0.16), sparkMat.clone());
      mesh.position.copy(at);
      mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      fxGroup.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const speed = 1.6 + Math.random() * 2.6;
      sparks.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(a) * speed, 1.4 + Math.random() * 2.2, Math.sin(a) * speed),
        rotVel: new THREE.Vector3((Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20, 0),
        start: performance.now(),
        dur: reduced ? 300 : 620,
      });
    }
  }

  /** Crescent slash arc left hanging in the air where the blade cut. */
  function spawnSlash(at: THREE.Vector3, dir: THREE.Vector3) {
    const geo = new THREE.RingGeometry(0.55, 1.05, 40, 1, -0.4, 2.1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfff3cf, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(at.x, at.y + 0.72, at.z);
    mesh.rotation.y = Math.atan2(dir.x, dir.z);
    mesh.rotation.z = 2.35;
    fxGroup.add(mesh);
    slashes.push({ mesh, start: performance.now(), dur: reduced ? 280 : 480 });
    // Second, tighter arc chasing the first — a double-cut afterimage.
    const echo = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.78, 40, 1, -0.4, 2.1),
      new THREE.MeshBasicMaterial({
        color: 0xffd27a, transparent: true, opacity: 0.8,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    echo.position.set(at.x, at.y + 0.62, at.z);
    echo.rotation.y = Math.atan2(dir.x, dir.z);
    echo.rotation.z = 2.7;
    fxGroup.add(echo);
    slashes.push({ mesh: echo, start: performance.now() + 90, dur: reduced ? 280 : 460 });
    flash.position.set(at.x, at.y + 0.9, at.z);
    flash.intensity = 42;
  }

  function shake(amp: number, ms: number) {
    if (reduced) return;
    shakeAmp = amp;
    shakeUntil = performance.now() + ms;
  }

  /**
   * True 3D piece movement with per-piece personality: the knight leaps
   * and rears, the queen rises and spins regally, the rook slides low
   * kicking up dust, the pawn marches in little hops, the bishop glides
   * on an emerald trail, the king moves slow and stately. Every glide
   * leans and turns into its travel direction, leaves a glowing trail,
   * and lands with dust, a shockwave ring and a springy squash-settle.
   * Captures wind up, draw the sword, strike with a hit-stop freeze,
   * slash arcs and sparks, then follow through and sheathe.
   */
  const PERSONALITY: Record<PieceType, {
    arc: number; baseDur: number; perDist: number; trail: number;
    lean: number; face: number; spin: number;
  }> = {
    p: { arc: 0.42, baseDur: 540, perDist: 70, trail: 0xffd9a0, lean: 0.14, face: 0.65, spin: 0 },
    n: { arc: 1.32, baseDur: 800, perDist: 0, trail: 0x6ea8ff, lean: 0.2, face: 0.5, spin: 0 },
    b: { arc: 0.8, baseDur: 680, perDist: 85, trail: 0x2fe6a8, lean: 0.22, face: 0.8, spin: 0 },
    r: { arc: 0.3, baseDur: 600, perDist: 115, trail: 0xd8b083, lean: 0.3, face: 0.85, spin: 0 },
    q: { arc: 1.02, baseDur: 900, perDist: 75, trail: 0xc084fc, lean: 0.16, face: 0.55, spin: 1 },
    k: { arc: 0.55, baseDur: 920, perDist: 60, trail: 0xffd27a, lean: 0.1, face: 0.4, spin: 0 },
  };

  function animateMove(
    obj: THREE.Object3D,
    from: THREE.Vector3,
    to: THREE.Vector3,
    opts: {
      capture?: boolean; hop?: boolean; spin?: boolean;
      swordColor?: Color; swordScale?: number; pieceType?: PieceType;
      onImpact?: () => void; onDone?: () => void;
    } = {},
  ) {
    const type = opts.pieceType ?? (opts.hop ? "n" : "p");
    const pers = PERSONALITY[type];
    const dist = from.distanceTo(to);
    const dur = reduced
      ? 300
      : opts.capture
        ? type === "q" ? 1080 : 920
        : Math.min(1150, pers.baseDur + dist * pers.perDist);
    const arc = pers.arc + Math.min(0.3, dist * 0.05);
    const dir = to.clone().sub(from).setY(0);
    if (dir.lengthSq() < 0.001) dir.set(0, 0, -1);
    dir.normalize();
    const baseScale = obj.scale.x;
    const baseRotY = obj.rotation.y;
    const facing = Math.atan2(dir.x, dir.z);
    let yawDiff = facing - baseRotY;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    let impacted = false;
    let lastTrailAt = 0;
    // The attacker's sword: drawn during the wind-up, swung in the strike.
    let sword: THREE.Group | null = null;
    const swordScale = opts.swordScale ?? 1;
    if (opts.capture && opts.swordColor) {
      sword = buildSword(opts.swordColor);
      sword.scale.setScalar(0.001);
      fxGroup.add(sword);
    }
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    anims.push({
      obj, from: from.clone(), to: to.clone(),
      start: performance.now(), dur, arc,
      onDone: opts.onDone,
      update(k) {
        let pos: THREE.Vector3;
        let lift: number;
        let lean: number;
        let turn = 0;
        if (opts.capture && k < 0.32) {
          // Wind-up: pull back, crouch and rise, gathering force.
          const w = easeOutQuart(k / 0.32);
          pos = from.clone().addScaledVector(dir, -0.36 * w);
          lift = 0.46 * w;
          lean = -0.26 * w;
          turn = yawDiff * 0.7 * w;
        } else if (opts.capture) {
          // Strike: accelerate hard into the target square.
          const t = (k - 0.32) / 0.68;
          const sCurve = easeIn(Math.min(1, t * 1.12));
          const windup = from.clone().addScaledVector(dir, -0.36);
          pos = windup.lerp(to, sCurve);
          lift = 0.46 * (1 - sCurve) + Math.sin(Math.PI * Math.min(1, sCurve * 1.1)) * 0.4;
          lean = -0.26 + 0.58 * Math.sin(Math.PI * Math.min(1, t * 1.15));
          turn = yawDiff * 0.7 * (1 - t);
          if (!impacted && k > 0.8) {
            impacted = true;
            if (!reduced) hitStopUntil = performance.now() + (type === "q" ? 135 : 85);
            spawnSlash(to, dir);
            spawnSparks(to.clone().add(new THREE.Vector3(0, 0.72, 0)));
            spawnPuff(to.clone().add(new THREE.Vector3(0, 0.45, 0)), 0x9a938c, {
              count: 10, speed: 0.9, up: 0.9, size: 0.4, opacity: 0.42, dur: 900,
            });
            opts.onImpact?.();
          }
        } else {
          const e = ease(k);
          pos = from.clone().lerp(to, e);
          // Lift quickly, glide, descend: sin curve sharpened at the ends.
          lift = Math.pow(Math.sin(Math.PI * e), 0.78) * arc;
          if (type === "p") {
            // Marching hops on top of the glide.
            lift += Math.abs(Math.sin(Math.PI * 2 * e)) * 0.09 * Math.sin(Math.PI * e);
          }
          lean = pers.lean * Math.sin(Math.PI * e) * Math.min(1, dist / 2);
          if (type === "n") lean = -0.62 * Math.sin(Math.PI * e); // rearing leap
          turn = yawDiff * pers.face * Math.sin(Math.PI * e);
          if (type === "p") turn += Math.sin(e * Math.PI * 4) * 0.07 * Math.sin(Math.PI * e);
          if (!impacted && k > 0.93) {
            impacted = true;
            // Landing dust burst at the destination square.
            spawnPuff(to.clone().add(new THREE.Vector3(0, 0.06, 0)), 0xcbb28a, {
              count: 9, speed: 0.85, up: 0.4, size: 0.3, opacity: 0.38, dur: 680,
            });
            opts.onImpact?.();
          }
        }
        obj.position.set(pos.x, to.y + lift, pos.z);
        // Glowing trail streaming behind the gliding piece.
        const nowMs = performance.now();
        if (k > 0.08 && k < 0.92 && nowMs - lastTrailAt > 26) {
          lastTrailAt = nowMs;
          const trailAt = obj.position.clone();
          trailAt.y += 0.22 * swordScale;
          if (type === "r" && !opts.capture) {
            spawnPuff(trailAt, 0xcbb28a, {
              count: 2, speed: 0.35, up: 0.25, size: 0.24, opacity: 0.32, dur: 620,
            });
          } else {
            spawnTrail(trailAt, pers.trail);
          }
        }
        if (sword) {
          // Grip rides at the attacker's right side, shoulder height.
          const grip = obj.position.clone()
            .addScaledVector(dir, 0.3 * swordScale)
            .addScaledVector(side, 0.34 * swordScale);
          grip.y = to.y + lift + 0.72 * swordScale;
          sword.position.copy(grip);
          sword.rotation.order = "YXZ";
          sword.rotation.y = facing;
          sword.rotation.z = 0.38; // diagonal cut angle
          if (k < 0.18) {
            // Draw: blade slides up out of the scabbard, glinting.
            const d = easeOutQuart(k / 0.18);
            sword.scale.setScalar(Math.max(0.001, d * swordScale));
            sword.rotation.x = 2.5 - 2.9 * d; // from pointing down-back to raised
            sword.position.y -= (1 - d) * 0.35 * swordScale;
          } else if (k < 0.5) {
            // Raise high overhead, gathering force.
            const r = easeOutQuart((k - 0.18) / 0.32);
            sword.scale.setScalar(swordScale);
            sword.rotation.x = -0.4 - 1.8 * r;
          } else if (k < 0.88) {
            // The slash: accelerate down through the victim.
            const sw = easeIn((k - 0.5) / 0.38);
            sword.rotation.x = -2.2 + 3.75 * sw;
          } else {
            // Follow-through, then the blade is sheathed (shrinks away).
            const f = (k - 0.88) / 0.12;
            sword.rotation.x = 1.55 + 0.5 * f;
            sword.scale.setScalar(Math.max(0.001, swordScale * (1 - f)));
          }
        }
        // Lean into (or away from) the direction of travel, turning to face it.
        obj.rotation.x = lean * dir.z;
        obj.rotation.z = -lean * dir.x;
        obj.rotation.y = baseRotY + turn;
        const spinTurns = opts.spin ? 1 : pers.spin;
        if (spinTurns && !opts.capture) {
          obj.rotation.y += ease(k) * Math.PI * 2 * spinTurns;
        }
        // Anticipation crouch, glide stretch, springy landing settle.
        let squash = 0;
        if (k < 0.14) squash = 0.1 * Math.sin((k / 0.14) * Math.PI);
        else if (k > 0.86) squash = -springWobble((k - 0.86) / 0.14) * 0.15;
        else squash = -0.05 * Math.sin(Math.PI * k);
        obj.scale.set(
          baseScale * (1 + squash * 0.55),
          baseScale * (1 - squash),
          baseScale * (1 + squash * 0.55),
        );
        if (k >= 1) {
          obj.position.copy(to);
          obj.rotation.x = 0;
          obj.rotation.z = 0;
          obj.rotation.y = baseRotY;
          obj.scale.setScalar(baseScale);
          if (sword) {
            fxGroup.remove(sword);
            sword = null;
          }
        }
      },
    });
  }

  /** The captured piece is knocked back, topples, shatters and fades. */
  function animateVictim(
    obj: THREE.Object3D,
    at: THREE.Vector3,
    knockDir: THREE.Vector3,
    material: THREE.Material,
    delayMs: number,
    parent: THREE.Group,
  ) {
    const baseRotY = obj.rotation.y;
    const startAt = performance.now() + (reduced ? 120 : delayMs);
    anims.push({
      obj, from: at.clone(), to: at.clone(),
      start: startAt, dur: reduced ? 300 : 760, arc: 0,
      onDone: () => parent.remove(obj),
      update(k) {
        const e = easeOut(k);
        obj.position.set(
          at.x + knockDir.x * 0.55 * e,
          at.y + Math.sin(Math.PI * Math.min(1, k * 1.4)) * 0.34 - 0.12 * e,
          at.z + knockDir.z * 0.55 * e,
        );
        // Topple away from the attacker.
        obj.rotation.x = knockDir.z * e * (Math.PI / 2) * 0.94;
        obj.rotation.z = -knockDir.x * e * (Math.PI / 2) * 0.94;
        obj.rotation.y = baseRotY + e * 0.7;
        obj.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) (mesh.material as THREE.Material).opacity = 1 - Math.max(0, (k - 0.35) / 0.65);
        });
      },
    });
    later(() => {
      spawnShards(at.clone().add(new THREE.Vector3(0, 0.15, 0)), material, 24);
      spawnRing(at, 0xe5484d);
      spawnPuff(at.clone().add(new THREE.Vector3(0, 0.4, 0)), 0x8f8a94, {
        count: 12, speed: 1.1, up: 1.1, size: 0.46, opacity: 0.4, dur: 1050,
      });
      shake(0.055, 280);
    }, reduced ? 120 : delayMs);
  }

  let prevBoard: GameState["board"] | null = null;
  let prevMoveCount = -1;
  let checkRing: THREE.Mesh | null = null;
  let selectedRing: THREE.Mesh | null = null;
  let orbitOrbs: THREE.Group | null = null;
  let orbitCenter = new THREE.Vector3();
  let targetMarkers: THREE.Mesh[] = [];
  let hintMats: THREE.Material[] = [];
  let lastMoveMats: THREE.Material[] = [];

  function clearGroup(group: THREE.Group) {
    while (group.children.length > 0) {
      const child = group.children[0] as THREE.Object3D;
      group.remove(child);
    }
  }

  const modelsBySquare = new Map<number, THREE.Group>();
  let liftedSquare: number | null = null;

  function setBoard(state: GameState, lastMove: { from: number; to: number } | null) {
    renderer.shadowMap.needsUpdate = true;
    const old = prevBoard;
    clearGroup(piecesGroup);
    clearGroup(fxGroup);
    shards.length = 0;
    rings.length = 0;
    sparks.length = 0;
    slashes.length = 0;
    puffs.length = 0;
    confetti.length = 0;
    flames = [];
    flash.intensity = 0;
    anims.length = 0;
    modelsBySquare.clear();
    liftedSquare = null;

    // Work out what the last move did: capture? castle? promotion? knight hop?
    const mover = lastMove && old ? old[lastMove.from] : null;
    const landed = lastMove ? state.board[lastMove.to] : null;
    let victimSq = -1;
    if (lastMove && old) {
      if (old[lastMove.to]) victimSq = lastMove.to;
      else {
        const capSq = rankOf(lastMove.from) * 8 + fileOf(lastMove.to);
        if (old[capSq] && !state.board[capSq]) victimSq = capSq;
      }
    }
    const moveCount = state.fullmove * 2 + (state.turn === "b" ? 1 : 0);
    const entrance = prevBoard === null || moveCount < prevMoveCount;
    prevMoveCount = moveCount;
    const victim = victimSq >= 0 && old ? old[victimSq] : null;
    const isCapture = Boolean(victim && mover && victim.c !== mover.c);
    const isPromotion = Boolean(mover && landed && mover.t === "p" && landed.t !== "p");
    const castleRook = (() => {
      if (!mover || mover.t !== "k" || !lastMove) return null;
      const df = fileOf(lastMove.to) - fileOf(lastMove.from);
      if (Math.abs(df) !== 2) return null;
      const rank = rankOf(lastMove.from);
      return df > 0
        ? { from: rank * 8 + 7, to: rank * 8 + 5 }
        : { from: rank * 8 + 0, to: rank * 8 + 3 };
    })();

    for (let sq = 0; sq < 64; sq++) {
      const piece = state.board[sq];
      if (!piece) continue;
      const model = buildPiece(piece.t, piece.c);
      model.traverse((o) => { o.userData.square = sq; });
      // Pieces face the opponent (shields, banners, knight heads).
      if (piece.t === "n") model.rotation.y = piece.c === "w" ? -Math.PI / 2 : Math.PI / 2;
      else if (piece.c === "b") model.rotation.y = Math.PI;
      const dest = sqPos(sq);
      model.position.copy(dest);
      piecesGroup.add(model);
      modelsBySquare.set(sq, model);
      registerFlames(model);

      if (lastMove && sq === lastMove.to && mover && !entrance) {
        const fromPos = sqPos(lastMove.from);
        model.position.copy(fromPos);
        animateMove(model, fromPos, dest, {
          capture: isCapture,
          hop: mover.t === "n",
          spin: isPromotion,
          swordColor: mover.c,
          pieceType: mover.t,
          onImpact: () => {
            spawnRing(dest, isCapture ? 0xe5484d : 0xc9a227);
            if (isCapture) shake(0.045, 240);
            if (isPromotion) {
              spawnPuff(dest.clone().add(new THREE.Vector3(0, 0.7, 0)), 0xffd27a, {
                count: 34, speed: 1.7, up: 2.1, size: 0.3, opacity: 0.8,
                dur: 1200, additive: true, gravity: -1.1,
              });
              spawnRing(dest, 0xffd27a);
            }
          },
        });
      } else if (castleRook && sq === castleRook.to && !entrance) {
        const fromPos = sqPos(castleRook.from);
        model.position.copy(fromPos);
        later(
          () => animateMove(model, fromPos, dest, { pieceType: "r" }),
          reduced ? 60 : 300,
        );
      } else if (entrance && !reduced && !softwareGL) {
        // Grand entrance: pieces rain onto the board in a wave, bouncing
        // into place with a puff of dust — back ranks first.
        const delay = (7 - rankOf(sq)) * 55 + fileOf(sq) * 28;
        const startY = dest.y + 2.6 + Math.random() * 0.7;
        model.position.set(dest.x, startY, dest.z);
        const baseScale = model.scale.x;
        anims.push({
          obj: model, from: model.position.clone(), to: dest.clone(),
          start: performance.now() + delay, dur: 780, arc: 0,
          update(k) {
            model.position.y = startY + (dest.y - startY) * easeOutBounce(k);
            const squash = k > 0.72 ? Math.sin(((k - 0.72) / 0.28) * Math.PI) * 0.1 : 0;
            model.scale.set(
              baseScale * (1 + squash * 0.5), baseScale * (1 - squash), baseScale * (1 + squash * 0.5),
            );
            if (k >= 1) {
              model.position.copy(dest);
              model.scale.setScalar(baseScale);
            }
          },
        });
        later(() => {
          spawnPuff(dest.clone().add(new THREE.Vector3(0, 0.05, 0)), 0xcbb28a, {
            count: 4, speed: 0.6, up: 0.3, size: 0.24, opacity: 0.3, dur: 560,
          });
        }, delay + 430);
      }
    }

    // Captured piece: struck down at the moment of impact.
    if (isCapture && victim && lastMove) {
      const ghost = buildPiece(victim.t, victim.c);
      if (victim.t === "n") ghost.rotation.y = victim.c === "w" ? -Math.PI / 2 : Math.PI / 2;
      else if (victim.c === "b") ghost.rotation.y = Math.PI;
      const at = sqPos(victimSq);
      ghost.position.copy(at);
      let victimMaterial: THREE.Material | null = null;
      ghost.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.material = (mesh.material as THREE.Material).clone();
          (mesh.material as THREE.Material).transparent = true;
          if (!victimMaterial) victimMaterial = mesh.material as THREE.Material;
        }
      });
      piecesGroup.add(ghost);
      const knock = sqPos(lastMove.to).sub(sqPos(lastMove.from)).setY(0).normalize();
      animateVictim(ghost, at, knock, victimMaterial as unknown as THREE.Material, 735, piecesGroup);
    }
    prevBoard = state.board.map((p) => (p ? { ...p } : null));
  }

  function setHighlights(
    selected: number | null,
    targets: Move[],
    lastMove: { from: number; to: number } | null,
    checkSquare: number | null,
    hintMove: { from: number; to: number } | null = null,
  ) {
    clearGroup(highlightGroup);
    checkRing = null;
    selectedRing = null;
    orbitOrbs = null;
    targetMarkers = [];
    hintMats = [];
    lastMoveMats = [];
    // Lift the selected piece; settle the previously lifted one back down.
    if (selected !== liftedSquare) {
      if (liftedSquare !== null) {
        const prev = modelsBySquare.get(liftedSquare);
        if (prev && !anims.some((a) => a.obj === prev)) {
          animate(prev, sqPos(liftedSquare), 200, 0);
        }
      }
      if (selected !== null) {
        const model = modelsBySquare.get(selected);
        if (model && !anims.some((a) => a.obj === model)) {
          animate(model, sqPos(selected).add(new THREE.Vector3(0, 0.22, 0)), 220, 0);
        }
      }
      liftedSquare = selected;
    }
    if (lastMove) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xc9a227, transparent: true, opacity: 0.32, depthWrite: false,
      });
      lastMoveMats.push(mat);
      for (const sq of [lastMove.from, lastMove.to]) {
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96), mat);
        plane.rotation.x = -Math.PI / 2;
        const pos = sqPos(sq);
        plane.position.set(pos.x, BOARD_TOP + 0.012, pos.z);
        highlightGroup.add(plane);
      }
    }
    if (selected !== null) {
      selectedRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.43, 0.035, 14, 48),
        new THREE.MeshStandardMaterial({
          color: 0x3fb68b, emissive: 0x3fb68b, emissiveIntensity: 1.6,
        }),
      );
      selectedRing.rotation.x = Math.PI / 2;
      const pos = sqPos(selected);
      selectedRing.position.set(pos.x, BOARD_TOP + 0.03, pos.z);
      highlightGroup.add(selectedRing);
      // Three gold orbs orbiting the lifted piece.
      orbitOrbs = new THREE.Group();
      orbitCenter = pos.clone();
      for (let i = 0; i < 3; i++) {
        const orb = new THREE.Mesh(
          new THREE.SphereGeometry(0.045, 14, 10),
          new THREE.MeshStandardMaterial({
            color: 0xffd27a, emissive: 0xc9a227, emissiveIntensity: 2.2,
          }),
        );
        orbitOrbs.add(orb);
      }
      highlightGroup.add(orbitOrbs);
    }
    for (const move of targets) {
      const pos = sqPos(move.to);
      if (move.capture) {
        const ringMesh = new THREE.Mesh(
          new THREE.TorusGeometry(0.44, 0.04, 14, 48),
          new THREE.MeshStandardMaterial({
            color: 0xe5484d, emissive: 0xe5484d, emissiveIntensity: 1.3,
          }),
        );
        ringMesh.rotation.x = Math.PI / 2;
        ringMesh.position.set(pos.x, BOARD_TOP + 0.03, pos.z);
        highlightGroup.add(ringMesh);
        targetMarkers.push(ringMesh);
      } else {
        const disc = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.16, 0.035, 28),
          new THREE.MeshStandardMaterial({
            color: 0x3fb68b, emissive: 0x3fb68b, emissiveIntensity: 0.9,
            transparent: true, opacity: 0.9,
          }),
        );
        disc.position.set(pos.x, BOARD_TOP + 0.02, pos.z);
        highlightGroup.add(disc);
        targetMarkers.push(disc);
      }
    }
    if (checkSquare !== null) {
      checkRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.46, 0.045, 14, 48),
        new THREE.MeshStandardMaterial({
          color: 0xe5484d, emissive: 0xe5484d, emissiveIntensity: 2,
          transparent: true, opacity: 0.95,
        }),
      );
      checkRing.rotation.x = Math.PI / 2;
      const pos = sqPos(checkSquare);
      checkRing.position.set(pos.x, BOARD_TOP + 0.035, pos.z);
      highlightGroup.add(checkRing);
    }
    if (hintMove) {
      // Cyan glow path showing the suggested move.
      const fromPos = sqPos(hintMove.from);
      const toPos = sqPos(hintMove.to);
      for (const pos of [fromPos, toPos]) {
        const mat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8, transparent: true, opacity: 0.85, depthWrite: false,
        });
        hintMats.push(mat);
        const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.04, 12, 48), mat);
        ringMesh.rotation.x = Math.PI / 2;
        ringMesh.position.set(pos.x, BOARD_TOP + 0.04, pos.z);
        highlightGroup.add(ringMesh);
      }
      const mid = fromPos.clone().add(toPos).multiplyScalar(0.5);
      const len = fromPos.distanceTo(toPos);
      const lineMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      hintMats.push(lineMat);
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 10), lineMat);
      line.position.set(mid.x, BOARD_TOP + 0.42, mid.z);
      line.rotation.z = Math.PI / 2;
      line.rotation.y = -Math.atan2(toPos.z - fromPos.z, toPos.x - fromPos.x);
      highlightGroup.add(line);
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.34, 16), lineMat);
      arrow.position.set(toPos.x, BOARD_TOP + 0.42, toPos.z);
      arrow.rotation.z = -Math.PI / 2;
      arrow.rotation.y = -Math.atan2(toPos.z - fromPos.z, toPos.x - fromPos.x);
      highlightGroup.add(arrow);
    }
  }

  let camAnim: { fromAz: number; toAz: number; start: number; dur: number } | null = null;
  function swingCameraTo(azimuth: number) {
    const offset = camera.position.clone().sub(controls.target);
    const fromAz = Math.atan2(offset.x, offset.z);
    let delta = azimuth - fromAz;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    camAnim = { fromAz, toAz: fromAz + delta, start: performance.now(), dur: reduced ? 1 : 750 };
  }

  let hero: THREE.Group | null = null;
  let heroPiece: PieceType = "k";
  let heroColor: Color = "w";
  function setShowcase(piece: PieceType, color: Color) {
    renderer.shadowMap.needsUpdate = true;
    heroPiece = piece;
    heroColor = color;
    showcaseToken++;
    clearGroup(fxGroup);
    sparks.length = 0;
    slashes.length = 0;
    puffs.length = 0;
    confetti.length = 0;
    flames = [];
    flash.intensity = 0;
    clearGroup(heroHolder);
    hero = buildPiece(piece, color);
    registerFlames(hero);
    hero.scale.setScalar(1.45);
    if (piece === "n") hero.rotation.y = Math.PI / 5;
    heroHolder.add(hero);
    heroHolder.position.set(0, 0.26, 0);
    (selectRing.material as THREE.MeshStandardMaterial).opacity = 0;
  }

  function playShowcase(type: ShowcaseAnim["type"]) {
    if (!hero) return;
    const token = ++showcaseToken;
    const alive = () => token === showcaseToken && hero !== null;
    clearGroup(heroHolder);
    flames = [];
    hero = buildPiece(heroPiece, heroColor);
    registerFlames(hero);
    hero.scale.setScalar(1.45);
    if (heroPiece === "n") hero.rotation.y = Math.PI / 5;
    heroHolder.add(hero);
    heroHolder.position.set(0, 0.26, 0);
    const ringMat = selectRing.material as THREE.MeshStandardMaterial;

    if (type === "select") {
      ringMat.opacity = 1;
      animate(heroHolder, new THREE.Vector3(0, 0.62, 0), 420, 0, {
        onDone: () => { if (alive()) animate(heroHolder, new THREE.Vector3(0, 0.26, 0), 420, 0); },
      });
      later(() => { if (alive()) ringMat.opacity = 0; }, 1800);
    } else if (type === "move") {
      animateMove(heroHolder, new THREE.Vector3(0, 0.26, 0), new THREE.Vector3(1.7, 0.26, 0), {
        hop: heroPiece === "n",
        pieceType: heroPiece,
        onImpact: () => spawnRing(new THREE.Vector3(1.7, BOARD_TOP, 0), 0xc9a227),
        onDone: () => {
          if (!alive()) return;
          later(() => {
            if (alive()) {
              animateMove(heroHolder, new THREE.Vector3(1.7, 0.26, 0), new THREE.Vector3(0, 0.26, 0), {
                hop: heroPiece === "n",
                pieceType: heroPiece,
              });
            }
          }, 420);
        },
      });
    } else {
      // Capture: an opponent pawn appears; the hero strikes it down.
      const victim = buildPiece("p", heroColor === "w" ? "b" : "w");
      victim.scale.setScalar(1.45);
      victim.position.set(1.7, 0.26, 0);
      victim.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.material = (mesh.material as THREE.Material).clone();
          (mesh.material as THREE.Material).transparent = true;
        }
      });
      showcaseGroup.add(victim);
      let victimMaterial: THREE.Material | null = null;
      victim.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && !victimMaterial) victimMaterial = mesh.material as THREE.Material;
      });
      later(() => {
        if (!alive()) { showcaseGroup.remove(victim); return; }
        animateMove(heroHolder, new THREE.Vector3(0, 0.26, 0), new THREE.Vector3(1.7, 0.26, 0), {
          capture: true,
          hop: heroPiece === "n",
          swordColor: heroColor,
          swordScale: 1.45,
          pieceType: heroPiece,
        });
        animateVictim(
          victim,
          new THREE.Vector3(1.7, 0.26, 0),
          new THREE.Vector3(1, 0, 0.25).normalize(),
          victimMaterial as unknown as THREE.Material,
          735,
          showcaseGroup,
        );
        later(() => {
          if (alive()) {
            animateMove(heroHolder, new THREE.Vector3(1.7, 0.26, 0), new THREE.Vector3(0, 0.26, 0), {
              hop: heroPiece === "n",
              pieceType: heroPiece,
            });
          }
        }, 1500);
      }, 450);
    }
  }

  // Tap detection (orbit drags must not count as taps).
  const raycaster = new THREE.Raycaster();
  let downAt = 0;
  let downX = 0;
  let downY = 0;
  const onDown = (e: PointerEvent) => {
    downAt = performance.now();
    downX = e.clientX;
    downY = e.clientY;
  };
  const onUp = (e: PointerEvent) => {
    if (performance.now() - downAt > 500) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 7) return;
    if (!boardGroup.visible) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects([piecesGroup, ...squareMeshes], true);
    for (const hit of hits) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj && obj.userData.square === undefined) obj = obj.parent;
      if (obj && typeof obj.userData.square === "number") {
        onTap(obj.userData.square as number);
        return;
      }
    }
  };
  renderer.domElement.addEventListener("pointerdown", onDown);
  renderer.domElement.addEventListener("pointerup", onUp);

  let currentMode: "board" | "showcase" = "board";
  const fitCamera = () => {
    // Portrait phones need the camera further back or the board crops.
    const aspect = camera.aspect || 1;
    const base = currentMode === "board" ? 11.4 : 6.1;
    const radius = base * Math.min(1.7, Math.max(1, 1.25 / aspect));
    const dir = camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 0.001) dir.set(0, 0.64, 0.77);
    dir.normalize().multiplyScalar(radius);
    camera.position.copy(controls.target).add(dir);
    controls.maxDistance = radius * 1.6;
  };
  let camIntro: { start: number; from: number; to: number } | null = null;
  let introDone = false;
  const resize = () => {
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fitCamera();
    if (!introDone && !reduced && !softwareGL) {
      // Cinematic dolly-in when the board first appears.
      introDone = true;
      const offset = camera.position.clone().sub(controls.target);
      const radius = offset.length();
      camIntro = { start: performance.now(), from: radius * 1.5, to: radius };
      camera.position.copy(controls.target).add(offset.normalize().multiplyScalar(radius * 1.5));
    } else {
      camIntro = null;
    }
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  let raf = 0;
  let lastFrameAt = 0;
  let frameInterval = 0;
  let slowFrames = 0;
  let lastQualityDrop = 0;
  const clock = new THREE.Clock();
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const frameStart = performance.now();
    if (frameStart - lastFrameAt < frameInterval) return;
    lastFrameAt = frameStart;
    try {
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const now = performance.now();
      const frozen = now < hitStopUntil;
      for (let i = frozen ? -1 : anims.length - 1; i >= 0; i--) {
        const a = anims[i] as Anim;
        if (now < a.start) continue;
        const k = Math.min(1, (now - a.start) / a.dur);
        if (a.update) {
          a.update(k);
          if (k >= 1) {
            anims.splice(i, 1);
            a.onDone?.();
          }
          continue;
        }
        const e = ease(k);
        a.obj.position.lerpVectors(a.from, a.to, e);
        a.obj.position.y += Math.sin(Math.PI * e) * a.arc;
        if (a.topple) a.obj.rotation.x = -e * (Math.PI / 2) * 0.92;
        if (a.fade) {
          a.obj.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (mesh.isMesh) {
              (mesh.material as THREE.Material).opacity = 1 - e;
            }
          });
        }
        if (k >= 1) {
          anims.splice(i, 1);
          a.onDone?.();
        }
      }
      if (camAnim) {
        const k = Math.min(1, (now - camAnim.start) / camAnim.dur);
        const az = camAnim.fromAz + (camAnim.toAz - camAnim.fromAz) * ease(k);
        const offset = camera.position.clone().sub(controls.target);
        const radius = Math.hypot(offset.x, offset.z);
        camera.position.x = controls.target.x + Math.sin(az) * radius;
        camera.position.z = controls.target.z + Math.cos(az) * radius;
        if (k >= 1) camAnim = null;
      }
      if (checkRing) {
        const s = 1 + Math.sin(t * 6) * 0.09;
        checkRing.scale.set(s, s, 1);
      }
      if (selectedRing) {
        const s = 1 + Math.sin(t * 4) * 0.05;
        selectedRing.scale.set(s, s, 1);
      }
      if (selectRing.visible && (selectRing.material as THREE.Material).opacity > 0) {
        const s = 1 + Math.sin(t * 5) * 0.07;
        selectRing.scale.set(s, s, 1);
      }
      // Shards fly out under gravity, spin, bounce once and fade.
      for (let i = frozen ? -1 : shards.length - 1; i >= 0; i--) {
        const s = shards[i] as Shard;
        const age = (now - s.start) / 1000;
        const k = Math.min(1, (now - s.start) / s.dur);
        s.vel.y -= 9.5 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        if (s.mesh.position.y < BOARD_TOP + 0.04 && s.vel.y < 0) {
          s.mesh.position.y = BOARD_TOP + 0.04;
          s.vel.y *= -0.38;
          s.vel.x *= 0.7;
          s.vel.z *= 0.7;
        }
        s.mesh.rotation.x += s.rotVel.x * dt;
        s.mesh.rotation.y += s.rotVel.y * dt;
        s.mesh.rotation.z += s.rotVel.z * dt;
        (s.mesh.material as THREE.Material).opacity = 1 - Math.max(0, (k - 0.45) / 0.55);
        if (k >= 1 || age > 2) {
          fxGroup.remove(s.mesh);
          shards.splice(i, 1);
        }
      }
      for (let i = frozen ? -1 : rings.length - 1; i >= 0; i--) {
        const r = rings[i] as { mesh: THREE.Mesh; start: number; dur: number };
        const k = Math.min(1, (now - r.start) / r.dur);
        const s = 1 + easeOut(k) * 2.1;
        r.mesh.scale.set(s, s, 1);
        (r.mesh.material as THREE.Material).opacity = 0.95 * (1 - k);
        if (k >= 1) {
          fxGroup.remove(r.mesh);
          rings.splice(i, 1);
        }
      }
      for (let i = frozen ? -1 : sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i] as Shard;
        const k = Math.min(1, (now - sp.start) / sp.dur);
        sp.vel.y -= 7.5 * dt;
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.mesh.rotation.x += sp.rotVel.x * dt;
        sp.mesh.rotation.y += sp.rotVel.y * dt;
        (sp.mesh.material as THREE.Material).opacity = 1 - k;
        if (k >= 1) {
          fxGroup.remove(sp.mesh);
          sparks.splice(i, 1);
        }
      }
      for (let i = frozen ? -1 : slashes.length - 1; i >= 0; i--) {
        const sl = slashes[i] as { mesh: THREE.Mesh; start: number; dur: number };
        const k = Math.min(1, (now - sl.start) / sl.dur);
        const sc = 0.75 + easeOut(k) * 0.85;
        sl.mesh.scale.set(sc, sc, 1);
        (sl.mesh.material as THREE.Material).opacity = 0.95 * (1 - k);
        if (k >= 1) {
          fxGroup.remove(sl.mesh);
          slashes.splice(i, 1);
        }
      }
      // Soft particles: dust, smoke, sparkles and glide trails.
      for (let i = frozen ? -1 : puffs.length - 1; i >= 0; i--) {
        const puff = puffs[i] as Puff;
        const k = Math.min(1, (now - puff.start) / puff.dur);
        puff.vel.y += puff.gravity * dt;
        puff.sprite.position.addScaledVector(puff.vel, dt);
        const scale = puff.fromScale + (puff.toScale - puff.fromScale) * easeOut(k);
        puff.sprite.scale.setScalar(scale);
        (puff.sprite.material as THREE.SpriteMaterial).opacity =
          puff.opacity * (1 - k * k);
        if (k >= 1) {
          fxGroup.remove(puff.sprite);
          puffs.splice(i, 1);
        }
      }
      // Victory confetti fluttering down.
      for (let i = frozen ? -1 : confetti.length - 1; i >= 0; i--) {
        const c = confetti[i] as Confetti;
        if (now < c.start) { c.mesh.visible = false; continue; }
        c.mesh.visible = true;
        const k = Math.min(1, (now - c.start) / c.dur);
        c.mesh.position.addScaledVector(c.vel, dt);
        c.mesh.position.x += Math.sin(t * 3 + i) * 0.006;
        if (c.mesh.position.y < BOARD_TOP + 0.03) {
          c.mesh.position.y = BOARD_TOP + 0.03;
          c.vel.set(0, 0, 0);
          c.rotVel.multiplyScalar(0.8);
        }
        c.mesh.rotation.x += c.rotVel.x * dt;
        c.mesh.rotation.y += c.rotVel.y * dt;
        c.mesh.rotation.z += c.rotVel.z * dt;
        (c.mesh.material as THREE.Material).opacity = 1 - Math.max(0, (k - 0.75) / 0.25);
        if (k >= 1) {
          fxGroup.remove(c.mesh);
          confetti.splice(i, 1);
        }
      }
      // Torch flames dance; candle lights breathe.
      for (const f of flames) {
        const flicker = 1 + Math.sin(t * 13 + f.phase) * 0.16 + Math.sin(t * 29 + f.phase * 2) * 0.1;
        f.mesh.scale.set(2 - flicker > 1.18 ? 0.9 : 1, flicker, 1);
        f.mesh.rotation.z = Math.sin(t * 7 + f.phase) * 0.12;
      }
      candles.forEach((candle, i) => {
        candle.intensity = 7.5 + Math.sin(t * 9 + i * 2.4) * 1.4 + Math.sin(t * 23 + i) * 0.8;
      });
      // Embers rise and wrap around.
      const emberAttr = emberGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < emberCount; i++) {
        let y = emberAttr.getY(i) + (emberSpeed[i] as number) * dt;
        if (y > 6.2) y = -0.2;
        emberAttr.setY(i, y);
        emberAttr.setX(i, emberAttr.getX(i) + Math.sin(t * 1.4 + i) * 0.1 * dt);
      }
      emberAttr.needsUpdate = true;
      // Highlight life: beam shimmer, aura pulse, orbiting orbs, markers.
      if (orbitOrbs) {
        orbitOrbs.children.forEach((orb, i) => {
          const a = t * 2.6 + (i * Math.PI * 2) / 3;
          orb.position.set(
            orbitCenter.x + Math.cos(a) * 0.52,
            BOARD_TOP + 0.55 + Math.sin(t * 3.2 + i * 2.1) * 0.16,
            orbitCenter.z + Math.sin(a) * 0.52,
          );
        });
      }
      targetMarkers.forEach((marker, i) => {
        const ms = 1 + Math.sin(t * 4.6 + i * 0.55) * 0.13;
        marker.scale.set(ms, ms, 1);
      });
      for (const mat of hintMats) mat.opacity = 0.55 + Math.sin(t * 5) * 0.3;
      for (const mat of lastMoveMats) mat.opacity = 0.27 + Math.sin(t * 2.2) * 0.08;
      if (flash.intensity > 0) flash.intensity = Math.max(0, flash.intensity - 3.2);
      if (anims.length > 0 || shards.length > 0) renderer.shadowMap.needsUpdate = true;
      dust.rotation.y = t * 0.014;
      if (camIntro) {
        const k = Math.min(1, (now - camIntro.start) / 1250);
        const radius = camIntro.from + (camIntro.to - camIntro.from) * easeOutQuart(k);
        const offset = camera.position.clone().sub(controls.target).normalize();
        camera.position.copy(controls.target).add(offset.multiplyScalar(radius));
        if (k >= 1) camIntro = null;
      }
      controls.update();
      if (now < shakeUntil) {
        const decay = (shakeUntil - now) / 260;
        scene.position.set(
          (Math.random() - 0.5) * shakeAmp * decay,
          (Math.random() - 0.5) * shakeAmp * 0.7 * decay,
          (Math.random() - 0.5) * shakeAmp * decay,
        );
      } else {
        scene.position.set(0, 0, 0);
      }
      renderer.render(scene, camera);
      const took = performance.now() - frameStart;
      frameInterval = softwareGL || took > 45 ? 66 : took > 26 ? 33 : 0;
      lastFrameAt = performance.now();
      slowFrames = took > 55 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      if (slowFrames >= 5 && now - lastQualityDrop > 2000) {
        const floor = softwareGL ? 0.6 : 1;
        const next = Math.max(floor, renderer.getPixelRatio() - 0.25);
        if (next < renderer.getPixelRatio()) {
          renderer.setPixelRatio(next);
          resize();
        }
        slowFrames = 0;
        lastQualityDrop = now;
      }
    } catch {
      // Keep the loop alive; a single bad frame must not freeze the game.
    }
  };
  loop();

  return {
    setBoard,
    setHighlights,
    setOrientation(o) {
      labels.rotation.y = o === "w" ? 0 : Math.PI;
      swingCameraTo(o === "w" ? 0 : Math.PI);
    },
    setMode(mode) {
      currentMode = mode;
      boardGroup.visible = mode === "board";
      showcaseGroup.visible = mode === "showcase";
      if (mode === "showcase") {
        controls.target.set(0, 0.85, 0);
        controls.minDistance = 3;
        controls.maxDistance = 10;
        camera.position.set(3.2, 2.5, 4.8);
      } else {
        controls.target.set(0, 0, 0);
        controls.minDistance = 5.5;
        controls.maxDistance = 17;
        const az = Math.atan2(camera.position.x, camera.position.z);
        camera.position.set(Math.sin(az) * 9.4, 6.4, Math.cos(az) * 9.4);
      }
      fitCamera();
    },
    setShowcase,
    playShowcase,
    setAutoRotate(on) {
      controls.autoRotate = on && !reduced;
    },
    celebrate() {
      spawnConfetti();
      shake(0.03, 300);
    },
    resetView(o) {
      labels.rotation.y = o === "w" ? 0 : Math.PI;
      swingCameraTo(o === "w" ? 0 : Math.PI);
      fitCamera();
    },
    dispose() {
      cancelAnimationFrame(raf);
      observer.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      controls.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    },
  };
}

export function ChessScene(props: SceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<SceneApi | null>(null);
  const tapRef = useRef<(sq: number) => void>(() => {});
  const [error, setError] = useState<string | null>(null);

  tapRef.current =
    props.mode === "board" && props.interactive && props.onSquareTap
      ? props.onSquareTap
      : () => {};

  useEffect(() => {
    if (!containerRef.current) return;
    try {
      apiRef.current = createScene(containerRef.current, (sq) => tapRef.current(sq));
    } catch (e) {
      setError(e instanceof Error ? e.message : "3D failed to load");
    }
    return () => {
      apiRef.current?.dispose();
      apiRef.current = null;
    };
  }, []);

  const mode = props.mode;
  useEffect(() => {
    apiRef.current?.setMode(mode);
  }, [mode]);

  const boardState = props.mode === "board" ? props.state : null;
  const boardLastMove = props.mode === "board" ? props.lastMove : null;
  const lastMoveKey = boardLastMove ? `${boardLastMove.from}-${boardLastMove.to}` : "none";
  const historyLen = boardState ? boardState.fullmove * 2 + (boardState.turn === "b" ? 1 : 0) : 0;
  const lastBoardKey = useRef("");
  useEffect(() => {
    if (!boardState) return;
    // Multiplayer polls hand us a fresh state object every 1.5s even when
    // nothing moved — only rebuild the 3D pieces when the position
    // actually changes, otherwise the main thread churns constantly.
    const signature = boardState.board
      .map((piece) => (piece ? piece.c + piece.t : ".."))
      .join("");
    const key = `${signature}|${lastMoveKey}|${historyLen}`;
    if (key === lastBoardKey.current) return;
    lastBoardKey.current = key;
    apiRef.current?.setBoard(boardState, boardLastMove);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardState, lastMoveKey, historyLen]);

  const selected = props.mode === "board" ? props.selected : null;
  const targets = props.mode === "board" ? props.targets : null;
  const checkSquare = props.mode === "board" ? props.checkSquare : null;
  const hintMove = props.mode === "board" ? (props.hintMove ?? null) : null;
  useEffect(() => {
    if (mode === "board") {
      apiRef.current?.setHighlights(selected, targets ?? [], boardLastMove, checkSquare, hintMove);
    }
  }, [mode, selected, targets, boardLastMove, checkSquare, hintMove]);

  const celebrate = props.mode === "board" ? Boolean(props.celebrate) : false;
  const celebrated = useRef(false);
  useEffect(() => {
    if (celebrate && !celebrated.current) {
      celebrated.current = true;
      apiRef.current?.celebrate();
    }
    if (!celebrate) celebrated.current = false;
  }, [celebrate]);

  const orientation = props.mode === "board" ? props.orientation : null;
  const viewReset = props.mode === "board" ? (props.viewReset ?? 0) : 0;
  useEffect(() => {
    if (viewReset > 0 && orientation) apiRef.current?.resetView(orientation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewReset]);

  const firstOrientation = useRef(true);
  useEffect(() => {
    if (!orientation) return;
    if (firstOrientation.current) {
      firstOrientation.current = false;
      if (orientation === "b") apiRef.current?.setOrientation("b");
      return;
    }
    apiRef.current?.setOrientation(orientation);
  }, [orientation]);

  const autoRotate =
    props.mode === "board" ? Boolean(props.autoRotate) : props.autoRotate;
  useEffect(() => {
    apiRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate, mode]);

  const showPiece = props.mode === "showcase" ? props.piece : null;
  const showColor = props.mode === "showcase" ? props.color : null;
  useEffect(() => {
    if (showPiece && showColor) apiRef.current?.setShowcase(showPiece, showColor);
  }, [showPiece, showColor]);

  const anim = props.mode === "showcase" ? props.anim : null;
  useEffect(() => {
    if (anim) apiRef.current?.playShowcase(anim.type);
  }, [anim]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="absolute inset-0" aria-label="3D chess board" />
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0b0e17] p-6 text-center text-sm text-red-300">
          3D board failed to load: {error}
        </div>
      )}
    </div>
  );
}
