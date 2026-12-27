/**
 * The functions of the nodes in GLSL ES 3. A place carries in w how much of it a pixel covers, and
 * patterns finer than that fade, so that they do not flicker. Counts of loops come from uniforms and
 * no derivative is taken inside: otherwise Windows writes out every turn, and compiling takes seconds.
 */
const base = `
struct XdsAt { vec4 place; vec3 normal; vec2 uv; float facing; };
struct XdsSurface { vec3 color; float metalness; float roughness; vec3 glow; float opacity; float transmission; float clearcoat; };
uvec3 xdsHash(ivec3 cell) {
  uvec3 v = uvec3(cell) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 xdsRandom(ivec3 cell) { return vec3(xdsHash(cell) >> 8u) / 16777215.0; }
// Smooth noise between -1 and 1. The corners of a cell are walked by a loop, to be written once.
vec3 xdsNoise3(vec3 p) {
  vec3 whole = floor(p), f = p - whole, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), sum = vec3(0.0);
  ivec3 i = ivec3(whole);
  for (int k = 0; k < xdsCounts.x; k++) {
    ivec3 c = ivec3(k & 1, (k >> 1) & 1, k >> 2);
    vec3 side = vec3(c), w = mix(1.0 - u, u, side), to = f - side, g = xdsRandom(i + c) * 2.0 - 1.0 + 1e-5;
    g *= inversesqrt(dot(g, g));
    sum += w.x * w.y * w.z * vec3(dot(g, to), dot(g.yzx, to), dot(g.zxy, to));
  }
  return sum;
}
float xdsNoise(vec3 p) { return xdsNoise3(p).x; }
float xdsLayers(vec4 at, float detail, float roughness) {
  vec3 p = at.xyz;
  float wide = at.w, sum = 0.0, all = 0.0, size = 1.0;
  int count = min(int(ceil(detail)) + 1, 10);
  for (int i = 0; i < count; i++) {
    float part = clamp(detail + 1.0 - float(i), 0.0, 1.0);
    float seen = 1.0 - smoothstep(0.4, 1.1, wide);
    all += size * part;
    if (seen > 0.0) sum += size * part * seen * xdsNoise(p);
    p = p * 2.03 + 17.31;
    wide *= 2.03;
    size *= roughness;
  }
  return clamp(0.5 + 0.9 * sum / all, 0.0, 1.0);
}
float xdsStep(float a, float b, float v) { return clamp((v - a) / max(b - a, 1e-6), 0.0, 1.0); }
float xdsSmooth(float a, float b, float v) { float t = xdsStep(a, b, v); return t * t * (3.0 - 2.0 * t); }
float xdsSharp(float a, float b, float v) { return smoothstep(b - 0.008, b + 0.008, v); }
`;
const nodes: Record<string, string> = {
  coordinates: `
vec4 xds_coordinates(XdsAt at, float size, vec3 stretch, vec3 turn, vec3 offset, int way) {
  vec3 p = at.place.xyz, n = abs(at.normal);
  if (way == 1) p = n.x > n.y && n.x > n.z ? vec3(p.z, p.y, 0.0) : n.y > n.z ? vec3(p.x, p.z, 0.0) : vec3(p.x, p.y, 0.0);
  else if (way == 2) p = vec3(at.uv * size, 0.0);
  else if (way == 3) p = vec3(atan(p.z, p.x) / 6.2831853 + 0.5, acos(clamp(p.y / max(length(p), 1e-6), -1.0, 1.0)) / 3.1415927, 0.0) * size;
  else if (way == 4) p = vec3((atan(p.z, p.x) / 6.2831853 + 0.5) * size, p.y, 0.0);
  p = (p - offset) / size;
  vec3 c = cos(radians(turn)), s = sin(radians(turn));
  p = mat3(1.0, 0.0, 0.0, 0.0, c.x, s.x, 0.0, -s.x, c.x) * p;
  p = mat3(c.y, 0.0, -s.y, 0.0, 1.0, 0.0, s.y, 0.0, c.y) * p;
  p = mat3(c.z, s.z, 0.0, -s.z, c.z, 0.0, 0.0, 0.0, 1.0) * p;
  return vec4(p * stretch, at.place.w / size * max(max(abs(stretch.x), abs(stretch.y)), abs(stretch.z)));
}
`,
  noise: `
float xds_noise(vec4 at, float scale, float detail, float roughness, float warp) {
  vec4 p = at * scale;
  if (warp > 0.0) p.xyz += warp * xdsNoise3(p.xyz + 31.7);
  return xdsLayers(p, detail, roughness);
}
`,
  cells: `
void xds_cells(vec4 at, float scale, float disorder, out float near, out float edge, out float shade) {
  vec3 p = at.xyz * scale, whole = floor(p), f = p - whole;
  float first = 1e3, second = 1e3, wide = at.w * scale;
  ivec3 i = ivec3(whole), best = i;
  for (int k = 0; k < xdsCounts.y; k++) {
    ivec3 cell = ivec3(k % 3, (k / 3) % 3, k / 9) - 1;
    vec3 to = vec3(cell) + mix(vec3(0.5), xdsRandom(i + cell), disorder) - f;
    float d = dot(to, to);
    if (d < first) { second = first; first = d; best = i + cell; } else if (d < second) second = d;
  }
  float seen = 1.0 - smoothstep(0.5, 1.5, wide);
  near = mix(0.5, clamp(sqrt(first), 0.0, 1.0), seen);
  edge = mix(0.35, clamp(sqrt(second) - sqrt(first), 0.0, 1.0), seen);
  shade = mix(0.5, xdsRandom(best + ivec3(5, 9, 2)).x, seen);
}
`,
  waves: `
void xds_waves(vec4 at, float scale, float warp, float warpScale, float detail, int shape, int axis, int profile, out float value, out float shade) {
  vec3 q = axis == 0 ? at.xyz : axis == 1 ? at.yzx : at.zxy;
  float t = (shape == 0 ? q.x : length(q.yz)) * scale;
  if (warp > 0.0) t += warp * (xdsLayers(at * warpScale, detail, 0.5) - 0.5);
  float f = fract(t), seen = 1.0 - smoothstep(0.35, 0.9, at.w * scale);
  value = profile == 0 ? 0.5 - 0.5 * cos(6.2831853 * t) : profile == 1 ? f : 1.0 - abs(2.0 * f - 1.0);
  value = mix(0.5, value, seen);
  shade = mix(0.5, xdsRandom(ivec3(int(floor(t)), 7, 3)).x, seen);
}
`,
  bricks: `
void xds_bricks(vec4 at, float width, float height, float joint, float bevel, float shift, out float gap, out float shade) {
  vec2 p = at.xy / vec2(width, height);
  float row = floor(p.y);
  p.x += shift * mod(row, 2.0);
  vec2 f = fract(p), d = min(f, 1.0 - f) * vec2(width, height);
  float near = min(d.x, d.y), wide = at.w;
  gap = 1.0 - smoothstep(joint * 0.5, joint * 0.5 + max(bevel, wide), near);
  shade = xdsRandom(ivec3(int(floor(p.x)), int(row), 11)).x;
}
`,
  checker: `
float xds_checker(vec4 at, float scale) { vec3 c = floor(at.xyz * scale + 1e-4); return mod(c.x + c.y + c.z, 2.0); }
`,
  gradient: `
float xds_gradient(vec4 at, int shape) { return clamp(shape == 0 ? at.x + 0.5 : shape == 1 ? at.y + 0.5 : shape == 2 ? at.z + 0.5 : length(at.xyz) * 2.0, 0.0, 1.0); }
`,
  range: `
float xds_range(float value, float a, float b, float low, float high, int blend) {
  float t = clamp((value - a) / (abs(b - a) < 1e-6 ? 1e-6 : b - a), 0.0, 1.0);
  return mix(low, high, blend == 0 ? t : t * t * (3.0 - 2.0 * t));
}
`,
  mix: `
vec3 xds_mix(vec3 a, vec3 b, float amount, int way) {
  vec3 c = way == 0 ? b : way == 1 ? a * b : way == 2 ? a + b : way == 3 ? 1.0 - (1.0 - a) * (1.0 - b) : way == 4 ? mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(0.5, a)) : way == 5 ? min(a, b) : max(a, b);
  return mix(a, c, clamp(amount, 0.0, 1.0));
}
`,
  math: `
float xds_math(float a, float b, float c, int way) {
  if (way == 0) return a + b;
  if (way == 1) return a - b;
  if (way == 2) return a * b;
  if (way == 3) return abs(b) < 1e-9 ? 0.0 : a / b;
  if (way == 4) return pow(max(a, 0.0), b);
  if (way == 5) return min(a, b);
  if (way == 6) return max(a, b);
  if (way == 7) return abs(a);
  if (way == 8) return sin(a);
  if (way == 9) return floor(a);
  if (way == 10) return fract(a);
  return mix(a, b, clamp(c, 0.0, 1.0));
}
`,
  shift: `
vec4 xds_shift(vec4 at, vec3 by, float amount) { return vec4(at.xyz + by * amount, at.w); }
`,
  combine: `
vec4 xds_combine(float x, float y, float z) { return vec4(x, y, z, 0.0); }
`,
  separate: `
void xds_separate(vec4 at, out float x, out float y, out float z) { x = at.x; y = at.y; z = at.z; }
`,
  adjust: `
vec3 xds_adjust(vec3 color, float hue, float saturation, float brightness) {
  float a = radians(hue), c = cos(a);
  vec3 k = vec3(0.57735), turned = color * c + cross(k, color) * sin(a) + k * dot(k, color) * (1.0 - c);
  return max(mix(vec3(dot(turned, vec3(0.2126, 0.7152, 0.0722))), turned, saturation) * brightness, 0.0);
}
`,
  facing: `
float xds_facing(XdsAt at, float power) { return pow(clamp(at.facing, 0.0, 1.0), power); }
`,
  number: `
float xds_number(float value) { return value; }
`,
  color: `
vec3 xds_color(vec3 value) { return value; }
`,
};
export const GLSL = { base, nodes };
