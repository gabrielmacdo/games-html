/**
 * Catálogo extensível de instrumentos, afinações, calibração A4
 * e matemática musical do Afinador Multi-Instrumentos de Cordas.
 *
 * Para adicionar novos instrumentos no futuro, basta inserir um novo
 * registro no dicionário INSTRUMENTS mantendo a mesma assinatura.
 */

export const DEFAULT_A4 = 440.0;

export const STORAGE_KEY = 'afinador_prefs_v1';

export const A4_RANGE = Object.freeze({
  min: 432.0,
  max: 445.0,
  step: 0.5,
  default: DEFAULT_A4
});

export const LOOP_CONFIG = Object.freeze({
  defaultEnabled: false,
  defaultIntervalMs: 2200,
  minIntervalMs: 1500,
  maxIntervalMs: 3500,
  stepMs: 100
});

export const TUNING_TOLERANCES = Object.freeze({
  inTuneCents: 5.0,
  closeCents: 15.0,
  rmsThreshold: 0.012,
  fftSize: 4096
});

export const INSTRUMENTS = Object.freeze({
  guitar: {
    id: 'guitar',
    name: 'Violão / Guitarra',
    icon: '🎸',
    stringCount: 6,
    headstockLayout: '3+3', // Layouts suportados via CSS: '3+3', '4-inline', '2+2', '6-inline'
    freqRange: { min: 65, max: 1100 }, // Janela de busca do detector de pitch (Hz)
    timbreProfile: 'steel-nylon-pluck',
    defaultTuningId: 'standard',
    tunings: {
      standard: {
        id: 'standard',
        name: 'Padrão (Standard E)',
        // Ordenado da corda mais grave para a mais aguda
        strings: [
          { stringNumber: 6, note: 'E', octave: 2, midi: 40 },
          { stringNumber: 5, note: 'A', octave: 2, midi: 45 },
          { stringNumber: 4, note: 'D', octave: 3, midi: 50 },
          { stringNumber: 3, note: 'G', octave: 3, midi: 55 },
          { stringNumber: 2, note: 'B', octave: 3, midi: 59 },
          { stringNumber: 1, note: 'E', octave: 4, midi: 64 }
        ]
      },
      dropD: {
        id: 'dropD',
        name: 'Drop D',
        strings: [
          { stringNumber: 6, note: 'D', octave: 2, midi: 38 },
          { stringNumber: 5, note: 'A', octave: 2, midi: 45 },
          { stringNumber: 4, note: 'D', octave: 3, midi: 50 },
          { stringNumber: 3, note: 'G', octave: 3, midi: 55 },
          { stringNumber: 2, note: 'B', octave: 3, midi: 59 },
          { stringNumber: 1, note: 'E', octave: 4, midi: 64 }
        ]
      },
      halfStepDown: {
        id: 'halfStepDown',
        name: 'Meio Tom Abaixo (Eb)',
        strings: [
          { stringNumber: 6, note: 'D#', octave: 2, midi: 39 },
          { stringNumber: 5, note: 'G#', octave: 2, midi: 44 },
          { stringNumber: 4, note: 'C#', octave: 3, midi: 49 },
          { stringNumber: 3, note: 'F#', octave: 3, midi: 54 },
          { stringNumber: 2, note: 'A#', octave: 3, midi: 58 },
          { stringNumber: 1, note: 'D#', octave: 4, midi: 63 }
        ]
      },
      openG: {
        id: 'openG',
        name: 'Open G (Sol Aberto)',
        strings: [
          { stringNumber: 6, note: 'D', octave: 2, midi: 38 },
          { stringNumber: 5, note: 'G', octave: 2, midi: 43 },
          { stringNumber: 4, note: 'D', octave: 3, midi: 50 },
          { stringNumber: 3, note: 'G', octave: 3, midi: 55 },
          { stringNumber: 2, note: 'B', octave: 3, midi: 59 },
          { stringNumber: 1, note: 'D', octave: 4, midi: 62 }
        ]
      }
    }
  }
  /*
   * Roadmap futuro (mesma assinatura de objeto — basta descomentar e expandir):
   *
   * bass4: {
   *   id: 'bass4',
   *   name: 'Contrabaixo (4 cordas)',
   *   icon: '🎸',
   *   stringCount: 4,
   *   headstockLayout: '4-inline',
   *   freqRange: { min: 35, max: 400 },
   *   timbreProfile: 'bass-warm',
   *   defaultTuningId: 'standard',
   *   tunings: { ... }
   * },
   * ukulele: {
   *   id: 'ukulele',
   *   name: 'Ukulele (Soprano/Concert)',
   *   icon: '🪕',
   *   stringCount: 4,
   *   headstockLayout: '2+2',
   *   freqRange: { min: 180, max: 1200 },
   *   timbreProfile: 'ukulele-bright',
   *   defaultTuningId: 'standard',
   *   tunings: { ... }
   * },
   * cavaquinho: {
   *   id: 'cavaquinho',
   *   name: 'Cavaquinho',
   *   icon: '🪕',
   *   stringCount: 4,
   *   headstockLayout: '2+2',
   *   freqRange: { min: 220, max: 1400 },
   *   timbreProfile: 'ukulele-bright',
   *   defaultTuningId: 'standard',
   *   tunings: { ... }
   * }
   */
});

/**
 * Calcula a frequência alvo (Hz) a partir do número MIDI e referência A4.
 * Fórmula: f = A4 * 2^((m - 69) / 12)
 */
export function midiToFrequency(midi, a4 = DEFAULT_A4) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Calcula o desvio em cents entre a frequência detectada e a frequência alvo.
 * Fórmula: deltaC = 1200 * log2(f_detected / f_target)
 */
export function frequencyToCents(detectedFreq, targetFreq) {
  if (!detectedFreq || !targetFreq || detectedFreq <= 0 || targetFreq <= 0) {
    return 0;
  }
  return 1200 * Math.log2(detectedFreq / targetFreq);
}

/**
 * Classifica o desvio em cents segundo as tolerâncias visuais da especificação.
 */
export function evaluateTuningDeviation(cents) {
  const absCents = Math.abs(cents);
  if (absCents <= TUNING_TOLERANCES.inTuneCents) {
    return {
      status: 'IN_TUNE',
      direction: 'OK',
      message: 'AFINADO'
    };
  }
  const direction = cents < 0 ? 'UP' : 'DOWN';
  const message = cents < 0
    ? 'APERTAR / SUBIR TOM (♯)'
    : 'AFROUXAR / DESCER TOM (♭)';

  return {
    status: absCents <= TUNING_TOLERANCES.closeCents ? 'CLOSE' : 'OUT_OF_TUNE',
    direction,
    message
  };
}

/**
 * Garante que a calibração A4 permaneça dentro dos limites configurados.
 */
export function clampA4(value) {
  const num = Number(value);
  if (Number.isNaN(num)) return DEFAULT_A4;
  const clamped = Math.min(A4_RANGE.max, Math.max(A4_RANGE.min, num));
  return Math.round(clamped / A4_RANGE.step) * A4_RANGE.step;
}

/**
 * Retorna a lista de instrumentos disponíveis no catálogo.
 */
export function getInstrumentList() {
  return Object.values(INSTRUMENTS);
}

/**
 * Retorna um instrumento pelo ID (fallback para o primeiro cadastrado).
 */
export function getInstrument(instrumentId) {
  return INSTRUMENTS[instrumentId] || Object.values(INSTRUMENTS)[0];
}

/**
 * Retorna uma afinação específica de um instrumento.
 */
export function getTuning(instrumentId, tuningId) {
  const instrument = getInstrument(instrumentId);
  if (tuningId && instrument.tunings[tuningId]) {
    return instrument.tunings[tuningId];
  }
  return instrument.tunings[instrument.defaultTuningId] || Object.values(instrument.tunings)[0];
}

/**
 * Retorna as cordas da afinação ativa com frequência calculada e metadados prontos para UI/Áudio.
 * Mantém a ordem física da corda mais grave (índice 0) para a mais aguda (último índice).
 */
export function getResolvedStrings(instrumentId, tuningId, a4 = DEFAULT_A4) {
  const tuning = getTuning(instrumentId, tuningId);
  return tuning.strings.map((str, index) => ({
    ...str,
    index,
    label: `${str.note}${str.octave}`,
    frequency: midiToFrequency(str.midi, a4)
  }));
}

/**
 * Organiza as cordas nas colunas esquerda e direita do headstock conforme o layout do instrumento.
 *
 * Em um headstock físico visto de frente (pestana/nut embaixo, ponta em cima):
 * - '3+3' / '2+2': metade grave à esquerda (corda mais grave embaixo, mais próxima da pestana),
 *   metade aguda à direita (corda mais aguda embaixo, mais próxima da pestana).
 * - '4-inline' / '6-inline': todas à esquerda, com a mais grave embaixo e a mais aguda no topo.
 */
export function getHeadstockLayoutGroups(resolvedStrings, layout = '3+3') {
  const total = resolvedStrings.length;

  if (layout === '4-inline' || layout === '6-inline') {
    return {
      layout,
      left: [...resolvedStrings].reverse(),
      right: []
    };
  }

  const splitIndex = Math.ceil(total / 2);
  // Esquerda: graves invertidas para que a corda mais grave fique na base (mais perto da pestana)
  const left = resolvedStrings.slice(0, splitIndex).reverse();
  // Direita: agudas na ordem direta para que a corda mais aguda fique na base (mais perto da pestana)
  const right = resolvedStrings.slice(splitIndex);

  return {
    layout,
    left,
    right
  };
}

/**
 * Garante que o intervalo do loop permaneça dentro dos limites configurados.
 */
export function clampLoopInterval(value) {
  const num = Number(value);
  if (Number.isNaN(num)) return LOOP_CONFIG.defaultIntervalMs;
  const clamped = Math.min(LOOP_CONFIG.maxIntervalMs, Math.max(LOOP_CONFIG.minIntervalMs, num));
  return Math.round(clamped / LOOP_CONFIG.stepMs) * LOOP_CONFIG.stepMs;
}

/**
 * Carrega e valida preferências persistidas no localStorage (com fallback seguro).
 */
export function loadPreferences() {
  const defaultInstrument = getInstrument('guitar');
  const defaults = {
    mode: 'ear',
    instrumentId: defaultInstrument.id,
    tuningId: defaultInstrument.defaultTuningId,
    a4: DEFAULT_A4,
    loopEnabled: LOOP_CONFIG.defaultEnabled,
    loopIntervalMs: LOOP_CONFIG.defaultIntervalMs
  };

  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return defaults;
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;

    const instrument = getInstrument(parsed.instrumentId);
    const tuning = getTuning(instrument.id, parsed.tuningId);

    return {
      mode: parsed.mode === 'mic' ? 'mic' : 'ear',
      instrumentId: instrument.id,
      tuningId: tuning.id,
      a4: clampA4(parsed.a4),
      loopEnabled: Boolean(parsed.loopEnabled),
      loopIntervalMs: clampLoopInterval(parsed.loopIntervalMs)
    };
  } catch {
    return defaults;
  }
}

/**
 * Salva preferências no localStorage de forma resiliente (ignora falhas em modo privado/quota).
 */
export function savePreferences(prefs) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false;
    }
    const instrument = getInstrument(prefs.instrumentId);
    const tuning = getTuning(instrument.id, prefs.tuningId);

    const payload = {
      mode: prefs.mode === 'mic' ? 'mic' : 'ear',
      instrumentId: instrument.id,
      tuningId: tuning.id,
      a4: clampA4(prefs.a4),
      loopEnabled: Boolean(prefs.loopEnabled),
      loopIntervalMs: clampLoopInterval(prefs.loopIntervalMs)
    };

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}
