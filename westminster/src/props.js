// Poly Haven CC0 street prop loader (models/<id>/<id>.gltf + WebP textures).
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const PROP_FILES = {
  lamp: 'street_lamp_01/street_lamp_01.gltf',
  bench: 'painted_wooden_bench/painted_wooden_bench.gltf',
  cafe: 'outdoor_table_chair_set_01/outdoor_table_chair_set_01.gltf',
  bin: 'metal_trash_can/metal_trash_can.gltf',
  manhole: 'water_manhole_cover/water_manhole_cover.gltf',
  planter: 'planter_box_01/planter_box_01.gltf',
  shrub: 'shrub_03/shrub_03.gltf',
  pillarBox: 'pillar_box.glb',
  blackCab: 'black_cab.glb',
  deliveryVan: 'delivery_van.glb',
  compactVan: 'compact_van.glb',
  saloonCar: 'saloon_car.glb',
  utilityBox: 'utility_box_01.glb',
  chalkboard: 'standing_chalkboard_01.glb',
  trashbag: 'trashbag.glb',
};

function normalizeProp(scene, name) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  if (!box.isEmpty()) {
    const center = box.getCenter(new THREE.Vector3());
    scene.position.x -= center.x;
    scene.position.z -= center.z;
    scene.position.y -= box.min.y;
  }
  scene.traverse(obj => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (obj.geometry) obj.geometry.userData.keep = true;
  });
  const root = new THREE.Group();
  root.name = name;
  root.add(scene);
  return root;
}

export async function loadProps(basePath = 'models') {
  const base = String(basePath).replace(/\/+$/, '');
  const loader = new GLTFLoader();
  const entries = await Promise.all(
    Object.entries(PROP_FILES).map(async ([key, relPath]) => {
      const url = base ? `${base}/${relPath}` : relPath;
      try {
        const gltf = await loader.loadAsync(url);
        return [key, gltf && gltf.scene ? normalizeProp(gltf.scene, key) : null];
      } catch (err) {
        console.warn(`prop ${key} unavailable (${url})`, err);
        return [key, null];
      }
    }),
  );
  return Object.fromEntries(entries);
}
