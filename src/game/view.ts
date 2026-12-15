/** Snowy meadow diorama: builds meshes from a Puzzle and animates path / walk events. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Puzzle, type AnimalKind, SNOW, TREE, xy } from './rules';
import type { Tweens } from '../engine/tween';
import { ease } from '../engine/tween';
import type { Particles } from '../engine/particles';
import { modelInstance, assetUrl } from '../engine/models';
import { audio } from '../engine/audio';

export const ANIMAL_COLORS: Record<AnimalKind, string> = {
  fox: '#ef8640', rabbit: '#e8709d', raccoon: '#4f86d6', bear: '#3fae84', mouse: '#9a6fdc',
};
const C = {
  snowTop: '#fbfaff', snowAlt: '#efecf8', snowSide: '#c9c1e6', snowSideDark: '#b0a5d6', wall: '#f7ead7', door: '#6e4b3a',
  window: '#ffe29a', capSnow: '#ffffff', blocked: '#ff6f6f', hint: '#fff3a6',
};
const mat = (color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...o });
const yawOf = (dx: number, dz: number) => Math.atan2(dx, dz);

interface AnimalView { g: THREE.Group; body: THREE.Group; ring: THREE.Mesh; color: string; kind: AnimalKind; atHome: boolean; busy: boolean }
interface HomeView { g: THREE.Group; windowMat: THREE.MeshStandardMaterial }
interface PrintView { cell: number; g: THREE.Group }

/** One paw: a soft main pad + four toe beans, flat on XZ, toes toward +Z. */
function pawGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pad = new THREE.CircleGeometry(0.075, 16); pad.scale(1.1, 0.9, 1); parts.push(pad);
  for (const [x, y, r] of [[-0.075, 0.075, 0.03], [-0.027, 0.11, 0.032], [0.027, 0.11, 0.032], [0.075, 0.075, 0.03]]) {
    const t = new THREE.CircleGeometry(r, 12); t.translate(x, y, 0); parts.push(t);
  }
  const g = mergeGeometries(parts)!;
  g.rotateX(-Math.PI / 2); // lie flat; +Y (toes) → -Z
  g.rotateY(Math.PI); // toes → +Z
  return g;
}

export class SnowView {
  readonly root = new THREE.Group();
  private board = new THREE.Group();
  private printsRoot = new THREE.Group();
  private pieces = new THREE.Group();
  private p!: Puzzle;
  private templates = new Map<string, THREE.Group>();
  animals: AnimalView[] = [];
  private homes: HomeView[] = [];
  private prints: PrintView[][] = [];
  private trails: THREE.Mesh[][] = [];
  private pawGeo = pawGeometry();
  private printMats = new Map<string, THREE.MeshBasicMaterial>();
  private trailMats = new Map<string, THREE.MeshBasicMaterial>();
  private headMarker: THREE.Mesh;
  private hintMarker: THREE.Group;
  private flakes: THREE.Points;
  private time = 0;
  active = -1;

  constructor(scene: THREE.Scene, private tweens: Tweens, private fx: Particles) {
    scene.add(this.root);
    this.root.add(this.board, this.printsRoot, this.pieces);
    this.headMarker = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.38, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false }));
    this.headMarker.rotation.x = -Math.PI / 2;
    this.headMarker.visible = false;
    this.root.add(this.headMarker);
    this.hintMarker = new THREE.Group();
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshBasicMaterial({ color: C.hint, transparent: true, opacity: 0.8, depthWrite: false }));
    glow.rotation.x = -Math.PI / 2;
    const hring = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.45, 32), new THREE.MeshBasicMaterial({ color: '#ffc93c', transparent: true, opacity: 0.95, depthWrite: false }));
    hring.rotation.x = -Math.PI / 2; hring.position.y = 0.004;
    this.hintMarker.add(hring);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: '#ffc21f' }));
    star.position.y = 0.32; star.name = 'star';
    this.hintMarker.add(glow, star);
    this.hintMarker.visible = false;
    this.root.add(this.hintMarker);
    // gentle snowfall
    const n = 90, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 12; pos[i * 3 + 1] = Math.random() * 6; pos[i * 3 + 2] = (Math.random() - 0.5) * 12; }
    const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.flakes = new THREE.Points(fg, new THREE.PointsMaterial({ color: '#ffffff', size: 0.07, transparent: true, opacity: 0.85, depthWrite: false }));
    scene.add(this.flakes);
  }

  async loadModels(): Promise<void> {
    const kinds: AnimalKind[] = ['fox', 'rabbit', 'raccoon', 'bear', 'mouse'];
    const jobs: Promise<void>[] = kinds.map(async (k) => { this.templates.set(k, await modelInstance(assetUrl(`cute-${k}.glb`), 0.66)); });
    jobs.push((async () => { this.templates.set('tree', await modelInstance(assetUrl('tree_pineRoundA.glb'), 0.95, 'y')); })());
    jobs.push((async () => { this.templates.set('stone', await modelInstance(assetUrl('stone_smallA.glb'), 0.22)); })());
    await Promise.allSettled(jobs);
  }

  pos(c: number, y = 0): THREE.Vector3 {
    const { x, y: r } = xy(this.p, c);
    return new THREE.Vector3(x - (this.p.w - 1) / 2, y, r - (this.p.h - 1) / 2);
  }
  focusBox(): THREE.Box3 {
    const hw = this.p.w / 2 + 0.45, hh = this.p.h / 2 + 0.45;
    return new THREE.Box3(new THREE.Vector3(-hw, -0.5, -hh), new THREE.Vector3(hw, 0.7, hh));
  }
  cellAtPoint(x: number, z: number): number {
    const cx = Math.round(x + (this.p.w - 1) / 2), cy = Math.round(z + (this.p.h - 1) / 2);
    if (cx < 0 || cy < 0 || cx >= this.p.w || cy >= this.p.h) return -1;
    return cy * this.p.w + cx;
  }
  private printMat(color: string): THREE.MeshBasicMaterial {
    let m = this.printMats.get(color);
    if (!m) { m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color('#5a4a7a'), 0.12), transparent: true, opacity: 0.95, depthWrite: false }); this.printMats.set(color, m); }
    return m;
  }
  private trailMat(color: string): THREE.MeshBasicMaterial {
    let m = this.trailMats.get(color);
    if (!m) { m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.55), transparent: true, opacity: 0.75, depthWrite: false }); this.trailMats.set(color, m); }
    return m;
  }

  private modelOr(kind: string, fallback: () => THREE.Object3D): THREE.Object3D {
    const t = this.templates.get(kind);
    return t ? t.clone(true) : fallback();
  }

  build(p: Puzzle): void {
    this.p = p;
    this.board.clear(); this.printsRoot.clear(); this.pieces.clear();
    this.animals = []; this.homes = []; this.prints = p.animals.map(() => []); this.trails = p.animals.map(() => []);
    this.hintMarker.visible = false; this.headMarker.visible = false;
    const W = p.w, H = p.h;
    // snow slab: rounded box with lavender sides
    const rr = (w: number, h: number, r: number) => {
      const s = new THREE.Shape();
      s.moveTo(-w / 2 + r, -h / 2); s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
      s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); s.lineTo(-w / 2 + r, h / 2);
      s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r); s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
      return s;
    };
    const slabGeo = new THREE.ExtrudeGeometry(rr(W + 0.5, H + 0.5, 0.45), { depth: 0.5, bevelEnabled: true, bevelSize: 0.14, bevelThickness: 0.12, bevelSegments: 4, curveSegments: 10 });
    slabGeo.rotateX(-Math.PI / 2);
    const slab = new THREE.Mesh(slabGeo, [mat('#e2def0'), mat(C.snowSide)]);
    slab.position.y = -0.67; slab.receiveShadow = true; slab.castShadow = true;
    this.board.add(slab);
    // ground plane far below for a soft lavender backdrop shadow
    const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 48), mat('#e4e1f3'));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.75; ground.receiveShadow = true;
    this.board.add(ground);
    // snow tiles (checker of two whites, slightly domed)
    const tileGeo = new THREE.BoxGeometry(0.95, 0.06, 0.95);
    const tA = mat(C.snowTop), tB = mat(C.snowAlt);
    for (let c = 0; c < W * H; c++) {
      const { x, y } = xy(p, c);
      const t = new THREE.Mesh(tileGeo, (x + y) % 2 ? tB : tA);
      t.position.copy(this.pos(c, -0.03)); t.receiveShadow = true;
      this.board.add(t);
      if (p.tiles[c] !== SNOW) this.board.add(this.obstacle(c, p.tiles[c] === TREE));
    }
    // a few snow mounds + pebbles on the rim for charm (deterministic from the puzzle seed)
    let s = p.seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const moundMat = mat('#ffffff');
    for (let i = 0; i < 10; i++) {
      const side = Math.floor(rnd() * 4), t = rnd() - 0.5;
      const px = side < 2 ? t * W : (side === 2 ? -1 : 1) * (W / 2 + 0.17);
      const pz = side < 2 ? (side === 0 ? -1 : 1) * (H / 2 + 0.17) : t * H;
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.09 + rnd() * 0.07, 12, 8), moundMat);
      m.scale.y = 0.5; m.position.set(px, 0.0, pz); m.castShadow = true;
      this.board.add(m);
    }
    // homes
    p.animals.forEach((a) => this.homes.push(this.buildHome(a.home, a.kind)));
    // animals
    p.animals.forEach((a) => {
      const color = ANIMAL_COLORS[a.kind];
      const g = new THREE.Group();
      const body = new THREE.Group();
      body.add(this.modelOr(a.kind, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12), mat(color)); m.position.y = 0.28; return m; }));
      g.add(body);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.44, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.012;
      g.add(ring);
      g.position.copy(this.pos(a.start, 0));
      body.rotation.y = 0;
      this.pieces.add(g);
      this.animals.push({ g, body, ring, color, kind: a.kind, atHome: false, busy: false });
    });
  }

  private obstacle(c: number, tree: boolean): THREE.Object3D {
    const g = new THREE.Group();
    g.position.copy(this.pos(c, 0));
    const r = (c * 37) % 7;
    if (tree) {
      const t = this.modelOr('tree', () => { const m = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 7), mat('#4f8a6a')); m.position.y = 0.45; return m; });
      t.rotation.y = r;
      t.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const src = m.material as THREE.MeshStandardMaterial;
        const green = src.color && src.color.g > src.color.r;
        m.material = mat(green ? '#4c8f6e' : '#8a6048', { flatShading: true });
      });
      g.add(t);
      // snow caps on the boughs
      for (const [y, rad] of [[0.86, 0.11], [0.6, 0.18]] as [number, number][]) {
        const cap = new THREE.Mesh(new THREE.ConeGeometry(rad, rad * 0.9, 8), mat(C.capSnow));
        cap.position.y = y; cap.castShadow = true;
        g.add(cap);
      }
    } else {
      const rockMat = mat('#aaa4c0', { flatShading: true });
      const capMat = mat(C.capSnow, { flatShading: true });
      for (const [x, z, rad, sy] of [[-0.06, -0.02, 0.27, 0.75], [0.2, 0.14, 0.15, 0.8]] as [number, number, number, number][]) {
        const geo = new THREE.DodecahedronGeometry(rad, 0);
        const rock = new THREE.Mesh(geo, rockMat);
        rock.scale.set(1.1, sy, 1); rock.position.set(x, rad * sy * 0.7, z); rock.rotation.y = r + x * 5;
        g.add(rock);
        const cap = new THREE.Mesh(new THREE.DodecahedronGeometry(rad * 0.78, 0), capMat);
        cap.scale.set(1.15, 0.32, 1.05); cap.position.set(x, rad * sy * 1.32, z); cap.rotation.y = rock.rotation.y;
        g.add(cap);
      }
      const st = this.templates.get('stone');
      if (st) { const s2 = st.clone(true); s2.position.set(0.3, 0, 0.28); g.add(s2); }
    }
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }

  private buildHome(c: number, kind: AnimalKind): HomeView {
    const color = ANIMAL_COLORS[kind];
    const g = new THREE.Group();
    g.position.copy(this.pos(c, 0));
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.48, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.012;
    g.add(ring);
    const hut = new THREE.Group();
    hut.position.z = -0.08;
    const walls = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.34, 0.42), mat(C.wall));
    walls.position.y = 0.17;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.44, 0.34, 4), mat(color, { roughness: 0.8 }));
    roof.rotation.y = Math.PI / 4; roof.position.y = 0.34 + 0.17; roof.scale.set(1, 1, 0.92);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.15, 4), mat(C.capSnow));
    cap.rotation.y = Math.PI / 4; cap.position.y = 0.34 + 0.29;
    const door = new THREE.Mesh(new THREE.CircleGeometry(0.09, 20, 0, Math.PI), mat(C.door));
    door.position.set(0, 0.0, 0.211);
    const doorRect = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.12), mat(C.door));
    doorRect.position.set(0, 0.06, 0.211);
    door.position.y = 0.12;
    const windowMat = mat(C.window, { emissive: new THREE.Color(C.window), emissiveIntensity: 0.05 });
    const win = new THREE.Mesh(new THREE.CircleGeometry(0.045, 16), windowMat);
    win.position.set(0.16, 0.22, 0.211);
    const chim = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.07), mat('#b98a6a'));
    chim.position.set(0.13, 0.52, -0.05);
    hut.add(walls, roof, cap, door, doorRect, win, chim);
    g.add(hut);
    // tiny figurine of the resident on a snow mound beside the door
    const tpl = this.templates.get(kind);
    if (tpl) {
      const fig = tpl.clone(true);
      fig.scale.setScalar(0.42);
      fig.position.set(-0.3, 0.03, 0.26);
      fig.rotation.y = 0.5;
      g.add(fig);
    } else {
      const flag = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), mat(color));
      flag.position.set(-0.3, 0.1, 0.26); g.add(flag);
    }
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh && o !== ring) { o.castShadow = true; o.receiveShadow = true; } });
    this.pieces.add(g);
    return { g, windowMat };
  }

  // ---- prints -------------------------------------------------------------------------------
  /** Sync drawn footprints with `paths`; new prints pop in, removed ones fade. */
  syncPaths(paths: number[][]): void {
    paths.forEach((q, i) => {
      const color = ANIMAL_COLORS[this.p.animals[i].kind];
      const have = this.prints[i];
      // prints[i][k] corresponds to q[k+1]
      let keep = 0;
      while (keep < have.length && keep + 1 < q.length && have[keep].cell === q[keep + 1]) keep++;
      for (const pv of have.splice(keep)) this.fadeOut(pv.g);
      for (const tm of this.trails[i].splice(keep)) this.fadeOut(tm);
      for (let k = keep + 1; k < q.length; k++) {
        const from = q[k - 1], to = q[k];
        const a = this.pos(from, 0.02), b = this.pos(to, 0.02);
        const dx = b.x - a.x, dz = b.z - a.z;
        // trodden snow trail between centres
        const trail = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 1.0), this.trailMat(color));
        trail.rotation.set(-Math.PI / 2, 0, dx !== 0 ? Math.PI / 2 : 0);
        trail.position.set((a.x + b.x) / 2, 0.006 + i * 0.0005, (a.z + b.z) / 2);
        this.printsRoot.add(trail);
        this.trails[i].push(trail);
        // pair of paws on the arrival cell (none on the home itself, the hut is there)
        const g = new THREE.Group();
        g.position.copy(b);
        g.rotation.y = yawOf(dx, dz);
        if (to !== this.p.animals[i].home) {
          const side = k % 2 ? 1 : -1;
          for (const [ox, oz, sc] of [[0.1 * side, -0.16, 0.9], [-0.1 * side, 0.12, 1.0]]) {
            const m = new THREE.Mesh(this.pawGeo, this.printMat(color));
            m.position.set(ox, 0.01, oz); m.scale.setScalar(sc);
            g.add(m);
          }
        }
        this.printsRoot.add(g);
        have.push({ cell: to, g });
        const delay = (k - keep - 1) * 0.035;
        g.scale.setScalar(0.01);
        trail.scale.set(1, 0.01, 1);
        void this.tweens.add(0.22, (t) => g.scale.setScalar(Math.max(0.01, t)), { ease: ease.outBack, delay });
        void this.tweens.add(0.16, (t) => trail.scale.set(1, Math.max(0.01, t), 1), { delay });
      }
    });
  }

  private fadeOut(o: THREE.Object3D): void {
    void this.tweens.add(0.14, (t) => o.scale.setScalar(Math.max(0.01, 1 - t)), { done: () => o.parent?.remove(o) });
  }

  /** Little pop + puff on the newest print. */
  stepFx(c: number, i: number, n: number): void {
    audio.tap(0.9 + Math.min(n, 14) * 0.03);
    this.fx.burst(this.pos(c, 0.05), { count: 4, colors: ['#ffffff', '#eeeaff'], speed: 0.8, up: 1.4, size: 0.07, life: 0.35, gravity: 5 });
    void i;
  }

  blocked(c: number): void {
    audio.invalid();
    if (c < 0) return;
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.4, 28), new THREE.MeshBasicMaterial({ color: C.blocked, transparent: true, opacity: 0.6, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.copy(this.pos(c, 0.03));
    this.root.add(m);
    void this.tweens.add(0.45, (t) => { (m.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - t); m.scale.setScalar(0.8 + 0.3 * t); }, { done: () => { this.root.remove(m); m.geometry.dispose(); } });
  }

  setActive(i: number, head: number, complete: boolean): void {
    this.active = i;
    this.animals.forEach((a, k) => { (a.ring.material as THREE.MeshBasicMaterial).opacity = k === i ? 1 : 0.55; a.ring.scale.setScalar(k === i ? 1.08 : 1); });
    if (i < 0 || complete || head === this.p.animals[i].start) { this.headMarker.visible = false; return; }
    this.headMarker.visible = true;
    (this.headMarker.material as THREE.MeshBasicMaterial).color.set(this.animals[i].color);
    this.headMarker.position.copy(this.pos(head, 0.03));
  }

  showHint(c: number, color: string | null): void {
    this.hintMarker.visible = c >= 0;
    if (c >= 0) {
      this.hintMarker.position.copy(this.pos(c, 0.02));
      ((this.hintMarker.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(color ?? C.hint).lerp(new THREE.Color('#ffffff'), 0.25);
    }
  }

  // ---- animals ------------------------------------------------------------------------------
  /** Waddle along the finished trail and snuggle in at home. */
  async walkHome(i: number, path: number[]): Promise<void> {
    const av = this.animals[i];
    const hv = this.homes[i];
    const per = 0.13;
    av.busy = true;
    for (let k = 1; k < path.length; k++) {
      const a = this.pos(path[k - 1], 0), b = this.pos(path[k], 0);
      const last = k === path.length - 1;
      if (last) b.z += 0.3; // stop on the doorstep
      const target = yawOf(b.x - a.x, b.z - a.z);
      av.body.rotation.y = target;
      await this.tweens.add(per, (t) => {
        av.g.position.lerpVectors(a, b, t);
        av.body.position.y = Math.abs(Math.sin(t * Math.PI)) * 0.08;
        av.body.rotation.z = Math.sin(t * Math.PI * 2) * 0.12;
      }, { ease: ease.linear });
      if (k % 2 === 0) audio.tap(1.3);
    }
    av.body.rotation.z = 0; av.body.position.y = 0;
    av.atHome = true;
    // turn to face the camera, hop and snuggle
    av.body.rotation.y = 0;
    audio.chime(3, i);
    await this.tweens.add(0.36, (t) => { av.body.position.y = Math.sin(t * Math.PI) * 0.32; const s = 1 + Math.sin(t * Math.PI) * 0.08; av.body.scale.set(1 / s, s, 1 / s); }, { ease: ease.linear });
    av.body.scale.setScalar(1);
    av.busy = false;
    av.ring.visible = false;
    this.hearts(this.pos(path[path.length - 1], 0.7), av.color);
    void this.tweens.add(0.25, (t) => av.body.scale.setScalar(1 - 0.22 * t));
    hv.windowMat.emissiveIntensity = 0.9;
    void this.tweens.add(0.3, (t) => hv.g.scale.set(1 + Math.sin(t * Math.PI) * 0.08, 1 - Math.sin(t * Math.PI) * 0.06, 1 + Math.sin(t * Math.PI) * 0.08), { ease: ease.linear });
  }

  /** Put an animal back on its start (after undo/reset of a finished trail). */
  sendBack(i: number): void {
    const av = this.animals[i];
    if (!av.atHome) return;
    av.atHome = false; av.busy = false; av.ring.visible = true;
    av.g.position.copy(this.pos(this.p.animals[i].start, 0));
    av.body.scale.setScalar(1); av.body.rotation.set(0, 0, 0); av.body.position.y = 0;
    this.homes[i].windowMat.emissiveIntensity = 0.05;
    this.fx.burst(this.pos(this.p.animals[i].start, 0.2), { count: 6, colors: ['#ffffff', '#e6e0ff'], speed: 1, up: 1.6, size: 0.08, life: 0.4 });
  }

  /** Point the animal toward its next step while drawing. */
  face(i: number, from: number, to: number): void {
    const a = this.pos(from), b = this.pos(to);
    const av = this.animals[i];
    if (av.atHome) return;
    const target = yawOf(b.x - a.x, b.z - a.z);
    const start = av.body.rotation.y;
    let d = target - start;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    void this.tweens.add(0.12, (t) => { av.body.rotation.y = start + d * t; });
  }

  private hearts(at: THREE.Vector3, color: string): void {
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.5);
    shape.bezierCurveTo(-0.9, 0.1, -0.5, 0.9, 0, 0.45);
    shape.bezierCurveTo(0.5, 0.9, 0.9, 0.1, 0, -0.5);
    const geo = new THREE.ShapeGeometry(shape, 8);
    const n = this.fx.reduced ? 2 : 5;
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: k % 2 ? '#ff7fa6' : color, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
      m.scale.setScalar(0.13);
      const ox = (k - (n - 1) / 2) * 0.16;
      m.position.set(at.x + ox, at.y, at.z);
      this.root.add(m);
      void this.tweens.add(0.9, (t) => {
        m.position.y = at.y + t * 0.7; m.position.x = at.x + ox + Math.sin(t * 6 + k) * 0.05;
        (m.material as THREE.MeshBasicMaterial).opacity = 1 - t * t;
        m.quaternion.copy(this.cameraQuat);
      }, { delay: k * 0.06, ease: ease.linear, done: () => { this.root.remove(m); (m.material as THREE.Material).dispose(); } });
    }
    this.fx.burst(at, { count: 8, colors: ['#ffe38a', '#ffffff', color], shape: 'star', speed: 1.4, up: 2, size: 0.1, life: 0.6, gravity: 4 });
  }
  cameraQuat = new THREE.Quaternion();

  async celebrate(perfect: boolean): Promise<void> {
    audio.win();
    for (let i = 0; i < this.animals.length; i++) {
      const av = this.animals[i];
      av.busy = true;
      void this.tweens.add(0.4, (t) => { av.body.position.y = Math.sin(t * Math.PI) * 0.3; }, { delay: i * 0.08, ease: ease.linear, done: () => { av.body.position.y = 0; av.busy = false; } });
    }
    if (perfect) {
      const hw = this.p.w / 2;
      for (let k = 0; k < 6; k++) this.fx.burst(new THREE.Vector3((Math.random() - 0.5) * hw * 2, 0.6, (Math.random() - 0.5) * hw * 2), { count: 10, colors: ['#ffffff', '#ffe38a', '#cfc2ff', '#ffb3c8'], shape: 'star', speed: 1.8, up: 3, size: 0.1, life: 0.9, gravity: 4 });
    }
    await this.tweens.wait(0.7);
  }

  update(dt: number, reduced: boolean): void {
    this.time += dt;
    const t = this.time;
    if (this.headMarker.visible) {
      const s = 1 + (reduced ? 0 : Math.sin(t * 5) * 0.07);
      this.headMarker.scale.setScalar(s);
    }
    if (this.hintMarker.visible) {
      const star = this.hintMarker.getObjectByName('star')!;
      star.rotation.y = t * 2;
      star.position.y = 0.32 + (reduced ? 0 : Math.sin(t * 4) * 0.05);
      (this.hintMarker.children[1] as THREE.Mesh).scale.setScalar(1 + (reduced ? 0 : Math.sin(t * 4) * 0.08));
    }
    // idle breathing / active bounce
    this.animals.forEach((a, i) => {
      if (a.busy) return;
      const k = i === this.active && !a.atHome && !reduced ? 1 : 0;
      a.body.position.y = k * Math.abs(Math.sin(t * 4)) * 0.05;
    });
    // snowfall
    if (!reduced) {
      const pa = this.flakes.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pa.count; i++) {
        let y = pa.getY(i) - dt * (0.35 + (i % 5) * 0.06);
        if (y < -0.3) y = 5 + Math.random();
        pa.setY(i, y);
        pa.setX(i, pa.getX(i) + Math.sin(t + i) * dt * 0.08);
      }
      pa.needsUpdate = true;
    }
    this.flakes.visible = !reduced;
  }
}
