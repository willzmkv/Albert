import { describe, expect, it } from 'vitest';
import {
  chipHref,
  docToMarkdown,
  extractMarkdownTitleAndPreview,
  formatTicksCompact,
  inlineToPlain,
  markdownToDoc,
  matchBareUrl,
  normalizeRuns,
  parseChipHref,
  parseInline,
  scanMarkdownDocument,
  serializeInline,
  splitTimeChipLabel,
  buildTimeChipLabel,
  toggleMarkdownTaskLine,
} from '../src/shared/folioMarkdown';

// Folio notes are the user's own writing: whatever the editor parses and writes back must keep the text and be stable.

const INLINE_SAMPLES = [
  'plain text',
  '**bold** and *italic* and ~~gone~~ and `code`',
  '***bold italic***',
  '**bold *nested italic* bold**',
  '_under_ and __double__',
  'snake_case_word and 2*3*4',
  '`` code with ` backtick ``',
  '```triple``` end',
  'unclosed `tick',
  'unclosed **bold',
  '[link](https://example.com)',
  '[link with (parens)](https://example.com/a_(b))',
  '[titled](https://example.com "Title here")',
  '[angle](<https://example.com/a b>)',
  '![alt text](imagens/a.png)',
  '![alt](<imagens/with space.png>)',
  '<https://example.com/auto>',
  'bare https://example.com/path?x=1&y=2 url, and (https://example.com/p_(q)) wrapped.',
  'trailing punctuation https://example.com/a.',
  '\\*escaped\\* \\[brackets\\] \\`tick\\`',
  'a < b > c & d',
  '[time](albertfolio:time?seq=abc&ticks=254016000000)',
  '[seq](albertfolio:seq?id=abc)',
  'emoji 😀 and acentuação çãõ',
  '# not a heading inline',
  '[[nested]] [brackets]',
  '[](empty) and [text]()',
  '*',
  '**',
  '`',
  '![',
  '[a](',
  '\\',
  '',
];

describe('inline markdown: parse -> serialize -> parse is stable and keeps the text', () => {
  for (const sample of INLINE_SAMPLES) {
    it(JSON.stringify(sample), () => {
      const runs = parseInline(sample);
      const written = serializeInline(runs);
      const again = parseInline(written);
      expect(normalizeRuns(again)).toEqual(normalizeRuns(runs));
      expect(inlineToPlain(again)).toBe(inlineToPlain(runs));
      // writing what was written must not change it any more
      expect(serializeInline(again)).toBe(written);
    });
  }
});

describe('inline markdown: fuzz (seeded)', () => {
  const alphabet = ['a', 'b', ' ', '*', '_', '~', '`', '[', ']', '(', ')', '!', '<', '>', '\\', '#', 'x', 'https://e.co', '"', '&', '1'];
  const rng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  it('never throws and round-trips 1500 random strings without losing or inventing text', () => {
    const next = rng(20261209);
    for (let n = 0; n < 1500; n += 1) {
      const len = 1 + Math.floor(next() * 14);
      let s = '';
      for (let i = 0; i < len; i += 1) s += alphabet[Math.floor(next() * alphabet.length)];
      const runs = parseInline(s);
      const written = serializeInline(runs);
      const again = parseInline(written);
      const plainA = inlineToPlain(runs);
      const plainB = inlineToPlain(again);
      if (plainA !== plainB || serializeInline(again) !== written) {
        throw new Error(`unstable for ${JSON.stringify(s)}: ${JSON.stringify(plainA)} vs ${JSON.stringify(plainB)} / ${JSON.stringify(written)} -> ${JSON.stringify(serializeInline(again))}`);
      }
    }
  });
});

describe('document markdown: parse -> write is stable', () => {
  const DOCS = [
    '# Title\n\nParagraph one\nstill one\n\nParagraph two',
    '- a\n- b\n  - c\n    - d\n- e',
    '1. one\n2. two\n   1. nested',
    '- [ ] todo\n- [x] done\n  - [ ] sub',
    '> quote\n> more quote\n\ntext',
    '```js\nconst a = 1;\n\nconst b = `x`;\n```\n\nafter',
    '```\nunclosed fence\nstill code',
    '---\n\ntext\n\n***\n',
    '## H2\n### H3\n#### H4\n##### H5\n###### H6',
    '#NoSpace\n####### seven',
    '\n\n\ntext after blank lines\n\n\n',
    'line with trailing spaces   \nnext',
    '* star bullet\n+ plus bullet',
    '![img](imagens/a.png)\n\ntext',
    '| a | b |\n|---|---|\n| 1 | 2 |',
    'a\r\nb\r\n\r\nc',
    '\t- tabbed bullet',
    '          - indent over the max depth',
  ];
  for (const doc of DOCS) {
    it(JSON.stringify(doc.slice(0, 40)), () => {
      const ast = markdownToDoc(doc);
      const written = docToMarkdown(ast);
      const again = docToMarkdown(markdownToDoc(written));
      expect(again).toBe(written);
      // no visible text is lost (compare words, ignoring markdown markers)
      const words = (s: string) => s.replace(/[#>*_`~\[\]()!|\-+\\]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
      expect(words(written)).toBe(words(doc));
    });
  }
});

describe('chips', () => {
  it('round-trips time and sequence chips, including odd characters in ids', () => {
    const time = chipHref({ kind: 'time', seqId: 'a b&c=d', ticks: '254016000000' });
    expect(parseChipHref(time)).toMatchObject({ kind: 'time', seqId: 'a b&c=d', ticks: '254016000000' });
    const seq = chipHref({ kind: 'seq', seqId: 'ü/ñ#1' });
    expect(parseChipHref(seq)).toMatchObject({ kind: 'seq', seqId: 'ü/ñ#1' });
    expect(parseChipHref('https://example.com')).toBeNull();
    expect(parseChipHref('albertfolio:unknown?x=1')).toBeNull();
  });

  it('formats ticks compactly and splits the time label', () => {
    expect(formatTicksCompact('254016000000')).toBe('0:01');
    expect(formatTicksCompact('15240960000000')).toBe('1:00');
    expect(formatTicksCompact(String(3661 * 254016000000))).toBe('1:01:01');
    expect(formatTicksCompact('01:02:03:04')).toBe('1:02:03'); // timecode input
    expect(formatTicksCompact('not a number')).toBeTruthy();
    const label = buildTimeChipLabel('254016000000', 'Seq A');
    expect(splitTimeChipLabel(label)).toEqual({ time: formatTicksCompact('254016000000'), seqName: 'Seq A' });
    expect(splitTimeChipLabel('only time')).toMatchObject({ time: 'only time' });
  });
});

describe('scanning and helpers', () => {
  it('finds chips and tasks, toggles a task line and keeps the rest', () => {
    const md = '# Note\n\n- [ ] one [t](albertfolio:time?seq=s&ticks=254016000000)\n- [x] two';
    const scan = scanMarkdownDocument(md);
    expect(scan).toBeTruthy();
    const toggled = toggleMarkdownTaskLine(md, 2, true)!;
    expect(toggled).toContain('- [x] one [t](albertfolio:time?seq=s&ticks=254016000000)');
    expect(toggleMarkdownTaskLine(toggled, 2, false)).toBe(md);
    expect(toggleMarkdownTaskLine(md, 0, true)).toBeNull(); // not a task line
    expect(toggleMarkdownTaskLine(md, 99, true)).toBeNull();
    const crlf = md.split('\n').join('\r\n');
    expect(toggleMarkdownTaskLine(crlf, 3, false)).toBe(crlf.replace('[x] two', '[ ] two'));
  });

  it('derives the title and preview', () => {
    expect(extractMarkdownTitleAndPreview('# Hello\n\nbody text here')).toMatchObject({ title: 'Hello' });
    expect(extractMarkdownTitleAndPreview('').title).toBeTruthy();
  });

  it('recognizes bare URLs and stops at wrapping punctuation', () => {
    expect(matchBareUrl('go https://example.com/x.', 3)).toBe('https://example.com/x');
    expect(matchBareUrl('go (https://example.com/p_(q)) now', 4)).toBe('https://example.com/p_(q)');
    expect(matchBareUrl('no url here', 0)).toBeNull();
  });
});
