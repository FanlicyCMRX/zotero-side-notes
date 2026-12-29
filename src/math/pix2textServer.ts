import { DEFAULT_OCR_ENDPOINTS, getPref } from "../prefs";

export const PIX2TEXT_INSTALL_COMMAND = 'python -m venv "$HOME\\pix2text-env"; & "$HOME\\pix2text-env\\Scripts\\pip.exe" install -i https://pypi.tuna.tsinghua.edu.cn/simple "pix2text[serve]" "rapidocr>=3.9.1,<3.10"';

export const PIX2TEXT_FAST_SERVER_SCRIPT = String.raw`
import io, json, socket, sys, threading
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ready_event = threading.Event()
lock = threading.Lock()
model = warmup_error = None

def warmup():
    global model, warmup_error
    try:
        from pix2text.latex_ocr import LatexOCR
        model = LatexOCR()
    except Exception as exc:
        warmup_error = str(exc) or repr(exc)
        print("Pix2Text warmup failed:", warmup_error, file=sys.stderr)
    finally:
        ready_event.set()

class Handler(BaseHTTPRequestHandler):
    def reply(self, code, **data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] not in ("/", "/docs"):
            return self.send_error(404)
        self.reply(200, status="ready" if model is not None else "warming")

    def do_POST(self):
        if self.path.split("?")[0].rstrip("/") != "/pix2text":
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if size <= 0 or self.headers.get_content_type() != "multipart/form-data":
                return self.reply(400, error="Expected multipart image")
            header = "Content-Type: " + self.headers["Content-Type"] + "\r\n\r\n"
            form = BytesParser(policy=default).parsebytes(header.encode() + self.rfile.read(size))
            data = next((part.get_payload(decode=True) for part in form.iter_parts()
                         if part.get_param("name", header="content-disposition") in ("image", "file")), None)
            if not data:
                return self.reply(400, error="Missing image")
            ready_event.wait()
            if warmup_error:
                return self.reply(500, error=warmup_error)
            from PIL import Image
            with Image.open(io.BytesIO(data)) as source:
                img = source.convert("RGB")
        except (ValueError, OSError) as exc:
            return self.reply(400, error=str(exc))
        try:
            with lock:
                result = model.recognize(img)
            latex = result["text"] if isinstance(result, dict) else result
            self.reply(200, status_code=200, results=latex.strip())
        except Exception as exc:
            self.reply(500, error=str(exc))

host, port = sys.argv[1:]
if ":" in host:
    ThreadingHTTPServer.address_family = socket.AF_INET6
with ThreadingHTTPServer((host, int(port)), Handler) as server:
    threading.Thread(target=warmup, daemon=True).start()
    server.serve_forever()
`;

type Platform = "win" | "mac" | "linux";
type Environment = Record<string, string>;
type Endpoint = { host: string; port: number; probeUrl: string };
type State = {
  status: "running" | "external" | "starting" | "stopped" | "missing";
  commandPath?: string;
  message: string;
};
type Ready = { ok: boolean; status: "running" | "external"; message: string };
type Pipe = { readString(): Promise<string> };
interface Child {
  stdout?: Pipe;
  stderr?: Pipe;
  wait(): Promise<{ exitCode: number }>;
  kill(): unknown;
}
interface SpawnOptions {
  command: string;
  arguments: string[];
  workdir?: string;
  environmentAppend: true;
  environment: Environment;
  stdout: "pipe";
  stderr: "pipe";
}
interface Dependencies {
  idleTimeoutMs?: number;
  platform?: Platform;
  homeDir?: string;
  localAppData?: string;
  workdir?: string;
  exists?: (path: string) => Promise<boolean>;
  pathSearch?: (name: string) => Promise<string | null>;
  baseEnv?: Environment;
  spawn?: (opts: SpawnOptions) => Promise<Child>;
  fetchImpl?: (url: string, init: RequestInit) => Promise<{ status: number }>;
}

const env = globalThis as any;
// During bootstrap a window may be missing, closing, or only expose some APIs.
function web(name: string) {
  for (const source of [
    () => env.Zotero?.getMainWindow?.(),
    () => env.Services?.wm?.getMostRecentWindow?.("navigator:browser"),
    () => env,
  ]) {
    try {
      const win = source();
      const api = win?.[name];
      if (api != null) return name === "fetch" ? api.bind(win) : api;
    } catch { /* Try the next window or the bootstrap scope. */ }
  }
}

function requireWeb(name: "URL" | "AbortController" | "fetch") {
  const api = web(name);
  if (!api) throw Error("Pix2Text 启动失败，Zotero 尚未提供 " + name);
  return api;
}

function subprocess() {
  const chrome = web("ChromeUtils");
  try {
    return chrome.importESModule("resource://gre/modules/Subprocess.sys.mjs").Subprocess;
  } catch {
    return chrome.import("resource://gre/modules/Subprocess.jsm").Subprocess;
  }
}

export function parseLocalPix2TextEndpoint(endpoint: string): Endpoint | null {
  // Check the literal authority too: URL normalizes forms like 127.1 and drops :80.
  const match = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::(\d+))?(?=[/?#]|$)/i.exec(endpoint.trim());
  if (!match) return null;
  const host = match[1].toLowerCase();
  const port = Number(match[2] ?? 8503);
  if (port < 1 || port > 65535) return null;
  const Url = requireWeb("URL");
  try { new Url(endpoint); } catch { return null; }
  return { host, port, probeUrl: "http://" + host + ":" + port + "/docs" };
}

export function buildPix2TextEnv(commandPath: string, baseEnv: Environment = {}): Environment {
  const result: Environment = { ...baseEnv, HF_ENDPOINT: baseEnv.HF_ENDPOINT ?? "https://hf-mirror.com", PYTHONIOENCODING: "utf-8" };
  const root = /^(.*)\\Scripts\\p2t(?:\.exe)?$/i.exec(commandPath)?.[1];
  if (root) {
    const paths = ["", "\\Library\\mingw-w64\\bin", "\\Library\\usr\\bin", "\\Library\\bin", "\\Scripts"];
    const path = paths.map(dir => root + dir).concat(baseEnv.PATH || baseEnv.Path || []).join(";");
    // Gecko merges variables by exact spelling, even on Windows.
    result.PATH = path;
    if ("Path" in result) result.Path = path;
  }
  return result;
}

export function getPix2TextCandidatePaths(platform: Platform, homeDir: string, localAppData?: string): string[] {
  const win = platform === "win";
  const home = homeDir.replace(/[\\/]+$/, "");
  const roots = home ? ["miniconda3/envs/p2t", "anaconda3/envs/p2t", "miniforge3/envs/p2t", "pix2text-env"]
    .map(dir => home + "/" + dir) : [];
  if (!win) return roots.map(root => root + "/bin/p2t");
  if (localAppData) roots.push(localAppData.replace(/[\\/]+$/, "") + "/miniconda3/envs/p2t");
  roots.push("D:/miniconda3/envs/p2t", "D:/anaconda3/envs/p2t");
  return roots.map(root => root.replace(/\//g, "\\") + "\\Scripts\\p2t.exe");
}

const fileExists = async (path: string): Promise<boolean> => !!(await web("IOUtils")?.exists(path));

export async function resolveSiblingPython(
  commandPath: string, exists: (p: string) => Promise<boolean> = fileExists,
): Promise<string | null> {
  const win = /^(.*)\\Scripts\\p2t(?:\.exe)?$/i.exec(commandPath);
  const unix = /^(.*\/bin)\/p2t$/.exec(commandPath);
  const paths = win ? [win[1] + "\\python.exe"] : unix ? [unix[1] + "/python3", unix[1] + "/python"] : [];
  for (const path of paths) {
    try { if (await exists(path)) return path; } catch { /* Fall back to the CLI. */ }
  }
  return null;
}

export async function detectPix2TextExecutable(customPath = "", deps: Dependencies = {}): Promise<string | null> {
  const platform = deps.platform ?? (env.Zotero?.isWin ? "win" : env.Zotero?.isMac ? "mac" : "linux");
  const variable = (name: string) => deps.baseEnv?.[name] ?? env.Services?.env?.get(name);
  const home = deps.homeDir ?? variable(platform === "win" ? "USERPROFILE" : "HOME") ?? "";
  const local = deps.localAppData ?? variable("LOCALAPPDATA");
  const exists = deps.exists ?? fileExists;
  for (const path of [customPath.trim(), ...getPix2TextCandidatePaths(platform, home, local)]) {
    try { if (path && await exists(path)) return path; } catch { /* Try the next location. */ }
  }
  try {
    if (deps.pathSearch) return await deps.pathSearch("p2t");
    const sp = subprocess();
    const base = sp.getEnvironment?.();
    if (platform === "win" && base?.Path && !base.PATH) {
      return await sp.pathSearch("p2t", { ...base, PATH: base.Path });
    }
    return await sp.pathSearch("p2t");
  } catch { return null; }
}

const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
interface ManagedServer {
  idleTimeoutMs: number;
  idleTimer?: ReturnType<typeof setTimeout>;
  child: Child;
  commandPath: string;
  startup: AbortSignal;
  exit: Promise<string>;
}
const managed = new Map<string, ManagedServer>();
type Flight = { controller: AbortController; promise: Promise<Ready>; waiters: number };
const flights = new Map<string, Flight>();
const external: Ready = { ok: true, status: "external", message: "使用外部服务" };
const running: Ready = { ok: true, status: "running", message: "运行中" };

function resetIdleTimer(key: string, server: ManagedServer) {
  clearTimeout(server.idleTimer);
  server.idleTimer = setTimeout(() => {
    if (managed.get(key) !== server) return;
    // A slow readiness check can outlive the previous idle deadline.
    if (flights.has(key)) return resetIdleTimer(key, server);
    void stopEndpoint(key);
  }, server.idleTimeoutMs);
}

export function touchManagedPix2TextServer(endpoint?: string) {
  const key = endpoint && parseLocalPix2TextEndpoint(endpoint)?.probeUrl;
  for (const [url, server] of managed) {
    if (endpoint === undefined || url === key) resetIdleTimer(url, server);
  }
}

async function probe(url: string, deps: Dependencies, signal?: AbortSignal) {
  const send = deps.fetchImpl ?? requireWeb("fetch");
  const controller = new (requireWeb("AbortController"))();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 2000);
  signal?.addEventListener("abort", abort);
  try {
    const response = await send(url, {
      signal: controller.signal, credentials: "omit", redirect: "manual", cache: "no-store",
    });
    return response.status > 0 && response.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    abort();
  }
}

export async function getPix2TextServerState(
  endpoint = DEFAULT_OCR_ENDPOINTS.pix2text, customPath = "", deps: Dependencies = {},
): Promise<State> {
  const local = parseLocalPix2TextEndpoint(endpoint);
  if (!local) return { status: "external", message: external.message };
  const key = local.probeUrl;
  const reachable = !flights.has(key) && await probe(key, deps);
  const server = managed.get(key);
  if (flights.has(key)) return { status: "starting", commandPath: server?.commandPath, message: "正在启动…" };
  if (reachable) return server
    ? { status: "running", commandPath: server.commandPath, message: running.message }
    : { status: "external", message: "外部服务运行中" };
  if (server) return { status: "running", commandPath: server.commandPath, message: "进程运行中，服务未响应" };
  const commandPath = await detectPix2TextExecutable(customPath, deps);
  return commandPath ? { status: "stopped", commandPath, message: "未启动" }
    : { status: "missing", message: "未找到 p2t" };
}

async function drain(pipe?: Pipe) {
  let tail = "";
  try {
    while (pipe) {
      const chunk = await pipe.readString();
      if (!chunk) break;
      tail = (tail + chunk).slice(-4096);
    }
  } catch { /* Gecko can signal EOF by rejecting readString. */ }
  return tail.trim().split(/[\r\n]+/).pop()?.trim();
}

async function kill(child: Child) {
  try { await child.kill(); } catch (error) { env.Zotero?.logError?.(error); }
}

function checkCancelled(signal: AbortSignal) {
  if (signal.aborted) throw Error("已取消启动 Pix2Text 服务");
}

async function resolveWorkdir(deps: Dependencies, baseEnv: Environment): Promise<string | undefined> {
  if (deps.workdir?.trim()) return deps.workdir.trim();
  const pathUtils = web("PathUtils");
  const ioUtils = web("IOUtils");
  let baseTemp: string | undefined;
  try { baseTemp = pathUtils?.tempDir; } catch { /* ignore */ }
  if (!baseTemp) {
    try { baseTemp = env.Zotero?.getTempDirectory?.()?.path; } catch { /* ignore */ }
  }
  if (!baseTemp) {
    try { baseTemp = env.Services?.dirsvc?.get?.("TmpD", env.Components?.interfaces?.nsIFile)?.path; } catch { /* ignore */ }
  }
  if (baseTemp) {
    const dir = pathUtils?.join ? pathUtils.join(baseTemp, "zotero-side-notes-pix2text")
      : baseTemp.replace(/[\\/]+$/, "") + (baseTemp.includes("\\") ? "\\" : "/") + "zotero-side-notes-pix2text";
    try {
      if (ioUtils?.makeDirectory) await ioUtils.makeDirectory(dir, { ignoreExisting: true });
      return dir;
    } catch {
      return baseTemp;
    }
  }
  return baseEnv.TEMP || baseEnv.TMP || baseEnv.TMPDIR || baseEnv.USERPROFILE || baseEnv.HOME || undefined;
}

async function startServer(
  { host, port, probeUrl: key }: Endpoint, customPath: string, deps: Dependencies, signal: AbortSignal,
): Promise<Ready> {
  if (await probe(key, deps, signal)) return managed.has(key) ? running : external;
  checkCancelled(signal);
  let server = managed.get(key);
  if (!server) {
    const commandPath = await detectPix2TextExecutable(customPath, deps);
    checkCancelled(signal);
    if (!commandPath) throw Error("未找到 p2t，请安装 Pix2Text 或在设置中填写可执行文件路径");
    let child: Child;
    try {
      const sp = deps.spawn ? undefined : subprocess();
      const base = deps.baseEnv ?? sp?.getEnvironment?.() ?? {};
      const environment = buildPix2TextEnv(commandPath, base);
      // Preserve the inherited spelling so environmentAppend doesn't add a second Windows Path.
      if (base.Path && !base.PATH) delete environment.PATH;
      // Brackets delimit IPv6 in URLs only. The server binds a bare socket address.
      if (host === "[::1]") host = "::1";
      const workdir = await resolveWorkdir(deps, base);
      const python = await resolveSiblingPython(commandPath, deps.exists);
      checkCancelled(signal);
      const spawn = deps.spawn ?? sp.call.bind(sp);
      child = await spawn({
        command: python ?? commandPath,
        arguments: python
          ? ["-u", "-c", PIX2TEXT_FAST_SERVER_SCRIPT, host, String(port)]
          : ["serve", "-H", host, "-p", String(port)],
        ...(workdir ? { workdir } : {}),
        environmentAppend: true, environment, stdout: "pipe", stderr: "pipe",
      });
    } catch (error) {
      throw Error("无法启动 Pix2Text 服务，请检查可执行文件路径：" + String(error));
    }
    // A stop or last-waiter cancellation can race the asynchronous Subprocess.call.
    if (signal.aborted) {
      await kill(child);
      checkCancelled(signal);
    }
    const stdout = drain(child.stdout), stderr = drain(child.stderr);
    const exit = child.wait().then(async ({ exitCode }) => {
      const detail = await stderr || await stdout;
      return "Pix2Text 服务提前退出（退出码 " + exitCode + "）" + (detail ? "：" + detail : "");
    }, error => "无法监控 Pix2Text 服务：" + String(error)).finally(() => {
      const current = managed.get(key);
      if (current?.child === child) {
        clearTimeout(current.idleTimer);
        managed.delete(key);
      }
    });
    server = { child, commandPath, exit, startup: signal, idleTimeoutMs: deps.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS };
    managed.set(key, server);
  }

  const poll = async () => {
    let checks = 0;
    while (!signal.aborted && managed.get(key) === server) {
      await new Promise(resolve => setTimeout(resolve, checks++ < 20 ? 150 : 350));
      checkCancelled(signal);
      if (managed.get(key) !== server) break;
      if (await probe(key, deps, signal)) return running;
    }
    throw Error("已取消启动 Pix2Text 服务");
  };
  const result = await Promise.race([poll(), server.exit]);
  if (typeof result === "string") throw Error(result);
  return result;
}

function stopEndpoint(key: string, startupOnly?: AbortSignal) {
  const flight = flights.get(key);
  flights.delete(key);
  flight?.controller.abort();
  const server = managed.get(key);
  // Cancelling a health check must not tear down a server serving another OCR request.
  if (startupOnly && server?.startup !== startupOnly) return;
  managed.delete(key);
  if (server) {
    clearTimeout(server.idleTimer);
    return kill(server.child);
  }
}

export async function ensurePix2TextServer({
  endpoint = DEFAULT_OCR_ENDPOINTS.pix2text, customPath = "", signal, timeoutMs = 90000, deps = {},
}: { endpoint?: string; customPath?: string; signal?: AbortSignal; timeoutMs?: number; deps?: Dependencies } = {}): Promise<Ready> {
  const local = parseLocalPix2TextEndpoint(endpoint);
  if (!local) return external;
  if (signal) checkCancelled(signal);
  const key = local.probeUrl;
  let flight = flights.get(key);
  if (!flight) {
    const controller = new (requireWeb("AbortController"))();
    const promise = startServer(local, customPath, deps, controller.signal).finally(() => {
      if (flights.get(key)?.controller === controller) flights.delete(key);
    });
    flight = { controller, promise, waiters: 0 };
    flights.set(key, flight);
  }
  // Each caller has its own deadline. Only the last departing waiter cancels startup.
  flight.waiters++;
  const { controller, promise } = flight;
  let abort!: () => void;
  let timer!: ReturnType<typeof setTimeout>;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(Error("已取消启动 Pix2Text 服务"));
    timer = setTimeout(() => reject(Error("Pix2Text 服务启动超时，请检查模型下载和服务地址")), timeoutMs);
    signal?.addEventListener("abort", abort);
    controller.signal.addEventListener("abort", abort);
  });
  try {
    const ready = await Promise.race([promise, cancelled]);
    const server = managed.get(key);
    if (server) resetIdleTimer(key, server);
    return ready;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    controller.signal.removeEventListener("abort", abort);
    if (--flight.waiters === 0 && flights.get(key) === flight) void stopEndpoint(key, controller.signal);
  }
}

export async function stopManagedPix2TextServer(): Promise<void> {
  const keys = new Set([...flights.keys(), ...managed.keys()]);
  await Promise.all([...keys].map(key => stopEndpoint(key)));
}

export function reconcilePix2TextServer(): void {
  void syncServer().catch(error => env.Zotero?.logError?.(error));
}

async function syncServer() {
  if (getPref("formulaOcrProvider") !== "pix2text" || !getPref("formulaOcrPix2TextAutoStart")) {
    return stopManagedPix2TextServer();
  }
  const endpoint = getPref("formulaOcrEndpoint");
  const local = parseLocalPix2TextEndpoint(endpoint);
  if (!local) return stopManagedPix2TextServer();
  for (const key of new Set([...flights.keys(), ...managed.keys()])) {
    if (key !== local.probeUrl) void stopEndpoint(key);
  }
  await ensurePix2TextServer({ endpoint, customPath: getPref("formulaOcrPix2TextPath") });
}
