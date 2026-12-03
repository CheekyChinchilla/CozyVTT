import { jsonSyntaxFault, jsonSyntaxFaultOffset } from '../jsonSyntax';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

/** Whether JSON.parse reads the text. */
const parses = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

describe('where a text stops being JSON', () => {
  it('finds nothing in a text JSON.parse reads', () => {
    for (const text of [
      '{}', '[]', ' 0 ', '-0.5e+10', '"\\u00e9\\n\\"\\/"', '{"a":[1,true,false,null,{"b":"c"}]}', '\t\r\n[ 1 , 2 ]\n', '"\ud800"', '1E5',
    ]) {
      expect([text, jsonSyntaxFaultOffset(text)]).toEqual([text, null]);
    }
  });

  it('finds the first place JSON.parse cannot read past', () => {
    const cases: [string, number][] = [
      ['{"a": 1 "b": 2}', 8],
      ['{"a": 1,}', 8],
      ['[1, 2,]', 6],
      ['{"a" 1}', 5],
      ['{a: 1}', 1],
      ["{'a': 1}", 1],
      ['[01]', 2],
      ['[1.]', 3],
      ['[-]', 2],
      ['[1e]', 3],
      ['[tru]', 4],
      ['[nul', 4],
      ['"abc', 4],
      ['"a\tb"', 2],
      ['"\\x"', 2],
      ['"\\u12g4"', 5],
      ['{"a": 1}}', 8],
      ['{"a": 1} x', 9],
      ['', 0],
      ['   ', 3],
      ['{"a": [1, 2}', 11],
      ['[1] // note', 4],
      ['{"label": \u201cGrit\u201d}', 10],
    ];
    for (const [text, offset] of cases) {
      expect(parses(text)).toBe(false);
      expect([text, jsonSyntaxFaultOffset(text)]).toEqual([text, offset]);
    }
  });

  it('gives the line and the column, counted from 1 in characters, and a few characters of the line around it', () => {
    const text = '{\n  "name": "Grit \u{1f525}",\n  "max": 99\n  "min": 1\n}';
    expect(jsonSyntaxFault(text)).toEqual({ offset: text.indexOf('"min"'), line: 4, column: 3, excerpt: '"min": 1' });
    const long = `{"a": "${'x'.repeat(100)}" "b": 1}`;
    const fault = jsonSyntaxFault(long);
    expect(fault).toMatchObject({ line: 1, column: 110 });
    expect(fault?.excerpt).toBe(`...${'x'.repeat(22)}" "b": 1}`);
    expect(jsonSyntaxFault('{"a": 1,\r\n"b" 2}')).toMatchObject({ line: 2, column: 5, excerpt: '"b" 2}' });
    expect(jsonSyntaxFault('{"a":\n')).toMatchObject({ line: 2, column: 1, excerpt: '' });
  });

  it('shows nothing of the line a person cannot see', () => {
    const fault = jsonSyntaxFault('{"a": "\u202e\u0007" x}');
    expect(fault?.excerpt).toBe('{"a": "??" x}');
    expect(jsonSyntaxFault('{"a":\t\tx}')?.excerpt).toBe('{"a":  x}');
  });

  it('reads a large broken text in time in proportion to its length', () => {
    const big = `[${'{"a":[1,2,3],"b":"text"},'.repeat(40_000)}{"a":1,}]`;
    const started = Date.now();
    expect(jsonSyntaxFaultOffset(big)).toBe(big.length - 2);
    const deep = `${'['.repeat(100_000)}${']'.repeat(99_999)}`;
    expect(jsonSyntaxFaultOffset(deep)).toBe(deep.length);
    expect(Date.now() - started).toBeLessThan(timeBudget(1000));
  });
});
