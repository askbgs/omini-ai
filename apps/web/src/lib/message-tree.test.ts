import { expect, it } from 'vitest';
import { latestLeaf, pathTo, versionsOf } from './message-tree';

const m = (id: string, parentId: string | null) => ({ id, parentId, createdAt: '' });
// q1 -> a1, a1b (rewritten) ; a1 -> q2 -> a2 ; q1b (edited) -> a3
const all = [m('q1', null), m('a1', 'q1'), m('q2', 'a1'), m('a2', 'q2'), m('q1b', null), m('a3', 'q1b'), m('a1b', 'q1')];

it('walks and switches branches', () => {
  expect(pathTo(all, 'a2').map((x) => x.id)).toEqual(['q1', 'a1', 'q2', 'a2']);
  expect(pathTo(all, null)).toEqual([]);
  expect(versionsOf(all, all[1]!).map((x) => x.id)).toEqual(['a1', 'a1b']);
  expect(versionsOf(all, all[0]!).map((x) => x.id)).toEqual(['q1', 'q1b']);
  expect(latestLeaf(all, all[4]!).id).toBe('a3');
  expect(latestLeaf(all, all[1]!).id).toBe('a2');
});
