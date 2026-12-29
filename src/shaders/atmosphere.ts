export const VERT_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Multi-style cover-reactive atmospheric shader driven by monotonic integrated phase,
// smooth audio envelopes, and the 4 real colors extracted from the active cover art.
// Styles: 0 = silk (Seda), 1 = magma (Magma), 2 = crystal (Cristal), 3 = aurora (Aurora),
//         4 = nebula (Nebulosa), 5 = ocean (Océano), 6 = eclipse (Eclipse), 7 = velvet (Terciopelo).
export const FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uPhase;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uEnergy;
uniform float uBeat;
uniform float uReactivity;
uniform vec3 uColor0;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform int uStyleA;
uniform int uStyleB;
uniform float uStyleMix;

const mat2 OCTAVE_ROT = mat2(0.80, -0.60, 0.60, 0.80);

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

vec2 hash2(vec2 p) {
  return fract(sin(vec2(
    dot(p, vec2(127.1, 311.7)),
    dot(p, vec2(269.5, 183.3))
  )) * 43758.5453123);
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

// Smooth 2D value noise (grid-artifact free).
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm3(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    v += amp * vnoise(p);
    p = OCTAVE_ROT * p * 2.04 + vec2(11.3, 7.1);
    amp *= 0.5;
  }
  return v;
}

float fbm4(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p = OCTAVE_ROT * p * 2.02 + vec2(5.7, 13.4);
    amp *= 0.5;
  }
  return v;
}

// Voronoi edge distance (sd2 - sd1) for crisp organic caustics and cellular light webs.
float causticCell(vec2 p, float ph) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 rnd = hash2(n + g);
      vec2 o = 0.5 + 0.42 * sin(ph * (0.45 + rnd.x * 0.28) + 6.28318 * rnd);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return sqrt(d2) - sqrt(d1);
}

// Subtle multi-layer starfield shared by Aurora, Nebula, and Eclipse.
vec3 starLayer(vec2 p, float scale, float ph, float density, float crossGlint, float rTreble) {
  vec2 gp = p * scale;
  vec2 id = floor(gp);
  vec2 local = fract(gp) - 0.5;
  vec2 rnd = hash2(id);
  if (rnd.x < density) return vec3(0.0);

  vec2 off = (rnd - 0.5) * 0.58;
  vec2 d = local - off;
  float dist = length(d);
  float twinkle = 0.62 + 0.38 * sin(ph * (0.9 + rnd.y * 1.4) + rnd.x * 41.0);
  float core = smoothstep(0.11, 0.0, dist);
  float flare = 0.0;
  if (crossGlint > 0.0 && rnd.x > density + (1.0 - density) * 0.65) {
    flare = (exp(-abs(d.x) * 28.0) * exp(-abs(d.y) * 5.0) + exp(-abs(d.y) * 28.0) * exp(-abs(d.x) * 5.0)) * crossGlint;
  }
  vec3 tint = mix(vec3(0.88, 0.92, 1.0), uColor2 * 1.2 + vec3(0.2), rnd.y * 0.45);
  return tint * (core + flare) * twinkle * (0.75 + rTreble * 0.42);
}

// 0 — SEDA: Fluid liquid-silk color fields with subtle FBM domain warping (Apple Music mood).
vec3 renderSilk(vec2 p, float aspect, float ph, float rBass, float rMid, float rTreble, float rEnergy, float rBeat) {
  vec2 q = p * 1.15;
  vec2 w1 = vec2(
    fbm3(q + vec2(ph * 0.08, -ph * 0.06)),
    fbm3(q + vec2(3.7, 1.9) + vec2(-ph * 0.07, ph * 0.09))
  );
  float warpAmp = 0.52 + rBass * 0.30 + rBeat * 0.20;
  vec2 w = q + (w1 - 0.5) * warpAmp;

  vec2 c1 = vec2(-0.42 * aspect + 0.18 * sin(ph * 0.25), 0.20 + 0.16 * cos(ph * 0.21));
  vec2 c2 = vec2( 0.34 * aspect + 0.20 * cos(ph * 0.22), -0.18 + 0.18 * sin(ph * 0.19));
  vec2 c3 = vec2(-0.08 * aspect + 0.22 * sin(ph * 0.17 + 1.8), -0.32 + 0.14 * cos(ph * 0.24));
  vec2 c4 = vec2( 0.18 * aspect + 0.20 * cos(ph * 0.21 + 3.2),  0.30 + 0.15 * sin(ph * 0.23));

  float spread = max(0.70, 1.48 - rBass * 0.44 - rEnergy * 0.24 - rBeat * 0.22);
  float m0 = 0.55;
  float m1 = exp(-dot(w - c1, w - c1) * spread) * (1.25 + rBass * 0.65 + rBeat * 0.46);
  float m2 = exp(-dot(w - c2, w - c2) * spread * 1.1) * (1.12 + rMid * 0.52);
  float m3 = exp(-dot(w - c3, w - c3) * spread * 1.05) * (1.02 + rEnergy * 0.48);
  float m4 = exp(-dot(w - c4, w - c4) * spread * 1.2) * (0.95 + rTreble * 0.46);

  vec3 col = (uColor0 * m0 + uColor1 * m1 + uColor2 * m2 + uColor3 * m3 + mix(uColor1, uColor2, 0.5) * m4)
    / (m0 + m1 + m2 + m3 + m4);

  // Delicate satin ribbon highlight gliding along FBM contour lines.
  float contour = fbm3(w * 1.35 + vec2(0.0, ph * 0.05));
  float ribbon = pow(1.0 - abs(contour * 2.0 - 1.0), 5.0);
  col += mix(uColor2, vec3(0.95), 0.25) * ribbon * (0.10 + rMid * 0.18 + rBeat * 0.18);
  return col;
}

// 1 — MAGMA: Dark volcanic crust cracked by realistic glowing FBM/ridged lava fissures.
vec3 renderMagma(vec2 p, float ph, float rBass, float rMid, float rEnergy, float rBeat) {
  vec2 q = p * 2.1 + vec2(ph * 0.04, -ph * 0.03);
  vec2 warp = vec2(fbm3(q + vec2(1.4, 3.2)), fbm3(q + vec2(5.1, 2.7))) - 0.5;
  vec2 rP = q + warp * (0.85 + rBass * 0.32 + rBeat * 0.18);

  float f1 = fbm4(rP + vec2(0.0, ph * 0.06));
  float f2 = fbm3(rP * 1.9 - vec2(ph * 0.05, ph * 0.03) + warp * 0.7);

  // Ridged cracks form realistic branching lava veins.
  float ridge1 = 1.0 - abs(f1 * 2.0 - 1.0);
  float ridge2 = 1.0 - abs(f2 * 2.0 - 1.0);
  float crackWide = smoothstep(0.68, 0.96, ridge1);
  float crackFine = smoothstep(0.76, 0.98, ridge2) * 0.65;
  float heat = clamp(crackWide + crackFine, 0.0, 1.0);
  float core = pow(heat, 2.6);

  // Textured cooled obsidian/basalt crust tinted softly with deep album hue.
  float rockTex = fbm3(q * 3.8 + warp * 0.5);
  vec3 crust = mix(uColor0 * 0.22, uColor0 * 0.52 + uColor3 * 0.10, rockTex);

  // Realistic thermal ramp: ember crust -> molten accent -> hot bright core.
  vec3 ember = mix(uColor3 * 0.85, uColor1, 0.45);
  vec3 molten = mix(uColor1, uColor2 * 1.15, 0.55);
  vec3 hotCore = mix(molten, vec3(1.0, 0.90, 0.76), 0.35);

  float breath = 0.80 + rBass * 0.56 + rEnergy * 0.34 + rBeat * 0.58;
  vec3 col = crust;
  col = mix(col, ember * breath, smoothstep(0.10, 0.55, heat) * 0.85);
  col += molten * smoothstep(0.42, 0.95, heat) * (0.48 + rMid * 0.34) * breath;
  col += hotCore * core * (0.50 + rBeat * 0.56 + rBass * 0.26);
  return col;
}

// 2 — CRISTAL: Large faceted 3D cut-glass Voronoi prisms with directional sheen & crisp bevels.
vec3 renderCrystal(vec2 p, float aspect, float ph, float rBass, float rMid, float rTreble, float rEnergy, float rBeat) {
  vec2 scaleP = p * 1.75;
  vec2 n = floor(scaleP);
  vec2 f = fract(scaleP);

  float d1 = 8.0;
  float d2 = 8.0;
  vec2 bestR = vec2(0.0);
  vec2 bestId = vec2(0.0);

  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 cid = n + g;
      vec2 rnd = hash2(cid);
      vec2 o = 0.5 + 0.34 * sin(ph * (0.16 + rnd.x * 0.14) + 6.28318 * rnd);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestR = r;
        bestId = cid;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }

  float edge = sqrt(d2) - sqrt(d1);
  vec2 rnd = hash2(bestId + 9.4);

  // Per-facet surface normal gives authentic flat-cut gem/prism shading.
  float tiltAngle = rnd.x * 6.28318 + ph * 0.08 * (rnd.y - 0.5);
  vec3 normal = normalize(vec3(cos(tiltAngle) * 0.55, sin(tiltAngle) * 0.55, 1.0));
  vec3 lightDir = normalize(vec3(0.55 * sin(ph * 0.14) - 0.25, 0.72, 0.65));
  vec3 halfVec = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float diff = clamp(dot(normal, lightDir), 0.0, 1.0);
  float spec = pow(clamp(dot(normal, halfVec), 0.0, 1.0), 18.0);

  // Refracted background sampled cleanly through each crystal facet.
  vec2 refr = p + normal.xy * (0.16 + 0.05 * rnd.y + rBass * 0.065 + rBeat * 0.045);
  vec3 behind = renderSilk(refr, aspect, ph * 0.45, rBass, rMid, rTreble, rEnergy, rBeat);
  vec3 facetTint = mix(uColor3, mix(uColor1, uColor2, rnd.y), fract(rnd.x + 0.3));

  vec3 col = mix(behind * 0.65, facetTint * (0.48 + 0.45 * diff), 0.42);
  col *= mix(0.72, 1.08 + rEnergy * 0.12, smoothstep(0.0, 0.45, edge));
  col += mix(uColor2, vec3(0.95, 0.97, 1.0), 0.5) * spec * (0.16 + rMid * 0.28 + rBeat * 0.18);

  // Crisp bevel highlights around prism edges.
  float bevel = smoothstep(0.075 + rBeat * 0.032, 0.0, edge);
  float razor = smoothstep(0.016 + rTreble * 0.012, 0.0, edge);
  vec3 rimCol = mix(uColor2, vec3(0.92, 0.96, 1.0), 0.55);
  col += rimCol * (bevel * (0.10 + rMid * 0.22 + rBeat * 0.18) + razor * (0.30 + rTreble * 0.52 + rBeat * 0.38));
  return col;
}

// 3 — AURORA: Deep starry Arctic night sky with striated vertical northern-light curtains.
vec3 renderAurora(vec2 uv, vec2 p, float ph, float rBass, float rMid, float rTreble, float rBeat) {
  vec3 sky = mix(uColor0 * 0.18 + vec3(0.01, 0.015, 0.03), uColor0 * 0.42 + uColor3 * 0.12, smoothstep(0.95, 0.05, uv.y));
  // Subtle horizon glow + crisp faint Arctic stars visible above curtains.
  vec3 stars = starLayer(p + vec2(ph * 0.004, 0.0), 26.0, ph, 0.90, 0.0, rTreble) * smoothstep(0.18, 0.85, uv.y);
  vec3 col = sky + stars * 0.55;

  vec3 aurora = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float speed = 0.16 + fi * 0.06;
    float curve =
      sin(p.x * (1.85 + fi * 0.45) + ph * speed + fi * 2.1) * (0.14 + 0.02 * fi) * (1.0 + rBass * 0.35 + rBeat * 0.24) +
      (fbm3(vec2(p.x * 1.4 + ph * 0.06, fi * 3.7)) - 0.5) * 0.24;

    float baseLine = -0.10 + fi * 0.13 + curve;
    float dy = p.y - baseLine;

    // Distinct bright bottom ribbon fading smoothly upward into delicate vertical rays.
    float bottomEdge = smoothstep(-0.045, 0.012, dy);
    float upwardTail = exp(-max(dy, 0.0) * (2.6 - fi * 0.25));
    float curtain = bottomEdge * upwardTail;

    // Fine vertical aurora striations drifting softly.
    float rayNoise = fbm3(vec2(p.x * (9.0 + fi * 3.0) + sin(ph * 0.2 + fi) * 0.6, p.y * 1.2 - ph * 0.08 + fi * 2.5));
    float rays = 0.45 + 0.55 * smoothstep(0.22, 0.88, rayNoise);
    float bottomBright = exp(-abs(dy) * 26.0) * 0.55;

    // Classic vertical color gradient blended with album palette.
    vec3 lowCol = i == 0 ? uColor1 : (i == 1 ? uColor2 : mix(uColor1, uColor2, 0.5));
    vec3 highCol = i == 0 ? uColor3 : mix(uColor3, uColor1, 0.35);
    vec3 tint = mix(lowCol, highCol, smoothstep(0.0, 0.34, max(dy, 0.0)));

    float energyMod = 0.86 + rBass * 0.52 + rMid * 0.36 + rBeat * 0.48 + rTreble * 0.22;
    aurora += tint * (curtain * rays + bottomBright * 0.45) * energyMod * (0.48 - fi * 0.08);
  }

  return col + aurora;
}

// 4 — NEBULOSA: Volumetric deep-space FBM gas clouds, dark dust lanes & multi-layer starfield.
vec3 renderNebula(vec2 p, float ph, float rBass, float rMid, float rTreble, float rEnergy, float rBeat) {
  vec2 q = rot2(ph * 0.018) * (p * 1.65);
  vec2 warp = vec2(fbm3(q + vec2(0.0, ph * 0.03)), fbm3(q + vec2(4.3, 1.8) - vec2(ph * 0.025, 0.0))) - 0.5;

  float cloudA = fbm4(q + warp * 1.15);
  float cloudB = fbm4(q * 1.65 - warp * 0.85 + vec2(2.7, -3.1));
  float dust = smoothstep(0.36, 0.68, fbm3(q * 2.2 + warp * 1.3 + vec2(8.1, 4.2)));

  float coreGlow = exp(-dot(p - vec2(0.06, 0.04), p - vec2(0.06, 0.04)) * max(0.85, 2.0 - rBass * 0.58 - rBeat * 0.36));

  vec3 deepSpace = uColor0 * 0.14 + vec3(0.01, 0.01, 0.02);
  vec3 gasOuter = mix(uColor3, uColor1, smoothstep(0.28, 0.78, cloudA));
  vec3 gasInner = mix(uColor1, uColor2 * 1.15, smoothstep(0.38, 0.85, cloudB));

  vec3 col = deepSpace;
  col += gasOuter * pow(smoothstep(0.22, 0.85, cloudA), 1.6) * (0.58 + rMid * 0.38 + rBeat * 0.22);
  col += gasInner * pow(smoothstep(0.32, 0.88, cloudB), 1.8) * (0.44 + rEnergy * 0.42 + rBeat * 0.28);
  col += mix(uColor2, vec3(0.95, 0.96, 1.0), 0.18) * coreGlow * (0.28 + rBass * 0.38 + rBeat * 0.42);
  // Carve realistic dark interstellar dust lanes for depth.
  col *= mix(1.0, 0.48, dust * 0.62);

  // Two distinct star depth layers + occasional cross-diffraction glints.
  col += starLayer(p + vec2(ph * 0.004, -ph * 0.002), 28.0, ph, 0.88, 0.0, rTreble) * 0.45;
  col += starLayer(p - vec2(ph * 0.002, ph * 0.003), 13.0, ph * 0.8, 0.90, 0.42, rTreble) * 0.72;
  return col;
}

// 5 — OCÉANO: Deep underwater volume with dual cellular Voronoi caustics & angled god rays.
vec3 renderOcean(vec2 uv, vec2 p, float ph, float rBass, float rMid, float rTreble, float rEnergy, float rBeat) {
  float depth = smoothstep(0.0, 1.0, uv.y);
  vec3 abyss = uColor0 * 0.22 + vec3(0.005, 0.015, 0.03);
  vec3 shallow = mix(uColor0 * 0.68, uColor3 * 0.58 + uColor2 * 0.18, 0.55);
  vec3 col = mix(abyss, shallow, pow(depth, 1.15));

  // Dual overlapping cellular caustic networks create unmistakable water refractions.
  vec2 cUv1 = p * 3.1 + vec2(ph * 0.12, -ph * 0.07);
  vec2 cUv2 = rot2(0.62) * (p * 3.9) - vec2(ph * 0.09, ph * 0.08);
  float cell1 = 1.0 - causticCell(cUv1, ph * 0.85);
  float cell2 = 1.0 - causticCell(cUv2, ph * 0.72);
  float web1 = pow(clamp(cell1, 0.0, 1.0), 5.2);
  float web2 = pow(clamp(cell2, 0.0, 1.0), 6.0);
  float caustic = clamp(web1 * 0.75 + web2 * 0.55, 0.0, 1.2);

  float surfaceMask = smoothstep(0.08, 0.95, uv.y) * 0.78 + 0.22;
  vec3 causticTint = mix(uColor1, mix(uColor2, vec3(0.86, 0.96, 1.0), 0.35), 0.52);
  col += causticTint * caustic * surfaceMask * (0.40 + rMid * 0.38 + rTreble * 0.36 + rBeat * 0.42);

  // Diagonal sunlight shafts descending from upper-right surface.
  float rayCoord = p.x * 2.6 + (1.0 - uv.y) * 1.15;
  float rays = smoothstep(0.35, 0.92, fbm3(vec2(rayCoord * 1.8 - ph * 0.05, uv.y * 0.4)));
  float rayFalloff = smoothstep(0.10, 1.0, uv.y);
  col += mix(uColor2, vec3(0.90, 0.97, 1.0), 0.30) * rays * rayFalloff * (0.18 + rEnergy * 0.26 + rBeat * 0.18);
  return col;
}

// 6 — ECLIPSE: Clear, unmistakable total solar eclipse with radial corona streamers & diamond ring.
vec3 renderEclipse(vec2 p, float aspect, float ph, float rBass, float rMid, float rTreble, float rEnergy, float rBeat) {
  // Positioned clearly visible in the canvas even alongside album cover & lyrics split.
  vec2 center = vec2(0.06 * aspect, 0.02);
  vec2 dv = p - center;
  float r = length(dv);
  float angle = atan(dv.y, dv.x);

  float radius = 0.24 + rBass * 0.036 + rBeat * 0.032;
  float dist = r - radius;

  // Deep twilight sky + subtle background stars around the eclipsed sun.
  vec3 sky = uColor0 * 0.15 + vec3(0.01, 0.01, 0.018);
  float outsideMask = smoothstep(radius - 0.008, radius + 0.008, r);
  vec3 stars = starLayer(p + vec2(ph * 0.002, 0.0), 24.0, ph, 0.91, 0.0, rTreble) * smoothstep(radius + 0.08, radius + 0.42, r);

  // Radial solar corona streamers (ray-like plumes extending outward from the limb).
  vec2 angSample = vec2(cos(angle) * 2.2, sin(angle) * 2.2);
  float streamerNoise = fbm3(angSample * 1.8 + vec2(r * 1.5 - ph * 0.12, ph * 0.06));
  float fineRays = 0.55 + 0.45 * sin(angle * 11.0 + streamerNoise * 3.8 + ph * 0.15);
  float coronaReach = max(0.0, dist);
  float corona = exp(-coronaReach * 4.4) * (0.45 + 0.65 * streamerNoise) * fineRays;
  float haloWide = exp(-coronaReach * 1.65) * 0.26;

  // Crisp glowing solar limb (inner chromosphere ring).
  float chromo = exp(-abs(dist) * max(32.0, 52.0 - rBeat * 14.0)) * (0.85 + rBass * 0.48 + rBeat * 0.56);

  // Signature diamond-ring glint slowly drifting along upper-right limb.
  float glintAngle = 0.78 + sin(ph * 0.12) * 0.18;
  vec2 glintPos = center + vec2(cos(glintAngle), sin(glintAngle)) * (radius + 0.005);
  vec2 gd = p - glintPos;
  float glintDist = length(gd);
  float diamond = exp(-glintDist * 22.0) * 0.78
    + (exp(-abs(gd.x) * 48.0) * exp(-abs(gd.y) * 9.0) + exp(-abs(gd.y) * 48.0) * exp(-abs(gd.x) * 9.0)) * 0.34;

  vec3 coronaCol = mix(uColor3, uColor1, smoothstep(0.0, 0.38, coronaReach));
  vec3 hotCol = mix(uColor2, vec3(1.0, 0.96, 0.90), 0.55);

  vec3 outer = sky + stars * 0.52;
  outer += coronaCol * (corona * (0.76 + rMid * 0.44 + rEnergy * 0.36 + rBeat * 0.38) + haloWide * (1.0 + rBass * 0.45));
  outer += hotCol * chromo;
  outer += hotCol * diamond * (0.82 + rTreble * 0.52 + rBeat * 0.48);

  // Crisp dark moon silhouette (very faint earthshine inside umbra).
  vec3 umbra = uColor0 * 0.09 + vec3(0.008, 0.009, 0.014);
  return mix(umbra, outer, outsideMask);
}

// 7 — TERCIOPELO: Lush draped diagonal fabric folds with deep valleys & soft satin sheen.
vec3 renderVelvet(vec2 p, float ph, float rBass, float rMid, float rEnergy, float rBeat) {
  float diag = p.x * 0.80 + p.y * 0.60;
  float crossD = p.y * 0.80 - p.x * 0.60;

  float flow = fbm3(vec2(crossD * 1.4, diag * 0.8) + vec2(ph * 0.04, -ph * 0.03));
  float foldPhase = diag * 4.4 + (flow - 0.5) * (2.2 + rBass * 0.58 + rBeat * 0.42) + ph * 0.18;
  float fold = sin(foldPhase) * 0.68 + sin(foldPhase * 1.9 - crossD * 1.6) * 0.32;
  float slope = cos(foldPhase);

  float crest = smoothstep(-0.75, 0.85, fold);
  float satinSheen = pow(clamp(0.5 + 0.5 * slope, 0.0, 1.0), 3.4);
  float microWeave = 0.94 + 0.06 * vnoise(p * 32.0);

  vec3 shadowCol = uColor0 * 0.24;
  vec3 deepFabric = mix(uColor3 * 0.72, uColor1 * 0.85, crest);
  vec3 highlight = mix(uColor2, vec3(0.95, 0.94, 0.97), 0.22);

  vec3 col = mix(shadowCol, deepFabric, smoothstep(0.08, 0.94, crest)) * microWeave;
  col += highlight * satinSheen * (0.24 + rMid * 0.32 + rEnergy * 0.26 + rBeat * 0.34);
  return col;
}

vec3 renderStyle(int style, vec2 uv, vec2 p, float aspect, float ph, float rBass, float rMid, float rTreble, float rEnergy, float rBeat) {
  if (style == 1) return renderMagma(p, ph, rBass, rMid, rEnergy, rBeat);
  if (style == 2) return renderCrystal(p, aspect, ph, rBass, rMid, rTreble, rEnergy, rBeat);
  if (style == 3) return renderAurora(uv, p, ph, rBass, rMid, rTreble, rBeat);
  if (style == 4) return renderNebula(p, ph, rBass, rMid, rTreble, rEnergy, rBeat);
  if (style == 5) return renderOcean(uv, p, ph, rBass, rMid, rTreble, rEnergy, rBeat);
  if (style == 6) return renderEclipse(p, aspect, ph, rBass, rMid, rTreble, rEnergy, rBeat);
  if (style == 7) return renderVelvet(p, ph, rBass, rMid, rEnergy, rBeat);
  return renderSilk(p, aspect, ph, rBass, rMid, rTreble, rEnergy, rBeat);
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float ph = uPhase;

  float react = max(0.0, uReactivity);
  float rBass = clamp(uBass * react, 0.0, 1.85);
  float rMid = clamp(uMid * react, 0.0, 1.85);
  float rTreble = clamp(uTreble * react, 0.0, 1.85);
  float rEnergy = clamp(uEnergy * react, 0.0, 1.85);
  float rBeat = clamp(uBeat * react, 0.0, 1.65);

  // Expressive camera breath on kicks while keeping motion silky.
  float zoom = 1.0 - rBeat * 0.022 - rBass * 0.012;
  vec2 pZoom = p * zoom;

  vec3 col;
  if (uStyleMix >= 0.999 || uStyleA == uStyleB) {
    col = renderStyle(uStyleB, uv, pZoom, aspect, ph, rBass, rMid, rTreble, rEnergy, rBeat);
  } else {
    float t = smoothstep(0.0, 1.0, uStyleMix);
    vec3 a = renderStyle(uStyleA, uv, pZoom, aspect, ph, rBass, rMid, rTreble, rEnergy, rBeat);
    vec3 b = renderStyle(uStyleB, uv, pZoom, aspect, ph, rBass, rMid, rTreble, rEnergy, rBeat);
    col = mix(a, b, t);
  }

  // Soft filmic tone-mapping + refined desaturation for a calm, deep Apple-Music-like canvas.
  col = max(col, vec3(0.0));
  col = col / (1.0 + col * 0.45);
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, 0.76);

  // Keep true album richness while gently anchoring the lyrics column for crisp readability.
  float rightShade = mix(1.0, 0.68, smoothstep(0.42, 0.96, uv.x));
  float vignette = mix(0.58, 1.0, 1.0 - smoothstep(0.40, 1.32, length((uv - 0.5) * vec2(1.06, 1.20))));
  col *= rightShade * vignette;
  col *= 0.82 + rEnergy * 0.24 + rBeat * 0.18;

  // Subtle triangular dithering eliminates 8-bit gradient banding.
  float n1 = hash(gl_FragCoord.xy + fract(ph) * 13.7);
  float n2 = hash(gl_FragCoord.xy * 1.37 - fract(ph) * 9.3);
  col += (n1 + n2 - 1.0) * (1.6 / 255.0);

  fragColor = vec4(max(col, vec3(0.018, 0.018, 0.024)), 1.0);
}
`;
