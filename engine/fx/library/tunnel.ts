// Dimensional tunnel: A tears open at its centre while its camera pushes in,
// the view dives into a procedural tube and races down it — accelerating,
// twisting, its vanishing point swinging with the path — then the far end
// opens on B, which grows until it is the frame while B's camera glides in
// from behind its pose. The tube is analytic in the shader (no geometry),
// blurred along its depth by its own speed; its look is all params:
//   style   'rings' | 'grid' | 'hex' | 'stream' (bands of light)
//   sides   0 = round, 3..12 = a polygonal tube
//   twist, bend (path swing), density (pattern scale), glow, speed (travel)
//   direction  where the path leans ('up', degrees, [x, y]; default none)
//   colors  [entry, exit] wall colours (default: A's and B's palettes)
// Works for any scenes: world sides are steered and blurred by their real
// motion, flat sides are zoomed. Taps follow the quality profile.
// A function of p (mirror reverse: back up the tunnel).
// Params: the above, seed, intensity, duration (2.4 s), ease.
import { Vector3 } from 'three';
import { parseColor, type ColorLike } from '../../core/color';
import { ease } from '../../core/math';
import type { HandoffCameraValue } from '../handoff';
import type { TransitionDef } from '../transition';
import { phase } from '../timeline';
import { applyBlur, axes, blurUniforms, CamBlur, copyPose, direction, duration, eased, intensity, newPose, num, steer, taps, type Pose } from './cine';
import frag from './tunnel.frag.glsl';
import { lin, paletteLinear } from './util';

const STYLES: Record<string, number> = { rings: 0, grid: 1, hex: 2, stream: 3 };

export const tunnel: TransitionDef = {
  id: 'tunnel',
  dur: duration(2.4),
  params: { style: 'rings', sides: 0, twist: 0.4, bend: 1, density: 1, glow: 1, speed: 1, seed: 0, intensity: 1 },
  needs: ['handoff:camera', 'handoff:palette', 'handoff:hdr'],
  linked: { exit: [0, 0.35], enter: [0.6, 1] },
  create({ gfx }) {
    const colA = new Vector3();
    const colB = new Vector3();
    const pass = gfx.pass(
      frag,
      {
        tA: null,
        tB: null,
        ...blurUniforms('A'),
        ...blurUniforms('B'),
        uZ: 0,
        uSpeed: 0,
        uStyle: 0,
        uSides: 0,
        uTwist: 0.4,
        uDensity: 1,
        uGlow: 1,
        uBend: [0, 0],
        uHole: 0,
        uZoomA: 1,
        uExit: 0,
        uColA: colA,
        uColB: colB,
        uMixCol: 0,
        uSeed: 0,
        uTaps: 8,
      },
      { label: 'tunnel' },
    );
    const u = pass.uniforms;
    const blur = { a: new CamBlur(), b: new CamBlur() };
    const cur = { a: newPose(), b: newPose() };
    const prev = newPose();
    const right = new Vector3();
    const up = new Vector3();
    const fwd = new Vector3();
    let dur = 2.4;

    const dive = (e: number) => ease.in2(phase(e, 0, 0.34));
    const arrive = (e: number) => ease.out3(phase(e, 0.62, 1));
    /** A pushes in towards its look target; B glides in from behind its pose. */
    const pose = (cam: HandoffCameraValue, isA: boolean, e: number, out: Pose): Pose => {
      copyPose(cam, out);
      axes(cam.quat, right, up, fwd);
      const d = cam.pos.distanceTo(cam.look);
      out.pos.addScaledVector(fwd, isA ? d * 0.7 * dive(e) : -d * 0.7 * (1 - arrive(e)));
      return out;
    };
    const travel = (e: number, speed: number) => 60 * speed * ease.io2(e);

    return {
      start(info) {
        dur = info.dur;
      },
      before({ p, params, handoff }) {
        const e = eased(p, params);
        for (const side of ['a', 'b'] as const) {
          const cam = handoff.get('camera', side);
          if (cam) steer(cam, pose(cam, side === 'a', e, cur[side]));
        }
      },
      render({ A, B, out, p, params, handoff }) {
        const e = eased(p, params);
        const ep = eased(Math.max(0, p - 1 / 30 / Math.max(0.05, dur)), params);
        const amp = intensity(params);
        const asp = out.width / Math.max(1, out.height);
        const reach = Math.hypot(asp, 1) / 2;
        for (const side of ['a', 'b'] as const) {
          const tag = side === 'a' ? 'A' : 'B';
          const cam = handoff.get('camera', side);
          if (cam) {
            pose(cam, side === 'a', e, cur[side]);
            pose(cam, side === 'a', ep, prev);
            blur[side].set(cam.world, cur[side], prev, cam.look).withDepth(handoff.get('hdr', side));
          } else blur[side].off();
          applyBlur(u, tag, blur[side], (side === 'a' ? A : B).texture);
        }
        const speed = num(params.speed, 1, 0.1, 5) * amp;
        const seed = num(params.seed, 0);
        const z = travel(e, speed);
        const swing = Math.sin(Math.PI * e);
        const lean = params.direction === undefined ? [0, 0] : direction(params.direction, [0, 0]);
        const bend = num(params.bend, 1, 0, 4);
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.uZ!.value = z;
        u.uSpeed!.value = (z - travel(ep, speed)) * 0.3; // a short shutter: the structure stays readable
        u.uStyle!.value = STYLES[String(params.style)] ?? 0;
        const sides = Math.round(num(params.sides, 0, 0, 12));
        u.uSides!.value = sides >= 3 ? sides : 0;
        u.uTwist!.value = num(params.twist, 0.4, -5, 5);
        u.uDensity!.value = num(params.density, 1, 0.2, 5);
        u.uGlow!.value = num(params.glow, 1, 0, 4);
        u.uBend!.value = [
          (lean[0]! * 0.12 + bend * 0.12 * Math.sin(z * 0.05 + seed)) * swing,
          (lean[1]! * 0.12 + bend * 0.08 * Math.cos(z * 0.037 + seed * 2)) * swing,
        ];
        const hole = ease.in3(phase(e, 0.04, 0.33)) * reach * 1.12;
        u.uHole!.value = e <= 0 ? 0 : hole >= reach * 1.1 ? 10 : hole;
        u.uZoomA!.value = 1 + 2.5 * dive(e);
        u.uExit!.value = e >= 1 ? 10 : ease.in3(phase(e, 0.62, 1)) * reach * 1.02;
        const cols = Array.isArray(params.colors) ? (params.colors as ColorLike[]) : null;
        if (cols?.length) {
          const c0 = parseColor(cols[0]);
          const c1 = parseColor(cols[1] ?? cols[0]);
          colA.set(lin(c0[0]), lin(c0[1]), lin(c0[2]));
          colB.set(lin(c1[0]), lin(c1[1]), lin(c1[2]));
        } else {
          paletteLinear(handoff, ['a', 'b'], 0, [0.4, 0.6, 1], colA);
          paletteLinear(handoff, ['b', 'a'], 0, [1, 0.5, 0.8], colB);
        }
        u.uMixCol!.value = e;
        u.uSeed!.value = seed;
        u.uTaps!.value = taps(gfx, 10, 2);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
