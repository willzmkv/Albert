# Albert — Identidade Visual, Logo Oficial e Reorganização do README

**Data:** 2026-12-05  
**Repositório:** `willzmkv/Albert` (`https://github.com/willzmkv/Albert`)  
**Status:** Approved by user

---

## 1. Logo Oficial Selecionada

A marca oficial do **Albert** é a silhueta **Gola Xale (Shawl Tuxedo) + Gravata Diamante + 2 Botões** (`viewBox="0 0 240 200"`):

- **Lapelas:** curvas simétricas de gola xale (`M 80 26 ...` e `M 160 26 ...`) convergindo ao V central (`116,184` / `124,184`).
- **Gravata Diamante:** duas asas facetadas (`polygon`) + nó central arredondado (`rect x="115" y="47" width="10" height="14" rx="3"`).
- **Botões da camisa:** dois pontos centrais (`cx="120" cy="96" r="3.5"` e `cx="120" cy="116" r="3.5"`).

### Variantes de Uso
| Arquivo / Contexto | Paleta da Marca | Uso |
|---|---|---|
| `docs/assets/albert-logo.svg` | `#111215` (Obsidian profundo) | Marca canônica para fundos claros e GitHub Light |
| `docs/assets/albert-logo-dark.svg` | `#eef0f5` (Platina suave) | Marca canônica para fundos escuros e GitHub Dark |
| `TopBar.tsx` (`.brand-logo-svg`, `18×15px`) | Lapelas/botões `#ebebef`, gravata `#3d8bff` | Identidade no painel CEP (`#212124`) mantendo a assinatura azul |
| `src/client/public/favicon.svg` | Badge `#141519` + borda `#2c303b`, lapelas `#eef0f5`, gravata `#3d8bff` | Favicon 100% offline copiado pelo Vite sem `http://` no `index.html` |

---

## 2. Sistema de Cores e Direção Visual (Obsidian & Cobalto)

Alinhado às capturas reais da interface (`src/client/styles/theme.css` e `docs/assets/albert-*.png`):

- **Superfícies:** Obsidian `#141519`, Base `#19191b`, Painel `#212124`, Elevado `#2a2a2f`, Borda `#2c303b`
- **Acento Primário:** Azul Cobalto `#3d8bff` / `#5aa0ff` (controles, handles Bezier e gravata destaque)
- **Acento Secundário Sutil:** Âmbar / Champagne `#d8b77c` / `#f5b942` (detalhes sutis de acabamento)
- **Tipografia:** Sans-serif geométrica limpa (`-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`) substituindo a serifada `Georgia` e o monograma `A` antigos.

---

## 3. Assets Gráficos do Repositório (`docs/assets/`)

1. **`docs/assets/albert-logo.svg`** e **`docs/assets/albert-logo-dark.svg`**: SVGs canônicos `240×200`.
2. **`docs/assets/albert-header.svg` (`960×220`)**: Banner hero do README em Obsidian com linha superior gradiente Cobalto → Champagne, brasão esquerdo contendo a nova logo de smoking com arco Bezier de fundo, tipografia moderna `"Albert"` + badge `v1.0.0`, marca d'água de workspace dividido à direita e régua/playhead sutil na base.
3. **`docs/assets/albert-divider.svg` (`960×20`)**: Divisor horizontal escuro-para-azul com a **gravata diamante** do novo logo centralizada em `#eef0f5` / `#3d8bff`.
4. **`docs/assets/albert-social-preview.png` (`1280×640`)**: Imagem exportada via Chromium headless a partir de template fiel à mesma identidade, pronta para upload manual em *Settings → Social preview* no GitHub.

---

## 4. Estrutura do `README.md`

1. **Hero & Badges:** `<picture>` ou banner `albert-header.svg`, faixa de badges *shields.io* na paleta Obsidian `#19191b` + Cobalto `#3d8bff`, e barra de âncoras.
2. **Abertura & Estúdio:** narrativa concisa do mordomo + captura `albert-studio.png`.
3. **A Carta de Serviços:** grade HTML de 2 colunas por ala (*Recepção & Fluxo*, *Bancada de Imagem & Motion*, *Acabamento & Bordo*) para leitura rápida e visualmente equilibrada.
4. **Comparativo Rápido:** tabela *Fluxo padrão do Premiere × Com o Albert*.
5. **Na Prática:** grade 2×5 dos 10 GIFs funcionais + `<details>` com capturas em tela cheia (`albert-controls-curves.png`, `albert-etiquette-folio.png`).
6. **Bastidores Técnicos:** tabela de camadas do código + callout GitHub `[!NOTE]` explicando o *Curves Baking*.
7. **Instalação e Desenvolvimento:** passos de instalação da Release + `[!TIP]` (`PlayerDebugMode` e `FFmpeg`) + comandos de build/deploy + `<details>` `.zxp`.
8. **Colofão Adaptativo:** `<picture>` com `prefers-color-scheme` alternando entre `albert-logo-dark.svg` e `albert-logo.svg`.

---

## 5. Integração no Painel CEP e GitHub

- **`src/client/components/TopBar.tsx`:** extrair `<AlbertBrandMark />` SVG inline no lugar de `.brand-dot`, mantendo `.brand-name` visível acima de `470px` e o emblema legível mesmo quando `.brand-name` é ocultado em painéis estreitos (`<= 470px`).
- **`src/client/index.html` + `src/client/public/favicon.svg`:** adicionar `<link rel="icon" type="image/svg+xml" href="./favicon.svg" />` preservando o invariante offline (`!/https?:\/\//i.test(indexHtml)` em `deploy-cep.mjs` e `pack-zxp.mjs`).
- **GitHub (`willzmkv/Albert`):** adicionar topics relevantes via `gh repo edit`, validar `npm test`, `npm run typecheck` e `npm run build`, e fazer commit + `git push origin main` (sem alterar a release `v1.0.0` já publicada).
