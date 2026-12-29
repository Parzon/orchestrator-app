// The globe. Everything it does is something real: its surface is the sound of the last second and a half (the
// height of a point is the strength of one band at one moment), arriving at the poles when the owner speaks and
// leaving from the middle when the orchestrator does. Its colour is the state, a body on the orbit is an agent at
// work, a wave over it is a new piece of the answer, an open globe is an open question. Silence is still.

import { BANDS } from "../ear/spectrum.js";
import * as shaders from "./shaders.js";

const POINTS = 5200;
const STRIDE = 3213;                                       // has no divisor in common with POINTS
const FIELD = [120, 34];                                   // directions, distances
const TRAIL = 40;
const AGENTS = 5;
const TICKS = 120;
const ROWS = 48;
const ROW_MS = 32;
const COLORS = { ready: [79, 216, 238], hearing: [79, 216, 238], thinking: [238, 123, 240], speaking: [69, 224, 106], needs: [255, 176, 46], off: [112, 126, 138] };
const TURNING = { ready: 0.1, hearing: 0.16, thinking: 0.55, speaking: 0.22, needs: 0, off: 0 };
const FULL_AT = 130;                                       // CSS pixels of radius at which all points are drawn
const TURNS_ON_MS = 20_000;                                // after the last touch
const REST_MS = 120;                                       // how often it looks whether something has begun
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

const towards = (now, aim, speed, dt) => now + (aim - now) * Math.min(1, dt * speed);

function program(gl, vertex, fragment) {
  const made = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(made, shader);
  }
  gl.linkProgram(made);
  const places = {};
  for (let i = 0; i < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); i += 1) {
    const { name } = gl.getActiveUniform(made, i);
    places[name] = gl.getUniformLocation(made, name);
  }
  return { made, places };
}

export class Globe {
  /** `source()` gives the bands of what is heard or played at this moment, or null for silence. */
  constructor(canvas, source, calm = matchMedia("(prefers-reduced-motion: reduce)")) {
    Object.assign(this, { canvas, source, calm });
    this.look = "off";
    this.color = COLORS.off.map((part) => part / 255);
    this.aim = { x: 0, y: 0, radius: 1 };
    this.at = null;
    this.values = { turn: 0, spin: 0, shear: 0, gap: 0, inward: 1, energy: 0, shown: 0, passed: 0, size: 0.9 };
    this.progress = null;
    this.ripples = [1, 1, 1, 1];
    this.bodies = new Map();
    this.sound = new Uint8Array(BANDS * ROWS);
    this.row = 0;
    this.loud = 0;
    this.sharp = Math.min(2, globalThis.devicePixelRatio || 1);
    this.slow = 16;
    this.busy = 0;
    this.moves = true;
    this.silent = 0;
    this.stirred = performance.now();
    this.owed = 0;
    canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); this.gl = null; });
    canvas.addEventListener("webglcontextrestored", () => this.prepare());
    this.prepare();
  }

  /** Whether this browser can draw it. The words on the screen say everything as well. */
  get works() { return Boolean(this.gl); }

  prepare() {
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: true, powerPreference: "low-power" });
    if (!gl) return;
    this.points = program(gl, shaders.POINTS_VERTEX, shaders.POINTS_FRAGMENT);
    this.scale = program(gl, shaders.SCALE_VERTEX, shaders.SCALE_FRAGMENT);
    this.light = program(gl, shaders.LIGHT_VERTEX, shaders.LIGHT_FRAGMENT);
    this.shapes = {
      globe: this.shape(gl, this.points, "where", 4, spherePoints()),
      field: this.shape(gl, this.points, "where", 4, fieldPoints()),
      agents: this.shape(gl, this.points, "where", 4, new Float32Array(AGENTS * TRAIL * 4)),
      scale: this.shape(gl, this.scale, "tick", 2, Float32Array.from({ length: TICKS * 4 }, (_, i) => (i % 2 ? Number(i % 4 === 3) : Math.floor(i / 4) / TICKS))),
      light: this.shape(gl, this.light, "corner", 2, new Float32Array([-1, -1, 3, -1, -1, 3])),
    };
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    this.gl = gl;
  }

  /** An old phone draws fewer pixels rather than fewer pictures. */
  sharpen(ms) {
    this.slow = towards(this.slow, ms, 1, 0.05);
    if (this.slow < 45 || this.sharp <= 1) return;
    this.sharp -= 0.5;
    this.slow = 16;
  }

  shape(gl, { made }, name, size, data) {
    const array = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const at = gl.getAttribLocation(made, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
    return { array, buffer, data, count: data.length / size };
  }

  /** Where the globe belongs, in CSS pixels. It glides there. The field of sound around it ends after `space` pixels,
      so that it does not run through words that stand beside it. */
  place(x, y, radius, space) {
    this.aim = { x, y, radius };
    this.at ??= { ...this.aim };
    this.reach = Math.max(0.25, Math.min(2.1, space / radius - 1.12));
  }

  setLook(look) { this.look = look; }

  /** The scale around it: 0 to 1, or null to hide it. */
  setProgress(progress) { this.progress = progress; }

  /** Names of the agents at work now. */
  setAgents(names) {
    for (const name of names.slice(0, AGENTS)) if (!this.bodies.has(name)) this.bodies.set(name, { angle: this.bodies.size * 2.4, distance: 1.7, light: 0 });
    for (const [name, body] of this.bodies) body.gone = !names.includes(name);
  }

  /** 0 when it is large, near 1 when it is the button: then fewer and relatively larger points are drawn. */
  get small() { return Math.max(0, 1 - (this.at?.radius ?? FULL_AT) / FULL_AT); }

  /** A new piece of the answer. */
  pulse() { const oldest = this.ripples.indexOf(Math.max(...this.ripples)); if (this.ripples[oldest] >= 1) this.ripples[oldest] = 0; }

  /** Somebody looks or touches: it turns for a while. Otherwise it turns only while something is going on. */
  stir() { this.stirred = performance.now(); }

  /** How many agents are at work. */
  setBusy(number) { this.busy = number; }

  get isTurning() { return !this.calm.matches && TURNING[this.look] > 0 && (this.look !== "ready" || this.busy > 0 || performance.now() - this.stirred < TURNS_ON_MS); }

  /** Draw for ever; `each` is called before each picture. When nothing moves nothing is drawn. */
  start(each = () => {}) {
    let last = performance.now();
    const frame = (now) => {
      const isStill = this.calm.matches || !this.moves;
      if (isStill) setTimeout(() => requestAnimationFrame(frame), REST_MS); else requestAnimationFrame(frame);
      each();
      this.step(Math.min(0.1, (now - last) / 1000));
      if (!isStill) this.sharpen(now - last);
      last = now;
      if (this.gl && (this.moves || this.calm.matches || !this.drawn)) this.draw();
      this.drawn = true;
    };
    requestAnimationFrame(frame);
  }

  step(dt) {
    const v = this.values;
    const calm = this.calm.matches;
    const speed = calm ? 100 : 1;
    const before = this.pose();
    this.listen(dt * 1000);
    v.energy = towards(v.energy, this.loud, 9, dt);
    v.spin = towards(v.spin, this.isTurning ? TURNING[this.look] : 0, 1.5, dt);
    v.turn += calm ? 0 : dt * (v.spin + v.energy * 0.25);
    if (this.look === "thinking" && !calm) v.shear += dt * 0.8;
    v.gap = towards(v.gap, this.look === "needs" ? 0.13 : 0, 5 * speed, dt);
    v.inward = towards(v.inward, this.look === "speaking" ? 0 : 1, 8 * speed, dt);
    v.size = towards(v.size, this.look === "off" ? 0.86 : 1, 4 * speed, dt);
    v.shown = towards(v.shown, this.progress === null ? 0 : 1, 8 * speed, dt);
    if (this.progress !== null) v.passed = towards(v.passed, this.progress, this.progress < v.passed ? 30 : 12, dt);
    this.color = this.color.map((part, i) => towards(part, COLORS[this.look][i] / 255, 5 * speed, dt));
    this.ripples = this.ripples.map((age) => Math.min(1, age + dt * 0.95));
    if (this.at) for (const key of ["x", "y", "radius"]) this.at[key] = towards(this.at[key], this.aim[key], 7 * speed, dt);
    for (const [name, body] of this.bodies) {
      body.angle += calm ? 0 : dt * 1.5;
      body.distance = towards(body.distance, body.gone ? 0.9 : 1.36, 3 * speed, dt);
      body.light = towards(body.light, body.gone ? 0 : 1, 4 * speed, dt);
      if (body.gone && body.light < 0.02) this.bodies.delete(name);
    }
    this.moves = this.silent < ROWS || this.pose().some((value, i) => Math.abs(value - before[i]) > 0.0004);
  }

  /** Everything that a picture depends on, besides the sound. */
  pose() {
    const { values: v, at } = this;
    return [v.turn, v.shear, v.gap, v.size, v.shown, v.passed, v.inward, ...this.color, ...this.ripples, (at?.x ?? 0) / 100, (at?.y ?? 0) / 100, (at?.radius ?? 0) / 100, ...[...this.bodies.values()].slice(0, 1).map(({ angle }) => angle)];
  }

  /** Take the sound of this moment into the history, one row for every 32 ms. */
  listen(ms) {
    this.owed = Math.min(this.owed + ms, ROW_MS * 6);
    while (this.owed >= ROW_MS) {
      this.owed -= ROW_MS;
      const bands = this.source();
      this.row = (this.row + 1) % ROWS;
      let sum = 0;
      for (let i = 0; i < BANDS; i += 1) {
        const value = bands ? Math.max(0, bands[i] - 0.18) / 0.82 : 0;
        sum += value;
        this.sound[this.row * BANDS + i] = value * 255;
      }
      this.loud = Math.min(1, (sum / BANDS) * 2);
      this.silent = sum > 0 ? 0 : this.silent + 1;
    }
  }

  draw() {
    const { gl, canvas, values: v, at } = this;
    const scale = this.sharp;
    const [width, height] = [Math.round(canvas.clientWidth * scale), Math.round(canvas.clientHeight * scale)];
    if (!width || !at) return;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    const common = (places) => {
      gl.uniform2f(places.screen, width, height);
      gl.uniform3f(places.place, at.x * scale, at.y * scale, at.radius * scale * v.size);
      gl.uniform3f(places.color, ...this.color);
      gl.uniform1f(places.small, this.small);
    };
    gl.disable(gl.BLEND);
    this.use(this.light, common);
    gl.uniform1f(this.light.places.energy, v.energy);
    this.drawShape(this.shapes.light, gl.TRIANGLES);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.drawPoints(common);
    if (v.shown > 0.01) {
      this.use(this.scale, common);
      gl.uniform1f(this.scale.places.passed, v.passed);
      gl.uniform1f(this.scale.places.shown, v.shown);
      this.drawShape(this.shapes.scale, gl.LINES);
    }
  }

  drawPoints(common) {
    const { gl, values: v } = this;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, BANDS, ROWS, 0, gl.RED, gl.UNSIGNED_BYTE, this.sound);
    this.use(this.points, common);
    const { places } = this.points;
    gl.uniform1f(places.newest, (this.row + 0.5 + this.owed / ROW_MS) / ROWS);
    for (const name of ["turn", "shear", "gap", "inward"]) gl.uniform1f(places[name], v[name]);
    gl.uniform1f(places.tilt, 0.36);
    gl.uniform1f(places.reach, this.reach);
    gl.uniform1f(places.calm, Number(this.calm.matches));
    gl.uniform4f(places.ripples, ...this.ripples);
    for (const [kind, name] of ["globe", "field", "agents"].entries()) {
      if (name === "agents" && !this.fillAgents()) continue;
      gl.uniform1i(places.kind, kind);
      this.drawShape(this.shapes[name], gl.POINTS, name === "globe" ? (1 - this.small) ** 1.35 : 1);
    }
  }

  fillAgents() {
    const { data, buffer } = this.shapes.agents;
    data.fill(0);
    let i = 0;
    for (const { angle, distance, light } of [...this.bodies.values()].slice(0, AGENTS)) {
      for (let step = 0; step < TRAIL; step += 1, i += 4) data.set([angle, distance, step / TRAIL, light], i);
    }
    if (!i) return false;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.DYNAMIC_DRAW);
    return true;
  }

  use({ made, places }, common) { this.gl.useProgram(made); common(places); }

  drawShape({ array, count }, how, share = 1) { this.gl.bindVertexArray(array); this.gl.drawArrays(how, 0, Math.round(count * share)); }
}

/** Evenly spread points, each with a number of its own. In an order in which the first few are spread evenly too. */
function spherePoints() {
  const data = new Float32Array(POINTS * 4);
  for (let place = 0; place < POINTS; place += 1) {
    const i = (place * STRIDE) % POINTS;
    const y = 1 - ((i + 0.5) / POINTS) * 2;
    const ring = Math.sqrt(1 - y * y);
    data.set([Math.cos(GOLDEN * i) * ring, y, Math.sin(GOLDEN * i) * ring, (i * 0.618034) % 1], place * 4);
  }
  return data;
}

function fieldPoints() {
  const [directions, distances] = FIELD;
  const data = new Float32Array(directions * distances * 4);
  for (let i = 0; i < directions; i += 1) {
    for (let k = 0; k < distances; k += 1) data.set([((i + (k % 2) / 2) / directions) * 2 * Math.PI, k / distances, 0, 0.5], (i * distances + k) * 4);
  }
  return data;
}
