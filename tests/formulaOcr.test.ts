import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  cleanOcrLatex, prewarmFormulaOcr, recognizeFormulaFromImage, resolveOpenAiChatEndpoint, testFormulaOcrConfig,
  validateFormulaOcrConfig, type FormulaOcrConfig,
} from "../src/math/formulaOcr";
import { captureWindowRegion, computeCanvasIntersection, normalizeSelectionRect } from "../src/math/regionCapture";
import { DEFAULT_OCR_ENDPOINTS } from "../src/prefs";
import { createMathPalette } from "../src/ui/mathPalette";

const config: FormulaOcrConfig = {
  provider: "openai", endpoint: DEFAULT_OCR_ENDPOINTS.openai, model: "vision", apiKey: "secret",
};
const image = { bytes: new Uint8Array([0, 128, 255, 13, 10]), mime: "image/jpeg" };
const answer = (content: string) => Response.json({ choices: [{ message: { content } }] });

test("OCR strips fences, labels and matched delimiters, detecting block structures", () => {
  for (const raw of ["LaTeX: $x$", "公式：\\(x\\)", "\x60\x60\x60tex\n公式: x\n\x60\x60\x60"]) {
    assert.deepEqual(cleanOcrLatex(raw), { latex: "x", preferDisplay: false });
  }
  for (const raw of ["LaTeX: \x60\x60\x60latex\n$$ x $$\n\x60\x60\x60", "\\[x\\]"]) {
    assert.deepEqual(cleanOcrLatex(raw), { latex: "x", preferDisplay: true });
  }
  for (const env of ["align", "aligned", "cases", "pmatrix", "bmatrix", "equation*", "gathered"]) {
    assert.ok(cleanOcrLatex("\\begin{" + env + "}").preferDisplay);
  }
  assert.ok(cleanOcrLatex("a\\\\b").preferDisplay);
  assert.equal(cleanOcrLatex("\\frac{1}{2}").preferDisplay, false);
});

test("OCR normalizes legacy TeX bold without affecting other commands", () => {
  for (const form of ["\\mathrm{\\bf r}", "{\\bf r}", "\\mathrm{ \\bf r }"]) {
    assert.equal(cleanOcrLatex(form).latex, "\\mathbf{r}");
  }
  assert.equal(cleanOcrLatex("\\mathrm{ \\bf x }+{\\bf y_{1}}+{\\bfseries z}").latex,
    "\\mathbf{x}+\\mathbf{y_{1}}+{\\bfseries z}");
});

test("Ollama prewarm deduplicates per endpoint and model for 60 seconds, preserving IPv6", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const sent: Request[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    sent.push(new Request(url, init));
    return new Response();
  };
  const warm = (host = "localhost", model = "llava") => prewarmFormulaOcr({
    config: { ...config, endpoint: "http://" + host + ":11434/v1/chat/completions", model }, fetchImpl,
  });
  await Promise.all([warm(), warm()]);
  now += 59999;
  await warm();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].url, "http://localhost:11434/api/generate");
  assert.equal(sent[0].headers.has("Authorization"), false);
  assert.deepEqual(await sent[0].json(), { model: "llava", prompt: "", keep_alive: "5m" });
  await warm("[::1]");
  assert.equal(sent[1].url, "http://[::1]:11434/api/generate");
  await warm("localhost", "other");
  now++;
  await warm();
  assert.equal(sent.length, 4);
});

test("prewarm skips cloud, SimpleTex, non-Ollama ports, empty models and disabled Pix2Text", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => { calls++; return new Response(); };
  for (const cfg of [
    config, { ...config, endpoint: "http://localhost.example:11434" },
    { ...config, endpoint: "http://localhost:8080" },
    { ...config, endpoint: "http://localhost:11434/v1", model: " " },
    { provider: "simpletex", endpoint: "http://localhost:11434" },
    { provider: "pix2text", endpoint: "http://example.org", pix2textAutoStart: true },
    { provider: "pix2text", endpoint: "http://localhost", pix2textAutoStart: false },
  ] as const) await prewarmFormulaOcr({ config: cfg, fetchImpl });
  assert.equal(calls, 0);
  await prewarmFormulaOcr({ config: { ...config, endpoint: "http://127.0.0.1:11434" },
    fetchImpl: async () => { calls++; throw Error("offline"); } });
  assert.equal(calls, 1);
});

test("local Pix2Text prewarm uses the readiness probe and respects cancellation before and during startup", async () => {
  const cfg = { provider: "pix2text", endpoint: "http://[::1]:8503/pix2text", pix2textAutoStart: true } as const;
  const probes: string[] = [];
  const fetchImpl: typeof fetch = async url => { probes.push(String(url)); return new Response(); };
  await prewarmFormulaOcr({ config: cfg, fetchImpl, signal: AbortSignal.abort() });
  await prewarmFormulaOcr({ config: cfg, fetchImpl });
  assert.deepEqual(probes, ["http://[::1]:8503/docs"]);
  let signal: AbortSignal | undefined;
  const controller = new AbortController();
  const pending = prewarmFormulaOcr({ config: cfg, signal: controller.signal, fetchImpl: (_, init) => {
    signal = init!.signal!;
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(Error("aborted"))));
  } });
  controller.abort();
  await pending;
  assert.ok(signal?.aborted);
});

test("OpenAI endpoints accept a base or a complete URL, including query parameters", () => {
  assert.equal(resolveOpenAiChatEndpoint(" "), "https://api.openai.com/v1/chat/completions");
  assert.equal(resolveOpenAiChatEndpoint(" http://localhost:11434/v1/// "), "http://localhost:11434/v1/chat/completions");
  assert.equal(resolveOpenAiChatEndpoint("https://example.org/chat/completions/"), "https://example.org/chat/completions");
  assert.equal(resolveOpenAiChatEndpoint("https://example.org/v1/?a=1"), "https://example.org/v1/chat/completions?a=1");
});

test("validation requires HTTP(S), a vision model and provider-appropriate credentials", () => {
  for (const endpoint of ["", "file:///test", "no url", "https://localhost@evil.example"]) {
    assert.ok(validateFormulaOcrConfig({ ...config, endpoint }));
  }
  const empty = { ...config, apiKey: " " };
  assert.match(validateFormulaOcrConfig(empty)!, /未配置 API Key/);
  assert.match(validateFormulaOcrConfig({ ...config, model: "" })!, /模型/);
  for (const endpoint of ["http://127.0.0.1:8080", "http://localhost:11434/v1"]) {
    assert.equal(validateFormulaOcrConfig({ ...empty, endpoint }), null);
    assert.match(validateFormulaOcrConfig({ ...empty, endpoint, provider: "simpletex" })!, /API Key/);
  }
  assert.ok(validateFormulaOcrConfig({ ...empty, endpoint: "https://localhost.example" }));
  assert.equal(validateFormulaOcrConfig({ ...empty, provider: "pix2text" }), null);
});

test("OpenAI sends a clean multimodal request and omits empty local bearer tokens", async () => {
  for (const cfg of [config, { ...config, endpoint: "http://localhost/v1", apiKey: "" }]) {
    let sent: Request | undefined;
    const result = await recognizeFormulaFromImage(image, cfg, {
      fetchImpl: async (url, init) => { sent = new Request(url, init); return answer("$$x$$"); },
    });
    assert.ok(sent);
    assert.equal(sent.url, cfg.endpoint + "/chat/completions");
    assert.equal(sent.headers.get("Authorization"), cfg.apiKey ? "Bearer secret" : null);
    assert.equal(sent.headers.get("Content-Type"), "application/json");
    const payload = await sent.json();
    assert.equal(payload.model, "vision");
    const [prompt, part] = payload.messages[0].content;
    assert.match(prompt.text, /only clean LaTeX/);
    assert.equal(part.image_url.url, "data:image/jpeg;base64," + Buffer.from(image.bytes).toString("base64"));
    assert.deepEqual(result, { latex: "x", preferDisplay: true });
  }
});

for (const provider of ["simpletex", "pix2text"] as const) {
  test(provider + " multipart preserves binary image, filename, fields and auth", async () => {
    const simple = provider === "simpletex";
    let sent: Request | undefined;
    const result = await recognizeFormulaFromImage(image, { provider, apiKey: "token-value" }, {
      fetchImpl: async (url, init) => {
        sent = new Request(url, init);
        return Response.json(simple ? { status: true, res: { latex: "$x$" } } : { results: [{ text: "x" }] });
      },
    });
    assert.ok(sent);
    assert.equal(sent.url, DEFAULT_OCR_ENDPOINTS[provider]);
    assert.match(sent.headers.get("Content-Type")!, /^multipart\/form-data; boundary=/);
    assert.equal(sent.headers.get("token"), simple ? "token-value" : null);
    assert.equal(sent.headers.get("Authorization"), null);
    const form = await sent.formData();
    assert.equal(form.get("file_type"), simple ? null : "formula");
    const file = form.get(simple ? "file" : "image") as File;
    assert.equal(file.type, image.mime);
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), image.bytes);
    assert.equal(result.latex, "x");
  });
}

test("Pix2Text handles alternate response formats", async () => {
  const numeric = await recognizeFormulaFromImage(image, { provider: "pix2text" }, {
    fetchImpl: async () => new Response("123"),
  });
  assert.equal(numeric.latex, "123");
  for (const raw of [{ results: "x" }, { latex: "x" }, { res: { latex: "x" } }, "x"]) {
    const result = await recognizeFormulaFromImage(image, { provider: "pix2text" }, {
      fetchImpl: async () => typeof raw === "string" ? new Response(raw) : Response.json(raw),
    });
    assert.equal(result.latex, "x");
  }
});

test("localized errors cover auth, rate limits, network failures and missing content", async () => {
  for (const [status, pattern] of [[401, /401 密钥无效/], [403, /403 密钥无效/], [429, /429 请求过于频繁/]] as const) {
    await assert.rejects(recognizeFormulaFromImage(image, config, {
      fetchImpl: async () => new Response("", { status }),
    }), pattern);
  }
  await assert.rejects(recognizeFormulaFromImage(image, config, {
    fetchImpl: async () => { throw Error("secret"); },
  }), /网络或服务不可达/);
  await assert.rejects(recognizeFormulaFromImage(image, config, { fetchImpl: async () => answer(" ") }), /未识别到公式内容/);
  await assert.rejects(recognizeFormulaFromImage(image, { provider: "simpletex", apiKey: "abc" }, {
    fetchImpl: async () => Response.json({ status: false }),
  }), /SimpleTex/);
});

test("abort and timeout propagate to fetch even when the adapter ignores the signal", async () => {
  for (const timeout of [false, true]) {
    const controller = new AbortController();
    let forwarded: AbortSignal | null | undefined;
    const pending = recognizeFormulaFromImage(image, config, {
      signal: controller.signal, timeoutMs: timeout ? 5 : 1000,
      fetchImpl: (_, init) => { forwarded = init?.signal; return new Promise(() => {}); },
    });
    if (!timeout) controller.abort();
    await assert.rejects(pending, timeout ? /超时/ : /取消/);
    assert.ok(forwarded?.aborted);
  }
  const signal = AbortSignal.abort();
  await assert.rejects(recognizeFormulaFromImage(image, config, { signal }), /取消/);
});

test("connection test validates before sending a fixed PNG", async () => {
  let body = "";
  const fetchImpl: typeof fetch = async (_, init) => { body = String(init?.body); return answer("1+1"); };
  assert.equal((await testFormulaOcrConfig({ ...config, apiKey: "" }, { fetchImpl })).ok, false);
  assert.equal(body, "");
  assert.ok((await testFormulaOcrConfig(config, { fetchImpl })).ok);
  assert.match(body, /data:image\/png;base64,iVBOR/);
});

test("selection clamps both corners and maps native PDF pixels to relative CSS coordinates", () => {
  const bounds = { width: 120, height: 80 };
  const sel = normalizeSelectionRect(140, 70, 20, -5, bounds);
  assert.deepEqual(sel, { left: 20, top: 0, width: 100, height: 70 });
  assert.equal(normalizeSelectionRect(-10, 0, -2, 70, bounds).width, 0);
  const canvas = { left: 0, top: 10, width: 80, height: 100 };
  assert.deepEqual(computeCanvasIntersection(sel, canvas, 160, 300), {
    sx: 40, sy: 0, sw: 120, sh: 180, dx: 0, dy: 10, dw: 60, dh: 60,
  });
  assert.equal(computeCanvasIntersection(sel, { ...canvas, top: 70 }, 160, 300), null);
  assert.equal(computeCanvasIntersection(sel, canvas, 0, 300), null);
});

class ElementStub extends EventTarget {
  title = "";
  children: ElementStub[] = [];
  parent?: ElementStub;
  hidden = false;
  value = "";
  textContent = "";
  selectionStart = 0;
  selectionEnd = 0;
  classes = new Set<string>();
  classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    toggle: (name: string, on: boolean) => on ? this.classes.add(name) : this.classes.delete(name),
  };
  set className(name: string) { this.classes = new Set(name.split(" ")); }
  props = new Map<string, string>();
  style = {
    getPropertyValue: (name: string) => this.props.get(name) ?? "",
    getPropertyPriority: () => "",
    setProperty: (name: string, value: string) => this.props.set(name, value),
  };
  append(...nodes: ElementStub[]) { for (const node of nodes) this.appendChild(node); }
  appendChild(node: ElementStub) { node.parent = this; this.children.push(node); return node; }
  replaceChildren() { this.children = []; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); }
  setAttribute() {}
  focus() {}
  setSelectionRange(a: number, b: number) { this.selectionStart = a; this.selectionEnd = b; }
  getBoundingClientRect() { return { width: 100, height: 90 }; }
  querySelectorAll() { return []; }
  contains(node: ElementStub) { return this.children.includes(node); }
}

function emit(target: EventTarget, type: string, props: object = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), props);
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function windowFixture() {
  const body = new ElementStub();
  const all: ElementStub[] = [];
  const find = (cls: string) => all.find(node => node.classes.has(cls))!;
  const draws: unknown[][] = [];
  const context = {
    scale() {}, fillRect() {},
    drawImage(...args: unknown[]) { draws.push(args); },
    drawWindow(...args: unknown[]) {
      assert.ok(!body.children.includes(find("zsn-snip-overlay")));
      draws.push(args);
    },
  };
  const document = {
    body, getElementById: () => null, querySelectorAll: (_selector: string): object[] => [],
    createElementNS(_: string, tag: string) {
      const el = new ElementStub();
      all.push(el);
      if (tag === "canvas") Object.assign(el, {
        getContext: () => context, toDataURL: () => "data:image/png;base64,AP8=",
      });
      return el;
    },
  };
  const opened: string[] = [];
  const win = Object.assign(new EventTarget(), {
    document, innerWidth: 800, innerHeight: 600, scrollX: 3, scrollY: 5, devicePixelRatio: 2,
    atob, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    openPreferences: (id: string) => opened.push(id),
  });
  return { win, body, find, draws, opened, all };
}

function paletteFixture(t: TestContext, apiKey = "token") {
  const env = globalThis as any;
  const { Zotero, fetch } = env;
  env.Zotero = { Prefs: { get: (k: string) => k.endsWith("formulaOcrApiKey") ? apiKey : undefined } };
  env.fetch = async () => answer("$$x^2$$");
  const fixture = windowFixture();
  const { win, find } = fixture;
  const handle = createMathPalette(win, { onInsertFormula: async () => true, onInsertNativeBlank: async () => true });
  t.after(() => { handle.destroy(); Object.assign(env, { Zotero, fetch }); });
  handle.open();
  const palette = find("zsn-math-palette"), composer = find("zsn-mp-composer");
  const file = { type: "image/png", arrayBuffer: async () => image.bytes.buffer };
  const data = { items: [{ type: file.type, getAsFile: () => file }] };
  return { ...fixture, handle, palette, composer, file, data };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test("overriding the endpoint never forwards stored credentials to another server", async t => {
  paletteFixture(t);
  let authorization: string | null = "not sent";
  await recognizeFormulaFromImage(image, { endpoint: "http://localhost:11434/v1" }, {
    fetchImpl: async (_, init) => {
      authorization = new Headers(init?.headers).get("Authorization");
      return answer("x");
    },
  });
  assert.equal(authorization, null);
});

test("display template in an empty visual preview switches to block mode before insertion", t => {
  const { composer, find, all } = paletteFixture(t);
  const stage = find("zsn-mp-preview-stage");
  emit(stage, "click");
  const bracket = find("zsn-mp-struct-row").children.find(b => b.children[1].textContent === "括号")!;
  emit(bracket, "click");
  emit(all.find(b => b.title.startsWith("分段函数"))!, "click");
  assert.ok(find("zsn-mp-delim-pill").classes.has("zsn-is-block"));
  assert.match(composer.value, /^\\begin\{cases\}/);
  assert.ok(stage.classes.has("zsn-has-caret"));
});

test("plain LaTeX fallback navigates commands, and capture leaves the first Escape for the visual range", t => {
  const { win, handle, composer, find } = paletteFixture(t);
  const stage = find("zsn-mp-preview-stage");
  composer.value = "\\alpha+{}";
  emit(composer, "input");
  emit(stage, "click");
  emit(stage, "keydown", { key: "Home" });
  emit(stage, "keydown", { key: "Tab" });
  assert.equal(composer.selectionStart, 8);
  emit(stage, "keydown", { key: "Home" });
  emit(stage, "keydown", { key: "ArrowRight", shiftKey: true });
  assert.deepEqual([composer.selectionStart, composer.selectionEnd], [0, 6]);
  assert.equal(emit(win, "keydown", { key: "Escape" }), false);
  assert.ok(emit(stage, "keydown", { key: "Escape" }));
  assert.ok(handle.isOpen());
  assert.ok(emit(win, "keydown", { key: "Escape" }));
  assert.equal(handle.isOpen(), false);
});

test("a template inserted from the textarea participates in visual undo", t => {
  const { composer, find } = paletteFixture(t);
  composer.value = "x";
  composer.setSelectionRange(0, 1);
  emit(composer, "input");
  emit(find("zsn-mp-tpl-btn"), "click");
  assert.match(composer.value, /frac\{x\}/);
  const stage = find("zsn-mp-preview-stage");
  emit(stage, "click");
  emit(stage, "keydown", { key: "z", ctrlKey: true });
  assert.equal(composer.value, "x");
  assert.deepEqual([composer.selectionStart, composer.selectionEnd], [0, 1]);
});

test("open and openEdit cancel previous prewarm, close and destroy cancel pending requests", t => {
  const { handle } = paletteFixture(t);
  let id = 0;
  (globalThis as any).Zotero.Prefs.get = (k: string) => k.endsWith("formulaOcrEndpoint")
    ? "http://localhost:11434/v1" : k.endsWith("formulaOcrModel") ? "test-" + (++id) : undefined;
  const signals: AbortSignal[] = [];
  globalThis.fetch = async (_, init) => { signals.push(init!.signal!); return new Response(); };
  handle.open();
  handle.openEdit({ token: "a", noteKey: "b", latex: "x", displayMode: false, canChangeDisplayMode: true });
  assert.deepEqual(signals.map(s => s.aborted), [true, false]);
  handle.close();
  handle.open();
  handle.destroy();
  assert.deepEqual(signals.map(s => s.aborted), [true, true, true]);
});

test("image paste fills empty draft, refreshes preview and selects block mode, leaving text paste alone", async t => {
  const { find, composer, data } = paletteFixture(t);
  const status = find("zsn-mp-ocr-status");
  assert.ok(status.hidden);
  assert.equal(emit(composer, "paste", { clipboardData: { items: [{ type: "text/plain" }] } }), false);
  assert.ok(emit(composer, "paste", { clipboardData: data }));
  assert.ok(status.classes.has("zsn-is-loading"));
  assert.ok(find("zsn-mp-ocr-btn").classes.has("zsn-is-busy"));
  assert.equal(find("zsn-mp-ocr-action").textContent, "取消");
  await tick();
  assert.equal(composer.value, "x^2");
  assert.equal(find("zsn-mp-preview-stage").textContent, "x^2");
  assert.ok(find("zsn-mp-delim-pill").classes.has("zsn-is-block"));
  assert.equal(find("zsn-mp-ocr-msg").textContent, "已填入识别结果");
  assert.ok(status.classes.has("zsn-is-ok"));
  assert.ok(!find("zsn-mp-ocr-btn").classes.has("zsn-is-busy"));
});

test("drop highlight clears on leave and insertion replaces only the current selection, preserving edit mode", async t => {
  const { handle, find, composer, palette, file } = paletteFixture(t);
  handle.openEdit({ token: "a", noteKey: "b", latex: "1+y=4", displayMode: false, canChangeDisplayMode: false });
  composer.setSelectionRange(2, 3);
  const drag = { dataTransfer: { files: [file] } };
  assert.ok(emit(palette, "dragover", drag));
  assert.ok(palette.classes.has("zsn-mp-drop-active"));
  emit(palette, "dragleave");
  assert.ok(!palette.classes.has("zsn-mp-drop-active"));
  emit(palette, "dragover", drag);
  assert.ok(emit(palette, "drop", drag));
  assert.ok(!palette.classes.has("zsn-mp-drop-active"));
  await tick();
  assert.equal(composer.value, "1+x^2=4");
  assert.equal(composer.selectionStart, 5);
  assert.ok(!find("zsn-mp-delim-pill").classes.has("zsn-is-block"));
});

test("unconfigured image paste provides an actionable settings link without network traffic", async t => {
  const { palette, find, data, opened } = paletteFixture(t, "");
  let requests = 0;
  globalThis.fetch = async () => { requests++; return answer("x"); };
  emit(palette, "paste", { clipboardData: data });
  await tick();
  assert.equal(requests, 0);
  assert.ok(find("zsn-mp-ocr-status").classes.has("zsn-is-error"));
  assert.match(find("zsn-mp-ocr-msg").textContent, /未配置 API Key/);
  const action = find("zsn-mp-ocr-action");
  assert.equal(action.textContent, "前往设置");
  emit(action, "click");
  assert.deepEqual(opened, ["zotero-side-notes-prefpane"]);
});

test("cancel and close abort pending recognition and late responses cannot overwrite a reopened palette", async t => {
  const { handle, composer, data, find } = paletteFixture(t);
  for (const close of [false, true]) {
    let signal: AbortSignal | undefined;
    let finish!: (r: Response) => void;
    globalThis.fetch = async (_, init) => {
      signal = init!.signal!;
      return new Promise(resolve => { finish = resolve; });
    };
    emit(composer, "paste", { clipboardData: data });
    await tick();
    if (close) handle.close();
    else emit(find("zsn-mp-ocr-action"), "click");
    assert.ok(signal?.aborted);
    assert.ok(find("zsn-mp-ocr-status").hidden);
    handle.open();
    finish(answer("late"));
    await tick();
    assert.equal(composer.value, "");
  }
});

test("Alt+S hides the palette, Escape cancels only the snip and destroy releases the overlay", async t => {
  const { handle, win, palette, body, find } = paletteFixture(t);
  assert.ok(emit(win, "keydown", { altKey: true, key: "s" }));
  assert.equal(palette.props.get("visibility"), "hidden");
  assert.equal(palette.props.get("pointer-events"), "none");
  const overlay = find("zsn-snip-overlay");
  assert.equal(overlay.children.filter(c => c.classes.has("zsn-snip-dim")).length, 4);
  assert.ok(emit(win, "keydown", { key: "Escape" }));
  await tick();
  assert.ok(handle.isOpen());
  assert.equal(palette.props.get("visibility"), "");
  assert.ok(!body.children.includes(overlay));
  emit(find("zsn-mp-ocr-btn"), "click");
  handle.destroy();
  await tick();
  assert.equal(body.children.length, 0);
});

test("snip cancellation handles right button, context menu, blur, abort, and tiny drags", async () => {
  for (const type of ["mousedown", "contextmenu", "blur", "abort", "tiny"]) {
    const { win, body, draws } = windowFixture();
    const controller = new AbortController();
    const pending = captureWindowRegion(win, { signal: controller.signal });
    if (type === "abort") controller.abort();
    else if (type === "tiny") {
      emit(win, "mousedown", { button: 0, clientX: 1, clientY: 1 });
      emit(win, "mouseup", { button: 0, clientX: 8, clientY: 80 });
    } else emit(win, type, { button: 2 });
    assert.equal(await pending, null);
    assert.equal(body.children.length, 0);
    assert.equal(draws.length, 0);
  }
});

test("snip button sends the captured PNG after restoring the palette and fills the selected range", async t => {
  const { win, palette, find, composer, body } = paletteFixture(t);
  composer.value = "a=b";
  composer.setSelectionRange(2, 3);
  let requestBody = "";
  let restored = false;
  globalThis.fetch = async (_, init) => {
    restored = !body.children.includes(find("zsn-snip-overlay")) && palette.props.get("visibility") === "";
    requestBody = String(init?.body);
    return answer("\\[y+1\\]");
  };
  emit(find("zsn-mp-ocr-btn"), "click");
  emit(win, "mousedown", { button: 0, clientX: 100, clientY: 60 });
  emit(win, "mousemove", { clientX: 80, clientY: 50 });
  emit(win, "mouseup", { button: 0, clientX: 30, clientY: 30 });
  await tick();
  assert.ok(restored);
  assert.match(requestBody, /data:image\/png;base64,AP8=/);
  assert.equal(composer.value, "a=y+1");
  assert.ok(!find("zsn-mp-delim-pill").classes.has("zsn-is-block"));
  assert.ok(find("zsn-mp-ocr-status").classes.has("zsn-is-ok"));
});

test("snip composites clipped nested reader canvas at native scale, otherwise uses scrolled HiDPI drawWindow", async () => {
  for (const pdf of [false, true]) {
    const { win, draws } = windowFixture();
    const canvas = { width: 300, height: 300, getBoundingClientRect: () => ({ left: -10, top: -10, width: 100, height: 100 }) };
    const frame = (left: number, child: object) => ({
      getBoundingClientRect: () => ({ left, top: 10, width: 150, height: 200 }),
      contentDocument: { querySelectorAll: (s: string) => s.includes("canvas") === (child === canvas) ? [child] : [] },
    });
    if (pdf) win.document.querySelectorAll = s => s.includes("iframe") ? [frame(40, frame(10, canvas))] : [];
    const pending = captureWindowRegion(win);
    emit(win, "mousedown", { button: 0, clientX: 30, clientY: 30 });
    emit(win, "mouseup", { button: 0, clientX: 90, clientY: 60 });
    const result = await pending;
    assert.ok(result);
    assert.deepEqual(result.bytes, new Uint8Array([0, 255]));
    assert.equal(result.width, pdf ? 180 : 120);
    assert.equal(result.height, pdf ? 90 : 60);
    assert.deepEqual(draws, [pdf ? [canvas, 30, 60, 120, 90, 20, 0, 40, 30] : [win, 33, 35, 60, 30, "rgb(255,255,255)"]]);
  }
});
