import * as THREE from '../../lib/three.module.min.js';
import { buildPodium } from '../world/Tools.js';
import { disposeObject } from '../render/Build.js';
import { ITEM_BY_ID } from '../data/items.js';
import { PODIUMS } from '../data/plot.js';
import { itemValue } from '../core/Loot.js';

/** Витрина на участке: подиумы и выставленные находки */
export class Display {
  constructor(scene, models) {
    this.scene = scene;
    this.models = models;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.slots = [];       // {x,y,z, podium, mesh, entry}
    this.golden = false;
  }

  build(spots, unlockedCount, golden) {
    this.clear();
    this.golden = golden;
    const n = Math.min(spots.length, unlockedCount);
    for (let i = 0; i < n; i++) {
      const s = spots[i];
      const p = buildPodium(golden ? 0xa5801a : 0x6b4324, golden ? 0xffd84a : 0xd2a45c);
      p.position.set(s.x, s.y, s.z);
      this.group.add(p);
      this.slots.push({ x: s.x, y: s.y + 0.6, z: s.z, podium: p, mesh: null, entry: null, i });
    }
  }

  place(index, entry) {
    const s = this.slots[index];
    if (!s || s.mesh) return false;
    const info = ITEM_BY_ID[entry.id];
    const scale = info ? info.scale : 1;
    const m = this.models.make(entry.id, scale);
    const bb = this.models.boundsOf(entry.id);
    const size = new THREE.Vector3(); bb.getSize(size);
    const center = new THREE.Vector3(); bb.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z) * scale || 1;
    const norm = 1.75 / maxDim;
    m.scale.setScalar(scale * norm);
    const lift = (size.y * scale * norm) / 2 - center.y * scale * norm;
    m.position.set(s.x, s.y + lift * 0.6 + 0.2, s.z);
    m.castShadow = true;
    this.group.add(m);
    s.mesh = m;
    s.entry = entry;
    s.spin = Math.random() * 6.28;
    s.baseY = m.position.y;
    return true;
  }

  take(index) {
    const s = this.slots[index];
    if (!s || !s.mesh) return null;
    this.group.remove(s.mesh);
    s.mesh = null;
    const e = s.entry;
    s.entry = null;
    return e;
  }

  occupiedSpots(bonuses) {
    const out = [];
    for (const s of this.slots) {
      if (s.entry) out.push({ x: s.x, y: s.y, z: s.z, value: itemValue(s.entry, bonuses), i: s.i });
    }
    return out;
  }

  update(dt) {
    for (const s of this.slots) {
      if (!s.mesh) continue;
      s.spin += dt * 0.5;
      s.mesh.rotation.y = s.spin;
      s.mesh.position.y = s.baseY + Math.sin(s.spin * 1.4) * 0.06;
    }
  }

  clear() {
    for (const s of this.slots) {
      if (s.mesh) this.group.remove(s.mesh);
      this.group.remove(s.podium);
      disposeObject(s.podium);
    }
    this.slots.length = 0;
  }

  dispose() {
    this.clear();
    this.scene.remove(this.group);
  }
}

export function podiumCount(level) {
  return PODIUMS[Math.min(PODIUMS.length - 1, level)].count;
}
