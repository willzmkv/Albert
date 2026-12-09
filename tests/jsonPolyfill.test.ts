import { describe, expect, it } from 'vitest';
import { jsonParse, jsonStringify } from '../src/jsx/jsonPolyfill';

// The ExtendScript host has no JSON of its own: everything it reads from or writes to the panel goes through these.

const VALID = [
  'null',
  'true',
  'false',
  '0',
  '-0',
  '1',
  '-12.5',
  '1e5',
  '1E-3',
  '0.5e+2',
  '123456789012345678901234567890',
  '""',
  '"abc"',
  '"a\\"b\\\\c\\/d\\b\\f\\n\\r\\t"',
  '"\\u0041\\u00e9\\u20ac"',
  '"\\ud83d\\ude00"',
  '"é€\u{1F600}"',
  '[]',
  '{}',
  '[1,2,3]',
  '[ 1 , [ 2 , [ 3 ] ] ]',
  '{"a":1,"b":[true,false,null],"c":{"d":"e"}}',
  ' \t\r\n{ "a" : 1 } \n',
  '{"a":1,"a":2}',
  '{"":1}',
  '[[],[[]],{}]',
  '{"key with space":"v","k\\u00e9":1}',
];

const INVALID = [
  '',
  ' ',
  '{',
  '[',
  '{"a":}',
  '{"a" 1}',
  '[1,]',
  '{"a":1,}',
  "{'a':1}",
  '[.5]',
  '[+1]',
  '[1e]',
  '[--1]',
  '"abc',
  '"\\x41"',
  '"\\u00g1"',
  'nul',
  'truee',
  'undefined',
  'NaN',
  '[1 2]',
  '{"a":1 "b":2}',
  '{"a":1}}',
  '[1]]',
  '{1:2}',
];

describe('jsonParse (ExtendScript polyfill) matches the native JSON', () => {
  for (const text of VALID) {
    it(`parses ${JSON.stringify(text).slice(0, 50)}`, () => {
      const expected = JSON.parse(text);
      expect(jsonParse(text)).toEqual(expected);
      if (Object.is(expected, -0)) expect(Object.is(jsonParse(text), -0)).toBe(true);
    });
  }

  for (const text of INVALID) {
    it(`rejects ${JSON.stringify(text).slice(0, 50)}`, () => {
      expect(() => JSON.parse(text)).toThrow();
      expect(() => jsonParse(text)).toThrow();
    });
  }

  // Known and accepted: the polyfill only reads what Albert itself writes, so it is more tolerant than the native
  // parser (leading zeros, "1.", raw line breaks inside strings). Pinned here so a change is deliberate.
  it('tolerates a few malformed numbers and raw line breaks that the native JSON rejects', () => {
    expect(jsonParse('[01]')).toEqual([1]);
    expect(jsonParse('[1.]')).toEqual([1]);
    expect(jsonParse('"a\nb"')).toBe('a\nb');
  });
});

describe('jsonStringify (ExtendScript polyfill) round-trips like the native JSON', () => {
  const VALUES: unknown[] = [
    null,
    true,
    0,
    -1.5,
    1e21,
    'plain',
    'quote " backslash \\ slash / tab \t newline \n control \u0001 \u001f del \u007f',
    'accents éçã euro € emoji \u{1F600} separators   ',
    [],
    {},
    [1, 'a', null, [2, [3]]],
    { a: 1, b: { c: [true, false] }, 'd e': 'f' },
    { n: NaN, i: Infinity, u: undefined, f: () => 1 },
    [undefined, () => 1, NaN],
  ];

  for (const [i, value] of VALUES.entries()) {
    it(`case ${i}`, () => {
      const mine = jsonStringify(value);
      expect(jsonParse(mine)).toEqual(JSON.parse(JSON.stringify(value)));
      // same text as the native serializer for everything it supports
      expect(mine).toBe(JSON.stringify(value) ?? 'null');
    });
  }

  // Known limitation (no host code serializes a Date or relies on toJSON today): such values become {}.
  it('does not apply toJSON (Date objects serialize as an empty object)', () => {
    expect(jsonStringify({ when: new Date(0) })).toBe('{"when":{}}');
  });

  it('fails cleanly (throws) on a cyclic structure instead of hanging', () => {
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(() => jsonStringify(a)).toThrow();
  });
});
