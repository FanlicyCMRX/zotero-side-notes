import test from "node:test";
import assert from "node:assert/strict";
import {
  detectCodeLanguage, hashCodeText, highlightCodeToHtml, highlightCodeToZoteroNoteHtml,
  listAvailableLanguages, parseCustomGrammarInput, registerCustomGrammars, SAMPLE_CUSTOM_GRAMMAR_JSON,
} from "../src/code/syntaxEngine";
import {
  applyCodeCompletion, extractDocumentIdentifiers, getCodeCompletions, getWordPrefixAtCaret,
} from "../src/code/autocomplete";
import { CleanupManager } from "../src/lifecycle/cleanupManager";
import { attachCodeNodeInteraction, replaceCodeBlockInDom } from "../src/notes/codeNodeInteraction";
import { EditorBridge } from "../src/notes/editorBridge";
import type { CodeEditSession } from "../src/types";

function decode(html: string) {
  return html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&#13;/g, "\r").replace(/&amp;/g, "&");
}

function assertMarkupPreservesSource(id: string, code: string, language = "auto") {
  const studio = highlightCodeToHtml(code, language);
  assert.equal(studio.language, id);
  assert.match(studio.html, /<span class="hljs-/);
  assert.equal(decode(studio.html), code);
  const native = highlightCodeToZoteroNoteHtml(code, id);
  assert.equal(native.language, id);
  assert.match(native.html, /^<pre>[\s\S]*<\/pre>$/);
  assert.match(native.html, /<span style="color: #[0-9a-f]{6}">/);
  assert.doesNotMatch(native.html.replace(/<\/?(?:pre|em)>|<span style="color: #[0-9a-f]{6}">|<\/span>/g, ""), /</);
  assert.equal(decode(native.html), code);
  assert.equal(native.codeHash, hashCodeText(code));
  if (id === "python") assert.match(native.html, /<em><span style="color: #71717a"># test/);
}

for (const [id, code] of Object.entries({
  python: "\ndef f(a):\n\t# test\n    return '<script>&'  \n",
  cpp: "#include <iostream>\nint main() { std::cout << 42; }\n",
  bash: "#!/bin/bash\necho \"$HOME\"\n",
  fortran: "program main\n  print *, 'Hi'\nend program\n",
  latex: "\\documentclass{article}\n\\begin{document} $x$ \\end{document}",
  sdevice: 'File { Grid = "@tdr@" }\nPhysics (Material="Silicon") { Mobility(DopingDep) }\nSolve { Coupled { Poisson Electron Hole } }\n',
  sde: '(define width 0.5)\n(sdegeo:create-rectangle (position 0 0 0) (position width 1 0) "Silicon" "R.Si")\n',
  tcl: 'set data [load_file "iv.plt"]\ncreate_plot -1d -name IV\ncreate_curve -plot IV -dataset $data -axisX "gate OuterVoltage" -axisY "drain TotalCurrent"\n',
  qe: "\n&CONTROL\n  calculation = 'scf',\n/\n&SYSTEM\n  ibrav = 2, nat = 2, ntyp = 1, ecutwfc = 40,\n/\nK_POINTS automatic\n  6 6 6 0 0 0\n",
  vasp: "SYSTEM = Si\r\nENCUT = 520\r\nEDIFF = 1E-6\r\nLWAVE = .FALSE.\r\n",
  gnuplot: 'set xlabel "V < 1 & I > 0"\nplot "iv.dat" using 1:2 with lines title "I(V)"\n',
})) test("auto-detection and lossless studio and native markup for " + id, () => {
  assert.equal(detectCodeLanguage(code), id);
  assertMarkupPreservesSource(id, code);
});

for (const [id, code] of Object.entries({
  awk: 'BEGIN { FS = "," }\nNR > 1 && $2 < 0 { print $1, $2 }\n',
  makefile: "PW = pw.x\nscf.out: scf.in\n\t$(PW) < $< > $@\n",
})) test("studio and native markup preserve " + id, () => {
  assertMarkupPreservesSource(id, code, id);
});

test("detects standalone scientific commands and Sentaurus Process scripts", () => {
  assert.equal(detectCodeLanguage('Quasistationary (InitialStep=0.01) { Poisson }'), "sdevice");
  assert.equal(detectCodeLanguage("ATOMIC_POSITIONS crystal\nSi 0 0 0"), "qe");
  assert.equal(detectCodeLanguage("splot 'mesh.dat' u 1:2:3 w lines"), "gnuplot");
  assert.equal(detectCodeLanguage("pdbSet Silicon Grid perp.add.dist 1e-7\nrefinebox clear"), "tcl");
  assert.equal(detectCodeLanguage('proc report {v} { puts "V = $v" }'), "tcl");
});

test("scientific terms in other languages do not override their syntax", () => {
  for (const [id, code] of Object.entries({
    python: "import numpy as np\nENCUT = 520",
    bash: "#!/bin/bash\npw.x <<EOF\n&CONTROL\n/\nEOF",
    c: "#include <stdio.h>\nint CurrentPlot = 0;",
    cpp: "#include <iostream>\nstd::cout << \"DriftDiffusion\";",
    fortran: "program main\n  ENCUT = 520\nend program",
    latex: "\\begin{verbatim}\nset grid\n\\end{verbatim}",
    sql: "SELECT CurrentPlot FROM results",
    json: '{"model":"HighFieldSaturation"}',
    xml: "<model>EffectiveIntrinsicDensity</model>",
    typescript: "interface CurrentPlot { value: number }",
    javascript: "const model = 'DriftDiffusion';",
  })) assert.equal(detectCodeLanguage(code), id);
});

test("scientific language names, ordering and aliases", () => {
  const languages = listAvailableLanguages();
  assert.equal(languages.at(-1)?.id, "plaintext");
  assert.equal(languages.find(l => l.id === "tcl")?.name, "Tcl (Sentaurus Process/Visual)");
  for (const [alias, id] of Object.entries({
    tcad: "sdevice", sentaurus: "sdevice", scm: "sde", pwscf: "qe",
    sprocess: "tcl", svisual: "tcl", inspect: "tcl", tk: "tcl",
    incar: "vasp", gp: "gnuplot", gawk: "awk", mk: "makefile", mak: "makefile",
  })) assert.equal(highlightCodeToHtml("", alias).language, id, alias);
});

test("scientific completions preserve sigils and namespaces", () => {
  for (const [id, prefix, label] of [
    ["sdevice", "Quasi", "Quasistationary"],
    ["sde", "sdegeo:cr", "sdegeo:create-rectangle"],
    ["tcl", "create_p", "create_plot"],
    ["qe", "&CON", "&CONTROL"],
    ["vasp", "ENC", "ENCUT"],
    ["gnuplot", "xlab", "xlabel"],
  ]) {
    const result = getCodeCompletions(prefix, prefix.length, id);
    assert.equal(result.prefix, prefix);
    assert.equal(result.items[0]?.label, label, id);
  }
});

test("aliases, normalized hash, and safe fallback", () => {
  assert.equal(listAvailableLanguages().length, 29);
  assert.equal(hashCodeText(" \na\r\nb "), hashCodeText("a\nb"));
  assert.equal(hashCodeText("hello"), "4f9f2cab");
  assert.equal(highlightCodeToHtml("print(1)", "py").language, "python");
  assert.equal(highlightCodeToHtml("<script>", "unknown").html, "&lt;script&gt;");
  assert.equal(detectCodeLanguage("x"), "plaintext");
  assert.equal(detectCodeLanguage("SELECT x FROM t"), "sql");
  assert.equal(detectCodeLanguage('[{"a":1}]'), "json");
});

test("declarative and TextMate registration, completions and removal", () => {
  const sample = parseCustomGrammarInput(SAMPLE_CUSTOM_GRAMMAR_JSON);
  const tm = parseCustomGrammarInput(JSON.stringify({
    scopeName: "source.My DSL", name: "My DSL", fileTypes: ["dsl"],
    patterns: [{ include: "#terms" }], repository: {
      terms: { patterns: [{ match: "\\b(?:start|stop)\\b", name: "keyword.control.dsl" },
        { begin: "/\\*", end: "\\*/", name: "comment.block.dsl" }] },
    },
  }));
  assert.ok(sample.ok && tm.ok);
  assert.equal(sample.grammar.id, "lammps");
  assert.equal(tm.grammar.id, "my-dsl");
  try {
    registerCustomGrammars([sample.grammar, tm.grammar]);
    assert.equal(listAvailableLanguages().length, 31);
    const lammps = highlightCodeToHtml("units read_data # hi", "lammps");
    assert.match(lammps.html, /hljs-keyword/);
    assert.match(lammps.html, /hljs-built_in/);
    assert.match(lammps.html, /hljs-comment/);
    assert.match(highlightCodeToHtml("run ${steps}", "lmp").html, /hljs-variable/);
    assert.equal(getCodeCompletions("thermo_s", 8, "lammps").items[0].label, "thermo_style");
    const dsl = highlightCodeToHtml("start /* hello */", "dsl");
    assert.match(dsl.html, /hljs-keyword/);
    assert.match(dsl.html, /hljs-comment/);
    assert.equal(getCodeCompletions("sto", 3, "dsl").items[0].label, "stop");
    registerCustomGrammars([{ ...sample.grammar, keywords: ["updated"] }]);
    assert.match(highlightCodeToHtml("updated", "lammps").html, /hljs-keyword/);
    assert.equal(highlightCodeToHtml("start", "dsl").language, "plaintext");
  } finally { registerCustomGrammars([]); }
});

test("invalid grammars return errors without throwing", () => {
  for (const raw of ["{", "null", "{}", '{"id":"!","name":"x"}',
    ...["[", "x".repeat(401), "(a+)+"].map(pattern => JSON.stringify({
      id: "bad", name: "Bad", rules: [{ scope: "keyword", pattern }],
    })), JSON.stringify({ id: "x", name: "x", rules: Array(65).fill({ scope: "keyword", pattern: "a" }) })])
    assert.equal(parseCustomGrammarInput(raw).ok, false);
});

test("prefix, ranked completions, identifier limits and insertion", () => {
  assert.deepEqual(getWordPrefixAtCaret("echo $HOME", 10), { prefix: "$HOME", start: 5, end: 10 });
  const latex = getCodeCompletions("x \\fra!", 6, "tex");
  assert.equal(latex.prefix, "\\fra");
  assert.deepEqual(applyCodeCompletion("x \\fra!", latex.start, latex.end, latex.items[0]),
    { value: "x \\frac!", caret: 7 });
  assert.equal(getCodeCompletions("pri", 3, "py").items[0].label, "print");
  assert.equal(getCodeCompletions("ret", 3, "python").items[0].label, "return");
  assert.equal(getCodeCompletions("", 0, "python").items.length, 0);
  assert.equal(getCodeCompletions("", 0, "python", true).items.length, 10);
  const source = "aXb xab ABc abc abc ab";
  assert.deepEqual(getCodeCompletions(source, source.length, "txt").items.map(i => i.label),
    ["abc", "ABc", "xab", "aXb"]);
  assert.equal(extractDocumentIdentifiers(Array.from({ length: 140 }, (_, i) => "foo" + i).join(" ")).length, 120);
});

// Small iframe fixture with no browser globals or cross-realm instanceof checks.
function fixture() {
  const win: any = new EventTarget();
  const doc: any = win.document = {};
  function element(localName: string) {
    const children: any[] = [];
    const attrs = new Map<string, string>();
    const el: any = Object.assign(new EventTarget(), {
      localName, children, ownerDocument: doc, style: {}, nodeType: 1, isConnected: true,
      classList: { contains: () => false }, textContent: "", focus() {},
      setAttribute(k: string, v: string) { attrs.set(k, v); },
      getAttribute(k: string) { return attrs.get(k); },
      appendChild(child: any) { child.parentElement = el; children.push(child); return child; },
      remove() {
        if (el.parentElement) el.parentElement.children.splice(el.parentElement.children.indexOf(el), 1);
        el.parentElement = null;
      },
      replaceWith(child: any) {
        const parent = el.parentElement;
        parent.children.splice(parent.children.indexOf(el), 1, child);
        child.parentElement = parent;
        el.parentElement = null;
      },
      before(child: any) {
        child.remove();
        child.parentElement = el.parentElement;
        const siblings = el.parentElement.children;
        siblings.splice(siblings.indexOf(el), 0, child);
      },
      after(child: any) { el.parentElement.appendChild(child); },
      contains(child: any) { return child === el || children.includes(child); },
      closest(selector: string) { return localName === "pre" && selector.includes("pre:not") ? el : null; },
      querySelector(selector: string) { return children.find(c => c.localName === selector || "." + c.className === selector); },
      getBoundingClientRect: () => ({ left: 4, top: 6, right: 244, bottom: 86, width: 240, height: 80 }),
    });
    Object.defineProperties(el, {
      lastElementChild: { get: () => children.at(-1) },
      innerHTML: { set(html: string) {
        const pre = el.appendChild(element("pre"));
        pre.textContent = decode(html);
      } },
    });
    return el;
  }
  doc.createElement = element;
  doc.createElementNS = (_: string, name: string) => element(name);
  doc.head = element("head");
  doc.body = element("body");
  const root = doc.body.appendChild(element("div"));
  const pre = root.appendChild(element("pre"));
  pre.textContent = "def f(): pass";
  const toolbar = element("div");
  const middle = toolbar.appendChild(element("div"));
  middle.className = "middle";
  doc.querySelector = (s: string) => s === ".ProseMirror" ? root : s.includes(".toolbar") ? toolbar : null;
  const messages: any[] = [];
  const inst = { _iframeWindow: win, _postMessage: (msg: any) => messages.push(msg) };
  const editor = Object.assign(element("note-editor"), { getCurrentInstance: () => inst });
  const options = {
    doc: { createXULElement: () => editor } as unknown as Document,
    hostEl: element("div"), tabID: "tab", onOpenMathPalette() {},
    noteItem: { id: 1, libraryID: 1, key: "ABCD", isNote: () => true, isEditable: () => true },
  };
  function fire(name: string, target = pre, extra = {}) {
    const event = Object.assign(new Event(name), extra);
    Object.defineProperty(event, "target", { value: target });
    win.dispatchEvent(event);
  }
  return { doc, win, root, pre, fire, options, middle, messages };
}

test("overlay stays outside the editor, translates edit coordinates and cleans up", async () => {
  const { win, doc, root, pre, fire } = fixture();
  win.innerWidth = 320;
  const scope = new CleanupManager();
  const requests: any[][] = [];
  let readOnly = false;
  attachCodeNodeInteraction({ iframeWin: win, iframeDoc: doc, scope, getNoteKey: () => null,
    getFrameRect: () => ({ left: 10, top: 20 } as DOMRect), isReadOnly: () => readOnly,
    onRequestEdit: (...args) => requests.push(args) });
  fire("mouseover");
  const bar = doc.body.children[1];
  assert.equal(bar.className, "zsn-code-overlay-bar");
  assert.deepEqual(bar.children.map((child: Element) => child.localName), ["span", "button", "button"]);
  assert.equal(bar.style.top, "12px");
  assert.equal(bar.style.left, "238px");
  assert.equal(root.children.length, 1);
  assert.equal(bar.hidden, false);
  let copied = "";
  win.navigator = { clipboard: { writeText: async (value: string) => { copied = value; } } };
  bar.children[1].dispatchEvent(new Event("click"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(copied, pre.textContent);
  assert.equal(bar.children[1].textContent, "✓ 已复制");
  const originalRect = pre.getBoundingClientRect;
  pre.getBoundingClientRect = () => ({ top: -180, bottom: 600, right: 420 });
  fire("mousemove");
  assert.equal(bar.style.top, "6px");
  assert.equal(bar.style.left, "314px");
  assert.equal(bar.hidden, false);
  assert.equal(bar.children[1].textContent, "✓ 已复制");
  pre.getBoundingClientRect = () => ({ top: 40, bottom: 70, right: 240 });
  fire("mousemove");
  assert.equal(bar.style.top, "42px");
  assert.equal(bar.style.left, "234px");
  pre.getBoundingClientRect = originalRect;
  fire("dblclick");
  assert.equal(requests[0][0], pre);
  assert.equal(requests[0][1], pre.textContent);
  assert.equal(requests[0][2], "python");
  assert.equal(requests[0][3].top, 26);
  readOnly = true;
  fire("mousemove");
  assert.equal(bar.lastElementChild.hidden, true);
  fire("dblclick");
  assert.equal(requests.length, 1);
  fire("scroll");
  assert.equal(bar.hidden, true);
  scope.runAll();
  assert.equal(doc.body.children.length, 1);
  assert.equal(replaceCodeBlockInDom(doc, win, root, pre, "<pre><script>x</script></pre>").ok, false);
  assert.ok(replaceCodeBlockInDom(doc, win, root, pre, "<pre>new</pre>").ok);
  assert.equal(root.children[0].textContent, "new");
  assert.equal(root.lastElementChild.localName, "p");
  assert.equal(replaceCodeBlockInDom(doc, win, root, pre, "<pre>stale</pre>").ok, false);
});

test("bridge adds code after Sigma only on request and guards edit sessions", async () => {
  const { options, middle, messages, fire, pre, root } = fixture();
  const bridge = new EditorBridge();
  await bridge.mountNote(options);
  assert.equal(middle.children.length, 1);
  let opens = 0;
  const sessions: CodeEditSession[] = [];
  await bridge.mountNote({ ...options, onOpenCodePalette: () => opens++, onEditCodeBlock: s => sessions.push(s) });
  assert.deepEqual(middle.children.map((b: any) => b.className),
    ["toolbar-button zsn-editor-math-btn", "toolbar-button zsn-editor-code-btn"]);
  middle.lastElementChild.dispatchEvent(new Event("click"));
  fire("keydown", pre, { key: "k", altKey: true });
  fire("keydown", pre, { key: "K", ctrlKey: true, shiftKey: true });
  assert.equal(opens, 3);
  assert.ok((await bridge.insertCodeBlock("print(1)", "python")).ok);
  assert.match(messages[0].html, /^<p><\/p><pre>.*<\/pre><p><\/p>$/);
  fire("dblclick");
  bridge.cancelCodeEdit(sessions[0].token);
  assert.equal((await bridge.replaceCodeBlock(sessions[0].token, "a", "python")).ok, false);
  fire("dblclick");
  pre.textContent = "changed";
  assert.equal((await bridge.replaceCodeBlock(sessions[1].token, "b", "python")).ok, false);
  fire("dblclick");
  assert.ok((await bridge.replaceCodeBlock(sessions[2].token, "return 1", "python")).ok);
  assert.equal(root.children[0].textContent, "return 1");
  assert.equal((await bridge.replaceCodeBlock(sessions[2].token, "again", "python")).ok, false);
  bridge.unmount();
});

test("read-only bridge suppresses code actions until remounted editable", async () => {
  const { options, middle, fire } = fixture();
  const bridge = new EditorBridge();
  let opens = 0;
  const callbacks = { ...options, onOpenCodePalette: () => opens++, onEditCodeBlock: () => opens++ };
  await bridge.mountNote({ ...callbacks, readOnly: true });
  assert.equal(middle.children.length, 0);
  fire("keydown", undefined, { key: "k", altKey: true });
  fire("dblclick");
  assert.equal(opens, 0);
  assert.equal((await bridge.insertCodeBlock("print(42)", "python")).ok, false);
  await bridge.mountNote(callbacks);
  assert.equal(middle.children.length, 2);
  fire("dblclick");
  assert.equal(opens, 1);
  bridge.unmount();
});
