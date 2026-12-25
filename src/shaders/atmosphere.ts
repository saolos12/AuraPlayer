export const VERT_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Multi-style cover-reactive atmospheric shader driven by monotonic integrated phase
// (zero jitter on audio spikes) and the 4 real colors extracted from the active cover art.
// Styles: 0 = silk (Seda), 1 = magma (Magma), 2 = crystal (Cristal traslúcido), 3 = aurora (Aurora),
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
uniform vec3 uColor0;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform int uStyleA;
uniform int uStyleB;
uniform float uStyleMix;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

vec2 hash2(vec2 p) {
  return fract(sin(vec2(
    dot(p, vec2(127.1, 311.7)),
    dot(p, vec2(269.5, 183.3))
  )) * 43758.5453123);
}

// Smooth silk liquid mesh (5 drifting Lissajous chromatic fields).
vec3 renderSilk(vec2 p, float aspect, float ph) {
  vec2 w = p;
  w.x += 0.14 * sin(p.y * 2.2 + ph * 0.55) + 0.07 * cos(p.x * 1.9 - ph * 0.37);
  w.y += 0.14 * cos(p.x * 2.1 - ph * 0.48) + 0.07 * sin(p.y * 1.8 + ph * 0.41);

  vec2 c1 = vec2(-0.34 * aspect + 0.16 * sin(ph * 0.43), 0.18 + 0.16 * cos(ph * 0.31));
  vec2 c2 = vec2( 0.28 * aspect + 0.18 * cos(ph * 0.37), -0.16 + 0.18 * sin(ph * 0.29));
  vec2 c3 = vec2(-0.08 * aspect + 0.22 * sin(ph * 0.27 + 1.8), -0.26 + 0.14 * cos(ph * 0.41));
  vec2 c4 = vec2( 0.14 * aspect + 0.20 * cos(ph * 0.33 + 3.2),  0.24 + 0.14 * sin(ph * 0.39));
  vec2 c5 = vec2(-0.22 * aspect + 0.10 * cos(ph * 0.23), -0.05 + 0.12 * sin(ph * 0.26));

  float spread = 1.65 - uBass * 0.28 - uEnergy * 0.14;
  float w0 = 0.52;
  float w1 = exp(-dot(w - c1, w - c1) * spread * 1.15) * (1.28 + uBass * 0.42);
  float w2 = exp(-dot(w - c2, w - c2) * spread * 1.25) * (1.12 + uMid * 0.28);
  float w3 = exp(-dot(w - c3, w - c3) * spread * 1.18) * (1.05 + uEnergy * 0.25);
  float w4 = exp(-dot(w - c4, w - c4) * spread * 1.32) * (0.98 + uTreble * 0.22);
  float w5 = exp(-dot(w - c5, w - c5) * spread * 1.45) * 0.72;

  float total = w0 + w1 + w2 + w3 + w4 + w5;
  return (
    uColor0 * w0 +
    uColor1 * w1 +
    uColor2 * w2 +
    uColor3 * w3 +
    mix(uColor1, uColor2, 0.5) * w4 +
    uColor2 * w5
  ) / total;
}

// Smooth rotated harmonic field for viscous molten lava flow.
float magmaField(vec2 p, float ph) {
  vec2 q = p;
  q += 0.34 * vec2(sin(p.y * 2.1 + ph * 0.34), cos(p.x * 2.0 - ph * 0.29));
  q += 0.18 * vec2(cos(q.y * 3.7 - ph * 0.43), sin(q.x * 3.5 + ph * 0.38));

  float v = sin(q.x * 2.6 + q.y * 1.9 + ph * 0.24) * 0.50;
  v += cos(q.x * 3.4 - q.y * 2.8 - ph * 0.31) * 0.30;
  v += sin((q.x * 1.2 - q.y * 4.1) + ph * 0.22) * 0.20;
  return v;
}

// Magma: dark cooled cover-tinted crust crossed by glowing molten veins.
vec3 renderMagma(vec2 p, float ph) {
  float f1 = magmaField(p * 1.18, ph * 0.85);
  float f2 = magmaField(p * 1.85 + vec2(1.7, -1.2), ph * 0.62 + 2.1);

  float vein1 = pow(clamp(1.0 - abs(f1), 0.0, 1.0), 3.0);
  float vein2 = pow(clamp(1.0 - abs(f2), 0.0, 1.0), 3.8);
  float core = pow(clamp(1.0 - abs(f1 * 0.85 + f2 * 0.35), 0.0, 1.0), 6.2);

  // Cooled crust retains deep album base hue.
  float crustShade = smoothstep(-0.85, 0.9, f1 * 0.7 + f2 * 0.3);
  vec3 crust = mix(uColor0 * 0.38, uColor0 * 0.85 + uColor3 * 0.18, crustShade);

  // Flowing magma glow across cover palette.
  float pulse = 0.86 + uBass * 0.45 + uEnergy * 0.22;
  vec3 lavaMid = mix(uColor3, uColor1, smoothstep(-0.6, 0.6, f2));
  vec3 lavaHot = mix(uColor1, uColor2 * 1.38 + vec3(0.08, 0.05, 0.03), 0.65);

  vec3 col = crust;
  col += lavaMid * (vein1 * 0.68 + vein2 * 0.42) * pulse;
  col += lavaHot * (core * 0.92 + vein1 * vein2 * 0.55) * (0.9 + uBass * 0.36);

  // Subtle slow ambient heat pockets.
  float heat = exp(-dot(p - vec2(-0.25, 0.08 * sin(ph * 0.3)), p - vec2(-0.25, 0.08 * sin(ph * 0.3))) * 1.8);
  col += uColor1 * heat * (0.14 + uEnergy * 0.12);
  return col;
}

// Translucent crystal prisms: Voronoi facets with soft internal refraction & specular edges.
vec3 renderCrystal(vec2 p, float aspect, float ph) {
  vec2 scaleP = p * 2.55;
  vec2 n = floor(scaleP);
  vec2 f = fract(scaleP);

  float d1 = 8.0;
  float d2 = 8.0;
  vec2 bestOffset = vec2(0.0);
  vec2 bestId = vec2(0.0);

  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 cellId = n + g;
      vec2 rnd = hash2(cellId);
      vec2 o = 0.5 + 0.38 * sin(ph * (0.28 + rnd.x * 0.22) + 6.2831 * rnd);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestOffset = r;
        bestId = cellId;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }

  float sd1 = sqrt(d1);
  float sd2 = sqrt(d2);
  float edge = sd2 - sd1;

  // Per-facet refractive UV displacement sampling the smooth cover field.
  vec2 cellRand = hash2(bestId + 17.3);
  vec2 refractDir = normalize(bestOffset + vec2(0.0001));
  vec2 refracted = p + refractDir * (0.09 + 0.06 * (cellRand.x - 0.5));
  vec3 base = renderSilk(refracted, aspect, ph * 0.55);

  // Subtle internal glass tint variation per prism face.
  float tintPick = fract(cellRand.x + cellRand.y * 0.5);
  vec3 tint = mix(uColor3, mix(uColor1, uColor2, cellRand.y), tintPick);
  float facetGrad = 0.5 + 0.5 * dot(refractDir, normalize(vec2(0.6, 0.8)));

  vec3 glass = mix(base * 0.78, tint * (0.68 + 0.36 * facetGrad), 0.34);

  // Soft translucent depth sheen near facet interiors.
  float depth = smoothstep(0.0, 0.62, edge);
  glass *= mix(0.76, 1.08, depth);

  // Crisp, restrained specular ridge along prism bevels.
  float ridge = smoothstep(0.095, 0.0, edge);
  float fineRim = smoothstep(0.022, 0.0, edge);
  float glint = 0.5 + 0.5 * sin(ph * 0.55 + cellRand.x * 12.0 + p.x * 2.0 - p.y * 1.6);

  vec3 specCol = mix(uColor2, vec3(0.95, 0.96, 1.0), 0.42);
  glass += specCol * ridge * (0.14 + uMid * 0.16 + 0.08 * glint);
  glass += specCol * fineRim * (0.28 + uTreble * 0.24);

  return glass;
}

// Aurora: layered vertical-diagonal shimmering curtains over deep album night sky.
vec3 renderAurora(vec2 uv, vec2 p, float ph) {
  // Deep base sky retaining cover hue.
  vec3 sky = mix(uColor0 * 0.44, uColor0 * 0.88 + uColor3 * 0.14, 1.0 - uv.y * 0.65);

  vec3 curtains = vec3(0.0);
  // Slight diagonal tilt for graceful cinematic sweep across split screen.
  float tx = p.x * 0.92 + p.y * 0.28;
  float ty = p.y * 0.96 - p.x * 0.14;

  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float speed = 0.28 + fi * 0.09;
    float wave =
      sin(tx * (1.7 + fi * 0.42) + ph * speed + fi * 1.9) * (0.18 + 0.03 * fi) +
      cos(tx * (3.1 + fi * 0.55) - ph * (speed * 0.7) + fi * 0.8) * 0.07;

    float centerY = -0.14 + fi * 0.12 + wave;
    float distY = ty - centerY;

    // Asymmetric curtain: crisp bottom edge rising smoothly into soft ethereal trail.
    float lower = smoothstep(-0.11, 0.0, distY);
    float upper = exp(-max(distY, 0.0) * (3.1 - fi * 0.22));
    float band = lower * upper;

    // Vertical luminous folds shimmering smoothly with mid/treble.
    float folds = 0.58 + 0.42 * sin(tx * (7.5 + fi * 2.1) + ph * (0.35 + fi * 0.11) + wave * 6.0);
    float shimmer = 0.82 + 0.18 * cos(tx * 14.0 - ph * 0.65 + fi * 2.3);

    vec3 cCol = i == 0 ? uColor1 : (i == 1 ? uColor2 : (i == 2 ? uColor3 : mix(uColor1, uColor2, 0.55)));
    float energyBoost = i == 0 ? (0.88 + uBass * 0.34) : (0.82 + uMid * 0.26 + uTreble * 0.18);
    curtains += cCol * band * folds * shimmer * energyBoost * (0.48 - fi * 0.05);
  }

  return sky + curtains;
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

// Nebula: swirled volumetric cosmic gas clouds with subtle shimmering starlight glints.
vec3 renderNebula(vec2 p, float ph) {
  vec2 q = rot2(ph * 0.045) * p;

  // Three smooth domain-warped harmonic layers for organic interstellar gas filaments.
  vec2 w1 = q + 0.36 * vec2(sin(q.y * 1.9 + ph * 0.24), cos(q.x * 1.8 - ph * 0.21));
  float g1 = 0.5 + 0.5 * (
    sin(w1.x * 2.3 + ph * 0.19) * cos(w1.y * 2.1 - ph * 0.17) +
    0.45 * sin((w1.x - w1.y) * 3.1 + ph * 0.22)
  );
  g1 = clamp(g1, 0.0, 1.0);

  vec2 w2 = rot2(0.85) * w1 + 0.22 * vec2(cos(w1.y * 3.4 - ph * 0.31), sin(w1.x * 3.2 + ph * 0.28));
  float g2 = 0.5 + 0.5 * sin(w2.x * 3.8 + w2.y * 2.9 - ph * 0.26);
  g2 = pow(clamp(g2, 0.0, 1.0), 1.65);

  vec2 w3 = rot2(-1.1) * p + 0.28 * vec2(sin(w2.x * 2.6 + ph * 0.22), cos(w2.y * 2.8 - ph * 0.19));
  float core = exp(-dot(w3 - vec2(-0.18, 0.06), w3 - vec2(-0.18, 0.06)) * (2.1 - uBass * 0.35));

  vec3 space = uColor0 * 0.36;
  vec3 ionized = mix(uColor3, uColor1, smoothstep(0.18, 0.86, g1));
  vec3 wisps = mix(uColor1, uColor2 * 1.24, g2);

  vec3 col = space;
  col += ionized * pow(g1, 1.7) * (0.58 + uMid * 0.22);
  col += wisps * g2 * (0.44 + uEnergy * 0.24);
  col += mix(uColor2, vec3(0.95, 0.96, 1.0), 0.18) * core * (0.34 + uBass * 0.26);

  // Restrained drifting starlight glints gated smoothly so they shimmer without strobing.
  vec2 starGrid = floor((p + vec2(ph * 0.012, -ph * 0.008)) * 18.0);
  vec2 starLocal = fract((p + vec2(ph * 0.012, -ph * 0.008)) * 18.0) - 0.5;
  vec2 rnd = hash2(starGrid);
  if (rnd.x > 0.84) {
    vec2 sOff = (rnd - 0.5) * 0.55;
    float d = length(starLocal - sOff);
    float twinkle = 0.45 + 0.55 * sin(ph * (1.2 + rnd.y * 1.4) + rnd.x * 31.0);
    float star = smoothstep(0.11, 0.0, d) * twinkle;
    col += mix(uColor2, vec3(1.0), 0.55) * star * (0.32 + uTreble * 0.45);
  }
  return col;
}

// Ocean: deep underwater gradient overlaid with dual counter-drifting caustic light networks.
vec3 renderOcean(vec2 uv, vec2 p, float ph) {
  float depthGrad = clamp(uv.y, 0.0, 1.0);
  vec3 water = mix(uColor0 * 0.44, uColor0 * 0.88 + uColor3 * 0.22, depthGrad);

  // First caustic network drifting diagonally rightward.
  vec2 cA = p * 2.4 + vec2(ph * 0.18, -ph * 0.12);
  cA += 0.24 * vec2(sin(cA.y * 1.9 + ph * 0.34), cos(cA.x * 1.8 - ph * 0.29));
  float nA = sin(cA.x * 2.7 + sin(cA.y * 2.2 + ph * 0.3)) * cos(cA.y * 2.5 - ph * 0.26);

  // Second counter-drifting caustic network.
  vec2 cB = rot2(0.72) * (p * 2.9) - vec2(ph * 0.15, ph * 0.14);
  cB += 0.20 * vec2(cos(cB.y * 2.1 - ph * 0.31), sin(cB.x * 2.0 + ph * 0.27));
  float nB = sin(cB.x * 2.4 - cos(cB.y * 2.3 + ph * 0.24)) * cos(cB.y * 2.8 + ph * 0.22);

  float caustic = pow(clamp(1.0 - abs(nA + nB * 0.85), 0.0, 1.0), 3.6);
  float surfaceBias = smoothstep(0.05, 0.95, depthGrad) * 0.72 + 0.28;

  vec3 causticTint = mix(uColor1, uColor2 * 1.18, smoothstep(-0.3, 0.7, nA - nB));
  vec3 col = water + causticTint * caustic * surfaceBias * (0.62 + uMid * 0.28 + uTreble * 0.24);

  // Gentle soft sunlight shafts descending from top-left.
  float rays = 0.5 + 0.5 * sin((p.x * 3.8 + p.y * 1.4) + ph * 0.22);
  col += uColor2 * pow(rays, 4.0) * smoothstep(0.2, 1.0, uv.y) * (0.14 + uEnergy * 0.10);
  return col;
}

// Eclipse: dark gravitational umbra core framed by a breathing plasma corona.
vec3 renderEclipse(vec2 p, float aspect, float ph) {
  vec2 center = vec2(-0.14 * aspect, 0.02);
  vec2 dVec = p - center;
  float r = length(dVec);
  float angle = atan(dVec.y, dVec.x);

  float plasma =
    0.028 * sin(angle * 3.0 + ph * 0.52) +
    0.018 * cos(angle * 5.0 - ph * 0.37) +
    0.012 * sin(angle * 8.0 + ph * 0.64);

  float ringRadius = 0.34 + uBass * 0.045 + plasma * (0.75 + uEnergy * 0.55);
  float ringDist = r - ringRadius;

  // Deep umbra interior with very faint ambient cover tint.
  float umbraMask = smoothstep(ringRadius - 0.035, ringRadius + 0.01, r);
  vec3 umbra = uColor0 * 0.34;

  // Luminous corona ring + outer atmospheric halo.
  float coronaTight = exp(-abs(ringDist) * 18.0) * (1.05 + uBass * 0.36);
  float haloMid = exp(-max(ringDist, 0.0) * 4.2) * (0.68 + uMid * 0.28);
  float haloWide = exp(-max(ringDist, 0.0) * 1.75) * (0.42 + uEnergy * 0.22);

  float swirl = 0.5 + 0.5 * sin(angle * 2.0 - r * 3.5 + ph * 0.32);
  vec3 outerTint = mix(uColor3, uColor1, swirl);
  vec3 hotTint = mix(uColor1, uColor2 * 1.32, 0.68);

  vec3 space = uColor0 * 0.38;
  vec3 glow =
    space +
    outerTint * haloWide +
    mix(uColor1, uColor2, 0.45) * haloMid +
    hotTint * coronaTight;

  return mix(umbra, glow, umbraMask) + hotTint * exp(-abs(ringDist) * 28.0) * (0.35 + uTreble * 0.22);
}

// Velvet: lush flowing diagonal fabric folds with anisotropic iridescent sheen.
vec3 renderVelvet(vec2 p, float ph) {
  float diag = p.x * 0.84 + p.y * 0.54;
  float crossD = p.y * 0.84 - p.x * 0.54;

  float w1 = sin(diag * 3.6 + 0.65 * sin(crossD * 2.1 + ph * 0.26) + ph * 0.34);
  float w2 = sin(diag * 6.2 - 0.45 * cos(crossD * 2.8 - ph * 0.22) - ph * 0.27);
  float fold = w1 * 0.64 + w2 * 0.36;

  // Smooth analytic-like slope gives soft satin highlight along fold crests.
  float slope = cos(diag * 3.6 + 0.65 * sin(crossD * 2.1 + ph * 0.26) + ph * 0.34);
  float sheen = pow(clamp(0.5 + 0.5 * slope, 0.0, 1.0), 3.2);
  float deepCrease = smoothstep(-0.95, 0.9, fold);

  vec3 base = mix(uColor0 * 0.42, uColor3 * 0.88, deepCrease);
  vec3 midFabric = mix(uColor1, uColor2, 0.5 + 0.5 * sin(crossD * 1.9 + ph * 0.19));
  vec3 col = mix(base, midFabric * (0.78 + uEnergy * 0.22), smoothstep(0.15, 0.92, deepCrease) * 0.62);
  col += mix(uColor2, vec3(0.96, 0.95, 0.98), 0.22) * sheen * (0.28 + uBass * 0.18 + uMid * 0.14);

  // Subtle broad plush warmth drifting gently across the silk-velvet weave.
  float bloom = exp(-dot(p - vec2(0.12 * sin(ph * 0.23), 0.1 * cos(ph * 0.19)), p - vec2(0.12 * sin(ph * 0.23), 0.1 * cos(ph * 0.19))) * 1.45);
  col += uColor1 * bloom * (0.14 + uEnergy * 0.10);
  return col;
}

vec3 renderStyle(int style, vec2 uv, vec2 p, float aspect, float ph) {
  if (style == 1) return renderMagma(p, ph);
  if (style == 2) return renderCrystal(p, aspect, ph);
  if (style == 3) return renderAurora(uv, p, ph);
  if (style == 4) return renderNebula(p, ph);
  if (style == 5) return renderOcean(uv, p, ph);
  if (style == 6) return renderEclipse(p, aspect, ph);
  if (style == 7) return renderVelvet(p, ph);
  return renderSilk(p, aspect, ph);
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float ph = uPhase;

  vec3 col;
  if (uStyleMix >= 0.999 || uStyleA == uStyleB) {
    col = renderStyle(uStyleB, uv, p, aspect, ph);
  } else {
    float t = smoothstep(0.0, 1.0, uStyleMix);
    vec3 a = renderStyle(uStyleA, uv, p, aspect, ph);
    vec3 b = renderStyle(uStyleB, uv, p, aspect, ph);
    col = mix(a, b, t);
  }

  // Keep true album richness while gently anchoring the lyrics column for crisp readability.
  float rightShade = mix(1.0, 0.68, smoothstep(0.42, 0.96, uv.x));
  float vignette = mix(0.60, 1.0, 1.0 - smoothstep(0.38, 1.28, length((uv - 0.5) * vec2(1.08, 1.22))));
  col *= rightShade * vignette;
  col *= 0.92 + uEnergy * 0.16;

  // Subtle triangular dithering eliminates 8-bit gradient banding.
  float n1 = hash(gl_FragCoord.xy + fract(ph) * 13.7);
  float n2 = hash(gl_FragCoord.xy * 1.37 - fract(ph) * 9.3);
  col += (n1 + n2 - 1.0) * (1.6 / 255.0);

  fragColor = vec4(max(col, vec3(0.02, 0.02, 0.026)), 1.0);
}
`;
