/**
 * Fully synthesized Web Audio SFX — zero audio assets.
 * The thrust is a looping filtered-noise bed whose gain follows thrust input;
 * everything else is short oscillator/noise one-shots.
 */
export class SynthAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private thrustGain: GainNode | null = null;
  private thrustFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastShot = 0;
  private lastBeep = 0;
  volume = 0.8;
  muted = false;

  /** Must be called from a user gesture at least once. Safe to call repeatedly. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === "suspended") void this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);

      // 1s white-noise buffer, reused everywhere.
      const len = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      // Thrust loop.
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer; src.loop = true;
      this.thrustFilter = this.ctx.createBiquadFilter();
      this.thrustFilter.type = "lowpass"; this.thrustFilter.frequency.value = 420;
      this.thrustFilter.Q.value = 0.8;
      this.thrustGain = this.ctx.createGain(); this.thrustGain.gain.value = 0;
      src.connect(this.thrustFilter).connect(this.thrustGain).connect(this.master);
      src.start();
    } catch {
      this.ctx = null;
    }
  }

  setVolume(v: number) {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
  }
  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.03);
  }

  /** 0..1 thrust amount; call each frame while playing. */
  setThrust(amount: number, altitudeFactor = 0) {
    if (!this.ctx || !this.thrustGain || !this.thrustFilter) return;
    const t = this.ctx.currentTime;
    this.thrustGain.gain.setTargetAtTime(amount * 0.16, t, 0.06);
    this.thrustFilter.frequency.setTargetAtTime(380 + amount * 900 + altitudeFactor * 250, t, 0.08);
  }

  private burst(dur: number, freq: number, gain: number, type: BiquadFilterType = "lowpass") {
    if (!this.ctx || !this.master || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  private tone(freq: number, dur: number, gain: number, type: OscillatorType = "square", slideTo?: number, delay = 0) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  shoot() {
    const now = performance.now();
    if (now - this.lastShot < 55) return;
    this.lastShot = now;
    this.tone(880 + Math.random() * 140, 0.07, 0.05, "square", 240);
  }
  enemyShoot() { this.tone(340 + Math.random() * 60, 0.09, 0.028, "sawtooth", 140); }
  explosion(big = false) {
    this.burst(big ? 0.9 : 0.5, big ? 300 : 520, big ? 0.5 : 0.32);
    this.tone(big ? 90 : 130, big ? 0.7 : 0.4, 0.22, "sine", 38);
  }
  splash() { this.burst(0.25, 1400, 0.1, "bandpass"); }
  hit() { this.tone(220, 0.12, 0.16, "square", 90); this.burst(0.15, 900, 0.14); }
  missileLaunch() { this.burst(0.5, 2200, 0.14, "highpass"); this.tone(500, 0.45, 0.07, "sawtooth", 1500); }
  pulse() { this.tone(160, 0.4, 0.3, "sine", 40); this.burst(0.35, 700, 0.2); }
  lockWarn() { this.tone(1250, 0.06, 0.05, "square"); }
  waveClear() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => this.tone(n, 0.22, 0.09, "triangle", undefined, i * 0.11));
  }
  gameOver() {
    const notes = [392, 330, 262, 196];
    notes.forEach((n, i) => this.tone(n, 0.3, 0.09, "triangle", undefined, i * 0.16));
  }
  lowFuel() {
    const now = performance.now();
    if (now - this.lastBeep < 900) return;
    this.lastBeep = now;
    this.tone(980, 0.09, 0.06, "square");
  }
  towerDown() { this.tone(700, 0.25, 0.1, "sine", 120); this.burst(0.3, 500, 0.15); }
  uiClick() { this.tone(660, 0.06, 0.06, "triangle", 440); }
}
