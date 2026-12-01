# Especificação Técnica: Afinador Multi-Instrumentos de Cordas (Web Audio SPA)

## 1. Visão Geral e Arquitetura Extensível
* **Objetivo:** Ferramenta web moderna, precisa e responsiva para afinação de instrumentos de corda, lançada inicialmente com suporte completo a **Violão / Guitarra (6 cordas)** e arquitetada nativamente para expansão futura de outros instrumentos (Baixo 4/5 cordas, Ukulele, Cavaquinho, Viola Caipira, Violino).
* **Modos de Operação:**
  1. **Afinação de Ouvido:** Síntese acústica realista de cada corda com opção de repetição contínua (**Loop**).
  2. **Afinação via Microfone:** Detecção de frequência em tempo real com medidor visual de precisão (`cents`) e orientação clara (**Subir / Descer**).
* **Hospedagem:** GitHub Pages (100% client-side, zero backend, zero etapa de build, caminhos estritamente relativos).
* **Stack:** HTML5, CSS3 (`100dvh` + `safe-area-inset-*`), JavaScript ES6 Modules nativos e **Web Audio API** / **MediaDevices API** nativas.
* **Estrutura de Arquivos:**
  ```text
  afinador/
  ├── index.html          # Interface principal, medidor visual (Gauge), Headstock dinâmico e controles
  ├── css/
  │   └── style.css       # Tema Dark Studio, layout responsivo desktop/mobile e animações de corda
  └── js/
      ├── config.js       # Catálogo extensível de instrumentos, afinações, calibração A4 e tolerâncias
      ├── synth.js        # Sintetizador acústico adaptável ao timbre/oitava de cada corda + Loop
      ├── pitchDetector.js# Captura de microfone (getUserMedia) e autocorrelação com faixa dinâmica
      ├── gauge.js        # Renderização fluida do ponteiro/arco de cents e indicadores de direção
      └── main.js         # Orquestração de modos, renderização dinâmica do Headstock e estado global
  ```

---

## 2. Arquitetura de Dados Multi-Instrumentos (`config.js`)

Para permitir adicionar novos instrumentos no futuro apenas inserindo novos registros no dicionário `INSTRUMENTS` (sem alterar a lógica do motor de áudio ou da interface), o modelo de dados segue a hierarquia **Instrumento $\rightarrow$ Afinação $\rightarrow$ Cordas**:

```javascript
export const INSTRUMENTS = {
  guitar: {
    id: 'guitar',
    name: 'Violão / Guitarra',
    icon: '🎸',
    stringCount: 6,
    headstockLayout: '3+3', // Suporta layouts futuros: '3+3', '4-inline', '2+2', '6-inline'
    freqRange: { min: 65, max: 1100 }, // Janela de busca do detector de pitch (Hz)
    timbreProfile: 'steel-nylon-pluck',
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
  // Roadmap futuro (mesma assinatura de objeto):
  // bass4: { stringCount: 4, headstockLayout: '4-inline', freqRange: { min: 35, max: 400 }, ... }
  // ukulele: { stringCount: 4, headstockLayout: '2+2', freqRange: { min: 180, max: 1200 }, ... }
  // cavaquinho: { stringCount: 4, headstockLayout: '2+2', freqRange: { min: 220, max: 1400 }, ... }
};
```

### 2.1. Matemática Musical e Calibração Dinâmica
* **Frequência Alvo ($f_{target}$):** Calculada dinamicamente a partir do número MIDI (`midi`) e da referência $A_4$ (padrão `440.0 Hz`, ajustável entre `432 Hz` e `445 Hz`):
  $$f_{target} = A_4 \times 2^{\frac{m - 69}{12}}$$
* **Desvio em Cents ($\Delta c$):**
  $$\Delta c = 1200 \times \log_2\left(\frac{f_{detected}}{f_{target}}\right)$$
* **Faixas de Tolerância Visual:**
  * **Afinado (`IN_TUNE`):** $|\Delta c| \le 5.0\text{ cents}$ → Destaque **Verde Esmeralda** (`#10b981`).
  * **Quase lá (`CLOSE`):** $5.0 < |\Delta c| \le 15.0\text{ cents}$ → Destaque **Âmbar/Dourado** (`#f59e0b`).
  * **Fora do Tom (`OUT_OF_TUNE`):** $|\Delta c| > 15.0\text{ cents}$ → Destaque **Coral/Vermelho** (`#ef4444`).
  * **Indicador de Direção:**
    * $\Delta c < -5.0$: **"APERTAR / SUBIR TOM (♯)"**
    * $\Delta c > +5.0$: **"AFROUXAR / DESCER TOM (♭)"**

---

## 3. Modo 1: Afinação de Ouvido — Sintetizador + Loop (`synth.js`)
* **Síntese Harmônica Adaptativa:**
  * Combina oscilador `triangle` na fundamental $f_0$ + oscilador `sawtooth` atenuado passando por `BiquadFilterNode` (`lowpass`) com envelope de corte descendente (de $6 \times f_0$ para $1.5 \times f_0$ em `350ms`) e ADSR suave (`attack: 0.015s`, `decay: 1.4s`, `sustain: 0.05`, `release: 0.2s`).
  * Esse perfil garante clareza tanto nos subgraves futuros (baixo) quanto nas cordas de violão (`E2` a `E4`) em alto-falantes de smartphone.
* **Controle de Loop Contínuo:**
  * Toggle **Repetir Nota (Loop)** com intervalo configurável (`1.5s` a `3.5s`, padrão `2.2s`).
  * Enquanto ativo, dispara a palhetada ritmicamente e pulsa visualmente a tarraxa correspondente. Clicar novamente na mesma nota, clicar em **Parar** ou trocar de modo interrompe o loop imediatamente.

---

## 4. Modo 2: Afinação via Microfone — Detecção de Pitch (`pitchDetector.js`)
* **Captura de Áudio:**
  * `navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })`.
  * `AnalyserNode` com `fftSize = 4096` (suficiente inclusive para futuras afinações graves de contrabaixo).
* **Algoritmo de Detecção (Autocorrelação + Interpolação Parabólica):**
  * **Noise Gate (RMS):** Ignora ruído de fundo abaixo de `rms < 0.012`.
  * **Janela Dinâmica por Instrumento:** Limita a busca de período aos limites `instrument.freqRange.min` e `instrument.freqRange.max` definidos no `config.js`, evitando erros de oitava.
  * **Interpolação Parabólica:** Refina o pico de autocorrelação para precisão sub-Hertz (`< 0.5 cent`).
* **Seleção de Corda:**
  * **Automático (Auto):** Identifica automaticamente qual corda da afinação ativa está mais próxima da nota tocada.
  * **Manual (Travar Corda):** Clicar em uma tarraxa específica no modo Microfone trava o alvo naquela corda até que o usuário clique em "Auto" novamente.

---

## 5. Interface Dinâmica e Responsiva (`index.html`, `css/style.css`, `gauge.js`)
* **Estética:** Tema *Dark Studio* moderno (`#0f172a` / `#1e293b` com *glassmorphism* sutil) e layout travado em `100dvh` com margens `env(safe-area-inset-*)`.
* **Headstock Dinâmico (`data-layout`):**
  * Renderizado via JavaScript a partir do array `tuning.strings` e do atributo `instrument.headstockLayout` (`3+3` na v1, preparado via CSS Grid/Flex para `4-inline`, `2+2` e `6-inline` nas próximas versões).
  * Inclui seletor de instrumento no cabeçalho (exibindo `🎸 Violão / Guitarra (6 cordas)` ativo e preparado para receber novos itens do `INSTRUMENTS` sem alteração de HTML).

---

## 6. Plano de Implementação Incremental (3 Fases)
1. **Fase 1 — Arquitetura Multi-Instrumentos (`config.js`), Interface Dark Studio, Headstock Dinâmico e Sintetizador de Ouvido com Loop:**
   Implementar a estrutura de dados extensível, o layout responsivo, a renderização dinâmica das tarraxas, a calibração $A_4$, as 4 afinações de violão/guitarra e o sintetizador acústico com modo Loop.
2. **Fase 2 — Motor de Microfone, Autocorrelação com Faixa Dinâmica e Medidor Visual (Gauge):**
   Implementar `js/pitchDetector.js` e `js/gauge.js`, ativando captura de microfone, medidor semicircular animado em cents, indicadores de **Subir / Descer** e alternância entre **Auto vs. Corda Travada**.
3. **Fase 3 — Polimento Final, Medidor de Nível de Entrada (VU) e Integração ao Catálogo:**
   Adicionar barra discreta de nível de sinal do microfone, persistência de preferências no `localStorage` e cartão na seção **🛠️ Ferramentas Online** do catálogo do GitHub Pages.