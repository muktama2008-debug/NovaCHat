export type VoiceFilterId =
  | 'normal'
  | 'chipmunk'
  | 'deep_bass'
  | 'robot'
  | 'echo_cave'
  | 'radio'
  | 'alien';

export interface VoiceFilterPreset {
  id: VoiceFilterId;
  labelEn: string;
  labelBn: string;
  defaultSemitones: number;
  accentColor: string;
}

export const VOICE_FILTER_PRESETS: VoiceFilterPreset[] = [
  { id: 'normal', labelEn: 'Normal', labelBn: 'স্বাভাবিক', defaultSemitones: 0, accentColor: '#9ca3af' },
  { id: 'chipmunk', labelEn: 'Chipmunk', labelBn: 'চিপমাঙ্ক', defaultSemitones: 6.5, accentColor: '#4f8ef7' },
  { id: 'deep_bass', labelEn: 'Deep Bass', labelBn: 'ডিপ ভয়েস', defaultSemitones: -5.5, accentColor: '#22c55e' },
  { id: 'robot', labelEn: 'Robot', labelBn: 'রোবট', defaultSemitones: 0, accentColor: '#f59e0b' },
  { id: 'echo_cave', labelEn: 'Echo Cave', labelBn: 'ইকো কেভ', defaultSemitones: 0, accentColor: '#a855f7' },
  { id: 'radio', labelEn: 'Radio', labelBn: 'রেডিও', defaultSemitones: 0, accentColor: '#ec4899' },
  { id: 'alien', labelEn: 'Alien', labelBn: 'এলিয়েন', defaultSemitones: 3.5, accentColor: '#06b6d4' },
];

export function getVoiceFilterPreset(id: VoiceFilterId): VoiceFilterPreset {
  return VOICE_FILTER_PRESETS.find((p) => p.id === id) ?? VOICE_FILTER_PRESETS[0];
}

export function getVoiceFilterLabel(id: VoiceFilterId, lang: 'en' | 'bn'): string {
  const preset = getVoiceFilterPreset(id);
  return lang === 'bn' ? preset.labelBn : preset.labelEn;
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const k = Math.max(1, amount);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

interface ActiveDspCleanup {
  dispose: () => void;
}

/**
 * Dual-delay Hann-windowed pitch shifter implemented purely with native Web Audio nodes
 * so it works synchronously in both real-time AudioContext and OfflineAudioContext
 * without external AudioWorklet scripts or Blob worker CSP restrictions.
 */
function buildPitchShifterSubgraph(
  ctx: BaseAudioContext,
  input: AudioNode,
  output: AudioNode,
  semitones: number
): ActiveDspCleanup {
  const ratio = Math.pow(2, semitones / 12);
  if (Math.abs(ratio - 1) < 0.02) {
    input.connect(output);
    return {
      dispose: () => {
        try {
          input.disconnect(output);
        } catch {
          // ignore
        }
      },
    };
  }

  const maxDelaySec = 0.08; // 80ms window
  const sr = ctx.sampleRate;
  const len = Math.max(256, Math.round(sr * maxDelaySec));

  const rampBufferA = ctx.createBuffer(1, len, sr);
  const rampBufferB = ctx.createBuffer(1, len, sr);
  const fadeBufferA = ctx.createBuffer(1, len, sr);
  const fadeBufferB = ctx.createBuffer(1, len, sr);

  const rA = rampBufferA.getChannelData(0);
  const rB = rampBufferB.getChannelData(0);
  const fA = fadeBufferA.getChannelData(0);
  const fB = fadeBufferB.getChannelData(0);

  const shiftUp = ratio > 1;
  for (let i = 0; i < len; i++) {
    const pA = i / len;
    const pB = (pA + 0.5) % 1;
    rA[i] = (shiftUp ? 1 - pA : pA) * maxDelaySec;
    rB[i] = (shiftUp ? 1 - pB : pB) * maxDelaySec;
    // Constant-power Hann crossfade: sin^2(pi*pA) + sin^2(pi*(pA+0.5)) == 1
    const sA = Math.sin(Math.PI * pA);
    const sB = Math.sin(Math.PI * pB);
    fA[i] = sA * sA;
    fB[i] = sB * sB;
  }

  const playbackRate = Math.max(0.03, Math.abs(1 - ratio));

  const delayA = ctx.createDelay(0.25);
  const delayB = ctx.createDelay(0.25);
  const gainA = ctx.createGain();
  const gainB = ctx.createGain();
  gainA.gain.value = 0;
  gainB.gain.value = 0;

  const modDelayA = ctx.createBufferSource();
  modDelayA.buffer = rampBufferA;
  modDelayA.loop = true;
  modDelayA.playbackRate.value = playbackRate;

  const modDelayB = ctx.createBufferSource();
  modDelayB.buffer = rampBufferB;
  modDelayB.loop = true;
  modDelayB.playbackRate.value = playbackRate;

  const modFadeA = ctx.createBufferSource();
  modFadeA.buffer = fadeBufferA;
  modFadeA.loop = true;
  modFadeA.playbackRate.value = playbackRate;

  const modFadeB = ctx.createBufferSource();
  modFadeB.buffer = fadeBufferB;
  modFadeB.loop = true;
  modFadeB.playbackRate.value = playbackRate;

  modDelayA.connect(delayA.delayTime);
  modDelayB.connect(delayB.delayTime);
  modFadeA.connect(gainA.gain);
  modFadeB.connect(gainB.gain);

  input.connect(delayA);
  input.connect(delayB);
  delayA.connect(gainA);
  delayB.connect(gainB);
  gainA.connect(output);
  gainB.connect(output);

  modDelayA.start(0);
  modDelayB.start(0);
  modFadeA.start(0);
  modFadeB.start(0);

  return {
    dispose: () => {
      for (const s of [modDelayA, modDelayB, modFadeA, modFadeB]) {
        try {
          s.stop();
        } catch {
          // ignore
        }
        try {
          s.disconnect();
        } catch {
          // ignore
        }
      }
      for (const n of [delayA, delayB, gainA, gainB]) {
        try {
          n.disconnect();
        } catch {
          // ignore
        }
      }
    },
  };
}

function wireVoiceFilterSubgraph(
  ctx: BaseAudioContext,
  input: AudioNode,
  output: AudioNode,
  preset: VoiceFilterId,
  pitchSemitones: number
): ActiveDspCleanup {
  const cleanups: ActiveDspCleanup[] = [];
  const nodesToDisconnect: AudioNode[] = [];
  const oscsToStop: OscillatorNode[] = [];

  const track = <T extends AudioNode>(node: T): T => {
    nodesToDisconnect.push(node);
    return node;
  };

  const clampedPitch = Math.max(-9, Math.min(9, pitchSemitones));

  // Optional pitch stage feeding into filter stage
  const postPitchBus = track(ctx.createGain());
  postPitchBus.gain.value = 1;

  if (Math.abs(clampedPitch) >= 0.25) {
    cleanups.push(buildPitchShifterSubgraph(ctx, input, postPitchBus, clampedPitch));
  } else {
    input.connect(postPitchBus);
  }

  switch (preset) {
    case 'normal': {
      postPitchBus.connect(output);
      break;
    }

    case 'chipmunk': {
      const highShelf = track(ctx.createBiquadFilter());
      highShelf.type = 'highshelf';
      highShelf.frequency.value = 2400;
      highShelf.gain.value = 4;

      const presence = track(ctx.createBiquadFilter());
      presence.type = 'highpass';
      presence.frequency.value = 160;

      postPitchBus.connect(presence);
      presence.connect(highShelf);
      highShelf.connect(output);
      break;
    }

    case 'deep_bass': {
      const lowShelf = track(ctx.createBiquadFilter());
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 220;
      lowShelf.gain.value = 6.5;

      const warmTrim = track(ctx.createBiquadFilter());
      warmTrim.type = 'lowpass';
      warmTrim.frequency.value = 3800;

      postPitchBus.connect(lowShelf);
      lowShelf.connect(warmTrim);
      warmTrim.connect(output);
      break;
    }

    case 'robot': {
      // Ring modulation + resonant metallic bandpass + gentle saturation
      const carrier = ctx.createOscillator();
      carrier.type = 'sawtooth';
      carrier.frequency.value = 54;

      const modDepth = track(ctx.createGain());
      modDepth.gain.value = 0.65;

      const ringGain = track(ctx.createGain());
      ringGain.gain.value = 0.55;

      const bp = track(ctx.createBiquadFilter());
      bp.type = 'bandpass';
      bp.frequency.value = 1150;
      bp.Q.value = 1.25;

      const shaper = track(ctx.createWaveShaper());
      shaper.curve = makeDistortionCurve(18);
      shaper.oversample = '2x';

      carrier.connect(modDepth);
      modDepth.connect(ringGain.gain);

      postPitchBus.connect(bp);
      bp.connect(ringGain);
      ringGain.connect(shaper);
      shaper.connect(output);

      carrier.start(0);
      oscsToStop.push(carrier);
      break;
    }

    case 'echo_cave': {
      const dryGain = track(ctx.createGain());
      dryGain.gain.value = 0.85;

      const delay1 = track(ctx.createDelay(1.0));
      delay1.delayTime.value = 0.22;

      const feedback = track(ctx.createGain());
      feedback.gain.value = 0.42;

      const damp = track(ctx.createBiquadFilter());
      damp.type = 'lowpass';
      damp.frequency.value = 2100;

      const wetGain = track(ctx.createGain());
      wetGain.gain.value = 0.58;

      postPitchBus.connect(dryGain);
      dryGain.connect(output);

      postPitchBus.connect(delay1);
      delay1.connect(damp);
      damp.connect(feedback);
      feedback.connect(delay1);
      damp.connect(wetGain);
      wetGain.connect(output);
      break;
    }

    case 'radio': {
      const hp = track(ctx.createBiquadFilter());
      hp.type = 'highpass';
      hp.frequency.value = 420;

      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = 2500;
      lp.Q.value = 2.0;

      const shaper = track(ctx.createWaveShaper());
      shaper.curve = makeDistortionCurve(42);
      shaper.oversample = '2x';

      const makeup = track(ctx.createGain());
      makeup.gain.value = 0.9;

      postPitchBus.connect(hp);
      hp.connect(lp);
      lp.connect(shaper);
      shaper.connect(makeup);
      makeup.connect(output);
      break;
    }

    case 'alien': {
      // Pitch-shifted voice + rapid vibrato delay modulation
      const vibratoDelay = track(ctx.createDelay(0.1));
      vibratoDelay.delayTime.value = 0.015;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 6.5;

      const lfoDepth = track(ctx.createGain());
      lfoDepth.gain.value = 0.0055;

      const phaser = track(ctx.createBiquadFilter());
      phaser.type = 'allpass';
      phaser.frequency.value = 950;
      phaser.Q.value = 3;

      lfo.connect(lfoDepth);
      lfoDepth.connect(vibratoDelay.delayTime);

      postPitchBus.connect(vibratoDelay);
      vibratoDelay.connect(phaser);
      phaser.connect(output);

      lfo.start(0);
      oscsToStop.push(lfo);
      break;
    }
  }

  return {
    dispose: () => {
      cleanups.forEach((c) => c.dispose());
      oscsToStop.forEach((osc) => {
        try {
          osc.stop();
        } catch {
          // ignore
        }
        try {
          osc.disconnect();
        } catch {
          // ignore
        }
      });
      nodesToDisconnect.forEach((n) => {
        try {
          n.disconnect();
        } catch {
          // ignore
        }
      });
    },
  };
}

export interface LiveVoiceFilterProcessor {
  outputStream: MediaStream;
  analyser: AnalyserNode;
  updateEffect: (preset: VoiceFilterId, pitchSemitones?: number) => void;
  setMonitorEnabled: (enabled: boolean) => void;
  dispose: () => void;
}

export function createLiveVoiceFilterProcessor(
  inputStream: MediaStream,
  initialPreset: VoiceFilterId = 'normal',
  initialPitchSemitones?: number
): LiveVoiceFilterProcessor {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const source = ctx.createMediaStreamSource(inputStream);
  const inputBus = ctx.createGain();
  inputBus.gain.value = 1;

  const filterOutBus = ctx.createGain();
  filterOutBus.gain.value = 1;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 18;
  compressor.ratio.value = 5;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.15;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 64;

  const dest = ctx.createMediaStreamDestination();
  const monitorGain = ctx.createGain();
  monitorGain.gain.value = 0;

  source.connect(inputBus);
  filterOutBus.connect(compressor);
  compressor.connect(analyser);
  compressor.connect(dest);
  compressor.connect(monitorGain);
  monitorGain.connect(ctx.destination);

  let activeChain: ActiveDspCleanup | null = null;
  let disposed = false;

  function applyEffect(preset: VoiceFilterId, customSemitones?: number) {
    if (disposed) return;
    if (activeChain) {
      activeChain.dispose();
      activeChain = null;
    }
    try {
      inputBus.disconnect();
    } catch {
      // ignore
    }
    const semitones =
      customSemitones !== undefined
        ? customSemitones
        : getVoiceFilterPreset(preset).defaultSemitones;
    activeChain = wireVoiceFilterSubgraph(ctx, inputBus, filterOutBus, preset, semitones);
  }

  applyEffect(initialPreset, initialPitchSemitones);

  return {
    outputStream: dest.stream,
    analyser,
    updateEffect: (preset, pitchSemitones) => applyEffect(preset, pitchSemitones),
    setMonitorEnabled: (enabled) => {
      if (disposed) return;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      monitorGain.gain.setTargetAtTime(enabled ? 0.8 : 0, ctx.currentTime, 0.02);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      activeChain?.dispose();
      activeChain = null;
      for (const n of [source, inputBus, filterOutBus, compressor, analyser, monitorGain]) {
        try {
          n.disconnect();
        } catch {
          // ignore
        }
      }
      dest.stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => {});
    },
  };
}

function encodeWavFromAudioBuffer(buffer: AudioBuffer): Uint8Array {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numSamples = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numSamples * blockAlign;
  const wav = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wav);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  const channels = Array.from({ length: numChannels }, (_, c) => buffer.getChannelData(c));
  for (let i = 0; i < numSamples; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Uint8Array(wav);
}

/**
 * Offline render helper so users can switch or fine-tune pitch & filter presets
 * on a stopped voice note preview before sending, producing a crisp WAV file.
 */
export async function renderFilteredAudioBytes(
  rawBytes: Uint8Array,
  preset: VoiceFilterId,
  pitchSemitones?: number
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const semitones =
    pitchSemitones !== undefined
      ? pitchSemitones
      : getVoiceFilterPreset(preset).defaultSemitones;

  if (preset === 'normal' && Math.abs(semitones) < 0.25) {
    throw new Error('NO_EFFECT');
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();
  try {
    const copy = rawBytes.slice().buffer;
    const decoded = await decodeCtx.decodeAudioData(copy);
    // Add 0.45s tail for echo/reverb effects so echo tails don't clip abruptly
    const extraSec = preset === 'echo_cave' ? 0.55 : 0.08;
    const totalLength = decoded.length + Math.round(decoded.sampleRate * extraSec);
    const offline = new OfflineAudioContext(
      Math.min(2, decoded.numberOfChannels),
      totalLength,
      decoded.sampleRate
    );

    const src = offline.createBufferSource();
    src.buffer = decoded;

    const compressor = offline.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.ratio.value = 5;

    const cleanup = wireVoiceFilterSubgraph(offline, src, compressor, preset, semitones);
    compressor.connect(offline.destination);
    src.start(0);

    const rendered = await offline.startRendering();
    cleanup.dispose();

    return {
      bytes: encodeWavFromAudioBuffer(rendered),
      mimeType: 'audio/wav',
    };
  } finally {
    void decodeCtx.close().catch(() => {});
  }
}
