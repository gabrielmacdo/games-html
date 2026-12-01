import { LOOP_CONFIG } from './config.js';

/**
 * Perfis de timbre adaptáveis por instrumento (extensível para Baixo, Ukulele, etc.).
 */
const TIMBRE_PROFILES = Object.freeze({
  'steel-nylon-pluck': {
    triangleGain: 0.72,
    sawGain: 0.36,
    filterStartMult: 6.0,
    filterEndMult: 1.5,
    filterSweepSec: 0.35,
    filterQ: 1.15,
    attackSec: 0.015,
    decaySec: 1.4,
    sustainRatio: 0.05,
    releaseSec: 0.2
  },
  'bass-warm': {
    triangleGain: 0.78,
    sawGain: 0.44,
    filterStartMult: 5.5,
    filterEndMult: 1.8,
    filterSweepSec: 0.32,
    filterQ: 1.0,
    attackSec: 0.018,
    decaySec: 1.5,
    sustainRatio: 0.06,
    releaseSec: 0.22
  },
  'ukulele-bright': {
    triangleGain: 0.65,
    sawGain: 0.32,
    filterStartMult: 6.5,
    filterEndMult: 1.6,
    filterSweepSec: 0.28,
    filterQ: 1.25,
    attackSec: 0.012,
    decaySec: 1.1,
    sustainRatio: 0.04,
    releaseSec: 0.18
  }
});

/**
 * Sintetizador acústico subtrativo (Web Audio API nativa) com suporte a Loop contínuo.
 */
export class AcousticSynth {
  constructor({ onPulse = null, onStateChange = null } = {}) {
    this.audioCtx = null;
    this.masterGain = null;
    this.compressor = null;

    this.onPulse = onPulse;
    this.onStateChange = onStateChange;

    this.activeVoices = new Set();
    this.loopTimerId = null;
    this.singleShotEndTimerId = null;

    this.loopIntervalMs = LOOP_CONFIG.defaultIntervalMs;
    this.looping = false;
    this.playing = false;
    this.activeMeta = null; // { stringNumber, frequency, timbreProfile, label }
  }

  /**
   * Inicializa ou retoma o AudioContext sob gesto do usuário.
   */
  async ensureContext() {
    if (!this.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('Web Audio API não suportada neste navegador.');
      }
      this.audioCtx = new AudioCtx();

      // Compressor suave para evitar clipping em trocas rápidas e melhorar audibilidade no celular
      this.compressor = this.audioCtx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-14, this.audioCtx.currentTime);
      this.compressor.knee.setValueAtTime(18, this.audioCtx.currentTime);
      this.compressor.ratio.setValueAtTime(4, this.audioCtx.currentTime);
      this.compressor.attack.setValueAtTime(0.005, this.audioCtx.currentTime);
      this.compressor.release.setValueAtTime(0.12, this.audioCtx.currentTime);

      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.setValueAtTime(0.85, this.audioCtx.currentTime);

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.audioCtx.destination);
    }

    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }

    return this.audioCtx;
  }

  /**
   * Dispara uma única palhetada acústica com síntese subtrativa harmônica.
   */
  async playOnce(frequency, meta = {}) {
    this.clearTimers();
    this.fadeOutActiveVoices(0.045);

    const ctx = await this.ensureContext();
    const timbreProfile = meta.timbreProfile || 'steel-nylon-pluck';

    this.looping = false;
    this.playing = true;
    this.activeMeta = { ...meta, frequency, timbreProfile };

    const totalDurationSec = this.triggerPluck(ctx, frequency, timbreProfile);
    this.emitPulse();
    this.emitState();

    this.singleShotEndTimerId = window.setTimeout(() => {
      if (!this.looping) {
        this.playing = false;
        this.singleShotEndTimerId = null;
        this.emitState();
      }
    }, Math.ceil(totalDurationSec * 1000));
  }

  /**
   * Inicia a repetição contínua (Loop) de uma nota no intervalo configurado.
   */
  async startLoop(frequency, meta = {}) {
    this.clearTimers();
    this.fadeOutActiveVoices(0.045);

    const ctx = await this.ensureContext();
    const timbreProfile = meta.timbreProfile || 'steel-nylon-pluck';

    this.looping = true;
    this.playing = true;
    this.activeMeta = { ...meta, frequency, timbreProfile };

    this.triggerPluck(ctx, frequency, timbreProfile);
    this.emitPulse();
    this.emitState();

    this.scheduleNextLoopTick();
  }

  /**
   * Agenda o próximo ciclo do loop de forma resiliente a alterações de intervalo ou A4.
   */
  scheduleNextLoopTick() {
    if (!this.looping || !this.activeMeta) return;

    this.loopTimerId = window.setTimeout(async () => {
      if (!this.looping || !this.activeMeta) return;

      try {
        const ctx = await this.ensureContext();
        // Faz fade curto na cauda anterior para manter cada ataque cristalino
        this.fadeOutActiveVoices(0.035);
        this.triggerPluck(ctx, this.activeMeta.frequency, this.activeMeta.timbreProfile);
        this.emitPulse();
      } catch {
        this.stop();
        return;
      }

      this.scheduleNextLoopTick();
    }, this.loopIntervalMs);
  }

  /**
   * Atualiza o intervalo de repetição do Loop (ms). Se estiver em loop, reprograma suavemente.
   */
  setLoopInterval(intervalMs) {
    const clamped = Math.min(
      LOOP_CONFIG.maxIntervalMs,
      Math.max(LOOP_CONFIG.minIntervalMs, Number(intervalMs) || LOOP_CONFIG.defaultIntervalMs)
    );
    this.loopIntervalMs = clamped;

    if (this.looping && this.loopTimerId !== null) {
      window.clearTimeout(this.loopTimerId);
      this.loopTimerId = null;
      this.scheduleNextLoopTick();
    }
  }

  /**
   * Atualiza a frequência alvo em tempo real (ex.: quando o usuário ajusta a calibração A4
   * enquanto uma nota está em loop).
   */
  updateActiveFrequency(newFrequency, metaPatch = {}) {
    if (!this.activeMeta) return;
    this.activeMeta = {
      ...this.activeMeta,
      ...metaPatch,
      frequency: newFrequency
    };
  }

  /**
   * Interrompe imediatamente qualquer loop e silencia todas as vozes ativas sem estalos.
   */
  stop() {
    this.clearTimers();
    this.fadeOutActiveVoices(0.05);

    const wasActive = this.playing || this.looping;
    this.playing = false;
    this.looping = false;

    if (wasActive) {
      this.emitState();
    }
  }

  /**
   * Sintetiza a palhetada:
   * - Oscilador triangle na fundamental f0
   * - Oscilador sawtooth atenuado (com reforço sutil de harmônicos em notas graves para celulares)
   * - Filtro lowpass (BiquadFilterNode) com varredura descendente 6*f0 -> 1.5*f0 em 350ms
   * - Envelope ADSR suave (attack 15ms, decay 1.4s, sustain 0.05, release 0.2s)
   */
  triggerPluck(ctx, frequency, profileName) {
    const profile = TIMBRE_PROFILES[profileName] || TIMBRE_PROFILES['steel-nylon-pluck'];
    const now = ctx.currentTime;
    const nyquist = ctx.sampleRate / 2;

    // Compensação psicoacústica leve: cordas graves (E2, D2, A2) recebem um pouco mais de ganho
    // e presença de harmônicos da sawtooth para soarem nítidas em alto-falantes pequenos.
    const isLowString = frequency < 130;
    const isMidString = frequency >= 130 && frequency < 220;
    const peakGain = isLowString ? 0.68 : (isMidString ? 0.56 : 0.46);
    const sawMix = isLowString ? profile.sawGain * 1.25 : profile.sawGain;

    const triOsc = ctx.createOscillator();
    triOsc.type = 'triangle';
    triOsc.frequency.setValueAtTime(frequency, now);

    const sawOsc = ctx.createOscillator();
    sawOsc.type = 'sawtooth';
    sawOsc.frequency.setValueAtTime(frequency, now);

    const triGain = ctx.createGain();
    triGain.gain.setValueAtTime(profile.triangleGain, now);

    const sawGain = ctx.createGain();
    sawGain.gain.setValueAtTime(sawMix, now);

    // Filtro passa-baixa com envelope de corte descendente (6*f0 -> 1.5*f0 em 350ms)
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.Q.setValueAtTime(profile.filterQ, now);

    const startCutoff = Math.min(Math.max(frequency * profile.filterStartMult, 280), nyquist * 0.45);
    // Para cordas muito graves (ex.: D2 = 73Hz, E2 = 82Hz), mantém o piso mínimo em 165Hz
    // para que o 2º harmônico permaneça audível em smartphones mantendo o timbre quente.
    const rawEndCutoff = frequency * profile.filterEndMult;
    const endCutoff = Math.min(Math.max(rawEndCutoff, isLowString ? 165 : rawEndCutoff), startCutoff * 0.9);

    lowpass.frequency.setValueAtTime(startCutoff, now);
    lowpass.frequency.exponentialRampToValueAtTime(endCutoff, now + profile.filterSweepSec);

    // Filtro passa-alta sutil em 38Hz para limpar DC offset / sub-rumble inútil
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.setValueAtTime(38, now);

    // Envelope ADSR
    const envGain = ctx.createGain();
    const attackEnd = now + profile.attackSec;
    const decayEnd = attackEnd + profile.decaySec;
    const releaseEnd = decayEnd + profile.releaseSec;
    const sustainLevel = Math.max(0.0001, peakGain * profile.sustainRatio);

    envGain.gain.setValueAtTime(0.0001, now);
    envGain.gain.linearRampToValueAtTime(peakGain, attackEnd);
    envGain.gain.exponentialRampToValueAtTime(sustainLevel, decayEnd);
    envGain.gain.linearRampToValueAtTime(0.0001, releaseEnd);

    // Roteamento do grafo de áudio
    triOsc.connect(triGain);
    sawOsc.connect(sawGain);

    triGain.connect(lowpass);
    sawGain.connect(lowpass);

    lowpass.connect(highpass);
    highpass.connect(envGain);
    envGain.connect(this.masterGain);

    const stopAt = releaseEnd + 0.04;
    triOsc.start(now);
    sawOsc.start(now);
    triOsc.stop(stopAt);
    sawOsc.stop(stopAt);

    const voice = {
      triOsc,
      sawOsc,
      envGain,
      stopped: false
    };

    this.activeVoices.add(voice);

    triOsc.onended = () => {
      voice.stopped = true;
      this.activeVoices.delete(voice);
      try {
        triOsc.disconnect();
        sawOsc.disconnect();
        triGain.disconnect();
        sawGain.disconnect();
        lowpass.disconnect();
        highpass.disconnect();
        envGain.disconnect();
      } catch {
        // Nós já desconectados
      }
    };

    return profile.attackSec + profile.decaySec + profile.releaseSec;
  }

  /**
   * Atenua rapidamente vozes em andamento para evitar cliques ao trocar de nota ou parar.
   */
  fadeOutActiveVoices(fadeSec = 0.045) {
    if (!this.audioCtx || this.activeVoices.size === 0) return;
    const now = this.audioCtx.currentTime;

    for (const voice of this.activeVoices) {
      if (voice.stopped) continue;
      voice.stopped = true;
      try {
        voice.envGain.gain.cancelScheduledValues(now);
        const currentVal = Math.max(0.0001, voice.envGain.gain.value);
        voice.envGain.gain.setValueAtTime(currentVal, now);
        voice.envGain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
        voice.triOsc.stop(now + fadeSec + 0.02);
        voice.sawOsc.stop(now + fadeSec + 0.02);
      } catch {
        // Oscilador já encerrado
      }
    }
    this.activeVoices.clear();
  }

  clearTimers() {
    if (this.loopTimerId !== null) {
      window.clearTimeout(this.loopTimerId);
      this.loopTimerId = null;
    }
    if (this.singleShotEndTimerId !== null) {
      window.clearTimeout(this.singleShotEndTimerId);
      this.singleShotEndTimerId = null;
    }
  }

  emitPulse() {
    if (typeof this.onPulse === 'function' && this.activeMeta) {
      this.onPulse({ ...this.activeMeta, looping: this.looping });
    }
  }

  emitState() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange({
        playing: this.playing,
        looping: this.looping,
        activeMeta: this.activeMeta ? { ...this.activeMeta } : null
      });
    }
  }

  isPlaying() {
    return this.playing;
  }

  isLooping() {
    return this.looping;
  }

  getActiveMeta() {
    return this.activeMeta ? { ...this.activeMeta } : null;
  }
}
