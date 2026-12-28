/** The four kinds of tree in the Road view: painted leaves on crossed cards, a full one for near and a light one for far. */
import * as T from 'three';
import { rnd } from './geo';

/** leaves and grass don't shine: without this a low sun behind them turns them white */
export const MATT = '#include <lights_physical_fragment>\nmaterial.specularColor=vec3(0.);material.specularColorBlended=vec3(0.);material.specularF90=0.;';

type Card = { c: [number, number, number]; w: number; h: number; yaw: number; tilt?: number; shade: number; mid: number };
export type TreeKind = { near: T.BufferGeometry; far: T.BufferGeometry; trunk: T.BufferGeometry | null; leaf: T.Material; bark: T.Material };

function paintLeaves(kind: 'pine' | 'leaf' | 'bare'): T.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!, R = (i: number, k: number) => rnd(i, k, kind === 'pine' ? 5 : 9);
  if (kind === 'pine') {
    for (let b = 0; b < 46; b++) {
      const a = R(b, 1) * 6.283, r = Math.sqrt(R(b, 2)) * 92, cx = 128 + Math.cos(a) * r, cy = 128 + Math.sin(a) * r * 0.8, L = 62 + R(b, 3) * 75;
      for (let i = 0; i < 34; i++) {
        const t = (i / 34) * 6.283 + R(b, i) * 0.3, l = 17 + R(i, b) * 15;
        x.strokeStyle = `hsl(${88 + R(i, b + 50) * 22} ${22 + R(b, 7) * 12}% ${L * 0.23 + R(i, 3) * 9}%)`;
        x.lineWidth = 1.7; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(t) * l, cy + Math.sin(t) * l * 0.8 - 3); x.stroke();
      }
    }
  } else if (kind === 'leaf') {
    for (let i = 0; i < 1900; i++) {
      const q = i % 13, qa = q * 2.4, qr = q ? 62 * Math.sqrt(R(q, 40)) + 18 : 0, a = R(i, 1) * 6.283, r = R(i, 2) ** 0.7 * (26 + R(q, 41) * 26);
      x.fillStyle = `hsl(${76 + R(i, 3) * 26} ${20 + R(i, 4) * 16}% ${12 + R(i, 5) * 21}%)`;
      x.beginPath(); x.ellipse(128 + Math.cos(qa) * qr + Math.cos(a) * r * 1.15, 128 + Math.sin(qa) * qr * 0.85 + Math.sin(a) * r * 0.8, 6, 2.6, R(i, 6) * 6.28, 0, 6.283); x.fill();
    }
  } else {
    x.lineCap = 'round';
    const branch = (px: number, py: number, a: number, l: number, w: number, k: number) => {
      const qx = px + Math.cos(a) * l, qy = py + Math.sin(a) * l;
      x.strokeStyle = `hsl(28 ${9 + k}% ${27 + R(k, l | 0) * 13}%)`;
      x.lineWidth = w; x.beginPath(); x.moveTo(px, py); x.lineTo(qx, qy); x.stroke();
      if (k < 5) for (let i = 0; i < 3; i++) branch(qx, qy, a + (R(k * 7 + i, (px + py) | 0) - 0.5) * 1.7, l * (0.62 + 0.2 * R(i, k)), Math.max(1, w * 0.62), k + 1);
    };
    branch(128, 250, -1.57, 56, 8, 0);
  }
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** cards lit as one round crown: their normals point away from its middle */
function cards(list: Card[]): T.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], index: number[] = [], M = new T.Matrix4(), p = new T.Vector3(), n = new T.Vector3();
  for (const k of list) {
    const b = pos.length / 3;
    M.makeRotationFromEuler(new T.Euler(k.tilt ?? 0, k.yaw, 0, 'YXZ'));
    for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
      p.set(u * k.w, v * k.h, 0).applyMatrix4(M); p.x += k.c[0]; p.y += k.c[1]; p.z += k.c[2];
      n.set(p.x, p.y - k.mid, p.z).normalize(); n.y += 0.35; n.normalize();
      const s = k.shade * (0.8 + 0.4 * (v + 0.5));
      pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); uv.push(u + 0.5, v + 0.5); col.push(s, s, s);
    }
    index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  return g;
}
const trunk = (h: number, r0: number, r1: number) => new T.CylinderGeometry(r1, r0, h, 6, 1, true).translate(0, h / 2, 0);
const each = (n: number, f: (i: number, share: number) => Card) => cards(Array.from({ length: n }, (_, i) => f(i, (i + 0.5) / n)));

const pine = (n: number, seed: number) => each(n, (i, f) => {
  const r = (1 - f) * 2.1 + 0.35, a = i * 2.4 + seed, s = (3.9 - f * 1.7) * (n < 8 ? 1.35 : 1);
  return { c: [Math.cos(a) * r * 0.75, 9.2 + f * 7.4, Math.sin(a) * r * 0.75], w: s * 1.2, h: s * 0.86, yaw: a * 1.7, tilt: -0.35 + 0.5 * rnd(i, seed), shade: 0.62 + 0.55 * f, mid: 11 };
});
const oak = (n: number) => each(n, (i, f) => {
  const a = i * 2.4, r = Math.sin(Math.min(1, f * 1.25 + 0.22) * Math.PI * 0.8) * 2.9, s = n < 8 ? 6 : 3.5;
  return { c: [Math.cos(a) * r, 4.2 + f * 5.2, Math.sin(a) * r], w: s * 1.25, h: s * 0.85, yaw: a * 1.3, tilt: -0.45 + 0.5 * rnd(i, 3), shade: 0.5 + 0.7 * f, mid: 5.4 };
});
const bare = (n: number) => each(n, (i) => ({ c: [0, 6, 0], w: 9, h: 12, yaw: (i * Math.PI) / n, shade: 1, mid: 4 }));
const bush = (n: number) => each(n, (i) => ({ c: [(rnd(i, 1) - 0.5) * 2.6, 0.7 + 0.8 * rnd(i, 2), (rnd(i, 3) - 0.5) * 2.6], w: 2.2 + rnd(i, 5), h: 1.7 + rnd(i, 6), yaw: i * 2.1, tilt: -0.5 + rnd(i, 7), shade: 0.55 + 0.4 * rnd(i, 4), mid: 0.2 }));

/** In the order of PINE, OAK, BARE, BUSH in world.ts. */
export function treeKinds(): TreeKind[] {
  const leaf = (kind: 'pine' | 'leaf' | 'bare') => {
    const m = new T.MeshStandardMaterial({ map: paintLeaves(kind), alphaTest: kind === 'bare' ? 0.28 : 0.4, alphaToCoverage: true, side: T.DoubleSide, vertexColors: true, roughness: 0.95, envMapIntensity: 0.5 });
    m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);').replace('#include <lights_physical_fragment>', MATT); };
    return m;
  };
  const bark = (color: number) => new T.MeshStandardMaterial({ color, roughness: 1 }), leaves = leaf('leaf');
  return [
    { near: pine(20, 1), far: pine(6, 1), trunk: trunk(14, 0.24, 0.09), leaf: leaf('pine'), bark: bark(0x4a4038) },
    { near: oak(34), far: oak(7), trunk: trunk(6, 0.3, 0.16), leaf: leaves, bark: bark(0x453f38) },
    { near: bare(3), far: bare(2), trunk: trunk(1.6, 0.17, 0.14), leaf: leaf('bare'), bark: bark(0x5a5148) },
    { near: bush(9), far: bush(3), trunk: null, leaf: leaves, bark: bark(0) },
  ];
}
