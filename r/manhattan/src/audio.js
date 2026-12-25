// Zero-asset procedural Web Audio soundscape for Overdrive: Manhattan Edition.

const AMBIENT_TARGET_GAIN = 0.035;
const SFX_TARGET_GAIN = 0.55;
const NOISE_DURATION_SECONDS = 4;

const clampGain = (value) => Math.max(0.0001, value);

function getAudioContextConstructor() {
  if (typeof globalThis === 'undefined') return null;
  return globalThis.AudioContext || globalThis.webkitAudioContext || null;
}

export class CityAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.ambientGain = null;
    this.sfxGain = null;
    this.compressor = null;
    this.noiseBuffer = null;
    this.ambientNodes = [];
    this.ambientStarted = false;
    this.sirenActive = false;
    this.sirenNodes = null;
    this.muted = false;
    this.disposed = false;
  }

  /**
   * Lazily initializes and resumes the AudioContext.
   * Safe to call on every user click/keydown; never throws if audio is blocked or unavailable.
   */
  unlock() {
    if (this.disposed) return false;
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return false;

    try {
      if (!this.ctx) {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        const masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(this.muted ? 0 : 1.0, ctx.currentTime);
        masterGain.connect(ctx.destination);
        this.masterGain = masterGain;

        const ambientGain = ctx.createGain();
        ambientGain.gain.setValueAtTime(0, ctx.currentTime);
        ambientGain.connect(masterGain);
        this.ambientGain = ambientGain;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-12, ctx.currentTime);
        compressor.knee.setValueAtTime(18, ctx.currentTime);
        compressor.ratio.setValueAtTime(4, ctx.currentTime);
        compressor.attack.setValueAtTime(0.004, ctx.currentTime);
        compressor.release.setValueAtTime(0.16, ctx.currentTime);
        compressor.connect(masterGain);
        this.compressor = compressor;

        const sfxGain = ctx.createGain();
        sfxGain.gain.setValueAtTime(SFX_TARGET_GAIN, ctx.currentTime);
        sfxGain.connect(compressor);
        this.sfxGain = sfxGain;

        this.noiseBuffer = this._createNoiseBuffer(ctx, NOISE_DURATION_SECONDS);
        this._startAmbient();
        if (this.sirenActive && !this.muted) {
          this._startSiren();
        }
      }

      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        const result = this.ctx.resume();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Plays a procedural UI/world sound effect by name.
   */
  play(type) {
    if (this.disposed || this.muted || !this.ctx || !this.sfxGain) return;
    if (this.ctx.state === 'closed') return;

    try {
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        const result = this.ctx.resume();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      }

      const now = this.ctx.currentTime;
      switch (type) {
        case 'coin':
          this._playCoin(now);
          break;
        case 'buy':
        case 'coffee':
          this._playCafeDing(now);
          break;
        case 'work':
        case 'cash':
          this._playCashRegister(now);
          break;
        case 'chime':
          this._playChime(now);
          break;
        case 'error':
          this._playError(now);
          break;
        case 'rest':
          this._playRestChord(now);
          break;
        case 'ally':
          this._playAllyTriad(now);
          break;
        case 'tip':
          this._playTipClink(now);
          break;
        case 'heal':
          this._playHealFifth(now);
          break;
        case 'glasses':
          this._playGlassesShimmer(now);
          break;
        case 'subway':
          this._playSubwayChime(now);
          break;
        case 'levelup':
          this._playLevelUpFanfare(now);
          break;
        case 'teleport':
          this._playTeleportWhoosh(now);
          break;
        case 'shoot':
          this._playShoot(now);
          break;
        case 'shockwave':
          this._playShockwave(now);
          break;
        case 'hit':
          this._playHit(now);
          break;
        case 'explosion':
          this._playExplosion(now);
          break;
        case 'ko':
          this._playKO(now);
          break;
        case 'horn':
          this._playHorn(now);
          break;
        case 'damage':
          this._playDamage(now);
          break;
        case 'wanted':
          this._playWanted(now);
          break;
        case 'mission_start':
          this._playMissionStart(now);
          break;
        case 'checkpoint':
          this._playCheckpoint(now);
          break;
        case 'mission_complete':
          this._playMissionComplete(now);
          break;
        default:
          break;
      }
    } catch {
      // Swallow Web Audio errors so gameplay never breaks in restricted environments.
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.ctx && this.masterGain && !this.disposed && this.ctx.state !== 'closed') {
      try {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1.0, now, 0.025);
        if (this.muted) {
          this._stopSiren(false);
        } else if (this.sirenActive) {
          this._startSiren();
        }
      } catch {
        // Ignore gain scheduling errors on restricted contexts.
      }
    }
    return this.muted;
  }

  /**
   * Toggles a subtle, soft distant police siren while wanted stars are active.
   */
  setSirenActive(active) {
    const next = Boolean(active);
    this.sirenActive = next;
    if (this.disposed || !this.ctx || !this.masterGain || this.ctx.state === 'closed') {
      return this.sirenActive;
    }

    try {
      if (next && !this.muted) {
        this._startSiren();
      } else {
        this._stopSiren(false);
      }
    } catch {
      // Ignore Web Audio scheduling errors on restricted contexts.
    }
    return this.sirenActive;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  isMuted() {
    return this.muted;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.sirenActive = false;
    this._stopSiren(true);

    for (const node of this.ambientNodes) {
      try {
        if (typeof node.stop === 'function') node.stop();
      } catch {
        // Node may already be stopped.
      }
      try {
        if (typeof node.disconnect === 'function') node.disconnect();
      } catch {
        // Ignore disconnect failures.
      }
    }
    this.ambientNodes = [];
    this.ambientStarted = false;
    this.noiseBuffer = null;

    for (const node of [this.sfxGain, this.compressor, this.ambientGain, this.masterGain]) {
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect failures.
      }
    }
    this.sfxGain = null;
    this.compressor = null;
    this.ambientGain = null;
    this.masterGain = null;

    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed' && typeof ctx.close === 'function') {
      try {
        const result = ctx.close();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      } catch {
        // Ignore close errors.
      }
    }
  }

  /**
   * Creates a seamless looping stereo noise buffer blending warm pink and brown noise.
   */
  _createNoiseBuffer(ctx, durationSeconds) {
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.max(1024, Math.floor(sampleRate * durationSeconds));
    const buffer = ctx.createBuffer(2, length, sampleRate);
    const fadeLen = Math.min(Math.floor(sampleRate * 0.15), Math.floor(length * 0.25));

    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      const raw = new Float32Array(length + fadeLen);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      let brown = 0;

      for (let i = 0; i < raw.length; i += 1) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;

        brown = (brown + 0.025 * white) / 1.025;
        raw[i] = Math.max(-1, Math.min(1, pink * 0.65 + brown * 1.45));
      }

      data.set(raw.subarray(0, length));

      // Overlap-crossfade tail into start so the loop wrap from length-1 to 0 is seamless.
      for (let i = 0; i < fadeLen; i += 1) {
        const t = i / fadeLen;
        data[i] = raw[i] * t + raw[length + i] * (1 - t);
      }
    }

    return buffer;
  }

  /**
   * Gentle sunny Manhattan ambient bed: low-passed pink/brown breeze + faint warm harmonic hum.
   */
  _startAmbient() {
    if (this.ambientStarted || !this.ctx || !this.ambientGain || !this.noiseBuffer) return;
    this.ambientStarted = true;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Soft sunlit breeze bed (low-passed pink/brown noise with slow filter sway).
    const breeze = ctx.createBufferSource();
    breeze.buffer = this.noiseBuffer;
    breeze.loop = true;

    const breezeLowpass = ctx.createBiquadFilter();
    breezeLowpass.type = 'lowpass';
    breezeLowpass.frequency.setValueAtTime(360, now);
    breezeLowpass.Q.setValueAtTime(0.65, now);

    const breezeLfo = ctx.createOscillator();
    breezeLfo.type = 'sine';
    breezeLfo.frequency.setValueAtTime(0.075, now);

    const breezeLfoGain = ctx.createGain();
    breezeLfoGain.gain.setValueAtTime(110, now);
    breezeLfo.connect(breezeLfoGain);
    breezeLfoGain.connect(breezeLowpass.frequency);

    const breezeGain = ctx.createGain();
    breezeGain.gain.setValueAtTime(0.78, now);

    breeze.connect(breezeLowpass);
    breezeLowpass.connect(breezeGain);
    breezeGain.connect(this.ambientGain);

    // 2. Faint airy city-street upper shimmer (very soft bandpass noise).
    const air = ctx.createBufferSource();
    air.buffer = this.noiseBuffer;
    air.loop = true;

    const airBand = ctx.createBiquadFilter();
    airBand.type = 'bandpass';
    airBand.frequency.setValueAtTime(640, now);
    airBand.Q.setValueAtTime(0.45, now);

    const airGain = ctx.createGain();
    airGain.gain.setValueAtTime(0.18, now);

    air.connect(airBand);
    airBand.connect(airGain);
    airGain.connect(this.ambientGain);

    // 3. Faint distant warm harmonic hum (soft open fifth: C3 + G3 + whisper of D4).
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.setValueAtTime(340, now);
    humFilter.Q.setValueAtTime(0.5, now);

    const humGain = ctx.createGain();
    humGain.gain.setValueAtTime(0.16, now);

    const humLfo = ctx.createOscillator();
    humLfo.type = 'sine';
    humLfo.frequency.setValueAtTime(0.055, now);

    const humLfoGain = ctx.createGain();
    humLfoGain.gain.setValueAtTime(0.045, now);
    humLfo.connect(humLfoGain);
    humLfoGain.connect(humGain.gain);

    humFilter.connect(humGain);
    humGain.connect(this.ambientGain);

    const humVoices = [
      { type: 'sine', freq: 130.81, level: 0.52 }, // C3
      { type: 'sine', freq: 196.0, level: 0.34 },  // G3
      { type: 'sine', freq: 293.66, level: 0.14 }, // D4
    ];

    const tracked = [
      breeze,
      breezeLowpass,
      breezeLfo,
      breezeLfoGain,
      breezeGain,
      air,
      airBand,
      airGain,
      humFilter,
      humGain,
      humLfo,
      humLfoGain,
    ];

    for (const voice of humVoices) {
      const osc = ctx.createOscillator();
      osc.type = voice.type;
      osc.frequency.setValueAtTime(voice.freq, now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(voice.level, now);

      osc.connect(g);
      g.connect(humFilter);
      osc.start(now);
      tracked.push(osc, g);
    }

    breeze.start(now);
    air.start(now, NOISE_DURATION_SECONDS * 0.5);
    breezeLfo.start(now);
    humLfo.start(now);

    this.ambientNodes = tracked;
    this.ambientGain.gain.setTargetAtTime(AMBIENT_TARGET_GAIN, now, 0.55);
  }

  _startSiren() {
    if (this.sirenNodes || this.disposed || this.muted || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'closed') return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660, now);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.32, now); // Slow distant wail (~3.1s cycle)

    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(175, now); // Sweeps gently between ~485 Hz and ~835 Hz

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1050, now);
    filter.Q.setValueAtTime(0.7, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.setTargetAtTime(0.022, now, 0.45);

    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    lfo.start(now);

    this.sirenNodes = { osc, lfo, lfoGain, filter, gain };
  }

  _stopSiren(immediate = false) {
    const nodes = this.sirenNodes;
    if (!nodes) return;
    this.sirenNodes = null;

    const { osc, lfo, lfoGain, filter, gain } = nodes;
    const disconnectAll = () => {
      for (const n of [osc, lfo, lfoGain, filter, gain]) {
        try {
          if (typeof n.disconnect === 'function') n.disconnect();
        } catch {
          // Ignore disconnect failures.
        }
      }
    };

    if (immediate || !this.ctx || this.ctx.state === 'closed') {
      try {
        osc.stop();
      } catch {
        // Ignore stop failures.
      }
      try {
        lfo.stop();
      } catch {
        // Ignore stop failures.
      }
      disconnectAll();
      return;
    }

    const now = this.ctx.currentTime;
    const stopAt = now + 0.24;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value || 0.0001), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    } catch {
      // Ignore gain ramp failures.
    }

    osc.onended = disconnectAll;
    try {
      osc.stop(stopAt);
    } catch {
      disconnectAll();
    }
    try {
      lfo.stop(stopAt);
    } catch {
      // Ignore stop failures.
    }
  }

  _scheduleTone({
    freq,
    endFreq = null,
    type = 'sine',
    start,
    attack = 0.004,
    sustain = 0,
    decay = 0.25,
    gain = 0.22,
    filterFreq = null,
    filterEndFreq = null,
    filterQ = 0.8,
    filterType = 'lowpass',
    detune = 0,
    destination = null,
  }) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (detune) osc.detune.setValueAtTime(detune, start);
    const total = attack + sustain + decay;
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + total);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(gain, start + attack);
    if (sustain > 0) {
      env.gain.setValueAtTime(gain, start + attack + sustain);
    }
    env.gain.exponentialRampToValueAtTime(0.0001, start + total);

    let last = osc;
    let filter = null;
    if (filterFreq !== null) {
      filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(Math.max(40, filterFreq), start);
      filter.Q.setValueAtTime(filterQ, start);
      if (filterEndFreq !== null) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(40, filterEndFreq), start + total);
      }
      osc.connect(filter);
      last = filter;
    }

    last.connect(env);
    env.connect(destination || this.sfxGain);

    const stopAt = start + total + 0.04;
    osc.onended = () => {
      try {
        osc.disconnect();
        if (filter) filter.disconnect();
        env.disconnect();
      } catch {
        // Ignore cleanup errors.
      }
    };
    osc.start(start);
    osc.stop(stopAt);
  }

  _scheduleNoiseBurst({
    start,
    duration = 0.05,
    gain = 0.12,
    filterType = 'bandpass',
    freqStart = 1800,
    freqMid = null,
    freqEnd = null,
    q = 1.8,
    attack = 0.004,
  }) {
    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, start);
    filter.frequency.setValueAtTime(Math.max(40, freqStart), start);

    if (freqMid !== null && freqEnd !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqMid), start + duration * 0.45);
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + duration);
    } else if (freqEnd !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + duration);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(clampGain(gain), start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(this.sfxGain);

    const offset = Math.random() * Math.max(0.1, this.noiseBuffer.duration - duration - 0.1);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        env.disconnect();
      } catch {
        // Ignore cleanup errors.
      }
    };
    src.start(start, offset, duration + 0.03);
  }

  // Sparkling two-note major chime (E5 -> B5)
  _playCoin(now) {
    this._scheduleTone({ freq: 659.25, type: 'sine', start: now, attack: 0.003, decay: 0.28, gain: 0.26 });
    this._scheduleTone({ freq: 1318.51, type: 'triangle', start: now, attack: 0.002, decay: 0.12, gain: 0.06, filterFreq: 3800 });

    const second = now + 0.065;
    this._scheduleTone({ freq: 987.77, type: 'sine', start: second, attack: 0.003, decay: 0.42, gain: 0.28 });
    this._scheduleTone({ freq: 1975.53, type: 'sine', start: second, attack: 0.002, decay: 0.22, gain: 0.08 });
    this._scheduleTone({ freq: 2963.3, type: 'sine', start: second, attack: 0.002, decay: 0.11, gain: 0.03 });
  }

  // Friendly boutique cafe counter ding ('buy' / 'coffee')
  _playCafeDing(now) {
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.018,
      gain: 0.07,
      filterType: 'highpass',
      freqStart: 2800,
      q: 1.0,
      attack: 0.001,
    });
    this._scheduleTone({ freq: 1046.5, type: 'sine', start: now, attack: 0.002, decay: 0.56, gain: 0.25 });
    this._scheduleTone({ freq: 2093.0, type: 'sine', start: now, attack: 0.002, decay: 0.24, gain: 0.085 });
    this._scheduleTone({ freq: 2884.15, type: 'sine', start: now, attack: 0.002, decay: 0.16, gain: 0.05 });
    this._scheduleTone({ freq: 1567.98, type: 'triangle', start: now + 0.004, attack: 0.003, decay: 0.18, gain: 0.03, filterFreq: 3200 });
  }

  // Crisp cash-register double bell ('work')
  _playCashRegister(now) {
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.022,
      gain: 0.11,
      filterType: 'bandpass',
      freqStart: 2400,
      q: 2.2,
      attack: 0.001,
    });

    const bell1 = now + 0.014;
    this._scheduleTone({ freq: 987.77, type: 'sine', start: bell1, attack: 0.002, decay: 0.22, gain: 0.2 });
    this._scheduleTone({ freq: 2469.42, type: 'sine', start: bell1, attack: 0.002, decay: 0.09, gain: 0.05 });

    const bell2 = now + 0.082;
    this._scheduleTone({ freq: 1318.51, type: 'sine', start: bell2, attack: 0.002, decay: 0.52, gain: 0.27 });
    this._scheduleTone({ freq: 2637.02, type: 'sine', start: bell2, attack: 0.002, decay: 0.24, gain: 0.08 });
    this._scheduleTone({ freq: 3135.96, type: 'sine', start: bell2, attack: 0.002, decay: 0.14, gain: 0.045 });
  }

  // Warm soft major-9th breath chord ('rest')
  _playRestChord(now) {
    const notes = [261.63, 329.63, 392.0, 493.88, 587.33]; // Cmaj9: C4 E4 G4 B4 D5
    notes.forEach((freq, i) => {
      const start = now + i * 0.038;
      this._scheduleTone({
        freq,
        type: 'sine',
        start,
        attack: 0.18,
        decay: 1.25 - i * 0.05,
        gain: 0.105 - i * 0.009,
        filterFreq: 1200,
      });
      this._scheduleTone({
        freq,
        type: 'triangle',
        start,
        attack: 0.22,
        decay: 0.95,
        gain: 0.022,
        filterFreq: 900,
        detune: i % 2 === 0 ? 3 : -3,
      });
    });
  }

  // Upbeat friendly rising triad (C5 -> E5 -> G5)
  _playAllyTriad(now) {
    const notes = [
      { freq: 523.25, offset: 0, decay: 0.28, gain: 0.21 },
      { freq: 659.25, offset: 0.075, decay: 0.31, gain: 0.22 },
      { freq: 783.99, offset: 0.15, decay: 0.46, gain: 0.26 },
    ];
    for (const note of notes) {
      const start = now + note.offset;
      this._scheduleTone({ freq: note.freq, type: 'sine', start, attack: 0.006, decay: note.decay, gain: note.gain });
      this._scheduleTone({
        freq: note.freq * 2,
        type: 'triangle',
        start,
        attack: 0.005,
        decay: note.decay * 0.55,
        gain: 0.045,
        filterFreq: 3200,
      });
    }
  }

  // Soft bright friendly bell ('chime')
  _playChime(now) {
    this._scheduleTone({ freq: 880.0, type: 'sine', start: now, attack: 0.004, decay: 0.42, gain: 0.19 });
    this._scheduleTone({ freq: 1318.51, type: 'sine', start: now + 0.055, attack: 0.004, decay: 0.50, gain: 0.17 });
    this._scheduleTone({ freq: 2637.02, type: 'triangle', start: now + 0.055, attack: 0.003, decay: 0.18, gain: 0.04, filterFreq: 3800 });
  }

  // Gentle short low soft buzz ('error')
  _playError(now) {
    this._scheduleTone({
      freq: 210,
      endFreq: 165,
      type: 'triangle',
      start: now,
      attack: 0.006,
      decay: 0.14,
      gain: 0.2,
      filterFreq: 520,
    });
    this._scheduleTone({
      freq: 175,
      endFreq: 140,
      type: 'sine',
      start: now + 0.085,
      attack: 0.005,
      decay: 0.16,
      gain: 0.18,
    });
  }

  // Bright coin clink ('tip')
  _playTipClink(now) {
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.015,
      gain: 0.08,
      filterType: 'highpass',
      freqStart: 3800,
      q: 1.4,
      attack: 0.001,
    });
    this._scheduleTone({ freq: 1174.66, type: 'sine', start: now, attack: 0.002, decay: 0.16, gain: 0.2 });
    this._scheduleTone({ freq: 1760.0, type: 'sine', start: now + 0.032, attack: 0.002, decay: 0.24, gain: 0.22 });
    this._scheduleTone({ freq: 3520.0, type: 'sine', start: now + 0.032, attack: 0.001, decay: 0.09, gain: 0.05 });
  }

  // Clean soothing rising fifth ('heal')
  _playHealFifth(now) {
    this._scheduleTone({
      freq: 392.0,
      type: 'sine',
      start: now,
      attack: 0.035,
      decay: 0.46,
      gain: 0.21,
      filterFreq: 1600,
    });
    this._scheduleTone({
      freq: 587.33,
      type: 'sine',
      start: now + 0.1,
      attack: 0.04,
      decay: 0.56,
      gain: 0.23,
      filterFreq: 2100,
    });
    this._scheduleTone({
      freq: 1174.66,
      type: 'sine',
      start: now + 0.12,
      attack: 0.05,
      decay: 0.42,
      gain: 0.055,
    });
  }

  // Sleek sci-fi Free Guy AR visor shimmer sweep ('glasses')
  _playGlassesShimmer(now) {
    // Rising airy AR scan sweep.
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.46,
      gain: 0.12,
      filterType: 'bandpass',
      freqStart: 620,
      freqMid: 2400,
      freqEnd: 4600,
      q: 3.6,
      attack: 0.03,
    });

    // Twin detuned shimmering sweep tone.
    this._scheduleTone({
      freq: 440.0,
      endFreq: 1318.51,
      type: 'sine',
      start: now,
      attack: 0.03,
      decay: 0.36,
      gain: 0.12,
    });
    this._scheduleTone({
      freq: 440.0,
      endFreq: 1318.51,
      type: 'triangle',
      start: now,
      attack: 0.03,
      decay: 0.34,
      gain: 0.045,
      filterFreq: 3600,
      detune: 9,
    });

    // Crisp holographic sparkle arpeggio snapping into focus.
    const sparkles = [
      { freq: 880.0, offset: 0.12, decay: 0.3, gain: 0.085 },
      { freq: 1318.51, offset: 0.18, decay: 0.36, gain: 0.095 },
      { freq: 1975.53, offset: 0.24, decay: 0.46, gain: 0.085 },
    ];
    for (const s of sparkles) {
      this._scheduleTone({
        freq: s.freq,
        type: 'sine',
        start: now + s.offset,
        attack: 0.008,
        decay: s.decay,
        gain: s.gain,
      });
    }
  }

  // Soft classic NYC 2-note chime ('subway')
  _playSubwayChime(now) {
    const tones = [
      { freq: 392.0, offset: 0, decay: 0.38 },     // G4
      { freq: 329.63, offset: 0.22, decay: 0.56 }, // E4
    ];
    for (const tone of tones) {
      const start = now + tone.offset;
      this._scheduleTone({
        freq: tone.freq,
        type: 'sine',
        start,
        attack: 0.012,
        decay: tone.decay,
        gain: 0.22,
        filterFreq: 1500,
      });
      this._scheduleTone({
        freq: tone.freq * 2,
        type: 'triangle',
        start,
        attack: 0.008,
        decay: tone.decay * 0.45,
        gain: 0.04,
        filterFreq: 1400,
      });
    }
  }

  // Joyful celebratory 4-note fanfare ('levelup')
  _playLevelUpFanfare(now) {
    const notes = [
      { freq: 523.25, offset: 0, decay: 0.24, gain: 0.2 },     // C5
      { freq: 659.25, offset: 0.085, decay: 0.24, gain: 0.21 }, // E5
      { freq: 783.99, offset: 0.17, decay: 0.28, gain: 0.22 },  // G5
      { freq: 1046.5, offset: 0.27, decay: 0.78, gain: 0.27 },  // C6
    ];
    for (const note of notes) {
      const start = now + note.offset;
      this._scheduleTone({
        freq: note.freq,
        type: 'triangle',
        start,
        attack: 0.006,
        decay: note.decay,
        gain: note.gain * 0.52,
        filterFreq: 3400,
      });
      this._scheduleTone({
        freq: note.freq,
        type: 'sine',
        start,
        attack: 0.005,
        decay: note.decay * 1.05,
        gain: note.gain * 0.75,
      });
    }

    // Bright celebratory shimmer chord under the final C6 peak.
    const peak = now + 0.27;
    this._scheduleTone({ freq: 659.25, type: 'sine', start: peak, attack: 0.015, decay: 0.72, gain: 0.1 });
    this._scheduleTone({ freq: 783.99, type: 'sine', start: peak, attack: 0.015, decay: 0.76, gain: 0.1 });
    this._scheduleTone({ freq: 1318.51, type: 'sine', start: peak + 0.02, attack: 0.01, decay: 0.65, gain: 0.065 });
  }

  // Soft airy whoosh ('teleport')
  _playTeleportWhoosh(now) {
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.48,
      gain: 0.18,
      filterType: 'bandpass',
      freqStart: 260,
      freqMid: 2100,
      freqEnd: 460,
      q: 1.5,
      attack: 0.09,
    });
    this._scheduleTone({
      freq: 280,
      endFreq: 880,
      type: 'sine',
      start: now,
      attack: 0.08,
      decay: 0.24,
      gain: 0.05,
    });
    this._scheduleTone({
      freq: 880,
      endFreq: 360,
      type: 'sine',
      start: now + 0.14,
      attack: 0.03,
      decay: 0.3,
      gain: 0.04,
    });
  }

  // Snappy sci-fi Free Guy blaster laser pew ('shoot')
  _playShoot(now) {
    this._scheduleTone({
      freq: 1480,
      endFreq: 185,
      type: 'sawtooth',
      start: now,
      attack: 0.002,
      decay: 0.11,
      gain: 0.24,
      filterType: 'bandpass',
      filterFreq: 2400,
      filterEndFreq: 480,
      filterQ: 2.2,
    });
    this._scheduleTone({
      freq: 980,
      endFreq: 145,
      type: 'square',
      start: now,
      attack: 0.001,
      decay: 0.075,
      gain: 0.16,
      filterType: 'bandpass',
      filterFreq: 1650,
      filterEndFreq: 380,
      filterQ: 1.7,
    });
    this._scheduleTone({
      freq: 1920,
      endFreq: 440,
      type: 'sine',
      start: now,
      attack: 0.001,
      decay: 0.06,
      gain: 0.1,
    });
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.022,
      gain: 0.16,
      filterType: 'highpass',
      freqStart: 2800,
      freqEnd: 1200,
      q: 1.2,
      attack: 0.001,
    });
  }

  // Booming punchy sub-bass thump + filtered noise burst ('shockwave')
  _playShockwave(now) {
    this._scheduleTone({
      freq: 138,
      endFreq: 30,
      type: 'sine',
      start: now,
      attack: 0.004,
      decay: 0.44,
      gain: 0.48,
    });
    this._scheduleTone({
      freq: 225,
      endFreq: 48,
      type: 'triangle',
      start: now,
      attack: 0.002,
      decay: 0.18,
      gain: 0.28,
      filterFreq: 520,
      filterEndFreq: 110,
      filterQ: 1.0,
    });
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.46,
      gain: 0.34,
      filterType: 'lowpass',
      freqStart: 1700,
      freqEnd: 160,
      q: 1.1,
      attack: 0.006,
    });
    this._scheduleNoiseBurst({
      start: now + 0.015,
      duration: 0.24,
      gain: 0.14,
      filterType: 'bandpass',
      freqStart: 2500,
      freqEnd: 780,
      q: 2.0,
      attack: 0.01,
    });
  }

  // Ultra-crisp short tick/hitmarker ping ('hit')
  _playHit(now) {
    this._scheduleTone({
      freq: 2150,
      endFreq: 1520,
      type: 'sine',
      start: now,
      attack: 0.001,
      decay: 0.042,
      gain: 0.24,
    });
    this._scheduleTone({
      freq: 3680,
      endFreq: 2600,
      type: 'triangle',
      start: now,
      attack: 0.001,
      decay: 0.022,
      gain: 0.12,
      filterType: 'highpass',
      filterFreq: 1900,
    });
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.012,
      gain: 0.15,
      filterType: 'highpass',
      freqStart: 4200,
      q: 1.3,
      attack: 0.001,
    });
  }

  // Deep layered low-pass boom + crackling debris tail ('explosion')
  _playExplosion(now) {
    this._scheduleTone({
      freq: 98,
      endFreq: 24,
      type: 'sine',
      start: now,
      attack: 0.005,
      decay: 0.68,
      gain: 0.52,
    });
    this._scheduleTone({
      freq: 112,
      endFreq: 28,
      type: 'sawtooth',
      start: now,
      attack: 0.006,
      decay: 0.46,
      gain: 0.24,
      filterType: 'lowpass',
      filterFreq: 340,
      filterEndFreq: 85,
      filterQ: 0.9,
    });
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.84,
      gain: 0.42,
      filterType: 'lowpass',
      freqStart: 1450,
      freqMid: 420,
      freqEnd: 95,
      q: 0.75,
      attack: 0.008,
    });

    // Crackling debris tail.
    const crackles = [
      { offset: 0.09, dur: 0.032, freq: 2400, gain: 0.14 },
      { offset: 0.16, dur: 0.026, freq: 3100, gain: 0.11 },
      { offset: 0.25, dur: 0.038, freq: 1650, gain: 0.12 },
      { offset: 0.34, dur: 0.024, freq: 2800, gain: 0.09 },
      { offset: 0.45, dur: 0.034, freq: 1350, gain: 0.08 },
      { offset: 0.58, dur: 0.028, freq: 2100, gain: 0.055 },
    ];
    for (const c of crackles) {
      this._scheduleNoiseBurst({
        start: now + c.offset,
        duration: c.dur,
        gain: c.gain,
        filterType: 'bandpass',
        freqStart: c.freq,
        freqEnd: c.freq * 0.65,
        q: 2.2,
        attack: 0.002,
      });
    }
  }

  // Playful cartoon/arcade KO pop + descending blip ('ko')
  _playKO(now) {
    this._scheduleTone({
      freq: 290,
      endFreq: 760,
      type: 'sine',
      start: now,
      attack: 0.002,
      decay: 0.048,
      gain: 0.26,
    });
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.018,
      gain: 0.14,
      filterType: 'bandpass',
      freqStart: 2600,
      q: 1.6,
      attack: 0.001,
    });

    const drop = now + 0.055;
    this._scheduleTone({
      freq: 680,
      endFreq: 180,
      type: 'triangle',
      start: drop,
      attack: 0.004,
      decay: 0.24,
      gain: 0.24,
      filterFreq: 1800,
      filterEndFreq: 520,
    });
    this._scheduleTone({
      freq: 890,
      endFreq: 235,
      type: 'sine',
      start: drop + 0.015,
      attack: 0.004,
      decay: 0.19,
      gain: 0.13,
    });
  }

  // Authentic dual-tone NYC car horn: F4 + A4 slightly brassy sawtooth ('horn')
  _playHorn(now) {
    const tones = [
      { freq: 349.23, gain: 0.16, detune: -4 }, // F4
      { freq: 440.0, gain: 0.15, detune: 4 },   // A4
    ];
    for (const tone of tones) {
      this._scheduleTone({
        freq: tone.freq,
        type: 'sawtooth',
        start: now,
        attack: 0.01,
        sustain: 0.19,
        decay: 0.065,
        gain: tone.gain,
        filterType: 'bandpass',
        filterFreq: 1250,
        filterQ: 0.9,
        detune: tone.detune,
      });
      this._scheduleTone({
        freq: tone.freq,
        type: 'triangle',
        start: now,
        attack: 0.01,
        sustain: 0.19,
        decay: 0.065,
        gain: tone.gain * 0.45,
        filterFreq: 1650,
        detune: -tone.detune * 0.5,
      });
    }
  }

  // Dull low impact thud ('damage')
  _playDamage(now) {
    this._scheduleTone({
      freq: 130,
      endFreq: 42,
      type: 'sine',
      start: now,
      attack: 0.003,
      decay: 0.19,
      gain: 0.4,
    });
    this._scheduleTone({
      freq: 185,
      endFreq: 66,
      type: 'triangle',
      start: now,
      attack: 0.002,
      decay: 0.12,
      gain: 0.22,
      filterFreq: 380,
      filterEndFreq: 120,
    });
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.095,
      gain: 0.25,
      filterType: 'lowpass',
      freqStart: 500,
      freqEnd: 135,
      q: 0.9,
      attack: 0.003,
    });
  }

  // Dramatic 2-tone police alert chime ('wanted')
  _playWanted(now) {
    const notes = [
      { freq: 783.99, offset: 0, sustain: 0.06, decay: 0.26, gain: 0.2 },     // G5
      { freq: 622.25, offset: 0.145, sustain: 0.08, decay: 0.42, gain: 0.22 }, // Eb5
    ];
    for (const note of notes) {
      const start = now + note.offset;
      this._scheduleTone({
        freq: note.freq,
        type: 'sawtooth',
        start,
        attack: 0.006,
        sustain: note.sustain,
        decay: note.decay,
        gain: note.gain * 0.58,
        filterFreq: 2100,
        filterEndFreq: 950,
        filterQ: 1.2,
      });
      this._scheduleTone({
        freq: note.freq,
        type: 'triangle',
        start,
        attack: 0.005,
        sustain: note.sustain,
        decay: note.decay,
        gain: note.gain * 0.85,
        filterFreq: 2600,
      });
    }
    // Subtle dramatic low pulse.
    this._scheduleTone({
      freq: 155.56, // Eb3
      endFreq: 98.0,
      type: 'sine',
      start: now,
      attack: 0.01,
      decay: 0.46,
      gain: 0.2,
    });
  }

  // Bright heroic rising synth cue ('mission_start')
  _playMissionStart(now) {
    const notes = [
      { freq: 523.25, offset: 0, decay: 0.22, gain: 0.19 },     // C5
      { freq: 587.33, offset: 0.085, decay: 0.22, gain: 0.19 }, // D5
      { freq: 783.99, offset: 0.17, decay: 0.28, gain: 0.21 },  // G5
      { freq: 1046.5, offset: 0.27, decay: 0.58, gain: 0.25 },  // C6
    ];
    for (const note of notes) {
      const start = now + note.offset;
      this._scheduleTone({
        freq: note.freq,
        type: 'sawtooth',
        start,
        attack: 0.008,
        decay: note.decay,
        gain: note.gain * 0.44,
        filterFreq: 1600,
        filterEndFreq: 3400,
        filterQ: 1.1,
        detune: -5,
      });
      this._scheduleTone({
        freq: note.freq,
        type: 'triangle',
        start,
        attack: 0.006,
        decay: note.decay * 1.05,
        gain: note.gain * 0.72,
        filterFreq: 3200,
        detune: 5,
      });
    }
    this._scheduleTone({
      freq: 261.63, // C4 heroic anchor
      type: 'triangle',
      start: now + 0.27,
      attack: 0.015,
      decay: 0.52,
      gain: 0.16,
      filterFreq: 1100,
    });
    this._scheduleNoiseBurst({
      start: now,
      duration: 0.34,
      gain: 0.09,
      filterType: 'bandpass',
      freqStart: 700,
      freqEnd: 3600,
      q: 2.4,
      attack: 0.06,
    });
  }

  // Crisp escalating arcade ding ('checkpoint')
  _playCheckpoint(now) {
    this._scheduleTone({
      freq: 783.99, // G5
      type: 'sine',
      start: now,
      attack: 0.002,
      decay: 0.18,
      gain: 0.24,
    });
    this._scheduleTone({
      freq: 1567.98,
      type: 'triangle',
      start: now,
      attack: 0.002,
      decay: 0.09,
      gain: 0.075,
      filterFreq: 4200,
    });

    const second = now + 0.06;
    this._scheduleTone({
      freq: 1046.5, // C6
      type: 'sine',
      start: second,
      attack: 0.002,
      decay: 0.34,
      gain: 0.27,
    });
    this._scheduleTone({
      freq: 2093.0,
      type: 'sine',
      start: second,
      attack: 0.001,
      decay: 0.18,
      gain: 0.09,
    });
    this._scheduleTone({
      freq: 3135.96,
      type: 'sine',
      start: second,
      attack: 0.001,
      decay: 0.1,
      gain: 0.04,
    });
  }

  // Jubilant major fanfare chord ('mission_complete')
  _playMissionComplete(now) {
    const pickup = [
      { freq: 523.25, offset: 0, decay: 0.22, gain: 0.18 },     // C5
      { freq: 659.25, offset: 0.08, decay: 0.24, gain: 0.19 },  // E5
      { freq: 783.99, offset: 0.16, decay: 0.28, gain: 0.21 },  // G5
    ];
    for (const note of pickup) {
      const start = now + note.offset;
      this._scheduleTone({
        freq: note.freq,
        type: 'sawtooth',
        start,
        attack: 0.006,
        decay: note.decay,
        gain: note.gain * 0.4,
        filterFreq: 2400,
      });
      this._scheduleTone({
        freq: note.freq,
        type: 'sine',
        start,
        attack: 0.005,
        decay: note.decay * 1.1,
        gain: note.gain * 0.72,
      });
    }

    // Blooming triumphant Cmaj9 chord peak.
    const peak = now + 0.25;
    const chord = [
      { freq: 261.63, type: 'triangle', gain: 0.15, decay: 1.05, filterFreq: 950 }, // C4
      { freq: 523.25, type: 'sawtooth', gain: 0.095, decay: 0.96, filterFreq: 2200, detune: -5 }, // C5
      { freq: 659.25, type: 'sawtooth', gain: 0.09, decay: 0.96, filterFreq: 2400, detune: 5 },   // E5
      { freq: 783.99, type: 'triangle', gain: 0.12, decay: 0.98, filterFreq: 2800 }, // G5
      { freq: 1046.5, type: 'sine', gain: 0.2, decay: 1.1 },   // C6
      { freq: 1174.66, type: 'sine', gain: 0.085, decay: 0.98 }, // D6
      { freq: 1318.51, type: 'sine', gain: 0.08, decay: 0.92 },  // E6
    ];
    for (const voice of chord) {
      this._scheduleTone({
        freq: voice.freq,
        type: voice.type,
        start: peak,
        attack: 0.014,
        sustain: 0.14,
        decay: voice.decay,
        gain: voice.gain,
        filterFreq: voice.filterFreq ?? null,
        detune: voice.detune ?? 0,
      });
    }

    this._scheduleNoiseBurst({
      start: peak - 0.02,
      duration: 0.42,
      gain: 0.085,
      filterType: 'highpass',
      freqStart: 2200,
      freqEnd: 4600,
      q: 1.1,
      attack: 0.05,
    });
  }
}
