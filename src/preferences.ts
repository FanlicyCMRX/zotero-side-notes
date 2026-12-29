import {
  DEFAULT_OCR_ENDPOINTS,
  flushPrefs,
  getPref,
  readBindings,
  readCustomCodeGrammars,
  readOcrProfiles,
  resetLayoutPrefs,
  setPref,
  writeBindings,
  writeCustomCodeGrammars,
  writeOcrProfiles,
} from "./prefs";
import {
  listAvailableLanguages,
  parseCustomGrammarInput,
  registerCustomGrammars,
  SAMPLE_CUSTOM_GRAMMAR_JSON,
} from "./code/syntaxEngine";
import { PREFERENCES_CSS } from "./preferencesStyles";
import { getFormulaOcrConfig, testFormulaOcrConfig } from "./math/formulaOcr";
import {
  detectPix2TextExecutable, ensurePix2TextServer, getPix2TextServerState,
  PIX2TEXT_INSTALL_COMMAND, stopManagedPix2TextServer,
} from "./math/pix2textServer";
import type { FormulaOcrProvider } from "./types";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const GITHUB_URL = "https://github.com/FanlicyCMRX/zotero-side-notes";

const CHECKBOXES = [
  ["always-on-top", "alwaysOnTop"],
  ["snap-to-dock", "snapToDock"],
  ["word-math-copy", "enableWordMathCopy"],
  ["note-link", "enableNoteLinkPopover"],
  ["note-to-ai", "enableNoteToAiSync"],
  ["ai-capture", "enableAiCapture"],
  ["code-autocomplete", "enableCodeAutocomplete"],
] as const;

const SEGMENTS = [
  ["floating-docked", "floating-float", "floating"],
  ["math-inline", "math-block", "mathDisplayDefault"],
] as const;

function ensurePaneStyles(doc: Document, root: HTMLElement) {
  const id = "zsn-pref-inline-style";
  const existing = doc.getElementById(id);
  if (existing) {
    if (existing.textContent !== PREFERENCES_CSS) existing.textContent = PREFERENCES_CSS;
    return;
  }
  if (!doc.createElementNS) return;
  const style = doc.createElementNS(HTML_NS, "style");
  style.id = id;
  style.textContent = PREFERENCES_CSS;
  (doc.head ?? doc.documentElement ?? root).appendChild?.(style);
}

function bindTabs(root: HTMLElement) {
  const tabs = Array.from(root.querySelectorAll?.<HTMLButtonElement>(".zsn-pref-tab") ?? []);
  const panels = root.querySelectorAll?.<HTMLElement>(".zsn-pref-panel") ?? [];
  function select(name: string) {
    for (const tab of tabs) {
      const active = tab.getAttribute("data-tab") === name;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    for (const panel of panels) {
      panel.hidden = panel.getAttribute("data-panel") !== name;
      panel.classList.toggle("zsn-hidden", panel.hidden);
    }
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab.getAttribute("data-tab")!));
    tab.addEventListener("keydown", event => {
      let next: number;
      switch (event.key) {
        case "ArrowRight": next = (index + 1) % tabs.length; break;
        case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
        case "Home": next = 0; break;
        case "End": next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    });
  });
  select("workspace");
}

const OCR_PRESETS = new Map([
  ["ollama", { endpoint: "http://127.0.0.1:11434/v1", model: "qwen2.5vl:7b" }],
  ["zhipu", { endpoint: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4v-flash" }],
  ["openai", { endpoint: DEFAULT_OCR_ENDPOINTS.openai, model: "gpt-4o-mini" }],
]);

async function copyInstallCommand(doc: Document) {
  try {
    await doc.defaultView!.navigator.clipboard.writeText(PIX2TEXT_INSTALL_COMMAND);
  } catch {
    const components = (globalThis as any).Components ?? (doc.defaultView as any)?.Components;
    components.classes["@mozilla.org/widget/clipboardhelper;1"]
      .getService(components.interfaces.nsIClipboardHelper).copyString(PIX2TEXT_INSTALL_COMMAND);
  }
}

function bindPix2TextSettings(doc: Document, notifyChange: () => void) {
  const byId = (name: string) => doc.getElementById("zsn-pref-ocr-p2t-" + name);
  const box = byId("box"), badge = byId("badge");
  const auto = byId("autostart") as HTMLInputElement | null;
  const path = byId("path") as HTMLInputElement | null;
  const start = byId("start") as HTMLButtonElement | null;
  const stop = byId("stop") as HTMLButtonElement | null;
  const status = doc.getElementById("zsn-pref-ocr-status");
  if (!box || !badge || !auto || !path || !start || !stop) return () => {};

  let revision = 0;
  const feedback = (message: string, error = false) => {
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("zsn-error", error);
  };
  const show = (state: Awaited<ReturnType<typeof getPix2TextServerState>>) => {
    const color = state.status === "external" ? "running" : state.status;
    for (const name of ["running", "starting", "stopped", "missing"]) {
      badge.classList.toggle("zsn-is-" + name, color === name);
    }
    badge.textContent = state.message;
    badge.title = state.commandPath ?? "";
    start.disabled = color === "running" || color === "starting";
    stop.disabled = state.status !== "running" && state.status !== "starting";
  };
  const refresh = () => {
    const current = ++revision;
    box.hidden = getPref("formulaOcrProvider") !== "pix2text";
    if (box.hidden) return;
    auto.checked = getPref("formulaOcrPix2TextAutoStart");
    path.value = getPref("formulaOcrPix2TextPath");
    const update = async () => {
      if (current !== revision || box.isConnected === false) return;
      try {
        const state = await getPix2TextServerState(getPref("formulaOcrEndpoint"), path.value);
        if (current !== revision) return;
        show(state);
        if (state.status === "starting") setTimeout(update, 500);
      } catch (error) {
        if (current !== revision) return;
        show({ status: "stopped", message: "无法查询状态" });
        feedback(error instanceof Error ? error.message : String(error), true);
      }
    };
    void update();
  };
  auto.addEventListener("change", () => {
    setPref("formulaOcrPix2TextAutoStart", auto.checked);
    notifyChange();
  });
  // Persist edits immediately, but wait for commit before starting a program.
  const savePath = () => {
    setPref("formulaOcrPix2TextPath", path.value.trim());
  };
  path.addEventListener("input", () => {
    savePath();
    flushPrefs();
  });
  path.addEventListener("change", () => {
    savePath();
    notifyChange();
  });
  byId("detect")?.addEventListener("click", async () => {
    const current = revision;
    const found = await detectPix2TextExecutable(path.value);
    if (current !== revision) return;
    if (found) {
      setPref("formulaOcrPix2TextPath", found);
      notifyChange();
      feedback("已找到 p2t");
    } else {
      feedback("未找到 p2t，请安装 Pix2Text 或手动填写路径", true);
      refresh();
    }
  });
  start.addEventListener("click", async () => {
    const current = ++revision;
    feedback("");
    show({ status: "starting", message: "正在启动…" });
    try {
      await ensurePix2TextServer({ endpoint: getPref("formulaOcrEndpoint"), customPath: path.value });
    } catch (error) {
      if (current === revision) feedback(error instanceof Error ? error.message : String(error), true);
    }
    if (current === revision) refresh();
  });
  stop.addEventListener("click", async () => {
    const current = ++revision;
    stop.disabled = true;
    feedback("");
    await stopManagedPix2TextServer();
    if (current === revision) refresh();
  });
  byId("copy-cmd")?.addEventListener("click", async () => {
    try {
      await copyInstallCommand(doc);
      feedback("已复制安装命令");
    } catch {
      feedback("复制失败，请检查剪贴板权限", true);
    }
  });
  return refresh;
}

function bindOcrSettings(doc: Document, refreshers: Array<() => void>, syncLive: () => void) {
  const providers = (["openai", "simpletex", "pix2text"] as const).map(name => ({
    name, button: doc.getElementById("zsn-pref-ocr-provider-" + name),
  }));
  const presets = doc.getElementById("zsn-pref-ocr-presets");
  const endpoint = doc.getElementById("zsn-pref-ocr-endpoint") as HTMLInputElement | null;
  const key = doc.getElementById("zsn-pref-ocr-apikey") as HTMLInputElement | null;
  const model = doc.getElementById("zsn-pref-ocr-model") as HTMLInputElement | null;
  const modelRow = doc.getElementById("zsn-pref-ocr-model-row");
  const test = doc.getElementById("zsn-pref-ocr-test") as HTMLButtonElement | null;
  const status = doc.getElementById("zsn-pref-ocr-status");
  if (!endpoint || !key || !model || !modelRow) return;

  let revision = 0;
  function invalidateTest() {
    revision++;
    if (test) test.disabled = false;
    if (status) {
      status.textContent = "";
      status.classList.remove("zsn-error");
    }
  }
  const refresh = () => {
    const cfg = getFormulaOcrConfig();
    for (const { name, button } of providers) {
      if (!button) continue;
      const active = name === cfg.provider;
      button.classList.toggle("zsn-active", active);
      button.setAttribute("aria-checked", String(active));
      button.tabIndex = active ? 0 : -1;
    }
    if (presets) presets.hidden = cfg.provider !== "openai";
    endpoint.value = cfg.endpoint;
    endpoint.placeholder = DEFAULT_OCR_ENDPOINTS[cfg.provider];
    modelRow.hidden = cfg.provider !== "openai";
    model.value = cfg.model;
    key.value = cfg.apiKey;
    key.disabled = cfg.provider === "pix2text";
    key.placeholder = {
      openai: "API Key（本机服务可留空）",
      simpletex: "SimpleTex Token",
      pix2text: "无需密钥",
    }[cfg.provider];
  };
  const refreshPix2Text = bindPix2TextSettings(doc, notifyChange);
  refreshers.push(invalidateTest, refresh, refreshPix2Text);

  // The flat prefs remain the active config, including for upgrades from older versions.
  function rememberActive(profiles: ReturnType<typeof readOcrProfiles>) {
    const { provider, endpoint, model, apiKey } = getFormulaOcrConfig();
    const keys = profiles[provider]?.keys ?? {};
    if (endpoint && apiKey && provider !== "pix2text") keys[endpoint] = apiKey;
    else delete keys[endpoint];
    profiles[provider] = { endpoint, model, keys };
  }
  const switchService = (next: FormulaOcrProvider, address?: string, presetModel?: string) => {
    const current = getFormulaOcrConfig();
    if (current.provider === next && current.endpoint === address && presetModel === undefined) return false;
    const profiles = readOcrProfiles();
    rememberActive(profiles);
    const profile = profiles[next];
    const url = address ?? (profile?.endpoint || DEFAULT_OCR_ENDPOINTS[next]);
    const savedKey = profile?.keys?.[url];
    // Never expose the previous credential while updating the active URL.
    setPref("formulaOcrApiKey", "");
    setPref("formulaOcrEndpoint", url);
    setPref("formulaOcrProvider", next);
    const defaultModel = next === "openai" ? current.model || OCR_PRESETS.get("openai")!.model : "";
    setPref("formulaOcrModel", presetModel ?? profile?.model ?? defaultModel);
    key.value = next !== "pix2text" && typeof savedKey === "string" ? savedKey : "";
    if (key.value) setPref("formulaOcrApiKey", key.value);
    rememberActive(profiles);
    writeOcrProfiles(profiles);
    return true;
  };
  function notifyChange() {
    flushPrefs();
    invalidateTest();
    syncLive();
    refreshPix2Text();
  }
  providers.forEach(({ name, button }, index) => {
    button?.addEventListener("click", () => {
      if (name === getPref("formulaOcrProvider")) return;
      switchService(name);
      refresh();
      notifyChange();
    });
    button?.addEventListener("keydown", event => {
      let step: number;
      switch (event.key) {
        case "ArrowLeft": case "ArrowUp": step = -1; break;
        case "ArrowRight": case "ArrowDown": step = 1; break;
        default: return;
      }
      event.preventDefault();
      const next = providers[(index + step + providers.length) % providers.length].button;
      next?.focus();
      next?.click();
    });
  });
  for (const chip of presets?.querySelectorAll?.(".zsn-pref-preset-chip") ?? []) {
    const preset = OCR_PRESETS.get(chip.getAttribute("data-preset") ?? "");
    if (!preset) continue;
    chip.addEventListener("click", () => {
      switchService("openai", preset.endpoint, preset.model);
      refresh();
      notifyChange();
    });
  }
  const saveEndpoint = () => {
    if (switchService(getPref("formulaOcrProvider"), endpoint.value.trim())) notifyChange();
  };
  endpoint.addEventListener("input", saveEndpoint);
  endpoint.addEventListener("change", saveEndpoint);
  for (const [input, name] of [[key, "formulaOcrApiKey"], [model, "formulaOcrModel"]] as const) {
    const save = () => {
      const value = input.value.trim();
      if (getPref(name) === value) return;
      setPref(name, value);
      const profiles = readOcrProfiles();
      rememberActive(profiles);
      writeOcrProfiles(profiles);
      notifyChange();
    };
    input.addEventListener("input", save);
    input.addEventListener("change", save);
  }
  if (!test || !status) return;
  test.addEventListener("click", async () => {
    const current = ++revision;
    test.disabled = true;
    status.textContent = "测试连接中…";
    status.classList.remove("zsn-error");
    const result = await testFormulaOcrConfig(getFormulaOcrConfig());
    if (current !== revision) return;
    test.disabled = false;
    status.textContent = result.message;
    status.classList.toggle("zsn-error", !result.ok);
    refreshPix2Text();
  });
}

/**
 * Invoked directly by Zotero's official `<vbox id="zsn-prefpane" onload="...">` hook
 * after `preferences.xhtml` is inserted into the Preferences document.
 */
export function initPreferencesPane(doc: Document): void {
  const root = doc.getElementById("zsn-prefpane");
  if (!root) return;
  ensurePaneStyles(doc, root);
  if (root.hasAttribute("data-zsn-bound")) return;
  bindTabs(root);

  doc.getElementById("zsn-pref-open-github")?.addEventListener("click", () => {
    const zotero = (globalThis as any).Zotero;
    if (typeof zotero?.launchURL === "function") zotero.launchURL(GITHUB_URL);
    else doc.defaultView?.open?.(GITHUB_URL, "_blank", "noopener");
  });

  const syncLive = () => (globalThis as any).Zotero?.SideNotes?.syncPrefs?.();
  const refreshers: Array<() => void> = [];
  bindOcrSettings(doc, refreshers, syncLive);

  for (const [id, key] of CHECKBOXES) {
    const input = doc.getElementById("zsn-pref-" + id) as HTMLInputElement | null;
    if (!input) continue;
    refreshers.push(() => {
      input.checked = getPref(key);
    });
    input.addEventListener("change", () => {
      setPref(key, input.checked);
      syncLive();
    });
  }

  for (const [offId, onId, key] of SEGMENTS) {
    const offBtn = doc.getElementById("zsn-pref-" + offId) as HTMLButtonElement | null;
    const onBtn = doc.getElementById("zsn-pref-" + onId) as HTMLButtonElement | null;
    if (!offBtn || !onBtn) continue;
    const updateSeg = () => {
      const enabled = getPref(key);
      offBtn.classList.toggle("zsn-active", !enabled);
      onBtn.classList.toggle("zsn-active", enabled);
      offBtn.setAttribute("aria-checked", String(!enabled));
      onBtn.setAttribute("aria-checked", String(enabled));
    };
    refreshers.push(updateSeg);
    offBtn.addEventListener("click", () => {
      setPref(key, false);
      updateSeg();
      syncLive();
    });
    onBtn.addEventListener("click", () => {
      setPref(key, true);
      updateSeg();
      syncLive();
    });
  }

  // Note switching mode (default: pin current note across papers)
  const pinFollowBtn = doc.getElementById("zsn-pref-pin-follow") as HTMLButtonElement | null;
  const pinLockedBtn = doc.getElementById("zsn-pref-pin-locked") as HTMLButtonElement | null;
  if (pinFollowBtn && pinLockedBtn) {
    const updatePinSeg = () => {
      const pinned = readBindings().pinMode;
      pinFollowBtn.classList.toggle("zsn-active", !pinned);
      pinLockedBtn.classList.toggle("zsn-active", pinned);
      pinFollowBtn.setAttribute("aria-checked", String(!pinned));
      pinLockedBtn.setAttribute("aria-checked", String(pinned));
    };
    refreshers.push(updatePinSeg);
    pinFollowBtn.addEventListener("click", () => {
      const latest = readBindings();
      latest.pinMode = false;
      latest.pinnedNoteStableKey = null;
      writeBindings(latest);
      updatePinSeg();
      syncLive();
    });
    pinLockedBtn.addEventListener("click", () => {
      const latest = readBindings();
      latest.pinMode = true;
      writeBindings(latest);
      updatePinSeg();
      syncLive();
    });
  }

  // Code language default dropdown
  const clearEl = (el: HTMLElement) => {
    if (typeof el.replaceChildren === "function") el.replaceChildren();
    else el.textContent = "";
  };
  const codeLangSelect = doc.getElementById("zsn-pref-code-lang") as HTMLSelectElement | null;
  const builtinCount = listAvailableLanguages().filter(l => !l.custom && l.id !== "auto").length;
  const builtinLabel = `已内置 ${builtinCount} 种语言`;
  const countPill = doc.getElementById("zsn-pref-builtin-count");
  if (countPill) countPill.textContent = builtinLabel;
  const populateCodeLanguages = () => {
    if (!doc.createElementNS || !codeLangSelect?.appendChild) return;
    registerCustomGrammars(readCustomCodeGrammars());
    const current = getPref("codeDefaultLang") || "auto";
    clearEl(codeLangSelect);
    for (const lang of listAvailableLanguages()) {
      const opt = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
      opt.value = lang.id;
      opt.textContent = lang.custom ? `${lang.name} (自定义)` : lang.name;
      codeLangSelect.appendChild(opt);
    }
    codeLangSelect.value = current;
  };
  if (codeLangSelect) {
    refreshers.push(populateCodeLanguages);
    codeLangSelect.addEventListener("change", () => {
      setPref("codeDefaultLang", codeLangSelect.value || "auto");
      syncLive();
    });
  }

  // Custom syntax grammar importer & manager
  const grammarFileInput = doc.getElementById("zsn-pref-grammar-file") as HTMLInputElement | null;
  const grammarImportBtn = doc.getElementById("zsn-pref-grammar-import") as HTMLButtonElement | null;
  const grammarSampleBtn = doc.getElementById("zsn-pref-grammar-sample") as HTMLButtonElement | null;
  const grammarSaveBtn = doc.getElementById("zsn-pref-grammar-save") as HTMLButtonElement | null;
  const grammarTextarea = doc.getElementById("zsn-pref-grammar-input") as HTMLTextAreaElement | null;
  const grammarStatus = doc.getElementById("zsn-pref-grammar-status") as HTMLElement | null;
  const grammarList = doc.getElementById("zsn-pref-grammar-list") as HTMLElement | null;

  const setGrammarStatus = (text: string, isError = false) => {
    if (!grammarStatus) return;
    grammarStatus.textContent = text;
    grammarStatus.classList.toggle("zsn-error", isError);
  };

  const renderGrammarList = () => {
    if (!doc.createElementNS || !grammarList?.appendChild) return;
    const list = readCustomCodeGrammars();
    clearEl(grammarList);
    if (!list.length) {
      const empty = doc.createElementNS(HTML_NS, "div");
      empty.className = "zsn-pref-grammar-empty";
      empty.textContent = `暂未添加自定义语法（${builtinLabel}）`;
      grammarList.appendChild(empty);
      return;
    }
    for (const g of list) {
      const row = doc.createElementNS(HTML_NS, "div");
      row.className = "zsn-pref-grammar-item";

      const meta = doc.createElementNS(HTML_NS, "div");
      meta.className = "zsn-pref-grammar-meta";
      const name = doc.createElementNS(HTML_NS, "span");
      name.className = "zsn-pref-grammar-name";
      name.textContent = g.name;
      const detail = doc.createElementNS(HTML_NS, "span");
      detail.className = "zsn-pref-grammar-id";
      const aliasText = g.aliases?.length ? ` · 别名: ${g.aliases.join(", ")}` : "";
      detail.textContent = `${g.id}${aliasText}`;
      meta.append(name, detail);

      const removeBtn = doc.createElementNS(HTML_NS, "button") as HTMLButtonElement;
      removeBtn.type = "button";
      removeBtn.className = "zsn-pref-btn zsn-pref-btn-sm";
      removeBtn.textContent = "移除";
      removeBtn.addEventListener("click", () => {
        const next = readCustomCodeGrammars().filter(item => item.id !== g.id);
        writeCustomCodeGrammars(next);
        registerCustomGrammars(next);
        populateCodeLanguages();
        renderGrammarList();
        setGrammarStatus(`已移除语法「${g.name}」`, false);
        syncLive();
      });

      row.append(meta, removeBtn);
      grammarList.appendChild(row);
    }
  };

  refreshers.push(renderGrammarList);

  grammarImportBtn?.addEventListener("click", () => {
    grammarFileInput?.click();
  });
  grammarFileInput?.addEventListener("change", async () => {
    const file = grammarFileInput.files?.[0];
    if (!file || !grammarTextarea) return;
    try {
      const content = await file.text();
      grammarTextarea.value = content;
      setGrammarStatus(`已读取「${file.name}」，点击「校验并保存语法」即可启用`, false);
    } catch {
      setGrammarStatus("读取语法文件失败", true);
    } finally {
      grammarFileInput.value = "";
    }
  });
  grammarSampleBtn?.addEventListener("click", () => {
    if (!grammarTextarea) return;
    grammarTextarea.value = SAMPLE_CUSTOM_GRAMMAR_JSON;
    setGrammarStatus("已载入示例模板（LAMMPS），可直接保存或修改", false);
  });
  grammarSaveBtn?.addEventListener("click", () => {
    if (!grammarTextarea) return;
    const raw = grammarTextarea.value.trim();
    if (!raw) {
      setGrammarStatus("请先粘贴或导入语法 JSON 文件", true);
      return;
    }
    const parsed = parseCustomGrammarInput(raw);
    if (!parsed.ok) {
      setGrammarStatus(`校验失败：${parsed.error}`, true);
      return;
    }
    const current = readCustomCodeGrammars();
    const next = [...current.filter(item => item.id !== parsed.grammar.id), parsed.grammar];
    writeCustomCodeGrammars(next);
    registerCustomGrammars(next);
    populateCodeLanguages();
    renderGrammarList();
    setGrammarStatus(`已保存并启用语法「${parsed.grammar.name}」(${parsed.grammar.id})`, false);
    syncLive();
  });

  const render = () => {
    for (const update of refreshers) update();
  };

  const resetBtn = doc.getElementById("zsn-pref-reset-layout");
  const resetStatus = doc.getElementById("zsn-pref-reset-status");
  resetBtn?.addEventListener("click", () => {
    resetLayoutPrefs();
    render();
    if (resetStatus) resetStatus.textContent = "已恢复默认窗口布局";
    syncLive();
  });

  root.addEventListener("showing", render);
  root.setAttribute("data-zsn-bound", "true");
  render();
}
