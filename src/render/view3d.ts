import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { cellToWorld, isOccupiedCell, worldHeight, worldWidth } from "../core/grid";
import type { EngineSnapshot } from "../sim/engine";

export class View3D {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly root = new THREE.Group();
  private readonly dynamic = new THREE.Group();
  private mapKey = "";

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0xe8eef6, 1);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    this.camera.position.set(10, 14, 18);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(10, 0, 6);
    this.scene.add(new THREE.AmbientLight(0x9fb4d0, 0.7));
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(8, 16, 6);
    this.scene.add(dir);
    this.scene.add(this.root);
    this.scene.add(this.dynamic);
    const grid = new THREE.GridHelper(24, 24, 0x94a3b8, 0xcbd5e1);
    grid.position.set(10, 0, 6);
    this.scene.add(grid);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  render(snap: EngineSnapshot): void {
    this.rebuildMap(snap);
    this.rebuildDynamic(snap);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.controls.dispose();
    this.renderer.dispose();
  }

  private rebuildMap(snap: EngineSnapshot): void {
    let hash = 2166136261;
    for (let i = 0; i < snap.grid.data.length; i++) {
      hash ^= snap.grid.data[i] + 128;
      hash = Math.imul(hash, 16777619);
    }
    const zoneKey = snap.noFlyZones.map((z) => `${z.id}:${z.ceilingM}`).join("|");
    const key = `${snap.scenarioId}:${snap.mode}:${hash}:${zoneKey}`;
    if (key === this.mapKey) return;
    this.mapKey = key;
    this.clearGroup(this.root);
    const ww = worldWidth(snap.grid);
    const wh = worldHeight(snap.grid);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ww, wh),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(ww / 2, 0, wh / 2);
    this.root.add(floor);

    const boxGeo = new THREE.BoxGeometry(snap.grid.resolution * 0.96, 1, snap.grid.resolution * 0.96);
    const mat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55 });
    for (let cy = 0; cy < snap.grid.height; cy++) {
      for (let cx = 0; cx < snap.grid.width; cx++) {
        const value = snap.grid.data[cy * snap.grid.width + cx];
        if (snap.exploration && value < 0) continue;
        if (!isOccupiedCell(snap.grid, cx, cy) || value < 50) continue;
        const w = cellToWorld(snap.grid, cx, cy);
        const mesh = new THREE.Mesh(boxGeo, mat);
        const h = snap.mode === "uav" ? 1.15 : 0.7;
        mesh.scale.y = h;
        mesh.position.set(w.x, h / 2, w.y);
        this.root.add(mesh);
      }
    }

    for (const zone of snap.noFlyZones) {
      const height = snap.mode === "uav" ? Math.max(0.4, zone.ceilingM / 10) : 0.35;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(zone.width, height, zone.height),
        new THREE.MeshStandardMaterial({ color: 0xe11d48, transparent: true, opacity: 0.22 }),
      );
      mesh.position.set(zone.x + zone.width / 2, height / 2, zone.y + zone.height / 2);
      this.root.add(mesh);
    }

    if (snap.mode === "uav") {
      for (const alt of [15, 25, 35]) {
        const y = alt / 10;
        const layer = new THREE.Mesh(
          new THREE.PlaneGeometry(ww, wh),
          new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.06, side: THREE.DoubleSide }),
        );
        layer.rotation.x = -Math.PI / 2;
        layer.position.set(ww / 2, y, wh / 2);
        this.root.add(layer);
      }
    }
  }

  private rebuildDynamic(snap: EngineSnapshot): void {
    this.clearGroup(this.dynamic);
    for (const agent of snap.agents) {
      const body = new THREE.Mesh(
        snap.mode === "uav" ? new THREE.OctahedronGeometry(0.22) : new THREE.BoxGeometry(0.36, 0.16, 0.24),
        new THREE.MeshStandardMaterial({ color: agent.color }),
      );
      const visualAlt = snap.mode === "uav" ? agent.altitude / 10 : agent.altitude;
      body.position.set(agent.pose.x, visualAlt, agent.pose.y);
      body.rotation.y = -agent.pose.theta;
      this.dynamic.add(body);

      if (agent.path.length > 1) {
        const pts = agent.path.map((p) => new THREE.Vector3(p.x, visualAlt, p.y));
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: agent.color }));
        this.dynamic.add(line);
      }

      const goal = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 12, 12),
        new THREE.MeshStandardMaterial({ color: 0xf97316 }),
      );
      goal.position.set(agent.goal.x, visualAlt, agent.goal.y);
      this.dynamic.add(goal);
    }

    for (const o of snap.obstacles) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(o.radius, 16, 16),
        new THREE.MeshStandardMaterial({ color: 0xd97706 }),
      );
      mesh.position.set(o.x, snap.mode === "uav" ? 0.8 : 0.3, o.y);
      this.dynamic.add(mesh);
    }
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose();
        const mat = child.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    }
  }
}
