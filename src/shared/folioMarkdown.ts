import type { FolioChipRef, FolioLinkItem, FolioTaskItem } from './types';

export const FOLIO_CHIP_SCHEME = 'albertfolio:';
export const LEGACY_CHIP_SCHEME = 'primenotes:';
export const FOLIO_MAX_INDENT = 8;

const TICKS_PER_SECOND = 254016000000;

export interface FolioInlineRun {
  t: 'text' | 'link' | 'img' | 'chip';
  text?: string;
  href?: string;
  src?: string;
  alt?: string;
  kind?: 'time' | 'seq';
  seqId?: string;
  ticks?: string;
  label?: string;
  b?: boolean;
  i?: boolean;
  s?: boolean;
  c?: boolean;
  auto?: 'bare' | 'angle';
}

export type FolioBlockType =
  | 'p'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'bullet'
  | 'number'
  | 'todo'
  | 'quote'
  | 'code'
  | 'hr';

export interface FolioBlock {
  type: FolioBlockType;
  indent?: number;
  checked?: boolean;
  marker?: string;
  numMarker?: '.' | ')';
  numStart?: number;
  lang?: string;
  text?: string;
  inline?: FolioInlineRun[];
  line: number;
}

export interface FolioDocumentAst {
  eol: '\n' | '\r\n';
  blocks: FolioBlock[];
}

export interface FolioScanChipItem extends FolioChipRef {
  blockIndex: number;
  line: number;
}

export interface FolioScanResult {
  tasks: FolioTaskItem[];
  links: FolioLinkItem[];
  chips: FolioScanChipItem[];
}

const FENCE_RE = /^([ \t]{0,3})(`{3,}|~{3,})[ \t]*([^`\s]*)[ \t]*$/;
const HR_RE = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING_RE = /^(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/;
const TODO_RE = /^([ \t]*)([-*+])[ \t]+\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/;
const BULLET_RE = /^([ \t]*)([-*+])(?:[ \t]+(.*)|[ \t]*)$/;
const NUMBER_RE = /^([ \t]*)(\d{1,9})([.)])(?:[ \t]+(.*)|[ \t]*)$/;
const QUOTE_RE = /^[ \t]{0,3}>[ \t]?(.*)$/;
const ESCAPABLE_PUNCT_RE = /^[!-\/:-@\[-`{-~]$/;

export function encodeChipParam(v: string): string {
  return encodeURIComponent(String(v)).replace(/[()!'*]/g, (ch) => {
    return '%' + ch.charCodeAt(0).toString(16).toUpperCase();
  });
}

export function chipHref(chip: Pick<FolioChipRef, 'kind' | 'seqId' | 'ticks'>): string {
  const seqEnc = encodeChipParam(chip.seqId || '');
  if (chip.kind === 'time') {
    const tEnc = encodeChipParam(chip.ticks ?? '0');
    return `${FOLIO_CHIP_SCHEME}time?seq=${seqEnc}&t=${tEnc}`;
  }
  return `${FOLIO_CHIP_SCHEME}seq?id=${seqEnc}`;
}

export function parseChipHref(
  href: string,
): { kind: 'time' | 'seq'; seqId: string; ticks?: string } | null {
  const raw = String(href || '').trim();
  let rest = '';
  if (raw.toLowerCase().startsWith(FOLIO_CHIP_SCHEME)) {
    rest = raw.slice(FOLIO_CHIP_SCHEME.length);
  } else if (raw.toLowerCase().startsWith(LEGACY_CHIP_SCHEME)) {
    rest = raw.slice(LEGACY_CHIP_SCHEME.length);
  } else {
    return null;
  }

  const qIdx = rest.indexOf('?');
  const kindRaw = (qIdx >= 0 ? rest.slice(0, qIdx) : rest).toLowerCase();
  const query = qIdx >= 0 ? rest.slice(qIdx + 1) : '';
  const params: Record<string, string> = {};
  if (query) {
    for (const part of query.split('&')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const k = part.slice(0, eq).toLowerCase();
      const v = part.slice(eq + 1);
      try {
        params[k] = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch {
        params[k] = v;
      }
    }
  }

  if (kindRaw === 'time') {
    return {
      kind: 'time',
      seqId: params.seq ?? params.id ?? '',
      ticks: params.t ?? params.ticks ?? '0',
    };
  }
  if (kindRaw === 'seq') {
    return {
      kind: 'seq',
      seqId: params.id ?? params.seq ?? '',
    };
  }
  return null;
}

export function formatTicksCompact(
  ticksOrTimecode: string | number,
  ticksPerSecond = TICKS_PER_SECOND,
): string {
  let sec = Number.NaN;
  const rawStr = ticksOrTimecode == null ? '' : String(ticksOrTimecode).trim();
  if (/^\d+$/.test(rawStr)) {
    sec = Math.floor(Number(rawStr) / ticksPerSecond);
  } else {
    const tc = /^(\d+)[:;.](\d{1,2})[:;.](\d{1,2})(?:[:;.]\d+)?$/.exec(rawStr);
    if (tc) {
      sec = Number(tc[1]) * 3600 + Number(tc[2]) * 60 + Number(tc[3]);
    }
  }
  if (!Number.isFinite(sec) || sec < 0) return rawStr || '?';
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60) % 60;
  const s = sec % 60;
  const ss = (s < 10 ? '0' : '') + s;
  if (h > 0) {
    const mm = (m < 10 ? '0' : '') + m;
    return `${h}:${mm}:${ss}`;
  }
  return `${m}:${ss}`;
}

export function buildTimeChipLabel(
  ticksOrTimecode: string | number,
  seqName?: string,
): string {
  const shortTc = formatTicksCompact(ticksOrTimecode);
  const cleanSeq = (seqName ?? '').trim();
  return cleanSeq ? `${shortTc} \u00b7 ${cleanSeq}` : shortTc;
}

export function splitTimeChipLabel(label: string): { time: string; seqName: string } {
  const str = String(label ?? '').trim();
  const sep = str.indexOf(' \u00b7 ');
  if (sep >= 0) {
    return {
      time: str.slice(0, sep).trim(),
      seqName: str.slice(sep + 3).trim(),
    };
  }
  return { time: str, seqName: '' };
}

function unescapeMarkdown(text: string): string {
  return text.replace(/\\([!-\/:-@\[-`{-~])/g, '$1');
}

function normalizeUrlScheme(url: string): string {
  return /^www\./i.test(url) ? 'http://' + url : url;
}

function decodeLinkDestEscapes(dest: string): string {
  return unescapeMarkdown(
    dest.replace(/%(20|28|29|3C|3E)/gi, (_m, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    ),
  );
}

function parseLinkOrImageAt(
  src: string,
  bracketPos: number,
): { label: string; dest: string; end: number } | null {
  if (src[bracketPos] !== '[') return null;

  // Find matching ']' handling backslash escapes & balanced brackets / code spans
  let i = bracketPos + 1;
  let depth = 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === '`') {
      const m = /^`+/.exec(src.slice(i));
      const len = m ? m[0].length : 1;
      const close = findClosingBackticks(src, i + len, len);
      if (close >= 0) {
        i = close;
        continue;
      }
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') depth -= 1;
    i += 1;
  }
  if (depth !== 0) return null;
  const label = src.slice(bracketPos + 1, i - 1);
  if (src[i] !== '(') return null;

  let j = i + 1;
  while (j < src.length && (src[j] === ' ' || src[j] === '\t')) j += 1;

  let dest = '';
  if (src[j] === '<') {
    j += 1;
    const start = j;
    while (j < src.length && src[j] !== '>') {
      if (src[j] === '\\' && j + 1 < src.length) {
        j += 2;
        continue;
      }
      j += 1;
    }
    if (src[j] !== '>') return null;
    dest = src.slice(start, j);
    j += 1;
  } else {
    let parenDepth = 0;
    const start = j;
    while (j < src.length) {
      const ch = src[j];
      if (ch === '\\' && j + 1 < src.length) {
        j += 2;
        continue;
      }
      if (ch === '(') {
        parenDepth += 1;
      } else if (ch === ')') {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      } else if (ch === ' ' || ch === '\t') {
        break;
      }
      j += 1;
    }
    dest = src.slice(start, j);
  }

  while (j < src.length && (src[j] === ' ' || src[j] === '\t')) j += 1;
  // Optional quoted title "..." or '...'
  if (src[j] === '"' || src[j] === "'") {
    const quote = src[j];
    j += 1;
    while (j < src.length && src[j] !== quote) {
      if (src[j] === '\\' && j + 1 < src.length) j += 2;
      else j += 1;
    }
    if (src[j] === quote) j += 1;
    while (j < src.length && (src[j] === ' ' || src[j] === '\t')) j += 1;
  }

  if (src[j] !== ')') return null;
  return { label, dest: decodeLinkDestEscapes(dest), end: j + 1 };
}

function findClosingBackticks(src: string, start: number, count: number): number {
  let i = start;
  while (i < src.length) {
    if (src[i] === '`') {
      const m = /^`+/.exec(src.slice(i));
      const len = m ? m[0].length : 1;
      if (len === count) return i + len;
      i += len;
    } else {
      i += 1;
    }
  }
  return -1;
}

function isUnicodeWhitespaceOrStart(ch: string): boolean {
  return ch === '' || /\s/.test(ch);
}

function isPunctChar(ch: string): boolean {
  return ch !== '' && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(ch);
}

interface InlineToken {
  k: 'text' | 'code' | 'img' | 'link' | 'chip' | 'delim';
  v?: string;
  src?: string;
  alt?: FolioInlineRun[];
  href?: string;
  text?: string;
  auto?: 'bare' | 'angle';
  kind?: 'time' | 'seq';
  seqId?: string;
  ticks?: string;
  label?: string;
  ch?: string;
  n?: number;
  orig?: number;
  open?: boolean;
  close?: boolean;
}

function tokenizeInline(src: string, preserveBareText = false): InlineToken[] {
  const tokens: InlineToken[] = [];
  let buf = '';

  function flushBuf(): void {
    if (buf) {
      tokens.push({ k: 'text', v: buf });
      buf = '';
    }
  }

  let i = 0;
  while (i < src.length) {
    const ch = src[i];

    // Escaped ASCII punctuation
    if (ch === '\\' && i + 1 < src.length && ESCAPABLE_PUNCT_RE.test(src[i + 1])) {
      buf += src[i + 1];
      i += 2;
      continue;
    }

    // Inline code span
    if (ch === '`') {
      const m = /^`+/.exec(src.slice(i));
      const openLen = m ? m[0].length : 1;
      const closeEnd = findClosingBackticks(src, i + openLen, openLen);
      if (closeEnd < 0) {
        buf += '`'.repeat(openLen);
        i += openLen;
        continue;
      }
      let codeVal = src.slice(i + openLen, closeEnd - openLen);
      if (
        codeVal.length > 1 &&
        codeVal[0] === ' ' &&
        codeVal[codeVal.length - 1] === ' ' &&
        /\S/.test(codeVal)
      ) {
        codeVal = codeVal.slice(1, -1);
      }
      flushBuf();
      tokens.push({ k: 'code', v: codeVal });
      i = closeEnd;
      continue;
    }

    // Image ![alt](src)
    if (ch === '!' && src[i + 1] === '[') {
      const parsed = parseLinkOrImageAt(src, i + 1);
      if (parsed) {
        flushBuf();
        tokens.push({
          k: 'img',
          src: parsed.dest,
          alt: parseInline(parsed.label),
        });
        i = parsed.end;
        continue;
      }
    }

    // Link [text](href) or Folio/PrimeNotes chip
    if (ch === '[') {
      const parsed = parseLinkOrImageAt(src, i);
      if (parsed) {
        flushBuf();
        const chip = parseChipHref(parsed.dest);
        if (chip) {
          tokens.push({
            k: 'chip',
            kind: chip.kind,
            seqId: chip.seqId,
            ticks: chip.ticks,
            label: unescapeMarkdown(parsed.label),
          });
        } else {
          tokens.push({
            k: 'link',
            href: parsed.dest,
            text: unescapeMarkdown(parsed.label),
          });
        }
        i = parsed.end;
        continue;
      }
    }

    // Angle autolink <https://...>
    if (ch === '<') {
      const angleMatch = /^<(https?:\/\/[^\s<>]+|ftp:\/\/[^\s<>]+)>/i.exec(src.slice(i));
      if (angleMatch) {
        flushBuf();
        tokens.push({
          k: 'link',
          href: angleMatch[1],
          text: angleMatch[1],
          auto: 'angle',
        });
        i += angleMatch[0].length;
        continue;
      }
    }

    // Bare URL (http://, https://, www.) outside links/code
    if (!preserveBareText && (ch === 'h' || ch === 'H' || ch === 'w' || ch === 'W')) {
      const prev = i > 0 ? src[i - 1] : '';
      if (prev === '' || /[\s(["']/.test(prev)) {
        const bare = matchBareUrl(src, i);
        if (bare) {
          flushBuf();
          tokens.push({
            k: 'link',
            href: normalizeUrlScheme(bare),
            text: bare,
            auto: 'bare',
          });
          i += bare.length;
          continue;
        }
      }
    }

    // CommonMark / GFM emphasis & strikethrough delimiters
    if (ch === '*' || ch === '_' || ch === '~') {
      let runLen = 1;
      while (i + runLen < src.length && src[i + runLen] === ch) runLen += 1;

      const prevCh = i > 0 ? src[i - 1] : '';
      const nextCh = i + runLen < src.length ? src[i + runLen] : '';
      const prevWs = isUnicodeWhitespaceOrStart(prevCh);
      const nextWs = isUnicodeWhitespaceOrStart(nextCh);
      const prevPunct = isPunctChar(prevCh);
      const nextPunct = isPunctChar(nextCh);

      const leftFlanking = !nextWs && (!nextPunct || prevWs || prevPunct);
      const rightFlanking = !prevWs && (!prevPunct || nextWs || nextPunct);

      let canOpen = leftFlanking;
      let canClose = rightFlanking;
      if (ch === '_') {
        canOpen = leftFlanking && (!rightFlanking || prevPunct);
        canClose = rightFlanking && (!leftFlanking || nextPunct);
      } else if (ch === '~') {
        if (runLen !== 2) {
          canOpen = false;
          canClose = false;
        }
      }

      if (!canOpen && !canClose) {
        buf += ch.repeat(runLen);
      } else {
        flushBuf();
        tokens.push({
          k: 'delim',
          ch,
          n: runLen,
          orig: runLen,
          open: canOpen,
          close: canClose,
        });
      }
      i += runLen;
      continue;
    }

    buf += ch;
    i += 1;
  }

  flushBuf();
  return tokens;
}

export function matchBareUrl(src: string, pos: number): string | null {
  const m = /^((?:https?:\/\/|www\.)[^\s<>\]"']+)/i.exec(src.slice(pos));
  if (!m) return null;
  let url = m[1];
  // Trim trailing punctuation not balanced by parentheses
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?') {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url || null;
}

interface MarkedNode {
  k: string;
  v?: string;
  m?: 'b' | 'i' | 's';
  kids?: MarkedNode[];
  src?: string;
  alt?: FolioInlineRun[];
  href?: string;
  text?: string;
  auto?: 'bare' | 'angle';
  kind?: 'time' | 'seq';
  seqId?: string;
  ticks?: string;
  label?: string;
}

function tokenToNode(tok: InlineToken): MarkedNode {
  if (tok.k === 'delim') {
    return { k: 'text', v: (tok.ch ?? '').repeat(tok.n ?? 0) };
  }
  return tok as MarkedNode;
}

function applyEmphasisDelimiters(tokens: InlineToken[]): MarkedNode[] {
  const list: Array<InlineToken | MarkedNode> = tokens.slice();

  for (let i = 0; i < list.length; i += 1) {
    const closer = list[i] as InlineToken;
    if (closer.k !== 'delim' || !closer.close) continue;

    while ((closer.n ?? 0) > 0) {
      let openerIdx = -1;
      for (let j = i - 1; j >= 0; j -= 1) {
        const cand = list[j] as InlineToken;
        if (cand.k !== 'delim' || cand.ch !== closer.ch || !cand.open || (cand.n ?? 0) === 0) {
          continue;
        }
        if (closer.ch === '~') {
          if (cand.n !== 2 || closer.n !== 2) continue;
        } else if (
          (cand.close || closer.open) &&
          ((cand.orig ?? 0) + (closer.orig ?? 0)) % 3 === 0 &&
          !((cand.orig ?? 0) % 3 === 0 && (closer.orig ?? 0) % 3 === 0)
        ) {
          // CommonMark Rule of 3
          continue;
        }
        openerIdx = j;
        break;
      }

      if (openerIdx < 0) break;

      const opener = list[openerIdx] as InlineToken;
      const take = closer.ch === '~' ? 2 : (opener.n ?? 0) >= 2 && (closer.n ?? 0) >= 2 ? 2 : 1;
      const mark: 'b' | 'i' | 's' = closer.ch === '~' ? 's' : take === 2 ? 'b' : 'i';

      opener.n = (opener.n ?? 0) - take;
      closer.n = (closer.n ?? 0) - take;

      const innerNodes = list.slice(openerIdx + 1, i).map((x) =>
        x.k === 'mark' ? (x as MarkedNode) : tokenToNode(x as InlineToken),
      );
      list.splice(openerIdx + 1, i - openerIdx - 1, {
        k: 'mark',
        m: mark,
        kids: innerNodes,
      });
      i = openerIdx + 2;
    }
  }

  return list.map((x) => (x.k === 'mark' ? (x as MarkedNode) : tokenToNode(x as InlineToken)));
}

function flattenMarkedNodes(
  nodes: MarkedNode[],
  marks: { b?: boolean; i?: boolean; s?: boolean },
  out: FolioInlineRun[],
): void {
  for (const node of nodes) {
    if (node.k === 'mark' && node.m) {
      flattenMarkedNodes(
        node.kids ?? [],
        { ...marks, [node.m]: true },
        out,
      );
      continue;
    }
    if (node.k === 'text' && node.v) {
      out.push({
        t: 'text',
        text: node.v,
        ...(marks.b ? { b: true } : {}),
        ...(marks.i ? { i: true } : {}),
        ...(marks.s ? { s: true } : {}),
      });
      continue;
    }
    if (node.k === 'code') {
      out.push({ t: 'text', text: node.v ?? '', c: true });
      continue;
    }
    if (node.k === 'link') {
      out.push({
        t: 'link',
        text: node.text ?? '',
        href: node.href ?? '',
        ...(node.auto ? { auto: node.auto } : {}),
        ...(marks.b ? { b: true } : {}),
        ...(marks.i ? { i: true } : {}),
        ...(marks.s ? { s: true } : {}),
      });
      continue;
    }
    if (node.k === 'img') {
      out.push({
        t: 'img',
        src: node.src ?? '',
        alt: inlineToPlain(node.alt ?? []),
      });
      continue;
    }
    if (node.k === 'chip') {
      out.push({
        t: 'chip',
        kind: node.kind ?? 'time',
        seqId: node.seqId ?? '',
        ...(node.ticks !== undefined ? { ticks: node.ticks } : {}),
        label: node.label ?? '',
      });
    }
  }
}

export function normalizeRuns(runs: ReadonlyArray<FolioInlineRun>): FolioInlineRun[] {
  const out: FolioInlineRun[] = [];
  for (const r of runs) {
    if (!r) continue;
    if (r.t === 'text') {
      const text = String(r.text ?? '');
      if (!text) continue;
      const b = !!r.b;
      const i = !!r.i;
      const s = !!r.s;
      const c = !!r.c;
      const prev = out[out.length - 1];
      if (
        prev &&
        prev.t === 'text' &&
        !!prev.c === c &&
        (c || (!!prev.b === b && !!prev.i === i && !!prev.s === s))
      ) {
        prev.text = (prev.text ?? '') + text;
      } else {
        out.push({
          t: 'text',
          text,
          ...(c ? { c: true } : {}),
          ...(!c && b ? { b: true } : {}),
          ...(!c && i ? { i: true } : {}),
          ...(!c && s ? { s: true } : {}),
        });
      }
      continue;
    }
    out.push({ ...r });
  }
  return out;
}

export function parseInline(src: string): FolioInlineRun[] {
  const tokens = tokenizeInline(String(src ?? ''));
  const marked = applyEmphasisDelimiters(tokens);
  const runs: FolioInlineRun[] = [];
  flattenMarkedNodes(marked, {}, runs);
  return normalizeRuns(runs);
}

export function inlineToPlain(runs: ReadonlyArray<FolioInlineRun>): string {
  let out = '';
  for (const r of runs) {
    if (r.t === 'text' || r.t === 'link') out += r.text ?? '';
    else if (r.t === 'chip') out += r.label ?? '';
    else if (r.t === 'img') out += r.alt ?? '';
  }
  return out;
}

function runKey(runs: ReadonlyArray<FolioInlineRun>): string {
  return JSON.stringify(
    runs.map((r) => [
      r.t,
      r.text ?? '',
      r.href ?? '',
      r.src ?? '',
      r.alt ?? '',
      r.kind ?? '',
      r.seqId ?? '',
      r.ticks ?? '',
      r.label ?? '',
      !!r.b,
      !!r.i,
      !!r.s,
      !!r.c,
    ]),
  );
}

function escapeTextSegment(
  text: string,
  escapeLevel: 'minimal' | 'standard' | 'aggressive' = 'standard',
): string {
  if (escapeLevel === 'minimal') {
    return text.replace(/\\/g, '\\\\');
  }
  let out = text.replace(/([\\`[\]<>!*_~])/g, '\\$1');
  if (escapeLevel === 'aggressive') {
    out = out.replace(/([#+\-.()])/g, '\\$1');
  }
  return out;
}

function escapeLabel(label: string): string {
  return label.replace(/([\\[\]])/g, '\\$1');
}

function escapeLinkDest(dest: string): string {
  return String(dest)
    .replace(/\\/g, '\\\\')
    .replace(/[\s()<>]/g, (ch) => {
      return '%' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
    });
}

function serializeCodeSpan(text: string): string {
  let maxRun = 0;
  const re = /`+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length > maxRun) maxRun = m[0].length;
  }
  const fence = '`'.repeat(maxRun + 1);
  const needsPad =
    text.startsWith('`') ||
    text.endsWith('`') ||
    (text.startsWith(' ') && text.endsWith(' ') && /\S/.test(text));
  return fence + (needsPad ? ' ' : '') + text + (needsPad ? ' ' : '') + fence;
}

function delimiterForMark(mark: 'b' | 'i' | 's', styleIdx: number): string {
  if (mark === 'b') return styleIdx >= 2 ? '__' : '**';
  if (mark === 'i') return styleIdx % 2 === 1 ? '_' : '*';
  return '~~';
}

function renderRunsWithStyle(
  runs: FolioInlineRun[],
  escapeLevel: 'minimal' | 'standard' | 'aggressive',
  styleIdx: number,
): string {
  let out = '';
  const openMarks: Array<'b' | 'i' | 's'> = [];

  for (let idx = 0; idx < runs.length; idx += 1) {
    const r = runs[idx];
    const want: Array<'b' | 'i' | 's'> =
      r.t === 'text' && !r.c
        ? (['b', 'i', 's'] as const).filter((m) => !!r[m])
        : r.t === 'link'
          ? (['b', 'i', 's'] as const).filter((m) => !!r[m])
          : [];

    let common = 0;
    while (common < openMarks.length && want.includes(openMarks[common])) {
      common += 1;
    }
    for (let k = openMarks.length - 1; k >= common; k -= 1) {
      out += delimiterForMark(openMarks[k], styleIdx);
    }
    openMarks.length = common;

    for (const m of want) {
      if (!openMarks.includes(m)) {
        out += delimiterForMark(m, styleIdx);
        openMarks.push(m);
      }
    }

    if (r.t === 'text') {
      out += r.c ? serializeCodeSpan(r.text ?? '') : escapeTextSegment(r.text ?? '', escapeLevel);
    } else if (r.t === 'img') {
      out += `![${escapeLabel(r.alt ?? '')}](${escapeLinkDest(r.src ?? '')})`;
    } else if (r.t === 'chip') {
      const href = chipHref({ kind: r.kind ?? 'time', seqId: r.seqId ?? '', ticks: r.ticks });
      out += `[${escapeLabel(r.label ?? '')}](${href})`;
    } else if (r.t === 'link') {
      const href = r.href ?? '';
      const text = r.text ?? '';
      const matchesBare = text === href || (normalizeUrlScheme(text) === href && /^www\./i.test(text));
      if (matchesBare && r.auto !== 'angle' && matchBareUrl(text, 0) === text) {
        out += text;
      } else if (text === href && /^(?:https?|ftp):\/\/[^\s<>]*$/i.test(href)) {
        out += `<${href}>`;
      } else {
        out += `[${escapeLabel(text)}](${escapeLinkDest(href)})`;
      }
    }
  }

  for (let k = openMarks.length - 1; k >= 0; k -= 1) {
    out += delimiterForMark(openMarks[k], styleIdx);
  }
  return out;
}

export function serializeInline(rawRuns: ReadonlyArray<FolioInlineRun>): string {
  const canonical = normalizeRuns(rawRuns);
  if (canonical.length === 0) return '';
  const targetKey = runKey(canonical);

  const levels: ReadonlyArray<'minimal' | 'standard' | 'aggressive'> = [
    'minimal',
    'standard',
    'aggressive',
  ];
  for (const level of levels) {
    for (let style = 0; style < 4; style += 1) {
      const candidate = renderRunsWithStyle(canonical, level, style);
      if (runKey(parseInline(candidate)) === targetKey) {
        return candidate;
      }
    }
  }
  return renderRunsWithStyle(canonical, 'aggressive', 0);
}

export function markdownToDoc(markdown: string): FolioDocumentAst {
  const str = String(markdown ?? '').replace(/^\ufeff/, '');
  const eol: '\n' | '\r\n' = /\r\n/.test(str) ? '\r\n' : '\n';
  const lines = str.split(/\r?\n/);
  const blocks: FolioBlock[] = [];

  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li];

    // Fenced code block
    const fMatch = FENCE_RE.exec(line);
    if (fMatch) {
      const fence = fMatch[2];
      const fenceChar = fence[0];
      const fenceLen = fence.length;
      const lang = (fMatch[3] || '').trim();
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar === '`' ? '`' : '~'}{${fenceLen},}[ \\t]*$`);
      const codeLines: string[] = [];
      let endIdx = lines.length - 1;
      for (let j = li + 1; j < lines.length; j += 1) {
        if (closeRe.test(lines[j])) {
          endIdx = j;
          break;
        }
        codeLines.push(lines[j]);
      }
      blocks.push({
        type: 'code',
        lang,
        text: codeLines.join('\n'),
        line: li,
      });
      li = endIdx;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr', line: li });
      continue;
    }

    const hMatch = HEADING_RE.exec(line);
    if (hMatch) {
      const level = hMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({
        type: (`h${level}`) as FolioBlockType,
        inline: parseInline(hMatch[2] ?? ''),
        line: li,
      });
      continue;
    }

    const todoMatch = TODO_RE.exec(line);
    if (todoMatch) {
      const indent = Math.min(FOLIO_MAX_INDENT, Math.floor(todoMatch[1].replace(/\t/g, '  ').length / 2));
      blocks.push({
        type: 'todo',
        indent,
        marker: todoMatch[2],
        checked: todoMatch[3].toLowerCase() === 'x',
        inline: parseInline(todoMatch[4] ?? ''),
        line: li,
      });
      continue;
    }

    const bulletMatch = BULLET_RE.exec(line);
    if (bulletMatch) {
      const indent = Math.min(FOLIO_MAX_INDENT, Math.floor(bulletMatch[1].replace(/\t/g, '  ').length / 2));
      blocks.push({
        type: 'bullet',
        indent,
        marker: bulletMatch[2],
        inline: parseInline(bulletMatch[3] ?? ''),
        line: li,
      });
      continue;
    }

    const numMatch = NUMBER_RE.exec(line);
    if (numMatch) {
      const indent = Math.min(FOLIO_MAX_INDENT, Math.floor(numMatch[1].replace(/\t/g, '  ').length / 2));
      blocks.push({
        type: 'number',
        indent,
        numStart: Number(numMatch[2]),
        numMarker: numMatch[3] === ')' ? ')' : '.',
        inline: parseInline(numMatch[4] ?? ''),
        line: li,
      });
      continue;
    }

    const quoteMatch = QUOTE_RE.exec(line);
    if (quoteMatch) {
      blocks.push({
        type: 'quote',
        inline: parseInline(quoteMatch[1] ?? ''),
        line: li,
      });
      continue;
    }

    blocks.push({
      type: 'p',
      inline: parseInline(line),
      line: li,
    });
  }

  return { eol, blocks };
}

export function docToMarkdown(doc: FolioDocumentAst): string {
  const eol = doc.eol === '\r\n' ? '\r\n' : '\n';
  const counters = new Array(FOLIO_MAX_INDENT + 1).fill(0);
  const lines: string[] = [];

  for (const blk of doc.blocks) {
    if (blk.type !== 'number') {
      if (blk.type !== 'bullet' && blk.type !== 'todo') {
        counters.fill(0);
      }
    }

    if (blk.type === 'code') {
      const body = blk.text ?? '';
      let maxTicks = 2;
      const re = /`+/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(body)) !== null) {
        if (m[0].length > maxTicks) maxTicks = m[0].length;
      }
      const fence = '`'.repeat(Math.max(3, maxTicks + 1));
      lines.push(`${fence}${blk.lang ?? ''}`);
      if (body.length > 0) {
        lines.push(...body.split(/\r?\n/));
      }
      lines.push(fence);
      continue;
    }

    if (blk.type === 'hr') {
      lines.push('---');
      continue;
    }

    const content = serializeInline(blk.inline ?? []);
    if (blk.type.startsWith('h')) {
      const lvl = Number(blk.type.slice(1)) || 1;
      lines.push(content ? `${'#'.repeat(lvl)} ${content}` : '#'.repeat(lvl));
      continue;
    }

    const indent = Math.max(0, Math.min(FOLIO_MAX_INDENT, blk.indent ?? 0));
    const pad = '  '.repeat(indent);

    if (blk.type === 'todo') {
      const mark = blk.marker === '*' || blk.marker === '+' ? blk.marker : '-';
      const box = blk.checked ? '[x]' : '[ ]';
      lines.push(content ? `${pad}${mark} ${box} ${content}` : `${pad}${mark} ${box}`);
      continue;
    }

    if (blk.type === 'bullet') {
      const mark = blk.marker === '*' || blk.marker === '+' ? blk.marker : '-';
      lines.push(content ? `${pad}${mark} ${content}` : `${pad}${mark}`);
      continue;
    }

    if (blk.type === 'number') {
      for (let d = indent + 1; d < counters.length; d += 1) counters[d] = 0;
      const num = blk.numStart && blk.numStart > 0 && counters[indent] === 0
        ? blk.numStart
        : counters[indent] + 1;
      counters[indent] = num;
      const delim = blk.numMarker === ')' ? ')' : '.';
      lines.push(content ? `${pad}${num}${delim} ${content}` : `${pad}${num}${delim}`);
      continue;
    }

    if (blk.type === 'quote') {
      lines.push(content ? `> ${content}` : '>');
      continue;
    }

    lines.push(content);
  }

  return lines.join(eol);
}

export function scanMarkdownDocument(markdown: string): FolioScanResult {
  const doc = markdownToDoc(markdown);
  const tasks: FolioTaskItem[] = [];
  const links: FolioLinkItem[] = [];
  const chips: FolioScanChipItem[] = [];

  for (let bIdx = 0; bIdx < doc.blocks.length; bIdx += 1) {
    const blk = doc.blocks[bIdx];
    if (blk.type === 'todo') {
      tasks.push({
        line: blk.line,
        blockIndex: bIdx,
        checked: !!blk.checked,
        text: inlineToPlain(blk.inline ?? []).trim(),
      });
    }
    if (!blk.inline) continue;
    for (const run of blk.inline) {
      if (run.t === 'link') {
        links.push({
          blockIndex: bIdx,
          text: run.text ?? '',
          href: run.href ?? '',
        });
      } else if (run.t === 'chip') {
        chips.push({
          blockIndex: bIdx,
          line: blk.line,
          kind: run.kind ?? 'time',
          seqId: run.seqId ?? '',
          ...(run.ticks !== undefined ? { ticks: run.ticks } : {}),
          label: run.label ?? '',
        });
      }
    }
  }

  return { tasks, links, chips };
}

export function toggleMarkdownTaskLine(
  markdown: string,
  lineIndex: number,
  checked: boolean,
): string | null {
  if (!Number.isInteger(lineIndex) || lineIndex < 0) return null;
  const parts = String(markdown ?? '').split(/(\r?\n)/);
  const slot = lineIndex * 2;
  if (slot >= parts.length) return null;
  const target = parts[slot].replace(/^\ufeff/, '');
  if (!TODO_RE.test(target)) return null;
  parts[slot] = parts[slot].replace(/\[[ xX]\]/, checked ? '[x]' : '[ ]');
  return parts.join('');
}

export function extractMarkdownTitleAndPreview(
  markdown: string,
  fallbackTitle = 'Sem título',
): { title: string; preview: string } {
  const doc = markdownToDoc(markdown);
  const lines: string[] = [];
  for (const blk of doc.blocks) {
    const raw =
      blk.type === 'code'
        ? (blk.text ?? '')
        : inlineToPlain(blk.inline ?? []);
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (clean) lines.push(clean);
    if (lines.length >= 3) break;
  }
  const title = lines[0] ? lines[0].slice(0, 80) : fallbackTitle;
  const preview = lines.slice(1).join(' \u00b7 ').slice(0, 140);
  return { title, preview };
}
