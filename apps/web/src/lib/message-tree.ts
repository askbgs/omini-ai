type Node = { id: string; parentId: string | null; createdAt: string };

/** The messages from the first one down to `leafId`. */
export function pathTo<M extends Node>(messages: M[], leafId: string | null): M[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const path: M[] = [];
  for (let m = leafId ? byId.get(leafId) : undefined; m; m = m.parentId ? byId.get(m.parentId) : undefined) path.unshift(m);
  return path;
}

/** Versions of the same message: edits of a question, or rewrites of an answer. */
export const versionsOf = <M extends Node>(messages: M[], m: M): M[] => messages.filter((x) => x.parentId === m.parentId);

/** Where to land when switching to another version: the end of its most recent branch. */
export function latestLeaf<M extends Node>(messages: M[], from: M): M {
  const next = messages.filter((m) => m.parentId === from.id).at(-1);
  return next ? latestLeaf(messages, next) : from;
}
