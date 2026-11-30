// One instance per glyph. Block-local coordinates are y-down logical units;
// uFlip = -1 turns them y-up for world space.
precision highp float;

in vec2 position;  // quad corner 0..1
in vec3 aOrigin;   // pen x, y (baseline), kind: 0 distance, 1 coverage, 2 fine distance
in vec4 aBox;      // quad relative to the origin: x0, y0, x1, y1
in vec4 aUv;       // texel rect in the atlas: x, y, w, h
in vec4 aMeta;     // glyph, word, line, glyph / (n - 1)
in vec4 aMove;     // dx, dy, dz, rotation
in vec4 aForm;     // sx, sy, skew, alpha
in vec2 aLook;     // blur, dilate (em)
in vec3 aTint;
in vec4 aColor;    // run colour, a = 1 replaces the block colour

uniform mat4 modelViewMatrix, projectionMatrix;
uniform vec2 uOffset;   // anchor shift
uniform float uFlip;
uniform vec2 uViewport; // target size in pixels
uniform float uSnap;    // snap coverage glyphs to the pixel grid

out vec2 vUv;
out vec2 vLocal;
out vec4 vMeta;
out vec3 vTint;
out vec4 vColor;
out vec4 vLook; // alpha, blur, dilate, glyph kind

vec4 toClip(vec2 local, float z) {
  return projectionMatrix * modelViewMatrix * vec4(local.x, local.y * uFlip, z, 1.);
}

void main() {
  vec2 c = .5 * (aBox.xy + aBox.zw);
  vec2 p = mix(aBox.xy, aBox.zw, position) - c;
  p.x -= aForm.z * p.y;
  p *= aForm.xy;
  float cr = cos(aMove.w), sr = sin(aMove.w);
  p = vec2(cr * p.x - sr * p.y, sr * p.x + cr * p.y);
  vec2 origin = aOrigin.xy + aMove.xy + uOffset;
  vec4 clip = toClip(origin + c + p, aMove.z);

  if (uSnap > 0. && abs(aOrigin.z - 1.) < .5) {
    vec4 o = toClip(origin, aMove.z);
    vec2 px = (o.xy / o.w * .5 + .5) * uViewport;
    clip.xy += (floor(px + .5) - px) / uViewport * 2. * clip.w;
  }

  vUv = aUv.xy + position * aUv.zw;
  vLocal = aOrigin.xy + mix(aBox.xy, aBox.zw, position);
  vMeta = aMeta;
  vTint = aTint;
  vColor = aColor;
  vLook = vec4(aForm.w, aLook, aOrigin.z);
  gl_Position = clip;
}
