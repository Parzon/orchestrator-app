// The drawing programs of the globe. Three kinds of points share one vertex program: the globe itself, the field of
// sound around it, and the agents that travel round it. The scale and the light behind have small ones of their own.

const HEAD = `#version 300 es
precision highp float;
uniform vec2 screen;      // pixels
uniform vec3 place;       // middle x, y and radius, in pixels
uniform vec3 color;
uniform float small;      // 0: large in the middle, near 1: the button`;

const SOUND = `
uniform sampler2D sound;  // across: 32 bands; down: the last 1.5 seconds, newest at \`newest\`
uniform float newest;
float heard(float band, float age) { return texture(sound, vec2(band, newest - age * 0.94)).r; }`;

export const POINTS_VERTEX = `${HEAD}${SOUND}
uniform float turn, shear, tilt, gap, inward, calm, reach;
uniform vec4 ripples;     // the ages of up to four pieces of news, 1 when there is none
in vec4 where;            // globe: point on the sphere, chance. field: angle, distance 0 to 1, 0, chance. agent: angle, distance, trail, 1
uniform int kind;
out float light;
out float hot;

const float PI = 3.14159265;

vec3 lean(vec3 p, float a) { return vec3(p.x, p.y * cos(a) - p.z * sin(a), p.y * sin(a) + p.z * cos(a)); }

void show(vec3 p, float size) {
  float near = 3.4 / (3.4 - p.z);
  vec2 at = place.xy + vec2(p.x, -p.y) * near * place.z;
  gl_Position = vec4(at.x / screen.x * 2. - 1., 1. - at.y / screen.y * 2., 0., 1.);
  gl_PointSize = max(1.5, size * near * place.z);
}

void globe() {
  float around = atan(where.z, where.x);
  float age = mix(abs(where.y), (1. - abs(where.y)) * 0.62, inward);     // a voice that comes in crosses the globe in a second
  float level = heard(abs(around) / PI, age) * (1. - age * 0.55);
  float ring = sqrt(1. - where.y * where.y);
  float angle = around + turn + shear * ring;
  float wave = 0.;
  for (int i = 0; i < 4; i += 1) {
    float away = ((1. - where.y) * 0.5 - ripples[i]) * 14.;
    wave += (1. - ripples[i]) * exp(-away * away);
  }
  float swell = 1. + (level * 0.32 + wave * 0.09) * (1. - calm);
  vec3 p = vec3(cos(angle) * ring, where.y, sin(angle) * ring) * swell;
  p.y += sign(where.y) * gap;
  p = lean(p, tilt);
  float depth = clamp(p.z * 0.5 + 0.5, 0., 1.);
  float edge = pow(1. - abs(clamp(p.z, -1., 1.)), 3.);
  light = 0.07 + depth * depth * 0.62 + edge * 0.22 + level * (0.35 + depth * 0.6) + wave * 0.4;
  hot = clamp(level * 1.1 - 0.15 + wave * 0.4, 0., 0.85);
  show(p, (0.017 + 0.008 * where.w + level * 0.012) * (1. + small * 2.1));
}

void field() {
  float out_ = where.y;
  float distance_ = 1.12 + out_ * reach;
  float age = mix(out_, 1. - out_, inward);
  float level = heard(abs(mod(where.x + PI, 2. * PI) - PI) / PI, age);
  vec3 p = lean(vec3(cos(where.x) * distance_, level * 0.34 * (1. - out_ * 0.4), sin(where.x) * distance_), tilt + 0.12);
  light = level * level * (1. - out_) * 0.95 * (1. - calm);
  hot = level * 0.35;
  show(p, (0.013 + level * 0.012) * (1. + small));
}

void agent() {
  float angle = where.x - where.z * 0.75;
  vec3 p = lean(vec3(cos(angle) * where.y, 0., sin(angle) * where.y), tilt + 0.12);
  light = pow(1. - where.z, 2.2) * where.w * 1.3;
  hot = (1. - where.z) * 0.75;
  show(p, 0.05 * (1. + small) * (1. - where.z * 0.8));
}

void main() { if (kind == 0) globe(); else if (kind == 1) field(); else agent(); }`;

export const POINTS_FRAGMENT = `${HEAD}
in float light;
in float hot;
out vec4 pixel;
void main() {
  float far = length(gl_PointCoord - 0.5) * 2.;
  float dot_ = (1. - smoothstep(0.35, 1., far)) * light;
  pixel = vec4(mix(color, vec3(1.), hot) * dot_, 0.);
}`;

export const SCALE_VERTEX = `${HEAD}
uniform float passed, shown;
in vec2 tick;             // which of 0 to 1, and inner or outer end
out float light;
void main() {
  float angle = (tick.x - 0.25) * 6.2831853;
  bool isPassed = tick.x < passed;
  float from = 1.4;
  float to = from + (isPassed ? 0.075 : 0.032);
  vec2 at = place.xy + vec2(cos(angle), sin(angle)) * place.z * mix(from, to, tick.y);
  gl_Position = vec4(at.x / screen.x * 2. - 1., 1. - at.y / screen.y * 2., 0., 1.);
  light = (isPassed ? 0.95 : 0.2) * shown;
}`;

export const SCALE_FRAGMENT = `${HEAD}
in float light;
out vec4 pixel;
void main() { pixel = vec4(color * light, 0.); }`;

export const LIGHT_VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0., 1.); }`;

export const LIGHT_FRAGMENT = `${HEAD}
uniform float energy;
out vec4 pixel;
float noise(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 from = vec2(gl_FragCoord.x, screen.y - gl_FragCoord.y) - place.xy;
  float far = length(from) / place.z;
  float inside = (1. - smoothstep(0.2, 1.02, far)) * (0.10 + energy * 0.16);
  float around = exp(-max(far - 0.9, 0.) * 2.3) * (0.055 + energy * 0.17);
  float rim = exp(-abs(far - 1.) * 42.) * (0.10 + energy * 0.22) * (0.65 - 0.35 * from.y / place.z / max(far, 0.001));
  float light = inside + around * (1. - small * 0.55) + rim;
  pixel = vec4(color * light + (noise(gl_FragCoord.xy) - 0.5) / 255., 1.);
}`;
