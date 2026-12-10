// Portada interactiva: objetos médicos en 3D que orbitan alrededor del médico, siguen el mouse
// y giran como carrusel al arrastrar o usar la rueda. Se pausa cuando la portada no está visible.
import * as THREE from './vendor/three.module.min.js';

const portada = document.getElementById('portada');
const pc = portada?.querySelector('.pc');
const per = portada?.querySelector('.per');
const cAtras = document.getElementById('c3dAtras');
const cFrente = document.getElementById('c3dFrente');
const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;

if (pc && cAtras && cFrente) {
  try { iniciar(); } catch (e) { console.warn('Portada 3D no disponible', e); }
}

function iniciar() {
  const r1 = new THREE.WebGLRenderer({ canvas: cAtras, alpha: true, antialias: true });
  const r2 = new THREE.WebGLRenderer({ canvas: cFrente, alpha: true, antialias: true });
  for (const r of [r1, r2]) { r.setPixelRatio(Math.min(2, devicePixelRatio || 1)); r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; }

  const camara = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camara.position.set(0, 0, 14);
  const escenaAtras = new THREE.Scene(), escenaFrente = new THREE.Scene();
  for (const e of [escenaAtras, escenaFrente]) {
    e.add(new THREE.HemisphereLight(0xffffff, 0x7fa6c4, 1.3));
    const sol = new THREE.DirectionalLight(0xffffff, 2.4); sol.position.set(5, 8, 7); e.add(sol);
    const relleno = new THREE.DirectionalLight(0xa2d0e7, 1.1); relleno.position.set(-6, -3, 5); e.add(relleno);
  }

  // ---------- materiales con los colores del hospital ----------
  const mat = (color, extra = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.02, clearcoat: 1, clearcoatRoughness: 0.12, ...extra });
  const AZUL = 0x29689f, VERDE = 0x78a774, CIELO = 0xa2d0e7, BLANCO = 0xf6f9fb;

  // ---------- figuras ----------
  function capsula(c1, c2) {
    const g = new THREE.Group(), r = 0.36, l = 0.62;
    const m1 = mat(c1), m2 = mat(c2);
    const a = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 40), m1); a.position.y = l / 2;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 40), m2); b.position.y = -l / 2;
    const ta = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), m1); ta.position.y = l;
    const tb = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 20, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), m2); tb.position.y = -l;
    g.add(a, b, ta, tb); return g;
  }
  function cruz(color) {
    const s = new THREE.Shape(), w = 0.28, L = 0.78;
    s.moveTo(-w, L); s.lineTo(w, L); s.lineTo(w, w); s.lineTo(L, w); s.lineTo(L, -w); s.lineTo(w, -w); s.lineTo(w, -L);
    s.lineTo(-w, -L); s.lineTo(-w, -w); s.lineTo(-L, -w); s.lineTo(-L, w); s.lineTo(-w, w); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.32, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.08, bevelSegments: 6 });
    g.center(); return new THREE.Mesh(g, mat(color));
  }
  function corazon(color) {
    const s = new THREE.Shape();
    s.moveTo(0, -0.75); s.bezierCurveTo(-0.15, -0.55, -0.9, -0.15, -0.9, 0.25); s.bezierCurveTo(-0.9, 0.62, -0.55, 0.82, -0.3, 0.82);
    s.bezierCurveTo(-0.12, 0.82, 0, 0.7, 0, 0.55); s.bezierCurveTo(0, 0.7, 0.12, 0.82, 0.3, 0.82); s.bezierCurveTo(0.55, 0.82, 0.9, 0.62, 0.9, 0.25);
    s.bezierCurveTo(0.9, -0.15, 0.15, -0.55, 0, -0.75);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.34, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.1, bevelSegments: 8, curveSegments: 32 });
    g.center(); return new THREE.Mesh(g, mat(color));
  }
  function tableta(color) {
    const g = new THREE.Group();
    const disco = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.22, 48), mat(color));
    const ranura = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.07), mat(0xd5e2ea)); ranura.position.y = 0.11;
    g.add(disco, ranura); return g;
  }
  const burbuja = (color, r) => new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16), mat(color, { transparent: true, opacity: 0.55, roughness: 0.05 }));

  // ---------- carrusel ----------
  const objetos = [
    { m: capsula(AZUL, BLANCO), s: 1.0 }, { m: cruz(VERDE), s: 1.0 }, { m: corazon(CIELO), s: 0.9 },
    { m: capsula(VERDE, BLANCO), s: 0.85 }, { m: tableta(BLANCO), s: 0.9 }, { m: cruz(AZUL), s: 0.75 },
    { m: capsula(CIELO, AZUL), s: 0.8 }, { m: corazon(VERDE), s: 0.7 },
  ].map((o, i, arr) => ({
    ...o, s: o.s * 0.62, fase: (i / arr.length) * Math.PI * 2, alto: (i % 3 - 1) * 0.75 + (i % 2 ? 0.3 : -0.2),
    giro: new THREE.Vector3(0.3 + (i % 3) * 0.15, 0.5 + (i % 2) * 0.3, 0.2), boya: Math.random() * 6,
  }));
  const burbujas = Array.from({ length: 7 }, (_, i) => ({ m: burbuja(i % 2 ? CIELO : 0xffffff, 0.12 + (i % 3) * 0.07), fase: i * 0.9, alto: (i % 4 - 1.5) * 1.1 }));
  for (const o of [...objetos, ...burbujas]) escenaAtras.add(o.m);

  // ---------- tamaño y centro (el médico) ----------
  let W = 1, H = 1, centro = new THREE.Vector2(), mitadAncho = 1, mitadAlto = 1;
  function medir() {
    const b = pc.getBoundingClientRect(); W = Math.max(1, b.width); H = Math.max(1, b.height);
    for (const r of [r1, r2]) r.setSize(W, H, false);
    camara.aspect = W / H; camara.updateProjectionMatrix();
    mitadAlto = Math.tan(THREE.MathUtils.degToRad(camara.fov / 2)) * camara.position.z; mitadAncho = mitadAlto * camara.aspect;
    const p = per.getBoundingClientRect();
    const cx = ((p.left + p.width * 0.47) - b.left) / W, cy = ((p.top + p.height * 0.56) - b.top) / H;
    centro.set((cx * 2 - 1) * mitadAncho, -(cy * 2 - 1) * mitadAlto);
  }
  new ResizeObserver(medir).observe(pc);
  per.addEventListener('load', medir);
  medir();

  // ---------- interacción: mouse, arrastre y rueda ----------
  const mouse = new THREE.Vector2(), suave = new THREE.Vector2();
  let angulo = 0, vel = 0, arrastrando = false, ultimoX = 0;
  const esControl = (t) => t.closest('input,button,select,textarea,a,label,form');
  portada.addEventListener('pointermove', (e) => {
    const b = pc.getBoundingClientRect();
    mouse.set(((e.clientX - b.left) / b.width) * 2 - 1, -(((e.clientY - b.top) / b.height) * 2 - 1));
    if (arrastrando) { vel += (e.clientX - ultimoX) * 0.0009; ultimoX = e.clientX; }
  });
  portada.addEventListener('pointerdown', (e) => { if (esControl(e.target)) return; arrastrando = true; ultimoX = e.clientX; });
  addEventListener('pointerup', () => { arrastrando = false; });
  portada.addEventListener('wheel', (e) => { if (esControl(e.target)) return; vel += Math.sign(e.deltaY || e.deltaX) * 0.012; }, { passive: true });

  // ---------- animación ----------
  const reloj = new THREE.Clock();
  function cuadro() {
    requestAnimationFrame(cuadro);
    if (portada.hidden || document.hidden) return;
    const dt = Math.min(0.05, reloj.getDelta()), t = reloj.elapsedTime;
    suave.lerp(mouse, 0.06);
    // inclinación de la tarjeta y paralaje del médico (CSS)
    pc.style.setProperty('--rx', (suave.y * 4).toFixed(2) + 'deg');
    pc.style.setProperty('--ry', (suave.x * 6).toFixed(2) + 'deg');
    pc.style.setProperty('--px', (suave.x * 14).toFixed(1) + 'px');
    pc.style.setProperty('--py', (-suave.y * 8).toFixed(1) + 'px');
    if (!quieto) { angulo += (0.18 + vel * 60) * dt; vel *= 0.94; }
    camara.position.x = suave.x * 0.9; camara.position.y = suave.y * 0.6; camara.lookAt(centro.x * 0.15, centro.y * 0.15, 0);

    const rx = Math.min(mitadAncho * 0.5, 3.7), rz = 2.3;
    for (const o of objetos) {
      const a = angulo + o.fase, z = Math.sin(a) * rz;
      o.m.position.set(centro.x + Math.cos(a) * rx, centro.y + o.alto + Math.sin(t * 1.1 + o.boya) * 0.18, z);
      const k = o.s * (0.82 + (z + rz) / (2 * rz) * 0.38);
      o.m.scale.setScalar(k);
      o.m.rotation.x += o.giro.x * dt * (quieto ? 0 : 1) + suave.y * 0.01;
      o.m.rotation.y += o.giro.y * dt * (quieto ? 0 : 1) + suave.x * 0.01;
      o.m.rotation.z = Math.sin(t * 0.6 + o.fase) * 0.4;
      const destino = z > 0.4 ? escenaFrente : escenaAtras;
      if (o.m.parent !== destino) destino.add(o.m);
    }
    for (const b of burbujas) {
      const a = -angulo * 0.6 + b.fase;
      b.m.position.set(centro.x + Math.cos(a) * (rx + 0.9), centro.y + b.alto + Math.sin(t + b.fase) * 0.3, Math.sin(a) * (rz + 0.6) - 0.8);
    }
    r1.render(escenaAtras, camara);
    r2.render(escenaFrente, camara);
  }
  cuadro();
}
