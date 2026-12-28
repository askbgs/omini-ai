import { ERROR_CODES } from '@omniai/shared';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import si from '../../messages/si.json';
import ta from '../../messages/ta.json';
import { safeNext } from '../lib/utils';

const flat = (o: object, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'string' ? [[p + k, v] as [string, string]] : flat(v as object, `${p}${k}.`)));
/** {name} and {count, plural, …}: English needs plural forms, Tamil and Sinhala phrase it without. */
const holes = (s: string) => {
  const found = new Set<string>();
  let depth = 0; // even: text, odd: inside an argument, whose own braces hold text again
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '}') depth--;
    if (s[i] === '{' && depth++ % 2 === 0) { const name = /^\w+/.exec(s.slice(i + 1)); if (name) found.add(name[0]); } // a quoted brace has no name
  }
  return [...found].sort();
};

describe.each([['ta', ta], ['si', si]] as const)('%s dictionary', (_, dict) => {
  const base = new Map(flat(en)), other = new Map(flat(dict));
  it('has exactly the English keys', () => expect([...other.keys()].sort()).toEqual([...base.keys()].sort()));
  it('keeps every placeholder', () => { for (const [k, v] of base) expect([k, holes(other.get(k)!)]).toEqual([k, holes(v)]); });
});

it('has text for every API error', () => expect(ERROR_CODES.filter((c) => !(c in en.errors))).toEqual([]));

it('only follows same-site redirects', () => {
  expect(safeNext('/invite?token=1')).toBe('/invite?token=1');
  for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', undefined, ['/a']]) expect(safeNext(bad)).toBe('/');
});
