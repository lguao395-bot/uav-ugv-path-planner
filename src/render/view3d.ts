import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { worldHeight, worldWidth } from "../core/grid";
import { UAV_ALTITUDE_LAYERS } from "../core/uav";
import type { EngineSnapshot, SimAgent } from "../sim/engine";
import { isPerimeter, type CanvasTheme } from "./canvas2d";

interface Theme3D {
  clear: number;
  floor: number;
  obstacle: number;
  edge: number;
  fog: number;
  grid: number;
  label: string;
  labelBg: string;
  trail: number;
  path: number;
  ink: number;
  moving: number;
  nofly: number;
}

const THEMES: Record<CanvasTheme, Theme3D> = {
  light: { clear: 0xedf2f0, floor: 0xffffff, obstacle: 0xd0dad6, edge: 0x84958e, fog: 0xbfcac6, grid: 0xd3dcd8, label: "#17191c", labelBg: "rgba(255,255,255,0.92)", trail: 0x6b7178, path: 0x0a8f6a, ink: 0x17191c, moving: 0xe8701a, nofly: 0xd63333 },
  dark: { clear: 0x0e1413, floor: 0x1d2724, obstacle: 0x62736c, edge: 0x93a69e, fog: 0x2f3b37, grid: 0x24302c, label: "#eceef0", labelBg: "rgba(28,30,33,0.9)", trail: 0xb4bac1, path: 0x2fcf9c, ink: 0xeceef0, moving: 0xff9447, nofly: 0xff7b7b },
};

/** 三维视图中 10 m 高度对应 1 个单位，避免 35 m 高度层远高于 20 m 宽的地图。 */
const ALTITUDE_SCALE = 0.1;
const UAV_OBSTACLE_HEIGHT = 3.8;
const UGV_OBSTACLE_HEIGHT = 0.7;
const BOUNDARY_HEIGHT = 0.28;

interface AgentView {
  group: THREE.Group;
  body: THREE.Group;
  path: THREE.Mesh;
  trail: THREE.Line;
  goal: THREE.Mesh;
  pathRef: unknown;
  trailKey: string;
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh || node instanceof THREE.Line || node instanceof THREE.Sprite)) return;
    node.geometry.dispose();
    for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
      if (m instanceof THREE.SpriteMaterial) m.map?.dispose();
      m.dispose();
    }
  });
  root.clear();
}

export class View3D {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly haze = new THREE.Fog(0xffffff, 1, 100);
  private readonly root = new THREE.Group();
  private readonly agentsRoot = new THREE.Group();
  private readonly obstaclesRoot = new THREE.Group();
  private readonly overlay = new THREE.Group();
  private readonly agents = new Map<string, AgentView>();
  private readonly lidar: THREE.LineSegments;
  private readonly wind: THREE.ArrowHelper;
  private mapKey = "";
  private agentKey = "";
  private obstacleKey = "";
  private overlayKey = "";
  private scanRef: unknown = null;
  private framed = false;

  constructor(canvas: HTMLCanvasElement) {
    // preserveDrawingBuffer 让「导出 PNG」在任意时刻都能读到画面。
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(10, 0.6, 6.2);
    this.scene.fog = this.haze;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb5c2bd, 2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7);
    sun.position.set(3, 18, 15);
    sun.target.position.set(10, 0, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.04;
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 50 });
    this.scene.add(sun.target);
    this.scene.add(sun, this.root, this.agentsRoot, this.obstaclesRoot, this.overlay);

    this.lidar = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x2f6fde, transparent: true, opacity: 0.4 }),
    );
    this.lidar.frustumCulled = false;
    this.wind = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0x8d949d, 0.5, 0.3);
    this.scene.add(this.lidar, this.wind);
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.camera.aspect = width / height;
    if (!this.framed) {
      // 画面越窄就退得越远，保证整张地图都在视野内；之后视角交给用户。
      this.framed = true;
      const back = Math.max(1, 1.36 / this.camera.aspect);
      this.camera.position.set(10, 0.6 + 20.5 * back, 6.2 + 17 * back);
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  render(snap: EngineSnapshot, theme: CanvasTheme = "light"): void {
    this.syncMap(snap, theme);
    this.syncAgents(snap, theme);
    this.syncObstacles(snap, theme);
    this.syncOverlay(snap, theme);
    this.controls.update();
    // 雾随相机距离走，只淡化远处的网格，地图本身始终清晰。
    const far = this.camera.position.distanceTo(this.controls.target);
    this.haze.color.setHex(THEMES[theme].clear);
    this.haze.near = far * 1.15;
    this.haze.far = far * 2.1;
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.controls.dispose();
    this.wind.dispose();
    disposeTree(this.scene);
    this.agents.clear();
    this.renderer.dispose();
  }

  /** 地图 y 轴朝北，对应三维的 -z；直接令 z = y 会得到左右镜像的场景。 */
  private place(snap: EngineSnapshot, x: number, y: number, h: number): THREE.Vector3 {
    return new THREE.Vector3(x - snap.grid.origin.x, h, worldHeight(snap.grid) - (y - snap.grid.origin.y));
  }

  private altitude(snap: EngineSnapshot, agent: SimAgent): number {
    return snap.mode === "uav" ? agent.altitude * ALTITUDE_SCALE : 0.12;
  }

  private label(text: string, theme: CanvasTheme): THREE.Sprite {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const font = '600 38px Barlow, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.font = font;
    canvas.width = Math.ceil(ctx.measureText(text).width) + 36;
    canvas.height = 62;
    ctx.font = font;
    ctx.fillStyle = THEMES[theme].labelBg;
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, 12);
    ctx.fill();
    ctx.fillStyle = THEMES[theme].label;
    ctx.textBaseline = "middle";
    ctx.fillText(text, 18, 33);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, transparent: true }));
    sprite.scale.set((canvas.width / canvas.height) * 0.5, 0.5, 1);
    sprite.renderOrder = 10;
    return sprite;
  }

  /** 只生成外露的面。逐格放立方体会留下内部面，半透明时叠成条纹。 */
  private blocks(snap: EngineSnapshot, match: (v: number) => boolean, heightAt: (cell: number) => number): { faces: THREE.BufferGeometry; outline: THREE.BufferGeometry } {
    const g = snap.grid;
    const on = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < g.width && cy < g.height && match(g.data[cy * g.width + cx]);
    const top = (cx: number, cy: number) => (on(cx, cy) ? heightAt(cy * g.width + cx) : 0);
    const faces: number[] = [];
    const normals: number[] = [];
    const lines: number[] = [];
    const quad = (a: number[], b: number[], c: number[], d: number[], n: number[]) => {
      faces.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let i = 0; i < 6; i++) normals.push(...n);
    };
    for (let cy = 0; cy < g.height; cy++) {
      for (let cx = 0; cx < g.width; cx++) {
        if (!on(cx, cy)) continue;
        const height = top(cx, cy);
        const x0 = cx * g.resolution;
        const x1 = x0 + g.resolution;
        const z1 = (g.height - cy) * g.resolution;
        const z0 = z1 - g.resolution;
        quad([x0, height, z1], [x1, height, z1], [x1, height, z0], [x0, height, z0], [0, 1, 0]);
        const side = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number) => {
          quad([ax, 0, az], [bx, 0, bz], [bx, height, bz], [ax, height, az], [nx, 0, nz]);
          lines.push(ax, height, az, bx, height, bz);
        };
        if (top(cx, cy - 1) < height) side(x0, z1, x1, z1, 0, 1);
        if (top(cx, cy + 1) < height) side(x1, z0, x0, z0, 0, -1);
        if (top(cx - 1, cy) < height) side(x0, z0, x0, z1, -1, 0);
        if (top(cx + 1, cy) < height) side(x1, z1, x1, z0, 1, 0);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(faces, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    const outline = new THREE.BufferGeometry();
    outline.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
    return { faces: geometry, outline };
  }

  /** 高低错落只为观感，规划始终按栅格占用判断。外圈边界压低，不挡视线。 */
  private buildingHeights(snap: EngineSnapshot): (cell: number) => number {
    const g = snap.grid;
    const heights = new Float32Array(g.data.length);
    const edge = (c: number) => isPerimeter(g, c % g.width, Math.floor(c / g.width));
    const base = snap.mode === "uav" ? UAV_OBSTACLE_HEIGHT : UGV_OBSTACLE_HEIGHT;
    let index = 0;
    for (let seed = 0; seed < g.data.length; seed++) {
      if (g.data[seed] < 50 || heights[seed] > 0) continue;
      if (edge(seed)) {
        heights[seed] = BOUNDARY_HEIGHT;
        continue;
      }
      const height = base + ((index++ * 0.618) % 1) * 0.7;
      const stack = [seed];
      heights[seed] = height;
      while (stack.length > 0) {
        const c = stack.pop()!;
        for (const n of [c - 1, c + 1, c - g.width, c + g.width]) {
          if (g.data[n] < 50 || heights[n] > 0 || edge(n)) continue;
          heights[n] = height;
          stack.push(n);
        }
      }
    }
    return (cell) => heights[cell];
  }

  private syncMap(snap: EngineSnapshot, theme: CanvasTheme): void {
    let hash = 2166136261;
    for (let i = 0; i < snap.grid.data.length; i++) hash = Math.imul(hash ^ (snap.grid.data[i] + 128), 16777619);
    const zones = snap.noFlyZones.map((z) => `${z.id}:${z.x}:${z.y}:${z.width}:${z.height}:${z.ceilingM}`).join("|");
    const key = `${theme}:${snap.scenarioId}:${snap.mode}:${snap.exploration}:${hash}:${zones}`;
    if (key === this.mapKey) return;
    this.mapKey = key;
    disposeTree(this.root);

    const t = THEMES[theme];
    const ww = worldWidth(snap.grid);
    const wh = worldHeight(snap.grid);
    const uav = snap.mode === "uav";
    this.renderer.setClearColor(t.clear, 1);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), new THREE.MeshStandardMaterial({ color: t.floor, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(ww / 2, -0.01, wh / 2);
    floor.receiveShadow = true;
    // 长线穿过相机身后时会被裁掉，所以每 4 m 断成一段。
    const points: number[] = [];
    for (let a = -50; a <= 50; a += 2) {
      for (let b = -50; b < 50; b += 4) points.push(a, 0, b, a, 0, b + 4, b, 0, a, b + 4, 0, a);
    }
    const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: t.grid }));
    lines.geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    lines.position.set(ww / 2, -0.03, wh / 2);
    this.root.add(floor, lines);

    // 规划把建筑视为所有高度层都不可穿越，所以画到最高航层之上，半透明以免挡住航迹。
    const walls = this.blocks(snap, (v) => v >= 50, this.buildingHeights(snap));
    const solid = new THREE.Mesh(walls.faces, new THREE.MeshStandardMaterial({ color: t.obstacle, roughness: 0.9, transparent: uav, opacity: uav ? 0.55 : 1 }));
    solid.castShadow = !uav;
    solid.receiveShadow = !uav;
    this.root.add(solid, new THREE.LineSegments(walls.outline, new THREE.LineBasicMaterial({ color: t.edge, transparent: true, opacity: uav ? 0.8 : 0.55 })));
    if (snap.exploration) {
      const fog = this.blocks(snap, (v) => v < 0, () => 0.08);
      fog.outline.dispose();
      this.root.add(new THREE.Mesh(fog.faces, new THREE.MeshStandardMaterial({ color: t.fog, transparent: true, opacity: 0.85 })));
    }

    for (const zone of snap.noFlyZones) {
      const height = uav ? Math.max(0.2, zone.ceilingM * ALTITUDE_SCALE) : 0.35;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(zone.width, height, zone.height),
        new THREE.MeshStandardMaterial({ color: t.nofly, transparent: true, opacity: 0.3, depthWrite: false }),
      );
      const cx = zone.x + zone.width / 2;
      const cy = zone.y + zone.height / 2;
      mesh.position.copy(this.place(snap, cx, cy, height / 2));
      const tag = this.label(`禁飞 ≤${zone.ceilingM.toFixed(0)} m`, theme);
      tag.position.copy(this.place(snap, cx, cy, height + 0.35));
      this.root.add(mesh, tag);
    }

    if (uav) {
      for (const alt of UAV_ALTITUDE_LAYERS) {
        const y = alt * ALTITUDE_SCALE;
        const layer = new THREE.Mesh(
          new THREE.PlaneGeometry(ww, wh),
          new THREE.MeshBasicMaterial({ color: t.path, transparent: true, opacity: 0.025, side: THREE.DoubleSide, depthWrite: false }),
        );
        layer.rotation.x = -Math.PI / 2;
        layer.position.set(ww / 2, y, wh / 2);
        const tag = this.label(`${alt} m`, theme);
        tag.position.set(-0.9, y, 0);
        this.root.add(layer, tag);
      }
    }
  }

  private syncAgents(snap: EngineSnapshot, theme: CanvasTheme): void {
    const key = `${theme}:${snap.mode}:${snap.agents.map((a) => `${a.id}:${a.color}:${a.altitude}`).join("|")}`;
    if (key !== this.agentKey) {
      this.agentKey = key;
      disposeTree(this.agentsRoot);
      this.agents.clear();
      for (const agent of snap.agents) this.agents.set(agent.id, this.createAgent(snap, agent, theme));
    }
    for (const agent of snap.agents) {
      const view = this.agents.get(agent.id);
      if (!view) continue;
      const h = this.altitude(snap, agent);
      view.group.position.copy(this.place(snap, agent.pose.x, agent.pose.y, h));
      view.body.rotation.y = agent.pose.theta;
      view.goal.position.copy(this.place(snap, agent.goal.x, agent.goal.y, h));
      if (view.pathRef !== agent.path) {
        view.pathRef = agent.path;
        this.setTube(view.path, agent.path.map((p) => this.place(snap, p.x, p.y, Math.max(h, 0.05))));
      }
      const last = agent.trail[agent.trail.length - 1];
      const trailKey = `${agent.trail.length}:${last?.x}:${last?.y}`;
      if (view.trailKey !== trailKey) {
        view.trailKey = trailKey;
        this.setLine(view.trail, agent.trail.map((p) => this.place(snap, p.x, p.y, h - 0.02)));
      }
    }
  }

  /** WebGL 线条恒为 1 像素，执行轨迹改用细管。先加密再取样条，折线拐角不会外凸。 */
  private setTube(mesh: THREE.Mesh, points: THREE.Vector3[]): void {
    mesh.geometry.dispose();
    const dense: THREE.Vector3[] = [];
    for (const p of points) {
      const last = dense[dense.length - 1];
      if (!last) {
        dense.push(p);
        continue;
      }
      const gap = last.distanceTo(p);
      if (gap < 0.02) continue;
      const parts = Math.ceil(gap / 0.15);
      for (let i = 1; i <= parts; i++) dense.push(last.clone().lerp(p, i / parts));
    }
    mesh.visible = dense.length > 1;
    mesh.geometry = mesh.visible ? new THREE.TubeGeometry(new THREE.CatmullRomCurve3(dense), dense.length * 2, 0.045, 6) : new THREE.BufferGeometry();
  }

  private setLine(line: THREE.Line, points: THREE.Vector3[]): void {
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints(points);
    line.visible = points.length > 1;
  }

  private createAgent(snap: EngineSnapshot, agent: SimAgent, theme: CanvasTheme): AgentView {
    const uav = snap.mode === "uav";
    const group = new THREE.Group();
    const color = snap.multiAgent ? new THREE.Color(agent.color) : new THREE.Color(THEMES[theme].path);
    const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: 0.7 });
    const body = new THREE.Group();
    const part = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      body.add(mesh);
      return mesh;
    };
    if (uav) {
      part(new THREE.BoxGeometry(0.34, 0.12, 0.2), paint, 0.02, 0, 0);
      for (const turn of [Math.PI / 4, -Math.PI / 4]) part(new THREE.BoxGeometry(0.72, 0.04, 0.05), dark, 0, 0.02, 0).rotation.y = turn;
      for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) part(new THREE.CylinderGeometry(0.17, 0.17, 0.02, 24), paint, x * 0.255, 0.07, z * 0.255);
    } else {
      part(new THREE.BoxGeometry(0.5, 0.16, 0.34), paint, 0, 0.06, 0);
      part(new THREE.CylinderGeometry(0.08, 0.08, 0.09, 20), dark, 0.08, 0.18, 0);
      for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) part(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 16), dark, x * 0.16, -0.03, z * 0.19).rotation.x = Math.PI / 2;
    }
    const tag = this.label(uav ? `${agent.id} · ${agent.altitude.toFixed(0)} m` : agent.id, theme);
    tag.position.y = 0.55;
    group.add(body, tag);
    const path = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color }));
    const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: THEMES[theme].trail }));
    path.frustumCulled = false;
    trail.frustumCulled = false;
    const goal = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), new THREE.MeshStandardMaterial({ color }));
    this.agentsRoot.add(group, path, trail, goal);
    return { group, body, path, trail, goal, pathRef: null, trailKey: "" };
  }

  private syncObstacles(snap: EngineSnapshot, theme: CanvasTheme): void {
    const key = `${theme}:${snap.mode}:${snap.obstacles.map((o) => `${o.id}:${o.radius}`).join("|")}`;
    const uav = snap.mode === "uav";
    const height = uav ? UAV_OBSTACLE_HEIGHT : 0.7;
    if (key !== this.obstacleKey) {
      this.obstacleKey = key;
      disposeTree(this.obstaclesRoot);
      for (const o of snap.obstacles) {
        this.obstaclesRoot.add(
          new THREE.Mesh(
            new THREE.CylinderGeometry(o.radius, o.radius, height, 20),
            new THREE.MeshStandardMaterial({ color: THEMES[theme].moving, transparent: uav, opacity: uav ? 0.5 : 1 }),
          ),
        );
      }
    }
    for (const mesh of this.obstaclesRoot.children) mesh.castShadow = !uav;
    snap.obstacles.forEach((o, i) => this.obstaclesRoot.children[i]?.position.copy(this.place(snap, o.x, o.y, height / 2)));
  }

  private syncOverlay(snap: EngineSnapshot, theme: CanvasTheme): void {
    const key = `${theme}:${snap.scenarioId}:${snap.multiAgent}:${snap.start.x}:${snap.start.y}:${snap.goal.x}:${snap.goal.y}`;
    if (key !== this.overlayKey) {
      this.overlayKey = key;
      disposeTree(this.overlay);
      if (!snap.multiAgent) {
        for (const [text, p, color] of [["起点", snap.start, THEMES[theme].ink], ["终点", snap.goal, THEMES[theme].path]] as const) {
          const disk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 24), new THREE.MeshStandardMaterial({ color }));
          disk.position.copy(this.place(snap, p.x, p.y, 0.03));
          const tag = this.label(text, theme);
          tag.position.copy(this.place(snap, p.x, p.y, 0.45));
          this.overlay.add(disk, tag);
        }
      }
    }

    const scan = snap.lidarScan;
    this.lidar.visible = Boolean(scan) && snap.agents.length > 0;
    if (scan && snap.agents[0] && scan !== this.scanRef) {
      this.scanRef = scan;
      const h = this.altitude(snap, snap.agents[0]);
      const points: THREE.Vector3[] = [];
      for (let i = 0; i < scan.rays.length; i += 4) {
        points.push(this.place(snap, scan.origin.x, scan.origin.y, h), this.place(snap, scan.rays[i].x, scan.rays[i].y, h));
      }
      this.lidar.geometry.dispose();
      this.lidar.geometry = new THREE.BufferGeometry().setFromPoints(points);
    }

    this.wind.visible = snap.mode === "uav" && snap.wind.speed > 0;
    if (this.wind.visible) {
      const rad = (snap.wind.directionDeg * Math.PI) / 180;
      this.wind.position.set(worldWidth(snap.grid) - 2, 4.3, 1.5);
      this.wind.setDirection(new THREE.Vector3(Math.cos(rad), 0, -Math.sin(rad)));
      this.wind.setLength(0.8 + snap.wind.speed * 0.6, 0.5, 0.3);
    }
  }
}
