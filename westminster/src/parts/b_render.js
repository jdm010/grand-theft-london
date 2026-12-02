// ---------- renderer / post ----------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
const PR = Math.min(devicePixelRatio, 1.5);
renderer.setPixelRatio(PR);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.92;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.4, 6000);
const composer = new EffectComposer(renderer);
const ao = new N8AOPass(scene, camera, innerWidth, innerHeight);
Object.assign(ao.configuration, { aoRadius: 4, distanceFalloff: 1.2, intensity: 2.6, halfRes: true, aoSamples: 12, denoiseSamples: 8 });
ao.configuration.gammaCorrection = false;
const plainPass = new RenderPass(scene, camera); plainPass.enabled = false;
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.08, 0.5, 0.97);
const smaa = new SMAAPass(innerWidth * PR, innerHeight * PR);
composer.addPass(ao); composer.addPass(plainPass); composer.addPass(bloom); composer.addPass(new OutputPass()); composer.addPass(smaa);
let HIGH = true;
function resize() { renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); ao.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// ---------- sky: soft painted gradient with a warm sun glow ----------
const skyU = { top: { value: new THREE.Color(0x5f9fd6) }, mid: { value: new THREE.Color(0xa9cbe6) }, hor: { value: new THREE.Color(0xf1e9dc) }, sunC: { value: new THREE.Color(0xfff0cf) }, sunDir: { value: new THREE.Vector3() }, glow: { value: 1 } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(4500, 32, 16), new THREE.ShaderMaterial({ uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform vec3 top, mid, hor, sunC, sunDir; uniform float glow; varying vec3 vD;
    void main(){ float h = clamp(vD.y, -0.2, 1.0);
      vec3 c = h > 0.18 ? mix(mid, top, smoothstep(0.18, 0.8, h)) : mix(hor, mid, smoothstep(-0.02, 0.18, h));
      float s = max(dot(normalize(vD), sunDir), 0.0);
      c += sunC * (pow(s, 600.0) * 3.0 + pow(s, 12.0) * 0.25) * glow;
      // a few painterly cloud bands
      vec2 p = vD.xz / max(h, 0.06) * 0.9;
      float n = sin(p.x * 1.7 + sin(p.y * 1.3) * 2.0) * sin(p.y * 1.9 + sin(p.x * 1.1) * 1.7) + 0.35 * sin(p.x * 4.1 + p.y * 3.3);
      float cl = smoothstep(0.3, 0.75, n) * smoothstep(0.03, 0.16, h) * (1.0 - smoothstep(0.55, 0.9, h));
      c = mix(c, vec3(1.0, 0.99, 0.97), cl * 0.55 * glow);
      gl_FragColor = vec4(c, 1.0); #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` }));
sky.renderOrder = -1; scene.add(sky);
const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(52), THREE.MathUtils.degToRad(215));
skyU.sunDir.value.copy(sunDir);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.45;
scene.fog = new THREE.Fog(0xdfe6ea, 450, 2600);
const sun = new THREE.DirectionalLight(0xfff0d6, 2.7);
const SH = 2048;
sun.castShadow = true; sun.shadow.mapSize.set(SH, SH);
Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 10, far: 1500 });
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.5; sun.shadow.radius = 3;
sun.shadow.camera.layers.enable(1);
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xd6e6ff, 0xb8a588, 1.15); scene.add(hemi);

