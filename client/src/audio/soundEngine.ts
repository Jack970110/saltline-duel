import type { Vec3 } from '@shared/weapons';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.7;
  private muted = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.02
      );
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.02
      );
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  // ---- Background music (synthesized ambient pad, no audio assets) ----
  private musicBus: GainNode | null = null;
  private musicNodes: OscillatorNode[] = [];
  private musicLfo: OscillatorNode | null = null;
  private musicPulseTimer: number | null = null;

  /** Starts the ambient loop (idempotent). Safe to call before audio unlock — it no-ops until ctx exists. */
  public startMusic(): void {
    if (!this.ctx || !this.masterGain || this.musicBus) return;
    const now = this.ctx.currentTime;

    const bus = this.ctx.createGain();
    bus.gain.value = 0;
    bus.connect(this.masterGain);
    bus.gain.setTargetAtTime(0.22, now, 2.0);

    // Warm low-pass so the pad never fights with weapon SFX
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    lp.Q.value = 0.4;
    lp.connect(bus);

    // Slow LFO breathing on the filter
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 220;
    lfo.connect(lfoGain);
    lfoGain.connect(lp.frequency);
    lfo.start(now);

    // Am9-ish pad: A2 / C3 / E3 / B3, slightly detuned triangles
    const freqs = [110, 130.81, 164.81, 246.94];
    const oscs: OscillatorNode[] = [];
    for (const f of freqs) {
      for (const detune of [-4, 4]) {
        const osc = this.ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = f;
        osc.detune.value = detune;
        const g = this.ctx.createGain();
        g.gain.value = 0.05;
        osc.connect(g);
        g.connect(lp);
        osc.start(now);
        oscs.push(osc);
      }
    }

    this.musicBus = bus;
    this.musicNodes = oscs;
    this.musicLfo = lfo;

    // Soft heartbeat pulse every 2.4s — gives the pad a sense of tempo
    const pulse = () => {
      if (!this.ctx || !this.musicBus) return;
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(82, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g);
      g.connect(this.musicBus);
      o.start(t);
      o.stop(t + 0.6);
    };
    pulse();
    this.musicPulseTimer = window.setInterval(pulse, 2400);
  }

  /** Fades out and tears down the ambient loop (idempotent). */
  public stopMusic(): void {
    if (!this.ctx || !this.musicBus) return;
    const now = this.ctx.currentTime;
    const bus = this.musicBus;
    const oscs = this.musicNodes;
    const lfo = this.musicLfo;
    const timer = this.musicPulseTimer;
    this.musicBus = null;
    this.musicNodes = [];
    this.musicLfo = null;
    this.musicPulseTimer = null;
    bus.gain.setTargetAtTime(0, now, 0.8);
    window.setTimeout(
      () => {
        for (const o of oscs) {
          try {
            o.stop();
          } catch {
            // already stopped
          }
        }
        try {
          lfo?.stop();
        } catch {
          // already stopped
        }
        timer !== null && window.clearInterval(timer);
        try {
          bus.disconnect();
        } catch {
          // ignore
        }
      },
      2600
    );
  }

  public isMusicPlaying(): boolean {
    return this.musicBus !== null;
  }

  /**
   * Synchronizes Web Audio 3D AudioListener with the player's first-person camera
   * so remote gunshots, footsteps, and bullet impacts localize binaurally via HRTF.
   */
  public updateListener(pos: Vec3, yaw: number, pitch: number): void {
    if (!this.ctx) return;
    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;

    const fx = -Math.sin(yaw) * Math.cos(pitch);
    const fy = Math.sin(pitch);
    const fz = -Math.cos(yaw) * Math.cos(pitch);

    if (listener.positionX) {
      listener.positionX.setValueAtTime(pos.x, now);
      listener.positionY.setValueAtTime(pos.y, now);
      listener.positionZ.setValueAtTime(pos.z, now);
      listener.forwardX.setValueAtTime(fx, now);
      listener.forwardY.setValueAtTime(fy, now);
      listener.forwardZ.setValueAtTime(fz, now);
      listener.upX.setValueAtTime(0, now);
      listener.upY.setValueAtTime(1, now);
      listener.upZ.setValueAtTime(0, now);
    } else {
      listener.setPosition(pos.x, pos.y, pos.z);
      listener.setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  private getOutputNode(
    worldPos?: Vec3,
    refDistance = 4.5,
    maxDistance = 58
  ): AudioNode | null {
    if (!this.ctx || !this.masterGain) return null;
    if (!worldPos) return this.masterGain;

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.maxDistance = maxDistance;
    panner.rolloffFactor = 1.2;

    const now = this.ctx.currentTime;
    if (panner.positionX) {
      panner.positionX.setValueAtTime(worldPos.x, now);
      panner.positionY.setValueAtTime(worldPos.y, now);
      panner.positionZ.setValueAtTime(worldPos.z, now);
    } else {
      panner.setPosition(worldPos.x, worldPos.y, worldPos.z);
    }
    panner.connect(this.masterGain);
    return panner;
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 1.2;
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  /**
   * Saltline-style harbor echo tail: two progressively quieter, low-passed
   * copies of a transient, simulating reflections off container walls and water.
   * Only meaningful for remote shots — the local shooter already has the dry crack.
   */
  private playEchoTail(
    out: AudioNode,
    startTime: number,
    srcFreq: number,
    gain: number
  ): void {
    if (!this.ctx || !this.noiseBuffer) return;
    for (const [delayMs, g, dur, lp] of [
      [170, 0.09, 0.2, 900],
      [330, 0.045, 0.28, 520],
    ] as const) {
      const t = startTime + delayMs / 1000;
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = lp;
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(g * gain, t);
      env.gain.exponentialRampToValueAtTime(0.001, t + dur);
      noise.connect(filter);
      filter.connect(env);
      env.connect(out);
      noise.start(t);
      noise.stop(t + dur + 0.02);
    }
    void srcFreq;
  }

  /** Rich 3-bounce brass casing drop with random pitch — a per-shot signature. */
  private playCasingDrop(startTime: number): void {
    const jitter = () => 0.85 + Math.random() * 0.35;
    this.playTone(startTime, 4600 * jitter(), 3900 * jitter(), 0.03, 0.03, 'sine');
    this.playTone(startTime + 0.055, 5200 * jitter(), 4400 * jitter(), 0.022, 0.02, 'sine');
    this.playTone(startTime + 0.115, 6100 * jitter(), 4900 * jitter(), 0.014, 0.012, 'sine');
  }

  /** Hollow "clack-clack" when pulling the trigger on an empty chamber. */
  public playDryFire(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.playClick(now, 640, 0.09);
    this.playClick(now + 0.045, 420, 0.07);
  }

  public playRifleShot(gainScale = 1, worldPos?: Vec3): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const out = this.getOutputNode(worldPos, 5.5, 65);
    if (!out) return;
    const now = this.ctx.currentTime;
    const g = Math.max(0.08, Math.min(1, gainScale));

    // Supersonic crack
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(worldPos ? 1450 : 1650, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.095);
    filter.Q.value = 0.85;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.52 * g, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    noise.start(now);
    noise.stop(now + 0.12);

    // Punchy low chamber thump
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.065);
    const oscEnv = this.ctx.createGain();
    oscEnv.gain.setValueAtTime(0.42 * g, now);
    oscEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(oscEnv);
    oscEnv.connect(out);
    osc.start(now);
    osc.stop(now + 0.075);

    // Metallic bolt snap
    const snap = this.ctx.createOscillator();
    snap.type = 'square';
    snap.frequency.setValueAtTime(2400, now + 0.015);
    snap.frequency.exponentialRampToValueAtTime(900, now + 0.04);
    const snapEnv = this.ctx.createGain();
    snapEnv.gain.setValueAtTime(0.08 * g, now + 0.015);
    snapEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    snap.connect(snapEnv);
    snapEnv.connect(out);
    snap.start(now + 0.015);
    snap.stop(now + 0.05);

    // Subtle brass casing clink on concrete for local shooter
    if (!worldPos) {
      this.playCasingDrop(now + 0.29);
    } else {
      // Remote shots get the harbor reverb tail (containers + water reflections)
      this.playEchoTail(out, now, 1650, g);
    }
  }

  public playShotgunShot(gainScale = 1, worldPos?: Vec3): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const out = this.getOutputNode(worldPos, 6.5, 70);
    if (!out) return;
    const now = this.ctx.currentTime;
    const g = Math.max(0.08, Math.min(1, gainScale));

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(260, now + 0.26);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.75 * g, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    noise.start(now);
    noise.stop(now + 0.29);

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);
    const oscEnv = this.ctx.createGain();
    oscEnv.gain.setValueAtTime(0.65 * g, now);
    oscEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(oscEnv);
    oscEnv.connect(out);
    osc.start(now);
    osc.stop(now + 0.19);

    // Mechanical pump rack for local shooter
    if (!worldPos && g > 0.7) {
      this.playClick(now + 0.26, 980, 0.1);
      this.playClick(now + 0.36, 1320, 0.11);
    }
    if (worldPos) {
      this.playEchoTail(out, now, 900, g * 0.9);
    }
  }

  /**
   * 3D spatialized surface-aware bullet impact SFX:
   * - metal (shipping containers / steel ramps): sharp steel clang + ricochet overtone
   * - concrete (dock deck / seawalls / barricades): dry stone thud + grit burst
   */
  public playSurfaceImpact(
    surface: 'metal' | 'concrete',
    worldPos: Vec3
  ): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const out = this.getOutputNode(worldPos, 3.2, 42);
    if (!out) return;
    const now = this.ctx.currentTime;

    if (surface === 'metal') {
      // Resonant metallic ping + harmonic ring
      const baseFreq = 1750 + Math.random() * 520;
      const osc1 = this.ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(baseFreq, now);
      osc1.frequency.exponentialRampToValueAtTime(baseFreq * 0.78, now + 0.11);
      const env1 = this.ctx.createGain();
      env1.gain.setValueAtTime(0.2, now);
      env1.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc1.connect(env1);
      env1.connect(out);
      osc1.start(now);
      osc1.stop(now + 0.13);

      const osc2 = this.ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(baseFreq * 1.62, now);
      const env2 = this.ctx.createGain();
      env2.gain.setValueAtTime(0.11, now);
      env2.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      osc2.connect(env2);
      env2.connect(out);
      osc2.start(now);
      osc2.stop(now + 0.09);

      // Sharp spark transient
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2800;
      const nEnv = this.ctx.createGain();
      nEnv.gain.setValueAtTime(0.18, now);
      nEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      noise.connect(hp);
      hp.connect(nEnv);
      nEnv.connect(out);
      noise.start(now);
      noise.stop(now + 0.05);
    } else {
      // Concrete stone chip + dull low impact
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(980 + Math.random() * 260, now);
      bp.Q.value = 1.2;
      const nEnv = this.ctx.createGain();
      nEnv.gain.setValueAtTime(0.24, now);
      nEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      noise.connect(bp);
      bp.connect(nEnv);
      nEnv.connect(out);
      noise.start(now);
      noise.stop(now + 0.08);

      const thud = this.ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(165, now);
      thud.frequency.exponentialRampToValueAtTime(55, now + 0.055);
      const tEnv = this.ctx.createGain();
      tEnv.gain.setValueAtTime(0.16, now);
      tEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      thud.connect(tEnv);
      tEnv.connect(out);
      thud.start(now);
      thud.stop(now + 0.065);
    }
  }

  public playDeathFall(worldPos: Vec3): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const out = this.getOutputNode(worldPos, 4.0, 38);
    if (!out) return;
    const now = this.ctx.currentTime;
    // Heavy gear thud as operator collapses onto deck
    const thud = this.ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(115, now + 0.24);
    thud.frequency.exponentialRampToValueAtTime(38, now + 0.39);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.setValueAtTime(0.32, now + 0.24);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    thud.connect(env);
    env.connect(out);
    thud.start(now + 0.23);
    thud.stop(now + 0.44);
  }

  public playReload(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.playClick(now + 0.05, 760, 0.14);
    this.playClick(now + 0.55, 1180, 0.16);
    this.playClick(now + 1.1, 1520, 0.18);
  }

  public playWeaponSwitch(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.playClick(now, 880, 0.1);
    this.playClick(now + 0.055, 1260, 0.09);
  }

  public playHitmarker(headshot: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (headshot) {
      this.playTone(now, 2450, 1980, 0.085, 0.26, 'triangle');
      this.playTone(now + 0.015, 3680, 3100, 0.09, 0.18, 'sine');
    } else {
      this.playTone(now, 1520, 960, 0.055, 0.2, 'triangle');
    }
  }

  public playKill(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.playTone(now, 520, 780, 0.14, 0.22, 'triangle');
    this.playTone(now + 0.06, 780, 1040, 0.18, 0.2, 'sine');
  }

  public playDamaged(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.playTone(now, 150, 58, 0.11, 0.35, 'sawtooth');
  }

  public playFootstep(onMetal = false, worldPos?: Vec3): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const out = this.getOutputNode(worldPos, 3.0, 26);
    if (!out) return;
    const now = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    // Randomize per-step so consecutive footsteps don't sound machine-gunned
    const freqJitter = 0.88 + Math.random() * 0.3;
    filter.type = 'bandpass';
    filter.frequency.value = (onMetal ? 1220 : 350) * freqJitter;
    filter.Q.value = onMetal ? 3.2 : 1.1;

    const baseGain = worldPos ? (onMetal ? 0.22 : 0.24) : onMetal ? 0.11 : 0.14;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(baseGain * (0.85 + Math.random() * 0.3), now);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.065);

    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    noise.start(now);
    noise.stop(now + 0.07);
  }

  public playCountdownBeep(isGo: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (isGo) {
      this.playTone(now, 880, 1175, 0.22, 0.25, 'triangle');
    } else {
      this.playTone(now, 620, 620, 0.1, 0.18, 'sine');
    }
  }

  public playBeaconActive(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.playTone(now, 440, 880, 0.28, 0.18, 'sine');
  }

  public playBeaconCapture(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.playTone(now, 523.25, 659.25, 0.16, 0.22, 'triangle');
    this.playTone(now + 0.1, 659.25, 1046.5, 0.26, 0.24, 'sine');
  }

  public playMatchEnd(victory: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (victory) {
      this.playTone(now, 523.25, 523.25, 0.16, 0.22, 'triangle');
      this.playTone(now + 0.14, 659.25, 659.25, 0.16, 0.22, 'triangle');
      this.playTone(now + 0.28, 783.99, 1046.5, 0.36, 0.26, 'sine');
    } else {
      this.playTone(now, 392, 349, 0.22, 0.2, 'triangle');
      this.playTone(now + 0.2, 349, 261.6, 0.38, 0.22, 'sine');
    }
  }

  private playClick(startTime: number, freq: number, gain: number): void {
    this.playTone(startTime, freq, freq * 0.6, 0.045, gain, 'square');
  }

  private playTone(
    startTime: number,
    startFreq: number,
    endFreq: number,
    duration: number,
    gain: number,
    type: OscillatorType
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, endFreq),
        startTime + duration
      );
    }
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(gain, startTime);
    env.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }
}
