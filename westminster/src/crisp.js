// Last pass: puts the picture on the screen at its full pixel count. Works from the current frame alone, so nothing can
// trail, ghost or smear. When the town was drawn with fewer pixels than the screen has, edges are first rebuilt along
// their own direction instead of being stretched; then fine detail gets a light sharpening that cannot make halos.
// Ported from AMD FidelityFX Super Resolution 1 (EASU and RCAS), MIT licence, Copyright (c) 2021 Advanced Micro Devices, Inc.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const ENLARGE = `uniform sampler2D tIn; uniform vec2 uIn; varying vec2 vUv;
  vec3 px(ivec2 p){ return texelFetch(tIn, clamp(p, ivec2(0), ivec2(uIn) - 1), 0).rgb; }
  float lum(vec3 c){ return c.g + 0.5 * (c.r + c.b); }
  // which way the brightness runs around one texel, and how strongly it is an edge
  void way(inout vec2 dir, inout float len, float w, float a, float b, float c, float d, float e){
    float dx = d - b, lx = clamp(abs(dx) / max(max(abs(d - c), abs(c - b)), 1e-5), 0.0, 1.0), dy = e - a, ly = clamp(abs(dy) / max(max(abs(e - c), abs(c - a)), 1e-5), 0.0, 1.0);
    dir += vec2(dx, dy) * w; len += (lx * lx + ly * ly) * w; }
  void tap(inout vec3 sum, inout float total, vec2 off, vec2 dir, vec2 stretch, float lob, float clip, vec3 c){
    vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * stretch; float d2 = min(dot(v, v), clip), b = 0.4 * d2 - 1.0, a = lob * d2 - 1.0;
    float w = (1.5625 * b * b - 0.5625) * a * a; sum += c * w; total += w; }
  void main(){ vec2 pp = vUv * uIn - 0.5, fp = floor(pp); pp -= fp; ivec2 o = ivec2(fp);
    vec3 b = px(o + ivec2(0, -1)), c = px(o + ivec2(1, -1)), e = px(o + ivec2(-1, 0)), f = px(o), g = px(o + ivec2(1, 0)), h = px(o + ivec2(2, 0));
    vec3 i = px(o + ivec2(-1, 1)), j = px(o + ivec2(0, 1)), k = px(o + ivec2(1, 1)), l = px(o + ivec2(2, 1)), n = px(o + ivec2(0, 2)), q = px(o + ivec2(1, 2));
    float lb = lum(b), lc = lum(c), le = lum(e), lf = lum(f), lg = lum(g), lh = lum(h), li = lum(i), lj = lum(j), lk = lum(k), ll = lum(l), ln = lum(n), lq = lum(q);
    vec2 dir = vec2(0.0); float len = 0.0;
    way(dir, len, (1.0 - pp.x) * (1.0 - pp.y), lb, le, lf, lg, lj); way(dir, len, pp.x * (1.0 - pp.y), lc, lf, lg, lh, lk);
    way(dir, len, (1.0 - pp.x) * pp.y, lf, li, lj, lk, ln); way(dir, len, pp.x * pp.y, lg, lj, lk, ll, lq);
    float r = dot(dir, dir); dir = r < 1.0 / 32768.0 ? vec2(1.0, 0.0) : dir * inversesqrt(r);
    len *= 0.5; len *= len;
    float longer = 1.0 / max(abs(dir.x), abs(dir.y)), lob = 0.5 - 0.29 * len, clip = 1.0 / lob, total = 0.0; vec2 stretch = vec2(1.0 + (longer - 1.0) * len, 1.0 - 0.5 * len); vec3 sum = vec3(0.0);
    tap(sum, total, vec2(0.0, -1.0) - pp, dir, stretch, lob, clip, b); tap(sum, total, vec2(1.0, -1.0) - pp, dir, stretch, lob, clip, c);
    tap(sum, total, vec2(-1.0, 1.0) - pp, dir, stretch, lob, clip, i); tap(sum, total, vec2(0.0, 1.0) - pp, dir, stretch, lob, clip, j);
    tap(sum, total, -pp, dir, stretch, lob, clip, f); tap(sum, total, vec2(-1.0, 0.0) - pp, dir, stretch, lob, clip, e);
    tap(sum, total, vec2(1.0, 1.0) - pp, dir, stretch, lob, clip, k); tap(sum, total, vec2(2.0, 1.0) - pp, dir, stretch, lob, clip, l);
    tap(sum, total, vec2(2.0, 0.0) - pp, dir, stretch, lob, clip, h); tap(sum, total, vec2(1.0, 0.0) - pp, dir, stretch, lob, clip, g);
    tap(sum, total, vec2(1.0, 2.0) - pp, dir, stretch, lob, clip, q); tap(sum, total, vec2(0.0, 2.0) - pp, dir, stretch, lob, clip, n);
    gl_FragColor = vec4(clamp(sum / total, min(min(f, g), min(j, k)), max(max(f, g), max(j, k))), 1.0); }`;
const SHARPEN = `uniform sampler2D tIn; uniform float uSharp;
  void main(){ ivec2 p = ivec2(gl_FragCoord.xy), top = textureSize(tIn, 0) - 1;
    vec3 e = texelFetch(tIn, min(p, top), 0).rgb, b = texelFetch(tIn, clamp(p + ivec2(0, -1), ivec2(0), top), 0).rgb, d = texelFetch(tIn, clamp(p + ivec2(-1, 0), ivec2(0), top), 0).rgb;
    vec3 f = texelFetch(tIn, clamp(p + ivec2(1, 0), ivec2(0), top), 0).rgb, h = texelFetch(tIn, clamp(p + ivec2(0, 1), ivec2(0), top), 0).rgb;
    vec3 lo = min(min(b, d), min(f, h)), hi = max(max(b, d), max(f, h)), a = -min(lo, e) / max(4.0 * hi, 1e-4), z = (1.0 - max(hi, e)) / min(4.0 * lo - 4.0, -1e-4), m = max(a, z);
    float w = max(-0.1875, min(max(m.r, max(m.g, m.b)), 0.0)) * uSharp;
    gl_FragColor = vec4(clamp((w * (b + d + f + h) + e) / (4.0 * w + 1.0), 0.0, 1.0), 1.0); }`;

export class CrispPass extends Pass {
  constructor() {
    super();
    const mat = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false });
    this.enlarge = mat(ENLARGE, { tIn: { value: null }, uIn: { value: new THREE.Vector2(1, 1) } });
    this.sharpen = mat(SHARPEN, { tIn: { value: null }, uSharp: { value: 0.4 } });
    this.full = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }); this.quad = new FullScreenQuad(this.enlarge); this.size = new THREE.Vector2();
  }
  render(renderer, writeBuffer, readBuffer) {
    renderer.getDrawingBufferSize(this.size); let from = readBuffer.texture; const smaller = readBuffer.width < this.size.x;
    if (smaller) {
      if (this.full.width !== this.size.x || this.full.height !== this.size.y) this.full.setSize(this.size.x, this.size.y);
      this.enlarge.uniforms.tIn.value = from; this.enlarge.uniforms.uIn.value.set(readBuffer.width, readBuffer.height);
      this.quad.material = this.enlarge; renderer.setRenderTarget(this.full); this.quad.render(renderer); from = this.full.texture;
    }
    this.sharpen.uniforms.tIn.value = from; this.sharpen.uniforms.uSharp.value = smaller ? 0.8 : 0.4;
    this.quad.material = this.sharpen; renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
  }
}
