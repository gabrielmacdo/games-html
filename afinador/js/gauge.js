import { TUNING_TOLERANCES } from './config.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const MAX_CENTS = 50;
const MAX_ANGLE_DEG = 75; // -75° (-50 cents) até +75° (+50 cents)
const CX = 160;
const CY = 152;
const RADIUS = 114;

const STATUS_COLORS = Object.freeze({
  IDLE: '#64748b',
  IN_TUNE: '#10b981',
  CLOSE: '#f59e0b',
  OUT_OF_TUNE: '#ef4444'
});

/**
 * Converte ângulo em graus (0° = topo vertical, negativo = esquerda, positivo = direita)
 * em coordenadas cartesianas (x, y) no arco do medidor.
 */
function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad)
  };
}

/**
 * Gera string SVG path para um arco circular entre dois ângulos (em graus, 0° no topo).
 */
function describeArc(cx, cy, r, startAngleDeg, endAngleDeg) {
  const start = polarToCartesian(cx, cy, r, startAngleDeg);
  const end = polarToCartesian(cx, cy, r, endAngleDeg);
  const largeArcFlag = Math.abs(endAngleDeg - startAngleDeg) > 180 ? 1 : 0;
  const sweepFlag = endAngleDeg >= startAngleDeg ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} ${sweepFlag} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * Converte desvio em cents (-50 a +50) em ângulo de rotação do ponteiro (-75° a +75°).
 */
function centsToAngle(cents) {
  const clamped = Math.max(-MAX_CENTS, Math.min(MAX_CENTS, cents));
  return (clamped / MAX_CENTS) * MAX_ANGLE_DEG;
}

/**
 * Medidor semicircular SVG graduado (-50 a +50 cents) com interpolação exponencial suave (lerp)
 * independente de taxa de atualização (60Hz / 120Hz) para eliminar trepidação visual.
 */
export class TunerGauge {
  constructor(containerEl) {
    this.container = containerEl;
    this.currentCents = 0;
    this.targetCents = 0;
    this.status = 'IDLE'; // 'IDLE' | 'IN_TUNE' | 'CLOSE' | 'OUT_OF_TUNE'
    this.isActive = false;

    this.rafId = null;
    this.lastFrameTime = 0;

    this.svg = null;
    this.activeArcEl = null;
    this.inTuneZoneEl = null;
    this.needleGroupEl = null;
    this.needleShaftEl = null;
    this.needleTipEl = null;
    this.pivotCoreEl = null;

    this.buildSvg();
    this.applyVisuals(0, 'IDLE', false);
  }

  /**
   * Constrói o SVG vetorial do medidor (trilhas de zona, graduações, rótulos e ponteiro).
   */
  buildSvg() {
    this.container.innerHTML = '';

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 320 182');
    svg.setAttribute('class', 'tuner-gauge-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Medidor de precisão de afinação em cents de -50 a +50');

    // Definições de brilho (glow) sutil
    const defs = document.createElementNS(SVG_NS, 'defs');
    defs.innerHTML = `
      <filter id="gauge-glow" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="3.2" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    `;
    svg.appendChild(defs);

    const inTuneAngle = centsToAngle(TUNING_TOLERANCES.inTuneCents);
    const closeAngle = centsToAngle(TUNING_TOLERANCES.closeCents);

    // 1. Trilha base escura
    svg.appendChild(this.createPath(
      describeArc(CX, CY, RADIUS, -MAX_ANGLE_DEG, MAX_ANGLE_DEG),
      'gauge-track'
    ));

    // 2. Zonas sutis de tolerância (Coral -> Âmbar -> Verde Esmeralda)
    svg.appendChild(this.createPath(
      describeArc(CX, CY, RADIUS, -MAX_ANGLE_DEG, -closeAngle),
      'gauge-zone gauge-zone--out'
    ));
    svg.appendChild(this.createPath(
      describeArc(CX, CY, RADIUS, closeAngle, MAX_ANGLE_DEG),
      'gauge-zone gauge-zone--out'
    ));
    svg.appendChild(this.createPath(
      describeArc(CX, CY, RADIUS, -closeAngle, -inTuneAngle),
      'gauge-zone gauge-zone--close'
    ));
    svg.appendChild(this.createPath(
      describeArc(CX, CY, RADIUS, inTuneAngle, closeAngle),
      'gauge-zone gauge-zone--close'
    ));

    this.inTuneZoneEl = this.createPath(
      describeArc(CX, CY, RADIUS, -inTuneAngle, inTuneAngle),
      'gauge-zone gauge-zone--in-tune'
    );
    svg.appendChild(this.inTuneZoneEl);

    // 3. Arco dinâmico preenchido de 0 até a posição atual do ponteiro
    this.activeArcEl = this.createPath('', 'gauge-active-arc');
    svg.appendChild(this.activeArcEl);

    // 4. Graduações (ticks) de -50 a +50 cents (a cada 5 cents)
    const ticksGroup = document.createElementNS(SVG_NS, 'g');
    ticksGroup.setAttribute('class', 'gauge-ticks');

    for (let c = -MAX_CENTS; c <= MAX_CENTS; c += 5) {
      const angle = centsToAngle(c);
      const isCenter = c === 0;
      const isMajor = c % 25 === 0;
      const isThreshold = Math.abs(c) === TUNING_TOLERANCES.inTuneCents || Math.abs(c) === TUNING_TOLERANCES.closeCents;

      const outerR = RADIUS - 11;
      const innerR = isCenter ? outerR - 16 : (isMajor ? outerR - 12 : (isThreshold ? outerR - 9 : outerR - 6));

      const p1 = polarToCartesian(CX, CY, outerR, angle);
      const p2 = polarToCartesian(CX, CY, innerR, angle);

      const tick = document.createElementNS(SVG_NS, 'line');
      tick.setAttribute('x1', p1.x.toFixed(2));
      tick.setAttribute('y1', p1.y.toFixed(2));
      tick.setAttribute('x2', p2.x.toFixed(2));
      tick.setAttribute('y2', p2.y.toFixed(2));
      tick.setAttribute(
        'class',
        isCenter ? 'gauge-tick gauge-tick--center' : (isMajor ? 'gauge-tick gauge-tick--major' : 'gauge-tick')
      );
      ticksGroup.appendChild(tick);

      // Rótulos numéricos nos pontos principais (-50, -25, 0, +25, +50)
      if (isMajor) {
        const labelPos = polarToCartesian(CX, CY, RADIUS + 18, angle);
        const text = document.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', labelPos.x.toFixed(1));
        text.setAttribute('y', (labelPos.y + 4).toFixed(1));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('class', isCenter ? 'gauge-label gauge-label--center' : 'gauge-label');
        text.textContent = c > 0 ? `+${c}` : String(c);
        ticksGroup.appendChild(text);
      }
    }

    // Símbolos musicais ♭ (esquerda / grave) e ♯ (direita / agudo)
    const flatPos = polarToCartesian(CX, CY, RADIUS - 32, -MAX_ANGLE_DEG + 4);
    const flatLabel = document.createElementNS(SVG_NS, 'text');
    flatLabel.setAttribute('x', flatPos.x.toFixed(1));
    flatLabel.setAttribute('y', (flatPos.y + 4).toFixed(1));
    flatLabel.setAttribute('text-anchor', 'middle');
    flatLabel.setAttribute('class', 'gauge-accidental');
    flatLabel.textContent = '♭';
    ticksGroup.appendChild(flatLabel);

    const sharpPos = polarToCartesian(CX, CY, RADIUS - 32, MAX_ANGLE_DEG - 4);
    const sharpLabel = document.createElementNS(SVG_NS, 'text');
    sharpLabel.setAttribute('x', sharpPos.x.toFixed(1));
    sharpLabel.setAttribute('y', (sharpPos.y + 4).toFixed(1));
    sharpLabel.setAttribute('text-anchor', 'middle');
    sharpLabel.setAttribute('class', 'gauge-accidental');
    sharpLabel.textContent = '♯';
    ticksGroup.appendChild(sharpLabel);

    svg.appendChild(ticksGroup);

    // 5. Ponteiro animado (rotacionado ao redor de CX, CY)
    const needleGroup = document.createElementNS(SVG_NS, 'g');
    needleGroup.setAttribute('class', 'gauge-needle');

    const shaft = document.createElementNS(SVG_NS, 'line');
    shaft.setAttribute('x1', String(CX));
    shaft.setAttribute('y1', String(CY));
    shaft.setAttribute('x2', String(CX));
    shaft.setAttribute('y2', String(CY - RADIUS + 10));
    shaft.setAttribute('class', 'gauge-needle-shaft');

    const tip = document.createElementNS(SVG_NS, 'circle');
    tip.setAttribute('cx', String(CX));
    tip.setAttribute('cy', String(CY - RADIUS + 10));
    tip.setAttribute('r', '4.2');
    tip.setAttribute('class', 'gauge-needle-tip');

    needleGroup.appendChild(shaft);
    needleGroup.appendChild(tip);
    svg.appendChild(needleGroup);

    // 6. Pivô metálico central
    const pivotOuter = document.createElementNS(SVG_NS, 'circle');
    pivotOuter.setAttribute('cx', String(CX));
    pivotOuter.setAttribute('cy', String(CY));
    pivotOuter.setAttribute('r', '11');
    pivotOuter.setAttribute('class', 'gauge-pivot-outer');

    const pivotCore = document.createElementNS(SVG_NS, 'circle');
    pivotCore.setAttribute('cx', String(CX));
    pivotCore.setAttribute('cy', String(CY));
    pivotCore.setAttribute('r', '5.5');
    pivotCore.setAttribute('class', 'gauge-pivot-core');

    svg.appendChild(pivotOuter);
    svg.appendChild(pivotCore);

    this.svg = svg;
    this.needleGroupEl = needleGroup;
    this.needleShaftEl = shaft;
    this.needleTipEl = tip;
    this.pivotCoreEl = pivotCore;

    this.container.appendChild(svg);
  }

  createPath(d, className) {
    const path = document.createElementNS(SVG_NS, 'path');
    if (d) path.setAttribute('d', d);
    path.setAttribute('class', className);
    return path;
  }

  /**
   * Atualiza o alvo de desvio em cents e o estado de cor, iniciando interpolação suave.
   */
  setTarget(cents, status) {
    this.targetCents = Math.max(-MAX_CENTS, Math.min(MAX_CENTS, cents));
    this.status = status || 'OUT_OF_TUNE';
    this.isActive = true;
    this.ensureAnimationLoop();
  }

  /**
   * Retorna o ponteiro suavemente ao centro em estado de repouso (sem sinal).
   */
  setIdle() {
    this.targetCents = 0;
    this.status = 'IDLE';
    this.isActive = false;
    this.ensureAnimationLoop();
  }

  ensureAnimationLoop() {
    if (this.rafId !== null) return;
    this.lastFrameTime = performance.now();
    this.rafId = window.requestAnimationFrame(this.animate);
  }

  animate = (now) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    // Interpolação exponencial (lerp) suave: resposta ágil ao afinar e retorno calmo no silêncio
    const speed = this.isActive ? 14.0 : 7.5;
    const alpha = 1 - Math.exp(-speed * dt);
    const diff = this.targetCents - this.currentCents;

    if (Math.abs(diff) < 0.04) {
      this.currentCents = this.targetCents;
      this.applyVisuals(this.currentCents, this.status, this.isActive);
      this.rafId = null;
      return;
    }

    this.currentCents += diff * alpha;
    this.applyVisuals(this.currentCents, this.status, this.isActive);
    this.rafId = window.requestAnimationFrame(this.animate);
  };

  /**
   * Aplica rotação do ponteiro, arco de desvio e destaque de cor conforme tolerâncias.
   */
  applyVisuals(cents, status, isActive) {
    const angle = centsToAngle(cents);
    const color = STATUS_COLORS[status] || STATUS_COLORS.IDLE;

    this.needleGroupEl.setAttribute('transform', `rotate(${angle.toFixed(2)} ${CX} ${CY})`);
    this.needleShaftEl.style.stroke = isActive ? color : '#64748b';
    this.needleTipEl.style.fill = isActive ? color : '#64748b';
    this.pivotCoreEl.style.fill = isActive ? color : '#475569';

    if (isActive && Math.abs(angle) > 0.6) {
      const startDeg = Math.min(0, angle);
      const endDeg = Math.max(0, angle);
      this.activeArcEl.setAttribute('d', describeArc(CX, CY, RADIUS, startDeg, endDeg));
      this.activeArcEl.style.stroke = color;
      this.activeArcEl.style.opacity = '0.95';
    } else if (isActive && status === 'IN_TUNE') {
      // Pequeno destaque no centro exato quando afinado em 0 cents
      const tiny = centsToAngle(TUNING_TOLERANCES.inTuneCents);
      this.activeArcEl.setAttribute('d', describeArc(CX, CY, RADIUS, -tiny, tiny));
      this.activeArcEl.style.stroke = STATUS_COLORS.IN_TUNE;
      this.activeArcEl.style.opacity = '0.95';
    } else {
      this.activeArcEl.setAttribute('d', '');
      this.activeArcEl.style.opacity = '0';
    }

    this.inTuneZoneEl.classList.toggle('is-lit', isActive && status === 'IN_TUNE');
    this.svg.dataset.status = isActive ? status.toLowerCase() : 'idle';
  }

  destroy() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
