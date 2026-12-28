import assert from "node:assert/strict";
import { test } from "node:test";
import { api } from "./api.ts";
import { getSnippets, reloadSnippets, subscribeSnippets } from "./snippetcache.ts";
import { history, undoLast } from "./undo.ts";
import type { Snippet } from "./snippets.ts";

test("Undo refreshes the shared snippets list after deleting, making and changing a snippet", async (t) => {
  const original = { id: "s1", name: "Greeting", body: "Hello", at: 1 };
  let list: Snippet[] = [original];
  let rejectWrite = false, gets = 0;
  const mock = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (rejectWrite && init?.method !== "GET") return Response.json({ error: "No longer available" }, { status: 409 });
    if (init?.method === "DELETE") {
      const id = url.split("/").at(-1);
      const snippet = list.find((s) => s.id === id);
      list = list.filter((s) => s.id !== id);
      return Response.json({ snippet });
    }
    if (init?.method === "POST") {
      const snippet = { id: "s2", at: 2, ...JSON.parse(String(init.body)) } as Snippet;
      const before = list.find((s) => s.id === snippet.id) ?? null;
      list = [...list.filter((s) => s.id !== snippet.id), snippet];
      return Response.json({ snippet, before });
    }
    gets++;
    return Response.json({ snippets: list, myName: "Demo" });
  });
  history.clear();
  await reloadSnippets();
  let page = getSnippets().list, picker = page;
  const offPage = subscribeSnippets(() => { page = getSnippets().list; });
  const offPicker = subscribeSnippets(() => { picker = getSnippets().list; });
  const check = (expected: Snippet[]) => {
    assert.deepEqual(page, expected);
    assert.deepEqual(picker, expected);
  };
  try {
    await api.deleteSnippet(original.id);
    await reloadSnippets(); // the page's existing refresh after an ordinary delete
    check([]);
    assert.equal((await undoLast()).ok, true);
    // Let the refresh requested by Undo finish, without fetching from the test.
    await new Promise<void>((resolve) => setImmediate(resolve));
    check([original]);
    const made = (await api.saveSnippet({ name: "Thanks", body: "Thank you" })).snippet;
    await reloadSnippets();
    check([original, made]);
    assert.equal((await undoLast()).ok, true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    check([original]);
    const changed = (await api.saveSnippet({ ...original, body: "Good morning" })).snippet;
    await reloadSnippets();
    check([changed]);
    assert.equal((await undoLast()).ok, true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    check([original]);
    assert.equal(history.size(), 0);
    await api.deleteSnippet(original.id);
    await reloadSnippets();
    rejectWrite = true;
    const before = gets;
    assert.equal((await undoLast()).ok, false);
    check([]);
    assert.equal(gets, before, "a failed inverse does not refresh the cache");
  } finally {
    offPage();
    offPicker();
    history.clear();
    mock.mock.restore();
  }
});

test("an older read cannot overwrite the snippets restored by Undo", async (t) => {
  const snippet = { id: "s1", name: "Greeting", body: "Hello", at: 1 };
  let list: Snippet[] = [snippet];
  let hold = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const mock = t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      list = [];
      return Response.json({ snippet });
    }
    if (init?.method === "POST") {
      list = [snippet];
      return Response.json({ snippet, before: null });
    }
    const snapshot = list;
    if (hold) { hold = false; await gate; }
    return Response.json({ snippets: snapshot, myName: "Demo" });
  });
  history.clear();
  try {
    await reloadSnippets();
    await api.deleteSnippet(snippet.id);
    await reloadSnippets();
    assert.deepEqual(getSnippets().list, []);
    hold = true;
    const old = reloadSnippets();
    assert.equal((await undoLast()).ok, true);
    await reloadSnippets(); // joins the new read, not the one held before Undo
    assert.deepEqual(getSnippets().list, [snippet]);
    release();
    await old;
    assert.deepEqual(getSnippets().list, [snippet]);
  } finally {
    release();
    history.clear();
    mock.mock.restore();
  }
});
