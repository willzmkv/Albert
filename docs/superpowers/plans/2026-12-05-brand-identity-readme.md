# Albert Brand Identity & README Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrar a logo oficial selecionada (gola xale + gravata diamante + 2 botões) ao painel CEP (`TopBar.tsx`, `favicon.svg`), aos SVGs/PNG de marca em `docs/assets/`, reorganizar a identidade visual do `README.md` na paleta Obsidian & Cobalto e atualizar o repositório no GitHub (`topics` + push em `main`).

**Architecture:** Os arquivos canônicos da logo ficam em `docs/assets/` nas variantes light (`#111215`) e dark (`#eef0f5`), enquanto `albert-header.svg`, `albert-divider.svg` e `albert-social-preview.png` aplicam a paleta real da UI (`#141519`, `#19191b`, `#3d8bff`, `#d8b77c`). No cliente CEP (`src/client/`), o SVG inline da marca substitui `.brand-dot` no `TopBar` e o favicon estático fica em `src/client/public/favicon.svg` para manter zero URLs `http/https` em `dist/client/index.html`.

**Tech Stack:** SVG, HTML/CSS, React 18, TypeScript, Vite (`vite.config.ts`), Vitest, Chromium headless (renderização do PNG de Social Preview e inspeção visual), GitHub CLI (`gh`).

---

### Task 1: Criar os SVGs Oficiais da Marca e Banners (`docs/assets/`)

**Files:**
- Create: `docs/assets/albert-logo.svg`
- Create: `docs/assets/albert-logo-dark.svg`
- Modify: `docs/assets/albert-header.svg`
- Modify: `docs/assets/albert-divider.svg`

- [ ] **Step 1:** Criar `docs/assets/albert-logo.svg` preservando exatamente o SVG escolhido em `#111215` (`viewBox="0 0 240 200"`).
- [ ] **Step 2:** Criar `docs/assets/albert-logo-dark.svg` com a mesma geometria exata em platina `#eef0f5` para adaptação automática ao tema escuro do GitHub.
- [ ] **Step 3:** Reescrever `docs/assets/albert-header.svg` (`960×220`) em Obsidian & Cobalto (`#141519`/`#1c1d22`, gradiente superior `#3d8bff` → `#d8b77c`), substituindo o monograma `A` antigo pelo brasão com a nova logo de smoking, curvas Bezier com handles `#3d8bff` / `#22d3a6`, tipografia sans-serif moderna, marca d'água de layout dividido e régua de playhead na base.
- [ ] **Step 4:** Reescrever `docs/assets/albert-divider.svg` (`960×20`) com hairline gradiente Obsidian/Cobalto e a gravata diamante central do novo logo.

---

### Task 2: Gerar `albert-social-preview.png` e Inspecionar Visualmente os Renders

**Files:**
- Create: `docs/assets/albert-social-preview.png`

- [ ] **Step 1:** Gerar um HTML temporário em scratch (`1280×640`) usando a nova logo de smoking, paleta Obsidian & Cobalto, tagline e elementos visuais do Albert, e renderizar `docs/assets/albert-social-preview.png` via Chrome/Edge headless (`--headless --screenshot` / `--window-size=1280,640`).
- [ ] **Step 2:** Renderizar também previews PNG temporários em scratch para `albert-header.svg`, `albert-divider.svg`, `albert-logo.svg` (sobre fundo claro) e `albert-logo-dark.svg` (sobre fundo escuro) e abrir todas com `read_file` para validar alinhamento, legibilidade e recorte visual antes de seguir.

---

### Task 3: Integrar a Nova Logo no Painel CEP (`TopBar` e `favicon`)

**Files:**
- Create: `src/client/public/favicon.svg`
- Modify: `src/client/index.html`
- Modify: `src/client/components/TopBar.tsx`
- Modify: `src/client/styles/theme.css`
- Test: `tests/WorkspaceShell.test.ts`

- [ ] **Step 1:** Adicionar teste em `tests/WorkspaceShell.test.ts` verificando que o HTML renderizado de `<App />` contém o SVG de marca `.brand-logo-svg` no `TopBar` (sem `.brand-dot`), e que `src/client/public/favicon.svg` e `<link rel="icon"` existem sem URLs `http/https` em `src/client/index.html`.
- [ ] **Step 2:** Rodar `npx vitest run tests/WorkspaceShell.test.ts` para confirmar que o novo teste falha antes da implementação.
- [ ] **Step 3:** Criar `src/client/public/favicon.svg` (emblema arredondado `#141519`, borda `#2c303b`, lapelas `#eef0f5`, gravata `#3d8bff`) e adicionar `<link rel="icon" type="image/svg+xml" href="./favicon.svg" />` em `src/client/index.html`.
- [ ] **Step 4:** Atualizar `src/client/components/TopBar.tsx` substituindo `<span className="brand-dot" />` pelo SVG inline `<svg className="brand-logo-svg" ...>` (`18×15`, lapelas/botões `currentColor` e gravata diamante `var(--accent)`), e atualizar `.brand-logo-svg` em `src/client/styles/theme.css`.
- [ ] **Step 5:** Rodar `npx vitest run tests/WorkspaceShell.test.ts` para confirmar que os testes passam.

---

### Task 4: Reorganizar a Identidade Visual do `README.md`

**Files:**
- Modify: `README.md`

- [ ] **Step 1:** Reorganizar o topo do `README.md` com `albert-header.svg`, faixa de badges `shields.io` na paleta `#19191b` / `#3d8bff` e barra de navegação rápida.
- [ ] **Step 2:** Manter abertura fluida + `albert-studio.png` e converter *A Carta de Serviços* em uma grade limpa de 2 colunas por ala (*Recepção & Fluxo*, *Bancada de Imagem & Motion*, *Acabamento & Bordo*).
- [ ] **Step 3:** Integrar *Comparativo Rápido*, *Na Prática* (grid 2×5 + `<details>` de layouts), *Bastidores Técnicos* + callout `[!NOTE]` do Curves, *Instalação e Desenvolvimento* + `[!TIP]` + `<details>` `.zxp`, e finalizar com colofão adaptativo `<picture>` (`albert-logo-dark.svg` / `albert-logo.svg`).

---

### Task 5: Verificação Completa (Testes, Typecheck, Build e Bundle Offline)

- [ ] **Step 1:** Executar `npm test`, `npm run typecheck` e `npm run build` (e validar que `dist/client/favicon.svg` foi gerado e `dist/client/index.html` passa na checagem `!/https?:\/\//i`).
- [ ] **Step 2:** Garantir que arquivos temporários de scratch não sujem o workspace `D:\Albert`.

---

### Task 6: Atualizar GitHub, Commitar e Fazer Push em `main`

- [ ] **Step 1:** Configurar topics do repositório `willzmkv/Albert` com `gh repo edit`.
- [ ] **Step 2:** Conferir `git status` e `git diff --stat`, commitar as alterações (spec, plano, assets, painel e README) em commits limpos e executar `git push origin main`.
- [ ] **Step 3:** Verificar `gh repo view willzmkv/Albert` e `git status` pós-push.
