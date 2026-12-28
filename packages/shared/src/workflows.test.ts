import { describe, expect, it } from 'vitest';
import { checkWorkflow, fill, loopResults, nextTime, passes, pick, plan, workflowDefinitionSchema, zoned, type DoneStep, type NodeConfig } from './workflows.js';

const def = (nodes: [string, string, object?][], edges: string[]) => workflowDefinitionSchema.parse({
  nodes: nodes.map(([id, type, config]) => ({ id, type, position: { x: 0, y: 0 }, config: config ?? {} })),
  edges: edges.map((e) => { const [a, target] = e.split('>') as [string, string], [source, handle] = a.split('.') as [string, string?]; return { id: e, source, handle: handle ?? 'out', target }; }),
});
const step = (nodeId: string, handle = 'out', o: Partial<DoneStep> = {}): DoneStep => ({ nodeId, iteration: -1, status: 'COMPLETE', handle, output: {}, ...o });
const ready = (d: ReturnType<typeof def>, steps: DoneStep[]) => plan(d, steps).ready.map((r) => (r.iteration < 0 ? r.nodeId : `${r.nodeId}:${r.iteration}`));

describe('what comes next', () => {
  const branches = def([['trigger_1', 'manual'], ['ask', 'condition'], ['a', 'merge'], ['b', 'merge'], ['end', 'merge']], ['trigger_1>ask', 'ask.yes>a', 'ask.no>b', 'a>end', 'b>end']);
  it('follows only the branch that was taken and joins again', () => {
    expect(ready(branches, [])).toEqual(['ask']);
    expect(ready(branches, [step('ask', 'yes')])).toEqual(['a']);
    expect(ready(branches, [step('ask', 'yes'), step('a')])).toEqual(['end']);
    expect(plan(branches, [step('ask', 'yes'), step('a'), step('end')]).done).toBe(true);
  });
  it('waits for both when both run', () => {
    const d = def([['t', 'manual'], ['a', 'merge'], ['b', 'merge'], ['end', 'merge']], ['t>a', 't>b', 'a>end', 'b>end']);
    expect(ready(d, [])).toEqual(['a', 'b']);
    expect(ready(d, [step('a')])).toEqual(['b']);
    expect(plan(d, [step('a'), step('b', 'out', { status: 'WAITING', handle: null })])).toMatchObject({ ready: [], waiting: true, done: false });
    expect(ready(d, [step('a'), step('b')])).toEqual(['end']);
  });
  it('stops at a failed step, or carries on when that was chosen', () => {
    const d = def([['t', 'manual'], ['a', 'merge'], ['b', 'merge']], ['t>a', 'a>b']);
    expect(plan(d, [step('a', 'out', { status: 'FAILED', handle: null })])).toMatchObject({ ready: [], done: false });
    expect(ready(d, [step('a', 'out', { status: 'FAILED' })])).toEqual(['b']);
  });
  it('repeats the body of a loop one round after another', () => {
    const d = def([['t', 'manual'], ['l', 'loop'], ['x', 'condition'], ['y', 'merge'], ['end', 'merge']], ['t>l', 'l.each>x', 'x.yes>y', 'l.done>end']);
    const l = step('l', '', { status: 'LOOPING', handle: null, output: { count: 2 } });
    expect(ready(d, [l])).toEqual(['x:0']);
    expect(ready(d, [l, step('x', 'no', { iteration: 0 })])).toEqual(['x:1']); // y was skipped in round 0
    const steps = [l, step('x', 'no', { iteration: 0 }), step('x', 'yes', { iteration: 1 }), step('y', 'out', { iteration: 1, output: 'last' })];
    expect(plan(d, steps)).toMatchObject({ ready: [], finished: ['l'], done: false });
    expect(loopResults(d, 'l', steps, 2)).toEqual([null, 'last']);
    expect(ready(d, [...steps.slice(1), step('l', 'done')])).toEqual(['end']);
    expect(plan(d, [step('l', '', { status: 'LOOPING', handle: null, output: { count: 0 } })]).finished).toEqual(['l']);
  });
});

describe('checking', () => {
  const codes = (d: ReturnType<typeof def>) => checkWorkflow(d).map((i) => [i.nodeId, i.code, ...(i.field ? [i.field] : []), ...(i.code === 'unknownData' ? [i.detail] : [])].join(' '));
  it('accepts a good one and names what is wrong with others', () => {
    expect(codes(def([['t', 'manual'], ['n', 'notify', { text: 'Hi {{trigger.name}}' }]], ['t>n']))).toEqual([]);
    expect(codes(def([['n', 'notify', { text: 'x' }]], []))).toEqual([' noTrigger', 'n notConnected']);
    expect(codes(def([['t', 'manual'], ['n', 'notify', {}]], ['t>n']))).toEqual(['n field text']);
    expect(codes(def([['t', 'manual'], ['a', 'merge'], ['b', 'merge']], ['t>a', 'a>b', 'b>a']))).toEqual(['a circle']);
    expect(codes(def([['t', 'manual'], ['a', 'notify', { text: '{{b.text}} {{item}}' }], ['b', 'merge']], ['t>a', 'a>b']))).toEqual(['a unknownData b', 'a unknownData item']);
  });
  it('keeps loops simple', () => {
    const items = { items: '{{trigger.list}}' };
    expect(codes(def([['t', 'manual'], ['l', 'loop', items], ['a', 'notify', { text: '{{item.name}}' }], ['z', 'notify', { text: '{{l.count}}' }]], ['t>l', 'l.each>a', 'l.done>z']))).toEqual([]);
    expect(codes(def([['t', 'manual'], ['l', 'loop', items], ['m', 'loop', items], ['a', 'merge']], ['t>l', 'l.each>m', 'm.each>a']))).toContain('m nestedLoop');
    expect(codes(def([['t', 'manual'], ['l', 'loop', items], ['a', 'merge']], ['t>l', 'l.each>a', 'l.done>a']))).toContain('a loopCrossed');
    expect(codes(def([['t', 'manual'], ['l', 'loop', items], ['a', 'merge'], ['z', 'notify', { text: '{{a.x}}' }]], ['t>l', 'l.each>a', 'l.done>z']))).toContain('z unknownData a');
  });
});

describe('blanks', () => {
  const data = { trigger: { name: 'Kumar', list: [{ n: 1 }], evil: '{{trigger.name}}' } };
  it('fills in plain data and nothing else', () => {
    expect(fill('Hi {{ trigger.name }}, {{trigger.list[0].n}} {{trigger.gone}}|{{trigger.constructor}}|{{__proto__.x}}', data)).toBe('Hi Kumar, 1 ||');
    expect(fill('{{trigger.evil}}', data)).toBe('{{trigger.name}}'); // never filled in twice
    expect(pick('{{trigger.list}}', data)).toEqual([{ n: 1 }]);
  });
  it('compares numbers as numbers and words without case', () => {
    const is = (left: string, op: 'equals' | 'greater' | 'contains' | 'empty' | 'less', right = '') => passes('all', [{ left, op, right }], data);
    expect([is('1,200', 'greater', '900'), is('10', 'greater', '9'), is('KUMAR', 'equals', '{{trigger.name}}'), is('{{trigger.gone}}', 'empty'), is('2026-12-28', 'less', '2027-01-02'), is('', 'less', '5'), is('x', 'contains', '')]).toEqual([true, true, true, true, true, false, false]);
  });
});

describe('time', () => {
  const s = (o: Partial<NodeConfig<'schedule'>>): NodeConfig<'schedule'> => ({ every: 'day', minutes: 60, time: '09:00', weekdays: [0], day: 1, timezone: 'Asia/Colombo', ...o });
  const next = (o: Partial<NodeConfig<'schedule'>>, from: string) => nextTime(s(o), new Date(from)).toISOString();
  it('knows the clock on the wall', () => {
    expect(next({}, '2026-12-28T03:29:00Z')).toBe('2026-12-28T03:30:00.000Z');
    expect(next({}, '2026-12-28T03:30:00Z')).toBe('2026-12-29T03:30:00.000Z');
    expect(next({ every: 'week', weekdays: [4] }, '2026-12-28T00:00:00Z')).toBe('2027-01-01T03:30:00.000Z');
    expect(next({ every: 'month', day: 31 }, '2027-02-01T00:00:00Z')).toBe('2027-02-28T03:30:00.000Z');
    expect(next({ every: 'minutes', minutes: 5 }, '2026-12-28T00:00:00Z')).toBe('2026-12-28T00:05:00.000Z');
  });
  it('survives the days when clocks change', () => {
    expect(zoned(2027, 3, 28, '09:00', 'Europe/London').toISOString()).toBe('2027-03-28T08:00:00.000Z');
    expect(zoned(2027, 3, 27, '09:00', 'Europe/London').toISOString()).toBe('2027-03-27T09:00:00.000Z');
  });
});
