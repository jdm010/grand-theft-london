// Smooths edges over time: every frame the camera is nudged by a fraction of a pixel, and the result is blended
// with the earlier frames, moved to where each surface now appears. Moving things are kept from leaving trails by
// limiting the remembered colour to the range found around the pixel now.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';
const BLEND = `uniform sampler2D tNow, tOld, tDepth; uniform mat4 uInv, uCur, uPrev; uniform vec2 uSize; uniform float uReset; varying vec2 vUv;
  vec3 ycc(vec3 c){ return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
  vec3 rgb(vec3 c){ return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
  // bicubic read of the history, so that it does not turn soft as it is carried along
  vec3 old(vec2 uv){ vec2 p = uv * uSize, c = floor(p - 0.5) + 0.5, f = p - c;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
    vec2 a = (c - 1.0) / uSize, b = (c + w2 / w12) / uSize, d = (c + 2.0) / uSize;
    vec4 s = vec4(texture2D(tOld, vec2(b.x, a.y)).rgb, 1.0) * (w12.x * w0.y) + vec4(texture2D(tOld, vec2(a.x, b.y)).rgb, 1.0) * (w0.x * w12.y) + vec4(texture2D(tOld, b).rgb, 1.0) * (w12.x * w12.y)
      + vec4(texture2D(tOld, vec2(d.x, b.y)).rgb, 1.0) * (w3.x * w12.y) + vec4(texture2D(tOld, vec2(b.x, d.y)).rgb, 1.0) * (w12.x * w3.y);
    return max(s.rgb / s.a, 0.0); }
  void main(){ vec2 px = 1.0 / uSize; vec3 now = texture2D(tNow, vUv).rgb, n = ycc(now), sum = n, sq = n * n; float z = texture2D(tDepth, vUv).x; vec2 at = vUv;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) { if (i == 0 && j == 0) continue; vec2 q = vUv + vec2(i, j) * px;
      vec3 c = ycc(texture2D(tNow, q).rgb); sum += c; sq += c * c; float d = texture2D(tDepth, q).x; if (d < z) { z = d; at = q; } }
    vec4 w = uInv * vec4(at * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); w /= w.w;
    vec4 a = uCur * w, b = uPrev * w; vec2 move = (b.xy / b.w - a.xy / a.w) * 0.5, was = vUv + move;
    if (uReset > 0.5 || b.w <= 0.0 || was.x < 0.0 || was.y < 0.0 || was.x > 1.0 || was.y > 1.0) { gl_FragColor = vec4(now, 1.0); return; }
    vec3 mean = sum / 9.0, dev = sqrt(max(sq / 9.0 - mean * mean, 0.0)) * 1.25 + 0.002, h = ycc(old(was)), off = (h - mean) / dev;
    float far_ = max(abs(off.x), max(abs(off.y), abs(off.z))), speed = length(move * uSize);
    if (far_ > 1.0) h = mean + (h - mean) / far_;
    float k = clamp(0.09 + 0.012 * speed + 0.12 * smoothstep(1.5, 4.0, far_), 0.09, 0.45);
    gl_FragColor = vec4(max(rgb(mix(h, n, k)), 0.0), 1.0); }`;

export class SmoothPass extends Pass {
  constructor(camera, depthOf) {
    super();
    this.camera = camera; this.depthOf = depthOf; this.n = 0; this.fresh = true;
    const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.a = target(); this.b = target();
    this.prev = new THREE.Matrix4(); this.cur = new THREE.Matrix4(); this.was = new THREE.Vector3();
    this.blend = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BLEND, depthTest: false, depthWrite: false,
      uniforms: { tNow: { value: null }, tOld: { value: null }, tDepth: { value: null }, uInv: { value: new THREE.Matrix4() }, uCur: { value: this.cur }, uPrev: { value: this.prev }, uSize: { value: new THREE.Vector2(1, 1) }, uReset: { value: 1 } } });
    this.copy = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tDiffuse, vUv); }', uniforms: { tDiffuse: { value: null } }, depthTest: false, depthWrite: false });
    this.quad = new FullScreenQuad(this.blend);
  }
  setSize(w, h) { this.a.setSize(w, h); this.b.setSize(w, h); this.blend.uniforms.uSize.value.set(w, h); this.fresh = true; }
  // call just before drawing the frame, and release() just after
  nudge() {
    if (!this.enabled) { this.fresh = true; return; }
    const c = this.camera, s = this.blend.uniforms.uSize.value, halton = (i, base) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); } return r; };
    c.clearViewOffset(); c.updateMatrixWorld();
    this.cur.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    if (c.position.distanceTo(this.was) > 8) this.fresh = true;
    this.was.copy(c.position);
    this.n = (this.n + 1) % 8;
    c.setViewOffset(s.x, s.y, halton(this.n + 1, 2) - 0.5, halton(this.n + 1, 3) - 0.5, s.x, s.y);
    this.blend.uniforms.uInv.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).invert();
  }
  release() { if (this.camera.view && this.camera.view.enabled) this.camera.clearViewOffset(); }
  render(renderer, writeBuffer, readBuffer) {
    const u = this.blend.uniforms;
    u.tNow.value = readBuffer.texture; u.tOld.value = this.a.texture; u.tDepth.value = this.depthOf(); u.uReset.value = this.fresh ? 1 : 0;
    this.quad.material = this.blend; renderer.setRenderTarget(this.b); this.quad.render(renderer);
    this.copy.uniforms.tDiffuse.value = this.b.texture; this.quad.material = this.copy;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
    [this.a, this.b] = [this.b, this.a];
    this.prev.copy(this.cur); this.fresh = false;
  }
}

// Smart upscaling: the town is drawn smaller than the screen, nudged by a different fraction of a pixel each frame, and the
// full-size picture is gathered from many such frames. Each screen pixel trusts a new sample more the closer it fell.
const REBUILD = `uniform sampler2D tNow, tOld, tDepth; uniform vec2 uLow, uOut, uJit; uniform mat4 uInv, uCur, uPrev; uniform float uReset; varying vec2 vUv;
  vec3 ycc(vec3 c){ return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
  vec3 rgb(vec3 c){ return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
  vec3 old(vec2 uv){ vec2 p = uv * uOut, c = floor(p - 0.5) + 0.5, f = p - c;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
    vec2 a = (c - 1.0) / uOut, b = (c + w2 / w12) / uOut, d = (c + 2.0) / uOut;
    vec4 s = vec4(texture2D(tOld, vec2(b.x, a.y)).rgb, 1.0) * (w12.x * w0.y) + vec4(texture2D(tOld, vec2(a.x, b.y)).rgb, 1.0) * (w0.x * w12.y) + vec4(texture2D(tOld, b).rgb, 1.0) * (w12.x * w12.y)
      + vec4(texture2D(tOld, vec2(d.x, b.y)).rgb, 1.0) * (w3.x * w12.y) + vec4(texture2D(tOld, vec2(b.x, d.y)).rgb, 1.0) * (w12.x * w3.y);
    return max(s.rgb / s.a, 0.0); }
  void main(){ vec2 off = vec2(uJit.x, -uJit.y) / uLow, q = vUv - off, ic = (floor(q * uLow) + 0.5) / uLow;
    vec3 n = ycc(texture2D(tNow, ic).rgb), sum = n, sq = n * n; float z = texture2D(tDepth, ic).x; vec2 at = ic;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) { if (i == 0 && j == 0) continue; vec2 p = ic + vec2(i, j) / uLow;
      vec3 c = ycc(texture2D(tNow, p).rgb); sum += c; sq += c * c; float d = texture2D(tDepth, p).x; if (d < z) { z = d; at = p; } }
    vec2 gap = (vUv - (ic + off)) * uOut; float w = exp(-dot(gap, gap) * 1.4);
    vec4 world = uInv * vec4(at * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); world /= world.w;
    vec4 a = uCur * world, b = uPrev * world; vec2 move = (b.xy / b.w - a.xy / a.w) * 0.5, was = vUv + move;
    vec3 soft = texture2D(tNow, q).rgb;
    if (uReset > 0.5 || b.w <= 0.0 || was.x < 0.0 || was.y < 0.0 || was.x > 1.0 || was.y > 1.0) { gl_FragColor = vec4(soft, 1.0); return; }
    vec3 mean = sum / 9.0, dev = sqrt(max(sq / 9.0 - mean * mean, 0.0)) * 1.5 + 0.003, h = ycc(old(was)), out_ = (h - mean) / dev;
    float far_ = max(abs(out_.x), max(abs(out_.y), abs(out_.z))), speed = length(move * uOut);
    if (far_ > 1.0) h = mean + (h - mean) / far_;
    float k = clamp(0.012 + 0.14 * w + 0.012 * min(speed, 12.0) + 0.12 * smoothstep(1.5, 4.0, far_), 0.012, 0.5);
    vec3 target = mix(ycc(soft), n, clamp(w * 1.5, 0.0, 1.0));
    gl_FragColor = vec4(max(rgb(mix(h, target, k)), 0.0), 1.0); }`;

export class UpscalePass extends Pass {
  // finish is the material of the final grade, which is applied to the rebuilt full-size picture
  constructor(camera, depthOf, finish) {
    super();
    this.camera = camera; this.depthOf = depthOf; this.finish = finish; this.n = 0; this.fresh = true; this.low = new THREE.Vector2(1, 1);
    const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.a = target(); this.b = target(); this.prev = new THREE.Matrix4(); this.cur = new THREE.Matrix4(); this.was = new THREE.Vector3();
    this.rebuild = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: REBUILD, depthTest: false, depthWrite: false,
      uniforms: { tNow: { value: null }, tOld: { value: null }, tDepth: { value: null }, uLow: { value: this.low }, uOut: { value: new THREE.Vector2(1, 1) }, uJit: { value: new THREE.Vector2() }, uInv: { value: new THREE.Matrix4() }, uCur: { value: this.cur }, uPrev: { value: this.prev }, uReset: { value: 1 } } });
    this.quad = new FullScreenQuad(this.rebuild); this.size = new THREE.Vector2();
  }
  setSize(w, h) { this.low.set(Math.floor(w), Math.floor(h)); this.fresh = true; }
  nudge() {
    if (!this.enabled) { this.fresh = true; return; }
    const c = this.camera, u = this.rebuild.uniforms, halton = (i, base) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); } return r; };
    c.clearViewOffset(); c.updateMatrixWorld();
    this.cur.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    if (c.position.distanceTo(this.was) > 8) this.fresh = true;
    this.was.copy(c.position);
    this.n = (this.n + 1) % 16;
    const x = halton(this.n + 1, 2) - 0.5, y = halton(this.n + 1, 3) - 0.5;
    c.setViewOffset(this.low.x, this.low.y, x, y, this.low.x, this.low.y); u.uJit.value.set(x, y);
    u.uInv.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).invert();
  }
  release() { if (this.camera.view && this.camera.view.enabled) this.camera.clearViewOffset(); }
  render(renderer, writeBuffer, readBuffer) {
    const u = this.rebuild.uniforms; renderer.getDrawingBufferSize(this.size);
    if (this.a.width !== this.size.x || this.a.height !== this.size.y) { this.a.setSize(this.size.x, this.size.y); this.b.setSize(this.size.x, this.size.y); this.fresh = true; }
    u.uOut.value.copy(this.size); u.tNow.value = readBuffer.texture; u.tOld.value = this.a.texture; u.tDepth.value = this.depthOf(); u.uReset.value = this.fresh ? 1 : 0;
    this.quad.material = this.rebuild; renderer.setRenderTarget(this.b); this.quad.render(renderer);
    this.finish.uniforms.tDiffuse.value = this.b.texture; this.quad.material = this.finish;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
    [this.a, this.b] = [this.b, this.a];
    this.prev.copy(this.cur); this.fresh = false;
  }
}
