import {
  getPref,
  readBindings,
  readCustomCodeGrammars,
  resetLayoutPrefs,
  setPref,
  writeBindings,
  writeCustomCodeGrammars,
} from "./prefs";
import {
  listAvailableLanguages,
  parseCustomGrammarInput,
  registerCustomGrammars,
  SAMPLE_CUSTOM_GRAMMAR_JSON,
} from "./code/syntaxEngine";
import { PREFERENCES_CSS } from "./preferencesStyles";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const GITHUB_URL = "https://github.com/FanlicyCMRX/zotero-plugins/tree/main/zotero-side-notes";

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
