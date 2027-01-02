import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { cellToWorld, worldHeight, worldWidth } from "../core/grid";
import { UAV_ALTITUDE_LAYERS } from "../core/uav";
import type { EngineSnapshot, SimAgent } from "../sim/engine";
import type { CanvasTheme } from "./canvas2d";

interface Theme3D {
  clear: number;
  floor: number;
  obstacle: number;
  fog: number;
  grid: number;
  label: string;
  labelBg: string;
  trail: number;
}

const THEMES: Record<CanvasTheme, Theme3D> = {
  light: { clear: 0xe8eef6, floor: 0xf8fafc, obstacle: 0x475569, fog: 0xb6c3d4, grid: 0xcbd5e1, label: "#0f172a", labelBg: "rgba(255,255,255,0.86)", trail: 0x64748b },
  dark: { clear: 0x070b14, floor: 0x0f1a2e, obstacle: 0x64748b, fog: 0x334155, grid: 0x24344f, label: "#e2e8f0", labelBg: "rgba(15,23,42,0.86)", trail: 0x94a3b8 },
};

/** 三维视图中 10 m 高度对应 1 个单位，避免 35 m 高度层远高于 20 m 宽的地图。 */
const ALTITUDE_SCALE = 0.1;
const UAV_OBSTACLE_HEIGHT = 3.8;
const UGV_OBSTACLE_HEIGHT = 0.7;

interface AgentView {
  group: THREE.Group;
  body: THREE.Mesh;
  path: THREE.Line;
  trail: THREE.Line;
  goal: THREE.Mesh;
  pathRef: unknown;
  trailKey: string;
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    if (node instanceof THREE.InstancedMesh) node.dispose();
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

  constructor(canvas: HTMLCanvasElement) {
    // preserveDrawingBuffer 让「导出 PNG」在任意时刻都能读到画面。
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    this.camera.position.set(10, 14, 20);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(10, 0, 6);
    this.scene.add(new THREE.AmbientLight(0xbfd0e6, 1.3));
    const sun = new THREE.DirectionalLight(0xffffff, 1.9);
    sun.position.set(8, 16, 10);
    this.scene.add(sun, this.root, this.agentsRoot, this.obstaclesRoot, this.overlay);

    this.lidar = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x0ea5e9, transparent: true, opacity: 0.35 }),
    );
    this.lidar.frustumCulled = false;
    this.wind = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0x2563eb, 0.5, 0.3);
    this.scene.add(this.lidar, this.wind);
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  render(snap: EngineSnapshot, theme: CanvasTheme = "light"): void {
    this.syncMap(snap, theme);
    this.syncAgents(snap, theme);
    this.syncObstacles(snap);
    this.syncOverlay(snap, theme);
    this.controls.update();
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
    const font = "600 40px system-ui, sans-serif";
    ctx.font = font;
    canvas.width = Math.ceil(ctx.measureText(text).width) + 36;
    canvas.height = 62;
    ctx.font = font;
    ctx.fillStyle = THEMES[theme].labelBg;
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, 16);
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

  private cells(snap: EngineSnapshot, match: (v: number) => boolean, height: number, material: THREE.Material): THREE.InstancedMesh {
    const g = snap.grid;
    const spots: THREE.Vector3[] = [];
    for (let cy = 0; cy < g.height; cy++) {
      for (let cx = 0; cx < g.width; cx++) {
        if (!match(g.data[cy * g.width + cx])) continue;
        const w = cellToWorld(g, cx, cy);
        spots.push(this.place(snap, w.x, w.y, height / 2));
      }
    }
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(g.resolution, height, g.resolution), material, spots.length);
    const m = new THREE.Matrix4();
    spots.forEach((p, i) => mesh.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
    return mesh;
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
    const lines = new THREE.GridHelper(24, 24, t.grid, t.grid);
    lines.position.set(ww / 2, -0.03, wh / 2);
    this.root.add(floor, lines);

    // 规划把建筑视为所有高度层都不可穿越，所以画到最高航层之上，半透明以免挡住航迹。
    const solid = new THREE.MeshStandardMaterial({ color: t.obstacle, roughness: 0.6, transparent: uav, opacity: uav ? 0.34 : 1, depthWrite: !uav });
    this.root.add(this.cells(snap, (v) => v >= 50, uav ? UAV_OBSTACLE_HEIGHT : UGV_OBSTACLE_HEIGHT, solid));
    if (snap.exploration) {
      this.root.add(this.cells(snap, (v) => v < 0, 0.1, new THREE.MeshStandardMaterial({ color: t.fog, transparent: true, opacity: 0.8 })));
    }

    for (const zone of snap.noFlyZones) {
      const height = uav ? Math.max(0.2, zone.ceilingM * ALTITUDE_SCALE) : 0.35;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(zone.width, height, zone.height),
        new THREE.MeshStandardMaterial({ color: 0xe11d48, transparent: true, opacity: 0.26, depthWrite: false }),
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
          new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false }),
        );
        layer.rotation.x = -Math.PI / 2;
        layer.position.set(ww / 2, y, wh / 2);
        const tag = this.label(`${alt} m`, theme);
        tag.position.set(-0.7, y, wh);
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
        this.setLine(view.path, agent.path.map((p) => this.place(snap, p.x, p.y, h)));
      }
      const last = agent.trail[agent.trail.length - 1];
      const trailKey = `${agent.trail.length}:${last?.x}:${last?.y}`;
      if (view.trailKey !== trailKey) {
        view.trailKey = trailKey;
        this.setLine(view.trail, agent.trail.map((p) => this.place(snap, p.x, p.y, h - 0.02)));
      }
    }
  }

  private setLine(line: THREE.Line, points: THREE.Vector3[]): void {
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints(points);
    line.visible = points.length > 1;
  }

  private createAgent(snap: EngineSnapshot, agent: SimAgent, theme: CanvasTheme): AgentView {
    const uav = snap.mode === "uav";
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      uav ? new THREE.OctahedronGeometry(0.24) : new THREE.BoxGeometry(0.44, 0.2, 0.3),
      new THREE.MeshStandardMaterial({ color: agent.color }),
    );
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.24, 10), new THREE.MeshStandardMaterial({ color: 0xf97316 }));
    nose.rotation.z = -Math.PI / 2;
    nose.position.x = 0.32;
    body.add(nose);
    const tag = this.label(uav ? `${agent.id} ${agent.altitude.toFixed(0)} m` : agent.id, theme);
    tag.position.y = 0.55;
    group.add(body, tag);
    const color = !snap.multiAgent ? 0x059669 : agent.color;
    const path = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color }));
    const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: THEMES[theme].trail }));
    path.frustumCulled = false;
    trail.frustumCulled = false;
    const goal = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), new THREE.MeshStandardMaterial({ color: 0xd97706 }));
    this.agentsRoot.add(group, path, trail, goal);
    return { group, body, path, trail, goal, pathRef: null, trailKey: "" };
  }

  private syncObstacles(snap: EngineSnapshot): void {
    const key = `${snap.mode}:${snap.obstacles.map((o) => `${o.id}:${o.radius}`).join("|")}`;
    const uav = snap.mode === "uav";
    const height = uav ? UAV_OBSTACLE_HEIGHT : 0.7;
    if (key !== this.obstacleKey) {
      this.obstacleKey = key;
      disposeTree(this.obstaclesRoot);
      for (const o of snap.obstacles) {
        this.obstaclesRoot.add(
          new THREE.Mesh(
            new THREE.CylinderGeometry(o.radius, o.radius, height, 20),
            new THREE.MeshStandardMaterial({ color: 0xd97706, transparent: uav, opacity: uav ? 0.55 : 1 }),
          ),
        );
      }
    }
    snap.obstacles.forEach((o, i) => this.obstaclesRoot.children[i]?.position.copy(this.place(snap, o.x, o.y, height / 2)));
  }

  private syncOverlay(snap: EngineSnapshot, theme: CanvasTheme): void {
    const key = `${theme}:${snap.scenarioId}:${snap.multiAgent}:${snap.start.x}:${snap.start.y}:${snap.goal.x}:${snap.goal.y}`;
    if (key !== this.overlayKey) {
      this.overlayKey = key;
      disposeTree(this.overlay);
      if (!snap.multiAgent) {
        for (const [text, p, color] of [["起点", snap.start, 0x059669], ["终点", snap.goal, 0xd97706]] as const) {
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
