// Manhattan World loader, procedural PBR materials, sky/PMREM lighting,
// river water shader, 45 CC0 NYC landmarks, instanced Polyfork street props,
// and 2D spatial-hash building collider.
//
// Three.js r188 notes:
// - Uses THREE.PCFShadowMap (PCFSoftShadowMap was removed in r186).
// - Uses procedural ShaderMaterial sky dome + PMREMGenerator.fromScene()
//   for zero-download reflections across Day / Dusk / Night (no RGBELoader).

import * as THREE from 'three';
import { Water } from 'three/addons/objects/Water.js';
import { LANDMARKS, latLonToWorld, worldToLatLon } from './config.js';

const CULL_RADIUS = 1480;
const CULL_RADIUS_SQ = CULL_RADIUS * CULL_RADIUS;
const SHADOW_CAST_CHUNK_DIST_SQ = 0;
const CHUNK_BATCH_SIZE = 4;
const LANDMARK_BATCH_SIZE = 4;
const INITIAL_PRIORITY_CHUNKS = 44;

const TIME_PRESETS = {
  dusk: {
    zenith: 0x1b2d5e,
    mid: 0x48588c,
    horizon: 0xe6976c,
    sunGlow: 0xffd7a0,
    ground: 0x262b38,
    cloudTint: 0xffc6a2,
    stars: 0.15,
    cityGlow: 0.45,
    sunDir: new THREE.Vector3(-0.58, 0.34, 0.74).normalize(),
    sunColor: 0xffc08c,
    sunIntensity: 2.10,
    hemiSky: 0x8caad9,
    hemiGround: 0x393d4a,
    hemiIntensity: 1.10,
    fillColor: 0x86c5f4,
    fillIntensity: 0.55,
    fogColor: 0x5c6482,
    fogDensity: 0.00048,
    waterSun: 0xffc88a,
    waterColor: 0x133554,
    waterDistortion: 2.2,
    wallEmissive: 0.46,
    landmarkNeon: 0.58,
    landmarkWindow: 0.30,
    lampBulb: 1.45,
    roadRoughness: 0.88,
    roadMetalness: 0.04,
    exposure: 0.98,
  },
  night: {
    zenith: 0x0a132c,
    mid: 0x192952,
    horizon: 0x323d6b,
    sunGlow: 0xa4c6ff,
    ground: 0x141826,
    cloudTint: 0x465282,
    stars: 0.85,
    cityGlow: 0.65,
    sunDir: new THREE.Vector3(0.45, 0.52, -0.72).normalize(),
    sunColor: 0x9fc2ff,
    sunIntensity: 1.05,
    hemiSky: 0x4b6298,
    hemiGround: 0x282d3e,
    hemiIntensity: 1.02,
    fillColor: 0x70a8ff,
    fillIntensity: 0.48,
    fogColor: 0x1b2540,
    fogDensity: 0.00054,
    waterSun: 0x8ec0ff,
    waterColor: 0x0a1d36,
    waterDistortion: 1.8,
    wallEmissive: 0.72,
    landmarkNeon: 0.78,
    landmarkWindow: 0.48,
    lampBulb: 1.85,
    roadRoughness: 0.78,
    roadMetalness: 0.06,
    exposure: 1.04,
  },
  day: {
    zenith: 0x2682ee,
    mid: 0x67b6ff,
    horizon: 0xc2e6ff,
    sunGlow: 0xfff8de,
    ground: 0x8a95a3,
    cloudTint: 0xffffff,
    stars: 0.0,
    cityGlow: 0.03,
    sunDir: new THREE.Vector3(-0.46, 0.74, 0.49).normalize(),
    sunColor: 0xfff4de,
    sunIntensity: 2.80,
    hemiSky: 0x99d0ff,
    hemiGround: 0x7c7970,
    hemiIntensity: 1.42,
    fillColor: 0xbce0ff,
    fillIntensity: 0.65,
    fogColor: 0xc7e3fb,
    fogDensity: 0.00017,
    waterSun: 0xfff8e2,
    waterColor: 0x1d85c4,
    waterDistortion: 1.6,
    wallEmissive: 0.06,
    landmarkNeon: 0.55,
    landmarkWindow: 0.05,
    lampBulb: 0.06,
    roadColor: 0x626a78,
    landColor: 0xe3dfd6,
    parkColor: 0x62ba5e,
    roofColor: 0x8b95a6,
    roadRoughness: 0.88,
    roadMetalness: 0.03,
    exposure: 1.09,
  },
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function getMaxAnisotropy(renderer) {
  const max = renderer?.capabilities?.getMaxAnisotropy?.() || 4;
  return Math.max(1, Math.min(8, max));
}

function configureTexture(canvas, { isColor = false, anisotropy = 4, repeatX = 1, repeatY = 1 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Procedural Sky Dome (shared shader for live scene & PMREM environment bake)
// ---------------------------------------------------------------------------
function createSkyMaterial(preset) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(preset.zenith) },
      uMid: { value: new THREE.Color(preset.mid) },
      uHorizon: { value: new THREE.Color(preset.horizon) },
      uSunGlow: { value: new THREE.Color(preset.sunGlow) },
      uGround: { value: new THREE.Color(preset.ground) },
      uCloudTint: { value: new THREE.Color(preset.cloudTint) },
      uSunDir: { value: preset.sunDir.clone() },
      uStars: { value: preset.stars },
      uCityGlow: { value: preset.cityGlow },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunGlow;
      uniform vec3 uGround;
      uniform vec3 uCloudTint;
      uniform vec3 uSunDir;
      uniform float uStars;
      uniform float uCityGlow;
      uniform float uTime;

      varying vec3 vDir;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          v += amp * noise2(p);
          p *= 2.03;
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;

        // Multi-stop twilight/day/night gradient
        vec3 sky;
        if (h >= 0.0) {
          float t1 = smoothstep(0.0, 0.24, h);
          float t2 = smoothstep(0.18, 0.85, h);
          sky = mix(uHorizon, uMid, t1);
          sky = mix(sky, uZenith, t2);
        } else {
          float tg = smoothstep(0.0, -0.35, h);
          sky = mix(uHorizon * 0.65, uGround, tg);
        }

        // Subtle horizon neon/amber city glow band
        float band = exp(-abs(h - 0.02) * 14.0) * uCityGlow;
        vec3 cityTint = mix(vec3(1.0, 0.48, 0.38), vec3(0.42, 0.72, 1.0), 0.5 + 0.5 * sin(d.x * 3.1 + d.z * 2.3));
        sky += cityTint * band * 0.22;

        // Sun / Moon disc + atmospheric halo
        float sunCos = max(dot(d, normalize(uSunDir)), 0.0);
        float halo = pow(sunCos, 6.0) * 0.42 + pow(sunCos, 42.0) * 0.55;
        float disc = smoothstep(0.9985, 0.9996, sunCos) * 2.4;
        sky += uSunGlow * (halo + disc) * smoothstep(-0.15, 0.04, h);

        // Soft drifting cloud wisps
        if (h > 0.03) {
          vec2 cuv = (d.xz / (h + 0.22)) * 1.45 + vec2(uTime * 0.004, uTime * 0.0015);
          float c = fbm(cuv);
          float mask = smoothstep(0.50, 0.80, c) * smoothstep(0.03, 0.20, h) * (1.0 - smoothstep(0.65, 0.98, h) * 0.55);
          vec3 litCloud = mix(uCloudTint, uSunGlow, pow(sunCos, 4.0) * 0.7);
          sky = mix(sky, litCloud, mask * 0.38);
        }

        // Crisp starfield for dusk / night
        if (uStars > 0.01 && h > 0.04) {
          vec3 sp = floor(d * 260.0);
          float rnd = hash31(sp);
          if (rnd > 0.9965) {
            float twinkle = 0.65 + 0.35 * sin(uTime * 1.8 + rnd * 213.0);
            float br = (rnd - 0.9965) / 0.0035;
            sky += vec3(0.86, 0.92, 1.0) * br * twinkle * uStars * smoothstep(0.04, 0.28, h) * 1.6;
          }
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
}

function bakeSkyEnvironment(pmremGenerator, preset) {
  const skyScene = new THREE.Scene();
  const skyMat = createSkyMaterial(preset);
  const skySphere = new THREE.Mesh(new THREE.SphereGeometry(80, 24, 16), skyMat);
  skyScene.add(skySphere);

  // Subtle Manhattan bounce ring inside PMREM scene so metallic cars & glass catch crisp horizon accents
  const ringGeo = new THREE.RingGeometry(24, 34, 32);
  const ringMat = new THREE.MeshBasicMaterial({
    color: preset.sunColor,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -4;
  skyScene.add(ring);

  const rt = pmremGenerator.fromScene(skyScene, 0.025);
  skySphere.geometry.dispose();
  skyMat.dispose();
  ringGeo.dispose();
  ringMat.dispose();
  return rt;
}

// ---------------------------------------------------------------------------
// Procedural Canvas PBR Textures
// ---------------------------------------------------------------------------
function createSkyscraperTextures(anisotropy) {
  const W = 512;
  const H = 512;
  const rand = mulberry32(420758);

  const cMap = document.createElement('canvas');
  cMap.width = W;
  cMap.height = H;
  const ctxA = cMap.getContext('2d');

  const cEmit = document.createElement('canvas');
  cEmit.width = W;
  cEmit.height = H;
  const ctxE = cEmit.getContext('2d');

  const cRough = document.createElement('canvas');
  cRough.width = W;
  cRough.height = H;
  const ctxR = cRough.getContext('2d');

  // Architectural curtain wall base (albedo), black unlit emissive, matte frame roughness
  ctxA.fillStyle = '#333b4a';
  ctxA.fillRect(0, 0, W, H);
  ctxE.fillStyle = '#000000';
  ctxE.fillRect(0, 0, W, H);
  ctxR.fillStyle = 'rgb(208,208,208)'; // matte aluminum/stone mullions (~0.82)
  ctxR.fillRect(0, 0, W, H);

  // Finer realistic Manhattan curtain-wall grid (12 bays x 10 floors per tile)
  const cols = 12;
  const rows = 10;
  const cellW = W / cols;
  const cellH = H / rows;

  const warmPalette = ['#ffca7a', '#ffad4d', '#ffe1a8', '#fff2d8', '#ffc06b'];
  const coolPalette = ['#bfe8ff', '#8ad6ff', '#d8f1ff', '#9be2f5'];
  const accentPalette = ['#ff94c8', '#78f5e0'];

  for (let r = 0; r < rows; r++) {
    // Bottom UV row sits at top of canvas flipped=false -> canvas y near H is v=0 (ground/storefront band!)
    const isGroundBand = r === rows - 1;
    const y0 = Math.round(r * cellH);
    const y1 = Math.round((r + 1) * cellH);
    const bh = y1 - y0;

    // Horizontal architectural spandrel panel
    ctxA.fillStyle = isGroundBand ? '#465063' : r % 3 === 0 ? '#3a4354' : '#2f3746';
    ctxA.fillRect(0, y0, W, bh);
    // Subtle top highlight bevel on floor slab
    ctxA.fillStyle = 'rgba(200,218,240,0.12)';
    ctxA.fillRect(0, y0, W, 3);
    ctxA.fillStyle = 'rgba(10,14,22,0.35)';
    ctxA.fillRect(0, y1 - 3, W, 3);

    const padX = isGroundBand ? 3 : 4;
    const padTop = isGroundBand ? 4 : 6;
    const padBot = isGroundBand ? 3 : 7;

    for (let c = 0; c < cols; c++) {
      const x0 = Math.round(c * cellW);
      const x1 = Math.round((c + 1) * cellW);
      const wx = x0 + padX;
      const wy = y0 + padTop;
      const ww = Math.max(4, x1 - x0 - padX * 2);
      const wh = Math.max(6, bh - padTop - padBot);

      // Subtle glass curtain wall gradient per pane
      const shade = 0.8 + rand() * 0.4;
      const gr = Math.round(36 * shade);
      const gg = Math.round(52 * shade);
      const gb = Math.round(78 * shade);
      const grad = ctxA.createLinearGradient(wx, wy, wx, wy + wh);
      grad.addColorStop(0, `rgb(${Math.min(255, gr + 26)},${Math.min(255, gg + 32)},${Math.min(255, gb + 42)})`);
      grad.addColorStop(0.55, `rgb(${gr},${gg},${gb})`);
      grad.addColorStop(1, `rgb(${Math.max(0, gr - 14)},${Math.max(0, gg - 14)},${Math.max(0, gb - 16)})`);
      ctxA.fillStyle = grad;
      ctxA.fillRect(wx, wy, ww, wh);

      // Fine vertical center mullion inside glass bay
      ctxA.fillStyle = 'rgba(20,26,38,0.45)';
      ctxA.fillRect(wx + Math.floor(ww * 0.5), wy, 2, wh);

      // Reflective glossy glass pane in roughnessMap (dark = mirror-like)
      const roughVal = Math.round(22 + rand() * 28); // 0.09..0.20
      ctxR.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
      ctxR.fillRect(wx, wy, ww, wh);

      // Calm ~26% of office panes softly lit; ground band ~48%
      const litChance = isGroundBand ? 0.48 : 0.26;
      const roll = rand();
      if (roll < litChance) {
        const pick = rand();
        let color;
        if (isGroundBand) {
          color = pick < 0.78
            ? warmPalette[Math.floor(rand() * warmPalette.length)]
            : coolPalette[Math.floor(rand() * coolPalette.length)];
        } else if (pick < 0.66) {
          color = warmPalette[Math.floor(rand() * warmPalette.length)];
        } else if (pick < 0.96) {
          color = coolPalette[Math.floor(rand() * coolPalette.length)];
        } else {
          color = accentPalette[Math.floor(rand() * accentPalette.length)];
        }

        const brightness = isGroundBand ? 0.58 + rand() * 0.20 : 0.30 + rand() * 0.38;
        ctxE.save();
        ctxE.globalAlpha = brightness;
        const eGrad = ctxE.createLinearGradient(wx, wy, wx, wy + wh);
        eGrad.addColorStop(0, color);
        eGrad.addColorStop(0.18, color);
        eGrad.addColorStop(1, color);
        ctxE.fillStyle = eGrad;
        ctxE.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);

        // Occasional horizontal blind / silhouette band inside lit offices
        if (!isGroundBand && rand() < 0.42) {
          ctxE.globalAlpha = brightness * 0.45;
          ctxE.fillStyle = '#090c14';
          ctxE.fillRect(wx + 1, wy + Math.floor(wh * (0.28 + rand() * 0.42)), ww - 2, Math.floor(wh * 0.25));
        }

        // Subtle lit reflection boost on albedo too so daytime lit windows look rich
        ctxA.globalAlpha = 0.22;
        ctxA.fillStyle = color;
        ctxA.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
        ctxE.restore();
      } else if (rand() < 0.25) {
        // Subtle venetian blind texture in unlit panes
        ctxA.fillStyle = 'rgba(120,140,170,0.14)';
        ctxA.fillRect(wx + 1, wy + 1, ww - 2, Math.floor(wh * 0.32));
      }
    }
  }

  return {
    map: configureTexture(cMap, { isColor: true, anisotropy }),
    emissiveMap: configureTexture(cEmit, { isColor: true, anisotropy }),
    roughnessMap: configureTexture(cRough, { isColor: false, anisotropy }),
  };
}

function createRoadTextures(anisotropy) {
  const S = 256;
  const rand = mulberry32(99123);

  const cMap = document.createElement('canvas');
  cMap.width = S;
  cMap.height = S;
  const ctxA = cMap.getContext('2d');

  const cRough = document.createElement('canvas');
  cRough.width = S;
  cRough.height = S;
  const ctxR = cRough.getContext('2d');

  // Dark charcoal Manhattan asphalt base
  ctxA.fillStyle = '#232732';
  ctxA.fillRect(0, 0, S, S);
  ctxR.fillStyle = 'rgb(198,198,198)'; // dry aggregate (~0.78)
  ctxR.fillRect(0, 0, S, S);

  // Subtle aggregate grain + worn wheel tracks
  for (let i = 0; i < 6500; i++) {
    const x = Math.floor(rand() * S);
    const y = Math.floor(rand() * S);
    const v = 26 + Math.floor(rand() * 28);
    ctxA.fillStyle = `rgb(${v},${v + 2},${v + 7})`;
    ctxA.fillRect(x, y, 2, 2);
  }

  // Subtle lane tire polish bands (slightly darker & smoother)
  for (const cx of [0.28, 0.72]) {
    const gA = ctxA.createLinearGradient(S * (cx - 0.14), 0, S * (cx + 0.14), 0);
    gA.addColorStop(0, 'rgba(10,12,18,0)');
    gA.addColorStop(0.5, 'rgba(10,12,18,0.28)');
    gA.addColorStop(1, 'rgba(10,12,18,0)');
    ctxA.fillStyle = gA;
    ctxA.fillRect(0, 0, S, S);

    const gR = ctxR.createLinearGradient(S * (cx - 0.14), 0, S * (cx + 0.14), 0);
    gR.addColorStop(0, 'rgba(110,110,110,0)');
    gR.addColorStop(0.5, 'rgba(85,85,85,0.55)');
    gR.addColorStop(1, 'rgba(110,110,110,0)');
    ctxR.fillStyle = gR;
    ctxR.fillRect(0, 0, S, S);
  }

  // Organic damp rain puddle patches in roughnessMap (seamless wrap across edges!)
  for (let i = 0; i < 24; i++) {
    const px = rand() * S;
    const py = rand() * S;
    const rad = 18 + rand() * 38;
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const g = ctxR.createRadialGradient(px + ox, py + oy, 2, px + ox, py + oy, rad);
        g.addColorStop(0, 'rgba(38,38,38,0.82)'); // glossy wet puddle
        g.addColorStop(0.6, 'rgba(72,72,72,0.42)');
        g.addColorStop(1, 'rgba(180,180,180,0)');
        ctxR.fillStyle = g;
        ctxR.fillRect(px + ox - rad, py + oy - rad, rad * 2, rad * 2);
      }
    }
  }

  // Subtle weathered curb edges (u near 0 and 1)
  ctxA.fillStyle = 'rgba(150,158,176,0.28)';
  ctxA.fillRect(0, 0, 5, S);
  ctxA.fillRect(S - 5, 0, 5, S);

  // Classic NYC subtle dashed yellow center divider down u = 0.5
  ctxA.fillStyle = 'rgba(235,184,70,0.46)';
  for (let y = 16; y < S; y += 64) {
    ctxA.fillRect(S / 2 - 2, y, 4, 34);
  }

  return {
    map: configureTexture(cMap, { isColor: true, anisotropy }),
    roughnessMap: configureTexture(cRough, { isColor: false, anisotropy }),
  };
}

function createSidewalkTexture(anisotropy) {
  const S = 128;
  const rand = mulberry32(31415);
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3c4252';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 1800; i++) {
    const v = 50 + Math.floor(rand() * 24);
    ctx.fillStyle = `rgb(${v},${v + 4},${v + 12})`;
    ctx.fillRect(Math.floor(rand() * S), Math.floor(rand() * S), 2, 2);
  }
  ctx.strokeStyle = 'rgba(22,26,34,0.45)';
  ctx.lineWidth = 2;
  for (let p = 0; p < S; p += 32) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, S);
    ctx.moveTo(0, p);
    ctx.lineTo(S, p);
    ctx.stroke();
  }
  return configureTexture(c, { isColor: true, anisotropy });
}

function createParkTexture(anisotropy) {
  const S = 128;
  const rand = mulberry32(88421);
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#296c45';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 2400; i++) {
    const g = 88 + Math.floor(rand() * 44);
    const r = 30 + Math.floor(rand() * 22);
    const b = 52 + Math.floor(rand() * 24);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(Math.floor(rand() * S), Math.floor(rand() * S), 3, 3);
  }
  return configureTexture(c, { isColor: true, anisotropy });
}

// 100% seamless tileable normal map for Three.js Water.js (zero external jpgs!)
function createWaterNormalsTexture() {
  const S = 256;
  const heights = new Float32Array(S * S);

  // Integer-frequency periodic waves so every edge wraps seamlessly
  const waves = [
    { fx: 2, fy: 1, amp: 0.40, phase: 0.3 },
    { fx: -1, fy: 3, amp: 0.32, phase: 1.4 },
    { fx: 4, fy: -2, amp: 0.22, phase: 2.1 },
    { fx: 3, fy: 5, amp: 0.16, phase: 0.9 },
    { fx: -6, fy: 4, amp: 0.12, phase: 4.2 },
    { fx: 7, fy: -5, amp: 0.08, phase: 3.1 },
    { fx: 9, fy: 8, amp: 0.06, phase: 5.0 },
    { fx: -11, fy: -7, amp: 0.045, phase: 1.9 },
    { fx: 13, fy: 3, amp: 0.035, phase: 2.8 },
  ];

  const TAU = Math.PI * 2;
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      let h = 0;
      for (const w of waves) {
        h += Math.sin((u * w.fx + v * w.fy) * TAU + w.phase) * w.amp;
      }
      heights[y * S + x] = h;
    }
  }

  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const strength = 2.6;

  for (let y = 0; y < S; y++) {
    const ym = (y - 1 + S) % S;
    const yp = (y + 1) % S;
    for (let x = 0; x < S; x++) {
      const xm = (x - 1 + S) % S;
      const xp = (x + 1) % S;
      const dx = (heights[y * S + xp] - heights[y * S + xm]) * strength;
      const dy = (heights[yp * S + x] - heights[ym * S + x]) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      const idx = (y * S + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Instanced Prop Helper (multi-mesh / multi-material safe!)
// ---------------------------------------------------------------------------
async function loadPropParts(gltfLoader, url, fallbackFn) {
  try {
    const gltf = await gltfLoader.loadAsync(url);
    const root = gltf.scene;
    root.updateMatrixWorld(true);

    const bbox = new THREE.Box3().setFromObject(root);
    const yOffset = Number.isFinite(bbox.min.y) && Math.abs(bbox.min.y) > 0.02 && Math.abs(bbox.min.y) < 1.5
      ? -bbox.min.y
      : 0;

    const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const parts = [];

    root.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      const geo = child.geometry.clone();
      const mat = Array.isArray(child.material)
        ? child.material[0].clone()
        : child.material
          ? child.material.clone()
          : new THREE.MeshStandardMaterial({ color: 0xb0b8c8, roughness: 0.7 });

      if (geo.attributes.color && !mat.vertexColors) {
        mat.vertexColors = true;
      }
      if ('envMapIntensity' in mat) {
        mat.envMapIntensity = 0.85;
      }

      const localMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, child.matrixWorld);
      parts.push({ geometry: geo, material: mat, localMatrix });
    });

    if (parts.length > 0) {
      return { parts, yOffset, bbox };
    }
  } catch (err) {
    console.warn(`[world] prop load failed (${url}), using fallback:`, err?.message || err);
  }
  return fallbackFn();
}

function buildFallbackBox(w, h, d, color) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(0, h * 0.5, 0);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.15 });
  return {
    parts: [{ geometry: geo, material: mat, localMatrix: new THREE.Matrix4() }],
    yOffset: 0,
    bbox: new THREE.Box3(new THREE.Vector3(-w / 2, 0, -d / 2), new THREE.Vector3(w / 2, h, d / 2)),
  };
}

function buildFallbackPole(radius, height, color) {
  const geo = new THREE.CylinderGeometry(radius * 0.8, radius, height, 6);
  geo.translate(0, height * 0.5, 0);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.5 });
  return {
    parts: [{ geometry: geo, material: mat, localMatrix: new THREE.Matrix4() }],
    yOffset: 0,
    bbox: new THREE.Box3(new THREE.Vector3(-radius, 0, -radius), new THREE.Vector3(radius, height, radius)),
  };
}

function buildFallbackTree() {
  const trunk = new THREE.CylinderGeometry(0.18, 0.28, 2.4, 6);
  trunk.translate(0, 1.2, 0);
  const canopy = new THREE.DodecahedronGeometry(1.85, 0);
  canopy.translate(0, 3.8, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.92 });
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0x3b8a4d, roughness: 0.88 });
  return {
    parts: [
      { geometry: trunk, material: trunkMat, localMatrix: new THREE.Matrix4() },
      { geometry: canopy, material: canopyMat, localMatrix: new THREE.Matrix4() },
    ],
    yOffset: 0,
    bbox: new THREE.Box3(new THREE.Vector3(-1.85, 0, -1.85), new THREE.Vector3(1.85, 5.65, 1.85)),
  };
}

function findLampHeadOffset(propData) {
  // Locate the fixture tip centroid near the top of the cobra-head streetlight mesh
  const p = propData.parts[0];
  if (!p?.geometry?.attributes?.position) {
    return new THREE.Vector3(0, 7.75, 1.1);
  }
  const pos = p.geometry.attributes.position;
  const v = new THREE.Vector3();
  const topY = propData.bbox.max.y + propData.yOffset;
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let count = 0;
  let maxDist = 0;
  let tipX = 0;
  let tipZ = 0;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(p.localMatrix);
    v.y += propData.yOffset;
    if (v.y > topY - 0.85) {
      const dist = Math.hypot(v.x, v.z);
      if (dist > maxDist) {
        maxDist = dist;
        tipX = v.x;
        tipZ = v.z;
      }
      if (dist > 0.35) {
        sumX += v.x;
        sumY += v.y;
        sumZ += v.z;
        count++;
      }
    }
  }
  if (count > 0) {
    return new THREE.Vector3(sumX / count, sumY / count - 0.14, sumZ / count);
  }
  return new THREE.Vector3(tipX * 0.85, topY - 0.25, tipZ * 0.85);
}

function buildInstancedGroup(parent, propData, placements, { name, castShadow = false, receiveShadow = true } = {}) {
  const count = placements.length;
  if (!count || !propData?.parts?.length) return [];

  const meshes = [];
  const baseMat4 = new THREE.Matrix4();
  const finalMat4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);

  for (let pIdx = 0; pIdx < propData.parts.length; pIdx++) {
    const part = propData.parts[pIdx];
    const im = new THREE.InstancedMesh(part.geometry, part.material, count);
    im.name = `${name || 'prop'}_${pIdx}`;
    im.castShadow = castShadow;
    im.receiveShadow = receiveShadow;
    im.frustumCulled = false;

    for (let i = 0; i < count; i++) {
      const item = placements[i];
      const s = item.scale ?? 1;
      pos.set(item.x, propData.yOffset * s, item.z);
      quat.setFromAxisAngle(yAxis, item.yaw ?? 0);
      scl.set(s, s, s);
      baseMat4.compose(pos, quat, scl);
      finalMat4.multiplyMatrices(baseMat4, part.localMatrix);
      im.setMatrixAt(i, finalMat4);
    }

    im.instanceMatrix.needsUpdate = true;
    parent.add(im);
    meshes.push(im);
  }
  return meshes;
}

// ---------------------------------------------------------------------------
// 2D Spatial Hash Building Collider
// ---------------------------------------------------------------------------
function createColliderResolver(colliderData) {
  const cellSize = Number(colliderData?.cellSize) || 200;
  const cells = colliderData?.cells || {};

  return function resolveCircle(x, z, r = 1.0) {
    let px = x;
    let pz = z;
    let hit = false;

    // Buildings are bucketed by centroid, so check the 3x3 neighborhood to catch wide footprints
    const baseGx = Math.floor(px / cellSize);
    const baseGz = Math.floor(pz / cellSize);

    for (let pass = 0; pass < 2; pass++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const list = cells[`${baseGx + dx}_${baseGz + dz}`];
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const box = list[i];
            const minX = box[0];
            const minZ = box[1];
            const maxX = box[2];
            const maxZ = box[3];

            // Quick reject outside expanded AABB
            if (px < minX - r || px > maxX + r || pz < minZ - r || pz > maxZ + r) {
              continue;
            }

            const cx = Math.max(minX, Math.min(px, maxX));
            const cz = Math.max(minZ, Math.min(pz, maxZ));
            const diffX = px - cx;
            const diffZ = pz - cz;
            const distSq = diffX * diffX + diffZ * diffZ;

            if (distSq === 0) {
              // Strictly inside AABB — eject via nearest wall
              const dLeft = px - minX;
              const dRight = maxX - px;
              const dTop = pz - minZ;
              const dBot = maxZ - pz;
              const minD = Math.min(dLeft, dRight, dTop, dBot);
              if (minD === dLeft) px = minX - r;
              else if (minD === dRight) px = maxX + r;
              else if (minD === dTop) pz = minZ - r;
              else pz = maxZ + r;
              hit = true;
            } else if (distSq < r * r) {
              const dist = Math.sqrt(distSq);
              const push = r - dist;
              px += (diffX / dist) * push;
              pz += (diffZ / dist) * push;
              hit = true;
            }
          }
        }
      }
    }

    return { x: px, z: pz, hit };
  };
}

// ---------------------------------------------------------------------------
// Main World Builder
// ---------------------------------------------------------------------------
export async function buildManhattanWorld(scene, renderer, gltfLoader, onProgress = () => {}) {
  const report = (pct, msg) => {
    try {
      onProgress(pct, msg);
    } catch {
      // Ignore UI callback errors
    }
  };

  report(0.03, 'Loading Manhattan manifests & city datasets…');

  // Enable crisp PCFShadowMap (r188 safe — never PCFSoftShadowMap!)
  if (renderer?.shadowMap) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
  }
  if (renderer && renderer.toneMapping === THREE.NoToneMapping) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }

  const anisotropy = getMaxAnisotropy(renderer);

  // Load JSON manifests & landmass in parallel
  const fetchJson = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  };

  const [manifest, colliders, trafficLanes, propsData, landmarksManifest, venuesPayload] = await Promise.all([
    fetchJson('./assets/city/manifest.json'),
    fetchJson('./assets/data/colliders.json'),
    fetchJson('./assets/data/traffic_lanes.json'),
    fetchJson('./assets/data/props_placements.json'),
    fetchJson('./assets/city/landmarks/nyc_landmarks_manifest.json').catch(() => []),
    fetchJson('./assets/data/venues_manhattan.json').catch(() => ({ venues: [] })),
  ]);
  const venues = Array.isArray(venuesPayload?.venues) ? venuesPayload.venues : [];

  report(0.10, 'Synthesizing sunny Free-City sky, glass facades & river shaders…');

  // --- Sky Dome, Lighting & Cached PMREM Environments ---
  const initialPreset = TIME_PRESETS.day;
  const skyMaterial = createSkyMaterial(initialPreset);
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(9500, 36, 20), skyMaterial);
  skyMesh.name = 'manhattan_sky';
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  scene.add(skyMesh);

  const fog = new THREE.FogExp2(initialPreset.fogColor, initialPreset.fogDensity);
  scene.fog = fog;
  scene.background = new THREE.Color(initialPreset.fogColor);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envCache = new Map();

  const sun = new THREE.DirectionalLight(initialPreset.sunColor, initialPreset.sunIntensity);
  sun.name = 'manhattan_sun';
  sun.position.copy(initialPreset.sunDir).multiplyScalar(420);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 40;
  sun.shadow.camera.far = 1400;
  sun.shadow.camera.left = -260;
  sun.shadow.camera.right = 260;
  sun.shadow.camera.top = 260;
  sun.shadow.camera.bottom = -260;
  sun.shadow.bias = -0.00045;
  sun.shadow.normalBias = 0.08;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(initialPreset.hemiSky, initialPreset.hemiGround, initialPreset.hemiIntensity);
  hemi.name = 'manhattan_hemi';
  scene.add(hemi);

  const fill = new THREE.DirectionalLight(initialPreset.fillColor, initialPreset.fillIntensity);
  fill.name = 'manhattan_rim_fill';
  fill.position.set(280, 160, -320);
  scene.add(fill);

  // --- Real Poly Haven 1K CC0 PBR Maps + Procedural Skyscraper Curtain Wall ---
  const texLoader = new THREE.TextureLoader();
  const loadTiledTex = (url, repX, repY, isColor = true) => {
    const t = texLoader.load(url);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repX, repY);
    t.anisotropy = anisotropy;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const asphaltColor = loadTiledTex('./assets/textures/asphalt/color.jpg', 1, 2, true);
  const asphaltNormal = loadTiledTex('./assets/textures/asphalt/normal.jpg', 1, 2, false);
  const sidewalkColor = loadTiledTex('./assets/textures/sidewalk/color.jpg', 4, 4, true);
  const sidewalkNormal = loadTiledTex('./assets/textures/sidewalk/normal.jpg', 4, 4, false);
  const grassColor = loadTiledTex('./assets/textures/grass/color.jpg', 3, 3, true);
  const grassNormal = loadTiledTex('./assets/textures/grass/normal.jpg', 3, 3, false);
  const brickNormal = loadTiledTex('./assets/textures/brick/normal.jpg', 2, 2, false);

  const wallTex = createSkyscraperTextures(anisotropy);
  const roadTex = createRoadTextures(anisotropy);
  const waterNormals = createWaterNormalsTexture();

  // Shared district wall materials (chunks lack COLOR_0 on export, so district tints avoid black meshes!)
  const makeWallMat = (tintHex, metalness, vertexColors = false) => new THREE.MeshStandardMaterial({
    color: vertexColors ? 0xffffff : tintHex,
    map: wallTex.map,
    emissive: 0xffffff,
    emissiveMap: wallTex.emissiveMap,
    emissiveIntensity: initialPreset.wallEmissive,
    roughnessMap: wallTex.roughnessMap,
    roughness: 1.0,
    metalness,
    vertexColors,
    envMapIntensity: 1.25,
  });

  const wallMaterials = {
    vertexColored: makeWallMat(0xffffff, 0.38, true),
    midtownGlass: makeWallMat(0xcde2f7, 0.50, false),
    midtownStone: makeWallMat(0xebe4da, 0.22, false),
    uptownWarm: makeWallMat(0xf0dfd0, 0.16, false),
    villageBrick: makeWallMat(0xebd0be, 0.15, false),
    fidiSteel: makeWallMat(0xc2d8f0, 0.52, false),
  };
  wallMaterials.villageBrick.normalMap = brickNormal;
  wallMaterials.villageBrick.normalScale.set(0.5, 0.5);
  wallMaterials.uptownWarm.normalMap = brickNormal;
  wallMaterials.uptownWarm.normalScale.set(0.32, 0.32);
  const allWallMats = Object.values(wallMaterials);

  const roadMaterial = new THREE.MeshStandardMaterial({
    color: initialPreset.roadColor || 0x565e6b,
    map: asphaltColor,
    normalMap: asphaltNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness: initialPreset.roadRoughness,
    metalness: initialPreset.roadMetalness,
    envMapIntensity: 0.26,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  const roofMaterial = new THREE.MeshStandardMaterial({
    color: initialPreset.roofColor || 0x7b8696,
    roughness: 0.90,
    metalness: 0.08,
    envMapIntensity: 0.40,
  });

  const parkMaterial = new THREE.MeshStandardMaterial({
    color: initialPreset.parkColor || 0x5cb35a,
    map: grassColor,
    normalMap: grassNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.22,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const landMaterial = new THREE.MeshStandardMaterial({
    color: initialPreset.landColor || 0xd9d5cc,
    map: sidewalkColor,
    normalMap: sidewalkNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.86,
    metalness: 0.03,
    envMapIntensity: 0.35,
  });

  // --- Hudson & East River Water.js ---
  const bounds = manifest.bounds || { minX: -3200, maxX: 4200, minZ: -3200, maxZ: 6600 };
  const centerX = (bounds.minX + bounds.maxX) * 0.5;
  const centerZ = (bounds.minZ + bounds.maxZ) * 0.5;
  const waterY = Number.isFinite(manifest.waterY) ? manifest.waterY : -1.45;

  // Dark deep-harbor floor below water so bright skybox void never leaks under shoreline edges!
  const underlay = new THREE.Mesh(
    new THREE.PlaneGeometry(20000, 20000),
    new THREE.MeshBasicMaterial({ color: 0x0c1b2e }),
  );
  underlay.rotation.x = -Math.PI / 2;
  underlay.position.set(centerX, waterY - 1.2, centerZ);
  scene.add(underlay);

  const waterGeo = new THREE.PlaneGeometry(14000, 14000);
  const water = new Water(waterGeo, {
    textureWidth: 256,
    textureHeight: 256,
    waterNormals,
    sunDirection: initialPreset.sunDir.clone(),
    sunColor: initialPreset.waterSun,
    waterColor: initialPreset.waterColor,
    distortionScale: initialPreset.waterDistortion,
    fog: true,
  });
  water.name = 'manhattan_rivers';
  water.rotation.x = -Math.PI / 2;
  water.position.set(centerX, waterY, centerZ);
  if (water.material?.uniforms?.size) {
    water.material.uniforms.size.value = 3.2;
  }
  scene.add(water);

  // --- Manhattan Island Landmass ---
  report(0.14, 'Loading Manhattan island shoreline…');
  let landMesh = null;
  try {
    const landGltf = await gltfLoader.loadAsync(manifest.landFile || './assets/city/manhattan_land.glb');
    landMesh = landGltf.scene;
    landMesh.name = 'manhattan_land';
    landMesh.traverse((child) => {
      if (!child.isMesh) return;
      child.material = landMaterial;
      child.receiveShadow = true;
      child.castShadow = false;
    });
    scene.add(landMesh);
  } catch (err) {
    console.warn('[world] manhattan_land.glb failed, adding fallback ground slab:', err?.message || err);
    const fb = new THREE.Mesh(new THREE.PlaneGeometry(8000, 10000), landMaterial);
    fb.rotation.x = -Math.PI / 2;
    fb.position.set(centerX, -0.02, centerZ);
    fb.receiveShadow = true;
    scene.add(fb);
    landMesh = fb;
  }

  // --- Streamed 500m City Chunks (nearest Times Square first) ---
  const cityGroup = new THREE.Group();
  cityGroup.name = 'manhattan_chunks';
  scene.add(cityGroup);

  const sortedChunks = [...(manifest.chunks || [])].sort(
    (a, b) => (a.x * a.x + a.z * a.z) - (b.x * b.x + b.z * b.z),
  );
  const chunkRecords = [];

  const pickWallMaterial = (chunkMeta, hasVertexColors) => {
    if (hasVertexColors) return wallMaterials.vertexColored;
    const { lat } = worldToLatLon(chunkMeta.x, chunkMeta.z);
    if (lat > 40.764) return wallMaterials.uptownWarm;
    if (lat > 40.745) return (Math.abs(chunkMeta.cx + chunkMeta.cz) % 2 === 0) ? wallMaterials.midtownGlass : wallMaterials.midtownStone;
    if (lat > 40.720) return wallMaterials.villageBrick;
    return wallMaterials.fidiSteel;
  };

  const loadChunkBatch = async (batch) => {
    await Promise.all(
      batch.map(async (chunkMeta) => {
        try {
          const gltf = await gltfLoader.loadAsync(chunkMeta.file);
          const obj = gltf.scene;
          obj.name = `chunk_${chunkMeta.cx}_${chunkMeta.cz}`;
          const distSq = chunkMeta.x * chunkMeta.x + chunkMeta.z * chunkMeta.z;
          const castsShadows = distSq <= SHADOW_CAST_CHUNK_DIST_SQ;

          obj.traverse((child) => {
            if (!child.isMesh) return;
            const n = (child.name || child.material?.name || '').toLowerCase();
            if (n.includes('wall')) {
              const hasVC = Boolean(child.geometry?.attributes?.color);
              child.material = pickWallMaterial(chunkMeta, hasVC);
              child.receiveShadow = true;
              child.castShadow = castsShadows;
            } else if (n.includes('road')) {
              child.material = roadMaterial;
              child.position.y += 0.22;
              child.receiveShadow = true;
              child.castShadow = false;
            } else if (n.includes('roof')) {
              child.material = roofMaterial;
              child.receiveShadow = true;
              child.castShadow = false;
            } else if (n.includes('park')) {
              child.material = parkMaterial;
              child.receiveShadow = true;
              child.castShadow = false;
            }
          });

          obj.visible = distSq <= CULL_RADIUS_SQ;
          cityGroup.add(obj);
          chunkRecords.push({
            cx: chunkMeta.cx,
            cz: chunkMeta.cz,
            x: chunkMeta.x,
            z: chunkMeta.z,
            object: obj,
          });
        } catch (err) {
          console.warn(`[world] chunk load skipped (${chunkMeta.file}):`, err?.message || err);
        }
      }),
    );
  };

  const priorityCount = Math.min(INITIAL_PRIORITY_CHUNKS, sortedChunks.length);
  for (let i = 0; i < priorityCount; i += CHUNK_BATCH_SIZE) {
    await loadChunkBatch(sortedChunks.slice(i, Math.min(i + CHUNK_BATCH_SIZE, priorityCount)));
    const pct = 0.16 + 0.50 * (Math.min(i + CHUNK_BATCH_SIZE, priorityCount) / Math.max(1, priorityCount));
    report(pct, `Streaming Midtown Manhattan (${Math.min(i + CHUNK_BATCH_SIZE, priorityCount)}/${priorityCount} priority blocks)…`);
  }
  // Stream outer Manhattan, Brooklyn, Queens & Central Park seamlessly in background!
  if (priorityCount < sortedChunks.length) {
    (async () => {
      for (let i = priorityCount; i < sortedChunks.length; i += CHUNK_BATCH_SIZE) {
        await loadChunkBatch(sortedChunks.slice(i, i + CHUNK_BATCH_SIZE));
      }
    })();
  }

  // --- 45 Real CC0 NYC Landmarks ---
  const landmarksGroup = new THREE.Group();
  landmarksGroup.name = 'manhattan_landmarks';
  scene.add(landmarksGroup);

  const landmarks = [];
  const landmarkNeonMats = [];
  const landmarkWindowMats = [];
  const neonPattern = /neon|screen|ticker|marquee|sign|flame|lamp|billboard|led|ball/i;
  const neonExcludePattern = /frame|cabinet|stage|post|pole|backing|mount|bracket/i;
  const windowPattern = /window|glass-lit/i;

  for (let i = 0; i < landmarksManifest.length; i += LANDMARK_BATCH_SIZE) {
    const batch = landmarksManifest.slice(i, i + LANDMARK_BATCH_SIZE);
    await Promise.all(
      batch.map(async (entry) => {
        try {
          const meta = entry.meta || {};
          if (!Number.isFinite(meta.lat) || !Number.isFinite(meta.lng)) return;
          const gltf = await gltfLoader.loadAsync(entry.file);
          const obj = gltf.scene;
          obj.name = `landmark_${entry.slug}`;

          const { x, z } = latLonToWorld(meta.lat, meta.lng);
          obj.position.set(x, Number(meta.elevation) || 0, z);
          obj.rotation.y = -((Number(meta.bearing) || 0) * Math.PI) / 180;

          const isTimesSqSign = /times-square|broadway|nasdaq|marquis|tkts|morgan-stanley|lyric|amsterdam/i.test(entry.slug);

          obj.traverse((child) => {
            if (!child.isMesh) return;
            child.castShadow = true;
            child.receiveShadow = true;

            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of mats) {
              if (!mat) continue;
              if ('envMapIntensity' in mat) mat.envMapIntensity = 1.15;
              const mName = mat.name || '';
              const isNeon = neonPattern.test(mName) && !neonExcludePattern.test(mName);

              // Give plain blank Times Square billboard screens rich vibrant ad artwork!
              if (isTimesSqSign && isNeon && !mat.map) {
                const bc = document.createElement('canvas');
                bc.width = 256; bc.height = 128;
                const bx = bc.getContext('2d');
                const schemes = [
                  ['#0a132c', '#ff3c88', '#38e8ff', 'MIDTOWN', 'LIVE 24/7'],
                  ['#120826', '#ffba3c', '#ff4d8d', 'BROADWAY', 'TONIGHT'],
                  ['#071b24', '#3ef2c6', '#ffe066', 'OVERDRIVE', 'NYC'],
                  ['#180d2e', '#8b5cf6', '#38bdf8', 'TIMES SQ', '42ND ST'],
                ];
                const sc = schemes[Math.abs(Math.floor(x + z)) % schemes.length];
                const gg = bx.createLinearGradient(0, 0, 256, 128);
                gg.addColorStop(0, sc[0]); gg.addColorStop(1, sc[1]);
                bx.fillStyle = gg; bx.fillRect(0, 0, 256, 128);
                bx.strokeStyle = sc[2]; bx.lineWidth = 6; bx.strokeRect(6, 6, 244, 116);
                bx.fillStyle = '#ffffff'; bx.font = 'bold 34px system-ui, sans-serif'; bx.textAlign = 'center';
                bx.fillText(sc[3], 128, 62);
                bx.fillStyle = sc[2]; bx.font = 'bold 20px system-ui, sans-serif';
                bx.fillText(sc[4], 128, 96);
                const bt = new THREE.CanvasTexture(bc);
                bt.colorSpace = THREE.SRGBColorSpace;
                mat.map = bt;
                mat.emissiveMap = bt;
                mat.color.setHex(0xffffff);
                mat.emissive.setHex(0xffffff);
                mat.emissiveIntensity = initialPreset.landmarkNeon;
                if (!landmarkNeonMats.some((e) => e.mat === mat)) {
                  landmarkNeonMats.push({ mat, factor: 1.0 });
                }
                continue;
              }
              if (isNeon && mat.emissive && mat.color) {
                const factor = isTimesSqSign ? 1.18 : 0.95;
                mat.emissive.copy(mat.color);
                mat.emissiveIntensity = initialPreset.landmarkNeon * factor;
                if (!landmarkNeonMats.some((e) => e.mat === mat)) {
                  landmarkNeonMats.push({ mat, factor });
                }
              } else if (windowPattern.test(mName) && mat.emissive) {
                const factor = isTimesSqSign ? 1.1 : 0.85;
                mat.emissive.setHex(0xffd79e);
                mat.emissiveIntensity = initialPreset.landmarkWindow * factor;
                if ('roughness' in mat) mat.roughness = Math.min(mat.roughness, 0.22);
                if (!landmarkWindowMats.some((e) => e.mat === mat)) {
                  landmarkWindowMats.push({ mat, factor });
                }
              } else if (isTimesSqSign && mat.emissive && mat.color) {
                // Subtle ambient glow on Times Square structural facades for vibrant downtown bounce
                const lum = 0.2126 * mat.color.r + 0.7152 * mat.color.g + 0.0722 * mat.color.b;
                if (lum > 0.35) {
                  const factor = 0.6;
                  mat.emissive.copy(mat.color);
                  mat.emissiveIntensity = initialPreset.landmarkWindow * factor;
                  if (!landmarkWindowMats.some((e) => e.mat === mat)) {
                    landmarkWindowMats.push({ mat, factor });
                  }
                }
              }
            }
          });

          landmarksGroup.add(obj);
          landmarks.push({
            slug: entry.slug,
            name: meta.name || entry.slug,
            object: obj,
            x,
            z,
          });
        } catch (err) {
          console.warn(`[world] landmark skipped (${entry?.slug}):`, err?.message || err);
        }
      }),
    );
    const pct = 0.68 + 0.16 * (Math.min(i + LANDMARK_BATCH_SIZE, landmarksManifest.length) / Math.max(1, landmarksManifest.length));
    report(pct, `Placing NYC landmarks (${Math.min(i + LANDMARK_BATCH_SIZE, landmarksManifest.length)}/${landmarksManifest.length})…`);
  }

  // --- Instanced Polyfork NYC Street Props ---
  report(0.86, 'Populating NYC streetlights, trees, hydrants & hot dog carts…');
  const propsGroup = new THREE.Group();
  propsGroup.name = 'manhattan_props';
  scene.add(propsGroup);

  const [
    streetlightModel,
    trafficLightModel,
    streetTreeModel,
    shadeTreeModel,
    hydrantModel,
    hotdogCartModel,
    trashCanModel,
  ] = await Promise.all([
    loadPropParts(gltfLoader, './assets/props/pf_cobra-head-street-light-3e25b8.glb', () => buildFallbackPole(0.14, 7.8, 0x3b4252)),
    loadPropParts(gltfLoader, './assets/props/pf_traffic-light-b217a2.glb', () => buildFallbackPole(0.12, 5.2, 0x2e3440)),
    loadPropParts(gltfLoader, './assets/props/pf_street-tree-0d33f3.glb', buildFallbackTree),
    loadPropParts(gltfLoader, './assets/props/pf_broad-canopy-shade-tree-e7c4a2.glb', buildFallbackTree),
    loadPropParts(gltfLoader, './assets/props/pf_fire-hydrant-b68b17.glb', () => buildFallbackBox(0.45, 0.78, 0.45, 0xd63638)),
    loadPropParts(gltfLoader, './assets/props/pf_hot-dog-cart-115192.glb', () => buildFallbackBox(1.8, 2.2, 1.0, 0xf2b705)),
    loadPropParts(gltfLoader, './assets/props/pf_metal-trash-can-f57043.glb', () => buildFallbackBox(0.65, 0.8, 0.65, 0x5c6678)),
  ]);

  // Recolor Polyfork drab orange-brown traffic/street light poles to authentic NYC DOT charcoal steel!
  const tlParts = Array.isArray(trafficLightModel) ? trafficLightModel : (trafficLightModel?.parts || []);
  for (const part of tlParts) {
    const mc = part.material?.color;
    if (mc && mc.r > 0.45 && mc.g > 0.25 && mc.b < 0.35) {
      part.material = part.material.clone();
      part.material.color.setHex(0x28303d);
      if ('metalness' in part.material) part.material.metalness = 0.55;
      if ('roughness' in part.material) part.material.roughness = 0.45;
    }
  }
  const spawnClearPts = Object.values(LANDMARKS).map((lm) => latLonToWorld(lm.lat, lm.lon));
  const isClearOfSpawns = (px, pz, minD = 24) => !spawnClearPts.some((s) => (px - s.x) ** 2 + (pz - s.z) ** 2 < minD * minD);

  const finiteRow = (row) => Array.isArray(row) && Number.isFinite(row[0]) && Number.isFinite(row[1]);
  const streetlightPlacements = (propsData.streetlights || []).filter((r) => finiteRow(r) && isClearOfSpawns(r[0], r[1], 18)).map((row) => ({
    x: row[0],
    z: row[1],
    yaw: row[2] ?? 0,
    scale: 1,
  }));
  // Offset traffic light poles +8.5m onto the curb corner so cars NEVER spawn/drive through them!
  const trafficLightPlacements = (propsData.trafficLights || []).map((row) => {
    const yaw = Math.floor(hash2D(row[0], row[1]) * 4) * (Math.PI * 0.5);
    return [row[0] + Math.cos(yaw) * 8.5, row[1] + Math.sin(yaw) * 8.5, yaw];
  }).filter((r) => finiteRow(r) && isClearOfSpawns(r[0], r[1], 24)).map((row) => ({
    x: row[0],
    z: row[1],
    yaw: row[2],
    scale: 1,
  }));
  const streetTreePlacements = [];
  const shadeTreePlacements = [];
  for (const row of propsData.trees || []) {
    if (!finiteRow(row)) continue;
    const item = {
      x: row[0],
      z: row[1],
      yaw: hash2D(row[0] * 0.7, row[1] * 1.3) * Math.PI * 2,
      scale: row[2] ?? 1,
    };
    if (hash2D(row[0], row[1]) < 0.55) streetTreePlacements.push(item);
    else shadeTreePlacements.push(item);
  }
  const hydrantPlacements = (propsData.hydrants || []).filter(finiteRow).map((row) => ({
    x: row[0],
    z: row[1],
    yaw: hash2D(row[0], row[1]) * Math.PI * 2,
    scale: 1,
  }));
  const hotdogPlacements = (propsData.hotdogCarts || []).filter(finiteRow).map((row) => ({
    x: row[0],
    z: row[1],
    yaw: hash2D(row[0], row[1]) * Math.PI * 2,
    scale: 1,
  }));
  const trashCanPlacements = (propsData.trashCans || []).filter(finiteRow).map((row) => ({
    x: row[0],
    z: row[1],
    yaw: hash2D(row[0], row[1]) * Math.PI * 2,
    scale: 1,
  }));

  const propGroups = {
    streetlights: buildInstancedGroup(propsGroup, streetlightModel, streetlightPlacements, { name: 'streetlights' }),
    trafficLights: buildInstancedGroup(propsGroup, trafficLightModel, trafficLightPlacements, { name: 'trafficLights' }),
    streetTrees: buildInstancedGroup(propsGroup, streetTreeModel, streetTreePlacements, { name: 'streetTrees' }),
    shadeTrees: buildInstancedGroup(propsGroup, shadeTreeModel, shadeTreePlacements, { name: 'shadeTrees' }),
    hydrants: buildInstancedGroup(propsGroup, hydrantModel, hydrantPlacements, { name: 'hydrants' }),
    hotdogCarts: buildInstancedGroup(propsGroup, hotdogCartModel, hotdogPlacements, { name: 'hotdogCarts' }),
    trashCans: buildInstancedGroup(propsGroup, trashCanModel, trashCanPlacements, { name: 'trashCans' }),
  };

  // Instanced warm glowing streetlight bulbs + subtle vertical halo cones for night/dusk ambiance
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe4b2,
    emissive: 0xffc66e,
    emissiveIntensity: initialPreset.lampBulb,
    roughness: 0.2,
    metalness: 0.0,
    toneMapped: false,
  });
  let lampBulbMesh = null;
  if (streetlightPlacements.length > 0) {
    const bulbGeo = new THREE.SphereGeometry(0.32, 6, 4);
    const haloGeo = new THREE.ConeGeometry(1.5, 4.2, 6, 1, true);
    haloGeo.translate(0, -2.1, 0);
    const headOffset = findLampHeadOffset(streetlightModel);
    lampBulbMesh = new THREE.InstancedMesh(bulbGeo, bulbMat, streetlightPlacements.length);
    lampBulbMesh.name = 'streetlight_bulbs';
    lampBulbMesh.frustumCulled = false;

    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffcb82,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const lampHaloMesh = new THREE.InstancedMesh(haloGeo, haloMat, streetlightPlacements.length);
    lampHaloMesh.name = 'streetlight_halos';
    lampHaloMesh.frustumCulled = false;

    const m = new THREE.Matrix4();
    const rot = new THREE.Quaternion();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const unitScale = new THREE.Vector3(1, 1, 1);
    const localHead = new THREE.Vector3();
    for (let i = 0; i < streetlightPlacements.length; i++) {
      const sp = streetlightPlacements[i];
      rot.setFromAxisAngle(yAxis, sp.yaw);
      localHead.copy(headOffset).applyQuaternion(rot);
      m.compose(
        new THREE.Vector3(sp.x + localHead.x, localHead.y, sp.z + localHead.z),
        rot,
        unitScale,
      );
      lampBulbMesh.setMatrixAt(i, m);
      lampHaloMesh.setMatrixAt(i, m);
    }
    lampBulbMesh.instanceMatrix.needsUpdate = true;
    lampHaloMesh.visible = false;
    lampHaloMesh.instanceMatrix.needsUpdate = true;
    propsGroup.add(lampBulbMesh);
    propGroups.lampBulbs = [lampBulbMesh];
    propGroups.lampHalos = [];
  }

  // --- Times Square / Broadway / Wall St Street-Level Storefronts & Clutter ---
  const [subwayModel, newsstandModel, marqueeModel, canopyModel, awningModel, shopSignModel] = await Promise.all([
    loadPropParts(gltfLoader, './assets/props/pf_subway-entrance-9ccc8b.glb', () => buildFallbackBox(3.5, 4.2, 3.5, 0x2f6b47)),
    loadPropParts(gltfLoader, './assets/props/pf_newsstand-6dfd65.glb', () => buildFallbackBox(2.4, 2.2, 1.6, 0x3b4859)),
    loadPropParts(gltfLoader, './assets/props/pf_theatre-vertical-sign-21c29b.glb', () => buildFallbackBox(0.9, 6.5, 1.8, 0xff4d8d)),
    loadPropParts(gltfLoader, './assets/props/pf_doorman-canopy-0d1796.glb', () => buildFallbackBox(2.4, 3.8, 3.8, 0x8c2f39)),
    loadPropParts(gltfLoader, './assets/props/pf_shop-awning-f47171.glb', () => buildFallbackBox(4.0, 1.2, 1.0, 0x2c6e91)),
    loadPropParts(gltfLoader, './assets/props/pf_projecting-shop-sign-aa1867.glb', () => buildFallbackBox(0.5, 2.2, 1.0, 0xffba5c)),
  ]);
  const pickStreetSpots = (step, maxN, minLat, maxLat, xMax = 620) => {
    const out = [];
    for (let i = 0; i < streetlightPlacements.length && out.length < maxN; i += step) {
      const sp = streetlightPlacements[i];
      if (Math.abs(sp.x) > xMax) continue;
      const { lat } = worldToLatLon(sp.x, sp.z);
      if (lat < minLat || lat > maxLat) continue;
      if (!isClearOfSpawns(sp.x, sp.z, 20)) continue;
      out.push({ x: sp.x + Math.cos(sp.yaw) * 2.1, z: sp.z + Math.sin(sp.yaw) * 2.1, yaw: sp.yaw, scale: 1 });
    }
    return out;
  };
  propGroups.subways = buildInstancedGroup(propsGroup, subwayModel, pickStreetSpots(14, 28, 40.703, 40.772, 1400), { name: 'subways' });
  propGroups.newsstands = buildInstancedGroup(propsGroup, newsstandModel, pickStreetSpots(9, 44, 40.703, 40.772, 1200), { name: 'newsstands' });
  propGroups.marquees = buildInstancedGroup(propsGroup, marqueeModel, pickStreetSpots(4, 38, 40.748, 40.766, 360), { name: 'marquees' });
  propGroups.canopies = buildInstancedGroup(propsGroup, canopyModel, pickStreetSpots(6, 36, 40.703, 40.772, 850), { name: 'canopies' });
  propGroups.awnings = buildInstancedGroup(propsGroup, awningModel, pickStreetSpots(3, 80, 40.742, 40.768, 520), { name: 'awnings' });
  propGroups.shopSigns = buildInstancedGroup(propsGroup, shopSignModel, pickStreetSpots(2, 95, 40.740, 40.769, 550), { name: 'shopSigns' });

  // --- Extra Free-City Neighborhood Street Life (benches, bus shelters, bike racks, mailboxes) ---
  const [busShelterModel, benchModel, bikeRackModel, mailboxModel] = await Promise.all([
    loadPropParts(gltfLoader, './assets/props/pf_bus-shelter-f786b4.glb', () => buildFallbackBox(3.4, 2.5, 1.5, 0x38bdf8)),
    loadPropParts(gltfLoader, './assets/props/pf_park-bench-dc8b62.glb', () => buildFallbackBox(1.8, 0.85, 0.65, 0x8b5a2b)),
    loadPropParts(gltfLoader, './assets/props/pf_bike-rack-a1e7c3.glb', () => buildFallbackBox(2.2, 0.9, 0.6, 0x2563eb)),
    loadPropParts(gltfLoader, './assets/props/pf_curbside-mailbox-0e0736.glb', () => buildFallbackBox(0.55, 1.25, 0.55, 0x1d4ed8)),
  ]);
  propGroups.busShelters = buildInstancedGroup(propsGroup, busShelterModel, pickStreetSpots(13, 30, 40.703, 40.772, 1100), { name: 'busShelters' });
  propGroups.benches = buildInstancedGroup(propsGroup, benchModel, pickStreetSpots(7, 56, 40.703, 40.772, 950), { name: 'benches' });
  propGroups.bikeRacks = buildInstancedGroup(propsGroup, bikeRackModel, pickStreetSpots(11, 34, 40.703, 40.772, 900), { name: 'bikeRacks' });
  propGroups.mailboxes = buildInstancedGroup(propsGroup, mailboxModel, pickStreetSpots(12, 30, 40.703, 40.772, 900), { name: 'mailboxes' });

  // --- Real Manhattan Venue Storefront Awnings, Sign Totems & Floating POI Badges ---
  const venuesGroup = new THREE.Group();
  venuesGroup.name = 'manhattan_venues';
  scene.add(venuesGroup);

  const venueLabelContainer = document.createElement('div');
  venueLabelContainer.id = 'venue-labels';
  venueLabelContainer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:7;';
  document.body.appendChild(venueLabelContainer);

  const VENUE_TYPE_COLOR = {
    grocery: 0x27a85e,
    bodega: 0x16a34a,
    cafe: 0x1fb5ad,
    restaurant: 0xf97316,
    pizza: 0xe84a43,
    diner: 0xf59e0b,
    bakery: 0xea580c,
    pharmacy: 0xdc2626,
    bank: 0x2563eb,
    office: 0x3b82f6,
    apartment: 0x6366f1,
    hotel: 0x0ea5e9,
    retail: 0xec4899,
    subway: 0x10b981,
    park: 0x22c55e,
  };

  // Colorful striped storefront awnings & bold street-level sign kiosks instanced by category color!
  const awningGeo = new THREE.BoxGeometry(5.8, 0.72, 2.2);
  const totemPostGeo = new THREE.CylinderGeometry(0.11, 0.13, 4.4, 6);
  totemPostGeo.translate(0, 2.2, 0);
  const totemSignGeo = new THREE.BoxGeometry(2.8, 1.15, 0.28);
  totemSignGeo.translate(0, 4.35, 0);

  const validVenues = venues.filter((v) => Number.isFinite(v?.sidewalkX ?? v?.x) && Number.isFinite(v?.sidewalkZ ?? v?.z));
  const placedVenues = validVenues.filter((v) => isClearOfSpawns(v.sidewalkX ?? v.x, v.sidewalkZ ?? v.z, 14));

  if (placedVenues.length > 0) {
    const awningMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58, metalness: 0.08 });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x2d3748, roughness: 0.5, metalness: 0.5 });
    const signMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.12 });

    const awningInst = new THREE.InstancedMesh(awningGeo, awningMat, placedVenues.length);
    const postInst = new THREE.InstancedMesh(totemPostGeo, postMat, placedVenues.length);
    const signInst = new THREE.InstancedMesh(totemSignGeo, signMat, placedVenues.length);
    awningInst.frustumCulled = false;
    postInst.frustumCulled = false;
    signInst.frustumCulled = false;

    const m = new THREE.Matrix4();
    const rot = new THREE.Quaternion();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const unit = new THREE.Vector3(1, 1, 1);
    const tmpCol = new THREE.Color();

    for (let i = 0; i < placedVenues.length; i++) {
      const v = placedVenues[i];
      const vx = v.sidewalkX ?? v.x;
      const vz = v.sidewalkZ ?? v.z;
      const yaw = Math.floor(hash2D(vx, vz) * 4) * (Math.PI * 0.5);
      rot.setFromAxisAngle(yAxis, yaw);
      m.compose(new THREE.Vector3(vx, 3.35, vz), rot, unit);
      awningInst.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(vx, 0.30, vz), rot, unit);
      postInst.setMatrixAt(i, m);
      signInst.setMatrixAt(i, m);

      const hex = VENUE_TYPE_COLOR[v.type] || 0x3b82f6;
      tmpCol.setHex(hex);
      awningInst.setColorAt(i, tmpCol);
      signInst.setColorAt(i, tmpCol);
    }
    awningInst.instanceMatrix.needsUpdate = true;
    postInst.instanceMatrix.needsUpdate = true;
    signInst.instanceMatrix.needsUpdate = true;
    if (awningInst.instanceColor) awningInst.instanceColor.needsUpdate = true;
    if (signInst.instanceColor) signInst.instanceColor.needsUpdate = true;
    venuesGroup.add(awningInst, postInst, signInst);
  }

  // Create pooled DOM badges (max 12 visible nearest venues at once for clean Free-City UI!)
  const MAX_VENUE_BADGES = 12;
  const venueBadges = [];
  for (let i = 0; i < MAX_VENUE_BADGES; i++) {
    const el = document.createElement('div');
    el.className = 'venue-pill';
    el.style.display = 'none';
    const tag = document.createElement('span');
    tag.className = 'v-tag';
    const nm = document.createElement('span');
    nm.className = 'v-name';
    el.append(tag, nm);
    venueLabelContainer.appendChild(el);
    venueBadges.push({ el, tag, nm });
  }
  const _venueProj = new THREE.Vector3();

  function updateVenueLabels(camera, width, height, enabled = true) {
    if (!enabled || !camera || !placedVenues.length) {
      for (const b of venueBadges) b.el.style.display = 'none';
      return;
    }
    const cx = camera.position.x;
    const cz = camera.position.z;
    const maxD2 = 220 * 220;
    const near = [];
    for (let i = 0; i < placedVenues.length; i++) {
      const v = placedVenues[i];
      const vx = v.sidewalkX ?? v.x;
      const vz = v.sidewalkZ ?? v.z;
      const d2 = (vx - cx) * (vx - cx) + (vz - cz) * (vz - cz);
      if (d2 <= maxD2) near.push({ v, vx, vz, d2 });
    }
    near.sort((a, b) => (a.d2 - b.d2) - ((a.v.source === 'curated' ? 1200 : 0) - (b.v.source === 'curated' ? 1200 : 0)));

    let shown = 0;
    for (let i = 0; i < near.length && shown < MAX_VENUE_BADGES; i++) {
      const { v, vx, vz, d2 } = near[i];
      _venueProj.set(vx, 5.8, vz).project(camera);
      if (_venueProj.z < -1 || _venueProj.z > 1) continue;
      const sx = (_venueProj.x * 0.5 + 0.5) * width;
      const sy = (-_venueProj.y * 0.5 + 0.5) * height;
      if (sx < 54 || sx > width - 54 || sy < 44 || sy > height - 86) continue;
      if (sx < 325 && sy < 190) continue;
      if (sx > width - 295 && sy < 395) continue;
      const b = venueBadges[shown++];
      const col = v.color || '#3b82f6';
      b.tag.textContent = v.badge || String(v.type || 'SHOP').toUpperCase();
      b.tag.style.background = col;
      b.nm.textContent = v.name;
      b.el.style.borderColor = col;
      b.el.style.left = `${Math.round(sx)}px`;
      b.el.style.top = `${Math.round(sy)}px`;
      const dist = Math.sqrt(d2);
      b.el.style.opacity = dist < 85 ? '0.96' : String(Math.max(0.45, 1 - (dist - 85) / 80).toFixed(2));
      b.el.style.display = 'flex';
    }
    for (let i = shown; i < MAX_VENUE_BADGES; i++) {
      venueBadges[i].el.style.display = 'none';
    }
  }

  // Track halo mesh/material cleanly in setTimeOfDay
  const lampHaloMesh = propGroups.lampHalos?.[0] || null;
  const lampHaloMat = lampHaloMesh?.material || null;

  // --- Time-of-Day Controller ---
  let currentTimeOfDay = 'day';

  function setTimeOfDay(mode = 'day') {
    const key = TIME_PRESETS[mode] ? mode : 'day';
    const preset = TIME_PRESETS[key];
    currentTimeOfDay = key;

    // Sky uniforms
    skyMaterial.uniforms.uZenith.value.setHex(preset.zenith);
    skyMaterial.uniforms.uMid.value.setHex(preset.mid);
    skyMaterial.uniforms.uHorizon.value.setHex(preset.horizon);
    skyMaterial.uniforms.uSunGlow.value.setHex(preset.sunGlow);
    skyMaterial.uniforms.uGround.value.setHex(preset.ground);
    skyMaterial.uniforms.uCloudTint.value.setHex(preset.cloudTint);
    skyMaterial.uniforms.uSunDir.value.copy(preset.sunDir);
    skyMaterial.uniforms.uStars.value = preset.stars;
    skyMaterial.uniforms.uCityGlow.value = preset.cityGlow;

    // Cached instant PMREM bake
    if (!envCache.has(key)) {
      envCache.set(key, bakeSkyEnvironment(pmremGenerator, preset));
    }
    scene.environment = envCache.get(key).texture;

    // Fog & backdrop
    fog.color.setHex(preset.fogColor);
    fog.density = preset.fogDensity;
    if (scene.background?.isColor) {
      scene.background.setHex(preset.fogColor);
    } else {
      scene.background = new THREE.Color(preset.fogColor);
    }

    // Lights
    sun.color.setHex(preset.sunColor);
    sun.intensity = preset.sunIntensity;
    sun.position.set(
      sun.target.position.x + preset.sunDir.x * 420,
      preset.sunDir.y * 420,
      sun.target.position.z + preset.sunDir.z * 420,
    );
    hemi.color.setHex(preset.hemiSky);
    hemi.groundColor.setHex(preset.hemiGround);
    hemi.intensity = preset.hemiIntensity;
    fill.color.setHex(preset.fillColor);
    fill.intensity = preset.fillIntensity;

    // Water shader uniforms
    if (water.material?.uniforms) {
      water.material.uniforms.sunDirection.value.copy(preset.sunDir);
      water.material.uniforms.sunColor.value.setHex(preset.waterSun);
      water.material.uniforms.waterColor.value.setHex(preset.waterColor);
      water.material.uniforms.distortionScale.value = preset.waterDistortion;
    }

    // Skyscraper windows, wet roads, landmark neon & streetlights
    for (const mat of allWallMats) {
      mat.emissiveIntensity = preset.wallEmissive;
    }
    for (const entry of landmarkNeonMats) {
      entry.mat.emissiveIntensity = preset.landmarkNeon * entry.factor;
    }
    for (const entry of landmarkWindowMats) {
      entry.mat.emissiveIntensity = preset.landmarkWindow * entry.factor;
    }
    roadMaterial.color.setHex(preset.roadColor || 0x626875);
    roadMaterial.roughness = preset.roadRoughness;
    roadMaterial.metalness = preset.roadMetalness;
    landMaterial.color.setHex(preset.landColor || 0x8a919e);
    parkMaterial.color.setHex(preset.parkColor || 0x6d9c6b);
    roofMaterial.color.setHex(preset.roofColor || 0x32394a);
    bulbMat.emissiveIntensity = preset.lampBulb;
    if (lampHaloMesh && lampHaloMat) {
      lampHaloMesh.visible = key !== 'day';
      lampHaloMat.opacity = key === 'night' ? 0.11 : key === 'dusk' ? 0.065 : 0.0;
    }

    if (renderer) {
      renderer.toneMappingExposure = preset.exposure;
    }

    return key;
  }

  // Apply bright sunny Free-City daytime immediately!
  setTimeOfDay('day');

  // --- Spatial Hash Building Collider ---
  const resolveCircle = createColliderResolver(colliders);

  // --- Per-frame World Update (water flow, sky follow, shadow follow, chunk culling) ---
  let elapsed = 0;
  let cullTimer = 0;
  const sunOffset = new THREE.Vector3();

  function update(dt = 0.016, focusX = 0, focusZ = 0) {
    elapsed += dt;

    if (water.material?.uniforms?.time) {
      water.material.uniforms.time.value += dt * 0.42;
    }
    skyMaterial.uniforms.uTime.value = elapsed;
    skyMesh.position.set(focusX, 0, focusZ);

    // Keep shadow frustum anchored near player (snapped to 4m grid to prevent shimmer)
    const snapX = Math.round(focusX / 4) * 4;
    const snapZ = Math.round(focusZ / 4) * 4;
    sunOffset.copy(TIME_PRESETS[currentTimeOfDay].sunDir).multiplyScalar(420);
    sun.target.position.set(snapX, 0, snapZ);
    sun.position.set(snapX + sunOffset.x, sunOffset.y, snapZ + sunOffset.z);

    // Throttle distance-culling checks to ~4 Hz
    cullTimer += dt;
    if (cullTimer >= 0.25) {
      cullTimer = 0;
      for (let i = 0; i < chunkRecords.length; i++) {
        const rec = chunkRecords[i];
        const dx = rec.x - focusX;
        const dz = rec.z - focusZ;
        rec.object.visible = dx * dx + dz * dz <= CULL_RADIUS_SQ;
      }
    }
  }

  report(0.95, 'Manhattan online — igniting Times Square…');

  return {
    manifest,
    colliders,
    trafficLanes,
    props: propsData,
    landMesh,
    water,
    skyMesh,
    lights: { sun, hemi, fill },
    chunkRecords,
    landmarks,
    propGroups,
    venues: placedVenues,
    updateVenueLabels,
    get timeOfDay() {
      return currentTimeOfDay;
    },
    getTimeOfDay: () => currentTimeOfDay,
    setTimeOfDay,
    update,
    resolveCircle,
    getGroundY: () => 0.30,
  };
}
