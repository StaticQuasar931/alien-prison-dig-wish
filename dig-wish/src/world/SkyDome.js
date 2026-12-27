import * as THREE from '../../lib/three.module.min.js';
import { Builder, mergeParts, trs, G } from '../render/Build.js';

/** Сколько облаков на кольце вокруг игрока */
const CLOUD_N = 16;
/** Угловая скорость «ветра», рад/с. Полный оборот — примерно 17 минут */
const CLOUD_SPIN = 0.0062;

const VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = `
uniform vec3 topColor;
uniform vec3 botColor;
uniform vec3 sunColor;
uniform vec3 sunDir;
varying vec3 vDir;
void main() {
  float h = clamp(vDir.y * 1.15 + 0.12, 0.0, 1.0);
  vec3 c = mix(botColor, topColor, pow(h, 0.72));
  float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
  c += sunColor * pow(s, 26.0) * 0.75;
  c += sunColor * pow(s, 3.0) * 0.10;
  gl_FragColor = vec4(c, 1.0);
}`;

export class SkyDome {
  constructor(scene) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color(0x39b7ee) },
        botColor: { value: new THREE.Color(0xc4eefb) },
        sunColor: { value: new THREE.Color(0xfff6d8) },
        sunDir: { value: new THREE.Vector3(38, 62, 26).normalize() },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    scene.add(this.mesh);

    this.clouds = new THREE.Group();
    scene.add(this.clouds);
    this._makeClouds();
  }

  /**
   * ОБЛАКА — ОДИН МЕШ НА ВСЁ НЕБО.
   *
   * Было четырнадцать спрайтов. Спрайты в three.js не пакуются: каждый — свой
   * вызов отрисовки со своими униформами, то есть четырнадцать вызовов на
   * декорацию, которую игрок видит краем глаза. Здесь они слиты в одну
   * геометрию: кварты стоят кольцом и РАЗВЁРНУТЫ ЛИЦОМ В ЦЕНТР кольца, а центр
   * едет за камерой — значит, смотрят они практически на неё. Отклонение по
   * вертикали (камера на высоте ~10, облака на 60…115 при радиусе 200) даёт
   * косинус 0.98, то есть сжатие в два процента. Незаметно.
   *
   * Движение — поворот всей группы. Это ОДНА матрица на кадр вместо шестнадцати
   * пересчитанных позиций, никакого «перескока» при зацикливании и никакой
   * возни с выходом за границы: кольцо замкнуто по определению.
   *
   * Разнообразие даёт атлас 2×2: четыре разных облака вместо одного на всех.
   */
  _makeClouds() {
    const S = 128;
    const c = document.createElement('canvas');
    c.width = c.height = S * 2;
    const g = c.getContext('2d');
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let cell = 0; cell < 4; cell++) {
      const ox = (cell % 2) * S, oy = ((cell / 2) | 0) * S;
      // клубы рисуем от плотного низа к рыхлому верху — так пятно читается
      // облаком, а не кляксой
      for (let i = 0; i < 11; i++) {
        const k = i / 10;
        const x = ox + 22 + rnd() * 84;
        const y = oy + 78 - k * 26 - rnd() * 14;
        const r = (10 + rnd() * 17) * (1.15 - k * 0.35);
        g.fillStyle = `rgba(255,255,255,${(0.94 - k * 0.22).toFixed(3)})`;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;

    const b = new Builder();
    for (let i = 0; i < CLOUD_N; i++) {
      const cell = i & 3;
      const u0 = (cell % 2) * 0.5, v0 = 0.5 - ((cell / 2) | 0) * 0.5;
      // поля в полпикселя: без них соседняя ячейка атласа подмешивается по краю
      b.setUV([u0 + 0.004, v0 + 0.004, u0 + 0.496, v0 + 0.496]);
      const a = (i / CLOUD_N) * Math.PI * 2 + rnd() * 0.34;
      const d = 175 + rnd() * 95;
      const y = 58 + rnd() * 58;
      const h = 42 + rnd() * 56;
      // разворот лицом в центр кольца: +Z кварты должен смотреть внутрь
      b.add(G.plane(), trs(Math.cos(a) * d, y, Math.sin(a) * d, 0, -a - Math.PI / 2, 0,
        h * 1.7, h, 1), 0xffffff);
    }
    b.setUV(null);
    this.cloudGeo = mergeParts([...b.groups.values()][0]);
    this.cloudMat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, fog: false, opacity: 0.9,
    });
    const mesh = new THREE.Mesh(this.cloudGeo, this.cloudMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -900;
    this.clouds.add(mesh);
  }

  setZone(z) {
    this.mat.uniforms.topColor.value.setHex(z.skyTop);
    this.mat.uniforms.botColor.value.setHex(z.skyBot);
    this.mat.uniforms.sunColor.value.setHex(z.sun);
    const dark = z.id === 8;
    this.clouds.visible = !dark;
    this.cloudMat.opacity = z.id === 5 ? 0.55 : 0.9;
    // на закатном и вулканическом небе белые облака выглядят вырезанными из
    // другой картинки — подкрашиваем их светом зоны
    this.cloudMat.color.setHex(z.id === 4 || z.id === 5 ? z.sun : 0xffffff);
  }

  update(camera, far, dt) {
    const r = far * 0.92;
    this.mesh.scale.setScalar(r);
    this.mesh.position.copy(camera.position);
    this.clouds.position.set(camera.position.x, 0, camera.position.z);
    if (this.clouds.visible) this.clouds.rotation.y += CLOUD_SPIN * (dt || 0);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.cloudGeo.dispose();
    if (this.cloudMat.map) this.cloudMat.map.dispose();
    this.cloudMat.dispose();
  }
}
