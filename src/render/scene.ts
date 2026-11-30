import {
  ACESFilmicToneMapping,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineLoop,
  MeshBasicMaterial,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  TorusGeometry,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Plane,
  PMREMGenerator,
  Raycaster,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  CARRY_Y,
  LID_TOP_Y,
  LID_BOTTOM_Y,
  LID_R,
  LID_RIM_H,
  LID_RIM_INNER_R,
  PIECE_T,
  PAIL_DEPTH,
  PAIL_OUTER_R,
  PAIL_WALL,
  U,
} from '../config';
import { counterSize, lidGeometry, lidRimGeometry, pailGeometry, pieceGeometry } from '../geometry/bodies';
import { bbox, type ShapeSpec } from '../geometry/profiles';
import type { Piece } from '../sim/world';

/**
 * Modelled on the toy in the original video: a white tub with a printed label
 * and a strap handle, a raised-rim lid with a recessed panel, red painted
 * blocks, all on grey speckled carpet. Stylised rather than photo-real; the
 * look exists to make the hole silhouettes read instantly, because reading the
 * silhouette is the entire game.
 */

export interface Viewer {
  gl: HTMLCanvasElement;
  render(): void;
  /** Moves every mesh to its body, and draws where the held piece would land. */
  sync(pieces: Piece[], held?: Piece | null): void;
  /** The piece under the pointer, or null. */
  pick(pieces: Piece[], clientX: number, clientY: number): Piece | null;
  /** Where the pointer ray crosses a horizontal plane at world Y. */
  pointAt(clientX: number, clientY: number, y: number): { x: number; z: number } | null;
  /** Where the pointer ray crosses the height a carried piece rides at. */
  carryPoint(clientX: number, clientY: number): { x: number; z: number } | null;
  /** Viewport pixels for a world point, so overlays and tools can find the scene. */
  project(point: { x: number; y: number; z: number }): { x: number; y: number };
  resize(): void;
  rotateView(steps: number): void;
  /** Back to the starting view. */
  resetView(): void;
  /** Escape hatch for live diagnosis from the console (`agent-browser eval`). */
  debug: { scene: Scene; sun: DirectionalLight };
  /** What the pointer ray hits: mesh name, world point, face normal. */
  inspect(clientX: number, clientY: number): {
    mesh: string;
    point: [number, number, number];
    normal: [number, number, number];
  } | null;
}

/**
 * The whole game is read off the lid's silhouettes, so the camera looks down at
 * them fairly squarely. The elevation is also a playability number: the pieces
 * rest on the counter around a pail that is roughly nine times their thickness,
 * so a shallow view puts the pail between the camera and the far pieces and they
 * cannot be picked up at all. At this angle the counter is visible all the way
 * round and every piece stays in arm's reach, while the tub's label and strap
 * still show the way they do in the video. Lower than this and the two pieces
 * at the back start to hide behind the tub.
 */
const CAMERA = {
  distance: 6.2,
  elevationDeg: 66,
  azimuthDeg: 22,
  fov: 40,
  lookAt: new Vector3(0, 0.2, 0),
};

function plasticGrain(): CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context for the counter');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  let seed = 17;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 45000; i++) {
    const shade = Math.round(100 + random() * 56);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(random() * size, random() * size, 1, 1);
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(3, 3);
  texture.anisotropy = 4;
  return texture;
}

const seeded = (start: number) => {
  let seed = start;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
};

const canvas2d = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  return { canvas, ctx };
};

/** Grey salt-and-pepper carpet, like the floor the toy sits on in the video. */
function carpet(): CanvasTexture {
  const size = 512;
  const { canvas, ctx } = canvas2d(size, size);
  ctx.fillStyle = '#8b8986';
  ctx.fillRect(0, 0, size, size);
  const random = seeded(29);
  const tones = ['#3f3d3b', '#55524f', '#6d6a66', '#b4b1ac', '#cfccc7', '#e2dfda'];
  for (let i = 0; i < 26000; i++) {
    ctx.fillStyle = tones[Math.floor(random() * tones.length)];
    const r = 0.6 + random() * 1.6;
    ctx.beginPath();
    ctx.arc(random() * size, random() * size, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(26, 26);
  texture.anisotropy = 8;
  return texture;
}

/**
 * The tub's printed band: rows of little coloured toy shapes and grey lines
 * that read as small print from across the room. Deliberately generic: no
 * words and no brand, just the impression of a retail label.
 */
function label(): CanvasTexture {
  const { canvas, ctx } = canvas2d(2048, 256);
  ctx.fillStyle = '#f3f2ef';
  ctx.fillRect(0, 0, 2048, 256);
  const random = seeded(5);
  const colours = ['#d8382e', '#f2b51f', '#2f6fc0', '#3a9c52', '#8d4fb5', '#f07d23'];
  const shape = (kind: number, x: number, y: number, size: number) => {
    ctx.beginPath();
    if (kind === 0) ctx.arc(x, y, size / 2, 0, Math.PI * 2);
    else if (kind === 1) ctx.rect(x - size / 2, y - size / 2, size, size);
    else if (kind === 2) {
      ctx.moveTo(x, y - size / 2);
      ctx.lineTo(x + size / 2, y + size / 2);
      ctx.lineTo(x - size / 2, y + size / 2);
    } else {
      ctx.arc(x, y + size / 4, size / 2, Math.PI, 0);
    }
    ctx.fill();
  };
  // Coloured rules top and bottom, so the band reads as a label at a glance.
  ctx.fillStyle = '#2f6fc0';
  ctx.fillRect(0, 0, 2048, 14);
  ctx.fillRect(0, 242, 2048, 14);
  // Four panels round the tub, each a cluster of shapes beside a block of "print".
  for (let panel = 0; panel < 4; panel++) {
    const left = panel * 512;
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = colours[Math.floor(random() * colours.length)];
      shape(Math.floor(random() * 4), left + 50 + (i % 4) * 52 + random() * 10, 62 + Math.floor(i / 4) * 58, 40 + random() * 8);
    }
    ctx.fillStyle = '#3e4350';
    ctx.fillRect(left + 270, 70, 200, 22);
    ctx.fillStyle = '#8e9199';
    for (let line = 0; line < 3; line++) ctx.fillRect(left + 270, 112 + line * 22, 130 + random() * 70, 10);
    for (let dot = 0; dot < 3; dot++) {
      ctx.fillStyle = colours[(panel + dot) % colours.length];
      ctx.beginPath();
      ctx.arc(left + 290 + dot * 52, 204, 18, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/**
 * The grooves cut into the video's blocks: a cross on the cube's faces and
 * two lengthwise lines on the bar. Painted on rather than modelled, so the
 * collider stays the plain prism the fit tests reason about.
 */
function grooves(spec: ShapeSpec): Mesh[] {
  if (spec.kind !== 'square' && spec.kind !== 'rectangle') return [];
  const box = bbox(spec.outline);
  const inset = 0.6;
  const width = U(box.width - inset);
  const depth = U(box.height - inset);
  const px = 256;
  const { canvas, ctx } = canvas2d(px, Math.round((px * depth) / width));
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  // A lighter worn face inside each groove, with the cut itself in shadow.
  ctx.fillStyle = 'rgba(255, 150, 90, 0.22)';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(70, 6, 4, 0.75)';
  ctx.lineWidth = w * 0.045;
  ctx.beginPath();
  if (spec.kind === 'square') {
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
  } else {
    for (const x of [w / 3, (2 * w) / 3]) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
  }
  ctx.stroke();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const material = new MeshStandardMaterial({
    map: texture,
    transparent: true,
    roughness: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const lift = U(PIECE_T) / 2 + 0.0004;
  return [1, -1].map((side) => {
    const face = new Mesh(new PlaneGeometry(width, depth), material);
    face.rotation.x = -side * Math.PI / 2;
    face.position.y = side * lift;
    face.name = `grooves-${spec.kind}`;
    return face;
  });
}

/**
 * A flat strap of rectangular section following `path`, with `across` giving
 * the strap's width direction at each sample.
 */
function strap(path: Vector3[], across: Vector3[], outward: Vector3[], width: number, thickness: number): BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  // Four corners per sample: inner-low, inner-high, outer-high, outer-low.
  path.forEach((p, i) => {
    const a = across[i].clone().multiplyScalar(width / 2);
    const o = outward[i].clone().multiplyScalar(thickness);
    for (const corner of [
      p.clone().sub(a),
      p.clone().add(a),
      p.clone().add(a).add(o),
      p.clone().sub(a).add(o),
    ]) positions.push(corner.x, corner.y, corner.z);
  });
  for (let i = 0; i < path.length - 1; i++) {
    for (let side = 0; side < 4; side++) {
      const a = i * 4 + side;
      const b = i * 4 + ((side + 1) % 4);
      const c = b + 4;
      const d = a + 4;
      indices.push(a, b, c, a, c, d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createViewer(gl: HTMLCanvasElement, pieces: Piece[]): Viewer {
  const renderer = new WebGLRenderer({ canvas: gl, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new Scene();
  scene.background = new Color(0x14171c);
  scene.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.65;

  const camera = new PerspectiveCamera(CAMERA.fov, 1, 0.5, 40);
  const elevation = (CAMERA.elevationDeg * Math.PI) / 180;
  const azimuth = (CAMERA.azimuthDeg * Math.PI) / 180;
  camera.position.set(
    CAMERA.lookAt.x + CAMERA.distance * Math.cos(elevation) * Math.sin(azimuth),
    CAMERA.lookAt.y + CAMERA.distance * Math.sin(elevation),
    CAMERA.lookAt.z + CAMERA.distance * Math.cos(elevation) * Math.cos(azimuth),
  );
  camera.lookAt(CAMERA.lookAt);
  let viewAngle = azimuth;
  const placeCamera = (angle: number): void => {
    viewAngle = angle;
    camera.position.x = CAMERA.lookAt.x + CAMERA.distance * Math.cos(elevation) * Math.sin(viewAngle);
    camera.position.z = CAMERA.lookAt.z + CAMERA.distance * Math.cos(elevation) * Math.cos(viewAngle);
    camera.lookAt(CAMERA.lookAt);
    camera.updateMatrixWorld();
  };
  const rotateView = (steps: number): void => placeCamera(viewAngle + (steps * Math.PI) / 6);

  // --- light --------------------------------------------------------------------
  scene.add(new HemisphereLight(0xeaf0ff, 0x817568, 1.1));
  const sun = new DirectionalLight(0xfff2de, 1.5);
  sun.position.set(-1.8, 7, 1.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 16;
  sun.shadow.camera.left = -3.6;
  sun.shadow.camera.right = 3.6;
  sun.shadow.camera.top = 3.6;
  sun.shadow.camera.bottom = -3.6;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.006;
  // PCFSoft ignores radius; regular PCF gives this light an actual soft edge.
  sun.shadow.radius = 5;
  scene.add(sun);

  // --- the counter, which doubles as the pail's floor ---------------------------
  const floor = carpet();
  const counter = new Mesh(
    new PlaneGeometry(counterSize * 4, counterSize * 4),
    new MeshStandardMaterial({ map: floor, bumpMap: floor, bumpScale: 0.6, roughness: 1, metalness: 0 }),
  );
  counter.rotation.x = -Math.PI / 2;
  counter.position.y = -0.001;
  counter.receiveShadow = true;
  counter.name = 'counter';
  scene.add(counter);

  const grain = plasticGrain();
  const plastic = new MeshPhysicalMaterial({
    color: 0xf6f6f4,
    roughness: 0.38,
    metalness: 0,
    clearcoat: 0.5,
    clearcoatRoughness: 0.5,
  });

  // --- the pail -----------------------------------------------------------------
  const pail = new Mesh(
    pailGeometry(),
    new MeshPhysicalMaterial({
      color: 0xf2f2f0,
      roughness: 0.42,
      metalness: 0,
      clearcoat: 0.4,
      clearcoatRoughness: 0.6,
      bumpMap: grain,
      bumpScale: 0.001,
    }),
  );
  pail.castShadow = true;
  pail.receiveShadow = true;
  pail.name = 'pail';
  scene.add(pail);

  // A dark sleeve and floor inside, so the pail reads as a cavity rather than a tube.
  // The sleeve stands just inside the bore wall: coplanar with it, the two
  // surfaces z-fight and the bore shows striped bands through the lid's holes.
  const cavity = new MeshStandardMaterial({ color: 0x1d2027, roughness: 0.95, side: BackSide });
  const sleeve = new Mesh(
    new CylinderGeometry(
      U(PAIL_OUTER_R - PAIL_WALL - 1.5),
      U(PAIL_OUTER_R - PAIL_WALL - 1.5),
      U(PAIL_DEPTH - 2),
      48,
      1,
      true,
    ),
    cavity,
  );
  sleeve.position.y = U(PAIL_DEPTH) / 2;
  sleeve.name = 'sleeve';
  scene.add(sleeve);
  const pailFloor = new Mesh(new CircleGeometry(U(PAIL_OUTER_R - PAIL_WALL), 48), cavity.clone());
  (pailFloor.material as MeshStandardMaterial).side = DoubleSide;
  pailFloor.rotation.x = -Math.PI / 2;
  pailFloor.position.y = 0.004;
  pailFloor.name = 'pailFloor';
  scene.add(pailFloor);

  // --- the lid ------------------------------------------------------------------
  // The panel the holes are cut in is a cooler grey than the rim, and the
  // bores are shaded down so the cut edges read crisp, as on the real lid.
  const panel = new MeshPhysicalMaterial({
    color: 0xe3e5e9,
    roughness: 0.45,
    metalness: 0,
    clearcoat: 0.3,
    clearcoatRoughness: 0.6,
  });
  const bores = new MeshStandardMaterial({ color: 0x7d8087, roughness: 0.7, metalness: 0 });
  const lid = new Mesh(lidGeometry(), [panel, bores]);
  lid.position.y = LID_TOP_Y;
  lid.castShadow = true;
  lid.receiveShadow = true;
  lid.name = 'lid';
  scene.add(lid);

  const rim = new Mesh(lidRimGeometry(), plastic);
  rim.position.y = LID_TOP_Y;
  rim.castShadow = true;
  rim.receiveShadow = true;
  rim.name = 'lidRim';
  scene.add(rim);

  // --- the tub's label and handle (visual only) ---------------------------------
  const band = new Mesh(
    new CylinderGeometry(U(PAIL_OUTER_R + 0.15), U(PAIL_OUTER_R + 0.15), U(PAIL_DEPTH * 0.5), 96, 1, true),
    new MeshPhysicalMaterial({ map: label(), roughness: 0.35, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
  );
  band.position.y = U(PAIL_DEPTH * 0.46);
  band.receiveShadow = true;
  band.name = 'label';
  scene.add(band);

  // A flexible strap hinged high on either side: it runs down the wall and
  // lies on the carpet round the front of the tub, the way it does in the
  // video. Visual only; it never collides.
  const handle = new Group();
  handle.name = 'handle';
  const front = (CAMERA.azimuthDeg * Math.PI) / 180;
  const hingeY = U(PAIL_DEPTH - 14);
  const wallR = U(PAIL_OUTER_R + 1);
  const floorR = U(PAIL_OUTER_R + 17);
  const lie = U(0.9);
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const path: Vector3[] = [];
  const outward: Vector3[] = [];
  const steps = 160;
  for (let i = 0; i <= steps; i++) {
    const phi = -Math.PI / 2 + (i / steps) * Math.PI;
    // 0 at the hinges, 1 at the front.
    const u = Math.cos(phi);
    const angle = front + phi;
    const radial = new Vector3(Math.sin(angle), 0, Math.cos(angle));
    const down = smooth(0, 0.55, u);
    const onFloor = smooth(0.45, 0.8, u);
    const wallY = hingeY - (hingeY - U(8)) * down;
    const y = wallY + (lie - wallY) * onFloor;
    const r = wallR + (floorR - wallR) * onFloor;
    path.push(radial.clone().multiplyScalar(r).setY(y));
    outward.push(radial.clone().lerp(new Vector3(0, 1, 0), onFloor).normalize());
  }
  const across = path.map((_, i) => {
    const next = path[Math.min(i + 1, steps)];
    const prev = path[Math.max(i - 1, 0)];
    const tangent = next.clone().sub(prev).normalize();
    return new Vector3().crossVectors(outward[i], tangent).normalize();
  });
  const strapMesh = new Mesh(strap(path, across, outward, U(11), U(1.8)), plastic.clone());
  // The strap's winding depends on which way the curve runs; draw both faces.
  (strapMesh.material as MeshPhysicalMaterial).side = DoubleSide;
  strapMesh.castShadow = true;
  strapMesh.receiveShadow = true;
  handle.add(strapMesh);
  for (const end of [path[0], path[steps]]) {
    const hinge = new Mesh(new CylinderGeometry(U(5.5), U(5.5), U(3), 24), plastic);
    const radial = new Vector3(end.x, 0, end.z).normalize();
    hinge.position.copy(radial.clone().multiplyScalar(U(PAIL_OUTER_R + 1.2)).setY(end.y));
    hinge.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), radial);
    hinge.castShadow = true;
    handle.add(hinge);
  }
  scene.add(handle);

  // Snap-fit seam and foot ring; the rounded lid edge is part of its mesh.
  for (const [radius, tube, height] of [
    [PAIL_OUTER_R + 1, 1.2, PAIL_DEPTH - 1],
    [PAIL_OUTER_R - 0.5, 1.4, 3],
  ]) {
    const ring = new Mesh(new TorusGeometry(U(radius), U(tube), 12, 128), plastic);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = U(height);
    ring.castShadow = true;
    ring.receiveShadow = true;
    scene.add(ring);
  }

  // --- the pieces ---------------------------------------------------------------
  for (const piece of pieces) {
    // Red painted wood: satin, with the grain just showing through the paint.
    const mesh = new Mesh(
      pieceGeometry(piece.spec),
      new MeshPhysicalMaterial({ color: new Color(piece.spec.color), roughness: 0.48, metalness: 0,
        clearcoat: 0.25, clearcoatRoughness: 0.5, bumpMap: grain, bumpScale: 0.002 }),
    );
    for (const face of grooves(piece.spec)) mesh.add(face);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `piece-${piece.spec.kind}`;
    piece.mesh = mesh;
    scene.add(mesh);
  }

  // --- where a held piece will land ------------------------------------------
  // Its outline, laid flat on whatever it is over: the lid's panel, its rim, or
  // the counter. The held piece rides 20 mm up and the camera looks down at a
  // slant, so without this the eye judges "over the hole" a centimetre wrong.
  const landing = new Map<Piece, Group>();
  for (const piece of pieces) {
    const outline = piece.spec.outline.map((p) => new Vector2(U(p.x), U(p.y)));
    const flat = new Group();
    const fill = new Mesh(
      new ShapeGeometry(new Shape(outline)),
      new MeshBasicMaterial({ color: 0xa5120c, transparent: true, opacity: 0.22, depthWrite: false,
        side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    const edge = new LineLoop(
      new BufferGeometry().setFromPoints(outline),
      new LineBasicMaterial({ color: 0xd8261b, transparent: true, opacity: 0.95, depthWrite: false }),
    );
    // Shapes are drawn in x/y; lying flat, the outline's y is the world's z.
    fill.rotation.x = Math.PI / 2;
    edge.rotation.x = Math.PI / 2;
    flat.add(fill, edge);
    flat.visible = false;
    flat.renderOrder = 2;
    landing.set(piece, flat);
    scene.add(flat);
  }

  // The highest thing any part of the piece is over, judged by where its
  // turned corners actually are, so the outline stays on the rim while any
  // corner still overhangs it and leaves it as soon as none does.
  const corner = new Vector3();
  const surfaceBelow = (piece: Piece, at: Vector3, turn: Quaternion): number => {
    let nearest = Infinity;
    let furthest = 0;
    for (const p of piece.spec.outline) {
      corner.set(U(p.x), 0, U(p.y)).applyQuaternion(turn).add(at);
      const r = Math.hypot(corner.x, corner.z);
      nearest = Math.min(nearest, r);
      furthest = Math.max(furthest, r);
    }
    if (furthest < U(LID_RIM_INNER_R)) return LID_TOP_Y;
    if (nearest < U(LID_R)) return LID_TOP_Y + U(LID_RIM_H);
    return 0;
  };
  const heldAt = new Vector3();
  const heldTurn = new Quaternion();

  const sync = (list: Piece[], held: Piece | null = null): void => {
    for (const [piece, flat] of landing) flat.visible = piece === held;
    if (held) {
      const flat = landing.get(held);
      const at = held.body.translation();
      const turn = held.body.rotation();
      heldAt.set(at.x, 0, at.z);
      heldTurn.set(turn.x, turn.y, turn.z, turn.w);
      flat?.position.set(at.x, surfaceBelow(held, heldAt, heldTurn) + U(0.3), at.z);
      flat?.quaternion.copy(heldTurn);
    }
    for (const piece of list) {
      const translation = piece.body.translation();
      const rotation = piece.body.rotation();
      piece.mesh.position.set(translation.x, translation.y, translation.z);
      piece.mesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      piece.mesh.updateMatrix();
    }
  };

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const hitPlane = new Plane();
  const hitPoint = new Vector3();

  const toNdc = (clientX: number, clientY: number): Vector2 => {
    const rect = gl.getBoundingClientRect();
    return pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
  };

  const pick = (candidates: Piece[], clientX: number, clientY: number): Piece | null => {
    sync(candidates);
    camera.updateMatrixWorld();
    scene.updateMatrixWorld();
    raycaster.setFromCamera(toNdc(clientX, clientY), camera);
    const reachable = candidates.filter((piece) => {
      const p = piece.body.translation();
      return Math.hypot(p.x, p.z) > U(PAIL_OUTER_R) || p.y + U(PIECE_T) > LID_BOTTOM_Y;
    });
    const meshes = reachable.map((piece) => piece.mesh);
    // A block wedged in a bore stays selectable through the lip. Fully deposited
    // blocks are filtered out above so picking never reaches into the pail.
    for (const hit of raycaster.intersectObjects([...meshes, lid], false)) {
      if (hit.object === lid) continue;
      const piece = candidates.find((candidate) => candidate.mesh === hit.object);
      if (piece) return piece;
    }
    return null;
  };

  const pointAt = (clientX: number, clientY: number, y: number): { x: number; z: number } | null => {
    camera.updateMatrixWorld();
    raycaster.setFromCamera(toNdc(clientX, clientY), camera);
    hitPlane.setComponents(0, 1, 0, -y);
    if (!raycaster.ray.intersectPlane(hitPlane, hitPoint)) return null;
    return { x: hitPoint.x, z: hitPoint.z };
  };
  const carryPoint = (clientX: number, clientY: number): { x: number; z: number } | null =>
    pointAt(clientX, clientY, CARRY_Y);

  const projected = new Vector3();
  const project = (point: { x: number; y: number; z: number }): { x: number; y: number } => {
    const rect = gl.getBoundingClientRect();
    projected.set(point.x, point.y, point.z).project(camera);
    return {
      x: rect.left + ((projected.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - projected.y) / 2) * rect.height,
    };
  };

  const faceNormal = new Vector3();
  const inspect = (clientX: number, clientY: number) => {
    sync([]);
    scene.updateMatrixWorld();
    raycaster.setFromCamera(toNdc(clientX, clientY), camera);
    const hits = raycaster.intersectObjects(scene.children, true);
    const hit = hits[0];
    if (!hit) return null;
    const mesh = hit.object as Mesh;
    const geometry = mesh.geometry as BufferGeometry;
    if (hit.face) {
      faceNormal.set(hit.face.normal.x, hit.face.normal.y, hit.face.normal.z);
      if (geometry.hasAttribute('normal')) {
        // Interpolated vertex normal: what the shading actually uses.
        const n = geometry.getAttribute('normal');
        const { a, b, c } = { a: hit.face.a, b: hit.face.b, c: hit.face.c };
        faceNormal
          .set(0, 0, 0)
          .add(new Vector3(n.getX(a), n.getY(a), n.getZ(a)))
          .add(new Vector3(n.getX(b), n.getY(b), n.getZ(b)))
          .add(new Vector3(n.getX(c), n.getY(c), n.getZ(c)))
          .normalize();
      }
      faceNormal.transformDirection(mesh.matrixWorld);
    }
    const name: string = mesh.name || mesh.type;
    return {
      mesh: name,
      point: [hit.point.x, hit.point.y, hit.point.z].map((v) => +v.toFixed(3)) as [
        number,
        number,
        number,
      ],
      normal: [faceNormal.x, faceNormal.y, faceNormal.z].map((v) => +v.toFixed(3)) as [
        number,
        number,
        number,
      ],
    };
  };

  const resize = (): void => {
    const width = gl.clientWidth || 1;
    const height = gl.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  resize();
  return {
    gl,
    render: () => renderer.render(scene, camera),
    sync,
    pick,
    pointAt,
    carryPoint,
    project,
    resize,
    rotateView,
    resetView: () => placeCamera(azimuth),
    inspect,
    debug: { scene, sun },
  };
}
