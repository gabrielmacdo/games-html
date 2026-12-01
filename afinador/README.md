# Afinador Studio — Multi-Instrumentos de Cordas

Aplicação web estática (**100% client-side**, zero dependências externas, zero etapa de build) para afinação de instrumentos de corda via **Ouvido (Sintetizador Acústico + Loop)** e **Microfone em Tempo Real (Autocorrelação + Medidor Visual Gauge)**.

Projetado com tema **Dark Studio**, layout responsivo em `100dvh` com suporte a `env(safe-area-inset-*)` e caminhos estritamente relativos para publicação direta no **GitHub Pages**.

---

## Estrutura do Projeto

```text
afinador/
├── index.html            # Interface principal, headstock dinâmico e controles
├── css/
│   └── style.css         # Tema Dark Studio, layout responsivo e animações
├── js/
│   ├── config.js         # Catálogo extensível de instrumentos, afinações, matemática musical e preferências
│   ├── synth.js          # Sintetizador subtrativo harmônico (Web Audio API) + controle de Loop
│   ├── pitchDetector.js  # Captura de microfone, Noise Gate, NSDF + interpolação parabólica e nível VU
│   ├── gauge.js          # Medidor semicircular SVG graduado (-50 a +50 cents) com interpolação suave
│   └── main.js           # Orquestração de modos, headstock dinâmico e persistência local
└── README.md
```

---

## Modos de Uso

### 1. Afinação de Ouvido (Sintetizador + Loop)
- **Síntese Acústica Subtrativa:** Combina oscilador `triangle` na fundamental + `sawtooth` atenuada com filtro `lowpass` (`BiquadFilterNode`) de corte descendente ($6f_0 \to 1.5f_0$ em `350ms`) e envelope ADSR suave, mantendo definição mesmo nos graves (`E2`, `D2`, `A2`) em alto-falantes de celular.
- **Modo Loop Contínuo:** Ative **Repetir Nota (Loop)** e ajuste o intervalo entre `1.5s` e `3.5s` (padrão `2.2s`). Cada ataque dispara um pulso visual sincronizado na tarraxa e na corda correspondente do headstock.
- **Parada Rápida:** Clique novamente na mesma tarraxa em loop, clique em **Parar Som** ou pressione `Espaço`.
- **Atalhos de Teclado:** `1`–`6` tocam as cordas diretamente · `L` alterna o Loop · `Espaço` silencia.

### 2. Afinação via Microfone em Tempo Real
- **Detecção de Alta Precisão:** Usa `getUserMedia` sem processamento de voz (`echoCancellation`, `noiseSuppression` e `autoGainControl` desativados), `AnalyserNode` (`fftSize = 4096`), **Noise Gate (RMS < 0.012)**, **Autocorrelação Normalizada (NSDF)** restrita à faixa de frequência do instrumento e **Interpolação Parabólica** (precisão `< 0.5 cent`).
- **Medidor Visual (Gauge):** Semicírculo graduado de `-50` a `+50 cents` com ponteiro amortecido (`lerp`) e código de cores:
  - **Verde Esmeralda (`≤ 5 cents`):** `✓ AFINADO`
  - **Âmbar (`5 a 15 cents`):** Quase lá
  - **Coral (`> 15 cents`):** Fora do tom
  - **Ação Clara:** `◀ APERTAR / SUBIR TOM (♯)` ou `AFROUXAR / DESCER TOM (♭) ▶`.
- **Medidor de Nível de Entrada (VU):** Barra discreta em tempo real com marcador exato da linha de corte do **Noise Gate (`RMS = 0.012`)** para indicar se o volume captado está adequado.
- **Modo Automático (Auto) vs. Corda Travada (Manual):**
  - Por padrão (**Auto**), identifica automaticamente a corda mais próxima na afinação ativa e destaca a tarraxa correspondente.
  - Clique em qualquer tarraxa do headstock (ou pressione `1`–`6`) para **travar o alvo** naquela corda — ideal quando a corda está muito desafinada. Clique em **Voltar para Auto**, clique novamente na tarraxa travada ou pressione `Esc` / `A` para destravar.
- **Liberação Automática do Microfone:** Todas as `MediaStreamTrack` são encerradas automaticamente ao parar o microfone, trocar para a aba Ouvido, mudar de afinação/instrumento ou ocultar/fechar a página.

---

## Afinações Suportadas e Calibração $A_4$

### Violão / Guitarra (6 cordas — Headstock `3+3`)
| Afinação | Cordas (6ª → 1ª) |
| :--- | :--- |
| **Padrão (Standard E)** | `E2 · A2 · D3 · G3 · B3 · E4` |
| **Drop D** | `D2 · A2 · D3 · G3 · B3 · E4` |
| **Meio Tom Abaixo (Eb)** | `D#2 · G#2 · C#3 · F#3 · A#3 · D#4` |
| **Open G (Sol Aberto)** | `D2 · G2 · D3 · G3 · B3 · D4` |

### Calibração $A_4$
Ajustável entre **`432.0 Hz`** e **`445.0 Hz`** (padrão `440.0 Hz`, passo de `0.5 Hz`), recalculando dinamicamente todas as frequências alvo via:

$$f_{target} = A_4 \times 2^{\frac{m - 69}{12}}$$

---

## Persistência de Preferências (`localStorage`)

As preferências do usuário são salvas automaticamente na chave versionada `afinador_prefs_v1`:
- Instrumento e afinação selecionados;
- Calibração $A_4$;
- Estado e intervalo do modo Loop;
- Aba preferida (`Ouvido` ou `Microfone` — ao reabrir na aba Microfone, a captura aguarda o clique explícito em **Ativar Microfone**, respeitando a política de privacidade e gestos dos navegadores).

---

## Como Adicionar Novos Instrumentos

A interface e os motores de áudio leem tudo dinamicamente de `INSTRUMENTS` em `js/config.js`. Para adicionar um novo instrumento (ex.: Contrabaixo 4 cordas, Ukulele, Cavaquinho, Violino), basta inserir uma nova entrada em `INSTRUMENTS` em `js/config.js` sem alterar HTML ou a lógica principal:

```javascript
ukulele: {
  id: 'ukulele',
  name: 'Ukulele',
  icon: '🪕',
  stringCount: 4,
  headstockLayout: '2+2', // Layouts prontos no CSS: '3+3', '2+2', '4-inline', '6-inline'
  freqRange: { min: 180, max: 1200 }, // Faixa dinâmica do detector de pitch (Hz)
  timbreProfile: 'ukulele-bright',    // Perfis prontos em synth.js: 'steel-nylon-pluck', 'bass-warm', 'ukulele-bright'
  defaultTuningId: 'standard',
  tunings: {
    standard: {
      id: 'standard',
      name: 'Padrão (GCEA)',
      strings: [
        { stringNumber: 4, note: 'G', octave: 4, midi: 67 },
        { stringNumber: 3, note: 'C', octave: 4, midi: 60 },
        { stringNumber: 2, note: 'E', octave: 4, midi: 64 },
        { stringNumber: 1, note: 'A', octave: 4, midi: 69 }
      ]
    }
  }
}
```

---

## Execução Local e Publicação no GitHub Pages

- **Localmente:** Sirva a pasta com qualquer servidor HTTP estático (necessário para ES6 Modules e `getUserMedia` em `localhost`):
  ```bash
  npx serve .
  # ou
  python -m http.server 8080
  ```
- **GitHub Pages:** Copie a pasta `afinador/` para o repositório do GitHub Pages. Todos os ativos utilizam caminhos relativos (`./css/style.css`, `./js/main.js`), funcionando diretamente em `https://<usuario>.github.io/<repositorio>/afinador/` (com HTTPS nativo exigido para acesso ao microfone).
