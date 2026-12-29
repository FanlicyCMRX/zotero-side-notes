import { DEFAULT_OCR_ENDPOINTS, getPref } from "../prefs";
import type { FormulaOcrProvider } from "../types";
import { normalizeMathLatex } from "../ui/mathCatalog";
import { ensurePix2TextServer, parseLocalPix2TextEndpoint, touchManagedPix2TextServer } from "./pix2textServer";

export interface FormulaOcrConfig {
  provider: FormulaOcrProvider;
  endpoint: string;
  apiKey: string;
  model: string;
  pix2textAutoStart?: boolean;
}

export interface FormulaOcrResult {
  latex: string;
  preferDisplay: boolean;
}

interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

// The bootstrap subscript may not have the window's Web APIs.
function webApi(): typeof globalThis {
  return (globalThis as any).Zotero?.getMainWindow?.() ?? globalThis;
}

export function cleanOcrLatex(raw: string): FormulaOcrResult {
  const prefix = /^(?:latex|公式)\s*[:：]\s*/i;
  const body = raw.trim().replace(prefix, "")
    .replace(/^\x60{3}(?:latex|tex|math)?\s*([\s\S]*?)\s*\x60{3}$/i, "$1")
    .trim().replace(prefix, "");
  const latex = normalizeMathLatex(body)
    .replace(/(?:\\mathrm\s*)?\{\s*\\bf(?![a-zA-Z])((?:\\.|[^{}\\]|\{[^{}]*\})*)\}/g,
      (_, arg: string) => "\\mathbf{" + arg.trim() + "}");
  const preferDisplay = body.startsWith("$$") || body.startsWith("\\[") ||
    /\\begin\s*\{(?:align(?:ed|at)?|cases|[pb]matrix|equation|gather(?:ed)?)\*?\}|\\\\/.test(latex);
  return { latex, preferDisplay };
}

export function resolveOpenAiChatEndpoint(baseUrl: string): string {
  const base = baseUrl.trim() || DEFAULT_OCR_ENDPOINTS.openai;
  const path = base.split(/[?#]/, 1)[0];
  const suffix = base.slice(path.length);
  const root = path.replace(/\/+$/, "");
  return (root.endsWith("/chat/completions") ? root : root + "/chat/completions") + suffix;
}

export function getFormulaOcrConfig(): FormulaOcrConfig {
  return {
    provider: getPref("formulaOcrProvider"),
    endpoint: getPref("formulaOcrEndpoint").trim(),
    apiKey: getPref("formulaOcrApiKey").trim(),
    model: getPref("formulaOcrModel").trim(),
  };
}

function resolveConfig(config: Partial<FormulaOcrConfig>) {
  const prefs = getFormulaOcrConfig();
  if (config.provider && config.provider !== prefs.provider) {
    prefs.endpoint = DEFAULT_OCR_ENDPOINTS[config.provider];
    prefs.apiKey = "";
  }
  if (config.endpoint !== undefined && config.endpoint.trim() !== prefs.endpoint) prefs.apiKey = "";
  return { ...prefs, ...config };
}

const warmUntil = new Map<string, number>();

export async function prewarmFormulaOcr({
  signal, fetchImpl, config = {},
}: { signal?: AbortSignal; fetchImpl?: typeof fetch; config?: Partial<FormulaOcrConfig> } = {}): Promise<void> {
  try {
    if (signal?.aborted) return;
    const cfg = resolveConfig(config);
    const endpoint = cfg.endpoint.trim();
    if (cfg.provider === "pix2text") {
      if (!(cfg.pix2textAutoStart ?? getPref("formulaOcrPix2TextAutoStart")) || !parseLocalPix2TextEndpoint(endpoint)) return;
      await ensurePix2TextServer({
        endpoint, customPath: getPref("formulaOcrPix2TextPath"), signal, deps: { fetchImpl },
      });
      return;
    }
    const model = cfg.model.trim();
    if (cfg.provider !== "openai" || !model) return;
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):11434(?=[/?#]|$)/i.exec(endpoint);
    if (!local) return;
    const key = endpoint + "\n" + model;
    const now = Date.now();
    for (const [id, expiry] of warmUntil) if (expiry <= now) warmUntil.delete(id);
    if (warmUntil.has(key)) return;
    warmUntil.set(key, now + 60_000);
    const api = webApi();
    const send = fetchImpl ?? api.fetch.bind(api);
    await send("http://" + local[1] + ":11434/api/generate", {
      method: "POST", signal, credentials: "omit", redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt: "", keep_alive: "5m" }),
    });
  } catch { /* Best effort only. Surface failures on an explicit recognition request. */ }
}

function isLocalEndpoint(endpoint: string): boolean {
  try {
    const url = new (webApi().URL)(endpoint);
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function validateFormulaOcrConfig(cfg: FormulaOcrConfig): string | null {
  let url: URL;
  try {
    url = new (webApi().URL)(cfg.endpoint);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw Error();
  } catch {
    return "请填写有效的 HTTP 或 HTTPS 服务地址";
  }
  const local = isLocalEndpoint(cfg.endpoint);
  if (!cfg.apiKey.trim() && (cfg.provider === "simpletex" || (cfg.provider === "openai" && !local))) {
    return "未配置 API Key，请在设置中填写";
  }
  if (cfg.provider === "openai" && !cfg.model.trim()) return "请填写支持图片的模型名称";
  return null;
}

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return webApi().btoa(binary);
}

function buildRequest(cfg: FormulaOcrConfig, bytes: Uint8Array, mime: string) {
  const headers: Record<string, string> = {};
  const key = cfg.apiKey.trim();
  if (cfg.provider === "openai") {
    headers["Content-Type"] = "application/json";
    if (key) headers.Authorization = "Bearer " + key;
    const body = JSON.stringify({
      model: cfg.model.trim(),
      temperature: 0,
      messages: [{ role: "user", content: [
        { type: "text", text: "Transcribe the formula in the image. Output only clean LaTeX, without delimiters, Markdown or explanation. Return an empty string if no formula is visible." },
        { type: "image_url", image_url: { url: "data:" + mime + ";base64," + base64(bytes) } },
      ] }],
    });
    return { url: resolveOpenAiChatEndpoint(cfg.endpoint), headers, body };
  }

  // Write the MIME envelope separately to keep the image bytes intact across Gecko compartments.
  const simple = cfg.provider === "simpletex";
  const boundary = "----SideNotes" + Math.random().toString(36).slice(2);
  headers["Content-Type"] = "multipart/form-data; boundary=" + boundary;
  if (simple) headers.token = key;
  const encoder = new (webApi().TextEncoder)();
  const part = "--" + boundary + '\r\nContent-Disposition: form-data; name="';
  const extension = mime.slice(6).split("+")[0];
  const pre = encoder.encode(
    (simple ? "" : part + 'file_type"\r\n\r\nformula\r\n') +
    part + (simple ? "file" : "image") + '"; filename="formula.' + extension + '"\r\n' +
    "Content-Type: " + mime + "\r\n\r\n"
  );
  const post = encoder.encode("\r\n--" + boundary + "--\r\n");
  const body = new Uint8Array(pre.length + bytes.length + post.length);
  body.set(pre);
  body.set(bytes, pre.length);
  body.set(post, pre.length + bytes.length);
  return { url: cfg.endpoint.trim(), headers, body };
}

function parseResult(provider: FormulaOcrProvider, text: string): FormulaOcrResult {
  let data: any;
  try { data = JSON.parse(text); } catch { data = text; }
  let raw: unknown;
  if (provider === "openai") {
    raw = data?.choices?.[0]?.message?.content;
  } else if (provider === "simpletex") {
    if (data?.status === false) throw Error("SimpleTex 识别失败，请检查密钥和图片");
    if (data?.status === true) raw = data.res?.latex;
  } else {
    const results = data?.results ?? data?.latex ?? data?.res?.latex ?? (typeof data === "number" ? text : data);
    raw = Array.isArray(results)
      ? results.map(item => typeof item === "string" ? item : item?.latex ?? item?.text).filter(Boolean).join("\n")
      : results?.latex ?? results?.text ?? results;
  }
  const result = cleanOcrLatex(typeof raw === "string" ? raw : "");
  if (!result.latex) throw Error("未识别到公式内容，请重新框选");
  return result;
}

export async function recognizeFormulaFromImage(
  image: { bytes: Uint8Array; mime?: string },
  config: Partial<FormulaOcrConfig> = {},
  options: RequestOptions = {}
): Promise<FormulaOcrResult> {
  const cfg = resolveConfig(config);
  const local = isLocalEndpoint(cfg.endpoint);
  const { signal, timeoutMs = local ? 120000 : 30000 } = options;
  if (signal?.aborted) throw Error("已取消识别");
  const error = validateFormulaOcrConfig(cfg);
  if (error) throw Error(error);
  if (!image.bytes.length) throw Error("图片为空，请重新选择");
  if (cfg.provider === "pix2text" && !options.fetchImpl && (cfg.pix2textAutoStart ?? getPref("formulaOcrPix2TextAutoStart"))) {
    const localEndpoint = parseLocalPix2TextEndpoint(cfg.endpoint);
    if (localEndpoint) {
      await ensurePix2TextServer({
        endpoint: cfg.endpoint, customPath: getPref("formulaOcrPix2TextPath"), signal,
      });
      if (signal?.aborted) throw Error("已取消识别");
      // Use the same implicit port for the OCR request as for the readiness probe.
      const url = new (webApi().URL)(cfg.endpoint);
      url.port = String(localEndpoint.port);
      cfg.endpoint = url.href;
    }
  }
  if (cfg.provider === "pix2text" && local) touchManagedPix2TextServer(cfg.endpoint);
  const mime = image.mime && /^image\/[\w.+-]+$/i.test(image.mime) ? image.mime : "image/png";
  const { url, headers, body } = buildRequest(cfg, image.bytes, mime);
  const api = webApi();
  const controller = new api.AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(abort, timeoutMs);
  try {
    const request = async () => {
      const send = options.fetchImpl ?? api.fetch.bind(api);
      const response = await send(url, {
        method: "POST", headers, body, signal: controller.signal, credentials: "omit", redirect: "error",
      });
      return { response, text: response.ok ? await response.text() : "" };
    };
    // Also stop waiting when a fetch adapter ignores cancellation during a body read.
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(Error("abort")), { once: true });
    });
    const { response, text } = await Promise.race([request(), cancelled]).catch(() => {
      if (signal?.aborted) throw Error("已取消识别");
      if (controller.signal.aborted) {
        throw Error(local ? "识别超时，本地模型首次加载可能需 30–90 秒，请稍后重试" : "识别超时，请稍后重试");
      }
      throw Error("网络或服务不可达，请检查服务地址");
    });
    if (!response.ok) {
      const code = response.status;
      if (code === 401 || code === 403) throw Error(code + " 密钥无效或无权限");
      if (code === 429) throw Error("429 请求过于频繁，请稍后重试");
      throw Error("识别服务请求失败 (HTTP " + code + ")，请检查地址和模型");
    }
    return parseResult(cfg.provider, text);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export async function testFormulaOcrConfig(
  config: FormulaOcrConfig, options: Omit<RequestOptions, "signal"> = {}
): Promise<{ ok: boolean; message: string }> {
  const error = validateFormulaOcrConfig(config);
  if (error) return { ok: false, message: error };
  try {
    // Fixed 96 × 48 PNG of 1+1. Never send the user's last screenshot as a test.
    const sample = "iVBORw0KGgoAAAANSUhEUgAAAGAAAAAwCAAAAADLfSATAAAAfklEQVR4nO3VwQ7AIAgD0P7/T7P7oN0gcTOmHIH6LhoRiwsGDBj4BwAwcstccRKGQJ0rOkOA5FIHEuAjlrt3MARoDvVeF+A55D11i8hI5JD3+oDKIe+1AZlrPjR5gw0sBMDKwGfAq5EBA6cA+iE9fJl1bjeA1D7AgjJgwEDEBRWouRrFDCerAAAAAElFTkSuQmCC";
    const bytes = Uint8Array.from(webApi().atob(sample), c => c.charCodeAt(0));
    await recognizeFormulaFromImage({ bytes }, config, options);
    return { ok: true, message: "连接成功，已收到识别结果" };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "连接失败" };
  }
}
