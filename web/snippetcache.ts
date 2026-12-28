// The person's snippets, read once and again after each change. Shared by the page and compose pickers.
import { api, onSnippetsChanged } from "./api.ts";
import type { Snippet } from "./snippets.ts";

type State = { list: Snippet[]; myName: string; loaded: boolean };
let state: State = { list: [], myName: "", loaded: false };
const subs = new Set<() => void>();
let loading: Promise<void> | null = null;
let readAt = 0;

export const getSnippets = () => state;
export const snippetsNeedReload = () => !state.loaded || Date.now() - readAt > 60_000;
export function subscribeSnippets(fn: () => void): () => void {
  subs.add(fn);
  return () => void subs.delete(fn);
}

/** Reads the snippets again (after a change, or when a picker opens and the list is older than a minute). */
export function reloadSnippets(fresh = false): Promise<void> {
  if (!fresh && loading) return loading;
  const run = api.snippets().then(
    (r) => {
      if (loading !== run) return; // A change started a newer read.
      loading = null;
      readAt = Date.now();
      state = { list: r.snippets, myName: r.myName, loaded: true };
      for (const f of subs) f();
    },
    () => { if (loading === run) loading = null; },
  );
  return (loading = run);
}

// A read started before a successful write may still be returning the old list. Ask again and ignore that answer.
onSnippetsChanged(() => {
  readAt = 0;
  void reloadSnippets(true);
});
