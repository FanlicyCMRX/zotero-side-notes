import { PREF_BRANCH, type BindingState, type CustomCodeGrammar, type FloatRect, type FormulaOcrProvider, type SideNotesPrefs } from "./types";
import { PANE_DEFAULT_WIDTH } from "./utils";

const env = globalThis as any;
export const DEFAULT_OCR_ENDPOINTS: Record<FormulaOcrProvider, string> = {
  openai: "https://api.openai.com/v1",
  simpletex: "https://server.simpletex.cn/api/latex_ocr",
  pix2text: "http://127.0.0.1:8503/pix2text",
};

const DEFAULT_PREFS: SideNotesPrefs = {
  width: PANE_DEFAULT_WIDTH,
  collapsed: false,
  bindings: "{}",
  expandedFolder: "",
  folderListHeight: 0,
  floating: false,
  floatX: 84,
  floatY: 72,
  floatWidth: 420,
  floatHeight: 560,
  alwaysOnTop: true,
  snapToDock: true,
  mathDisplayDefault: false,
  formulaOcrProvider: "openai",
  formulaOcrProfiles: "{}",
  formulaOcrEndpoint: DEFAULT_OCR_ENDPOINTS.openai,
  formulaOcrApiKey: "",
  formulaOcrModel: "gpt-4o-mini",
  formulaOcrPix2TextAutoStart: true,
  formulaOcrPix2TextPath: "",
  enableWordMathCopy: true,
  enableNoteToAiSync: true,
  enableAiCapture: true,
  enableNoteLinkPopover: true,
  splitRatio: 0.5,
  codeDefaultLang: "auto",
  enableCodeAutocomplete: true,
  customCodeGrammars: "[]",
  codeLangMap: "{}",
};

function validPref(name: keyof SideNotesPrefs, value: unknown) {
  if (name === "formulaOcrProvider") return value === "openai" || value === "simpletex" || value === "pix2text";
  return typeof value === typeof DEFAULT_PREFS[name];
}

export function getPref<K extends keyof typeof DEFAULT_PREFS>(name: K): typeof DEFAULT_PREFS[K] {
  const fallback = DEFAULT_PREFS[name];
  try {
    const value = env.Zotero.Prefs.get(PREF_BRANCH + name, true);
    if (validPref(name, value)) return value;
  } catch {}
  return fallback;
}

export function setPref<K extends keyof typeof DEFAULT_PREFS>(name: K, value: typeof DEFAULT_PREFS[K]) {
  if (validPref(name, value)) env.Zotero.Prefs.set(PREF_BRANCH + name, value, true);
}

export function flushPrefs() {
  try { env.Services?.prefs?.savePrefFile?.(null); }
  catch (error) { env.Zotero?.logError?.(error); }
}

type OcrProfiles = Partial<Record<FormulaOcrProvider, {
  endpoint?: string;
  model?: string;
  keys?: Record<string, string>;
}>>;

export function readOcrProfiles(): OcrProfiles {
  const profiles: OcrProfiles = {};
  let data;
  try { data = JSON.parse(getPref("formulaOcrProfiles")); } catch { return profiles; }
  for (const provider of Object.keys(DEFAULT_OCR_ENDPOINTS) as FormulaOcrProvider[]) {
    const profile = data?.[provider];
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) continue;
    const { endpoint, model, keys } = profile;
    profiles[provider] = {
      ...(typeof endpoint === "string" && { endpoint }),
      ...(typeof model === "string" && { model }),
      ...(keys && typeof keys === "object" && !Array.isArray(keys) && {
        keys: Object.fromEntries(Object.entries(keys).filter(
          ([url, key]) => url && typeof key === "string" && key
        )),
      }),
    };
  }
  return profiles;
}

export function writeOcrProfiles(profiles: OcrProfiles) {
  setPref("formulaOcrProfiles", JSON.stringify(profiles));
}

export function readFloatRect(): FloatRect {
  return {
    x: getPref("floatX"), y: getPref("floatY"),
    width: getPref("floatWidth"), height: getPref("floatHeight"),
  };
}

export function writeFloatRect(rect: FloatRect) {
  setPref("floatX", rect.x);
  setPref("floatY", rect.y);
  setPref("floatWidth", rect.width);
  setPref("floatHeight", rect.height);
}

export function resetLayoutPrefs() {
  for (const key of ["width", "floating", "floatX", "floatY", "floatWidth", "floatHeight", "folderListHeight", "splitRatio"] as const) {
    setPref(key, DEFAULT_PREFS[key]);
  }
}

export function readBindings(): BindingState {
  let data: any;
  try { data = JSON.parse(getPref("bindings")); } catch {}
  const pinned = typeof data?.pinnedNoteStableKey === "string" ? data.pinnedNoteStableKey : null;
  return {
    pinMode: data?.pinMode !== false,
    pinnedNoteStableKey: pinned,
    perPaperBindings: Object.fromEntries(Object.entries(data?.perPaperBindings ?? {})
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"))
  };
}

export function writeBindings(state: BindingState) {
  setPref("bindings", JSON.stringify(state));
}

export function readCustomCodeGrammars(): CustomCodeGrammar[] {
  try {
    const parsed = JSON.parse(getPref("customCodeGrammars"));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (g): g is CustomCodeGrammar =>
        Boolean(g && typeof g === "object" && typeof g.id === "string" && g.id.trim() && typeof g.name === "string" && g.name.trim())
    );
  } catch {
    return [];
  }
}

export function writeCustomCodeGrammars(list: CustomCodeGrammar[]) {
  setPref("customCodeGrammars", JSON.stringify(list));
}

const CODE_LANG_MAP_LIMIT = 200;

function loadCodeLangMap(): Record<string, string> {
  try {
    const parsed = JSON.parse(getPref("codeLangMap"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0)
    );
  } catch {
    return {};
  }
}

export function readCodeLang(noteKey: string, codeHash: string): string | null {
  if (!noteKey || !codeHash) return null;
  const map = loadCodeLangMap();
  return map[`${noteKey}::${codeHash}`] ?? null;
}

export function rememberCodeLang(noteKey: string, codeHash: string, lang: string) {
  if (!noteKey || !codeHash || !lang || lang === "auto") return;
  const key = `${noteKey}::${codeHash}`;
  const map = loadCodeLangMap();
  delete map[key];
  map[key] = lang;
  const entries = Object.entries(map);
  const bounded = entries.length > CODE_LANG_MAP_LIMIT ? entries.slice(-CODE_LANG_MAP_LIMIT) : entries;
  setPref("codeLangMap", JSON.stringify(Object.fromEntries(bounded)));
}

export function clearAllPrefs() {
  const prefs = env.Services?.prefs;
  if (prefs?.deleteBranch) return prefs.deleteBranch(PREF_BRANCH);
  for (const key of Object.keys(DEFAULT_PREFS)) {
    try { env.Zotero.Prefs.clear(PREF_BRANCH + key, true); } catch {}
  }
}
