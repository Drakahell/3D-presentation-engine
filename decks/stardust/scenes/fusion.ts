// 04 Fusion, in 3D: a hot soup of protons and neutrons jostling in the core;
// in front, four protons spiral together and become a helium nucleus, and the
// missing mass leaves as a flash of light.
import { createWorld, ease, type SceneDef } from '@engine';
import {
  AdditiveBlending,
  BackSide,
  Color,
  GLSL3,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  RawShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import vert from '../lib/body.vert.glsl';
import { lin } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { INK, typesetter, WARM, X0 } from '../lib/ui';
import nucFrag from './nucleon.frag.glsl';
import nucVert from './nucleon.vert.glsl';
import shockFrag from './supernova-shock.frag.glsl';

const SOUP = 340;
const PROTON = lin('#ff6e3a', 1);
const NEUTRON = lin('#8e9bb8', 1);

export const fusion: SceneDef = {
  id: 'fusion',
  title: 'Термоядерная печь',
  enter: 'warp',
  beats: [
    { dur: 1.8, hold: 3 },
    { dur: 4.5, hold: 4, cues: [{ at: 2.85, sfx: 'fuse' }] },
    { dur: 1.6, hold: 4 },
    { dur: 1.6, hold: 5, cues: [{ at: 0.2, sfx: 'chime' }] },
  ],
  audio: {
    bed: { use: 'furnace', gain: 0.9, cutoff: (s) => 500 + 1500 * s.p[1]! },
    music: { pad: 0.5, bass: 1, arp: 1, pulse: 1 },
  },
  notes: [
    'Заглянем в ядро звезды вроде Солнца: пятнадцать миллионов градусов и давление в сотни миллиардов атмосфер. Ядра атомов носятся и сталкиваются.',
    'Протоны отталкиваются друг от друга, но при таких скоростях иногда сливаются. Через цепочку реакций четыре протона превращаются в одно ядро гелия.',
    'Ядро гелия легче четырёх протонов примерно на семь десятых процента. Эта масса не пропала — она стала энергией по формуле Эйнштейна.',
    'Солнце каждую секунду перерабатывает около шестисот миллионов тонн водорода. И около четырёх миллионов тонн массы ежесекундно превращаются в свет.',
  ],
  create({ gfx, view, text, post, rng }) {
    const world = createWorld(gfx, { fov: 35, view, background: [0.03, 0.008, 0.002, 1], msaaEncode: true });
    world.focus = [1300, 540];
    const chain = post.chain('hot', { bloom: { threshold: 1.1 } });
    const flash = world.pass(coronaFrag, { uStar: new Vector3(), uR: 0.12, uColor: lin('#ffe2b8', 1), uAmount: 0, uReach: 5, uStreak: 0.8, uBase: 1 });

    const ball = new SphereGeometry(1, 32, 16);
    const nu = { uFlashPos: { value: new Vector3() }, uFlash: { value: 0 }, uFog: { value: 0.11 } };
    const material = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: nucVert, fragmentShader: nucFrag, uniforms: nu });

    // the soup: a block of jostling nuclei around and behind the diagram
    const r = rng(4);
    const soup = new InstancedMesh(ball, material, SOUP);
    const base: Vector3[] = [];
    const phase: number[] = [];
    const soupCol = new Float32Array(SOUP * 3);
    for (let i = 0; i < SOUP; i++) {
      let p: Vector3;
      do p = new Vector3(r() * 18 - 9, r() * 11 - 5.5, -2.5 - r() * 12);
      while (p.length() < 2.5);
      base.push(p);
      phase.push(r() * 100);
      (r() < 0.7 ? PROTON : NEUTRON).toArray(soupCol, i * 3);
    }
    ball.setAttribute('aColor', new InstancedBufferAttribute(soupCol, 3));
    // the diagram uses its own geometry (its colours change)
    const ball2 = new SphereGeometry(1, 48, 24);
    const four = new InstancedMesh(ball2, material, 4);
    const fourCol = new InstancedBufferAttribute(new Float32Array(12), 3);
    ball2.setAttribute('aColor', fourCol);
    const shellU = { uI: { value: 0 }, uTime: { value: 0 } };
    const shell = new Mesh(
      new SphereGeometry(1, 48, 24),
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: shockFrag, uniforms: shellU, blending: AdditiveBlending, transparent: true, depthWrite: false, side: BackSide }),
    );
    world.scene.add(soup, four, shell);

    const ts = typesetter(text);
    ts.header(4, 'термоядерная печь', 'Как горит звезда');
    const b0 = ts.body('В ядре звезды — 15 млн °C и давление в сотни миллиардов атмосфер.', 270);
    const eq = text.block(['4 ', { text: '¹H', color: '#ff9a70' }, '  →  ', { text: '⁴He', color: '#c9d4ee' }, '  +  ', { text: 'энергия', color: WARM }], {
      font: 'display',
      size: 54,
      x: X0,
      y: 400,
      color: INK,
    });
    ts.all.push(eq);
    const emc = ts.fact('E = mc²', 'ядро гелия на 0,7 % легче четырёх протонов — разница становится светом', X0, 500, { size: 80 });
    const f = ts.fact('600 млн тонн', 'водорода в секунду перерабатывает Солнце; 4 млн тонн из них становятся светом', X0, 500, { size: 80, color: WARM, width: 520 });
    ts.at(0, b0, { at: 0.5 });
    ts.at(1, eq, { at: 0.4, by: 'word', stagger: 0.7 });
    ts.at(2, emc, { until: 3 });
    ts.at(3, f, { at: 0.5 });

    const m4 = new Matrix4();
    const v = new Vector3();
    const w = new Vector3();
    const up = new Vector3(0, 1, 0);
    const c = new Color();
    // a helium-4 nucleus: two protons, two neutrons in a tight tetrahedron
    const TETRA = [new Vector3(1, 1, 1), new Vector3(-1, -1, 1), new Vector3(-1, 1, -1), new Vector3(1, -1, -1)].map((x) => x.normalize());

    return {
      update(s) {
        world.shots(s, { pos: [0, 0.4, 6.8], look: [0, 0, 0], fov: 35 }, [{ beat: 1, pos: [0.4, 0.3, 5.2] }, { beat: 3, pos: [-0.3, 0.5, 6.4] }], 0.05);
        const t = s.reduced ? 0 : s.t;
        const inn = s.k(0, 0, 1.6, ease.out2);
        for (let i = 0; i < SOUP; i++) {
          const b = base[i]!;
          const ph = phase[i]!;
          v.set(b.x + 0.25 * Math.sin(t * 1.7 + ph), b.y + 0.25 * Math.sin(t * 1.3 + ph * 1.7), b.z + 0.25 * Math.sin(t * 1.1 + ph * 2.3));
          m4.makeScale(0.2 * inn, 0.2 * inn, 0.2 * inn).setPosition(v);
          soup.setMatrixAt(i, m4);
        }
        soup.instanceMatrix.needsUpdate = true;

        // the four: spiral in, snap together, two turn into neutrons
        const m = s.k(1, 0.3, 3, ease.inExpo);
        const fused = s.k(1, 2.8, 3.2, ease.out2);
        const spin = s.t * 0.5 + m * 4;
        for (let i = 0; i < 4; i++) {
          const a = spin + (i * Math.PI) / 2;
          const far = (1 - m) * 1.15;
          v.set(Math.cos(a) * far, Math.sin(a * 0.7 + i) * far * 0.35, Math.sin(a) * far);
          w.copy(TETRA[i]!).applyAxisAngle(up, s.t * 0.4).multiplyScalar(0.19);
          v.lerp(w, fused);
          m4.makeScale(0.16 * inn, 0.16 * inn, 0.16 * inn).setPosition(v);
          four.setMatrixAt(i, m4);
          c.copy(PROTON).lerp(NEUTRON, i % 2 ? fused : 0);
          c.toArray(fourCol.array, i * 3);
        }
        four.instanceMatrix.needsUpdate = true;
        fourCol.needsUpdate = true;

        // energy: a flash at the moment of fusion, a shell of light running out
        const glow = s.k(1, 2.9, 4.5, ease.out2);
        const burst = fused * (1 - glow * 0.85);
        nu.uFlash.value = 6 * burst;
        flash.uniforms.uAmount!.value = 0.6 + 9 * burst * (s.reduced ? 0.4 : 1);
        shellU.uI.value = glow > 0 && glow < 1 ? 3 * (1 - glow) : 0;
        shellU.uTime.value = s.t;
        shell.scale.setScalar(0.2 + glow * 4);
        chain.params.exposure = -0.35;
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(v.set(0, 0, 0), v);
          return { x: v.x, y: v.y, r: 40 };
        },
        palette: () => ({ colors: ['#ffb070', '#ff6a3a', '#fff0d8'] }),
      },
      render(out) {
        world.draw();
        flash.render(chain.input);
        chain.render(out);
        text.draw(out, ts.all);
      },
      dispose() {
        ball.dispose();
        ball2.dispose();
        material.dispose();
        shell.geometry.dispose();
        shell.material.dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
