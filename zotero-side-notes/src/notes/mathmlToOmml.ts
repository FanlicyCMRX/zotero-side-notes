export const OMML_NAMESPACE = "http://schemas.microsoft.com/office/2004/12/omml";

export function escapeXml(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function buildWordFormulaHtml(omml: string, latex: string, display: boolean): string {
  const word = display ? `<p class="MsoNormal">${omml}</p>` : omml;
  const source = escapeXml(latex);
  const fallback = display ? `<pre class="math">$$${source}$$</pre>` : `<span class="math">$${source}$</span>`;
  return `<!--[if gte msEquation 12]>${word}<![endif]--><!--[if !msEquation]-->${fallback}<!--[endif]-->`;
}

interface Style {
  variant?: string;
  display: boolean;
}

function styleOf(el: Element, parent: Style): Style {
  const display = el.getAttribute("displaystyle");
  return {
    variant: el.getAttribute("mathvariant") ?? parent.variant,
    display: display == null ? parent.display : display === "true",
  };
}

function children(el: Element): Element[] {
  return Array.from(el.children).filter(child =>
    child.localName !== "annotation" && child.localName !== "annotation-xml" &&
    !child.classList.contains("katex-html"));
}

// Only constant tag names are used. All variable data goes through escapeXml.
function prop(name: string, value: string): string {
  return `<m:${name} m:val="${escapeXml(value)}"/>`;
}

function run(text: string, variant?: string, normalText = false): string {
  let properties = normalText ? "<m:nor/>" : "";
  const script = variant?.match(/(double-struck|script|fraktur|sans-serif|monospace)/)?.[1];
  if (script) properties += prop("scr", script);
  const bold = variant?.includes("bold");
  const italic = variant?.includes("italic");
  if (bold || italic || variant === "normal" || script) {
    properties += prop("sty", bold ? (italic ? "bi" : "b") : italic ? "i" : "p");
  }
  const preserve = normalText || /^\s|\s$/.test(text) ? ' xml:space="preserve"' : "";
  return "<m:r>" + (properties ? `<m:rPr>${properties}</m:rPr>` : "") +
    `<m:t${preserve}>${escapeXml(text)}</m:t></m:r>`;
}

const accents = new Map(Object.entries({
  "^": "\u0302", "ˆ": "\u0302", "→": "\u20D7", "⟶": "\u20D7", "←": "\u20D6",
  "˜": "\u0303", "~": "\u0303", "˙": "\u0307", ".": "\u0307", "¨": "\u0308",
  "¯": "\u0305", "ˉ": "\u0305", "ˇ": "\u030C", "´": "\u0301", "ˊ": "\u0301",
  "ˋ": "\u0300", "`": "\u0300", "˘": "\u0306", "˚": "\u030A",
}));

function decoration(base: string, mark: Element, top: boolean, accent: string | null, style: Style): string {
  const glyph = mark.localName === "mo" ? mark.textContent?.trim() : "";
  const position = prop("pos", top ? "top" : "bot");
  if (glyph === "⏞" || glyph === "⏟") {
    return "<m:groupChr><m:groupChrPr>" + prop("chr", glyph) + position + prop("vertJc", top ? "bot" : "top") +
      `</m:groupChrPr><m:e>${base}</m:e></m:groupChr>`;
  }
  if (glyph && (top ? /^[‾\u0305]$/.test(glyph) || (glyph === "¯" && accent === "false")
    : /^[_‾¯\u0332\u0305]$/.test(glyph))) {
    return `<m:bar><m:barPr>${position}</m:barPr><m:e>${base}</m:e></m:bar>`;
  }
  if (top && glyph && accent !== "false" && (accents.has(glyph) || /^\p{M}$/u.test(glyph) || accent === "true")) {
    return "<m:acc><m:accPr>" + prop("chr", accents.get(glyph) ?? glyph) +
      `</m:accPr><m:e>${base}</m:e></m:acc>`;
  }
  const tag = top ? "limUpp" : "limLow";
  return `<m:${tag}><m:e>${base}</m:e><m:lim>${render(mark, style)}</m:lim></m:${tag}>`;
}

const scripts = new Set(["msub", "msup", "msubsup", "munder", "mover", "munderover"]);
const operators = new Set("∑∏∐∫∬∭∮∯∰⋃⋂⋁⋀⨁⨂⨀⨄⨆");

function naryOperator(el: Element): string | undefined {
  if (el.localName !== "mo" && !scripts.has(el.localName)) return undefined;
  let base = scripts.has(el.localName) ? el.firstElementChild : el;
  while (base && (base.localName === "mrow" || base.localName === "mstyle") && base.children.length === 1) {
    base = base.firstElementChild;
  }
  const symbol = base?.localName === "mo" && !base.firstElementChild ? base.textContent?.trim() : "";
  return symbol && operators.has(symbol) ? symbol : undefined;
}

function nary(el: Element, symbol: string, operand: string, style: Style): string {
  const tag = el.localName;
  const args = children(el);
  const lower = ["msub", "msubsup", "munder", "munderover"].includes(tag) ? args[1] : undefined;
  const upper = ["msup", "mover"].includes(tag) ? args[1] : lower ? args[2] : undefined;
  const stacked = tag === "mo" ? style.display && !/[∫∬∭∮∯∰]/.test(symbol) : tag.includes("over") || tag === "munder";
  return "<m:nary><m:naryPr>" + prop("chr", symbol) + prop("limLoc", stacked ? "undOvr" : "subSup") +
    prop("subHide", lower ? "off" : "on") + prop("supHide", upper ? "off" : "on") +
    `</m:naryPr><m:sub>${render(lower, style)}</m:sub><m:sup>${render(upper, style)}</m:sup>` +
    `<m:e>${operand}</m:e></m:nary>`;
}

function delimiter(open: string, close: string, items: string[], separator = ""): string {
  return "<m:d><m:dPr>" + prop("begChr", open) + prop("sepChr", separator) + prop("endChr", close) +
    `</m:dPr><m:e>${items.join("</m:e><m:e>")}</m:e></m:d>`;
}

const fences = new Map(Object.entries({ "(": ")", "[": "]", "{": "}", "|": "|", "‖": "‖", "∥": "∥",
  "⟨": "⟩", "⌈": "⌉", "⌊": "⌋" }));

function operator(el?: Element): string {
  return el?.localName === "mo" && !el.firstElementChild ? el.textContent?.trim() ?? "" : "";
}

function matchingFence(nodes: Element[], start: number): number {
  const open = operator(nodes[start]);
  const close = fences.get(open);
  if (!close) return -1;
  let depth = 1;
  for (let i = start + 1; i < nodes.length; i++) {
    const symbol = operator(nodes[i]);
    if (symbol === close && --depth === 0) return i;
    if (symbol === open) depth++;
  }
  return -1;
}

// Walk a row once per level. An n-ary operand includes adjacent factors, but
// leaves the next sum term, relation or punctuation in the enclosing row.
function row(nodes: Element[], style: Style): string {
  let result = "";
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const end = matchingFence(nodes, i);
    if (end > i) {
      result += delimiter(operator(el), operator(nodes[end]), [row(nodes.slice(i + 1, end), style)]);
      i = end;
    } else if (operator(el) === "{" && nodes[i + 1]?.localName === "mtable") {
      result += delimiter("{", "", [render(nodes[++i], style)]);
    } else {
      const symbol = naryOperator(el);
      if (!symbol) {
        result += render(el, style);
        continue;
      }
      let stop = i + 1;
      while (stop < nodes.length && !/^[=+\-−±∓,;:<>≤≥≠≈≡∈∉→⇒)\]}]$/.test(operator(nodes[stop]))) {
        const pair = matchingFence(nodes, stop);
        stop = pair < 0 ? stop + 1 : pair + 1;
      }
      result += nary(el, symbol, row(nodes.slice(i + 1, stop), style), styleOf(el, style));
      i = stop - 1;
    }
  }
  return result;
}

function matrix(rows: Element[], style: Style): string {
  const cells = rows.map(children);
  const width = cells.reduce((max, r) => Math.max(max, r.length), 1);
  const properties = prop("baseJc", "center") + prop("plcHide", "on") +
    "<m:mcs><m:mc><m:mcPr>" + prop("count", String(width)) + prop("mcJc", "center") + "</m:mcPr></m:mc></m:mcs>";
  const body = cells.map((cellsInRow, i) => {
    const local = styleOf(rows[i], style);
    const entries = Array.from({ length: width }, (_, j) => `<m:e>${render(cellsInRow[j], local)}</m:e>`);
    return `<m:mr>${entries.join("")}</m:mr>`;
  });
  return `<m:m><m:mPr>${properties}</m:mPr>${body.join("")}</m:m>`;
}

function enclosure(notation: string, body: string): string {
  const marks = new Set(notation.split(/\s+/));
  const sides = ["top", "bottom", "left", "right"];
  const strikes = [
    ["horizontalstrike", "strikeH"], ["verticalstrike", "strikeV"],
    ["updiagonalstrike", "strikeBLTR"], ["downdiagonalstrike", "strikeTLBR"],
  ];
  let properties = "";
  if (!marks.has("box") && !marks.has("roundedbox") && !marks.has("circle")) {
    if (!sides.some(s => marks.has(s)) && !strikes.some(([s]) => marks.has(s))) {
      return `<m:box><m:e>${body}</m:e></m:box>`;
    }
    for (const [i, side] of sides.entries()) {
      if (!marks.has(side)) properties += prop(["hideTop", "hideBot", "hideLeft", "hideRight"][i], "on");
    }
  }
  for (const [mark, name] of strikes) if (marks.has(mark)) properties += prop(name, "on");
  return `<m:borderBox><m:borderBoxPr>${properties}</m:borderBoxPr><m:e>${body}</m:e></m:borderBox>`;
}

function render(el: Element | undefined, parent: Style): string {
  if (!el) return "";
  const style = styleOf(el, parent);
  const tag = el.localName;
  const nodes = children(el);
  const arg = (i: number) => render(nodes[i], style);
  const symbol = naryOperator(el);
  if (symbol) return nary(el, symbol, "", style);
  switch (tag) {
    case "mi": case "mn": case "mo": case "mtext": case "ms":
      // KaTeX wraps \overset and \underset in an mi/mo token.
      return nodes.length ? row(nodes, style) : run(el.textContent ?? "", style.variant, tag === "mtext");
    case "mspace":
      return run(" ");
    case "mfrac": {
      const thickness = el.getAttribute("linethickness")?.trim() ?? "";
      const type = el.getAttribute("bevelled") === "true" ? "skw" : /^0(?:\.0+)?(?:px|em|pt)?$/.test(thickness) ? "noBar" : "bar";
      return `<m:f><m:fPr>${prop("type", type)}</m:fPr><m:num>${arg(0)}</m:num><m:den>${arg(1)}</m:den></m:f>`;
    }
    case "msqrt":
      return `<m:rad><m:radPr><m:degHide m:val="on"/></m:radPr><m:deg/><m:e>${row(nodes, style)}</m:e></m:rad>`;
    case "mroot":
      return `<m:rad><m:radPr><m:degHide m:val="off"/></m:radPr><m:deg>${arg(1)}</m:deg><m:e>${arg(0)}</m:e></m:rad>`;
    case "msup": return `<m:sSup><m:e>${arg(0)}</m:e><m:sup>${arg(1)}</m:sup></m:sSup>`;
    case "msub": return `<m:sSub><m:e>${arg(0)}</m:e><m:sub>${arg(1)}</m:sub></m:sSub>`;
    case "msubsup":
      return `<m:sSubSup><m:e>${arg(0)}</m:e><m:sub>${arg(1)}</m:sub><m:sup>${arg(2)}</m:sup></m:sSubSup>`;
    case "mover": case "munder": case "munderover": {
      let base = arg(0);
      if (tag !== "mover" && nodes[1]) base = decoration(base, nodes[1], false, el.getAttribute("accentunder"), style);
      const over = nodes[tag === "munderover" ? 2 : 1];
      if (tag !== "munder" && over) base = decoration(base, over, true, el.getAttribute("accent"), style);
      return base;
    }
    case "mfenced": {
      const open = el.getAttribute("open") ?? "(";
      const close = el.getAttribute("close") ?? ")";
      const separators = (el.getAttribute("separators") ?? ",").replace(/\s/g, "");
      const items = nodes.map((_, i) => arg(i));
      if (separators.length <= 1) return delimiter(open, close, items, separators);
      const body = items.map((item, i) => i ? run(separators[Math.min(i - 1, separators.length - 1)]) + item : item);
      return delimiter(open, close, [body.join("")]);
    }
    case "mtable": return matrix(nodes, style);
    case "menclose": return enclosure(el.getAttribute("notation") ?? "box", row(nodes, style));
    case "mphantom":
      return `<m:phant><m:phantPr><m:show m:val="off"/></m:phantPr><m:e>${row(nodes, style)}</m:e></m:phant>`;
    case "semantics": return arg(0);
    case "annotation": case "annotation-xml": return "";
    default: // math, mstyle, mrow, mpadded, mtd and transparent wrappers
      return row(nodes, style);
  }
}

export function mathmlNodeToOmml(mathEl: Element, options: { display?: boolean } = {}): string {
  const display = options.display ?? mathEl.getAttribute("display") === "block";
  const body = render(mathEl, { display });
  return display
    ? `<m:oMathPara xmlns:m="${OMML_NAMESPACE}"><m:oMath>${body}</m:oMath></m:oMathPara>`
    : `<m:oMath xmlns:m="${OMML_NAMESPACE}">${body}</m:oMath>`;
}
