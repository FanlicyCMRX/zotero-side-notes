import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPix2TextEnv, detectPix2TextExecutable, ensurePix2TextServer, getPix2TextCandidatePaths,
  getPix2TextServerState, parseLocalPix2TextEndpoint, PIX2TEXT_FAST_SERVER_SCRIPT,
  reconcilePix2TextServer, resolveSiblingPython, stopManagedPix2TextServer, touchManagedPix2TextServer,
} from "../src/math/pix2textServer";
import { recognizeFormulaFromImage } from "../src/math/formulaOcr";
import { PREF_BRANCH } from "../src/types";

const endpoint = "http://127.0.0.1:8503/pix2text";
const command = "C:\\envs\\p2t\\Scripts\\p2t.exe";
const unreachable = async () => ({ status: 503 });
const tick = () => new Promise(resolve => setImmediate(resolve));

test.afterEach(stopManagedPix2TextServer);

test("only literal HTTP loopback hosts are managed, with a default or explicit port", () => {
  for (const [url, host, port] of [
    [endpoint + "?x=1", "127.0.0.1", 8503], ["http://LOCALHOST", "localhost", 8503],
    ["http://[::1]:1234/ocr", "[::1]", 1234], ["http://localhost:80/", "localhost", 80],
  ] as const) {
    assert.deepEqual(parseLocalPix2TextEndpoint(url), { host, port, probeUrl: "http://" + host + ":" + port + "/docs" });
  }
  for (const url of ["bad", "https://localhost", "http://localhost.example", "http://127.1", "http://0.0.0.0",
    "http://localhost@evil.org", "http://user@localhost", "http://localhost:0", "http://[::1]:65536"]) {
    assert.equal(parseLocalPix2TextEndpoint(url), null, url);
  }
});

test("Conda DLL paths precede PATH without changing the parent's environment", () => {
  const base = { PATH: "original", HF_ENDPOINT: "mirror", PYTHONIOENCODING: "ascii" };
  const paths = ["", "\\Library\\mingw-w64\\bin", "\\Library\\usr\\bin", "\\Library\\bin", "\\Scripts"]
    .map(s => "C:\\envs\\p2t" + s);
  for (const file of [command, command.slice(0, -4)]) {
    assert.deepEqual(buildPix2TextEnv(file, base), {
      PATH: [...paths, "original"].join(";"), HF_ENDPOINT: "mirror", PYTHONIOENCODING: "utf-8",
    });
  }
  assert.equal(base.PATH, "original");
  assert.deepEqual(buildPix2TextEnv("/opt/bin/p2t", { PATH: "bin" }), {
    PATH: "bin", HF_ENDPOINT: "https://hf-mirror.com", PYTHONIOENCODING: "utf-8",
  });
});

test("candidate paths follow platform-specific search order", () => {
  assert.deepEqual(getPix2TextCandidatePaths("win", "C:\\user\\", "C:\\Local"), [
    "C:\\user\\miniconda3\\envs\\p2t", "C:\\user\\anaconda3\\envs\\p2t", "C:\\user\\miniforge3\\envs\\p2t",
    "C:\\user\\pix2text-env", "C:\\Local\\miniconda3\\envs\\p2t", "D:\\miniconda3\\envs\\p2t", "D:\\anaconda3\\envs\\p2t",
  ].map(root => root + "\\Scripts\\p2t.exe"));
  for (const os of ["mac", "linux"] as const) {
    assert.deepEqual(getPix2TextCandidatePaths(os, "/home/user/"), [
      "miniconda3/envs/p2t", "anaconda3/envs/p2t", "miniforge3/envs/p2t", "pix2text-env",
    ].map(root => "/home/user/" + root + "/bin/p2t"));
  }
});

test("custom executable wins, then candidates, then PATH, then missing", async () => {
  const checked: string[] = [];
  const deps = {
    platform: "linux" as const, homeDir: "/home/u",
    exists: async (path: string) => { checked.push(path); return path === command || path.includes("anaconda3"); },
    pathSearch: async (name: string) => "/local/" + name,
  };
  assert.equal(await detectPix2TextExecutable(" " + command + " ", deps), command);
  assert.deepEqual(checked, [command]);
  assert.equal(await detectPix2TextExecutable("invalid", deps), "/home/u/anaconda3/envs/p2t/bin/p2t");
  assert.equal(await detectPix2TextExecutable("", { ...deps, exists: async () => false }), "/local/p2t");
  const missing = { ...deps, exists: async () => false, pathSearch: async () => { throw Error(); }, fetchImpl: unreachable };
  assert.equal(await detectPix2TextExecutable("", missing), null);
  assert.equal((await getPix2TextServerState(endpoint, "", missing)).status, "missing");
  await assert.rejects(ensurePix2TextServer({ deps: missing }), /未找到 p2t/);
});

function fixture() {
  let exit!: (code: { exitCode: number }) => void;
  const wait = new Promise<{ exitCode: number }>(resolve => { exit = resolve; });
  const stats = { kills: 0, launches: 0, probes: [] as string[], stdout: 0, stderr: 0 };
  const errors = ["first\nlast", " error\n \n", ""];
  const child = {
    kill() { stats.kills++; exit({ exitCode: -1 }); },
    wait: () => wait,
    stdout: { async readString() { return ++stats.stdout < 3 ? "info" : ""; } },
    stderr: { async readString() { stats.stderr++; return errors.shift() ?? ""; } },
  };
  const deps = {
    exists: async (path: string) => path === command,
    fetchImpl: async (url: string) => {
      stats.probes.push(url);
      return { status: stats.probes.length >= 3 ? 200 : 503 };
    },
    spawn: async (opts: unknown) => {
      stats.launches++;
      assert.deepEqual(opts, {
        command, arguments: ["serve", "-H", "127.0.0.1", "-p", "8503"], environmentAppend: true,
        environment: buildPix2TextEnv(command), stdout: "pipe", stderr: "pipe",
      });
      return child;
    },
  };
  return { stats, child, exit, options: { endpoint, customPath: command, deps } };
}

test("sibling Python search stays within the executable's environment", async () => {
  const python = "C:\\envs\\p2t\\python.exe";
  for (const file of [command, command.slice(0, -4)]) {
    assert.equal(await resolveSiblingPython(file, async path => path === python), python);
    assert.equal(await resolveSiblingPython(file, async () => false), null);
  }
  assert.equal(await resolveSiblingPython("/opt/bin/p2t", async () => true), "/opt/bin/python3");
  assert.equal(await resolveSiblingPython("/opt/bin/p2t", async path => path.endsWith("/python")), "/opt/bin/python");
  assert.equal(await resolveSiblingPython("/opt/custom/p2t", async () => true), null);
});

test("launches formula-only Python with IPv6 or falls back to p2t serve without a sibling", async () => {
  const python = "C:\\envs\\p2t\\python.exe";
  for (const fast of [true, false]) {
    const { options, child } = fixture();
    const calls: unknown[] = [];
    options.deps.exists = async path => path === command || (fast && path === python);
    options.deps.spawn = async opts => { calls.push(opts); return child; };
    await ensurePix2TextServer({
      endpoint: "http://[::1]:18503/pix2text", customPath: command,
      deps: { ...options.deps, workdir: "C:\\Temp" },
    });
    assert.deepEqual(calls, [{
      command: fast ? python : command,
      arguments: fast ? ["-u", "-c", PIX2TEXT_FAST_SERVER_SCRIPT, "::1", "18503"]
        : ["serve", "-H", "::1", "-p", "18503"],
      workdir: "C:\\Temp", environmentAppend: true, environment: buildPix2TextEnv(command),
      stdout: "pipe", stderr: "pipe",
    }]);
    await stopManagedPix2TextServer();
  }
});

test("remote endpoints skip probing and reachable external servers are never stopped", async () => {
  const { stats, options } = fixture();
  assert.deepEqual(await ensurePix2TextServer({ ...options, endpoint: "https://example.org/api" }),
    { ok: true, status: "external", message: "使用外部服务" });
  assert.equal(stats.probes.length, 0);
  for (const status of [200, 404, 405]) {
    options.deps.fetchImpl = async () => ({ status });
    assert.equal((await ensurePix2TextServer(options)).status, "external");
    await stopManagedPix2TextServer();
  }
  assert.equal(stats.launches, 0);
  assert.equal(stats.kills, 0);
});

test("one launch per host and port, shared polling survives one cancelled caller, then managed reuse and stop", async () => {
  const { stats, options } = fixture();
  const controller = new AbortController();
  const first = ensurePix2TextServer({ ...options, signal: controller.signal });
  const second = ensurePix2TextServer({ ...options, endpoint: endpoint + "/other" });
  await tick();
  assert.equal((await getPix2TextServerState(endpoint, command, options.deps)).status, "starting");
  controller.abort();
  await assert.rejects(first, /取消/);
  assert.equal((await second).status, "running");
  assert.deepEqual(stats.probes, Array(3).fill("http://127.0.0.1:8503/docs"));
  assert.equal((await ensurePix2TextServer(options)).status, "running");
  assert.equal((await getPix2TextServerState(endpoint, command, options.deps)).commandPath, command);
  const check = new AbortController();
  const recheck = ensurePix2TextServer({ ...options, signal: check.signal, deps: {
    ...options.deps, fetchImpl: (_, init) => new Promise((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(Error("cancelled")));
    }),
  } });
  check.abort();
  await assert.rejects(recheck, /取消/);
  assert.equal(stats.launches, 1);
  assert.equal(stats.kills, 0);
  await stopManagedPix2TextServer();
  await stopManagedPix2TextServer();
  assert.equal(stats.kills, 1);
  assert.equal((await getPix2TextServerState(endpoint, command, { ...options.deps, fetchImpl: unreachable })).status, "stopped");
});

test("an early exit reports the last non-empty stderr line across chunks and drains both pipes", async () => {
  const { stats, options, exit } = fixture();
  const result = ensurePix2TextServer(options);
  exit({ exitCode: 17 });
  await assert.rejects(result, /提前退出.*17.*last error$/);
  assert.equal(stats.stdout, 3);
  assert.equal(stats.stderr, 3);
  await stopManagedPix2TextServer();
  assert.equal(stats.kills, 0);
});

test("last waiter cancellation or timeout stops a child while waiting for readiness", async () => {
  for (const timeout of [false, true]) {
    const { stats, options } = fixture();
    const controller = new AbortController();
    const result = ensurePix2TextServer({ ...options, signal: controller.signal, timeoutMs: timeout ? 50 : 5000 });
    if (!timeout) {
      await tick();
      controller.abort();
    }
    await assert.rejects(result, timeout ? /超时/ : /取消/);
    assert.equal(stats.kills, 1);
  }
});

test("shutdown during a delayed spawn also cleans up the late handle", async () => {
  const { stats, options, child } = fixture();
  let finish!: (proc: typeof child) => void;
  options.deps.spawn = () => new Promise(resolve => { finish = resolve; });
  const result = ensurePix2TextServer(options);
  await tick();
  await stopManagedPix2TextServer();
  await assert.rejects(result, /取消/);
  finish(child);
  await tick();
  assert.equal(stats.kills, 1);
});

test("idle shutdown after five minutes is postponed by touch, reuse and local OCR", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { stats, options } = fixture();
  const start = ensurePix2TextServer(options);
  await tick();
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(150);
    await tick();
  }
  await start;
  const almost = 5 * 60 * 1000 - 1;
  t.mock.timers.tick(almost);
  touchManagedPix2TextServer();
  t.mock.timers.tick(almost);
  await ensurePix2TextServer(options);
  t.mock.timers.tick(almost);
  await recognizeFormulaFromImage({ bytes: new Uint8Array([1]) }, { provider: "pix2text", endpoint }, {
    fetchImpl: async () => Response.json({ latex: "x" }),
  });
  t.mock.timers.tick(almost);
  assert.equal(stats.kills, 0);
  assert.equal(stats.launches, 1);
  t.mock.timers.tick(1);
  assert.equal(stats.kills, 1);
});

test("an in-flight probe protects a managed child and manual stop clears the idle timer", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { stats, options } = fixture();
  const deps = { ...options.deps, idleTimeoutMs: 100 };
  const start = ensurePix2TextServer({ ...options, deps });
  await tick();
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(150);
    await tick();
  }
  await start;
  let finish!: (response: { status: number }) => void;
  deps.fetchImpl = () => new Promise(resolve => { finish = resolve; });
  const reuse = ensurePix2TextServer({ ...options, deps });
  t.mock.timers.tick(100);
  assert.equal(stats.kills, 0);
  finish({ status: 200 });
  await reuse;
  t.mock.timers.tick(99);
  assert.equal(stats.kills, 0);
  const clear = t.mock.method(globalThis, "clearTimeout");
  await stopManagedPix2TextServer();
  assert.equal(clear.mock.callCount(), 1);
  t.mock.timers.tick(500);
  assert.equal(stats.kills, 1);
});

test("startup, UI readiness and preference sync never probe Pix2Text, disabling stops it", async t => {
  const env = globalThis as any;
  const { Zotero, Services, ZoteroSideNotes } = env;
  t.after(() => { Object.assign(env, { Zotero, Services, ZoteroSideNotes }); });
  let ready!: () => void;
  const probes: string[] = [];
  const prefs: Record<string, unknown> = { formulaOcrProvider: "pix2text", formulaOcrEndpoint: endpoint };
  env.Services = {
    ww: { registerNotification() {}, unregisterNotification() {} },
    wm: { getEnumerator: () => ({ hasMoreElements: () => false }) },
  };
  env.Zotero = {
    uiReadyPromise: new Promise<void>(resolve => { ready = resolve; }),
    getMainWindows: () => [],
    getMainWindow: () => ({
      fetch: async (url: string) => { probes.push(url); return { status: 200 }; },
    }),
    Prefs: { get: (key: string) => prefs[key.slice(PREF_BRANCH.length)] },
  };
  await import("../src/index");
  const runtime = env.ZoteroSideNotes;
  runtime.start("chrome://zotero-side-notes/content/");
  await tick();
  assert.deepEqual(probes, []);
  ready();
  await tick();
  runtime.syncPrefs();
  await tick();
  assert.deepEqual(probes, []);
  const { stats, options } = fixture();
  await ensurePix2TextServer(options);
  runtime.syncPrefs();
  assert.equal(stats.kills, 0);
  prefs.formulaOcrPix2TextAutoStart = false;
  runtime.syncPrefs();
  assert.equal(stats.kills, 1);
  assert.deepEqual(probes, []);
  runtime.shutdown();
});

test("startup uses the window mediator when the main window throws and logs failed launches", async t => {
  const env = globalThis as any;
  const { Zotero, Services } = env;
  t.after(() => { Object.assign(env, { Zotero, Services }); });
  const errors: Error[] = [], probes: string[] = [];
  const win = {
    fetch: async (url: string) => { probes.push(url); return { status: 503 }; },
    IOUtils: { exists: async () => true },
    ChromeUtils: { importESModule: () => ({ Subprocess: { call: () => { throw Error("spawn failed"); } } }) },
  };
  env.Services = { wm: { getMostRecentWindow: (type: string) => type === "navigator:browser" ? win : null } };
  const prefs: Record<string, unknown> = {
    formulaOcrProvider: "pix2text", formulaOcrEndpoint: endpoint, formulaOcrPix2TextPath: command,
  };
  env.Zotero = {
    getMainWindow() { throw Error("not ready"); },
    logError: (error: Error) => errors.push(error),
    Prefs: { get: (key: string) => prefs[key.slice(PREF_BRANCH.length)] },
  };
  reconcilePix2TextServer();
  await tick();
  assert.deepEqual(probes, ["http://127.0.0.1:8503/docs"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /spawn failed/);
});

test("preference reconciliation uses the Gecko window and releases the child when auto-start is disabled", async t => {
  const { stats, options } = fixture();
  const env = globalThis as any;
  const original = env.Zotero;
  t.after(() => { env.Zotero = original; });
  const prefs: Record<string, unknown> = {
    formulaOcrEndpoint: endpoint, formulaOcrPix2TextPath: command, formulaOcrProvider: "pix2text",
  };
  const win = {
    URL, AbortController, TextEncoder,
    IOUtils: { exists: options.deps.exists },
    ChromeUtils: { importESModule: () => ({ Subprocess: { call: options.deps.spawn } }) },
    fetch: options.deps.fetchImpl,
  };
  env.Zotero = { getMainWindow: () => win, Prefs: { get: (key: string) => prefs[key.slice(PREF_BRANCH.length)] } };
  reconcilePix2TextServer();
  await tick();
  assert.equal(stats.launches, 1);
  prefs.formulaOcrPix2TextAutoStart = false;
  reconcilePix2TextServer();
  assert.equal(stats.kills, 1);
  prefs.formulaOcrPix2TextAutoStart = true;
  const urls: string[] = [];
  win.fetch = async (url: string) => {
    urls.push(url);
    return Response.json({ latex: "x" });
  };
  await recognizeFormulaFromImage({ bytes: new Uint8Array([1]) }, { endpoint: "http://localhost/pix2text" });
  assert.deepEqual(urls, ["http://localhost:8503/docs", "http://localhost:8503/pix2text"]);
});
