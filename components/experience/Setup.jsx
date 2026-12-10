'use client';

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TRACKS, formatTime, progressOf } from './controls';

// Room layout in meters, Y up, desk top at y = 0, back wall at z = -0.41.
const DESK_THICKNESS = 0.04;
const DESK_MAIN = { x: [-0.8, 0.8], z: [-0.4, 0.4] };
// Short leg of the L, on the left, running towards the viewer.
const DESK_RETURN = { x: [-1.45, -0.8], z: [-0.4, 0.95] };
const DESK_LEGS = [[0.76, -0.36], [0.76, 0.36], [-0.84, 0.91], [-1.41, 0.91], [-1.41, -0.36]];
const LEG_HEIGHT = 0.72;
const WALL_HEIGHT = [-0.025, 0.725];

const MAIN_SCREEN = [0.545, 0.315];
const PORTABLE_SCREEN = [0.344, 0.194];
// Thin bezel on three sides and a slightly taller chin; the front frame is FRAME_DEPTH deep.
const BEZEL = 0.004;
const CHIN = 0.011;
const FRAME_DEPTH = 0.008;
// Back housing narrows to this share of the front frame.
const HOUSING_TAPER = 0.72;
const VESA = { plate: [0.1, 0.1, 0.004], knuckle: [0.04, 0.05, 0.014] };
// [x, y, z] centre of each panel, its [pitch, yaw] and the depth of its back housing.
const MONITORS = {
  main: { position: [0.12, 0.415, -0.27], rotation: [-0.06, 0, 0], housing: 0.022 },
  left: { position: [-0.45, 0.44, -0.22], rotation: [-0.06, 0.35, 0], housing: 0.022 },
  portable: { position: [0.12, 0.13, -0.2], rotation: [-0.15, 0, 0], housing: 0.005 },
};
export const MAIN_MONITOR = { ...MONITORS.main, size: MAIN_SCREEN };
export const LEFT_MONITOR = { ...MONITORS.left, size: MAIN_SCREEN };
export const PORTABLE_MONITOR = { ...MONITORS.portable, size: PORTABLE_SCREEN };
// The player page repaints this often while music plays (progress bar and level bars).
const PLAYER_REPAINT_MS = 250;
// Below this share of power a monitor shows the sleep page instead of a dimmed picture.
const SLEEP_BELOW = 0.02;
// Arm pole on a grommet base at the back edge, hidden behind the main monitor.
const POLE = { x: 0.12, z: -0.365, height: 0.5, radius: 0.016 };
// Each arm: collar height on the pole and the elbow between its two segments; it ends behind its monitor.
const ARMS = [
  { monitor: 'left', mount: 0.365, elbow: [-0.17, 0.44, -0.372] },
  { monitor: 'main', mount: 0.465, elbow: [0.26, 0.415, -0.37] },
  { monitor: 'portable', mount: 0.13, elbow: [0.0, 0.13, -0.335] },
];
const ARM_BEAM = [0.02, 0.03];
const UP = new THREE.Vector3(0, 1, 0);

// Xigmatek-style dual-chamber "aquarium" case on the L return, glass on the front and the side facing the desk.
const CASE = { position: [-1.1, 0.008, -0.17], size: [0.28, 0.46, 0.42] };
// Bottom rail, top panel, sheet thickness and the width of the hidden PSU chamber on the left.
const CASE_PLINTH = 0.036;
const CASE_ROOF = 0.02;
const CASE_SHEET = 0.006;
const CASE_CHAMBER = 0.085;
// 120 mm fan: frame side, thickness and the radius of the blade opening.
const FAN = { size: 0.116, depth: 0.024, hole: 0.053, blades: 9 };
const FAN_SPEED = 9;
// How quickly the fans spin up and coast down (higher is quicker).
const FAN_INERTIA = 1.4;
const RGB_GLOW = 1.8;
const BLADE_GLOW = 0.12;
const CASE_LIGHT = 0.4;
// Power button on the front of the roof band, above the PSU chamber: [x, y, z] in case space, and its two looks.
const POWER_BUTTON_AT = [-CASE.size[0] / 2 + 0.03, CASE.size[1] - CASE_ROOF / 2, CASE.size[2] / 2];
const BUTTON_ON = { color: new THREE.Color('#9ff4ff'), glow: 2.2 };
const BUTTON_STANDBY = { color: new THREE.Color('#ff5a3c'), glow: 0.9 };
export const PC_CASE = CASE;
export const POWER_BUTTON = CASE.position.map((value, axis) => value + POWER_BUTTON_AT[axis]);
// Hue offsets of the four ARGB zones: side fans, floor fans, radiator + exhaust fans, accents.
const RGB_ZONES = [0, 0.08, 0.16, 0.3];
const CABLE_COLORS = ['#e8e8ee', '#ff4d8d', '#e8e8ee', '#00e5ff'];

function span([a, b]) {
  return [b - a, (a + b) / 2];
}

function Slab({ x, y, z, material }) {
  const [w, cx] = span(x);
  const [h, cy] = span(y);
  const [d, cz] = span(z);
  return (
    <mesh position={[cx, cy, cz]} material={material}>
      <boxGeometry args={[w, h, d]} />
    </mesh>
  );
}

// ---- Geometry helpers: every static part is baked into a few merged geometries, one draw call per material.
function box(x, y, z) {
  const [w, cx] = span(x);
  const [h, cy] = span(y);
  const [d, cz] = span(z);
  return new THREE.BoxGeometry(w, h, d).translate(cx, cy, cz);
}

// Cylinder centred on `centre` with its axis along 'x', 'y' or 'z'.
function disc(centre, radius, length, axis = 'y', segments = 20) {
  const geometry = new THREE.CylinderGeometry(radius, radius, length, segments);
  if (axis === 'x') geometry.rotateZ(-Math.PI / 2);
  if (axis === 'z') geometry.rotateX(Math.PI / 2);
  return geometry.translate(...centre);
}

// Ring centred on `centre` whose hole looks along 'x', 'y' or 'z'.
function torus(centre, radius, tube, axis = 'z') {
  const geometry = new THREE.TorusGeometry(radius, tube, 6, 40);
  if (axis === 'x') geometry.rotateY(Math.PI / 2);
  if (axis === 'y') geometry.rotateX(Math.PI / 2);
  return geometry.translate(...centre);
}

function tube(points, radius) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 14, radius, 6);
}

// Box beam from one point to another, `height` measured towards world up.
function beam(from, to, [width, height]) {
  const a = new THREE.Vector3(...from);
  const z = new THREE.Vector3(...to).sub(a);
  const length = z.length();
  z.normalize();
  const x = new THREE.Vector3().crossVectors(UP, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  const matrix = new THREE.Matrix4().makeBasis(x, y, z).setPosition(a.addScaledVector(z, length / 2));
  return new THREE.BoxGeometry(width, height, length).applyMatrix4(matrix);
}

function tint(geometry, color) {
  const rgb = new THREE.Color(color);
  const colors = new Float32Array(geometry.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i);
  return geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function pose(position, rotation = [0, 0, 0]) {
  return new THREE.Matrix4().compose(new THREE.Vector3(...position), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)), new THREE.Vector3(1, 1, 1));
}

function merged(parts) {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  const geometry = mergeGeometries(flat);
  new Set([...parts, ...flat]).forEach((part) => part.dispose());
  return geometry;
}

function canvasTexture(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function useCanvasTexture(width, height, draw) {
  const texture = useMemo(() => canvasTexture(width, height), [width, height]);
  useEffect(() => {
    const paint = () => {
      draw(texture.image.getContext('2d'));
      texture.needsUpdate = true;
    };
    paint();
    document.fonts?.ready.then(paint);
  }, [texture, draw]);
  return texture;
}

const CODE_KEYWORDS = new Set(['export', 'async', 'function', 'const', 'await', 'if', 'throw', 'new', 'return']);
const CODE_LINES = [
  '// Sporto: advance the winner to the next round',
  'export async function finishMatch(id, score) {',
  '  const match = await db.match.findUnique({ where: { id } });',
  "  if (!match) throw new NotFoundException('match');",
  '  const winner = score.home > score.away ? match.home : match.away;',
  '  await db.match.update({ where: { id }, data: { score, winner } });',
  '  const next = bracket.nextSlot(match);',
  '  if (next) await db.match.update({ where: { id: next.id },',
  '    data: { [next.side]: winner } });',
  "  io.to(`court:${match.courtId}`).emit('score', score);",
  '  return { ok: true, winner };',
  '}',
];

function tokenColor(token) {
  if (CODE_KEYWORDS.has(token)) return '#ff7b72';
  if (/^['`]/.test(token)) return '#a5d6ff';
  if (/\w\(/.test(token)) return '#d2a8ff';
  return '#c9d1d9';
}

function drawCode(ctx) {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#161b22';
  ctx.fillRect(0, 0, width, 64);
  ctx.fillRect(0, 64, 250, height);
  ctx.font = "500 26px 'DM Mono', monospace";
  ctx.fillStyle = '#8b949e';
  ctx.fillText('sporto-api / matches.service.ts', 280, 42);
  ['src', '  matches', '  courts', '  scoring', 'test', 'package.json'].forEach((name, i) => ctx.fillText(name, 24, 120 + i * 44));
  ctx.font = "400 27px 'DM Mono', monospace";
  CODE_LINES.forEach((line, row) => {
    const y = 125 + row * 44;
    ctx.fillStyle = '#484f58';
    ctx.fillText(String(row + 1).padStart(2, ' '), 275, y);
    if (line.trim().startsWith('//')) {
      ctx.fillStyle = '#8b949e';
      ctx.fillText(line, 340, y);
      return;
    }
    let x = 340;
    line.split(/(\s+)/).forEach((token) => {
      ctx.fillStyle = tokenColor(token);
      ctx.fillText(token, x, y);
      x += ctx.measureText(token).width;
    });
  });
  ctx.fillStyle = '#010409';
  ctx.fillRect(250, 690, width - 250, height - 690);
  ctx.font = "400 26px 'DM Mono', monospace";
  ctx.fillStyle = '#8b949e';
  ctx.fillText('$ npm test -- matches', 280, 740);
  ctx.fillStyle = '#3fb950';
  ctx.fillText('PASS  test/matches.e2e-spec.ts  (42 tests)', 280, 790);
  ctx.fillStyle = '#c9d1d9';
  ctx.fillText('Tests: 42 passed, 42 total   Time: 3.8 s', 280, 840);
}

// The music player on the portable monitor. `view`: { playing, track, time, duration, lively }.
function drawPlayer(ctx, { playing, track, time, duration, lively }) {
  const { width, height } = ctx.canvas;
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#0b0614');
  bg.addColorStop(1, '#1a0b2e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  const art = ctx.createLinearGradient(70, 150, 430, 510);
  art.addColorStop(0, '#ff4d8d');
  art.addColorStop(1, '#00e5ff');
  ctx.fillStyle = art;
  ctx.fillRect(70, 150, 360, 360);
  ctx.fillStyle = '#0b0614';
  ctx.font = "700 92px 'Space Grotesk', sans-serif";
  ctx.fillText('LOFI', 130, 365);
  ctx.font = "500 28px 'DM Mono', monospace";
  ctx.fillStyle = playing ? '#ff4d8d' : '#9a8fb5';
  ctx.fillText(playing ? 'NOW PLAYING' : time > 0 ? 'PAUSED' : 'CLICK TO PLAY', 490, 200);
  ctx.fillStyle = '#f2f4ff';
  ctx.font = "700 60px 'Space Grotesk', sans-serif";
  ctx.fillText(TRACKS[track].title, 490, 290);
  ctx.fillStyle = '#9a8fb5';
  ctx.font = "400 36px 'Space Grotesk', sans-serif";
  ctx.fillText(`babydanh radio  ·  ${track + 1} / ${TRACKS.length}`, 490, 345);
  // Transport glyph: pause bars while playing, a play triangle otherwise.
  ctx.fillStyle = '#f2f4ff';
  if (playing) {
    ctx.fillRect(492, 382, 10, 36);
    ctx.fillRect(512, 382, 10, 36);
  } else {
    ctx.beginPath();
    ctx.moveTo(492, 380);
    ctx.lineTo(524, 400);
    ctx.lineTo(492, 420);
    ctx.fill();
  }
  // Level bars dance while music plays; they rest for paused music and for visitors who ask for reduced motion.
  ctx.fillStyle = playing ? '#00e5ff' : '#2a1f3d';
  for (let bar = 0; bar < 18; bar += 1) {
    const level = playing && lively ? 0.5 + 0.5 * Math.sin(time * (5 + (bar % 5)) + bar * 1.7) : 0.12;
    const tall = 6 + level * 32;
    ctx.fillRect(560 + bar * 14, 420 - tall, 8, tall);
  }
  ctx.fillStyle = '#2a1f3d';
  ctx.fillRect(490, 450, 700, 8);
  ctx.fillStyle = '#ff4d8d';
  ctx.fillRect(490, 450, 700 * progressOf(time, duration), 8);
  ctx.font = "400 26px 'DM Mono', monospace";
  ctx.fillStyle = '#9a8fb5';
  ctx.fillText(formatTime(time), 490, 500);
  ctx.textAlign = 'right';
  ctx.fillText(formatTime(duration), 1190, 500);
  ctx.textAlign = 'left';
}

// A monitor with no signal: almost black, with a small notice.
function drawSleep(ctx) {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#020305';
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#4a5663';
  ctx.font = "500 30px 'DM Mono', monospace";
  ctx.fillText('NO SIGNAL', width / 2, height / 2);
  ctx.fillStyle = '#2b333d';
  ctx.font = "400 20px 'DM Mono', monospace";
  ctx.fillText('The PC is off. Press its power button.', width / 2, height / 2 + 40);
  ctx.textAlign = 'left';
}

// Show `texture` at brightness `power` (0..1) on a monitor's material; with no power left it shows the sleep page.
export function showScreen(material, texture, sleep, power) {
  const asleep = power < SLEEP_BELOW;
  material.map = asleep ? sleep : texture;
  material.color.setScalar(asleep ? 1 : power);
}

function drawCaseLogo(ctx) {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#0a0a0c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#e8e8ea';
  ctx.font = "700 40px 'Space Grotesk', sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('XIGMATEK', width / 2, height / 2 + 2);
}

// Perforated top panel of the case.
function drawVent(ctx) {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#17181d';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#020203';
  const step = 12;
  for (let row = 0; row * step < height; row += 1) {
    for (let col = 0; col * step < width; col += 1) {
      ctx.beginPath();
      ctx.arc(col * step + (row % 2 ? step / 2 : 0), row * step, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// Tempered glass without transmission: a faint tint, two diagonal reflections and a bright polished edge.
function drawGlass(ctx) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(150, 200, 235, 0.035)';
  ctx.fillRect(0, 0, width, height);
  const sheen = ctx.createLinearGradient(0, height, width, 0);
  [[0.2, 0], [0.3, 0.1], [0.36, 0.015], [0.46, 0.06], [0.54, 0], [1, 0]].forEach(([stop, alpha]) => sheen.addColorStop(stop, `rgba(255, 255, 255, ${alpha})`));
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(190, 235, 255, 0.4)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, width - 3, height - 3);
}

// Distance from the panel centre to the arm joint behind the VESA knuckle.
function backset(housing) {
  return FRAME_DEPTH / 2 + housing + VESA.plate[2] + VESA.knuckle[2];
}

// Front frame, tapered back housing, VESA plate and tilt knuckle as one geometry.
function monitorShell([w, h], housing) {
  const outer = [w + BEZEL * 2, h + BEZEL + CHIN];
  const drop = (BEZEL - CHIN) / 2;
  // A four-sided frustum is a tapered box once it is turned 45 degrees.
  const taper = new THREE.CylinderGeometry(HOUSING_TAPER * Math.SQRT1_2, Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4).rotateX(-Math.PI / 2);
  const back = -FRAME_DEPTH / 2 - housing;
  const [pw, ph, pd] = VESA.plate;
  const [kw, kh, kd] = VESA.knuckle;
  return merged([
    new THREE.BoxGeometry(...outer, FRAME_DEPTH).translate(0, drop, 0),
    taper.scale(...outer, housing).translate(0, drop, back + housing / 2),
    new THREE.BoxGeometry(pw, ph, pd).translate(0, 0, back - pd / 2),
    new THREE.BoxGeometry(kw, kh, kd).translate(0, 0, back - pd - kd / 2),
  ]);
}

function Monitor({ size, position, rotation, housing, texture, screenRef, shell }) {
  const geometry = useMemo(() => monitorShell(size, housing), [size, housing]);
  return (
    <group position={position} rotation={rotation}>
      <mesh geometry={geometry} material={shell} />
      <mesh position={[0, 0, FRAME_DEPTH / 2 + 0.0005]}>
        <planeGeometry args={size} />
        <meshBasicMaterial ref={screenRef} map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

// Point on the arm side of a monitor: straight behind the panel centre.
function backOf({ position, rotation, housing }) {
  const [x, y, z] = position;
  const reach = backset(housing);
  return [x - Math.sin(rotation[1]) * reach, y, z - Math.cos(rotation[1]) * reach];
}

// Grommet base, pole and three two-segment arms with a gas-spring strut under each first segment.
function armsGeometry() {
  const { x, z, height, radius } = POLE;
  const parts = [
    box([x - 0.045, x + 0.045], [0, 0.008], [z - 0.033, z + 0.04]),
    disc([x, 0.023, z], radius + 0.008, 0.03),
    disc([x, height / 2, z], radius, height),
    disc([x, height + 0.003, z], radius + 0.002, 0.006),
  ];
  ARMS.forEach(({ monitor, mount, elbow }) => {
    const head = backOf(MONITORS[monitor]);
    const start = [x, mount, z];
    const strut = (point) => [point[0], point[1] - ARM_BEAM[1] / 2 - 0.006, point[2]];
    parts.push(
      disc(start, radius + 0.008, 0.05),
      beam(start, elbow, ARM_BEAM),
      beam(strut(start), strut(elbow), [0.008, 0.008]),
      disc(elbow, 0.017, 0.044),
      beam(elbow, head, ARM_BEAM),
      disc(head, 0.015, 0.04),
    );
  });
  return merged(parts);
}

function MonitorArms({ metal }) {
  const geometry = useMemo(armsGeometry, []);
  return <mesh geometry={geometry} material={metal} />;
}

function roundedSquare(size, radius) {
  const half = size / 2;
  const inner = half - radius;
  const shape = new THREE.Shape();
  shape.moveTo(-inner, -half);
  [[inner, -inner, -0.5], [inner, inner, 0], [-inner, inner, 0.5], [-inner, -inner, 1]].forEach(([cx, cy, turn]) => {
    shape.absarc(cx, cy, radius, turn * Math.PI, (turn + 0.5) * Math.PI, false);
  });
  const hole = new THREE.Path();
  hole.absarc(0, 0, FAN.hole, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  return shape;
}

// One fan in its own space, looking along +Z: [frame parts, light parts]. The blades are a separate spinning geometry.
function fanParts() {
  const { size, depth, hole } = FAN;
  const back = -depth / 2 + 0.002;
  const edge = size / 2 + 0.0004;
  const frame = [
    new THREE.ExtrudeGeometry(roundedSquare(size, 0.012), { depth, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -depth / 2),
    new THREE.BoxGeometry(hole * 2, 0.004, 0.003).rotateZ(Math.PI / 4).translate(0, 0, back),
    new THREE.BoxGeometry(hole * 2, 0.004, 0.003).rotateZ(-Math.PI / 4).translate(0, 0, back),
    disc([0, 0, back], 0.018, 0.004, 'z'),
  ];
  // Front ring round the opening, infinity-mirror rings on the hub, and a light bar on each side of the frame.
  const lights = [
    torus([0, 0, depth / 2 - 0.002], hole - 0.0015, 0.0026),
    ...[0.0165, 0.012, 0.0075, 0.003].map((r) => new THREE.RingGeometry(r - 0.0013, r, 28).translate(0, 0, 0.0085)),
    box([-0.036, 0.036], [edge - 0.002, edge], [-0.0015, 0.0015]),
    box([-0.036, 0.036], [-edge, -edge + 0.002], [-0.0015, 0.0015]),
    box([edge - 0.002, edge], [-0.036, 0.036], [-0.0015, 0.0015]),
    box([-edge, -edge + 0.002], [-0.036, 0.036], [-0.0015, 0.0015]),
  ];
  return [frame, lights];
}

function bladesGeometry() {
  const parts = [disc([0, 0, 0], 0.0175, 0.016, 'z')];
  for (let i = 0; i < FAN.blades; i += 1) {
    parts.push(new THREE.BoxGeometry(0.034, 0.022, 0.0016).rotateX(0.55).translate(0.034, 0, 0).rotateZ((i / FAN.blades) * Math.PI * 2));
  }
  return merged(parts);
}

// Everything inside and around the case, in case space (origin at the centre of the footprint, y = 0 at the bottom).
function buildCase() {
  const [W, H, D] = CASE.size;
  const wall = -W / 2 + CASE_CHAMBER; // motherboard tray; the PSU chamber hides behind it
  const inner = [CASE_PLINTH, H - CASE_ROOF];
  const pcb = wall + 0.004;
  const fanRows = [-0.12, 0, 0.12];
  const [bx, by, bz] = POWER_BUTTON_AT;
  // [position, rotation, ARGB zone]: 3 side intakes next to the board, 3 on the floor, 3 under the radiator, 1 exhaust.
  const fans = [
    ...[0.105, 0.225, 0.345].map((y) => [[wall + FAN.depth / 2, y, 0.135], [0, Math.PI / 2, 0], 0]),
    ...fanRows.map((z) => [[0.05, CASE_PLINTH + FAN.depth / 2, z], [-Math.PI / 2, 0, 0], 1]),
    ...fanRows.map((z) => [[0.05, 0.412 - FAN.depth / 2, z], [Math.PI / 2, 0, 0], 2]),
    [[0.05, 0.3, -D / 2 + CASE_SHEET + FAN.depth / 2], [0, 0, 0], 2],
  ].map(([position, rotation, zone]) => ({ matrix: pose(position, rotation), zone }));

  const frame = [
    box([-W / 2, W / 2], [0, CASE_PLINTH], [-D / 2, D / 2]),
    box([-W / 2, W / 2], [H - CASE_ROOF, H], [-D / 2, D / 2]),
    box([-W / 2, W / 2], inner, [-D / 2, -D / 2 + CASE_SHEET]),
    box([-W / 2, -W / 2 + CASE_SHEET], inner, [-D / 2, D / 2]),
    box([wall - 0.004, wall], inner, [-D / 2, D / 2]),
    box([-W / 2, wall], inner, [D / 2 - CASE_SHEET, D / 2]),
    // rear edge the side glass closes against, and the radiator under the roof
    box([W / 2 - CASE_SHEET, W / 2 + 0.001], inner, [-D / 2, -D / 2 + 0.012]),
    box([-0.04, 0.115], [0.412, inner[1]], [-0.2, 0.2]),
    ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz]) => disc([sx * (W / 2 - 0.035), -0.004, sz * (D / 2 - 0.04)], 0.014, 0.008)),
  ];
  const board = [
    box([wall, pcb], [0.125, 0.405], [-0.195, 0.065]),
    // PCIe riser ribbon, pump cap, graphics card fan wells, top USB ports
    box([pcb, 0.05], [0.1, 0.105], [-0.13, -0.04]),
    disc([pcb + 0.032, 0.335, -0.085], 0.027, 0.004, 'x', 28),
    ...[-0.145, -0.055, 0.035].map((z) => disc([0.0955, 0.168, z], 0.04, 0.002, 'x', 28)),
    box([-W / 2 + 0.02, -W / 2 + 0.035], [H, H + 0.0008], [D / 2 - 0.075, D / 2 - 0.068]),
    box([-W / 2 + 0.02, -W / 2 + 0.035], [H, H + 0.0008], [D / 2 - 0.06, D / 2 - 0.053]),
  ];
  const metal = [
    // VRM heatsink fins above the socket, the I/O shroud behind it, chipset cover and M.2 shield
    ...Array.from({ length: 6 }, (_, i) => box([pcb, pcb + 0.026], [0.378, 0.403], [-0.15 + i * 0.021, -0.137 + i * 0.021])),
    box([pcb, pcb + 0.038], [0.255, 0.403], [-0.195, -0.158]),
    box([pcb, pcb + 0.012], [0.135, 0.215], [-0.03, 0.055]),
    box([pcb, pcb + 0.006], [0.228, 0.248], [-0.14, 0.0]),
    // AIO pump block, RAM heat spreaders, graphics card backplate and fan hubs
    disc([pcb + 0.015, 0.335, -0.085], 0.034, 0.03, 'x', 28),
    ...[0, 1, 2, 3].map((i) => box([pcb, pcb + 0.032], [0.275, 0.4], [-0.005 + i * 0.013, 0.002 + i * 0.013])),
    box([0.039, 0.045], [0.1, 0.235], [-0.2, 0.09]),
    ...[-0.145, -0.055, 0.035].map((z) => disc([0.097, 0.168, z], 0.012, 0.002, 'x')),
    // power button cap
    disc([bx, by, bz + 0.001], 0.0055, 0.002, 'z'),
  ];
  const shroud = [
    box([0.045, 0.095], [0.1, 0.235], [-0.2, 0.09]),
    box([0.095, 0.098], [0.1, 0.122], [-0.2, 0.09]),
    box([0.095, 0.098], [0.213, 0.235], [-0.2, 0.09]),
  ];
  const accents = [
    torus([pcb + 0.0345, 0.335, -0.085], 0.03, 0.0028, 'x'),
    torus([pcb + 0.0345, 0.335, -0.085], 0.017, 0.0014, 'x'),
    ...[0, 1, 2, 3].map((i) => box([pcb + 0.032, pcb + 0.038], [0.275, 0.4], [-0.004 + i * 0.013, 0.001 + i * 0.013])),
    box([0.098, 0.0995], [0.219, 0.227], [-0.18, 0.07]),
    box([0.06, 0.08], [0.235, 0.2375], [-0.17, 0.06]),
    ...[-0.145, -0.055, 0.035].map((z) => torus([0.0965, 0.168, z], 0.041, 0.0013, 'x')),
    // light bar where the glass meets the PSU chamber, chipset stripe
    box([wall - 0.005, wall - 0.001], [inner[0] + 0.015, inner[1] - 0.015], [D / 2, D / 2 + 0.001]),
    box([pcb + 0.012, pcb + 0.0135], [0.14, 0.144], [-0.025, 0.05]),
  ];
  // Sleeved cables: the 24-pin bundle beside the RAM, the graphics card power lead, and the two AIO tubes.
  const cables = [
    ...Array.from({ length: 6 }, (_, i) => {
      const y = 0.3 + i * 0.0065;
      return tint(tube([[wall, y, 0.073], [wall + 0.03, y, 0.068], [wall + 0.03, y, 0.058], [pcb, y, 0.054]], 0.0025), CABLE_COLORS[i % 2]);
    }),
    ...Array.from({ length: 6 }, (_, i) => {
      const z = -0.115 + i * 0.0065;
      return tint(tube([[wall, 0.262, z], [0.015, 0.285, z], [0.06, 0.275, z], [0.07, 0.237, z]], 0.0025), CABLE_COLORS[2 + (i % 2)]);
    }),
    ...[-0.1, -0.07].map((z) => tint(tube([[pcb + 0.03, 0.352, z], [0.008, 0.366, z - 0.02], [-0.014, 0.394, z - 0.055], [-0.026, 0.414, z - 0.075]], 0.006), '#1a1b20')),
  ];
  const [fanFrame, fanLights] = fanParts();
  const lights = RGB_ZONES.map((_, zone) => (zone === RGB_ZONES.length - 1 ? accents : []));
  fans.forEach(({ matrix, zone }) => {
    frame.push(...fanFrame.map((part) => part.clone().applyMatrix4(matrix)));
    lights[zone].push(...fanLights.map((part) => part.clone().applyMatrix4(matrix)));
  });
  [...fanFrame, ...fanLights].forEach((part) => part.dispose());
  return {
    wall,
    inner,
    fans: fans.map(({ matrix }) => matrix),
    frame: merged(frame),
    board: merged(board),
    metal: merged(metal),
    shroud: merged(shroud),
    cables: merged(cables),
    lights: lights.map(merged),
    // the ring round the power button glows on its own: it stays lit, in another colour, when the PC is off
    button: torus([bx, by, bz + 0.001], 0.0072, 0.0013, 'z'),
    blades: bladesGeometry(),
  };
}

// power: the switch position; fx.current.power: its eased 0..1 value, shared with the monitors and the keyboard.
function AquariumPC({ calm, power, fx }) {
  const [W, H, D] = CASE.size;
  const light = useRef(null);
  const blades = useRef(null);
  const logo = useCanvasTexture(512, 64, drawCaseLogo);
  const vent = useCanvasTexture(256, 512, drawVent);
  const sheen = useCanvasTexture(256, 256, drawGlass);
  const parts = useMemo(buildCase, []);
  const mats = useMemo(() => ({
    frame: new THREE.MeshStandardMaterial({ color: '#1c1d22', roughness: 0.45, metalness: 0.3 }),
    board: new THREE.MeshStandardMaterial({ color: '#0d0f14', roughness: 0.75 }),
    metal: new THREE.MeshStandardMaterial({ color: '#343844', roughness: 0.4, metalness: 0.55 }),
    shroud: new THREE.MeshStandardMaterial({ color: '#262a33', roughness: 0.35, metalness: 0.5 }),
    cables: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
    // Milky blades pick up a little of the ring colour, like real ARGB fans.
    blades: new THREE.MeshStandardMaterial({ color: '#4a5060', roughness: 0.5, emissive: '#00e5ff', emissiveIntensity: 0.12 }),
    vent: new THREE.MeshStandardMaterial({ map: vent, roughness: 0.55, metalness: 0.4 }),
    glass: new THREE.MeshBasicMaterial({ map: sheen, transparent: true, depthWrite: false }),
    rgb: RGB_ZONES.map(() => new THREE.MeshStandardMaterial({ color: '#111', emissive: '#00e5ff', emissiveIntensity: RGB_GLOW })),
    button: new THREE.MeshStandardMaterial({ color: '#111', emissive: BUTTON_ON.color, emissiveIntensity: BUTTON_ON.glow }),
  }), [vent, sheen]);
  const spin = useMemo(() => ({ angle: 0, speed: FAN_SPEED, turn: new THREE.Matrix4(), matrix: new THREE.Matrix4() }), []);
  const placeBlades = () => {
    spin.turn.makeRotationZ(spin.angle);
    parts.fans.forEach((fan, i) => blades.current.setMatrixAt(i, spin.matrix.multiplyMatrices(fan, spin.turn)));
    blades.current.instanceMatrix.needsUpdate = true;
  };
  useEffect(placeBlades);
  useFrame(({ clock }, delta) => {
    const t = calm ? 0 : clock.elapsedTime;
    const on = fx.current.power;
    mats.rgb.forEach((m, i) => {
      m.emissive.setHSL((t * 0.15 + RGB_ZONES[i]) % 1, 1, 0.5);
      m.emissiveIntensity = RGB_GLOW * on;
    });
    mats.blades.emissive.copy(mats.rgb[1].emissive);
    mats.blades.emissiveIntensity = BLADE_GLOW * on;
    mats.button.emissive.lerpColors(BUTTON_STANDBY.color, BUTTON_ON.color, on);
    mats.button.emissiveIntensity = THREE.MathUtils.lerp(BUTTON_STANDBY.glow, BUTTON_ON.glow, on);
    if (light.current) {
      light.current.color.setHSL((t * 0.15 + 0.2) % 1, 0.7, 0.65);
      light.current.intensity = CASE_LIGHT * on;
    }
    if (calm) return;
    // The fans have inertia: they coast down after power off and spin up again after power on.
    spin.speed = THREE.MathUtils.damp(spin.speed, power ? FAN_SPEED : 0, FAN_INERTIA, delta);
    if (spin.speed < 0.01) return;
    spin.angle = (spin.angle + delta * spin.speed) % (Math.PI * 2);
    placeBlades();
  });
  const [low, high] = parts.inner;
  const glassY = (low + high) / 2;
  const glassH = high - low;
  return (
    <group position={CASE.position}>
      <mesh geometry={parts.frame} material={mats.frame} />
      <mesh geometry={parts.board} material={mats.board} />
      <mesh geometry={parts.metal} material={mats.metal} />
      <mesh geometry={parts.shroud} material={mats.shroud} />
      <mesh geometry={parts.cables} material={mats.cables} />
      {parts.lights.map((geometry, zone) => (
        <mesh key={zone} geometry={geometry} material={mats.rgb[zone]} />
      ))}
      <mesh geometry={parts.button} material={mats.button} />
      <instancedMesh ref={blades} args={[parts.blades, mats.blades, parts.fans.length]} frustumCulled={false} />
      {/* mesh top over the main chamber, logo on the bottom rail */}
      <mesh position={[(parts.wall + W / 2) / 2, H + 0.0006, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.vent}>
        <planeGeometry args={[W / 2 - parts.wall - 0.03, D - 0.04]} />
      </mesh>
      <mesh position={[(parts.wall + W / 2) / 2, CASE_PLINTH / 2, D / 2 + 0.0006]}>
        <planeGeometry args={[0.11, 0.01375]} />
        <meshBasicMaterial map={logo} toneMapped={false} />
      </mesh>
      {/* panoramic glass: front and desk-facing side meet with no corner pillar */}
      <mesh position={[(parts.wall + W / 2) / 2, glassY, D / 2 - 0.001]} material={mats.glass} renderOrder={1}>
        <planeGeometry args={[W / 2 - parts.wall, glassH]} />
      </mesh>
      <mesh position={[W / 2 - 0.001, glassY, CASE_SHEET / 2]} rotation={[0, Math.PI / 2, 0]} material={mats.glass} renderOrder={1}>
        <planeGeometry args={[D - CASE_SHEET, glassH]} />
      </mesh>
      <pointLight ref={light} intensity={CASE_LIGHT} distance={0.7} decay={2} position={[0.06, 0.26, 0.04]} />
    </group>
  );
}

// mainScreen/mainScreenRef: the page texture of the main monitor and a ref to its material, so the caller can swap pages.
// sleepRef receives the "no signal" texture. power/fx: the PC switch and its eased value. music: see useMusic.
export default function Setup({ mainScreen, mainScreenRef, sleepRef, deskMaterial, wallMaterial, power, fx, music }) {
  // Skip spinning and colour cycling for visitors who ask for reduced motion.
  const calm = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const leftScreen = useCanvasTexture(1600, 925, drawCode);
  const sleepScreen = useCanvasTexture(800, 462, drawSleep);
  const portableScreen = useMemo(() => canvasTexture(1280, 720), []);
  const leftMaterial = useRef(null);
  const { audioRef, playing, track } = music;
  useEffect(() => {
    sleepRef.current = sleepScreen;
  }, [sleepRef, sleepScreen]);
  // The player page follows the music: one paint per change, and a slow repaint loop while a track plays.
  useEffect(() => {
    let cancelled = false;
    const paint = () => {
      if (cancelled || document.hidden) return;
      const audio = audioRef.current;
      drawPlayer(portableScreen.image.getContext('2d'), { playing, track, time: audio?.currentTime ?? 0, duration: audio?.duration, lively: !calm });
      portableScreen.needsUpdate = true;
    };
    paint();
    document.fonts?.ready.then(paint);
    const timer = playing ? window.setInterval(paint, PLAYER_REPAINT_MS) : null;
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [portableScreen, audioRef, playing, track, calm]);
  // The left monitor hangs off the PC: it dims with it and sleeps when it is off.
  useFrame(() => {
    if (leftMaterial.current) showScreen(leftMaterial.current, leftScreen, sleepScreen, fx.current.power);
  });
  const mats = useMemo(() => ({
    shell: new THREE.MeshStandardMaterial({ color: '#16181e', roughness: 0.5, metalness: 0.3 }),
    metal: new THREE.MeshStandardMaterial({ color: '#2a2d36', roughness: 0.4, metalness: 0.5 }),
  }), []);
  const top = [-DESK_THICKNESS, 0];
  return (
    <>
      <Slab x={DESK_MAIN.x} y={top} z={DESK_MAIN.z} material={deskMaterial} />
      <Slab x={DESK_RETURN.x} y={top} z={[DESK_MAIN.z[0], DESK_RETURN.z[1]]} material={deskMaterial} />
      {DESK_LEGS.map(([x, z]) => (
        <Slab key={`${x}${z}`} x={[x - 0.02, x + 0.02]} y={[-DESK_THICKNESS - LEG_HEIGHT, -DESK_THICKNESS]} z={[z - 0.02, z + 0.02]} material={mats.metal} />
      ))}
      {/* wall behind the return, and the left wall of the corner */}
      <Slab x={[DESK_RETURN.x[0], DESK_MAIN.x[0]]} y={WALL_HEIGHT} z={[-0.42, -0.4]} material={wallMaterial} />
      <Slab x={[DESK_RETURN.x[0] - 0.02, DESK_RETURN.x[0]]} y={WALL_HEIGHT} z={[-0.42, DESK_RETURN.z[1]]} material={wallMaterial} />
      <Monitor size={MAIN_SCREEN} {...MONITORS.main} texture={mainScreen} screenRef={mainScreenRef} shell={mats.shell} />
      <Monitor size={MAIN_SCREEN} {...MONITORS.left} texture={leftScreen} screenRef={leftMaterial} shell={mats.shell} />
      <Monitor size={PORTABLE_SCREEN} {...MONITORS.portable} texture={portableScreen} shell={mats.shell} />
      <MonitorArms metal={mats.metal} />
      <AquariumPC calm={calm} power={power} fx={fx} />
    </>
  );
}
