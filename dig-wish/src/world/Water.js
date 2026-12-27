import * as THREE from '../../lib/three.module.min.js';
import { waterTexture } from '../render/Materials.js';

export const WATER_Y = -0.62;

export class Water {
  constructor(scene) {
    this.time = 0;
    const geo = new THREE.PlaneGeometry(1400, 1400, 48, 48);
    geo.rotateX(-Math.PI / 2);

    this.mat = new THREE.MeshLambertMaterial({ color: 0x12c8e8 });
    this.mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.uTime = { value: 0 };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
uniform float uTime;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed.y += sin(transformed.x * 0.085 + uTime * 1.15) * 0.16
              + sin(transformed.z * 0.061 - uTime * 0.85) * 0.13
              + sin((transformed.x + transformed.z) * 0.032 + uTime * 0.55) * 0.09;`);
    };

    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.position.y = WATER_Y;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);
  }

  setZone(z) {
    // текстуры кэшируются в Materials — не удаляем
    this.tex = waterTexture(z.water, z.waterDeep);
    this.mat.map = this.tex;
    this.mat.color.setHex(0xffffff);
    this.mat.needsUpdate = true;
  }

  update(dt, camera) {
    this.time += dt;
    if (this.uTime) this.uTime.value = this.time;
    if (this.tex) {
      this.tex.offset.x = this.time * 0.006;
      this.tex.offset.y = this.time * 0.004;
    }
    this.mesh.position.x = Math.round(camera.position.x / 40) * 40;
    this.mesh.position.z = Math.round(camera.position.z / 40) * 40;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
