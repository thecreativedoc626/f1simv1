// Fully synthesised audio: V6 turbo-hybrid engine (AudioWorklet), turbo + MGU-K whine,
// wind, tyre scrub, kerbs, gear-shift cracks, overrun pops, impacts, radio beeps, UI clicks.
import type { EngineVoice } from './teams';

// Engine synthesis core, shared by the AudioWorklet and the ScriptProcessor fallback
// (the fallback is needed when the page is opened straight from disk via file://).
const CORE = `function makeV6(sampleRate, o) {
  const st = { res: o.resonance || 900, decay: o.decay || 10, imb: o.imbalance || 0.07, phase: 0, pulses: [], lastCyl: -1,
    amp: [1,1,1,1,1,1], rpmS: 4000, loadS: 0, noiseLp: 0 };
  const reamp = () => { st.amp = st.amp.map(() => 1 - st.imb + Math.random() * st.imb * 2); };
  reamp();
  return {
    setVoice(v) { st.res = v.resonance; st.decay = v.decay; st.imb = v.imbalance; reamp(); },
    process(out, rpmT, loadT, cut) {
      const dt = 1 / sampleRate;
      for (let i = 0; i < out.length; i++) {
        st.rpmS += (rpmT - st.rpmS) * 0.0025;
        st.loadS += (loadT - st.loadS) * 0.002;
        st.phase += (st.rpmS / 60) * dt;
        if (st.phase >= 2) st.phase -= 2;
        const cyl = Math.floor(st.phase * 3) % 6;
        if (cyl !== st.lastCyl) {
          st.lastCyl = cyl;
          const fire = cut > 0.5 ? (Math.random() < 0.25 ? 0.35 : 0) : 1;
          const a = st.amp[cyl] * (0.35 + st.loadS * 0.65) * fire * (0.92 + Math.random() * 0.16);
          if (a > 0) st.pulses.push({ t: 0, a, f: st.res * (0.9 + Math.random() * 0.2) * (0.85 + st.rpmS / 40000) });
          if (st.pulses.length > 4) st.pulses.shift();
        }
        let s = 0;
        const dec = st.decay * (0.5 + st.rpmS / 9000) * 60;
        for (const q of st.pulses) {
          const env = Math.exp(-q.t * dec);
          s += q.a * env * (Math.sin(6.283185 * q.f * q.t) * 0.7 + Math.sin(3.14159 * q.f * q.t) * 0.6);
          q.t += dt;
        }
        const n = Math.random() * 2 - 1;
        st.noiseLp += (n - st.noiseLp) * 0.3;
        s += st.noiseLp * 0.06 * (0.3 + st.loadS);
        s += Math.sin(6.283185 * st.phase * 1.5) * 0.18 * (0.4 + st.loadS * 0.6);
        out[i] = s;
      }
    },
  };
}`;

const WORKLET = CORE + `
class V6 extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 4000, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0, automationRate: 'k-rate' },
      { name: 'cut', defaultValue: 0, automationRate: 'k-rate' },
    ];
  }
  constructor(opts) {
    super();
    this.v6 = makeV6(sampleRate, opts.processorOptions || {});
    this.port.onmessage = (e) => { if (e.data.voice) this.v6.setVoice(e.data.voice); };
  }
  process(_, outputs, p) {
    const out = outputs[0][0];
    this.v6.process(out, p.rpm[0], p.load[0], p.cut[0]);
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}
registerProcessor('v6-engine', V6);
`;

interface V6Core { setVoice(v: EngineVoice): void; process(out: Float32Array, rpm: number, load: number, cut: number): void }

export class AudioEngine {
  ctx: AudioContext | null = null;
  master!: GainNode;
  engineBus!: GainNode;
  sfxBus!: GainNode;
  private engine?: AudioWorkletNode;
  private fallback?: { node: ScriptProcessorNode; core: V6Core; rpm: number; load: number; cut: number };
  private shaper!: WaveShaperNode;
  private engFilter!: BiquadFilterNode;
  private engGain!: GainNode;
  private turboOsc!: OscillatorNode; private turboGain!: GainNode;
  private mgukOsc!: OscillatorNode; private mgukOsc2!: OscillatorNode; private mgukGain!: GainNode;
  private windGain!: GainNode; private windFilter!: BiquadFilterNode;
  private scrubGain!: GainNode; private scrubFilter!: BiquadFilterNode;
  private kerbGain!: GainNode; private kerbOsc!: OscillatorNode;
  private gravelGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private voice!: EngineVoice;
  volume = 0.8;
  ready = false;
  private lastPop = 0;

  async init(voice: EngineVoice) {
    this.voice = voice;
    if (this.ctx) { this.setVoice(voice); return; }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.15;
    this.master.connect(comp).connect(ctx.destination);
    this.engineBus = ctx.createGain(); this.engineBus.connect(this.master);
    this.sfxBus = ctx.createGain(); this.sfxBus.connect(this.master);

    // noise buffer
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // engine
    if (location.protocol !== 'file:' && ctx.audioWorklet) {
      const urls = [
        () => URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })),
        () => 'data:application/javascript;base64,' + btoa(WORKLET),
      ];
      for (const mk of urls) {
        try {
          await ctx.audioWorklet.addModule(mk());
          this.engine = new AudioWorkletNode(ctx, 'v6-engine', { numberOfOutputs: 1, outputChannelCount: [2], processorOptions: voice });
          break;
        } catch { /* try next */ }
      }
    }
    this.shaper = ctx.createWaveShaper();
    this.setRasp(voice.rasp);
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 3000; this.engFilter.Q.value = 0.8;
    const body = ctx.createBiquadFilter();
    body.type = 'peaking'; body.frequency.value = 180; body.gain.value = 5; body.Q.value = 0.9;
    const hpf = ctx.createBiquadFilter(); hpf.type = 'highpass'; hpf.frequency.value = 40;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0.5;
    if (this.engine) this.engine.connect(this.shaper);
    else {
      // ScriptProcessor fallback (works from file:// where worklet modules are blocked)
      const make = new Function(`${CORE}; return makeV6;`)() as (sr: number, o: EngineVoice) => V6Core;
      const node = ctx.createScriptProcessor(1024, 0, 1);
      const fb = { node, core: make(ctx.sampleRate, voice), rpm: 4000, load: 0, cut: 0 };
      node.onaudioprocess = (e) => fb.core.process(e.outputBuffer.getChannelData(0), fb.rpm, fb.load, fb.cut);
      node.connect(this.shaper);
      this.fallback = fb;
    }
    this.shaper.connect(body).connect(this.engFilter).connect(hpf).connect(this.engGain).connect(this.engineBus);

    // turbo whine
    this.turboOsc = ctx.createOscillator(); this.turboOsc.type = 'sine';
    this.turboGain = ctx.createGain(); this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain).connect(this.engineBus); this.turboOsc.start();
    // MGU-K whine (two partials)
    this.mgukOsc = ctx.createOscillator(); this.mgukOsc.type = 'sawtooth';
    this.mgukOsc2 = ctx.createOscillator(); this.mgukOsc2.type = 'sine';
    const mf = ctx.createBiquadFilter(); mf.type = 'bandpass'; mf.frequency.value = 2200; mf.Q.value = 2;
    this.mgukGain = ctx.createGain(); this.mgukGain.gain.value = 0;
    this.mgukOsc.connect(mf).connect(this.mgukGain);
    this.mgukOsc2.connect(this.mgukGain);
    this.mgukGain.connect(this.engineBus);
    this.mgukOsc.start(); this.mgukOsc2.start();

    // wind
    const wind = this.loopNoise();
    this.windFilter = ctx.createBiquadFilter(); this.windFilter.type = 'bandpass'; this.windFilter.frequency.value = 500; this.windFilter.Q.value = 0.5;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.sfxBus);
    // tyre scrub / squeal
    const scrub = this.loopNoise();
    this.scrubFilter = ctx.createBiquadFilter(); this.scrubFilter.type = 'bandpass'; this.scrubFilter.frequency.value = 900; this.scrubFilter.Q.value = 3;
    this.scrubGain = ctx.createGain(); this.scrubGain.gain.value = 0;
    scrub.connect(this.scrubFilter).connect(this.scrubGain).connect(this.sfxBus);
    // kerb rumble: noise amplitude modulated by square LFO
    const kerbN = this.loopNoise();
    const kf = ctx.createBiquadFilter(); kf.type = 'lowpass'; kf.frequency.value = 260;
    const am = ctx.createGain(); am.gain.value = 0;
    this.kerbOsc = ctx.createOscillator(); this.kerbOsc.type = 'square'; this.kerbOsc.frequency.value = 30;
    const amDepth = ctx.createGain(); amDepth.gain.value = 0.5;
    this.kerbOsc.connect(amDepth).connect(am.gain);
    this.kerbGain = ctx.createGain(); this.kerbGain.gain.value = 0;
    kerbN.connect(kf).connect(am).connect(this.kerbGain).connect(this.sfxBus);
    this.kerbOsc.start();
    // gravel
    const gn = this.loopNoise();
    const gf = ctx.createBiquadFilter(); gf.type = 'highpass'; gf.frequency.value = 1200;
    this.gravelGain = ctx.createGain(); this.gravelGain.gain.value = 0;
    gn.connect(gf).connect(this.gravelGain).connect(this.sfxBus);

    this.ready = true;
  }

  private loopNoise() {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    src.loopStart = Math.random(); src.start(0, Math.random() * 1.5);
    return src;
  }

  private setRasp(r: number) {
    const n = 1024, curve = new Float32Array(n);
    const k = 1.5 + r * 6;
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(k * x) / Math.tanh(k); }
    this.shaper.curve = curve;
  }

  setVoice(v: EngineVoice) {
    this.voice = v;
    if (!this.ctx) return;
    this.engine?.port.postMessage({ voice: v });
    this.fallback?.core.setVoice(v);
    this.setRasp(v.rasp);
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx!.currentTime, 0.05);
  }

  resume() { this.ctx?.resume(); }
  // iOS/iPadOS Safari: audio must be (re)started from inside a touch gesture
  unlock() {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state !== 'running') ctx.resume();
    const b = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = b; src.connect(ctx.destination); src.start(0);
  }
  suspend() { this.ctx?.suspend(); }

  update(s: {
    rpm: number; throttle: number; cut: boolean; speed: number; ers: number; slide: number;
    lock: number; wheelspin: number; surface: string; kerb: number; paused: boolean;
  }) {
    if (!this.ready || !this.ctx) return;
    const t = this.ctx.currentTime;
    const tc = 0.03;
    const muted = s.paused ? 0 : 1;
    if (this.engine) {
      this.engine.parameters.get('rpm')!.setTargetAtTime(s.rpm, t, 0.01);
      this.engine.parameters.get('load')!.setTargetAtTime(s.throttle, t, 0.02);
      this.engine.parameters.get('cut')!.setValueAtTime(s.cut ? 1 : 0, t);
    } else if (this.fallback) {
      this.fallback.rpm = s.rpm; this.fallback.load = s.throttle; this.fallback.cut = s.cut ? 1 : 0;
    }
    const rn = s.rpm / 12800;
    this.engFilter.frequency.setTargetAtTime(900 + 4200 * rn * (0.55 + s.throttle * 0.45), t, tc);
    this.engGain.gain.setTargetAtTime(muted * (0.22 + 0.28 * s.throttle + 0.12 * rn), t, tc);
    // turbo: spools with rpm*load
    const spool = Math.min(1, rn * (0.4 + s.throttle * 0.8));
    this.turboOsc.frequency.setTargetAtTime(1800 + 4200 * spool * this.voice.turbo, t, 0.08);
    this.turboGain.gain.setTargetAtTime(muted * 0.012 * spool, t, 0.08);
    // MGU-K: pitch follows road speed, louder under deploy/harvest
    const kmh = s.speed * 3.6;
    this.mgukOsc.frequency.setTargetAtTime(300 + kmh * 9, t, tc);
    this.mgukOsc2.frequency.setTargetAtTime(150 + kmh * 4.5, t, tc);
    const e = Math.min(1, Math.abs(s.ers) / 350e3);
    this.mgukGain.gain.setTargetAtTime(muted * this.voice.mguk * (0.004 + 0.03 * e) * Math.min(1, kmh / 60), t, 0.05);
    // wind
    const w = Math.min(1, kmh / 330);
    this.windGain.gain.setTargetAtTime(muted * 0.22 * w * w, t, 0.1);
    this.windFilter.frequency.setTargetAtTime(300 + 900 * w, t, 0.1);
    // scrub/squeal
    const sq = Math.min(1, s.slide * 0.5 + s.lock * 0.9 + s.wheelspin * 0.6) * Math.min(1, kmh / 40);
    this.scrubGain.gain.setTargetAtTime(muted * 0.25 * sq, t, 0.04);
    this.scrubFilter.frequency.setTargetAtTime(s.lock > 0.1 ? 1400 : 700 + s.slide * 400, t, 0.05);
    // kerbs
    this.kerbOsc.frequency.setTargetAtTime(10 + kmh * 0.25, t, 0.05);
    this.kerbGain.gain.setTargetAtTime(muted * (s.surface === 'kerb' ? 0.9 * Math.min(1, kmh / 80) : 0), t, 0.02);
    this.gravelGain.gain.setTargetAtTime(muted * (s.surface === 'gravel' ? 0.25 * Math.min(1, kmh / 40) : s.surface === 'grass' ? 0.06 * Math.min(1, kmh / 40) : 0), t, 0.05);
    // overrun pops
    if (s.throttle < 0.05 && s.rpm > 8500 && !s.paused && t - this.lastPop > 0.06 && Math.random() < 0.25) {
      this.lastPop = t;
      this.burst(0.35 + Math.random() * 0.3, 0.035, 600 + Math.random() * 1200, 4);
    }
  }

  // short filtered noise burst
  burst(gain: number, dur: number, freq: number, q = 1, type: BiquadFilterType = 'bandpass', bus?: GainNode) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(bus ?? this.sfxBus);
    src.start(t, Math.random() * 1.5, dur + 0.05);
  }

  tone(freq: number, dur: number, gain = 0.15, type: OscillatorType = 'sine', delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.005);
    g.gain.setValueAtTime(gain, t + dur - 0.01);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(this.sfxBus);
    o.start(t); o.stop(t + dur + 0.02);
  }

  shift(up: boolean) {
    // seamless shift "crack" + mechanical clunk
    this.burst(up ? 0.9 : 0.6, up ? 0.05 : 0.08, up ? 1800 : 900, 1.2, 'bandpass', this.engineBus);
    this.burst(0.5, 0.03, 160, 1, 'lowpass');
    if (!up) setTimeout(() => this.burst(0.45, 0.05, 1100, 2, 'bandpass', this.engineBus), 40);
  }

  click() { this.burst(0.25, 0.015, 3500, 2, 'highpass'); }
  detent() { this.burst(0.18, 0.012, 2500, 3, 'bandpass'); }

  beep(n = 1, f = 1250) { for (let i = 0; i < n; i++) this.tone(f, 0.08, 0.12, 'square', i * 0.13); }

  radio() {
    // radio open: squelch + beep
    this.burst(0.25, 0.18, 2200, 0.7);
    this.tone(1650, 0.06, 0.1, 'square', 0.02);
  }

  startLight() { this.tone(880, 0.12, 0.12, 'sine'); }
  go() { this.tone(1320, 0.25, 0.14, 'sine'); }

  impact(strength: number) {
    this.burst(Math.min(1.2, 0.4 + strength), 0.35, 180, 0.6, 'lowpass');
    this.burst(0.5 * strength, 0.25, 2500, 0.8);
  }

  lapChime(best: boolean) {
    this.tone(best ? 1480 : 1180, 0.12, 0.12, 'triangle');
    this.tone(best ? 1975 : 1180, 0.18, 0.12, 'triangle', 0.14);
  }
}
