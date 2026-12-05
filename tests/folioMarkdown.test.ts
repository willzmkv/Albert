import { describe, expect, it } from 'vitest';
import {
  buildTimeChipLabel,
  chipHref,
  docToMarkdown,
  extractMarkdownTitleAndPreview,
  formatTicksCompact,
  markdownToDoc,
  parseChipHref,
  parseInline,
  scanMarkdownDocument,
  serializeInline,
  toggleMarkdownTaskLine,
} from '../src/shared/folioMarkdown';

describe('folioMarkdown', () => {
  it('round-trips blocks, nested lists (depth <= 8), CRLF, and code blocks with backticks', () => {
    const source = [
      '# Episódio 12',
      '',
      '- [ ] Revisar corte inicial',
      '  - [x] Ajustar **áudio** e *ganho* ~~antigo~~',
      '1. Passo um',
      '  1. Subpasso A',
      '> Observação do diretor',
      '```ts',
      'const s = `backticks inside`;',
      '```',
      '---',
    ].join('\r\n');

    const doc = markdownToDoc(source);
    expect(doc.eol).toBe('\r\n');
    expect(doc.blocks[0].type).toBe('h1');
    expect(doc.blocks[2].type).toBe('todo');
    expect(doc.blocks[3].indent).toBe(1);
    expect(doc.blocks[3].checked).toBe(true);
    expect(doc.blocks[7].type).toBe('code');
    expect(doc.blocks[7].text).toBe('const s = `backticks inside`;');

    const out = docToMarkdown(doc);
    expect(out).toContain('\r\n');
    const doc2 = markdownToDoc(out);
    expect(doc2.blocks.map((b) => b.type)).toEqual(doc.blocks.map((b) => b.type));
  });

  it('supports albertfolio: and legacy primenotes: chips including parens in labels', () => {
    const href = chipHref({ kind: 'time', seqId: 'seq-abc', ticks: '15240960000000' });
    expect(href).toBe('albertfolio:time?seq=seq-abc&t=15240960000000');
    expect(parseChipHref(href)).toEqual({
      kind: 'time',
      seqId: 'seq-abc',
      ticks: '15240960000000',
    });

    // Backward compatibility with legacy PrimeNotes notes
    expect(parseChipHref('primenotes:seq?id=seq%20(1)')).toEqual({
      kind: 'seq',
      seqId: 'seq (1)',
    });

    const label = buildTimeChipLabel('16511040000000', 'Cena (01)');
    expect(label).toBe('1:05 · Cena (01)');
    expect(formatTicksCompact('00:02:15:10')).toBe('2:15');

    const md = `Veja [${label}](${href}) e [Legacy](primenotes:seq?id=s2)`;
    const runs = parseInline(md);
    const chips = runs.filter((r) => r.t === 'chip');
    expect(chips).toHaveLength(2);
    expect(chips[0].seqId).toBe('seq-abc');
    expect(chips[0].ticks).toBe('15240960000000');
    expect(chips[0].label).toBe('1:05 · Cena (01)');
    expect(chips[1].kind).toBe('seq');
    expect(chips[1].seqId).toBe('s2');

    // Serialize emits albertfolio: cleanly
    expect(serializeInline(chips.slice(0, 1))).toContain('albertfolio:time?seq=seq-abc');
  });

  it('toggles specific CRLF/LF task lines without altering surrounding formatting', () => {
    const md = 'Intro\r\n- [ ] Tarefa A\r\n  - [x] Tarefa B\r\nOutro';
    const toggled = toggleMarkdownTaskLine(md, 1, true);
    expect(toggled).toBe('Intro\r\n- [x] Tarefa A\r\n  - [x] Tarefa B\r\nOutro');
    expect(toggleMarkdownTaskLine(md, 0, true)).toBeNull();
    expect(toggleMarkdownTaskLine(md, 99, true)).toBeNull();
  });

  it('scans tasks, links, chips, title, and preview accurately', () => {
    const md = [
      '# Roteiro Final',
      'Confira https://albert.dev e [Referência](https://example.com)',
      '- [ ] Corrigir cor em [0:12 · Principal](albertfolio:time?seq=s1&t=3048192000000)',
      '- [x] Exportar WAV',
    ].join('\n');

    const scan = scanMarkdownDocument(md);
    expect(scan.tasks).toHaveLength(2);
    expect(scan.tasks[0].checked).toBe(false);
    expect(scan.tasks[0].line).toBe(2);
    expect(scan.tasks[1].checked).toBe(true);
    expect(scan.links.map((l) => l.href)).toEqual([
      'https://albert.dev',
      'https://example.com',
    ]);
    expect(scan.chips).toHaveLength(1);
    expect(scan.chips[0].ticks).toBe('3048192000000');

    const meta = extractMarkdownTitleAndPreview(md);
    expect(meta.title).toBe('Roteiro Final');
    expect(meta.preview).toContain('albert.dev');
  });

  it('preserves punctuation like Pop!_OS without injecting unnecessary backslashes', () => {
    const md = '# Pop!_OS: Seria interessante deixar o texto quebrar normalmente!';
    const doc = markdownToDoc(md);
    const out = docToMarkdown(doc);
    expect(out).toBe(md);
    expect(out).not.toContain('\\!');
    expect(out).not.toContain('\\_');
  });

  it('preserves spaces while typing titles (H1-H6)', () => {
    const typingTitle = '# Meu Título ';
    const doc = markdownToDoc(typingTitle);
    expect(doc.blocks[0].type).toBe('h1');
    expect(docToMarkdown(doc)).toBe(typingTitle);
  });
});
