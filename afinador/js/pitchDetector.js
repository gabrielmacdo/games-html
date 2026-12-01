import { TUNING_TOLERANCES } from './config.js';

const VU_MIN_DB = -54;
const VU_MAX_DB = -6;

/**
 * Converte RMS linear em proporção visual [0..1] em escala logarítmica (dBFS),
 * garantindo leitura natural tanto de ruído baixo quanto de palhetadas fortes.
 */
export function rmsToMeterRatio(rms) {
  if (!rms || rms <= 0) return 0;
  const db = 20 * Math.log10(Math.max(rms, 1e-5));
  const ratio = (db - VU_MIN_DB) / (VU_MAX_DB - VU_MIN_DB);
  return Math.max(0, Math.min(1, ratio));
}

/**
 * Posição percentual exata da linha de corte do Noise Gate (rms = 0.012) na barra VU.
 */
export const GATE_MARKER_PERCENT = Number(
  (rmsToMeterRatio(TUNING_TOLERANCES.rmsThreshold) * 100).toFixed(1)
);

/**
 * Calcula a autocorrelação normalizada (NSDF) + interpolação parabólica
 * sobre um buffer PCM em ponto flutuante, limitada pela faixa de frequência do instrumento.
 *
 * Função pura exportada para facilitar manutenção e testes determinísticos.
 *
 * @param {Float32Array} buffer Amostras no domínio do tempo
 * @param {number} sampleRate Taxa de amostragem (Hz)
 * @param {{ min: number, max: number }} freqRange Janela dinâmica de busca do instrumento (Hz)
 * @param {{ rmsThreshold?: number, clarityThreshold?: number }} options Parâmetros de detecção
 * @returns {{ detected: boolean, frequency: number|null, rms: number, clarity: number }}
 */
export function detectPitchFromBuffer(
  buffer,
  sampleRate,
  freqRange = { min: 65, max: 1100 },
  options = {}
) {
  const rmsThreshold = options.rmsThreshold ?? TUNING_TOLERANCES.rmsThreshold;
  const clarityThreshold = options.clarityThreshold ?? 0.72;
  const n = buffer.length;

  // 1. Remove DC offset e calcula RMS para o Noise Gate
  let mean = 0;
  for (let i = 0; i < n; i++) {
    mean += buffer[i];
  }
  mean /= n;

  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const centered = buffer[i] - mean;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / n);

  if (rms < rmsThreshold) {
    return { detected: false, frequency: null, rms, clarity: 0 };
  }

  // 2. Define limites de lag (período em amostras) pela janela do instrumento
  const minFreq = Math.max(20, freqRange.min || 65);
  const maxFreq = Math.min(sampleRate / 4, freqRange.max || 1100);

  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(Math.floor(n * 0.65), Math.ceil(sampleRate / minFreq));

  if (maxLag <= minLag + 2) {
    return { detected: false, frequency: null, rms, clarity: 0 };
  }

  // Janela de correlação equilibrada para desempenho suave em 60fps no mobile e precisão nos graves
  const windowSize = Math.min(2048, n - maxLag);
  if (windowSize < 256) {
    return { detected: false, frequency: null, rms, clarity: 0 };
  }

  // Buffer auxiliar centrado (sem DC) reutilizado na correlação
  const x = new Float32Array(windowSize + maxLag);
  for (let i = 0; i < x.length; i++) {
    x[i] = buffer[i] - mean;
  }

  // 3. Autocorrelação Normalizada (NSDF): evita viés para harmônicos agudos ou sub-harmônicos
  //    nsdf(tau) = 2 * sum(x[i]*x[i+tau]) / sum(x[i]^2 + x[i+tau]^2)
  const nsdfLen = maxLag - minLag + 3; // margem de 1 amostra antes/depois para interpolação
  const nsdf = new Float32Array(nsdfLen);
  const startLag = Math.max(1, minLag - 1);
  const endLag = Math.min(n - windowSize - 1, maxLag + 1);

  for (let tau = startLag; tau <= endLag; tau++) {
    let acf = 0;
    let norm = 0;
    for (let i = 0; i < windowSize; i++) {
      const a = x[i];
      const b = x[i + tau];
      acf += a * b;
      norm += a * a + b * b;
    }
    nsdf[tau - startLag] = norm > 1e-12 ? (2 * acf) / norm : 0;
  }

  // 4. Coleta os picos máximos (key maxima) de cada lobo positivo
  //    Ignora um eventual lobo inicial já descendo desde o lag 0
  const keyMaxima = [];
  let inPositiveLobe = false;
  let passedFirstDip = nsdf[0] <= 0;
  let currentPeakLag = -1;
  let currentPeakVal = -Infinity;

  for (let tau = minLag; tau <= maxLag; tau++) {
    const val = nsdf[tau - startLag];

    if (!passedFirstDip) {
      if (val <= 0) {
        passedFirstDip = true;
      } else {
        // Ainda descendo do pico trivial em tau=0; aguarda cruzamento ou vale local
        const prev = nsdf[tau - 1 - startLag];
        if (val > prev && tau > minLag + 2) {
          passedFirstDip = true;
        } else {
          continue;
        }
      }
    }

    if (val > 0) {
      if (!inPositiveLobe) {
        inPositiveLobe = true;
        currentPeakLag = tau;
        currentPeakVal = val;
      } else if (val > currentPeakVal) {
        currentPeakLag = tau;
        currentPeakVal = val;
      }
    } else if (inPositiveLobe) {
      keyMaxima.push({ lag: currentPeakLag, value: currentPeakVal });
      inPositiveLobe = false;
      currentPeakLag = -1;
      currentPeakVal = -Infinity;
    }
  }

  if (inPositiveLobe && currentPeakLag !== -1) {
    keyMaxima.push({ lag: currentPeakLag, value: currentPeakVal });
  }

  if (keyMaxima.length === 0) {
    return { detected: false, frequency: null, rms, clarity: 0 };
  }

  // 5. Seleciona o primeiro pico forte (>= 88% do máximo global) para evitar erro de oitava
  let globalMax = 0;
  for (const peak of keyMaxima) {
    if (peak.value > globalMax) globalMax = peak.value;
  }

  if (globalMax < clarityThreshold) {
    return { detected: false, frequency: null, rms, clarity: globalMax };
  }

  const pickThreshold = globalMax * 0.88;
  const chosenPeak = keyMaxima.find((p) => p.value >= pickThreshold) || keyMaxima[0];

  // 6. Interpolação Parabólica para precisão sub-Hertz (< 0.5 cent)
  const peakIdx = chosenPeak.lag - startLag;
  let refinedLag = chosenPeak.lag;

  if (peakIdx > 0 && peakIdx < nsdf.length - 1) {
    const y1 = nsdf[peakIdx - 1];
    const y2 = nsdf[peakIdx];
    const y3 = nsdf[peakIdx + 1];
    const denom = 2 * (y1 - 2 * y2 + y3);

    if (Math.abs(denom) > 1e-12) {
      const delta = (y1 - y3) / denom;
      if (delta >= -0.5 && delta <= 0.5) {
        refinedLag += delta;
      }
    }
  }

  const frequency = sampleRate / refinedLag;
  if (!Number.isFinite(frequency) || frequency < minFreq || frequency > maxFreq) {
    return { detected: false, frequency: null, rms, clarity: chosenPeak.value };
  }

  return {
    detected: true,
    frequency,
    rms,
    clarity: chosenPeak.value
  };
}

/**
 * Mapeia erros da MediaDevices API para mensagens amigáveis em português.
 */
function formatMicError(err) {
  if (!window.isSecureContext) {
    return 'A captura de microfone exige conexão segura (HTTPS) ou localhost.';
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return 'Seu navegador não suporta captura de áudio via microfone (getUserMedia).';
  }

  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Permissão de microfone negada. Autorize o acesso nas configurações do navegador e tente novamente.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Nenhum microfone foi encontrado neste dispositivo.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Não foi possível acessar o microfone. Verifique se outro aplicativo já o está utilizando.';
  }
  if (name === 'OverconstrainedError') {
    return 'O microfone disponível não aceitou as configurações de captura solicitadas.';
  }
  return 'Não foi possível iniciar o microfone. Verifique as permissões e tente novamente.';
}

/**
 * Controlador de captura de microfone + detecção contínua de pitch em tempo real.
 */
export class PitchDetector {
  constructor({ onPitch = null, onSilence = null, onLevel = null, onStateChange = null, onError = null } = {}) {
    this.onPitch = onPitch;
    this.onSilence = onSilence;
    this.onLevel = onLevel;
    this.onStateChange = onStateChange;
    this.onError = onError;

    this.audioCtx = null;
    this.mediaStream = null;
    this.sourceNode = null;
    this.preFilter = null;
    this.analyser = null;
    this.timeDomainBuffer = null;

    this.rafId = null;
    this.running = false;
    this.freqRange = { min: 65, max: 1100 };

    // Pequeno buffer de mediana (3-5 leituras) para eliminar spikes de palhetada sem atraso perceptível
    this.recentFreqs = [];
    this.lastDetectedAt = 0;
    this.inSilenceState = true;
    this.smoothedLevel = 0;
  }

  /**
   * Atualiza dinamicamente a faixa de busca (Hz) ao trocar de instrumento.
   */
  setFreqRange(freqRange) {
    if (!freqRange) return;
    this.freqRange = {
      min: Number(freqRange.min) || 65,
      max: Number(freqRange.max) || 1100
    };
    if (this.preFilter && this.audioCtx) {
      const cutoff = Math.min(this.audioCtx.sampleRate * 0.4, Math.max(1400, this.freqRange.max * 1.6));
      this.preFilter.frequency.setValueAtTime(cutoff, this.audioCtx.currentTime);
    }
    this.recentFreqs = [];
  }

  /**
   * Solicita acesso ao microfone e inicia o loop de análise em tempo real.
   */
  async start(freqRange = null) {
    if (freqRange) {
      this.setFreqRange(freqRange);
    }

    if (this.running) return true;

    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg = formatMicError(null);
      this.emitError(msg);
      return false;
    }

    this.emitState('starting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('Web Audio API indisponível.');
      }

      const audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const sourceNode = audioCtx.createMediaStreamSource(stream);

      // Filtro passa-baixa suave acima dos harmônicos úteis reduz cliques de palheta e chiado ambiente
      const preFilter = audioCtx.createBiquadFilter();
      preFilter.type = 'lowpass';
      const cutoff = Math.min(audioCtx.sampleRate * 0.4, Math.max(1400, this.freqRange.max * 1.6));
      preFilter.frequency.setValueAtTime(cutoff, audioCtx.currentTime);
      preFilter.Q.setValueAtTime(0.7, audioCtx.currentTime);

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = TUNING_TOLERANCES.fftSize; // 4096 amostras
      analyser.smoothingTimeConstant = 0;

      sourceNode.connect(preFilter);
      preFilter.connect(analyser);

      this.mediaStream = stream;
      this.audioCtx = audioCtx;
      this.sourceNode = sourceNode;
      this.preFilter = preFilter;
      this.analyser = analyser;
      this.timeDomainBuffer = new Float32Array(analyser.fftSize);
      this.recentFreqs = [];
      this.lastDetectedAt = 0;
      this.inSilenceState = true;
      this.running = true;

      // Encerra limpamente caso o dispositivo de microfone seja desconectado fisicamente
      stream.getAudioTracks().forEach((track) => {
        track.addEventListener('ended', () => {
          if (this.running) {
            this.stop();
            this.emitError('O microfone foi desconectado ou interrompido pelo sistema.');
          }
        });
      });

      this.emitState('listening');
      this.loop();
      return true;
    } catch (err) {
      this.stop();
      this.emitError(formatMicError(err));
      return false;
    }
  }

  /**
   * Loop de análise sincronizado com requestAnimationFrame.
   */
  loop = () => {
    if (!this.running || !this.analyser || !this.audioCtx) return;

    this.analyser.getFloatTimeDomainData(this.timeDomainBuffer);
    const result = detectPitchFromBuffer(
      this.timeDomainBuffer,
      this.audioCtx.sampleRate,
      this.freqRange
    );

    // Atualiza nível VU suavizado (ataque rápido, decaimento fluido) em todos os frames
    const rawLevel = rmsToMeterRatio(result.rms);
    const smoothing = rawLevel > this.smoothedLevel ? 0.45 : 0.18;
    this.smoothedLevel += (rawLevel - this.smoothedLevel) * smoothing;

    if (typeof this.onLevel === 'function') {
      this.onLevel({
        rms: result.rms,
        level: this.smoothedLevel,
        aboveGate: result.rms >= TUNING_TOLERANCES.rmsThreshold
      });
    }

    const now = performance.now();

    if (result.detected && result.frequency) {
      const stabilizedFreq = this.stabilizeFrequency(result.frequency);
      this.lastDetectedAt = now;
      this.inSilenceState = false;

      if (typeof this.onPitch === 'function') {
        this.onPitch({
          frequency: stabilizedFreq,
          rawFrequency: result.frequency,
          rms: result.rms,
          clarity: result.clarity
        });
      }
    } else if (!this.inSilenceState && now - this.lastDetectedAt > 260) {
      // Pequeno hold (260ms) evita piscadas entre o ataque e o sustain da corda
      this.inSilenceState = true;
      this.recentFreqs = [];
      if (typeof this.onSilence === 'function') {
        this.onSilence({ rms: result.rms });
      }
    }

    this.rafId = window.requestAnimationFrame(this.loop);
  };

  /**
   * Aplica filtro de mediana em janela curta (3 frames) para rejeitar outliers de ataque.
   */
  stabilizeFrequency(freq) {
    if (this.recentFreqs.length > 0) {
      const prev = this.recentFreqs[this.recentFreqs.length - 1];
      const jumpRatio = Math.abs(freq - prev) / prev;
      // Se houve mudança real de nota (> ~5%), reinicia janela imediatamente para resposta rápida
      if (jumpRatio > 0.05) {
        this.recentFreqs = [freq];
        return freq;
      }
    }

    this.recentFreqs.push(freq);
    if (this.recentFreqs.length > 5) {
      this.recentFreqs.shift();
    }

    const sorted = [...this.recentFreqs].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }

  /**
   * Encerra o loop, desconecta nós Web Audio e para todas as tracks do microfone
   * para liberar o hardware e apagar o ícone de gravação do navegador.
   */
  stop() {
    const wasRunning = this.running;
    this.running = false;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.sourceNode) {
      try { this.sourceNode.disconnect(); } catch { /* ignore */ }
      this.sourceNode = null;
    }

    if (this.preFilter) {
      try { this.preFilter.disconnect(); } catch { /* ignore */ }
      this.preFilter = null;
    }

    if (this.analyser) {
      try { this.analyser.disconnect(); } catch { /* ignore */ }
      this.analyser = null;
    }

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => {
        try { track.stop(); } catch { /* ignore */ }
      });
      this.mediaStream = null;
    }

    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      if (ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
    }

    this.timeDomainBuffer = null;
    this.recentFreqs = [];
    this.inSilenceState = true;
    this.smoothedLevel = 0;

    if (typeof this.onLevel === 'function') {
      this.onLevel({ rms: 0, level: 0, aboveGate: false });
    }

    if (wasRunning) {
      this.emitState('idle');
    }
  }

  isRunning() {
    return this.running;
  }

  emitState(status) {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange(status);
    }
  }

  emitError(message) {
    if (typeof this.onError === 'function') {
      this.onError(message);
    }
  }
}
