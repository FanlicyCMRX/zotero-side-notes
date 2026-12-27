import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import fortran from "highlight.js/lib/languages/fortran";
import matlab from "highlight.js/lib/languages/matlab";
import latex from "highlight.js/lib/languages/latex";
import json from "highlight.js/lib/languages/json";
import yaml from "highlight.js/lib/languages/yaml";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import sql from "highlight.js/lib/languages/sql";
import java from "highlight.js/lib/languages/java";
import rust from "highlight.js/lib/languages/rust";
import go from "highlight.js/lib/languages/go";
import r from "highlight.js/lib/languages/r";
import markdown from "highlight.js/lib/languages/markdown";
import tcl from "highlight.js/lib/languages/tcl";
import awk from "highlight.js/lib/languages/awk";
import makefile from "highlight.js/lib/languages/makefile";
import plaintext from "highlight.js/lib/languages/plaintext";
import type { CodeCompletionItem, CodeLanguageOption, CustomCodeGrammar } from "../types";
import { SCIENTIFIC_BUILTIN_LANGUAGES } from "./scientificGrammars";

const builtin = {
  python, javascript, typescript, bash, c, cpp, fortran, matlab, latex, json, yaml, xml,
  css, sql, java, rust, go, r, markdown, tcl, awk, makefile, plaintext,
};

const extraAliases: Record<string, string[]> = {
  python: ["py"], javascript: ["js"], typescript: ["ts"], bash: ["sh", "shell"],
  xml: ["html"], latex: ["tex"], fortran: ["f90"], markdown: ["md"], plaintext: ["txt"],
  tcl: ["sprocess", "svisual", "inspect", "tk"], awk: ["gawk"], makefile: ["mk", "mak"],
};
const languages: CodeLanguageOption[] = [{ id: "auto", name: "自动识别", aliases: [] }];
const custom = new Map<string, CustomCodeGrammar>();
for (const [id, definition] of Object.entries(builtin)) {
  hljs.registerLanguage(id, definition);
  const lang = hljs.getLanguage(id)!;
  const aliases = [...new Set([...(lang.aliases ?? []), ...(extraAliases[id] ?? [])])];
  hljs.registerAliases(aliases, { languageName: id });
  const name = id === "tcl" ? "Tcl (Sentaurus Process/Visual)" : lang.name || id;
  languages.push({ id, name, aliases });
}
for (const entry of SCIENTIFIC_BUILTIN_LANGUAGES) {
  hljs.registerLanguage(entry.id, entry.definition);
  hljs.registerAliases(entry.aliases, { languageName: entry.id });
  // Keep plaintext last among the built-in options.
  languages.splice(-1, 0, { id: entry.id, name: entry.name, aliases: entry.aliases });
}

export const SAMPLE_CUSTOM_GRAMMAR_JSON: string = JSON.stringify({
  id: "lammps", name: "LAMMPS Input", aliases: ["lmp"],
  keywords: ["units", "dimension", "boundary", "atom_style", "pair_style", "fix", "run"],
  types: ["metal", "real", "atomic"],
  builtins: ["read_data", "pair_coeff", "thermo", "dump", "timestep"],
  literals: ["yes", "no"], lineComment: "#", strings: ['"', "'"],
  completions: ["thermo_style", "minimize", "velocity"],
  rules: [{ scope: "variable", pattern: "\\$\\{[A-Za-z_][\\w]*\\}" }],
}, null, 2);

export function hashCodeText(code: string): string {
  const text = code.replace(/\r\n/g, "\n").trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function tokenScope(name: string) {
  if (/constant\.numeric/.test(name)) return "number";
  if (/entity\.name\.function|support\.function/.test(name)) return "title.function";
  if (/support\.type|storage\.type/.test(name)) return "type";
  if (/constant/.test(name)) return "literal";
  return name.split(".")[0] || "keyword";
}

function checkPattern(pattern: unknown): asserts pattern is string {
  if (typeof pattern !== "string" || !pattern || pattern.length > 400)
    throw Error("正则表达式长度须为 1–400");
  const re = new RegExp(pattern);
  if (re.test("") || /\([^()]*[+*][^()]*\)[+*]/.test(pattern))
    throw Error("不支持空匹配或嵌套重复");
}

function importTextMate(data: Record<string, any>): CustomCodeGrammar {
  const rules: NonNullable<CustomCodeGrammar["rules"]> = [];
  const words = new Set<string>();
  const queue = [data.patterns, data.repository];
  while (queue.length && rules.length < 64) {
    const node = queue.pop();
    if (!node || typeof node !== "object") continue;
    for (const child of Object.values(node).reverse()) {
      if (child && typeof child === "object") queue.push(child);
    }
    let pattern = node.match;
    if (node.begin != null || node.end != null) {
      if (typeof node.begin !== "string" || typeof node.end !== "string")
        throw Error("TextMate 规则需要 begin 和 end");
      new RegExp(node.begin);
      new RegExp(node.end);
    }
    if (!pattern && node.begin != null && node.end != null) {
      pattern = "(?:" + node.begin + ")[\\s\\S]*?(?:" + node.end + ")";
    }
    if (pattern == null) continue;
    const scope = tokenScope(String(node.name || node.contentName || "keyword"));
    checkPattern(pattern);
    rules.push({ scope, pattern });
    const group = /^\\b\((?:\?:)?([\w|]+)\)\\b$/.exec(pattern);
    if (scope === "keyword" && group) {
      for (const word of group[1].split("|")) if (/^[a-z_]\w*$/i.test(word)) words.add(word);
    }
  }
  return { id: data.scopeName.replace(/^(source|text)\./, ""), name: data.name,
    aliases: data.fileTypes, rules, completions: [...words] };
}

export function parseCustomGrammarInput(rawJson: string):
  { ok: true; grammar: CustomCodeGrammar } | { ok: false; error: string } {
  try {
    const data = JSON.parse(rawJson);
    const grammar: CustomCodeGrammar = data.scopeName ? importTextMate(data) : data;
    grammar.id = grammar.id.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
    grammar.name = grammar.name.trim();
    if (!grammar.id || !grammar.name) throw Error("语言 ID 和名称不能为空");
    for (const key of ["aliases","keywords","types","builtins","literals","strings","completions","blockComment"] as const) {
      const items = grammar[key];
      if (items !== undefined && (!Array.isArray(items) || items.some(s => typeof s !== "string" || !s.trim())))
        throw Error(key + " 必须为非空字符串组成的数组");
    }
    if (grammar.blockComment && grammar.blockComment.length !== 2) throw Error("需要两个块注释分隔符");
    if (grammar.lineComment !== undefined && typeof grammar.lineComment !== "string") throw Error("无效的行注释");
    if (grammar.caseInsensitive !== undefined && typeof grammar.caseInsensitive !== "boolean") throw Error("无效的大小写设置");
    const rules = grammar.rules === undefined ? [] : grammar.rules;
    if (!Array.isArray(rules) || rules.length > 64) throw Error("最多支持 64 条规则");
    for (const rule of rules) {
      if (typeof rule.scope !== "string" || !/^[\w.-]+$/.test(rule.scope)) throw Error("无效的规则作用域");
      checkPattern(rule.pattern);
    }
    return { ok: true, grammar };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

const escapeRegex = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
function definition(g: CustomCodeGrammar) {
  return {
    name: g.name, aliases: g.aliases, case_insensitive: g.caseInsensitive,
    keywords: { keyword: g.keywords ?? [], type: g.types ?? [], built_in: g.builtins ?? [], literal: g.literals ?? [] },
    contains: [
      ...(g.lineComment ? [hljs.COMMENT(escapeRegex(g.lineComment), "$")] : []),
      ...(g.blockComment ? [hljs.COMMENT(escapeRegex(g.blockComment[0]), escapeRegex(g.blockComment[1]))] : []),
      ...(g.strings ?? []).map(s => ({ scope: "string", begin: escapeRegex(s), end: escapeRegex(s), contains: [hljs.BACKSLASH_ESCAPE] })),
      ...(g.rules ?? []).map(rule => ({ scope: rule.scope, match: new RegExp(rule.pattern) })),
      hljs.C_NUMBER_MODE,
    ],
  };
}

export function registerCustomGrammars(grammars: CustomCodeGrammar[]): void {
  for (const id of custom.keys()) hljs.unregisterLanguage?.(id);
  custom.clear();
  const unique = new Map<string, CustomCodeGrammar>();
  for (const input of grammars) {
    try {
      const parsed = parseCustomGrammarInput(JSON.stringify(input));
      if (parsed.ok) unique.set(parsed.grammar.id, parsed.grammar);
    } catch { /* Ignore malformed preference entries. */ }
  }
  const available = (id: string) => id !== "auto" && !(id in Object.prototype) && !hljs.getLanguage(id);
  for (const [id, g] of unique) {
    if (!available(id)) continue;
    try {
      g.aliases = (g.aliases ?? []).map(a => a.toLowerCase()).filter(a => available(a) && !unique.has(a));
      hljs.registerLanguage(id, () => definition(g));
      hljs.highlight("", { language: id }); // Force lazy compilation before publishing.
      custom.set(id, g);
    } catch {
      hljs.unregisterLanguage?.(id);
    }
  }
}

export function listAvailableLanguages(): CodeLanguageOption[] {
  return [...languages, ...Array.from(custom.values(), g => ({
    id: g.id, name: g.name, aliases: g.aliases ?? [], custom: true,
  }))];
}

export function getCustomGrammarCompletions(langId: string): CodeCompletionItem[] {
  const id = langId.toLowerCase();
  const g = custom.get(id) ?? [...custom.values()].find(item => item.aliases?.includes(id));
  if (!g) return [];
  const items: CodeCompletionItem[] = [];
  for (const [key, kind] of [["keywords","keyword"],["types","type"],["builtins","builtin"],
    ["literals","keyword"],["completions","snippet"]] as const) {
    for (const label of g[key] ?? []) items.push({ label, kind });
  }
  return items;
}

export function detectCodeLanguage(code: string): string {
  const s = code.slice(0, 12000).trim();
  if (s.length < 4) return "plaintext";
  if (/^#!.*python|^\s*(?:async\s+)?def\s+\w+\s*\(.*\).*:|^(?:from\s+\S+\s+import|import\s+\w+(?:\s+as\s+\w+)?\s*$)/m.test(s)) return "python";
  if (/^#!.*\b(?:ba|z|k)?sh\b|^(?:echo|export)\s/.test(s)) return "bash";
  if (/^#\s*include/m.test(s)) return /std::|iostream|namespace|vector/.test(s) ? "cpp" : "c";
  if (/^\s*(program|subroutine|implicit none)\b/im.test(s)) return "fortran";
  if (/\\(?:documentclass|begin)\{/.test(s)) return "latex";
  if (/\bselect\b[^;]*\bfrom\b/i.test(s)) return "sql";
  if (/^[\[{]/.test(s)) {
    try { JSON.parse(s); return "json"; } catch { /* Other array/object syntax. */ }
  }
  if (/^<(?:[a-z!?][^>]*>)/i.test(s)) return "xml";
  if (/\b(?:interface\s+\w+|(?:const|let)\s+\w+\s*:)/.test(s)) return "typescript";
  if (/\b(?:function|const|let|var)\s+\w+|=>/.test(s)) return "javascript";
  if (/^\s*&(?:control|system|electrons|ions|cell|dos|bands|projwfc|inputpp|plot|inputph|path)\b/im.test(s)
    || /^\s*(?:ATOMIC_SPECIES|ATOMIC_POSITIONS|K_POINTS|CELL_PARAMETERS)\b/m.test(s)) return "qe";
  if (/\b(?:Quasistationary|CurrentPlot|EffectiveIntrinsicDensity|DriftDiffusion|HighFieldSaturation)\b/.test(s)
    || (/\b(?:Electrode|Physics|Solve|Math|File)\s*(?:\([^)]*\))?\s*\{/.test(s)
      && /\b(?:Grid|Doping|Current|Coupled|Goal|Voltage|Mobility|Recombination)\b/.test(s))) return "sdevice";
  if (/\(\s*(?:sde|sdegeo|sdedr|sdepe|sdeio|sdeicwb|sdemesh):[A-Za-z0-9_-]+/.test(s)) return "sde";
  if (/^\s*(?:ENCUT|ISMEAR|IBRION|EDIFF|EDIFFG|ISIF|LORBIT|MAGMOM|LCHARG|LWAVE)\s*=/m.test(s)) return "vasp";
  if (/^\s*set\s+(?:terminal|term|output|xlabel|ylabel|xrange|yrange|key|grid|style|palette|pm3d|multiplot)\b/m.test(s)
    || /^\s*s?plot\s+['"][^'"]+['"]\s+(?:u|using|w|with)\b/m.test(s)) return "gnuplot";
  if (/^\s*(?:pdbSet|refinebox|create_plot|create_curve|export_curves|set_plot_prop|load_file)\b/m.test(s)
    || /^\s*proc\s+\w+\s*\{[^}]*\}\s*\{/m.test(s)) return "tcl";
  try { return hljs.highlightAuto(s, hljs.listLanguages()).language || "plaintext"; }
  catch { return "plaintext"; }
}

export function highlightCodeToHtml(code: string, language?: string): { html: string; language: string } {
  const id = !language || language === "auto" ? detectCodeLanguage(code) : language.toLowerCase();
  const canonical = listAvailableLanguages().find(l => l.id === id || l.aliases.includes(id))?.id;
  if (canonical && canonical !== "plaintext") {
    try { return { html: hljs.highlight(code, { language: canonical }).value, language: canonical }; }
    catch { /* Fall back to escaped source. */ }
  }
  return { html: code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"), language: "plaintext" };
}

const colors = new Map<string, string>();
for (const [color, tokens] of Object.entries({
  "#7c3aed": "keyword selector-tag meta-keyword", "#15803d": "string regexp attr",
  "#b45309": "number literal symbol", "#0f766e": "title section",
  "#0369a1": "type built_in class", "#71717a": "comment quote", "#9f1239": "variable params property",
})) for (const token of tokens.split(" ")) colors.set(token, color);

export function highlightCodeToZoteroNoteHtml(code: string, language?: string) {
  const result = highlightCodeToHtml(code, language);
  const stack: string[] = [];
  const body = result.html.replace(/<span class="([^"]*)">|<\/span>/g, (_, classes?: string) => {
    if (!classes) return stack.pop() ?? "";
    const color = colors.get(classes.split(" ")[0].replace(/^hljs-/, ""));
    const italic = color === "#71717a";
    stack.push(color ? "</span>" + (italic ? "</em>" : "") : "");
    return color ? (italic ? "<em>" : "") + '<span style="color: ' + color + '">' : "";
  });
  // HTML parsers discard a newline immediately following the pre start tag.
  const html = "<pre>" + body.replace(/^\n/, '<span style="color: #71717a">\n</span>').replace(/\r/g, "&#13;") + "</pre>";
  return { html, language: result.language, codeHash: hashCodeText(code) };
}
