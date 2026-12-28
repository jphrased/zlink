/** Everything the graphics card draws in the Road view: sky, ground, roads, houses, trees, the car and the ghost. */
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Light } from './sky';
import { MATT, treeKinds } from './trees';
import type { MeshKind, World } from './world';

const NOISE = `
float h21(vec2 p){uvec2 q=uvec2(ivec2(floor(p)))*uvec2(1597334677u,3812015801u);uint n=(q.x^q.y)*1597334677u;n^=n>>15;n*=2246822519u;n^=n>>13;return float(n)*2.3283064e-10;}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){return .5*vn(p)+.27*vn(p*2.1+7.)+.15*vn(p*4.3+3.)+.08*vn(p*8.7);}`;

/** A material whose colour and shine vary over the ground. In `body`: w = place in metres, far = distance to the camera. */
function groundMaterial(look: T.MeshStandardMaterialParameters, body: string, wet?: { value: number }, matt = false): T.MeshStandardMaterial {
  const m = new T.MeshStandardMaterial(look);
  m.onBeforeCompile = (s) => {
    s.uniforms.wetK = wet ?? { value: 0 };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(transformed,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW;uniform float wetK;${NOISE}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n{vec2 w=vW.xz;float far=length(vW-cameraPosition);${body}}`);
    if (matt) s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_fragment>', MATT);
  };
  m.customProgramCacheKey = () => body;
  return m;
}

const SKY = `varying vec3 d;uniform vec3 sun,fogc;uniform float env,cloud,day,dusk;${NOISE}
void main(){vec3 n=normalize(d);float up=max(n.y,0.);vec2 p=n.xz/(up+.16);float c=fbm(p*1.15+vec2(3.,1.)),c2=fbm(p*2.7+c*1.4),k=c*.6+c2*.42;
  vec3 grey=mix(vec3(.60,.645,.68),vec3(.30,.36,.43),smoothstep(.0,.75,up))*mix(1.13,.72,smoothstep(.34,.72,k));
  vec3 blue=mix(vec3(.52,.66,.80),vec3(.09,.22,.50),pow(up,.55));
  vec3 col=mix(blue,mix(grey*1.25,grey,cloud),smoothstep(.78-.78*cloud,.98-.63*cloud,k));
  vec3 night=mix(vec3(.026,.034,.056),vec3(.006,.010,.022),smoothstep(0.,.6,up));float star=step(.9972,h21(n.xz/(up+.35)*210.))*(1.-cloud)*smoothstep(.05,.3,up);night+=vec3(.5,.55,.65)*star*(1.-env);
  col=mix(night,col,day);
  float s=max(dot(n,normalize(vec3(sun.x,sun.y+.02,sun.z))),0.),side=max(dot(normalize(n.xz+1e-5),normalize(sun.xz+1e-5)),0.),gap=smoothstep(.62,.3,c2);
  col+=vec3(1.,.46,.20)*dusk*(.12+.5*pow(side,3.))*smoothstep(.5,.0,up);
  col+=day*(vec3(1.,.72,.44)*pow(s,14.)*.42*(.45+gap)*smoothstep(-.02,.05,n.y)+(1.-cloud)*vec3(1.,.93,.8)*(pow(s,900.)*14.+pow(s,60.)*.25)*smoothstep(-.02,.01,n.y));
  col=mix(fogc,col,smoothstep(.0,.13,n.y+.012));if(n.y<0.)col=mix(fogc,vec3(.13,.14,.13)*max(day,.12),smoothstep(0.,-.25,n.y)*env);
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** what the car wears outside; everything else in the model (cabin, X-Ray parts) stays out of this view */
const INSIDE = /Interior_|VR|Turbo_|Contact_|Exhaust_Glow|Intercooler|Driveshaft|RZ34_|Control|Leather|Graphite|RearView|Wheel_Piano|ShiftLight|Cabin/;
const FINISH: Record<string, [color: number, metal: number, rough: number, opacity?: number]> = {
  GunMetallic: [0x424d56, 0.68, 0.29], GrilleChrome: [0x292f34, 0.6, 0.34], Grille: [0x101419, 0.22, 0.47], Windows: [0x0b1015, 0.1, 0.06, 0.93], FrontCover: [0x374859, 0, 0.12, 0.105], HeadLens: [0x495965, 0.04, 0.1, 0.13],
  Roof: [0x10151a, 0.44, 0.19], Alloy: [0x444b52, 0.82, 0.31], BlackTrim: [0x171b20, 0.15, 0.41], Tire: [0x959595, 0, 0.87], BrakeRotor: [0x747677, 0.76, 0.39],
};
const GHOST_PARTS = /GunMetallic|Roof|Windows|WindowTrim|Grille|BlackTrim|LampHousing|TailHousing|TailLens|TailTrim|Diffuser|Tire|Alloy/;

const nameOf = (m: T.Material) => m.name.replace(/^Mat_/, '');

export class RoadScene {
  readonly renderer: T.WebGLRenderer;
  readonly camera = new T.PerspectiveCamera(55, 16 / 9, 0.25, 3500);
  /** the car: placed on the road by its owner; body leans, wheels spin and steer */
  readonly car = new T.Group();
  readonly ghost = new T.Group();
  body: T.Object3D | null = null;
  spin: T.Object3D[] = [];
  steer: T.Object3D[] = [];
  private scene = new T.Scene();
  private world = new T.Group();
  private chunks: { center: T.Vector3; near: T.Object3D[]; far: T.Object3D[]; trunks: T.Object3D[] }[] = [];
  private sky: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  private sun = new T.DirectionalLight(0xffffff, 1);
  private hemi = new T.HemisphereLight(0xc6d2dc, 0x4c4a3e, 0.75);
  private head = new T.SpotLight(0xf2f5ff, 0, 150, 0.42, 0.9, 1);
  private sunDir = new T.Vector3(0, 1, 0);
  private glow: T.Sprite[] = [];
  private brakeLight: T.MeshStandardMaterial | null = null;
  private beam: T.Mesh;
  private wet = { value: 0 };
  private wallLit: T.MeshStandardMaterial;
  private mats: Record<MeshKind, T.Material>;
  private kinds = treeKinds();
  private low = false;
  private envMap: T.WebGLRenderTarget | null = null;
  private lampsOn = false;

  constructor(canvas: HTMLCanvasElement) {
    const r = (this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.2; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap;
    this.scene.fog = new T.Fog(0xaab2b8, 140, 1050);
    this.sky = new T.Mesh(new T.SphereGeometry(100, 48, 24), new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fragmentShader: SKY,
      uniforms: { sun: { value: new T.Vector3() }, fogc: { value: new T.Color() }, env: { value: 0 }, cloud: { value: 0 }, day: { value: 1 }, dusk: { value: 0 } },
      vertexShader: 'varying vec3 d;void main(){d=position;vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.);gl_Position=p.xyww;}',
    }));
    this.sky.frustumCulled = false; this.sky.renderOrder = -10;
    const s = this.sun.shadow;
    this.sun.castShadow = true; s.mapSize.set(2048, 2048); Object.assign(s.camera, { left: -55, right: 55, top: 55, bottom: -55, near: 1, far: 260 }); s.bias = -0.0006; s.normalBias = 0.05; s.radius = 5;
    this.head.position.set(0, 1, 2.1); this.head.target.position.set(0, 0.1, 40);
    this.car.add(this.head, this.head.target);
    this.scene.add(this.sky, this.hemi, this.sun, this.sun.target, this.world, this.car, this.ghost);
    this.ghost.visible = false;
    // a light column so the ghost can be found when it is far down the road
    this.beam = new T.Mesh(new T.CylinderGeometry(0.05, 0.05, 14, 6, 1, true).translate(0, 8.4, 0), new T.MeshBasicMaterial({ color: 0x5fd0ff, transparent: true, opacity: 0.55, fog: false, depthWrite: false }));
    this.beam.renderOrder = 8;

    const paint = 'diffuseColor.rgb*=.78+.3*fbm(w*2.4);', walls = houseWalls();
    this.wallLit = walls.lit;
    this.mats = {
      ground: groundMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, envMapIntensity: 0.45 }, `
        float a=fbm(w*.045),b=fbm(w*.45),c=fbm(w*3.6),e=vn(w*17.+c*5.);float n1=smoothstep(60.,8.,far);
        diffuseColor.rgb*=.66+.62*a+.2*b;diffuseColor.rgb*=1.+(c-.5)*.75*smoothstep(170.,20.,far)+(e-.5)*.7*n1;diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.72,.95,.6),smoothstep(.45,.7,b)*.55);`, undefined, true),
      edge: groundMaterial({ color: 0x6f6b60, roughness: 0.95, envMapIntensity: 0.5 }, 'float c=h21(floor(w*30.));diffuseColor.rgb*=.8+.4*fbm(w*.8)+(c-.5)*.3*smoothstep(25.,3.,far);'),
      road: groundMaterial({ color: 0x46484b, roughness: 0.78, metalness: 0, envMapIntensity: 0.8 }, `float a=fbm(w*.11),b=fbm(w*1.3),c=h21(floor(w*46.)),e=vn(w*18.);float n=smoothstep(26.,3.,far);
        diffuseColor.rgb*=.80+.34*a+.16*b;diffuseColor.rgb*=1.+(c-.5)*.55*n+(e-.5)*.28*smoothstep(70.,6.,far);
        float wet=smoothstep(.74-.42*wetK,.92-.42*wetK,a+.22*b)*step(.01,wetK);diffuseColor.rgb*=1.-.30*wet;roughnessFactor=mix(.86,.48,wet)+(e-.5)*.12*n;`, this.wet),
      path: groundMaterial({ color: 0x8d8a82, roughness: 0.86, envMapIntensity: 0.6 }, 'diffuseColor.rgb*=.86+.25*fbm(w*1.2);'),
      dirt: groundMaterial({ color: 0x7d6b52, roughness: 1, envMapIntensity: 0.4 }, 'diffuseColor.rgb*=.7+.6*fbm(w*.9);'),
      white: groundMaterial({ color: 0xd6d7d2, roughness: 0.62, envMapIntensity: 0.6 }, paint), yellow: groundMaterial({ color: 0xd29a21, roughness: 0.62, envMapIntensity: 0.6 }, paint),
      deck: new T.MeshStandardMaterial({ color: 0x9a9b98, roughness: 0.9, side: T.DoubleSide, envMapIntensity: 0.6 }),
      water: new T.MeshStandardMaterial({ color: 0x2a3436, roughness: 0.08, metalness: 0.15, envMapIntensity: 1.35 }),
      wall: walls.dark, wallLit: walls.lit,
      roof: groundMaterial({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.5, side: T.DoubleSide }, 'diffuseColor.rgb*=.82+.3*fbm(w*2.)+.12*step(.5,fract(vW.y*3.2));'),
    };
    // flat layers lie centimetres apart: each is nudged towards the camera so they never flicker
    (['water', 'edge', 'dirt', 'path', 'road', 'white', 'yellow'] as const).forEach((k, i) => Object.assign(this.mats[k], { polygonOffset: true, polygonOffsetFactor: -(i + 1), polygonOffsetUnits: -(i + 1) * 2 }));
  }

  /** The car from Studio's own viewer files, outside parts only. */
  async loadCar(url: string) {
    const car = (await new GLTFLoader().loadAsync(url)).scene, drop: T.Mesh[] = [];
    car.traverse((o) => {
      const mesh = o as T.Mesh;
      if (!mesh.isMesh) return;
      const m = [mesh.material].flat()[0] as T.MeshPhysicalMaterial, id = nameOf(m), f = FINISH[id];
      if (INSIDE.test(id)) { drop.push(mesh); return; }
      mesh.castShadow = true;
      if (id === 'BrakeLight') this.brakeLight = m;
      if (!f) return;
      m.color.setHex(f[0]); m.metalness = f[1]; m.roughness = f[2]; m.envMapIntensity = 1.15;
      if (f[3]) { m.opacity = f[3]; m.transparent = true; m.depthWrite = id === 'Windows'; }
      if (id === 'GunMetallic') m.clearcoatRoughness = 0.1;
    });
    for (const m of drop) { m.removeFromParent(); m.geometry.dispose(); for (const x of [m.material].flat()) dispose(x); }
    const part = (n: string) => car.getObjectByName(n), all = (...n: string[]) => n.map(part).filter((x): x is T.Object3D => !!x);
    this.body = part('Chassis_Body_Pivot') ?? null;
    this.spin = all('Wheel_FL_Spin', 'Wheel_FR_Spin', 'Wheel_RL_Spin', 'Wheel_RR_Spin'); this.steer = all('Wheel_FL_Steer', 'Wheel_FR_Steer');
    this.car.add(car, underShade());
    const dot = new T.CanvasTexture(spot());
    this.glow = [0.62, -0.62].map((x) => {
      const s = new T.Sprite(new T.SpriteMaterial({ map: dot, color: 0xff2636, blending: T.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 }));
      s.position.set(x, 0.86, -2.2); s.scale.set(1.15, 0.6, 1); this.car.add(s);
      return s;
    });
    // the ghost: the same body as thin blue glass
    const vertexShader = 'varying vec3 n,e;void main(){vec4 p=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;e=-p.xyz;gl_Position=projectionMatrix*p;}';
    const glass = new T.ShaderMaterial({ transparent: true, depthWrite: false, vertexShader, fragmentShader: 'varying vec3 n,e;void main(){float k=pow(1.-abs(dot(normalize(n),normalize(e))),1.5);gl_FragColor=vec4(vec3(.28,.72,1.)*(.7+.7*k),.30+.62*k);}' });
    const solid = new T.ShaderMaterial({ vertexShader, fragmentShader: 'void main(){gl_FragColor=vec4(0.);}', colorWrite: false });
    car.updateWorldMatrix(true, true);
    const home = this.car.matrixWorld.clone().invert();
    car.traverse((o) => {
      const mesh = o as T.Mesh;
      if (!mesh.isMesh || !GHOST_PARTS.test(nameOf([mesh.material].flat()[0]))) return;
      for (const [i, m] of [solid, glass].entries()) { const q = new T.Mesh(mesh.geometry, m); q.matrixAutoUpdate = false; q.matrix.multiplyMatrices(home, mesh.matrixWorld); q.renderOrder = 6 + i; this.ghost.add(q); }
    });
    this.ghost.add(this.beam);
  }

  setLight(l: Light, cloud: number, wet: number) {
    const u = this.sky.material.uniforms;
    u.sun.value.set(...l.sun); u.fogc.value.setRGB(...l.fog); u.cloud.value = cloud; u.day.value = l.day; u.dusk.value = l.dusk;
    this.scene.fog!.color.setRGB(...l.fog);
    this.wet.value = wet;
    this.hemi.intensity = l.hemi; this.hemi.color.set(l.day < 0.3 ? 0x9fb4dc : cloud > 0.7 ? 0xc6d2dc : 0xd6d6d0);
    this.sun.color.setRGB(...l.key.color); this.sun.intensity = l.key.power; this.sunDir.set(...l.key.dir).normalize(); this.sun.shadow.intensity = 0.9 - 0.3 * cloud;
    this.lampsOn = l.lamps; this.head.intensity = l.lamps ? 25 + 135 * (1 - l.day) : 0;
    this.wallLit.emissiveIntensity = 0.25 + 0.9 * (1 - l.day);
    this.renderer.toneMappingExposure = 1.2 + 0.35 * (1 - l.day);
    // reflections in the car and on wet road come from this sky
    const one = new T.Scene(), dome = this.sky.clone(), pm = new T.PMREMGenerator(this.renderer), tone = this.renderer.toneMapping;
    dome.material = this.sky.material.clone(); dome.material.uniforms.env.value = 1; dome.position.set(0, 0, 0); one.add(dome);
    this.renderer.toneMapping = T.NoToneMapping;
    const was = this.envMap;
    this.envMap = pm.fromScene(one, 0.01); this.scene.environment = this.envMap.texture; this.scene.environmentIntensity = 0.7 + 0.25 * cloud + 0.5 * (1 - l.day);
    this.renderer.toneMapping = tone; dome.material.dispose(); pm.dispose(); was?.dispose();
  }

  /** Swaps in a newly built stretch and lets go of the old one. */
  setWorld(w: World) {
    const old = this.world, g = (this.world = new T.Group());
    for (const m of w.meshes) {
      const geo = new T.BufferGeometry(), nor = m.nor ?? new Float32Array(m.pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0));
      geo.setAttribute('position', new T.BufferAttribute(m.pos, 3)); geo.setAttribute('normal', new T.BufferAttribute(nor, 3));
      if (m.col) geo.setAttribute('color', new T.BufferAttribute(m.col, 3));
      if (m.uv) geo.setAttribute('uv', new T.BufferAttribute(m.uv, 2));
      if (m.index) geo.setIndex(new T.BufferAttribute(m.index, 1));
      const mesh = new T.Mesh(geo, this.mats[m.kind]);
      mesh.receiveShadow = true; mesh.castShadow = m.kind === 'wall' || m.kind === 'wallLit' || m.kind === 'roof' || m.kind === 'deck';
      g.add(mesh);
    }
    let low = 0;
    for (const z of w.dem.z) low += z / w.dem.z.length;
    const floor = new T.Mesh(new T.CircleGeometry(3400, 48).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ color: 0x4a4a38, roughness: 1 }));
    floor.position.set(w.dem.x0 + w.dem.nx * 5, low - 25, -(w.dem.y0 + w.dem.ny * 5)); floor.userData.own = true; g.add(floor);
    this.chunks = w.trees.map((t) => {
      const K = this.kinds[t.kind], n = t.matrix.length / 16, center = new T.Vector3(...t.center), around = new T.Sphere(center.clone().setY(center.y + 8), 95);
      const matrix = new T.InstancedBufferAttribute(t.matrix, 16), color = new T.InstancedBufferAttribute(t.color, 3);
      const make = (geo: T.BufferGeometry, mat: T.Material, shadow: boolean, tinted: boolean) => {
        const m = new T.InstancedMesh(geo, mat, n);
        m.instanceMatrix = matrix; if (tinted) m.instanceColor = color;
        m.castShadow = shadow; m.boundingSphere = around; g.add(m);
        return m;
      };
      const near = [make(K.near, K.leaf, true, true)], far = [make(K.far, K.leaf, false, true)], trunks = K.trunk ? [make(K.trunk, K.bark, true, false)] : [];
      return { center, near, far, trunks };
    });
    this.scene.remove(old); this.scene.add(g);
    old.traverse((o) => { const m = o as T.Mesh; if (m instanceof T.InstancedMesh) m.dispose(); else if (m.isMesh) { m.geometry.dispose(); if (m.userData.own) (m.material as T.Material).dispose(); } });
  }

  setLow(on: boolean) {
    this.low = on; this.renderer.shadowMap.enabled = !on; this.sun.castShadow = !on;
    this.scene.traverse((o) => { const m = (o as T.Mesh).material; for (const x of m ? [m].flat() : []) x.needsUpdate = true; });
  }
  setSize(w: number, h: number) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.low ? 1 : 1.75)); this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h); this.camera.updateProjectionMatrix();
  }
  setBrake(b: number) {
    const tail = this.lampsOn ? 0.25 : 0;
    if (this.brakeLight) this.brakeLight.emissiveIntensity = 0.35 + tail * 4 + b * 8;
    for (const g of this.glow) g.material.opacity = Math.max(tail, b * 0.8);
  }
  setGhostFar(m: number) { this.beam.visible = m > 45; this.beam.scale.set(Math.max(1, m / 60), 1, Math.max(1, m / 60)); }

  render(aheadX: number, aheadZ: number) {
    const c = this.camera.position, p = this.car.position;
    this.sun.target.position.set(p.x + aheadX * 18, p.y, p.z + aheadZ * 18);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 120);
    this.sky.position.copy(c);
    const near = this.low ? 60 : 125, far = this.low ? 420 : 750;
    for (const k of this.chunks) {
      const d = k.center.distanceTo(c), n = d < near, f = d < far && !n;
      for (const m of k.near) m.visible = n;
      for (const m of k.far) m.visible = f;
      for (const m of k.trunks) m.visible = d < near * 2;
    }
    this.renderer.render(this.scene, this.camera);
  }
  dispose() {
    this.scene.traverse((o) => { const m = o as T.Mesh; if (m.geometry) m.geometry.dispose(); for (const x of m.material ? [m.material].flat() : []) dispose(x); });
    for (const k of this.kinds) { k.near.dispose(); k.far.dispose(); k.trunk?.dispose(); dispose(k.leaf); dispose(k.bark); }
    for (const m of Object.values(this.mats)) dispose(m);
    this.envMap?.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss();
  }
}

function dispose(m: T.Material) { for (const v of Object.values(m)) if (v instanceof T.Texture) v.dispose(); m.dispose(); }

function canvas(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!); return c; }
const spot = () => canvas(64, 64, (x) => { const r = x.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, '#fff'); r.addColorStop(0.3, 'rgba(255,255,255,.4)'); r.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = r; x.fillRect(0, 0, 64, 64); });
/** the soft dark patch under a car */
function underShade() {
  const t = new T.CanvasTexture(canvas(128, 256, (x) => { x.filter = 'blur(13px)'; x.fillStyle = 'rgba(0,0,0,.93)'; x.fillRect(27, 30, 74, 196); }));
  const m = new T.Mesh(new T.PlaneGeometry(3, 5.9).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -24 }));
  m.position.y = 0.02; m.renderOrder = 2;
  return m;
}
/** painted siding with a window per square; some houses have their lights on */
function houseWalls() {
  const picture = (draw: (x: CanvasRenderingContext2D) => void) => { const t = new T.CanvasTexture(canvas(256, 256, draw)); t.wrapS = t.wrapT = T.RepeatWrapping; t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };
  const wall = (pane: string) => picture((x) => {
    const box = (c: string, a: number, b: number, w: number, h: number) => { x.fillStyle = c; x.fillRect(a, b, w, h); };
    box('#f2f2f0', 0, 0, 256, 256);
    for (let y = 0; y < 256; y += 14) box('rgba(0,0,0,.05)', 0, y, 256, 2);
    box('#fff', 82, 62, 92, 128); box(pane, 90, 70, 76, 112); box('#fff', 125, 70, 5, 112); box('#fff', 90, 123, 76, 5);
  });
  const light = picture((x) => { x.fillStyle = '#000'; x.fillRect(0, 0, 256, 256); x.fillStyle = '#ffb768'; x.fillRect(90, 70, 76, 112); x.fillStyle = '#000'; x.fillRect(125, 70, 5, 112); x.fillRect(90, 123, 76, 5); });
  const look = { vertexColors: true, roughness: 0.85, envMapIntensity: 0.6 };
  return { dark: new T.MeshStandardMaterial({ map: wall('#2a333b'), ...look }), lit: new T.MeshStandardMaterial({ map: wall('#d9a561'), emissiveMap: light, emissive: 0xffffff, emissiveIntensity: 0.75, ...look }) };
}
