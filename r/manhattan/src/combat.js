// Combat, Rogue Drones & Juice VFX System for Overdrive: Manhattan Edition
// Lean, zero-point-light, Intel iGPU-friendly action layer inspired by Free Guy.

import * as THREE from 'three';
import { LANDMARKS, latLonToWorld } from './config.js';

const WEAPONS = [
  {
    index: 0,
    id: 'BLASTER',
    name: 'BLASTER',
    key: '1',
    color: '#29f2ff',
    hex: 0x29f2ff,
    cooldown: 0.19,
    damage: 34,
    radius: 0,
    range: 95,
    speed: 140,
    shake: 0.24,
  },
  {
    index: 1,
    id: 'SHOCKWAVE',
    name: 'SHOCKWAVE',
    key: '2',
    color: '#ff9d2e',
    hex: 0xff9d2e,
    cooldown: 0.55,
    damage: 52,
    radius: 10,
    range: 48,
    speed: 0,
    shake: 0.62,
  },
  {
    index: 2,
    id: 'CASH RAY',
    name: 'CASH RAY',
    key: '3',
    color: '#3cff82',
    hex: 0x3cff82,
    cooldown: 0.22,
    damage: 0,
    radius: 0,
    range: 55,
    speed: 78,
    shake: 0.10,
  },
];

const MAX_PARTICLES = 140;
const MAX_HP_BARS = 10;
const MAX_POPUPS = 14;
const MAX_PROJECTILES = 36;
const MAX_SHOCKWAVES = 4;
const MAX_FLASHES = 8;

const AUTO_AIM_COS = Math.cos((16 * Math.PI) / 180); // ~16 deg cone
const CASH_RAY_TYPES = new Set(['npc', 'ped']);
const DRONE_RESPAWN_SECS = 32.0;
const NPC_RESPAWN_SECS = 22.0;
const COMBO_WINDOW_SECS = 4.5;
const HITMARKER_SECS = 0.16;
const POPUP_DURATION = 0.85;

// 8 Antwan Corp Rogue Security Drones across iconic Manhattan spots.
// First 3 hover right ahead down Broadway (-Z) from Times Square spawn (0, 0).
function buildDroneDefs() {
  const bankHQ = latLonToWorld(40.70695, -74.01135);
  const wallSt = latLonToWorld(LANDMARKS.wallStreet.lat, LANDMARKS.wallStreet.lon);
  const cps = latLonToWorld(LANDMARKS.centralPark.lat, LANDMARKS.centralPark.lon);
  const soho = latLonToWorld(LANDMARKS.soho.lat, LANDMARKS.soho.lon);

  return [
    // Times Square (3 drones right ahead of Broadway spawn)
    { id: 'drone_ts_1', label: 'Antwan MK-I', district: 'Times Square', x: -3.5, z: -24, hoverY: 3.7, orbitR: 2.8, speed: 0.92 },
    { id: 'drone_ts_2', label: 'Antwan MK-II', district: 'Times Square', x: 6.2, z: -37, hoverY: 4.3, orbitR: 3.6, speed: 0.78 },
    { id: 'drone_ts_3', label: 'Antwan MK-III', district: 'Times Square', x: -6.8, z: -53, hoverY: 4.8, orbitR: 4.4, speed: 0.72 },
    // Free City Bank (2 drones: Times Square branch + Wall St HQ)
    { id: 'drone_bank_1', label: 'Vault Drone A', district: 'Free City Bank', x: 14.5, z: -70, hoverY: 4.2, orbitR: 4.2, speed: 0.82 },
    { id: 'drone_bank_2', label: 'Vault Drone B', district: 'Free City Bank HQ', x: bankHQ.x + 8, z: bankHQ.z - 6, hoverY: 4.7, orbitR: 5.0, speed: 0.76 },
    // Wall St (1 drone)
    { id: 'drone_wall_1', label: 'Antwan FiDi', district: 'Wall St', x: wallSt.x - 6, z: wallSt.z - 12, hoverY: 4.0, orbitR: 4.8, speed: 0.85 },
    // Central Park South (1 drone)
    { id: 'drone_cps_1', label: 'Antwan Park', district: 'Central Park South', x: cps.x + 4, z: cps.z - 10, hoverY: 5.1, orbitR: 5.5, speed: 0.68 },
    // SoHo (1 drone)
    { id: 'drone_soho_1', label: 'Antwan SoHo', district: 'SoHo', x: soho.x - 8, z: soho.z + 6, hoverY: 3.9, orbitR: 4.5, speed: 0.80 },
  ];
}

// Reusable scratch math objects (zero GC churn per frame)
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vOrigin = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vFwd = new THREE.Vector3(0, 0, 1);
const _eTmp = new THREE.Euler();
const _qTmp = new THREE.Quaternion();
const _mTmp = new THREE.Matrix4();
const _sTmp = new THREE.Vector3();
const _cTmp = new THREE.Color();

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function readVec(src, out, fallbackY = 0) {
  if (!src) return out.set(0, fallbackY, 0);
  if (typeof src.x === 'number' && typeof src.z === 'number') {
    return out.set(src.x, Number.isFinite(src.y) ? src.y : fallbackY, src.z);
  }
  return out.set(0, fallbackY, 0);
}

function distSqPointToSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  const t = abLenSq > 1e-6 ? clamp((apx * abx + apy * aby + apz * abz) / abLenSq, 0, 1) : 0;
  const cx = ax + abx * t - px;
  const cy = ay + aby * t - py;
  const cz = az + abz * t - pz;
  return cx * cx + cy * cy + cz * cz;
}

function getPolicePos(unit, groundY, out) {
  if (!unit) return out.set(0, groundY, 0);
  if (Number.isFinite(unit.x) && Number.isFinite(unit.z)) {
    return out.set(unit.x, Number.isFinite(unit.y) ? unit.y + 1.05 : groundY + 1.05, unit.z);
  }
  if (unit.mesh?.position) {
    const p = unit.mesh.position;
    return out.set(p.x, p.y + 1.05, p.z);
  }
  return out.set(0, groundY + 1.05, 0);
}

function isPoliceAlive(unit) {
  if (!unit) return false;
  if (unit.alive === false || unit.destroyed === true || unit.disabled === true || unit.active === false) {
    return false;
  }
  if (Number.isFinite(unit.hp) && unit.hp <= 0) return false;
  return true;
}

export class CombatSystem {
  constructor(scene, world, characters, gameplay, audio) {
    this.scene = scene;
    this.world = world;
    this.characters = characters;
    this.gameplay = gameplay;
    this.audio = audio;

    this._groundY = Number(this.world?.getGroundY?.() ?? 0.30);
    this._elapsed = 0;

    // Weapon & action state
    this.weaponIdx = 0;
    this._fireCooldown = 0;
    this.shake = 0;
    this.hitmarkerTimer = 0;
    this.combo = 0;
    this._comboTimer = 0;

    // Stats
    this.dronesDestroyed = 0;
    this.kos = 0;
    this.shotsFired = 0;

    // Per-entity combat tracking (keeps existing character/vehicle modules clean)
    this._actorStates = new WeakMap();
    this._activeActors = new Set(); // tracks damaged/knocked/KO'd/hopping actors for fast update
    this._policeStates = new WeakMap();
    this._activePolice = new Set();

    // Root scene group
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'combat_system';
    this.scene?.add(this.rootGroup);

    // Scratch arrays (zero per-frame GC churn)
    this._targetScratch = [];
    this._barsScratch = [];
    this._activeParticleCount = 0;

    // Build shared lean geometries & materials (ZERO point lights!)
    this._initSharedAssets();

    // Entities & pools
    this.drones = [];
    this._buildDrones();
    this._initParticles();
    this._initProjectiles();
    this._initShockwaves();
    this._initFlashPool();
    this._initMuzzleFlash();

    // Pooled DOM overlay (HP bars + floating damage/loot numbers)
    this._overlayEl = null;
    this._hpPool = [];
    this._popupPool = [];
    this._activePopups = [];
    this._initOverlay();
  }

  _initSharedAssets() {
    // Drone shared geometries/materials
    this._droneCoreGeo = new THREE.OctahedronGeometry(0.68, 0);
    this._droneArmGeo = new THREE.BoxGeometry(1.72, 0.08, 0.14);
    this._droneRingGeo = new THREE.TorusGeometry(0.86, 0.075, 6, 16);
    this._droneRingGeo.rotateX(Math.PI * 0.5);
    this._droneEyeRingGeo = new THREE.TorusGeometry(0.32, 0.055, 6, 14);
    this._droneEyeGeo = new THREE.SphereGeometry(0.18, 10, 8);
    this._dronePodGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.09, 8);
    this._droneRotorGeo = new THREE.BoxGeometry(0.58, 0.025, 0.07);
    this._droneScanGeo = new THREE.ConeGeometry(1.35, 3.3, 12, 1, true);
    this._droneScanGeo.translate(0, -1.65, 0);

    this._droneBodyMat = new THREE.MeshStandardMaterial({
      color: 0x1b212e,
      metalness: 0.85,
      roughness: 0.28,
    });
    this._droneTrimMat = new THREE.MeshStandardMaterial({
      color: 0x3b465c,
      metalness: 0.72,
      roughness: 0.35,
    });
    this._droneEyeMat = new THREE.MeshBasicMaterial({
      color: 0xff2e54,
      toneMapped: false,
    });
    this._droneEyeRingMat = new THREE.MeshBasicMaterial({
      color: 0xff9b2e,
      toneMapped: false,
    });
    this._droneRotorMat = new THREE.MeshBasicMaterial({
      color: 0x8ea6c9,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this._droneScanMat = new THREE.MeshBasicMaterial({
      color: 0xff365a,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    // Projectile shared geometries/materials
    this._boltGeo = new THREE.CylinderGeometry(0.085, 0.085, 1.85, 6);
    this._boltGeo.rotateX(Math.PI * 0.5);
    this._boltCoreGeo = new THREE.SphereGeometry(0.16, 6, 6);
    this._billGeo = new THREE.BoxGeometry(0.42, 0.03, 0.20);

    this._boltMat = new THREE.MeshBasicMaterial({
      color: 0x29f2ff,
      toneMapped: false,
    });
    this._boltGlowMat = new THREE.MeshBasicMaterial({
      color: 0xd9ffff,
      toneMapped: false,
    });
    this._cashMat = new THREE.MeshBasicMaterial({
      color: 0x3cff82,
      toneMapped: false,
    });

    // Shockwave shared geometries
    this._shockRingGeo = new THREE.TorusGeometry(1.0, 0.065, 6, 28);
    this._shockRingGeo.rotateX(Math.PI * 0.5);
    this._shockDiscGeo = new THREE.RingGeometry(0.68, 1.0, 28);
    this._shockDiscGeo.rotateX(-Math.PI * 0.5);

    // Hit flash shell geometry
    this._flashGeo = new THREE.SphereGeometry(0.92, 10, 8);
    // Muzzle flash geometry
    this._muzzleGeo = new THREE.OctahedronGeometry(0.36, 0);
  }

  _safeResolve(x, z, r = 1.6) {
    if (this.world?.resolveCircle) {
      const res = this.world.resolveCircle(x, z, r);
      if (res && Number.isFinite(res.x) && Number.isFinite(res.z)) {
        return { x: res.x, z: res.z };
      }
    }
    return { x, z };
  }

  _buildDrones() {
    const defs = buildDroneDefs();
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i];
      const safe = this._safeResolve(def.x, def.z, 1.8);
      const root = new THREE.Group();
      root.name = def.id;

      const core = new THREE.Mesh(this._droneCoreGeo, this._droneBodyMat);
      const armorRing = new THREE.Mesh(this._droneRingGeo, this._droneTrimMat);

      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(0, 0.0, 0.56);
      const eyeRing = new THREE.Mesh(this._droneEyeRingGeo, this._droneEyeRingMat);
      const eyeLens = new THREE.Mesh(this._droneEyeGeo, this._droneEyeMat);
      eyeGroup.add(eyeRing, eyeLens);

      const armA = new THREE.Mesh(this._droneArmGeo, this._droneTrimMat);
      armA.rotation.y = Math.PI * 0.25;
      armA.position.y = 0.26;
      const armB = new THREE.Mesh(this._droneArmGeo, this._droneTrimMat);
      armB.rotation.y = -Math.PI * 0.25;
      armB.position.y = 0.26;

      const rotors = [];
      const podOffsets = [
        [0.62, 0.62],
        [-0.62, 0.62],
        [0.62, -0.62],
        [-0.62, -0.62],
      ];
      for (let r = 0; r < 4; r++) {
        const [px, pz] = podOffsets[r];
        const pod = new THREE.Mesh(this._dronePodGeo, this._droneBodyMat);
        pod.position.set(px, 0.30, pz);
        const bladeA = new THREE.Mesh(this._droneRotorGeo, this._droneRotorMat);
        bladeA.position.set(0, 0.07, 0);
        const bladeB = new THREE.Mesh(this._droneRotorGeo, this._droneRotorMat);
        bladeB.position.set(0, 0.07, 0);
        bladeB.rotation.y = Math.PI * 0.5;
        const rotorHub = new THREE.Group();
        rotorHub.add(bladeA, bladeB);
        pod.add(rotorHub);
        root.add(pod);
        rotors.push(rotorHub);
      }

      const scanCone = new THREE.Mesh(this._droneScanGeo, this._droneScanMat);
      scanCone.position.y = -0.35;

      root.add(core, armorRing, eyeGroup, armA, armB, scanCone);
      root.position.set(safe.x, this._groundY + def.hoverY, safe.z);
      this.rootGroup.add(root);

      this.drones.push({
        id: def.id,
        label: def.label,
        district: def.district,
        anchorX: safe.x,
        anchorZ: safe.z,
        hoverY: def.hoverY,
        orbitR: def.orbitR,
        speed: def.speed,
        phase: (i * 1.37) % (Math.PI * 2),
        x: safe.x,
        y: this._groundY + def.hoverY,
        z: safe.z,
        kbX: 0,
        kbY: 0,
        kbZ: 0,
        kbVx: 0,
        kbVy: 0,
        kbVz: 0,
        hp: 100,
        maxHp: 100,
        alive: true,
        respawnTimer: 0,
        spawnPop: 1,
        flashTimer: 0,
        mesh: root,
        eyeGroup,
        eyeRing,
        rotors,
        scanCone,
      });
    }
  }

  _initParticles() {
    this._pGeo = new THREE.BoxGeometry(0.18, 0.14, 0.24);
    this._pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
    this._pMesh = new THREE.InstancedMesh(this._pGeo, this._pMat, MAX_PARTICLES);
    this._pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._pMesh.frustumCulled = false;

    this._particles = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this._particles.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        life: 0,
        maxLife: 1,
        scale: 1,
        flat: false,
        gravity: 16,
      });
      _mTmp.makeScale(0, 0, 0);
      this._pMesh.setMatrixAt(i, _mTmp);
      this._pMesh.setColorAt(i, _cTmp.setHex(0xffffff));
    }
    this._pMesh.instanceMatrix.needsUpdate = true;
    if (this._pMesh.instanceColor) this._pMesh.instanceColor.needsUpdate = true;
    this._pCursor = 0;
    this._activeParticleCount = 0;
    this.rootGroup.add(this._pMesh);
  }

  _initProjectiles() {
    this._projectiles = [];
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const bolt = new THREE.Mesh(this._boltGeo, this._boltMat);
      const core = new THREE.Mesh(this._boltCoreGeo, this._boltGlowMat);
      const bill = new THREE.Mesh(this._billGeo, this._cashMat);
      bill.visible = false;

      group.add(bolt, core, bill);
      this.rootGroup.add(group);

      this._projectiles.push({
        active: false,
        weaponIdx: 0,
        x: 0,
        y: 0,
        z: 0,
        prevX: 0,
        prevY: 0,
        prevZ: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        speed: 140,
        damage: 34,
        life: 0,
        maxLife: 0.9,
        target: null,
        hooks: null,
        hitSet: null,
        mesh: group,
        bolt,
        core,
        bill,
      });
    }
  }

  _initShockwaves() {
    this._shockwaves = [];
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const group = new THREE.Group();
      group.visible = false;
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffb347,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const discMat = new THREE.MeshBasicMaterial({
        color: 0xff7b1f,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const ring = new THREE.Mesh(this._shockRingGeo, ringMat);
      const disc = new THREE.Mesh(this._shockDiscGeo, discMat);
      group.add(ring, disc);
      this.rootGroup.add(group);
      this._shockwaves.push({
        active: false,
        age: 0,
        duration: 0.36,
        maxRadius: 10.5,
        mesh: group,
        ringMat,
        discMat,
      });
    }
  }

  _initFlashPool() {
    this._flashes = [];
    for (let i = 0; i < MAX_FLASHES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this._flashGeo, mat);
      mesh.visible = false;
      this.rootGroup.add(mesh);
      this._flashes.push({
        active: false,
        age: 0,
        duration: 0.13,
        baseScale: 1,
        mesh,
        mat,
      });
    }
  }

  _initMuzzleFlash() {
    this._muzzleMat = new THREE.MeshBasicMaterial({
      color: 0x62f7ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this._muzzleMesh = new THREE.Mesh(this._muzzleGeo, this._muzzleMat);
    this._muzzleMesh.visible = false;
    this._muzzleTimer = 0;
    this.rootGroup.add(this._muzzleMesh);
  }

  _initOverlay() {
    if (typeof document === 'undefined' || !document.body) return;
    const old = document.getElementById('combat-overlay');
    if (old) old.remove();

    const ov = document.createElement('div');
    ov.id = 'combat-overlay';
    ov.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9;overflow:hidden;font-family:Inter,system-ui,-apple-system,sans-serif;';
    document.body.appendChild(ov);
    this._overlayEl = ov;

    // Pooled mini HP bars (max 10 visible)
    this._hpPool = [];
    for (let i = 0; i < MAX_HP_BARS; i++) {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:absolute;left:0;top:0;display:none;transform:translate3d(-9999px,-9999px,0) translate(-50%,-100%);width:50px;pointer-events:none;will-change:transform;';

      const lbl = document.createElement('div');
      lbl.style.cssText = 'font-size:9px;font-weight:800;letter-spacing:0.04em;text-align:center;color:#f8fafc;text-shadow:0 1px 3px rgba(0,0,0,0.95);margin-bottom:2px;white-space:nowrap;';

      const track = document.createElement('div');
      track.style.cssText = 'width:100%;height:5px;border-radius:999px;background:rgba(8,12,20,0.82);border:1px solid rgba(255,255,255,0.22);overflow:hidden;box-shadow:0 1px 6px rgba(0,0,0,0.55);';

      const fill = document.createElement('div');
      fill.style.cssText = 'height:100%;width:100%;background:#ff3b5c;border-radius:999px;';

      track.appendChild(fill);
      wrap.append(lbl, track);
      ov.appendChild(wrap);
      this._hpPool.push({
        wrap,
        lbl,
        fill,
        visible: false,
        transform: '',
        width: '100%',
        bg: '#ff3b5c',
        label: '',
        lblVisible: true,
      });
    }

    // Pooled floating damage/loot numbers (max 14)
    this._popupPool = [];
    for (let i = 0; i < MAX_POPUPS; i++) {
      const el = document.createElement('div');
      el.style.cssText = 'position:absolute;left:0;top:0;display:none;transform:translate3d(-9999px,-9999px,0) translate(-50%,-50%);font-size:14px;font-weight:900;letter-spacing:0.02em;white-space:nowrap;text-shadow:0 2px 6px rgba(0,0,0,0.92),0 0 2px rgba(0,0,0,1);pointer-events:none;will-change:transform,opacity;';
      ov.appendChild(el);
      this._popupPool.push({
        el,
        visible: false,
        text: '',
        color: '',
        size: 14,
        transform: '',
        opacity: '',
      });
    }
  }

  // --- Weapons API ---

  setWeapon(idx) {
    const n = WEAPONS.length;
    const raw = Math.floor(Number(idx) || 0);
    this.weaponIdx = ((raw % n) + n) % n;
    return this.getWeaponInfo();
  }

  cycleWeapon(dir = 1) {
    const step = dir < 0 ? -1 : 1;
    return this.setWeapon(this.weaponIdx + step);
  }

  getWeaponInfo() {
    const w = WEAPONS[this.weaponIdx] || WEAPONS[0];
    return {
      index: w.index,
      id: w.id,
      name: w.name,
      key: w.key,
      color: w.color,
      hex: w.hex,
      cooldown: w.cooldown,
      damage: w.damage,
      radius: w.radius,
      range: w.range,
      cooldownFrac: w.cooldown > 0 ? clamp(this._fireCooldown / w.cooldown, 0, 1) : 0,
    };
  }

  // --- Juice VFX ---

  spawnBurst(x, y, z, colorHex = 0x29f2ff, count = 12, speed = 8, opts = {}) {
    const n = Math.min(Math.max(1, count | 0), MAX_PARTICLES);
    const flat = Boolean(opts.flat);
    const baseScale = Number.isFinite(opts.scale) ? opts.scale : 1.0;
    const gravity = Number.isFinite(opts.gravity) ? opts.gravity : (flat ? 5.2 : 17.5);
    const maxLifeBase = Number.isFinite(opts.life) ? opts.life : (flat ? 0.95 : 0.55);

    _cTmp.set(colorHex);
    for (let i = 0; i < n; i++) {
      const idx = this._pCursor;
      this._pCursor = (this._pCursor + 1) % MAX_PARTICLES;
      const p = this._particles[idx];

      const theta = Math.random() * Math.PI * 2;
      const elev = flat ? (0.35 + Math.random() * 0.8) : (Math.random() * 1.15 - 0.12);
      const spd = speed * (0.45 + Math.random() * 0.85);
      if (!p.active) this._activeParticleCount += 1;
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.cos(theta) * Math.cos(elev) * spd;
      p.vy = Math.sin(elev) * spd + (flat ? 2.8 : 2.2);
      p.vz = Math.sin(theta) * Math.cos(elev) * spd;
      p.rx = Math.random() * Math.PI;
      p.ry = Math.random() * Math.PI;
      p.rz = Math.random() * Math.PI;
      p.vrx = (Math.random() - 0.5) * (flat ? 10 : 14);
      p.vry = (Math.random() - 0.5) * (flat ? 12 : 14);
      p.life = 0;
      p.maxLife = maxLifeBase * (0.65 + Math.random() * 0.6);
      p.scale = baseScale * (0.7 + Math.random() * 0.65);
      p.flat = flat;
      p.gravity = gravity;

      this._pMesh.setColorAt(idx, _cTmp);
    }
    if (this._pMesh.instanceColor) this._pMesh.instanceColor.needsUpdate = true;
  }

  _spawnFlash(x, y, z, colorHex = 0xffffff, scale = 1.0, duration = 0.13) {
    let slot = null;
    for (let i = 0; i < this._flashes.length; i++) {
      if (!this._flashes[i].active) {
        slot = this._flashes[i];
        break;
      }
    }
    if (!slot) slot = this._flashes[0];
    slot.active = true;
    slot.age = 0;
    slot.duration = duration;
    slot.baseScale = scale;
    slot.mat.color.set(colorHex);
    slot.mat.opacity = 0.88;
    slot.mesh.position.set(x, y, z);
    slot.mesh.scale.setScalar(scale * 0.65);
    slot.mesh.visible = true;
  }

  _spawnShockwave(x, y, z, radius = 10.5, colorHex = 0xff9d2e) {
    let slot = null;
    for (let i = 0; i < this._shockwaves.length; i++) {
      if (!this._shockwaves[i].active) {
        slot = this._shockwaves[i];
        break;
      }
    }
    if (!slot) slot = this._shockwaves[0];
    slot.active = true;
    slot.age = 0;
    slot.duration = 0.36;
    slot.maxRadius = radius;
    slot.ringMat.color.set(colorHex);
    slot.discMat.color.set(colorHex);
    slot.ringMat.opacity = 0.95;
    slot.discMat.opacity = 0.44;
    slot.mesh.position.set(x, y, z);
    slot.mesh.scale.setScalar(0.5);
    slot.mesh.visible = true;
  }

  _spawnPopup(x, y, z, text, color = '#ffffff', size = 14) {
    if (!this._overlayEl) return;
    if (this._activePopups.length >= MAX_POPUPS) {
      this._activePopups.shift();
    }
    this._activePopups.push({
      x: x + (Math.random() - 0.5) * 0.45,
      y,
      z: z + (Math.random() - 0.5) * 0.45,
      text: String(text),
      color,
      size,
      age: 0,
      duration: POPUP_DURATION,
    });
  }

  _registerHit(comboBoost = 1) {
    this.hitmarkerTimer = HITMARKER_SECS;
    this.combo = Math.min(99, this.combo + comboBoost);
    this._comboTimer = COMBO_WINDOW_SECS;
  }

  // --- Actor State Helpers ---

  _getActorState(entity, isNamed) {
    let st = this._actorStates.get(entity);
    if (!st) {
      const maxHp = isNamed ? 120 : 60;
      st = {
        entity,
        isNamed,
        hp: maxHp,
        maxHp,
        koTimer: 0,
        koElapsed: 0,
        koSpinDir: Math.random() < 0.5 ? -1 : 1,
        kbVx: 0,
        kbVy: 0,
        kbVz: 0,
        liftY: 0,
        hopTimer: 0,
        allied: false,
        hpBarTimer: 0,
      };
      this._actorStates.set(entity, st);
    }
    return st;
  }

  _getPoliceState(unit) {
    let st = this._policeStates.get(unit);
    if (!st) {
      const maxHp = Number.isFinite(unit.maxHp) ? unit.maxHp : 140;
      const curHp = Number.isFinite(unit.hp) ? unit.hp : maxHp;
      st = {
        unit,
        hp: curHp,
        maxHp,
        hpBarTimer: 0,
      };
      this._policeStates.set(unit, st);
    }
    if (Number.isFinite(unit.hp)) st.hp = unit.hp;
    return st;
  }

  // --- Target Acquisition ---

  _collectTargets(policeUnits = []) {
    const out = this._targetScratch;
    out.length = 0;

    // 1. Rogue Drones
    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i];
      if (!d.alive) continue;
      out.push({
        type: 'drone',
        entity: d,
        x: d.x,
        y: d.y,
        z: d.z,
        hitRadius: 1.45,
        label: d.label,
        hp: d.hp,
        maxHp: d.maxHp,
        priority: 0.90, // slight lock-on favoritism so blasting drones feels effortless
      });
    }

    // 2. Pursuing Police Cruisers
    if (Array.isArray(policeUnits)) {
      for (let i = 0; i < policeUnits.length; i++) {
        const u = policeUnits[i];
        if (!isPoliceAlive(u)) continue;
        const p = getPolicePos(u, this._groundY, _vC);
        const st = this._getPoliceState(u);
        out.push({
          type: 'police',
          entity: u,
          x: p.x,
          y: p.y,
          z: p.z,
          hitRadius: 2.35,
          label: u.label || 'NYPD Unit',
          hp: st.hp,
          maxHp: st.maxHp,
          priority: 0.92,
        });
      }
    }

    // 3. Named NPCs (Juno, Silk, Mira, Guy)
    const npcs = this.characters?.npcs;
    if (Array.isArray(npcs)) {
      for (let i = 0; i < npcs.length; i++) {
        const npc = npcs[i];
        if (!npc || npc.ko === true) continue;
        const st = this._actorStates.get(npc);
        if (st && st.koTimer > 0) continue;
        const h = Number.isFinite(npc.height) ? npc.height : 1.8;
        out.push({
          type: 'npc',
          entity: npc,
          isNamed: true,
          x: npc.x,
          y: (Number.isFinite(npc.y) ? npc.y : this._groundY) + h * 0.56,
          z: npc.z,
          hitRadius: 1.05,
          label: npc.name || 'NPC',
          hp: st ? st.hp : 120,
          maxHp: st ? st.maxHp : 120,
          priority: 0.96,
        });
      }
    }

    // 4. Pedestrians
    const peds = this.characters?.pedestrians;
    if (Array.isArray(peds)) {
      for (let i = 0; i < peds.length; i++) {
        const ped = peds[i];
        if (!ped || ped.ko === true || ped.mesh?.visible === false) continue;
        const st = this._actorStates.get(ped);
        if (st && st.koTimer > 0) continue;
        const h = Number.isFinite(ped.height) ? ped.height : 1.75;
        out.push({
          type: 'ped',
          entity: ped,
          isNamed: false,
          x: ped.x,
          y: (Number.isFinite(ped.y) ? ped.y : this._groundY) + h * 0.56,
          z: ped.z,
          hitRadius: 0.95,
          label: ped.dqn?.name || ped.name || 'Citizen',
          hp: st ? st.hp : 60,
          maxHp: st ? st.maxHp : 60,
          priority: 1.0,
        });
      }
    }

    return out;
  }

  getNearestTarget(originPos, aimDir, maxDist = 75, policeUnits = [], options = {}) {
    const ox = Number(originPos?.x) || 0;
    const oy = Number.isFinite(originPos?.y) ? originPos.y : this._groundY + 1.5;
    const oz = Number(originPos?.z) || 0;

    _vA.set(Number(aimDir?.x) || 0, Number(aimDir?.y) || 0, Number.isFinite(aimDir?.z) ? aimDir.z : -1);
    if (_vA.lengthSq() < 1e-6) _vA.set(0, 0, -1);
    else _vA.normalize();

    const targets = this._collectTargets(policeUnits);
    const minCos = Number.isFinite(options.minCos) ? options.minCos : AUTO_AIM_COS;
    const onlyTypes = options.onlyTypes || null;

    let best = null;
    let bestScore = Infinity;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (onlyTypes && !onlyTypes.has(t.type)) continue;

      const dx = t.x - ox;
      const dy = t.y - oy;
      const dz = t.z - oz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.8 || dist > maxDist) continue;

      const dot = (dx * _vA.x + dy * _vA.y + dz * _vA.z) / dist;
      if (dot < minCos) continue;

      // Score balances aim alignment and proximity (lower is better)
      const anglePenalty = (1 - dot) * 220;
      const score = (dist * 0.65 + anglePenalty) * (t.priority || 1.0);
      if (score < bestScore) {
        bestScore = score;
        best = {
          type: t.type,
          entity: t.entity,
          isNamed: Boolean(t.isNamed),
          x: t.x,
          y: t.y,
          z: t.z,
          dist,
          label: t.label,
          hp: t.hp,
          maxHp: t.maxHp,
        };
      }
    }

    return best;
  }

  // --- Damage & Tip Handlers ---

  _applyDamageToDrone(drone, dmg, dirX, dirY, dirZ, hooks, isShockwave = false) {
    if (!drone || !drone.alive) return false;
    drone.hp = Math.max(0, drone.hp - dmg);
    drone.flashTimer = 0.14;
    drone.kbVx += dirX * (isShockwave ? 14 : 6.2);
    drone.kbVy += (isShockwave ? 7.5 : 1.6) + dirY * 2.5;
    drone.kbVz += dirZ * (isShockwave ? 14 : 6.2);

    this._registerHit(1);
    const comboTag = this.combo >= 2 ? ` x${this.combo}` : '';
    this._spawnFlash(drone.x, drone.y, drone.z, 0xffd166, isShockwave ? 1.5 : 1.15, 0.12);
    this.spawnBurst(drone.x, drone.y, drone.z, 0xff9f2e, isShockwave ? 16 : 9, isShockwave ? 12 : 8.5);
    this._spawnPopup(drone.x, drone.y + 1.0, drone.z, `-${dmg}${comboTag}`, isShockwave ? '#ffb347' : '#5ef2ff', 14);

    if (drone.hp <= 0) {
      drone.alive = false;
      drone.respawnTimer = DRONE_RESPAWN_SECS;
      drone.mesh.visible = false;
      this.dronesDestroyed += 1;

      const reward = 75;
      this.gameplay?.addCash?.(reward);
      const lvl = this.gameplay?.addXp?.(35, 'drone');

      this.shake = clamp(this.shake + 0.55, 0, 1);
      this.spawnBurst(drone.x, drone.y, drone.z, 0xff5a1f, 24, 15, { scale: 1.45, life: 0.72 });
      this.spawnBurst(drone.x, drone.y, drone.z, 0x29f2ff, 14, 12, { scale: 1.05, life: 0.55 });
      this._spawnFlash(drone.x, drone.y, drone.z, 0xfff3b0, 2.35, 0.22);
      this._spawnShockwave(drone.x, drone.y, drone.z, 6.2, 0xff6b2b);
      this._spawnPopup(drone.x, drone.y + 1.5, drone.z, `DRONE KO! +$${reward}`, '#ffe14d', 16);
      this.audio?.play?.('coin');
      if (lvl?.leveledUp) this.audio?.play?.('levelup');
      hooks?.onDroneDestroyed?.(drone);
    }
    return true;
  }

  _applyDamageToPolice(unit, dmg, dirX, dirY, dirZ, hooks, isShockwave = false) {
    if (!isPoliceAlive(unit)) return false;
    const st = this._getPoliceState(unit);
    const pos = getPolicePos(unit, this._groundY, _vC);
    this._registerHit(1);
    const comboTag = this.combo >= 2 ? ` x${this.combo}` : '';
    this._spawnFlash(pos.x, pos.y + 0.3, pos.z, 0x8be9ff, isShockwave ? 1.8 : 1.3, 0.12);
    this.spawnBurst(pos.x, pos.y + 0.2, pos.z, 0x3b9eff, isShockwave ? 14 : 9, 10);
    this._spawnPopup(pos.x, pos.y + 1.8, pos.z, `-${dmg}${comboTag}`, '#7de8ff', 14);

    // Single source of truth: let missions.damagePoliceUnit() mutate HP, award +$200, and explode once.
    if (typeof hooks?.onPoliceHit === 'function') {
      hooks.onPoliceHit(unit, dmg, this.combo);
      hooks?.onCrime?.('assault', { x: pos.x, y: pos.y, z: pos.z, entity: unit, isPolice: true });
      if (Number.isFinite(unit.hp)) st.hp = unit.hp;
      if (isPoliceAlive(unit)) {
        st.hpBarTimer = 6.0;
        this._activePolice.add(unit);
      } else {
        this.shake = clamp(this.shake + 0.52, 0, 1);
        this._activePolice.delete(unit);
      }
      return true;
    }

    // Standalone fallback when no external police handler is provided
    st.hp = Math.max(0, st.hp - dmg);
    st.hpBarTimer = 6.0;
    if (Number.isFinite(unit.hp)) unit.hp = st.hp;
    this._activePolice.add(unit);
    hooks?.onCrime?.('assault', { x: pos.x, y: pos.y, z: pos.z, entity: unit, isPolice: true });

    if (st.hp <= 0) {
      unit.alive = false;
      unit.disabled = true;
      const bounty = 120;
      this.gameplay?.addCash?.(bounty);
      const lvl = this.gameplay?.addXp?.(40, 'police_ko');
      this.shake = clamp(this.shake + 0.58, 0, 1);
      this.spawnBurst(pos.x, pos.y + 0.5, pos.z, 0xff7b1f, 22, 14, { scale: 1.4, life: 0.72 });
      this._spawnShockwave(pos.x, this._groundY + 0.35, pos.z, 6.8, 0x3b9eff);
      this._spawnPopup(pos.x, pos.y + 2.2, pos.z, `UNIT DOWN! +$${bounty}`, '#ffe14d', 16);
      this.audio?.play?.('coin');
      if (lvl?.leveledUp) this.audio?.play?.('levelup');
      hooks?.onPoliceDisabled?.(unit);
      hooks?.onPoliceDestroyed?.(unit);
    }
    return true;
  }

  _applyDamageToActor(entity, isNamed, dmg, dirX, dirZ, hooks, isShockwave = false) {
    if (!entity) return false;
    const st = this._getActorState(entity, isNamed);
    if (st.koTimer > 0) return false;

    st.hp = Math.max(0, st.hp - dmg);
    st.hpBarTimer = 5.5;
    st.kbVx += dirX * (isShockwave ? 14.5 : 5.8);
    st.kbVz += dirZ * (isShockwave ? 14.5 : 5.8);
    if (isShockwave) {
      st.kbVy = Math.max(st.kbVy, 7.2);
    }
    this._activeActors.add(st);

    const h = Number.isFinite(entity.height) ? entity.height : 1.8;
    const baseY = Number.isFinite(entity.y) ? entity.y : this._groundY;
    this._registerHit(1);

    this._spawnFlash(entity.x, baseY + h * 0.55, entity.z, 0xff4d6d, isShockwave ? 1.25 : 0.95, 0.13);
    this.spawnBurst(entity.x, baseY + h * 0.6, entity.z, 0xff6b8b, isShockwave ? 12 : 7, 8.2);

    if (st.hp <= 0) {
      st.koTimer = NPC_RESPAWN_SECS;
      st.koElapsed = 0;
      st.koSpinDir = Math.random() < 0.5 ? -1 : 1;
      entity.ko = true;
      st.kbVx += dirX * (isShockwave ? 8.0 : 4.2);
      st.kbVz += dirZ * (isShockwave ? 8.0 : 4.2);
      st.kbVy = Math.max(st.kbVy, isShockwave ? 8.2 : 4.0);
      this.kos += 1;

      const drop = 40 + Math.floor(Math.random() * 51); // $40..$90
      this.gameplay?.addCash?.(drop);
      const lvl = this.gameplay?.addXp?.(20, 'ko');

      this.spawnBurst(entity.x, baseY + 0.9, entity.z, 0x3cff82, 10, 7.5, { flat: true, scale: 1.05 });
      this._spawnPopup(entity.x, baseY + h + 0.65, entity.z, `KO! +$${drop}`, '#ffdf5e', 15);
      this.audio?.play?.('coin');
      if (lvl?.leveledUp) this.audio?.play?.('levelup');

      hooks?.onCrime?.('ko', { x: entity.x, y: baseY, z: entity.z, entity, isNamed });
      if (isNamed) {
        this.characters?.setNPCBubble?.(entity.id, 'Whoa! Respawning in 22s!', 'bewildered');
      }
    } else {
      const comboTag = this.combo >= 2 ? ` x${this.combo}` : '';
      this._spawnPopup(entity.x, baseY + h + 0.45, entity.z, `-${dmg}${comboTag}`, '#ff7aa2', 14);
      hooks?.onCrime?.('assault', { x: entity.x, y: baseY, z: entity.z, entity, isNamed });
      if (isNamed && Math.random() < 0.55) {
        this.characters?.setNPCBubble?.(entity.id, 'Hey! Watch the ray!', 'anxious');
      }
    }
    return true;
  }

  _applyCashRayToActor(entity, isNamed) {
    if (!entity) return false;
    const st = this._getActorState(entity, isNamed);
    if (st.koTimer > 0) return false;

    // Skip spending $10 when already allied and at full HP.
    const alreadyMaxAllied = st.allied && st.hp >= st.maxHp;
    if (!alreadyMaxAllied && (this.gameplay?.stats?.cash ?? 0) >= 10) {
      this.gameplay.spendCash(10);
    }

    st.hp = Math.min(st.maxHp, st.hp + 20);
    st.hopTimer = 0.45;
    st.allied = true;
    this._activeActors.add(st);

    if (entity.dqn) {
      if (!alreadyMaxAllied) entity.dqn.money = (Number(entity.dqn.money) || 0) + 10;
      entity.dqn.energy = Math.min(100, (Number(entity.dqn.energy) || 50) + 18);
      if (!alreadyMaxAllied && Number.isFinite(entity.dqn.allies)) entity.dqn.allies += 1;
    }

    const deed = !alreadyMaxAllied ? this.gameplay?.recordGoodDeed?.(10, 18) : null;
    if (isNamed) {
      const quips = [
        'Cash rain! You’re the real deal!',
        'Ten bucks?! Free City legend!',
        'You just made my whole shift!',
        'Whoa, green bills! Count me in!',
      ];
      this.characters?.setNPCBubble?.(entity.id, quips[Math.floor(Math.random() * quips.length)], 'happy');
    } else {
      entity.mood = 'happy';
    }

    const h = Number.isFinite(entity.height) ? entity.height : 1.8;
    const baseY = Number.isFinite(entity.y) ? entity.y : this._groundY;
    this._registerHit(1);
    this._spawnFlash(entity.x, baseY + h * 0.55, entity.z, 0x3cff82, 1.05, 0.16);
    this.spawnBurst(entity.x, baseY + h * 0.72, entity.z, 0x3cff82, 12, 6.8, { flat: true, scale: 1.25 });
    this._spawnPopup(entity.x, baseY + h + 0.65, entity.z, alreadyMaxAllied ? 'ALLY!' : 'ALLY +$10!', '#4dff91', 15);
    this.audio?.play?.('tip');
    if (deed?.leveledUp) this.audio?.play?.('levelup');
    return true;
  }

  // --- Fire Weapon ---

  fire(originPos, aimDir, isInCar = false, hooks = {}) {
    const w = WEAPONS[this.weaponIdx] || WEAPONS[0];
    if (this._fireCooldown > 0) {
      return { fired: false, weapon: w.id, targetType: null, hit: false };
    }

    this._fireCooldown = w.cooldown;
    this.shotsFired += 1;

    const origin = readVec(originPos, _vOrigin, this._groundY + (isInCar ? 1.55 : 1.38));
    const dir = readVec(aimDir, _vDir, 0);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    else dir.normalize();

    const policeUnits = hooks?.policeUnits || [];

    // Muzzle flash slightly ahead of origin (no point lights!)
    const mx = origin.x + dir.x * (isInCar ? 1.85 : 0.75);
    const my = origin.y + dir.y * (isInCar ? 0.65 : 0.35);
    const mz = origin.z + dir.z * (isInCar ? 1.85 : 0.75);
    this._muzzleMesh.position.set(mx, my, mz);
    this._muzzleMesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    this._muzzleMesh.scale.setScalar(w.index === 1 ? 2.1 : 1.0);
    this._muzzleMat.color.setHex(w.hex);
    this._muzzleMat.opacity = 0.92;
    this._muzzleMesh.visible = true;
    this._muzzleTimer = 0.075;

    this.shake = clamp(this.shake + w.shake, 0, 1);

    // WEAPON 1: SHOCKWAVE (10m AoE pulse blast!)
    if (w.index === 1) {
      this.audio?.play?.('shockwave');
      const blastX = origin.x + dir.x * 1.4;
      const blastY = Math.max(this._groundY + 0.5, origin.y);
      const blastZ = origin.z + dir.z * 1.4;
      const rad = w.radius;

      this._spawnShockwave(blastX, this._groundY + 0.35, blastZ, rad + 0.5, w.hex);
      this.spawnBurst(blastX, blastY, blastZ, 0xff9d2e, 26, 15.5, { scale: 1.25, life: 0.6 });
      this.spawnBurst(blastX, blastY + 0.3, blastZ, 0xfff0a6, 14, 11.5, { scale: 0.95, life: 0.42 });

      const targets = this._collectTargets(policeUnits);
      let firstType = null;
      let hitCount = 0;

      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        const dx = t.x - blastX;
        const dy = t.y - blastY;
        const dz = t.z - blastZ;
        const hDist = Math.hypot(dx, dz);
        if (hDist > rad + (t.hitRadius || 0.8) || Math.abs(dy) > 8.5) continue;

        const inv = hDist > 1e-4 ? 1 / hDist : 1;
        const nx = hDist > 1e-4 ? dx * inv : Math.cos(i * 1.7);
        const nz = hDist > 1e-4 ? dz * inv : Math.sin(i * 1.7);
        let didHit = false;
        if (t.type === 'drone') {
          didHit = this._applyDamageToDrone(t.entity, w.damage, nx, 0.35, nz, hooks, true);
        } else if (t.type === 'police') {
          didHit = this._applyDamageToPolice(t.entity, w.damage, nx, 0.25, nz, hooks, true);
        } else {
          didHit = this._applyDamageToActor(t.entity, Boolean(t.isNamed), w.damage, nx, nz, hooks, true);
        }
        if (didHit) {
          hitCount += 1;
          if (!firstType) firstType = t.type;
        }
      }

      return { fired: true, weapon: w.id, targetType: firstType, hit: hitCount > 0 };
    }

    // WEAPON 0: BLASTER | WEAPON 2: CASH RAY
    const isCash = w.index === 2;
    this.audio?.play?.(isCash ? 'tip' : 'shoot');

    const target = this.getNearestTarget(
      { x: mx, y: my, z: mz },
      dir,
      w.range,
      policeUnits,
      isCash ? { onlyTypes: CASH_RAY_TYPES } : {}
    );

    let shotDirX = dir.x;
    let shotDirY = dir.y;
    let shotDirZ = dir.z;
    if (target) {
      const tx = target.x - mx;
      const ty = target.y - my;
      const tz = target.z - mz;
      const tLen = Math.hypot(tx, ty, tz);
      if (tLen > 0.2) {
        shotDirX = tx / tLen;
        shotDirY = ty / tLen;
        shotDirZ = tz / tLen;
      }
    }

    // Spawn sleek pooled projectile bolt (or fluttering green $10 bills!)
    const volley = isCash ? 3 : 1;
    const hitSet = isCash ? new Set() : null;
    for (let v = 0; v < volley; v++) {
      const slot = this._allocProjectile();
      const spread = isCash ? (v - 1) * 0.055 : 0;
      const sx = shotDirX - shotDirZ * spread;
      const sz = shotDirZ + shotDirX * spread;
      const sLen = Math.hypot(sx, shotDirY, sz) || 1;
      const vx = (sx / sLen) * w.speed;
      const vy = (shotDirY / sLen) * w.speed;
      const vz = (sz / sLen) * w.speed;

      slot.active = true;
      slot.weaponIdx = w.index;
      slot.x = mx;
      slot.y = my;
      slot.z = mz;
      slot.prevX = mx;
      slot.prevY = my;
      slot.prevZ = mz;
      slot.vx = vx;
      slot.vy = vy;
      slot.vz = vz;
      slot.speed = w.speed;
      slot.damage = w.damage;
      slot.life = 0;
      slot.maxLife = w.range / w.speed;
      slot.target = v === (isCash ? 1 : 0) ? target : null;
      slot.hooks = hooks;
      slot.hitSet = hitSet;

      slot.bolt.visible = !isCash;
      slot.core.visible = !isCash;
      slot.bill.visible = isCash;
      slot.mesh.position.set(mx, my, mz);
      _vB.set(vx, vy, vz).normalize();
      slot.mesh.quaternion.setFromUnitVectors(_vFwd, _vB);
      slot.mesh.visible = true;
    }

    // Muzzle spark puff
    this.spawnBurst(mx, my, mz, w.hex, isCash ? 4 : 5, isCash ? 4.5 : 6.5, { flat: isCash, life: 0.28, scale: isCash ? 0.95 : 0.65 });

    return {
      fired: true,
      weapon: w.id,
      targetType: target?.type || null,
      hit: Boolean(target),
    };
  }

  _allocProjectile() {
    for (let i = 0; i < this._projectiles.length; i++) {
      if (!this._projectiles[i].active) return this._projectiles[i];
    }
    return this._projectiles[0];
  }

  // --- Frame Update ---

  update(dt, elapsed, playerPos, hooks = {}) {
    const safeDt = clamp(Number(dt) || 0.016, 0, 0.05);
    const t = Number.isFinite(elapsed) ? elapsed : (this._elapsed + safeDt);
    this._elapsed = t;

    // Cooldowns & juice decay
    if (this._fireCooldown > 0) this._fireCooldown = Math.max(0, this._fireCooldown - safeDt);
    if (this.hitmarkerTimer > 0) this.hitmarkerTimer = Math.max(0, this.hitmarkerTimer - safeDt);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - safeDt * 3.1);
    if (this._comboTimer > 0) {
      this._comboTimer -= safeDt;
      if (this._comboTimer <= 0) {
        this._comboTimer = 0;
        this.combo = 0;
      }
    }

    if (this._muzzleTimer > 0) {
      this._muzzleTimer -= safeDt;
      if (this._muzzleTimer <= 0) {
        this._muzzleMesh.visible = false;
      } else {
        this._muzzleMat.opacity = clamp(this._muzzleTimer / 0.075, 0, 1) * 0.92;
      }
    }

    const policeUnits = hooks?.policeUnits || [];

    this._updateProjectiles(safeDt, policeUnits);
    this._updateDrones(safeDt, t, playerPos);
    this._updateActiveActors(safeDt, t);
    this._updateActivePoliceTimers(safeDt);
    this._updateParticles(safeDt);
    this._updateShockwaves(safeDt);
    this._updateFlashes(safeDt);
    this._updatePopupAges(safeDt);
  }

  _updateProjectiles(dt, policeUnits) {
    let hasActive = false;
    for (let i = 0; i < this._projectiles.length; i++) {
      if (this._projectiles[i].active) {
        hasActive = true;
        break;
      }
    }
    if (!hasActive) return;

    const targets = this._collectTargets(policeUnits);

    for (let i = 0; i < this._projectiles.length; i++) {
      const p = this._projectiles[i];
      if (!p.active) continue;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.target = null;
        p.hooks = null;
        p.hitSet = null;
        p.mesh.visible = false;
        continue;
      }

      // Subtle soft homing if locked onto a live target (keeps action crisp vs moving drones/cruisers)
      if (p.target && p.target.entity) {
        const ent = p.target.entity;
        const tType = p.target.type;
        const isDead =
          (tType === 'drone' && ent.alive === false) ||
          (tType === 'police' && !isPoliceAlive(ent)) ||
          ((tType === 'npc' || tType === 'ped') && ent.ko === true);
        if (isDead) {
          p.target = null;
        } else {
          let tx = ent.x;
          let ty = p.target.y;
          let tz = ent.z;
          if (tType === 'police') {
            const pp = getPolicePos(ent, this._groundY, _vC);
            tx = pp.x;
            ty = pp.y;
            tz = pp.z;
          } else if (tType === 'drone') {
            ty = ent.y;
          } else {
            const h = Number.isFinite(ent.height) ? ent.height : 1.8;
            ty = (Number.isFinite(ent.y) ? ent.y : this._groundY) + h * 0.56;
          }
          const dx = tx - p.x;
          const dy = ty - p.y;
          const dz = tz - p.z;
          const d = Math.hypot(dx, dy, dz);
          if (d > 0.1) {
            const blend = 1 - Math.exp(-12 * dt);
            p.vx += ((dx / d) * p.speed - p.vx) * blend;
            p.vy += ((dy / d) * p.speed - p.vy) * blend;
            p.vz += ((dz / d) * p.speed - p.vz) * blend;
          }
        }
      }

      p.prevX = p.x;
      p.prevY = p.y;
      p.prevZ = p.z;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);

      if (p.weaponIdx === 2) {
        p.bill.rotation.x += dt * 11;
        p.bill.rotation.z += dt * 9;
      }

      // Hit check against swept segment
      let collided = false;
      for (let j = 0; j < targets.length; j++) {
        const t = targets[j];
        // Cash Ray only interacts with citizens & named NPCs (once per volley)
        if (p.weaponIdx === 2) {
          if (!CASH_RAY_TYPES.has(t.type)) continue;
          if (p.hitSet && p.hitSet.has(t.entity)) continue;
        }

        const r = (t.hitRadius || 1.0) + 0.35;
        const dSq = distSqPointToSegment(t.x, t.y, t.z, p.prevX, p.prevY, p.prevZ, p.x, p.y, p.z);
        if (dSq <= r * r) {
          const inv = 1 / (Math.hypot(p.vx, p.vy, p.vz) || 1);
          const dx = p.vx * inv;
          const dy = p.vy * inv;
          const dz = p.vz * inv;

          if (p.weaponIdx === 2) {
            if (p.hitSet) p.hitSet.add(t.entity);
            this._applyCashRayToActor(t.entity, Boolean(t.isNamed));
          } else if (t.type === 'drone') {
            this._applyDamageToDrone(t.entity, p.damage, dx, dy, dz, p.hooks, false);
          } else if (t.type === 'police') {
            this._applyDamageToPolice(t.entity, p.damage, dx, dy, dz, p.hooks, false);
          } else {
            this._applyDamageToActor(t.entity, Boolean(t.isNamed), p.damage, dx, dz, p.hooks, false);
          }
          collided = true;
          break;
        }
      }

      if (collided || p.y <= this._groundY - 0.1) {
        if (!collided && p.y <= this._groundY - 0.1) {
          this.spawnBurst(p.x, this._groundY + 0.15, p.z, p.weaponIdx === 2 ? 0x3cff82 : 0x29f2ff, 4, 4.5, { flat: p.weaponIdx === 2, life: 0.3 });
        }
        p.active = false;
        p.target = null;
        p.hooks = null;
        p.hitSet = null;
        p.mesh.visible = false;
      }
    }
  }

  _updateDrones(dt, elapsed, playerPos) {
    const px = Number.isFinite(playerPos?.x) ? playerPos.x : null;
    const pz = Number.isFinite(playerPos?.z) ? playerPos.z : null;

    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i];
      if (!d.alive) {
        d.respawnTimer -= dt;
        if (d.respawnTimer <= 0) {
          d.alive = true;
          d.hp = d.maxHp;
          d.kbX = d.kbY = d.kbZ = 0;
          d.kbVx = d.kbVy = d.kbVz = 0;
          d.spawnPop = 0.05;
          d.mesh.visible = true;
          d.mesh.scale.setScalar(0.05);
          this.spawnBurst(d.anchorX, this._groundY + d.hoverY, d.anchorZ, 0xff4d6d, 10, 6.5);
        }
        continue;
      }

      // Spring knockback decay
      const drag = Math.exp(-5.8 * dt);
      d.kbVx *= drag;
      d.kbVy *= drag;
      d.kbVz *= drag;
      d.kbX = (d.kbX + d.kbVx * dt) * Math.exp(-3.4 * dt);
      d.kbY = (d.kbY + d.kbVy * dt) * Math.exp(-3.4 * dt);
      d.kbZ = (d.kbZ + d.kbVz * dt) * Math.exp(-3.4 * dt);

      const ang = elapsed * d.speed + d.phase;
      const baseX = d.anchorX + Math.cos(ang) * d.orbitR;
      const baseZ = d.anchorZ + Math.sin(ang * 0.85) * d.orbitR;
      const baseY = this._groundY + d.hoverY + Math.sin(elapsed * 2.1 + d.phase) * 0.42;

      d.x = baseX + d.kbX;
      d.y = Math.max(this._groundY + 1.4, baseY + d.kbY);
      d.z = baseZ + d.kbZ;
      d.mesh.position.set(d.x, d.y, d.z);

      // Face player when nearby, else face orbit tangent
      let yaw = Math.atan2(-Math.sin(ang), Math.cos(ang * 0.85));
      if (px !== null && pz !== null) {
        const dist = Math.hypot(px - d.x, pz - d.z);
        if (dist < 42) {
          yaw = Math.atan2(px - d.x, pz - d.z);
        }
      }
      d.mesh.rotation.y = yaw;

      // Tilt from knockback + hurt jitter
      const hurtJitter = d.hp < d.maxHp ? Math.sin(elapsed * 32 + i) * 0.06 : 0;
      d.mesh.rotation.x = clamp(-d.kbVz * 0.08 + hurtJitter, -0.5, 0.5);
      d.mesh.rotation.z = clamp(d.kbVx * 0.08, -0.5, 0.5);

      // Spin eye ring & rotors
      d.eyeRing.rotation.z = elapsed * (d.hp < d.maxHp ? 7.5 : 3.2) + d.phase;
      for (let r = 0; r < d.rotors.length; r++) {
        d.rotors[r].rotation.y += dt * (r % 2 === 0 ? 28 : -28);
      }

      if (d.spawnPop < 1) {
        d.spawnPop = Math.min(1, d.spawnPop + dt * 2.6);
        d.mesh.scale.setScalar(d.spawnPop);
      }
      if (d.flashTimer > 0) {
        d.flashTimer -= dt;
      }
    }
  }

  _updateActiveActors(dt, elapsed) {
    for (const st of this._activeActors) {
      const ent = st.entity;
      if (!ent || !ent.mesh) {
        this._activeActors.delete(st);
        continue;
      }

      if (st.hpBarTimer > 0) st.hpBarTimer -= dt;

      // Knockback slide & vertical bounce
      if (Math.abs(st.kbVx) > 0.08 || Math.abs(st.kbVz) > 0.08 || st.liftY > 0.01 || st.kbVy > 0.08) {
        const nextX = ent.x + st.kbVx * dt;
        const nextZ = ent.z + st.kbVz * dt;
        const safe = this._safeResolve(nextX, nextZ, 0.45);
        ent.x = safe.x;
        ent.z = safe.z;
        const drag = Math.exp(-5.4 * dt);
        st.kbVx *= drag;
        st.kbVz *= drag;

        st.kbVy -= 22.0 * dt;
        st.liftY += st.kbVy * dt;
        if (st.liftY <= 0) {
          st.liftY = 0;
          st.kbVy = st.kbVy < -4.2 ? -st.kbVy * 0.28 : 0;
        }
      }

      const baseY = Number.isFinite(ent.y) ? ent.y : this._groundY;

      if (st.koTimer > 0) {
        st.koTimer -= dt;
        st.koElapsed += dt;
        if (st.koTimer <= 0) {
          // Cheerful Free City respawn!
          st.hp = st.maxHp;
          st.koTimer = 0;
          st.koElapsed = 0;
          st.liftY = 0;
          st.kbVx = st.kbVy = st.kbVz = 0;
          ent.ko = false;
          ent.mesh.visible = true;
          ent.mesh.rotation.x = 0;
          ent.mesh.rotation.z = 0;
          ent.mesh.position.y = baseY;
          this.spawnBurst(ent.x, baseY + 1.0, ent.z, 0x5ef2df, 6, 5.5, { life: 0.42 });
          if (st.isNamed) {
            this.characters?.setNPCBubble?.(ent.id, 'I’m back! That was wild.', 'amused');
          }
        } else if (st.koElapsed < 1.5) {
          const fall = clamp(st.koElapsed / 0.28, 0, 1);
          ent.mesh.visible = true;
          ent.mesh.rotation.x = Math.PI * 0.45 * fall;
          ent.mesh.rotation.y += st.koSpinDir * dt * 6.5 * (1 - fall * 0.7);
          ent.mesh.position.set(ent.x, baseY + st.liftY + 0.14 * fall, ent.z);
        } else {
          ent.mesh.visible = false;
        }
        continue;
      }

      // Happy cheer hop after Cash Ray tip
      if (st.hopTimer > 0) {
        st.hopTimer = Math.max(0, st.hopTimer - dt);
        const hopPhase = Math.sin((1 - st.hopTimer / 0.45) * Math.PI);
        ent.mesh.position.set(ent.x, baseY + st.liftY + hopPhase * 0.55, ent.z);
        ent.mesh.rotation.x = 0;
        ent.mesh.rotation.z = Math.sin(elapsed * 20) * 0.10 * hopPhase;
      } else {
        ent.mesh.position.set(ent.x, baseY + st.liftY, ent.z);
        ent.mesh.rotation.x = 0;
        ent.mesh.rotation.z = 0;
      }

      const idle =
        st.hp >= st.maxHp &&
        st.hpBarTimer <= 0 &&
        st.hopTimer <= 0 &&
        st.liftY <= 0.01 &&
        Math.abs(st.kbVx) <= 0.08 &&
        Math.abs(st.kbVz) <= 0.08;
      if (idle) {
        this._activeActors.delete(st);
      }
    }
  }

  _updateActivePoliceTimers(dt) {
    for (const unit of this._activePolice) {
      const st = this._policeStates.get(unit);
      if (!st || !isPoliceAlive(unit)) {
        this._activePolice.delete(unit);
        continue;
      }
      if (st.hpBarTimer > 0) st.hpBarTimer -= dt;
      if (st.hp >= st.maxHp && st.hpBarTimer <= 0) {
        this._activePolice.delete(unit);
      }
    }
  }

  _updateParticles(dt) {
    if (this._activeParticleCount <= 0) return;
    let dirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this._particles[i];
      if (!p.active) continue;
      dirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this._activeParticleCount = Math.max(0, this._activeParticleCount - 1);
        _mTmp.makeScale(0, 0, 0);
        this._pMesh.setMatrixAt(i, _mTmp);
        continue;
      }

      p.vy -= p.gravity * dt;
      if (p.flat) {
        // Gentle fluttering cash bill drag
        const drag = Math.exp(-2.8 * dt);
        p.vx *= drag;
        p.vz *= drag;
        p.vx += Math.sin(this._elapsed * 9 + i) * 0.65 * dt;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < this._groundY + 0.08) {
        p.y = this._groundY + 0.08;
        p.vy = -p.vy * 0.32;
        p.vx *= 0.72;
        p.vz *= 0.72;
      }

      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;

      const u = p.life / p.maxLife;
      const sc = p.scale * (1 - u * u);
      _eTmp.set(p.rx, p.ry, p.rz);
      _qTmp.setFromEuler(_eTmp);
      _sTmp.set(p.flat ? sc * 1.9 : sc, p.flat ? sc * 0.18 : sc, p.flat ? sc * 0.95 : sc);
      _vA.set(p.x, p.y, p.z);
      _mTmp.compose(_vA, _qTmp, _sTmp);
      this._pMesh.setMatrixAt(i, _mTmp);
    }
    if (dirty) this._pMesh.instanceMatrix.needsUpdate = true;
  }

  _updateShockwaves(dt) {
    for (let i = 0; i < this._shockwaves.length; i++) {
      const s = this._shockwaves[i];
      if (!s.active) continue;
      s.age += dt;
      const u = s.age / s.duration;
      if (u >= 1) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - (1 - u) * (1 - u) * (1 - u);
      const rad = 0.6 + (s.maxRadius - 0.6) * easeOut;
      s.mesh.scale.setScalar(rad);
      s.ringMat.opacity = (1 - u) * 0.95;
      s.discMat.opacity = (1 - u) * (1 - u) * 0.42;
    }
  }

  _updateFlashes(dt) {
    for (let i = 0; i < this._flashes.length; i++) {
      const f = this._flashes[i];
      if (!f.active) continue;
      f.age += dt;
      const u = f.age / f.duration;
      if (u >= 1) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      f.mesh.scale.setScalar(f.baseScale * (0.7 + u * 0.9));
      f.mat.opacity = (1 - u) * 0.85;
    }
  }

  _updatePopupAges(dt) {
    for (let i = this._activePopups.length - 1; i >= 0; i--) {
      const p = this._activePopups[i];
      p.age += dt;
      if (p.age >= p.duration) {
        this._activePopups.splice(i, 1);
      }
    }
  }

  // --- DOM Overlay Projection ---

  updateOverlay(camera, width, height) {
    if (!this._overlayEl || !camera) return;
    const w = Number.isFinite(width) && width > 0 ? width : window.innerWidth;
    const h = Number.isFinite(height) && height > 0 ? height : window.innerHeight;
    const camPos = camera.position;

    // 1. Pooled mini HP bars (max 10 visible)
    const bars = this._barsScratch;
    bars.length = 0;

    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i];
      if (!d.alive) continue;
      const dist = Math.hypot(d.x - camPos.x, d.y - camPos.y, d.z - camPos.z);
      if (dist > 110) continue;
      // Show damaged drones always within 110m, undamaged drones within 48m so Broadway looks alive!
      if (d.hp >= d.maxHp && dist > 48) continue;
      bars.push({
        x: d.x,
        y: d.y + 1.05,
        z: d.z,
        hp: d.hp,
        maxHp: d.maxHp,
        color: '#ff3b5c',
        label: d.hp < d.maxHp ? d.label : 'ANTWAN',
        dist: d.hp < d.maxHp ? dist * 0.5 : dist,
      });
    }

    for (const st of this._activeActors) {
      if (st.koTimer > 0 || (st.hp >= st.maxHp && st.hpBarTimer <= 0)) continue;
      const ent = st.entity;
      if (!ent) continue;
      const eh = Number.isFinite(ent.height) ? ent.height : 1.8;
      const ey = (Number.isFinite(ent.y) ? ent.y : this._groundY) + eh + 0.35;
      const dist = Math.hypot(ent.x - camPos.x, ey - camPos.y, ent.z - camPos.z);
      if (dist > 95) continue;
      bars.push({
        x: ent.x,
        y: ey,
        z: ent.z,
        hp: st.hp,
        maxHp: st.maxHp,
        color: st.isNamed ? '#ff9f43' : '#ff6b8b',
        label: st.isNamed ? (ent.name || '') : '',
        dist: dist * 0.7,
      });
    }

    for (const unit of this._activePolice) {
      if (!isPoliceAlive(unit)) continue;
      const st = this._policeStates.get(unit);
      if (!st || (st.hp >= st.maxHp && st.hpBarTimer <= 0)) continue;
      const pos = getPolicePos(unit, this._groundY, _vC);
      const dist = Math.hypot(pos.x - camPos.x, pos.y - camPos.y, pos.z - camPos.z);
      if (dist > 110) continue;
      bars.push({
        x: pos.x,
        y: pos.y + 1.45,
        z: pos.z,
        hp: st.hp,
        maxHp: st.maxHp,
        color: '#3b9eff',
        label: 'NYPD',
        dist: dist * 0.6,
      });
    }

    bars.sort((a, b) => a.dist - b.dist);
    let usedBars = 0;
    for (let i = 0; i < bars.length && usedBars < this._hpPool.length; i++) {
      const b = bars[i];
      _vA.set(b.x, b.y, b.z).project(camera);
      if (_vA.z < -1 || _vA.z > 1) continue;
      const sx = (_vA.x * 0.5 + 0.5) * w;
      const sy = (-_vA.y * 0.5 + 0.5) * h;
      if (sx < 24 || sx > w - 24 || sy < 24 || sy > h - 24) continue;

      const slot = this._hpPool[usedBars++];
      const pct = clamp((b.hp / Math.max(1, b.maxHp)) * 100, 0, 100);
      const tx = `translate3d(${Math.round(sx)}px,${Math.round(sy)}px,0) translate(-50%,-100%)`;
      const widthStr = `${pct.toFixed(1)}%`;
      const lblVisible = Boolean(b.label);
      if (slot.transform !== tx) {
        slot.transform = tx;
        slot.wrap.style.transform = tx;
      }
      if (slot.width !== widthStr) {
        slot.width = widthStr;
        slot.fill.style.width = widthStr;
      }
      if (slot.bg !== b.color) {
        slot.bg = b.color;
        slot.fill.style.background = b.color;
      }
      if (slot.label !== b.label) {
        slot.label = b.label;
        slot.lbl.textContent = b.label;
      }
      if (slot.lblVisible !== lblVisible) {
        slot.lblVisible = lblVisible;
        slot.lbl.style.display = lblVisible ? 'block' : 'none';
      }
      if (!slot.visible) {
        slot.visible = true;
        slot.wrap.style.display = 'block';
      }
    }
    for (let i = usedBars; i < this._hpPool.length; i++) {
      const slot = this._hpPool[i];
      if (slot.visible) {
        slot.visible = false;
        slot.wrap.style.display = 'none';
      }
    }

    // 2. Pooled floating damage/loot numbers (max 14)
    let usedPop = 0;
    for (let i = 0; i < this._activePopups.length && usedPop < this._popupPool.length; i++) {
      const p = this._activePopups[i];
      const u = clamp(p.age / p.duration, 0, 1);
      _vA.set(p.x, p.y + u * 1.85, p.z).project(camera);
      if (_vA.z < -1 || _vA.z > 1) continue;
      const sx = (_vA.x * 0.5 + 0.5) * w;
      const sy = (-_vA.y * 0.5 + 0.5) * h;
      if (sx < 16 || sx > w - 16 || sy < 16 || sy > h - 16) continue;

      const slot = this._popupPool[usedPop++];
      const el = slot.el;
      const popScale = u < 0.16 ? 0.72 + (u / 0.16) * 0.45 : 1.17 - (u - 0.16) * 0.25;
      const opacityStr = (u < 0.65 ? 1 : clamp(1 - (u - 0.65) / 0.35, 0, 1)).toFixed(2);
      const tx = `translate3d(${Math.round(sx)}px,${Math.round(sy)}px,0) translate(-50%,-50%) scale(${popScale.toFixed(2)})`;
      if (slot.text !== p.text) {
        slot.text = p.text;
        el.textContent = p.text;
      }
      if (slot.color !== p.color) {
        slot.color = p.color;
        el.style.color = p.color;
      }
      if (slot.size !== p.size) {
        slot.size = p.size;
        el.style.fontSize = `${p.size}px`;
      }
      if (slot.opacity !== opacityStr) {
        slot.opacity = opacityStr;
        el.style.opacity = opacityStr;
      }
      if (slot.transform !== tx) {
        slot.transform = tx;
        el.style.transform = tx;
      }
      if (!slot.visible) {
        slot.visible = true;
        el.style.display = 'block';
      }
    }
    for (let i = usedPop; i < this._popupPool.length; i++) {
      const slot = this._popupPool[i];
      if (slot.visible) {
        slot.visible = false;
        slot.el.style.display = 'none';
      }
    }
  }

  // --- Feedback Getters ---

  consumeShake() {
    return clamp(this.shake, 0, 1);
  }

  getHitmarker() {
    return clamp(this.hitmarkerTimer / HITMARKER_SECS, 0, 1);
  }

  getStats() {
    let activeDrones = 0;
    for (let i = 0; i < this.drones.length; i++) {
      if (this.drones[i].alive) activeDrones += 1;
    }
    return {
      dronesDestroyed: this.dronesDestroyed,
      kos: this.kos,
      shotsFired: this.shotsFired,
      activeDrones,
      weapon: this.getWeaponInfo(),
      combo: this.combo,
    };
  }

  // --- Cleanup ---

  dispose() {
    if (this.rootGroup && this.scene) {
      this.scene.remove(this.rootGroup);
    }

    const disposables = [
      this._droneCoreGeo,
      this._droneArmGeo,
      this._droneRingGeo,
      this._droneEyeRingGeo,
      this._droneEyeGeo,
      this._dronePodGeo,
      this._droneRotorGeo,
      this._droneScanGeo,
      this._droneBodyMat,
      this._droneTrimMat,
      this._droneEyeMat,
      this._droneEyeRingMat,
      this._droneRotorMat,
      this._droneScanMat,
      this._boltGeo,
      this._boltCoreGeo,
      this._billGeo,
      this._boltMat,
      this._boltGlowMat,
      this._cashMat,
      this._shockRingGeo,
      this._shockDiscGeo,
      this._flashGeo,
      this._muzzleGeo,
      this._muzzleMat,
      this._pGeo,
      this._pMat,
    ];
    for (const d of disposables) {
      d?.dispose?.();
    }
    for (const s of this._shockwaves) {
      s.ringMat?.dispose?.();
      s.discMat?.dispose?.();
    }
    for (const f of this._flashes) {
      f.mat?.dispose?.();
    }

    if (this._overlayEl) {
      this._overlayEl.remove();
      this._overlayEl = null;
    }

    this.drones = [];
    this._projectiles = [];
    this._shockwaves = [];
    this._flashes = [];
    this._hpPool = [];
    this._popupPool = [];
    this._activePopups = [];
    this._activeActors.clear();
    this._activePolice.clear();
    this._targetScratch.length = 0;
    this._barsScratch.length = 0;
    this._activeParticleCount = 0;
    this.rootGroup = null;
  }
}
