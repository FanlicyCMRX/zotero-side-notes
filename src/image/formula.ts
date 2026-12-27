import { MATH_SYMBOL_GROUPS, normalizeMathLatex } from "../ui/mathCatalog";

export interface RenderedFormula {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

const greek = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega";
const letters = new Map<string, string>();
greek.split(" ").forEach((name, i) => {
  const glyph = "αβγδεζηθικλμνξοπρστυφχψω"[i];
  letters.set(name, glyph);
  letters.set(name[0].toUpperCase() + name.slice(1), glyph.toUpperCase());
});
const symbols = new Map(Object.entries({
  neq:"≠", leq:"≤", geq:"≥", sim:"∼", simeq:"≃", to:"→", implies:"⟹", iff:"⟺",
  varnothing:"∅", setminus:"∖", supset:"⊃", supseteq:"⊇", lnot:"¬", degree:"°",
  sum:"∑", prod:"∏", int:"∫", iint:"∬", iiint:"∭", oint:"∮", bigcup:"⋃", bigcap:"⋂",
  vert:"|", "|":"‖", lfloor:"⌊", rfloor:"⌋", lceil:"⌈", rceil:"⌉",
  ldots:"…", dots:"…", cdots:"⋯", vdots:"⋮", ddots:"⋱", hbar:"ℏ", ell:"ℓ", dagger:"†", prime:"′", Re:"ℜ", Im:"ℑ",
  varepsilon:"ϵ", varphi:"ϕ", vartheta:"ϑ",
}));
for (const group of MATH_SYMBOL_GROUPS) {
  for (const item of group.items) {
    const name = /^\\([a-zA-Z]+)$/.exec(item.latex.trim())?.[1];
    if (name && !letters.has(name) && !symbols.has(name)) symbols.set(name, item.glyph);
  }
}
const spaces = new Map(Object.entries({ quad:1, qquad:2, ",":0.167, ";":0.278, "!":-0.167, " ":0.333 }));
const accents = new Map(Object.entries({
  hat:"^", tilde:"~", bar:"¯", vec:"→", dot:"˙", ddot:"¨", overline:"¯", underline:"_",
  overbrace:"⏞", underbrace:"⏟",
}));
const variants = new Map(Object.entries({
  mathrm:"normal", mathbf:"bold", mathit:"italic", mathbb:"double-struck", mathcal:"script",
}));
const fences = new Map(Object.entries({ matrix:"", aligned:"", pmatrix:"()", bmatrix:"[]", Bmatrix:"{}", vmatrix:"||", cases:"{" }));
const entities = new Map(Object.entries({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;" }));
const escapeXml = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, "").replace(/[&<>"']/g, c => entities.get(c)!);

export interface MathValidationResult {
  ok: boolean;
  warning?: string;
}

export interface InteractiveMathResult {
  mathml: string;
  ok: boolean;
  warning?: string;
}

function tokenize(latex: string) {
  const normalized = normalizeMathLatex(latex);
  const trimmed = latex.trim();
  const doubleDollar = trimmed.length >= 4 && trimmed.startsWith("$$") && trimmed.endsWith("$$");
  const prefix = trimmed === normalized ? 0 : doubleDollar || trimmed.startsWith("\\") ? 2 : 1;
  const offset = latex.length - latex.trimStart().length + prefix + trimmed.slice(prefix).search(/\S|$/);
  // Preserve an explicit control space even at the end of a delimited formula.
  const body = normalized.endsWith("\\") && latex[offset + normalized.length] === " " ? normalized + " " : normalized;
  const tokens: string[] = [], starts: number[] = [];
  for (const match of body.matchAll(/\\(?:begin|end)\{[a-zA-Z*]+\}|\\[a-zA-Z]+|\\.|./gsu)) {
    tokens.push(match[0]);
    starts.push(offset + match.index!);
  }
  starts.push(offset + body.length);
  return { tokens, starts };
}

function missingArgument(token: string | undefined) {
  return !token || /^(?:[}^_&]|\\\\|\\right|\\end\{.*\})$/.test(token);
}

export function validateMathLatex(latex: string): MathValidationResult {
  const { tokens } = tokenize(latex);
  const braces: number[] = [], environments: string[] = [];
  const ends = new Map<number, number>();
  const fail = (warning: string) => ({ ok: false, warning });
  const pairWarning = "\\left 与 \\right 未配对";
  let fencesOpen = 0;
  for (const [i, token] of tokens.entries()) {
    if (token === "{") braces.push(i);
    if (token === "}") {
      const open = braces.pop();
      if (open === undefined) return fail("多余的右花括号 }");
      ends.set(open, i);
    }
    if (token === "\\left") fencesOpen++;
    if (token === "\\right") {
      if (!fencesOpen) return fail(pairWarning);
      fencesOpen--;
    }
    const env = /^\\(begin|end)\{(.+)\}$/.exec(token);
    if (env?.[1] === "begin") environments.push(env[2]);
    else if (env && environments.pop() !== env[2]) return fail("环境 " + token + " 不匹配");
  }
  if (braces.length) return fail("缺少右花括号 }");
  if (fencesOpen) return fail(pairWarning);
  if (environments.length) return fail("环境 \\begin{" + environments.pop() + "} 未闭合");

  // Walk backwards so a nested command counts as one complete argument.
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i];
    const script = token === "^" || token === "_";
    const frac = /^\\([dt]?frac|binom)$/.test(token);
    const unary = token.startsWith("\\") &&
      (accents.has(token.slice(1)) || variants.has(token.slice(1)) || /^\\(sqrt|text)$/.test(token));
    if (!script && !frac && !unary) continue;
    let j = i + 1;
    for (let n = 0; n < (frac ? 2 : 1); n++) {
      while (/^\s$/.test(tokens[j] ?? "")) j++;
      if (missingArgument(tokens[j])) {
        if (script || frac) return fail(script ? "上下标缺少参数" : "分式缺少参数");
        break;
      }
      j = (ends.get(j) ?? j) + 1;
    }
    ends.set(i, j - 1);
  }
  return { ok: true };
}

export function latexToInteractiveMathML(latex: string, displayMode = true): InteractiveMathResult {
  return { mathml: renderMath(latex, true, displayMode), ...validateMathLatex(latex) };
}

export function latexToMathML(latex: string): string {
  return renderMath(latex, false, true);
}

function renderMath(latex: string, interactive: boolean, displayMode: boolean): string {
  const { tokens, starts } = tokenize(latex);
  let i = 0;
  const skip = () => { while (/^\s$/.test(tokens[i] ?? "")) i++; };
  // Token boundaries are UTF-16 indices, just like textarea selections.
  function span(start: number, end = i, inner?: [number, number]) {
    if (!interactive) return "";
    let attrs = ' data-zsn-start="' + starts[start] + '" data-zsn-end="' + starts[end] + '"';
    if (inner) attrs += ' data-zsn-inner-start="' + starts[inner[0]] + '" data-zsn-inner-end="' + starts[inner[1]] + '"';
    return attrs;
  }
  function wrap(tag: string, content: string, start: number, attrs = "", end = i, inner?: [number, number]) {
    return "<" + tag + attrs + span(start, end, inner) + ">" + content + "</" + tag + ">";
  }
  function leaf(tag: string, value: string, start: number, end = i, attrs = "", inner?: [number, number]) {
    const mark = interactive ? ' data-zsn-leaf="1"' : "";
    return "<" + tag + span(start, end, inner) + mark + attrs + ">" + escapeXml(value) + "</" + tag + ">";
  }

  function row(stops: string[] = [], group = false): string {
    const start = i;
    let result = "";
    skip();
    while (i < tokens.length && !stops.includes(tokens[i])) {
      const baseStart = i;
      const limits = /^\\(sum|prod|i{1,3}nt|oint|bigcup|bigcap|lim|max|min|sup|inf|underbrace|overbrace)$/.test(tokens[i]);
      let base = tokens[i] === "^" || tokens[i] === "_" ? "<mrow" + span(i) + "/>" : atom();
      skip();
      let low = "", high = "", end = i;
      while (tokens[i] === "_" || tokens[i] === "^") {
        const sub = tokens[i++] === "_";
        skip();
        const arg = stops.includes(tokens[i]) ? "<mrow" + span(i) + "/>" : argument();
        if (sub) low = arg;
        else high = arg;
        end = i;
        skip();
      }
      if (low || high) {
        const tag = "m" + (low ? limits ? "under" : "sub" : "") + (high ? limits ? "over" : "sup" : "");
        base = wrap(tag, base + low + high, baseStart, "", end);
      }
      result += base;
    }
    const end = i;
    if (i < tokens.length) i++;
    return group ? wrap("mrow", result, start - 1, "", i, [start, end]) : wrap("mrow", result, start, "", end);
  }

  function matrix(name: string, pair: string, start: number) {
    const end = "\\end{" + name + "}";
    const align = name === "aligned" ? ' columnalign="right left" columnspacing="0em"' :
      name === "cases" ? ' columnalign="left"' : "";
    let table = "<mtable" + align + "><mtr>";
    while (i < tokens.length) {
      const cell = i;
      const content = row(["&", "\\\\", end]);
      const stop = tokens[i - 1];
      table += wrap("mtd", content, cell, "", ["&", "\\\\", end].includes(stop) ? i - 1 : i);
      if (stop === end) break;
      if (stop === "\\\\") table += "</mtr><mtr>";
    }
    const open = pair ? leaf("mo", pair[0], start, start + 1) : "";
    const close = pair[1] ? leaf("mo", pair[1], tokens[i - 1] === end ? i - 1 : i) : "";
    return wrap("mrow", open + table + "</mtr></mtable>" + close, start);
  }

  // An unfinished argument must not consume its enclosing group's delimiter.
  function argument(): string {
    skip();
    return missingArgument(tokens[i]) ? "<mrow" + span(i) + "/>" : atom();
  }

  function atom(): string {
    skip();
    const start = i;
    if (i >= tokens.length) return "<mrow" + span(i) + "/>";
    const token = tokens[i++];
    if (token === "{") return row(["}"], true);
    if (!token.startsWith("\\")) {
      const tag = /\p{L}/u.test(token) ? "mi" : /\d/.test(token) ? "mn" : "mo";
      return leaf(tag, token, start);
    }
    const cmd = token.slice(1);
    const env = /^begin\{(.+)\}$/.exec(cmd)?.[1];
    if (env && fences.has(env)) return matrix(env, fences.get(env)!, start);
    if (cmd === "left") {
      const open = delimiter();
      const content = row(["\\right"]);
      return wrap("mrow", open + content + (tokens[i-1] === "\\right" ? delimiter() : ""), start);
    }
    if (cmd === "right") return delimiter();
    if (cmd === "binom" || /^[dt]?frac$/.test(cmd)) {
      const args = argument() + argument();
      const frac = wrap("mfrac", args, start, cmd === "binom" ? ' linethickness="0"' : "");
      if (cmd === "binom") return wrap("mrow", leaf("mo", "(", start, start + 1) + frac + leaf("mo", ")", start, start + 1), start);
      return cmd === "frac" ? frac : wrap("mstyle", frac, start, ' displaystyle="' + (cmd === "dfrac") + '" scriptlevel="0"');
    }
    if (cmd === "sqrt") {
      skip();
      if (tokens[i] !== "[") return wrap("msqrt", argument(), start);
      i++;
      const index = row(["]"]);
      return wrap("mroot", argument() + index, start);
    }
    if (cmd === "text") {
      skip();
      if (tokens[i] !== "{") return argument();
      let value = "", depth = 1;
      const inside = ++i;
      while (i < tokens.length && depth) {
        const t = tokens[i++];
        if (t === "{") depth++;
        if (t === "}") depth--;
        if (depth) value += t.replace(/^\\([{}&%$#_])$/, "$1");
      }
      return leaf("mtext", value, start, i, "", [inside, depth ? i : i - 1]);
    }
    if (variants.has(cmd)) return wrap("mstyle", argument(), start, ' mathvariant="' + variants.get(cmd) + '"');
    if (accents.has(cmd)) {
      const tag = cmd.startsWith("under") ? "munder" : "mover";
      const stretch = /line$|brace$|^vec$/.test(cmd);
      const accent = leaf("mo", accents.get(cmd)!, start, i, ' accent="true" stretchy="' + stretch + '"');
      return wrap(tag, argument() + accent, start);
    }
    if (letters.has(cmd)) return leaf("mi", letters.get(cmd)!, start);
    if (/^(sin|cos|tan|csc|sec|cot|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|exp|arg|lim|max|min|sup|inf|det)$/.test(cmd)) return leaf("mi", cmd, start);
    if (spaces.has(cmd)) return '<mspace width="' + spaces.get(cmd) + 'em"' + span(start) + '/>';
    return leaf("mo", symbols.get(cmd) ?? cmd, start);
  }
  function delimiter(): string {
    skip();
    if (tokens[i] === ".") return "<mrow" + span(i, ++i) + "/>";
    return atom();
  }
  const display = interactive && displayMode ? "block" : "inline";
  return '<math xmlns="http://www.w3.org/1998/Math/MathML" display="' + display + '" displaystyle="' + displayMode + '">' + row() + "</math>";
}

function estimateBox(latex: string, px: number) {
  const rows = latex.split("\\\\");
  const longest = rows.reduce((n, row) => Math.max(n, row.length), 0);
  return { w: px * (4 + longest * 1.5), h: px * (4 + rows.length * 3) };
}

export function buildFormulaSvgDataUrl(latex: string, fontSize: number, color: string, widthHint?: number) {
  const { w, h } = estimateBox(latex, fontSize);
  return formulaSvg(latexToMathML(latex), fontSize, color, Math.ceil(widthHint ?? w), Math.ceil(h));
}

function formulaSvg(math: string, fontSize: number, color: string, width: number, height: number) {
  const ink = /^(?:#[\da-f]{3,8}|[a-z]+|rgba?\([\d.,% ]+\))$/i.test(color) ? color : "black";
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="background:transparent;white-space:nowrap;padding:0.75em;font-size:' +
    fontSize + 'px;color:' + ink + '">' + math + "</div></foreignObject></svg>";
  return { url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), width, height };
}

const cache = new Map<string, Promise<RenderedFormula>>();
export function clearFormulaCache(): void { cache.clear(); }

export function rasterizeFormula(doc: Document, latex: string, fontSize: number, color: string, scale = 2): Promise<RenderedFormula> {
  const key = [latex, fontSize, color, scale].join("|");
  let result = cache.get(key);
  if (!result) {
    result = render(doc, latex, fontSize, color, scale);
    if (cache.size >= 80) cache.delete(cache.keys().next().value!);
    cache.set(key, result);
    result.catch(() => { if (cache.get(key) === result) cache.delete(key); });
  }
  return result;
}

async function render(doc: Document, latex: string, size: number, color: string, scale: number): Promise<RenderedFormula> {
  const make = (width: number, height: number) => {
    const canvas = (doc.createElementNS?.("http://www.w3.org/1999/xhtml", "canvas") ?? doc.createElement("canvas")) as HTMLCanvasElement;
    canvas.width = Math.ceil(width);
    canvas.height = Math.ceil(height);
    return canvas;
  };
  const px = size * scale;
  const pad = Math.ceil(scale * 2);
  let canvas: HTMLCanvasElement;
  try {
    const math = latexToMathML(latex);
    // Measure once on cache miss. Source length badly overestimates matrices and
    // underestimates stacked fractions. Keep room for bearings and line leading.
    let { w, h } = estimateBox(latex, px);
    if (doc.documentElement && doc.defaultView?.DOMParser) {
      const parsed = new doc.defaultView.DOMParser().parseFromString(math, "application/xml");
      const box = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
      box.style.cssText = "all:initial;position:fixed;visibility:hidden;white-space:nowrap;width:max-content;font-size:" + px + "px";
      box.appendChild(doc.importNode(parsed.documentElement, true));
      doc.documentElement.appendChild(box);
      try {
        const bounds = box.getBoundingClientRect();
        if (bounds.width && bounds.height) {
          w = bounds.width + 2 * px;
          h = bounds.height + 2 * px;
        }
      } finally { box.remove(); }
    }
    // Reduce supersampling for oversized exports instead of truncating the viewport.
    const factor = Math.min(1, 16384 / Math.max(w, h), Math.sqrt(16_000_000 / (w * h)));
    const { url, width, height } = formulaSvg(math, px * factor, color, Math.ceil(w * factor), Math.ceil(h * factor));
    const ImageCtor = doc.defaultView?.Image ?? Image;
    const image = new ImageCtor();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = reject;
      image.src = url;
    });
    const probe = make(width, height);
    const ctx = probe.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) {
      const offset = y * width * 4 + 3;
      let first = 0, last = width - 1;
      while (first < width && !pixels[offset + first * 4]) first++;
      if (first === width) continue;
      while (last > first && !pixels[offset + last * 4]) last--;
      left = Math.min(left, first);
      right = Math.max(right, last);
      top = Math.min(top, y);
      bottom = y;
    }
    if (right < 0 || !left || !top || right === width - 1 || bottom === height - 1) throw Error("Empty or clipped formula");
    canvas = make(right - left + 1 + pad * 2, bottom - top + 1 + pad * 2);
    canvas.getContext("2d")!.drawImage(probe, pad - left, pad - top);
  } catch {
    const text = normalizeMathLatex(latex)
      .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)⁄($2)")
      .replace(/\\([a-zA-Z]+)/g, (_, name) => letters.get(name) ?? symbols.get(name) ?? (name === "sqrt" ? "√" : name))
      .replace(/\^2/g, "²").replace(/\^3/g, "³").replace(/[{}]/g, "");
    canvas = make(1, px * 1.5 + 2 * pad);
    const ctx = canvas.getContext("2d")!;
    const font = px + "px serif";
    ctx.font = font;
    canvas.width = Math.min(8192, Math.ceil(ctx.measureText(text).width + 2 * pad));
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(text, pad, px + pad, canvas.width - 2 * pad);
  }
  return { canvas, width: canvas.width, height: canvas.height };
}

