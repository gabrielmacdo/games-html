import {
  A4_RANGE,
  DEFAULT_A4,
  LOOP_CONFIG,
  clampA4,
  evaluateTuningDeviation,
  frequencyToCents,
  getHeadstockLayoutGroups,
  getInstrument,
  getInstrumentList,
  getResolvedStrings,
  getTuning,
  loadPreferences,
  savePreferences
} from './config.js';
import { AcousticSynth } from './synth.js';
import { GATE_MARKER_PERCENT, PitchDetector } from './pitchDetector.js';
import { TunerGauge } from './gauge.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Estado global da aplicação (Fases 1 e 2).
 */
const state = {
  mode: 'ear', // 'ear' | 'mic'
  instrumentId: 'guitar',
  tuningId: 'standard',
  a4: DEFAULT_A4,

  // Estado Modo 1 (Ouvido)
  selectedStringNumber: 6,
  loopEnabled: LOOP_CONFIG.defaultEnabled,
  loopIntervalMs: LOOP_CONFIG.defaultIntervalMs,
  isPlaying: false,
  isLooping: false,
  playingStringNumber: null,

  // Estado Modo 2 (Microfone)
  micState: 'idle', // 'idle' | 'starting' | 'listening'
  lockedStringNumber: null, // null = Modo Automático (Auto)
  micActiveStringNumber: null, // Corda detectada (Auto) ou travada (Manual)
  micTuneStatus: null, // 'IN_TUNE' | 'CLOSE' | 'OUT_OF_TUNE' | null
  micLastFreq: null,
  micLastCents: null,
  micError: null
};

/**
 * Cache de referências do DOM.
 */
const dom = {
  appShell: document.querySelector('.app-shell'),
  instrumentSelect: document.getElementById('instrument-select'),
  tuningSelect: document.getElementById('tuning-select'),
  tuningNotesStrip: document.getElementById('tuning-notes-strip'),
  stageHint: document.getElementById('stage-hint'),

  tabEar: document.getElementById('tab-ear'),
  tabMic: document.getElementById('tab-mic'),
  earControls: document.getElementById('ear-controls'),
  micControls: document.getElementById('mic-controls'),

  headstockContainer: document.getElementById('headstock-container'),
  pegColLeft: document.getElementById('peg-col-left'),
  pegColRight: document.getElementById('peg-col-right'),
  headstockStringsSvg: document.getElementById('headstock-strings-svg'),
  headstockModelLabel: document.getElementById('headstock-model-label'),

  // Modo Ouvido
  noteMonitor: document.getElementById('note-monitor'),
  monitorStringBadge: document.getElementById('monitor-string-badge'),
  monitorStatusText: document.getElementById('monitor-status-text'),
  monitorNote: document.getElementById('monitor-note'),
  monitorOctave: document.getElementById('monitor-octave'),
  monitorFreq: document.getElementById('monitor-freq'),
  playCurrentBtn: document.getElementById('play-current-btn'),
  playCurrentLabel: document.getElementById('play-current-label'),
  stopSoundBtn: document.getElementById('stop-sound-btn'),

  loopToggle: document.getElementById('loop-toggle'),
  loopIntervalGroup: document.getElementById('loop-interval-group'),
  loopIntervalSlider: document.getElementById('loop-interval-slider'),
  loopIntervalValue: document.getElementById('loop-interval-value'),

  // Modo Microfone
  micTunerCard: document.getElementById('mic-tuner-card'),
  micToggleBtn: document.getElementById('mic-toggle-btn'),
  micToggleLabel: document.getElementById('mic-toggle-label'),
  micLiveText: document.getElementById('mic-live-text'),
  micLockBar: document.getElementById('mic-lock-bar'),
  micLockIcon: document.getElementById('mic-lock-icon'),
  micLockBadge: document.getElementById('mic-lock-badge'),
  micUnlockBtn: document.getElementById('mic-unlock-btn'),
  micErrorBanner: document.getElementById('mic-error-banner'),
  tunerGaugeContainer: document.getElementById('tuner-gauge-container'),
  micNote: document.getElementById('mic-note'),
  micOctave: document.getElementById('mic-octave'),
  micStringLabel: document.getElementById('mic-string-label'),
  micCentsValue: document.getElementById('mic-cents-value'),
  micFreqDetected: document.getElementById('mic-freq-detected'),
  micFreqTarget: document.getElementById('mic-freq-target'),
  micDirectionPill: document.getElementById('mic-direction-pill'),
  micVuMeter: document.getElementById('mic-vu-meter'),
  micVuStatus: document.getElementById('mic-vu-status'),
  micVuTrack: document.getElementById('mic-vu-track'),
  micVuFill: document.getElementById('mic-vu-fill'),
  micVuGate: document.getElementById('mic-vu-gate'),

  // Calibração A4
  a4Slider: document.getElementById('a4-slider'),
  a4Value: document.getElementById('a4-value'),
  a4DecBtn: document.getElementById('a4-dec-btn'),
  a4IncBtn: document.getElementById('a4-inc-btn'),
  a4ResetBtn: document.getElementById('a4-reset-btn')
};

const synth = new AcousticSynth({
  onPulse: handleSynthPulse,
  onStateChange: handleSynthStateChange
});

const pitchDetector = new PitchDetector({
  onPitch: handlePitchDetected,
  onSilence: handleMicSilence,
  onLevel: handleMicLevel,
  onStateChange: handleMicStateChange,
  onError: handleMicError
});

const gauge = new TunerGauge(dom.tunerGaugeContainer);

let pulseCleanupTimer = null;

/**
 * Retorna a lista atual de cordas já com as frequências calculadas para o A4 atual.
 */
function getCurrentStrings() {
  return getResolvedStrings(state.instrumentId, state.tuningId, state.a4);
}

/**
 * Retorna o objeto da corda selecionada atualmente (Modo Ouvido).
 */
function getSelectedString() {
  const strings = getCurrentStrings();
  return strings.find((s) => s.stringNumber === state.selectedStringNumber) || strings[0];
}

/**
 * Retorna a corda travada atualmente (Modo Microfone), ou null se em Modo Automático.
 */
function getLockedString() {
  if (state.lockedStringNumber === null) return null;
  const strings = getCurrentStrings();
  return strings.find((s) => s.stringNumber === state.lockedStringNumber) || null;
}

/**
 * Encontra a corda da afinação ativa mais próxima em cents da frequência captada.
 */
function findClosestString(detectedFreq, resolvedStrings) {
  let closest = resolvedStrings[0];
  let minAbsCents = Infinity;

  for (const str of resolvedStrings) {
    const absCents = Math.abs(frequencyToCents(detectedFreq, str.frequency));
    if (absCents < minAbsCents) {
      minAbsCents = absCents;
      closest = str;
    }
  }

  return closest;
}

/**
 * Popula o seletor de instrumentos no cabeçalho diretamente do catálogo INSTRUMENTS.
 */
function renderInstrumentSelector() {
  const instruments = getInstrumentList();
  dom.instrumentSelect.innerHTML = '';

  for (const inst of instruments) {
    const option = document.createElement('option');
    option.value = inst.id;
    option.textContent = `${inst.icon} ${inst.name} (${inst.stringCount} cordas)`;
    option.selected = inst.id === state.instrumentId;
    dom.instrumentSelect.appendChild(option);
  }
}

/**
 * Popula o seletor de afinações disponíveis para o instrumento ativo.
 */
function renderTuningSelector() {
  const instrument = getInstrument(state.instrumentId);
  const tunings = Object.values(instrument.tunings);
  dom.tuningSelect.innerHTML = '';

  for (const tuning of tunings) {
    const option = document.createElement('option');
    option.value = tuning.id;
    option.textContent = tuning.name;
    option.selected = tuning.id === state.tuningId;
    dom.tuningSelect.appendChild(option);
  }
}

/**
 * Renderiza a faixa resumida com as notas da afinação ativa (ex.: E · A · D · G · B · E).
 */
function renderTuningNotesStrip() {
  const strings = getCurrentStrings();
  dom.tuningNotesStrip.innerHTML = '';

  strings.forEach((str, idx) => {
    const chip = document.createElement('span');
    chip.className = 'note-chip';
    chip.textContent = str.note;
    dom.tuningNotesStrip.appendChild(chip);

    if (idx < strings.length - 1) {
      const sep = document.createElement('span');
      sep.className = 'note-sep';
      sep.textContent = '·';
      dom.tuningNotesStrip.appendChild(sep);
    }
  });
}

/**
 * Atualiza a dica contextual abaixo do headstock conforme o modo ativo.
 */
function renderStageHint() {
  if (state.mode === 'ear') {
    dom.stageHint.innerHTML =
      'Toque em uma tarraxa ou use as teclas <kbd>1</kbd>–<kbd>6</kbd> para ouvir a corda · <kbd>Espaço</kbd> para silenciar';
  } else {
    dom.stageHint.innerHTML =
      'Modo Auto detecta a corda automaticamente · Clique em uma tarraxa ou pressione <kbd>1</kbd>–<kbd>6</kbd> para travar o alvo';
  }
}

/**
 * Cria o elemento de botão de uma tarraxa (peg).
 */
function createPegButton(str) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'peg-btn';
  btn.dataset.stringNumber = String(str.stringNumber);
  btn.setAttribute(
    'aria-label',
    `Corda ${str.stringNumber}, nota ${str.note}${str.octave}, ${str.frequency.toFixed(1)} Hz`
  );

  btn.innerHTML = `
    <span class="peg-lock-pip" aria-hidden="true">🔒</span>
    <span class="peg-note-group">
      <span class="peg-note">${str.note}</span>
      <span class="peg-octave">${str.octave}</span>
    </span>
    <span class="peg-meta">
      <span class="peg-string-num">${str.stringNumber}ª</span>
      <span class="peg-freq">${str.frequency.toFixed(1)} Hz</span>
    </span>
  `;

  btn.addEventListener('click', () => handlePegClick(str.stringNumber));
  return btn;
}

/**
 * Desenha dinamicamente no SVG as cordas da pestana (nut) até os pinos das tarraxas,
 * adaptando-se automaticamente ao número de cordas e ao layout do headstock.
 */
function renderHeadstockStringsSvg(resolvedStrings, layoutGroups) {
  const svg = dom.headstockStringsSvg;
  svg.innerHTML = '';

  const total = resolvedStrings.length;
  const viewW = 140;
  const viewH = 280;
  const nutY = viewH - 8;
  const nutLeftX = 24;
  const nutRightX = viewW - 24;
  const nutSpan = total > 1 ? (nutRightX - nutLeftX) / (total - 1) : 0;

  const postPositions = new Map();

  const mapColumnPosts = (colStrings, postX) => {
    const count = colStrings.length;
    if (count === 0) return;
    const topPad = 48;
    const bottomPad = 56;
    const usableH = viewH - topPad - bottomPad;

    colStrings.forEach((str, rowIdx) => {
      const ratio = count === 1 ? 0.5 : (rowIdx + 0.5) / count;
      const postY = topPad + ratio * usableH;
      postPositions.set(str.stringNumber, { x: postX, y: postY });
    });
  };

  if (layoutGroups.layout === '4-inline' || layoutGroups.layout === '6-inline') {
    mapColumnPosts(layoutGroups.left, 34);
  } else {
    mapColumnPosts(layoutGroups.left, 32);
    mapColumnPosts(layoutGroups.right, viewW - 32);
  }

  resolvedStrings.forEach((str, idx) => {
    const nutX = total === 1 ? viewW / 2 : nutLeftX + idx * nutSpan;
    const post = postPositions.get(str.stringNumber);
    if (!post) return;

    const thickness = total > 1 ? 2.6 - (idx / (total - 1)) * 1.4 : 2.0;

    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', nutX.toFixed(1));
    line.setAttribute('y1', nutY.toFixed(1));
    line.setAttribute('x2', post.x.toFixed(1));
    line.setAttribute('y2', post.y.toFixed(1));
    line.setAttribute('stroke-width', thickness.toFixed(2));
    line.setAttribute('class', 'string-line');
    line.dataset.stringNumber = String(str.stringNumber);
    svg.appendChild(line);

    const postGroup = document.createElementNS(SVG_NS, 'g');
    postGroup.setAttribute('class', 'tuner-post');
    postGroup.dataset.stringNumber = String(str.stringNumber);

    const outer = document.createElementNS(SVG_NS, 'circle');
    outer.setAttribute('cx', post.x.toFixed(1));
    outer.setAttribute('cy', post.y.toFixed(1));
    outer.setAttribute('r', '7');
    outer.setAttribute('class', 'tuner-post-outer');

    const inner = document.createElementNS(SVG_NS, 'circle');
    inner.setAttribute('cx', post.x.toFixed(1));
    inner.setAttribute('cy', post.y.toFixed(1));
    inner.setAttribute('r', '3.1');
    inner.setAttribute('class', 'tuner-post-inner');

    postGroup.appendChild(outer);
    postGroup.appendChild(inner);
    svg.appendChild(postGroup);
  });
}

/**
 * Renderiza todo o Headstock Dinâmico a partir do instrumento e afinação ativos.
 */
function renderHeadstock() {
  const instrument = getInstrument(state.instrumentId);
  const resolvedStrings = getCurrentStrings();
  const layoutGroups = getHeadstockLayoutGroups(resolvedStrings, instrument.headstockLayout);

  dom.headstockContainer.dataset.layout = layoutGroups.layout;
  dom.headstockModelLabel.textContent = instrument.id.toUpperCase();

  dom.pegColLeft.innerHTML = '';
  dom.pegColRight.innerHTML = '';

  layoutGroups.left.forEach((str) => {
    dom.pegColLeft.appendChild(createPegButton(str));
  });

  layoutGroups.right.forEach((str) => {
    dom.pegColRight.appendChild(createPegButton(str));
  });

  renderHeadstockStringsSvg(resolvedStrings, layoutGroups);
  syncHeadstockVisuals();
}

/**
 * Atualiza apenas as frequências exibidas nas tarraxas ao ajustar A4.
 */
function updatePegFrequenciesInPlace() {
  const strings = getCurrentStrings();
  for (const str of strings) {
    const peg = dom.headstockContainer.querySelector(`.peg-btn[data-string-number="${str.stringNumber}"]`);
    if (!peg) continue;

    const freqEl = peg.querySelector('.peg-freq');
    if (freqEl) {
      freqEl.textContent = `${str.frequency.toFixed(1)} Hz`;
    }
    peg.setAttribute(
      'aria-label',
      `Corda ${str.stringNumber}, nota ${str.note}${str.octave}, ${str.frequency.toFixed(1)} Hz`
    );
  }
}

/**
 * Atualiza o Monitor da Nota Ativa e os botões do Modo Ouvido.
 */
function renderNoteMonitor() {
  const selected = getSelectedString();
  if (!selected) return;

  dom.monitorStringBadge.textContent = `${selected.stringNumber}ª Corda`;
  dom.monitorNote.textContent = selected.note;
  dom.monitorOctave.textContent = String(selected.octave);
  dom.monitorFreq.textContent = selected.frequency.toFixed(2);

  let monitorState = 'idle';
  let statusText = 'Pronto';

  if (state.isLooping) {
    monitorState = 'looping';
    statusText = `Loop (${(state.loopIntervalMs / 1000).toFixed(1)}s)`;
  } else if (state.isPlaying) {
    monitorState = 'playing';
    statusText = 'Tocando';
  }

  dom.noteMonitor.dataset.state = monitorState;
  dom.monitorStatusText.textContent = statusText;
  dom.stopSoundBtn.disabled = !state.isPlaying && !state.isLooping;

  if (state.loopEnabled) {
    dom.playCurrentLabel.textContent = state.isLooping ? 'Reiniciar Loop' : 'Iniciar Loop';
  } else {
    dom.playCurrentLabel.textContent = 'Tocar Nota';
  }
}

/**
 * Atualiza o painel do Modo Microfone (botão, barra Auto/Travada, erro, telemetria e direção).
 */
function renderMicPanel() {
  dom.micTunerCard.dataset.micState = state.micState;

  // Botão Ativar / Parar Microfone
  const isListening = state.micState === 'listening';
  const isStarting = state.micState === 'starting';

  dom.micToggleBtn.disabled = isStarting;
  dom.micToggleBtn.classList.toggle('btn-danger', isListening);
  dom.micToggleBtn.classList.toggle('btn-primary', !isListening);
  dom.micToggleLabel.textContent = isStarting
    ? 'Conectando...'
    : (isListening ? 'Parar Microfone' : 'Ativar Microfone');

  dom.micLiveText.textContent = isStarting
    ? 'Conectando'
    : (isListening ? 'Ouvindo' : 'Inativo');

  // Barra Auto vs. Corda Travada
  const lockedStr = getLockedString();
  const isLocked = lockedStr !== null;
  dom.micLockBar.dataset.locked = String(isLocked);
  dom.micLockIcon.textContent = isLocked ? '🔒' : '⚡';
  dom.micLockBadge.textContent = isLocked
    ? `Corda Travada: ${lockedStr.note}${lockedStr.octave} (${lockedStr.stringNumber}ª)`
    : 'Modo Automático (Auto)';
  dom.micUnlockBtn.hidden = !isLocked;

  // Banner de Erro Amigável
  if (state.micError) {
    dom.micErrorBanner.textContent = state.micError;
    dom.micErrorBanner.hidden = false;
  } else {
    dom.micErrorBanner.hidden = true;
    dom.micErrorBanner.textContent = '';
  }

  // Telemetria e Indicador Direcional
  const hasReading = isListening && state.micLastFreq !== null && state.micActiveStringNumber !== null;
  const strings = getCurrentStrings();
  const displayStr = hasReading
    ? strings.find((s) => s.stringNumber === state.micActiveStringNumber)
    : lockedStr;

  if (hasReading && displayStr) {
    const cents = state.micLastCents;
    const evalResult = evaluateTuningDeviation(cents);
    const statusKey = evalResult.status.toLowerCase();

    dom.micTunerCard.dataset.tuneStatus = statusKey;
    dom.micNote.textContent = displayStr.note;
    dom.micOctave.textContent = String(displayStr.octave);
    dom.micStringLabel.textContent = `${displayStr.stringNumber}ª Corda${isLocked ? ' · Travada' : ' · Auto'}`;

    const roundedCents = Math.round(cents);
    const signedCents = roundedCents > 0 ? `+${roundedCents}` : String(roundedCents);
    dom.micCentsValue.textContent = `${signedCents} cents`;
    dom.micFreqDetected.textContent = `${state.micLastFreq.toFixed(1)} Hz`;
    dom.micFreqTarget.textContent = `Alvo ${displayStr.frequency.toFixed(1)} Hz`;

    dom.micDirectionPill.dataset.status = statusKey;
    if (evalResult.direction === 'OK') {
      dom.micDirectionPill.textContent = '✓ AFINADO';
    } else if (evalResult.direction === 'UP') {
      dom.micDirectionPill.textContent = '◀ APERTAR / SUBIR TOM (♯)';
    } else {
      dom.micDirectionPill.textContent = 'AFROUXAR / DESCER TOM (♭) ▶';
    }
  } else {
    dom.micTunerCard.dataset.tuneStatus = 'idle';
    dom.micDirectionPill.dataset.status = 'idle';

    if (displayStr) {
      dom.micNote.textContent = displayStr.note;
      dom.micOctave.textContent = String(displayStr.octave);
      dom.micStringLabel.textContent = `${displayStr.stringNumber}ª Corda · Alvo travado`;
      dom.micFreqDetected.textContent = '— Hz';
      dom.micFreqTarget.textContent = `Alvo ${displayStr.frequency.toFixed(1)} Hz`;
    } else {
      dom.micNote.textContent = '—';
      dom.micOctave.textContent = '';
      dom.micStringLabel.textContent = isListening ? 'Aguardando som' : 'Microfone desligado';
      dom.micFreqDetected.textContent = '— Hz';
      dom.micFreqTarget.textContent = 'Alvo — Hz';
    }

    dom.micCentsValue.textContent = '0 cents';
    dom.micDirectionPill.textContent = isListening
      ? (isLocked ? `Toque a ${lockedStr.stringNumber}ª corda (${lockedStr.note}${lockedStr.octave})` : 'Toque qualquer corda do instrumento')
      : 'Ative o microfone e toque uma corda';
  }
}

/**
 * Sincroniza estados visuais do Headstock (Ouvido e Microfone).
 */
function syncHeadstockVisuals() {
  const pegs = dom.headstockContainer.querySelectorAll('.peg-btn');
  const lines = dom.headstockStringsSvg.querySelectorAll('.string-line');
  const posts = dom.headstockStringsSvg.querySelectorAll('.tuner-post');

  if (state.mode === 'ear') {
    pegs.forEach((peg) => {
      const num = Number(peg.dataset.stringNumber);
      const isSelected = num === state.selectedStringNumber;
      const isPlayingThis = state.isPlaying && num === state.playingStringNumber;
      const isLoopingThis = state.isLooping && num === state.playingStringNumber;

      peg.classList.toggle('is-selected', isSelected);
      peg.classList.toggle('is-playing', isPlayingThis);
      peg.classList.toggle('is-looping', isLoopingThis);
      peg.classList.remove('is-locked');
      delete peg.dataset.tuneStatus;
      peg.setAttribute('aria-pressed', String(isPlayingThis || isLoopingThis));
    });

    lines.forEach((line) => {
      const num = Number(line.dataset.stringNumber);
      line.classList.toggle('is-selected', num === state.selectedStringNumber);
      delete line.dataset.tuneStatus;
    });

    posts.forEach((post) => {
      const num = Number(post.dataset.stringNumber);
      const isActive = num === state.selectedStringNumber || (state.isPlaying && num === state.playingStringNumber);
      post.classList.toggle('is-active', isActive);
      delete post.dataset.tuneStatus;
    });

    renderNoteMonitor();
    return;
  }

  // Modo Microfone: destaca corda travada e/ou status em tempo real da corda detectada
  const statusKey = state.micTuneStatus ? state.micTuneStatus.toLowerCase() : null;

  pegs.forEach((peg) => {
    const num = Number(peg.dataset.stringNumber);
    const isLocked = num === state.lockedStringNumber;
    const isActiveDetected = state.micState === 'listening' && num === state.micActiveStringNumber && statusKey !== null;

    peg.classList.remove('is-selected', 'is-playing', 'is-looping');
    peg.classList.toggle('is-locked', isLocked);

    if (isActiveDetected) {
      peg.dataset.tuneStatus = statusKey;
    } else {
      delete peg.dataset.tuneStatus;
    }

    peg.setAttribute('aria-pressed', String(isLocked));
  });

  lines.forEach((line) => {
    const num = Number(line.dataset.stringNumber);
    const isLocked = num === state.lockedStringNumber;
    const isActiveDetected = state.micState === 'listening' && num === state.micActiveStringNumber && statusKey !== null;

    line.classList.toggle('is-selected', isLocked && !isActiveDetected);
    if (isActiveDetected) {
      line.dataset.tuneStatus = statusKey;
    } else {
      delete line.dataset.tuneStatus;
    }
  });

  posts.forEach((post) => {
    const num = Number(post.dataset.stringNumber);
    const isLocked = num === state.lockedStringNumber;
    const isActiveDetected = state.micState === 'listening' && num === state.micActiveStringNumber && statusKey !== null;

    post.classList.toggle('is-active', isLocked || isActiveDetected);
    if (isActiveDetected) {
      post.dataset.tuneStatus = statusKey;
    } else {
      delete post.dataset.tuneStatus;
    }
  });

  renderMicPanel();
}

/**
 * Atualiza controles de calibração A4.
 */
function renderA4Controls() {
  dom.a4Slider.value = String(state.a4);
  dom.a4Value.textContent = `${state.a4.toFixed(1)} Hz`;
  dom.a4ResetBtn.hidden = Math.abs(state.a4 - DEFAULT_A4) < 0.01;
}

/**
 * Atualiza controles do modo Loop.
 */
function renderLoopControls() {
  dom.loopToggle.checked = state.loopEnabled;
  dom.loopIntervalSlider.value = String(state.loopIntervalMs);
  dom.loopIntervalValue.textContent = `${(state.loopIntervalMs / 1000).toFixed(1)}s`;
  dom.loopIntervalGroup.classList.toggle('is-muted', !state.loopEnabled);
}

/**
 * Dispara o som (palhetada única ou loop contínuo) para a corda informada (Modo Ouvido).
 */
async function triggerStringSound(stringNumber) {
  const instrument = getInstrument(state.instrumentId);
  const strings = getCurrentStrings();
  const target = strings.find((s) => s.stringNumber === stringNumber);
  if (!target) return;

  state.selectedStringNumber = target.stringNumber;
  syncHeadstockVisuals();

  const meta = {
    stringNumber: target.stringNumber,
    label: target.label,
    timbreProfile: instrument.timbreProfile
  };

  try {
    if (state.loopEnabled) {
      await synth.startLoop(target.frequency, meta);
    } else {
      await synth.playOnce(target.frequency, meta);
    }
  } catch (err) {
    console.error('Erro ao inicializar sintetizador Web Audio:', err);
  }
}

/**
 * Clique em uma tarraxa do headstock:
 * - No Modo Ouvido: toca/inicia loop ou interrompe se clicar novamente na mesma corda em loop.
 * - No Modo Microfone: trava o alvo naquela corda (clicar na mesma corda já travada volta para Auto).
 */
function handlePegClick(stringNumber) {
  if (state.mode === 'ear') {
    if (state.isLooping && state.playingStringNumber === stringNumber) {
      synth.stop();
      return;
    }
    triggerStringSound(stringNumber);
    return;
  }

  // Modo Microfone: alterna trava manual da corda
  if (state.lockedStringNumber === stringNumber) {
    unlockMicString();
  } else {
    lockMicString(stringNumber);
  }
}

/**
 * Trava o alvo de detecção do microfone em uma corda específica.
 */
function lockMicString(stringNumber) {
  state.lockedStringNumber = stringNumber;
  if (state.micLastFreq !== null && state.micState === 'listening') {
    evaluateAndDisplayMicPitch(state.micLastFreq);
  } else {
    state.micActiveStringNumber = stringNumber;
    state.micTuneStatus = null;
    syncHeadstockVisuals();
  }
}

/**
 * Remove a trava manual e retorna ao Modo Automático (Auto).
 */
function unlockMicString() {
  state.lockedStringNumber = null;
  if (state.micLastFreq !== null && state.micState === 'listening') {
    evaluateAndDisplayMicPitch(state.micLastFreq);
  } else {
    state.micActiveStringNumber = null;
    state.micTuneStatus = null;
    syncHeadstockVisuals();
  }
}

/**
 * Inicia a captura do microfone usando a faixa de frequência do instrumento ativo.
 */
async function startMicrophone() {
  state.micError = null;
  const instrument = getInstrument(state.instrumentId);
  await pitchDetector.start(instrument.freqRange);
}

/**
 * Encerra o microfone com liberação garantida do MediaStreamTrack e reseta o medidor.
 */
function stopMicrophone() {
  pitchDetector.stop();
  state.micState = 'idle';
  state.micLastFreq = null;
  state.micLastCents = null;
  state.micTuneStatus = null;
  state.micActiveStringNumber = state.lockedStringNumber;
  gauge.setIdle();
  syncHeadstockVisuals();
}

/**
 * Avalia a frequência detectada contra a corda travada (Manual) ou mais próxima (Auto)
 * e atualiza o Gauge, a telemetria e o Headstock.
 */
function evaluateAndDisplayMicPitch(detectedFreq) {
  const strings = getCurrentStrings();
  const targetString = getLockedString() || findClosestString(detectedFreq, strings);
  if (!targetString) return;

  const cents = frequencyToCents(detectedFreq, targetString.frequency);
  const evaluation = evaluateTuningDeviation(cents);

  state.micLastFreq = detectedFreq;
  state.micLastCents = cents;
  state.micActiveStringNumber = targetString.stringNumber;
  state.micTuneStatus = evaluation.status;

  gauge.setTarget(cents, evaluation.status);
  syncHeadstockVisuals();
}

/**
 * Callbacks do PitchDetector (Modo Microfone).
 */
function handlePitchDetected({ frequency }) {
  if (state.mode !== 'mic' || state.micState !== 'listening') return;
  evaluateAndDisplayMicPitch(frequency);
}

function handleMicSilence() {
  if (state.mode !== 'mic') return;
  state.micLastFreq = null;
  state.micLastCents = null;
  state.micTuneStatus = null;
  state.micActiveStringNumber = state.lockedStringNumber;
  gauge.setIdle();
  syncHeadstockVisuals();
}

/**
 * Atualiza a barra discreta de nível de entrada (VU Meter) em tempo real.
 */
function handleMicLevel({ level, aboveGate }) {
  const clamped = Math.max(0, Math.min(1, Number(level) || 0));
  const percent = Math.round(clamped * 100);

  dom.micVuFill.style.transform = `scaleX(${clamped.toFixed(4)})`;
  dom.micVuTrack.setAttribute('aria-valuenow', String(percent));

  if (state.micState !== 'listening') {
    dom.micVuMeter.dataset.zone = 'idle';
    dom.micVuStatus.textContent = 'Inativo';
    return;
  }

  if (!aboveGate) {
    dom.micVuMeter.dataset.zone = 'low';
    dom.micVuStatus.textContent = clamped > 0.04 ? 'Baixo (abaixo do gate)' : 'Silêncio';
  } else if (clamped >= 0.88) {
    dom.micVuMeter.dataset.zone = 'hot';
    dom.micVuStatus.textContent = 'Sinal forte';
  } else {
    dom.micVuMeter.dataset.zone = 'ok';
    dom.micVuStatus.textContent = 'Sinal OK';
  }
}

function handleMicStateChange(newStatus) {
  state.micState = newStatus;
  if (newStatus === 'idle') {
    state.micLastFreq = null;
    state.micLastCents = null;
    state.micTuneStatus = null;
    gauge.setIdle();
    handleMicLevel({ level: 0, aboveGate: false });
  } else if (newStatus === 'listening') {
    handleMicLevel({ level: 0, aboveGate: false });
  }
  syncHeadstockVisuals();
}

function handleMicError(message) {
  state.micError = message;
  state.micState = 'idle';
  state.micLastFreq = null;
  state.micLastCents = null;
  state.micTuneStatus = null;
  gauge.setIdle();
  syncHeadstockVisuals();
}

/**
 * Callbacks do AcousticSynth (Modo Ouvido).
 */
function handleSynthPulse({ stringNumber }) {
  if (pulseCleanupTimer !== null) {
    window.clearTimeout(pulseCleanupTimer);
  }

  const peg = dom.headstockContainer.querySelector(`.peg-btn[data-string-number="${stringNumber}"]`);
  const line = dom.headstockStringsSvg.querySelector(`.string-line[data-string-number="${stringNumber}"]`);

  if (peg) {
    peg.classList.remove('is-pulsing');
    void peg.offsetWidth;
    peg.classList.add('is-pulsing');
  }

  if (line) {
    line.classList.remove('is-vibrating');
    void line.offsetWidth;
    line.classList.add('is-vibrating');
  }

  dom.noteMonitor.classList.remove('is-pulsing');
  void dom.noteMonitor.offsetWidth;
  dom.noteMonitor.classList.add('is-pulsing');

  pulseCleanupTimer = window.setTimeout(() => {
    if (peg) peg.classList.remove('is-pulsing');
    if (line) line.classList.remove('is-vibrating');
    dom.noteMonitor.classList.remove('is-pulsing');
    pulseCleanupTimer = null;
  }, 640);
}

function handleSynthStateChange({ playing, looping, activeMeta }) {
  state.isPlaying = playing;
  state.isLooping = looping;
  state.playingStringNumber = playing && activeMeta ? activeMeta.stringNumber : null;
  syncHeadstockVisuals();
}

/**
 * Persiste todas as preferências do usuário no localStorage.
 */
function persistPreferences() {
  savePreferences({
    mode: state.mode,
    instrumentId: state.instrumentId,
    tuningId: state.tuningId,
    a4: state.a4,
    loopEnabled: state.loopEnabled,
    loopIntervalMs: state.loopIntervalMs
  });
}

/**
 * Aplica o estado visual de visibilidade entre Modo Ouvido e Modo Microfone.
 */
function applyModeVisuals() {
  dom.appShell.dataset.mode = state.mode;
  const isEar = state.mode === 'ear';

  dom.tabEar.classList.toggle('is-active', isEar);
  dom.tabEar.setAttribute('aria-selected', String(isEar));
  dom.tabMic.classList.toggle('is-active', !isEar);
  dom.tabMic.setAttribute('aria-selected', String(!isEar));

  dom.earControls.hidden = !isEar;
  dom.micControls.hidden = isEar;

  renderStageHint();
  syncHeadstockVisuals();
}

/**
 * Alterna entre Modo 1 (Ouvido) e Modo 2 (Microfone).
 * Garante interrupção imediata do sintetizador ou do microfone ao sair do respectivo modo.
 */
function switchMode(targetMode) {
  if (targetMode !== 'ear' && targetMode !== 'mic') return;
  if (state.mode === targetMode) return;

  if (state.mode === 'ear') {
    synth.stop();
  } else {
    stopMicrophone();
  }

  state.mode = targetMode;
  state.micError = null;
  persistPreferences();
  applyModeVisuals();
}

/**
 * Atualiza a calibração A4 (432 Hz – 445 Hz) recalculando todas as frequências alvo em tempo real.
 */
function setCalibrationA4(newValue) {
  const clamped = clampA4(newValue);
  if (clamped === state.a4) return;

  state.a4 = clamped;
  persistPreferences();
  renderA4Controls();
  updatePegFrequenciesInPlace();

  if (state.mode === 'ear') {
    renderNoteMonitor();
    if (state.isLooping && state.playingStringNumber !== null) {
      const activeString = getCurrentStrings().find((s) => s.stringNumber === state.playingStringNumber);
      if (activeString) {
        synth.updateActiveFrequency(activeString.frequency);
      }
    }
  } else if (state.micLastFreq !== null && state.micState === 'listening') {
    evaluateAndDisplayMicPitch(state.micLastFreq);
  } else {
    renderMicPanel();
  }
}

/**
 * Conecta todos os listeners de interface, atalhos de teclado e ciclo de vida do microfone.
 */
function bindEvents() {
  // Troca de modo (Ouvido / Microfone)
  dom.tabEar.addEventListener('click', () => switchMode('ear'));
  dom.tabMic.addEventListener('click', () => switchMode('mic'));

  // Troca de instrumento (interrompe som/microfone e aplica nova janela de frequência)
  dom.instrumentSelect.addEventListener('change', (e) => {
    synth.stop();
    stopMicrophone();

    state.instrumentId = e.target.value;
    const instrument = getInstrument(state.instrumentId);
    state.tuningId = getTuning(state.instrumentId, instrument.defaultTuningId).id;
    const strings = getCurrentStrings();
    state.selectedStringNumber = strings[0]?.stringNumber ?? 1;
    state.lockedStringNumber = null;
    state.micActiveStringNumber = null;

    pitchDetector.setFreqRange(instrument.freqRange);
    persistPreferences();
    renderTuningSelector();
    renderTuningNotesStrip();
    renderHeadstock();
  });

  // Troca de afinação (interrompe som e encerra stream de microfone conforme especificação)
  dom.tuningSelect.addEventListener('change', (e) => {
    synth.stop();
    stopMicrophone();

    state.tuningId = e.target.value;
    const strings = getCurrentStrings();
    if (!strings.some((s) => s.stringNumber === state.selectedStringNumber)) {
      state.selectedStringNumber = strings[0]?.stringNumber ?? 1;
    }
    state.lockedStringNumber = null;
    state.micActiveStringNumber = null;

    persistPreferences();
    renderTuningNotesStrip();
    renderHeadstock();
  });

  // Botões do Modo Ouvido
  dom.playCurrentBtn.addEventListener('click', () => {
    const selected = getSelectedString();
    if (selected) {
      triggerStringSound(selected.stringNumber);
    }
  });

  dom.stopSoundBtn.addEventListener('click', () => {
    synth.stop();
  });

  dom.loopToggle.addEventListener('change', (e) => {
    state.loopEnabled = e.target.checked;
    persistPreferences();
    renderLoopControls();

    if (state.loopEnabled && state.isPlaying && state.playingStringNumber !== null) {
      triggerStringSound(state.playingStringNumber);
    } else if (!state.loopEnabled && state.isLooping) {
      synth.stop();
    } else {
      renderNoteMonitor();
    }
  });

  dom.loopIntervalSlider.addEventListener('input', (e) => {
    state.loopIntervalMs = Number(e.target.value);
    synth.setLoopInterval(state.loopIntervalMs);
    persistPreferences();
    renderLoopControls();
    renderNoteMonitor();
  });

  // Botões do Modo Microfone
  dom.micToggleBtn.addEventListener('click', () => {
    if (pitchDetector.isRunning()) {
      stopMicrophone();
    } else {
      startMicrophone();
    }
  });

  dom.micUnlockBtn.addEventListener('click', () => {
    unlockMicString();
  });

  // Calibração A4 (432 Hz a 445 Hz)
  dom.a4Slider.addEventListener('input', (e) => {
    setCalibrationA4(Number(e.target.value));
  });

  dom.a4DecBtn.addEventListener('click', () => {
    setCalibrationA4(state.a4 - A4_RANGE.step);
  });

  dom.a4IncBtn.addEventListener('click', () => {
    setCalibrationA4(state.a4 + A4_RANGE.step);
  });

  dom.a4ResetBtn.addEventListener('click', () => {
    setCalibrationA4(DEFAULT_A4);
  });

  // Atalhos de teclado
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      return;
    }

    const digit = Number(e.key);
    if (Number.isInteger(digit) && digit >= 1 && digit <= 9) {
      const strings = getCurrentStrings();
      const matched = strings.find((s) => s.stringNumber === digit);
      if (matched) {
        e.preventDefault();
        handlePegClick(matched.stringNumber);
      }
      return;
    }

    if (state.mode === 'ear') {
      if (e.code === 'Space' && (state.isPlaying || state.isLooping)) {
        e.preventDefault();
        synth.stop();
      } else if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        dom.loopToggle.checked = !dom.loopToggle.checked;
        dom.loopToggle.dispatchEvent(new Event('change'));
      }
    } else {
      if (e.key === 'Escape' && state.lockedStringNumber !== null) {
        e.preventDefault();
        unlockMicString();
      } else if (e.key.toLowerCase() === 'a' && !e.ctrlKey && !e.metaKey && !e.altKey && state.lockedStringNumber !== null) {
        e.preventDefault();
        unlockMicString();
      }
    }
  });

  // Encerramento limpo do áudio e hardware do microfone ao ocultar/fechar a página
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (state.isPlaying || state.isLooping) synth.stop();
      if (pitchDetector.isRunning()) stopMicrophone();
    }
  });

  window.addEventListener('pagehide', () => {
    synth.stop();
    pitchDetector.stop();
  });

  window.addEventListener('beforeunload', () => {
    synth.stop();
    pitchDetector.stop();
  });
}

/**
 * Inicialização da aplicação: restaura preferências salvas, configura o marcador VU
 * e prepara a interface respeitando a política de gestos do navegador para o microfone.
 */
function init() {
  const prefs = loadPreferences();
  state.mode = prefs.mode;
  state.instrumentId = prefs.instrumentId;
  state.tuningId = prefs.tuningId;
  state.a4 = prefs.a4;
  state.loopEnabled = prefs.loopEnabled;
  state.loopIntervalMs = prefs.loopIntervalMs;

  const instrument = getInstrument(state.instrumentId);
  const strings = getCurrentStrings();
  state.selectedStringNumber = strings[0]?.stringNumber ?? 1;

  synth.setLoopInterval(state.loopIntervalMs);
  pitchDetector.setFreqRange(instrument.freqRange);

  if (dom.micVuGate) {
    dom.micVuGate.style.left = `${GATE_MARKER_PERCENT}%`;
  }

  renderInstrumentSelector();
  renderTuningSelector();
  renderTuningNotesStrip();
  renderLoopControls();
  renderA4Controls();
  renderHeadstock();
  applyModeVisuals();
  handleMicLevel({ level: 0, aboveGate: false });
  bindEvents();
}

init();
