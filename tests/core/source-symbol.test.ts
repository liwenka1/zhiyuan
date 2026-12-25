import { languages } from "@codemirror/language-data";
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { sourceSymbol } from "@/features/editor/hooks/source-symbol";

async function editor(ext: string, doc: string, at: string) {
  const support = await languages.find((language) => language.extensions.includes(ext))!.load();
  return EditorState.create({ doc, selection: { anchor: doc.indexOf(at) }, extensions: [support] });
}

it("picks the enclosing named function through anonymous callbacks and tracks edits", async () => {
  const doc = "export function parseCore(items) {\n  return items.map(item => item.trim());\n}\n// outside";
  const state = await editor("mjs", doc, "trim");
  expect(sourceSymbol(state)).toEqual({ name: "parseCore", kind: "function", from: doc.indexOf("function") });
  const from = doc.indexOf("parseCore");
  const changed = state.update({ changes: { from, to: from + "parseCore".length, insert: "renamed" } }).state;
  expect(sourceSymbol(changed)?.name).toBe("renamed");
  const outside = changed.update({ selection: { anchor: changed.doc.length } }).state;
  expect(sourceSymbol(outside)).toBeNull();
});

it.each([
  ["ts", "class Parser { run() { return 1; } }", "return", "run"],
  ["ts", "class Parser { run = () => 1; }", "1", "run"],
  ["ts", "const a = 0, run: Fn = () => 1;", "1", "run"],
  ["js", "const obj = {run: function() {return 1}};", "return", "run"],
  ["js", "const obj = {run() {return 1}};", "return", "run"],
  ["py", "class Parser:\n    def run(self):\n        return 1", "return", "run"],
  ["go", "package main\nfunc (p *Parser) run() int {return 1}", "return", "run"],
  ["rs", "fn run() -> i32 { 1 }", "1", "run"]
])("navigates to the declaration in %s %s", async (ext, doc, at, expected) => {
  const state = await editor(ext, doc, at);
  const symbol = sourceSymbol(state);
  expect(symbol?.name).toBe(expected);
  const jumped = state.update({ selection: { anchor: symbol!.from } }).state;
  expect(sourceSymbol(jumped)).toEqual(symbol);
});

it("does not infer symbols from plain text, comments or strings", async () => {
  expect(sourceSymbol(EditorState.create({ doc: "function fake() {}" }))).toBeNull();
  expect(sourceSymbol(await editor("js", "// function fake() {}", "fake"))).toBeNull();
  expect(sourceSymbol(await editor("js", 'const msg = "function fake() {}"', "fake"))).toBeNull();
});

it.each([
  ["ts", "class Parser { run() {} }", "Parser", "class"],
  ["ts", "class Parser { run() {} }", "run", "method"],
  ["ts", "class Parser { run = () => 1; }", "run", "method"],
  ["ts", "const run: Fn = () => 1;", "run", "function"],
  ["js", "function parse(){const state = {}; return state;}", "state", "variable"],
  ["py", "class Parser:\n    def run(self):\n        return 1", "run", "method"],
  ["py", "state = 'ok'", "state", "variable"],
  ["go", "package main\nvar state = 0", "state", "variable"],
  ["rs", "fn run() {let state = 1;}", "state", "variable"]
])("identifies the %s symbol in %s", async (ext, doc, at, kind) => {
  const state = await editor(ext, doc, at);
  expect(sourceSymbol(state)).toMatchObject({ name: at, kind });
});

it("keeps variable references and initializers in the surrounding function", async () => {
  const doc = "function parse(){const version = 1; return version;}";
  const state = await editor("js", doc, "1");
  expect(sourceSymbol(state)?.kind).toBe("function");
  const ref = state.update({ selection: { anchor: doc.lastIndexOf("version") } }).state;
  expect(sourceSymbol(ref)?.name).toBe("parse");
});
