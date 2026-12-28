/** Arithmetic only: numbers, + - * / % ^, brackets and a few functions. Nothing is evaluated as code. */
const FUNCTIONS: Record<string, (...n: number[]) => number> = { sqrt: Math.sqrt, abs: Math.abs, round: (n, d = 0) => Number(`${Math.round(Number(`${n}e${d}`))}e${-d}`), floor: Math.floor, ceil: Math.ceil, min: Math.min, max: Math.max, ln: Math.log, log: Math.log10 };

export function calculate(expression: string): number {
  const tokens = expression.replace(/,(?=\d{3}(\D|$))/g, '').match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-z]+|[-+*/%^(),]|\S/gi) ?? [];
  let at = 0, depth = 0;
  const next = (t: string) => tokens[at] === t && (at++, true);
  const expect = (t: string) => { if (!next(t)) throw new Error(`expected "${t}"`); };
  const sum = (): number => {
    if (++depth > 100) throw new Error('too deeply nested');
    let value = product();
    while (true) {
      if (next('+')) value += product();
      else if (next('-')) value -= product();
      else { depth--; return value; }
    }
  };
  const product = (): number => {
    let value = unary();
    while (true) {
      if (next('*')) value *= unary();
      else if (next('/')) { const by = unary(); if (by === 0) throw new Error('division by zero'); value /= by; }
      else if (next('%')) value %= unary();
      else return value;
    }
  };
  const unary = (): number => {
    let sign = 1;
    while (tokens[at] === '-' || tokens[at] === '+') if (tokens[at++] === '-') sign = -sign;
    return sign * power();
  };
  const power = (): number => {
    const base = atom();
    return next('^') ? base ** unary() : base;
  };
  const atom = (): number => {
    const token = tokens[at++];
    if (token === undefined) throw new Error('unexpected end');
    if (token === '(') { const value = sum(); expect(')'); return value; }
    if (/^[\d.]/.test(token)) return Number(token);
    if (token.toLowerCase() === 'pi') return Math.PI;
    const name = token.toLowerCase();
    if (!Object.hasOwn(FUNCTIONS, name)) throw new Error(`unknown "${token}"`);
    expect('(');
    const args = [sum()];
    while (next(',')) args.push(sum());
    expect(')');
    return FUNCTIONS[name]!(...args);
  };
  const value = sum();
  if (at < tokens.length) throw new Error(`unexpected "${tokens[at]}"`);
  if (!Number.isFinite(value)) throw new Error('no finite result');
  return Number(value.toPrecision(15));
}
