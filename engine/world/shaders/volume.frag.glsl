// Volumetric light (world.volume, engine/gfx/world.ts): light scattered by the
// air between the camera and the first surface. Marched in uSteps steps with
// a start offset that changes every frame; drawn as a temporal pass (half
// resolution, accumulated and reprojected), so the noise averages out.
// The first directional light is shadowed by the world's shadow map (light
// shafts); the other directional lights and the point lights are not.
// Henyey-Greenstein phase: uAnisotropy > 0 glows towards the light.
// Output: in-scattered radiance (linear), added over the image; extinction
// of what lies behind is left to the world's fog.
#include "camera"
#include "lights"

uniform float uDensity;    // scattering per world unit
uniform float uAnisotropy;
uniform float uSteps;
uniform float uMaxDist;
uniform float uHeight;     // render-space y below which the density is full (with uFalloff > 0)
uniform float uFalloff;    // density e-folds per world unit above uHeight (0: uniform)
uniform vec3 uTint;
uniform float uFrame;

const int MAX_STEPS = 128; // PI: from "lighting"

float phaseHG(float c, float g) {
  float g2 = g * g;
  return (1. - g2) / (4. * PI * pow(max(1. + g2 - 2. * g * c, 1e-4), 1.5));
}

void main() {
  float d = texture(tDepth, vUv).r;
  vec3 ro = uCamPos;
  vec3 rd = worldAt(vUv, d) - ro;
  float len = d >= 1. ? uMaxDist : min(length(rd), uMaxDist);
  rd = normalize(rd);
  int n = int(uSteps);
  float dt = len / float(n);
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + uFrame * .618034);
  float iso = 1. / (4. * PI);
  vec3 acc = vec3(0.);
  float T = 1.;
  for (int i = 0; i < MAX_STEPS; i++) {
    if (i >= n || T < .01) break;
    vec3 p = ro + rd * ((float(i) + j) * dt);
    float dens = uDensity;
    if (uFalloff > 0.) dens *= exp(-max(p.y - uHeight, 0.) * uFalloff);
    vec3 L = vec3(0.);
    for (int k = 0; k < LIGHTS_MAX_DIRECTIONAL; k++) {
      if (k >= uDirCount) break;
      float sh = k == 0 ? shadowVolume(p) : 1.;
      L += uDirColor[k] * phaseHG(dot(rd, uDirDir[k]), uAnisotropy) * sh;
    }
    for (int k = 0; k < LIGHTS_MAX_POINTS; k++) {
      if (k >= uPointCount) break;
      vec3 lp = uPointPos[k] - p;
      float r2 = max(dot(lp, lp), max(uPointSize[k].y * uPointSize[k].y, 1e-4));
      float w = 1.;
      if (uPointSize[k].x > 0.) {
        float q = r2 / (uPointSize[k].x * uPointSize[k].x);
        w = clamp(1. - q * q, 0., 1.);
        w *= w;
      }
      L += uPointColor[k] * (iso * w / r2);
    }
    acc += T * dens * L * dt;
    T *= exp(-dens * dt);
  }
  o = vec4(acc * uTint, 1.);
}
