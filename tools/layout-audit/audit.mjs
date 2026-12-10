// Layout audit: renders the real Albert panels in a private headless Edge (own temp profile, no window, never the live
// Premiere panel) at several panel sizes with fixture data, reports layout problems and saves screenshots.
//   npx vite build --config tools/layout-audit/vite.config.mjs && node tools/layout-audit/audit.mjs [--modules=browse,controls] [--sizes=240x600,...]
// Problems reported: controls clipped by an overflow:hidden ancestor, horizontal page overflow, interactive controls
// overlapping each other, tiny hit targets, and ellipsised text with no title/aria-label to recover it.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EDIT_STATE, FIXTURE_STATE, FOLIO_STATE } from './fixtures.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const siteDir = path.join(root, '.layout-audit', 'site');
const shotsDir = path.join(root, '.layout-audit', 'shots');
const arg = (name, fallback) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? '').split('=').slice(1).join('=') || fallback;

// plain names are workspace modules; the rest open an overlay or seed extra state on top of a module
const SCENARIOS = {
  settings: { tab: 'browse', setup: 'st.getState().setSettingsOpen(true);' },
  concierge: { tab: 'browse', setup: "st.getState().openConcierge('concierge');" },
  'valet-editor': { tab: 'valet', setup: 'st.getState().openValetSlotEditor({});' },
  'folio-note': { tab: 'folio', setup: 'st.setState(FOLIO);' },
  'edit-mogrt': { tab: 'edit', setup: 'st.setState(EDIT);' },
  'etiquette-seq': {
    tab: 'etiquette',
    setup: `st.setState({ etiquetteState: { hasSequence: true, sequenceID: 's1', sequenceName: 'Main Interview Sequence With Long Name', projectPath: 'C:/p/Demo.prproj', selectedAudioClips: 3, selectedClipsLocked: 0, tracks: [1,2,3,4,5,6].map((i) => ({ index: i - 1, name: 'Audio ' + i + ' Dialogue Boom Long', clips: i * 2, muted: i === 3, locked: i === 5, targeted: i === 1 })) } });`,
  },
  plates: { tab: 'plates', setup: '' },
  'plates-trays': { tab: 'plates', setup: '', post: "(() => { const head = [...document.querySelectorAll('.plates-section')].pop()?.querySelector('.plates-folder-head'); if (head && head.getAttribute('aria-expanded') === 'false') head.click(); })();" },
  'plates-trays-move': { tab: 'plates', setup: '', post: "(() => { const sec = [...document.querySelectorAll('.plates-section')].pop(); const head = sec?.querySelector('.plates-folder-head'); if (head && head.getAttribute('aria-expanded') === 'false') head.click(); setTimeout(() => {}, 0); const boxes = sec ? [...sec.querySelectorAll('.plates-card-check')] : []; boxes.slice(0, 1).forEach((b) => { if (!b.checked) b.click(); }); })();" },
  'plates-edit': { tab: 'plates', setup: '', post: "document.querySelector('button[aria-label^=\"Edit \"]')?.click();" },
  'valet-pane': { tab: null, setup: "st.getState().executeWorkspaceCommand({ type: 'split', direction: 'vertical', placement: 'after', module: 'valet' });" },
  'valet-dock': { tab: 'browse', setup: 'st.setState({ config: { ...st.getState().config, valetPinnedBottom: true, valetPinnedHeight: 96 } });' },
};
for (const id of ['controls-curves', 'effects-controls', 'effects-curves', 'edit-curves', 'etiquette-folio', 'studio']) {
  SCENARIOS[`preset:${id}`] = { tab: null, setup: `st.getState().applyBuiltinWorkspacePreset('${id}');` };
}
const modules = arg('modules', 'browse,plates,plates-edit,effects,controls,curves,edit,etiquette,folio,settings,concierge,valet-editor,folio-note').split(',');
const sizes = arg('sizes', '180x500,240x600,320x700,480x700,720x500,1100x800')
  .split(',')
  .map((s) => s.split('x').map(Number));
const withShots = arg('shots', '1') !== '0';
const edgePath = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p));
if (!edgePath) throw new Error('No Edge/Chrome found');
if (!fs.existsSync(path.join(siteDir, 'index.html'))) throw new Error('Build the harness first (see header)');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const file = path.join(siteDir, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(siteDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const appUrl = `http://127.0.0.1:${server.address().port}/index.html`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-layout-'));
const debugPort = 9400 + Math.floor(Math.random() * 400);
const edge = spawn(
  edgePath,
  [`--headless=new`, `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu', '--disable-gpu-compositing', 'about:blank'],
  { stdio: 'ignore' },
);
const cleanup = () => {
  try {
    edge.kill();
  } catch {}
  server.close();
  setTimeout(() => fs.rmSync(profile, { recursive: true, force: true }), 1500);
};
process.on('exit', cleanup);

async function getWsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Edge did not start');
}

const ws = new WebSocket(await getWsUrl());
await new Promise((r) => (ws.onopen = r));
let nextId = 1;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  }
};
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
  return res.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: appUrl });
for (let i = 0; i < 80; i++) {
  if (await evaluate('Boolean(window.__albert && document.querySelector("#root")?.children.length)')) break;
  await sleep(150);
}

// ---- in-page analysis -------------------------------------------------------------------------------------------
const ANALYZE = `(() => {
  const issues = [];
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const describe = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '';
    const label = el.getAttribute('aria-label') || el.getAttribute('title') || (el.textContent || '').trim().slice(0, 24);
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (label ? ' "' + label + '"' : '');
  };
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  // How much of an element is actually on screen: its box intersected with the viewport and with every ancestor that
  // clips (hidden, auto or scroll alike).
  const shownFraction = (el) => {
    const r = el.getBoundingClientRect();
    let left = Math.max(r.left, 0), right = Math.min(r.right, vw), top = Math.max(r.top, 0), bottom = Math.min(r.bottom, vh);
    for (let p = el.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const pr = p.getBoundingClientRect();
      if (cs.overflowX !== 'visible') { left = Math.max(left, pr.left); right = Math.min(right, pr.right); }
      if (cs.overflowY !== 'visible') { top = Math.max(top, pr.top); bottom = Math.min(bottom, pr.bottom); }
    }
    return Math.max(0, right - left) * Math.max(0, bottom - top) / (r.width * r.height);
  };
  // an element covered by something else (a modal over the page, a sticky bar over a list) is not really on screen
  const occluded = (el) => {
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    const hit = document.elementFromPoint(x, y);
    return !hit || !(el === hit || el.contains(hit) || hit.contains(el));
  };
  const PRIMARY = /btn-primary|apply-btn|run-btn|footer-insert|etq-run/;
  const interactiveAll = [...document.querySelectorAll('button, [role=button], a[href], input, select, textarea, [role=tab], [role=spinbutton], [role=option], [tabindex]:not([tabindex="-1"])')].filter(visible);
  const interactive = interactiveAll;
  if (document.documentElement.scrollWidth > vw + 1) issues.push({ kind: 'page-h-overflow', detail: 'document is ' + document.documentElement.scrollWidth + 'px wide in a ' + vw + 'px panel' });
  if (document.body.scrollHeight > vh + 1 && getComputedStyle(document.body).overflowY === 'hidden') issues.push({ kind: 'page-v-clipped', detail: 'body content ' + document.body.scrollHeight + 'px in ' + vh + 'px with overflow hidden' });
  // overlapping controls (not parent/child)
  for (let i = 0; i < interactive.length; i++) {
    const a = interactive[i];
    const ra = a.getBoundingClientRect();
    for (let j = i + 1; j < interactive.length; j++) {
      const b = interactive[j];
      if (a.contains(b) || b.contains(a)) continue;
      if (shownFraction(a) < 0.6 || shownFraction(b) < 0.6 || occluded(a) || occluded(b)) continue;
      const rb = b.getBoundingClientRect();
      const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (ox > 2 && oy > 2 && (ox * oy) / Math.min(ra.width * ra.height, rb.width * rb.height) > 0.3) {
        issues.push({ kind: 'overlap', el: describe(a) + '  <->  ' + describe(b) });
      }
    }
  }
  const scrollers = [...document.querySelectorAll('*')].filter((n) => (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1) && /auto|scroll/.test(getComputedStyle(n).overflowX + getComputedStyle(n).overflowY));
  const resetScroll = () => { for (const n of scrollers) { n.scrollTop = 0; n.scrollLeft = 0; } };
  for (const el of interactive) {
    resetScroll();
    const r = el.getBoundingClientRect();
    const before = shownFraction(el);
    if (before < 0.6) {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const after = shownFraction(el);
      if (after < 0.6) issues.push({ kind: 'unreachable', shown: Math.round(after * 100), el: describe(el) });
      else if (PRIMARY.test(el.className)) issues.push({ kind: 'primary-needs-scroll', el: describe(el) });
    } else if ((r.width < 16 || r.height < 16) && !(el.tagName === 'INPUT' && el.type === 'checkbox')) {
      issues.push({ kind: 'tiny-target', size: Math.round(r.width) + 'x' + Math.round(r.height), el: describe(el) });
    }
  }
  // ellipsised text without a way to read it
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.textOverflow !== 'ellipsis' || !visible(el)) continue;
    if (el.scrollWidth > el.clientWidth + 1 && !el.getAttribute('title') && !el.closest('[title]') && !el.getAttribute('aria-label')) {
      issues.push({ kind: 'truncated-no-title', el: describe(el), text: (el.textContent || '').trim().slice(0, 40) });
    }
  }
  resetScroll();
  return issues;
})()`;

const seen = new Map(); // issue signature -> sizes
const report = [];
fs.mkdirSync(shotsDir, { recursive: true });

for (const mod of modules) {
  for (const [w, h] of sizes) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    const scenario = SCENARIOS[mod] ?? { tab: mod, setup: '' };
    await evaluate(`(() => {
      const st = window.__albert.useAlbertStore;
      const FOLIO = ${JSON.stringify(FOLIO_STATE)};
      const EDIT = ${JSON.stringify(EDIT_STATE)};
      window.__baseConfig = window.__baseConfig || st.getState().config;
      st.getState().applyBuiltinWorkspacePreset('single');
      st.setState({ config: { ...window.__baseConfig, language: ${JSON.stringify(arg('lang', 'en'))}, experimentalPanels: true } });
      st.getState().setSettingsOpen(false);
      st.getState().setCommandBarOpen(false);
      st.getState().closeValetSlotEditor();
      st.setState(${JSON.stringify(FIXTURE_STATE)});
      ${scenario.tab ? `st.getState().setActiveTab(${JSON.stringify(scenario.tab)});` : ''}
      ${scenario.setup}
      return true;
    })()`);
    await sleep(350);
    if (scenario.post) {
      await evaluate(scenario.post);
      await sleep(300);
    }
    if (arg('press', '')) {
      for (const key of arg('press', '').split('+')) {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: key === 'Escape' ? 27 : key === 'Tab' ? 9 : 0 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: key === 'Escape' ? 27 : key === 'Tab' ? 9 : 0 });
        await sleep(120);
      }
    }
    if (arg('probe', '')) console.error(`[${mod} ${w}x${h}]`, JSON.stringify(await evaluate(arg('probe', ''))));
    const issues = await evaluate(ANALYZE);
    for (const issue of issues) {
      const sig = `${mod}|${issue.kind}|${issue.el ?? issue.detail}`;
      if (!seen.has(sig)) seen.set(sig, { mod, issue, sizes: [] });
      seen.get(sig).sizes.push(`${w}x${h}`);
    }
    if (withShots) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shotsDir, `${mod.replace(/[^a-z0-9-]/gi, "-")}-${w}x${h}.png`), Buffer.from(shot.data, 'base64'));
    }
    report.push({ mod, size: `${w}x${h}`, issues: issues.length });
  }
}

// ---- keyboard focus scan: Tab through each module and report focusable controls that show no focus indicator ----------
if (arg('focus-scan', '')) {
  const steps = Number(arg('focus-scan', '30'));
  const missing = new Map();
  for (const mod of modules) {
    const scenario = SCENARIOS[mod] ?? { tab: mod, setup: '' };
    await send('Emulation.setDeviceMetricsOverride', { width: 480, height: 700, deviceScaleFactor: 1, mobile: false });
    await evaluate(`(() => { const st = window.__albert.useAlbertStore; const FOLIO = ${JSON.stringify(FOLIO_STATE)}; const EDIT = ${JSON.stringify(EDIT_STATE)};
      st.getState().applyBuiltinWorkspacePreset('single'); st.setState(${JSON.stringify(FIXTURE_STATE)}); ${scenario.tab ? `st.getState().setActiveTab(${JSON.stringify(scenario.tab)});` : ''} ${scenario.setup}; document.activeElement && document.activeElement.blur(); return true; })()`);
    await sleep(400);
    if (scenario.post) { await evaluate(scenario.post); await sleep(300); }
    for (let i = 0; i < steps; i++) {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      const info = await evaluate(`(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const sig = (n) => { const c = getComputedStyle(n); return [c.outlineStyle, c.outlineWidth, c.outlineColor, c.boxShadow, c.borderTopColor, c.backgroundColor, c.color].join('|'); };
        const focused = sig(el);
        const cs = getComputedStyle(el);
        const hasOutline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
        const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().slice(0, 30);
        const cls = String(el.className).split(' ').slice(0, 2).join('.');
        el.blur();
        const blurred = sig(el);
        el.focus({ preventScroll: true });
        return { cls, label, tag: el.tagName.toLowerCase(), indicated: hasOutline || focused !== blurred };
      })()`);
      if (info && !info.indicated) missing.set(`${mod}|${info.tag}.${info.cls} "${info.label}"`, true);
    }
  }
  console.log(JSON.stringify({ focusWithoutIndicator: [...missing.keys()] }, null, 2));
  ws.close();
  cleanup();
  process.exit(0);
}

const byKind = {};
for (const { mod, issue, sizes: s } of seen.values()) {
  (byKind[issue.kind] ??= []).push(`[${mod}] ${issue.el ?? issue.detail}${issue.text ? ` ("${issue.text}")` : ''}${issue.size ? ` ${issue.size}` : ''}${issue.shown !== undefined ? ` (${issue.shown}% visible)` : ''}  @ ${s.join(', ')}`);
}
console.log(JSON.stringify({ counts: report, issues: byKind }, null, 2));
fs.writeFileSync(path.join(root, '.layout-audit', 'report.json'), JSON.stringify({ report, byKind }, null, 2));
ws.close();
cleanup();
process.exit(0);
