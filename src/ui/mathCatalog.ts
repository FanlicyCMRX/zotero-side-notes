import type { MathStructureCategory, MathSymbolGroup } from "../types";

export const MATH_SYMBOL_GROUPS: readonly MathSymbolGroup[] = [
  {
    id: "basic", label: "基础数学",
    items: [
      { glyph: "±", label: "正负", latex: "\\pm " },
      { glyph: "∞", label: "无穷", latex: "\\infty " },
      { glyph: "=", label: "等于", latex: "=" },
      { glyph: "≠", label: "不等于", latex: "\\ne " },
      { glyph: "~", label: "相似", latex: "\\sim " },
      { glyph: "×", label: "乘", latex: "\\times " },
      { glyph: "÷", label: "除", latex: "\\div " },
      { glyph: "!", label: "阶乘", latex: "!" },
      { glyph: "∝", label: "正比于", latex: "\\propto " },
      { glyph: "<", label: "小于", latex: "<" },
      { glyph: "≪", label: "远小于", latex: "\\ll " },
      { glyph: ">", label: "大于", latex: ">" },
      { glyph: "≫", label: "远大于", latex: "\\gg " },
      { glyph: "≤", label: "小于等于", latex: "\\le " },
      { glyph: "≥", label: "大于等于", latex: "\\ge " },
      { glyph: "∓", label: "负正", latex: "\\mp " },
      { glyph: "≅", label: "全等", latex: "\\cong " },
      { glyph: "≈", label: "约等于", latex: "\\approx " },
      { glyph: "≡", label: "恒等于", latex: "\\equiv " },
      { glyph: "∀", label: "任意", latex: "\\forall " },
      { glyph: "∃", label: "存在", latex: "\\exists " },
      { glyph: "∄", label: "不存在", latex: "\\nexists " },
      { glyph: "∂", label: "偏导", latex: "\\partial " },
      { glyph: "∇", label: "梯度", latex: "\\nabla " },
      { glyph: "√", label: "根号", latex: "\\surd " },
      { glyph: "∪", label: "并集", latex: "\\cup " },
      { glyph: "∩", label: "交集", latex: "\\cap " },
      { glyph: "∅", label: "空集", latex: "\\emptyset " },
      { glyph: "∈", label: "属于", latex: "\\in " },
      { glyph: "∉", label: "不属于", latex: "\\notin " },
      { glyph: "⊂", label: "真子集", latex: "\\subset " },
      { glyph: "⊆", label: "子集", latex: "\\subseteq " },
      { glyph: "°", label: "度", latex: "^{\\circ}" },
      { glyph: "℃", label: "摄氏度", latex: "^{\\circ}\\mathrm{C}" },
      { glyph: "Δ", label: "增量", latex: "\\Delta " },
      { glyph: "·", label: "点乘", latex: "\\cdot " },
      { glyph: "∘", label: "复合", latex: "\\circ " },
      { glyph: "⊗", label: "张量积", latex: "\\otimes " },
      { glyph: "⊕", label: "直和", latex: "\\oplus " },
      { glyph: "′", label: "撇号", latex: "\\prime " },
    ],
  },
  {
    id: "greek", label: "希腊字母",
    items: [
      { glyph: "α", label: "alpha", latex: "\\alpha " },
      { glyph: "β", label: "beta", latex: "\\beta " },
      { glyph: "γ", label: "gamma", latex: "\\gamma " },
      { glyph: "δ", label: "delta", latex: "\\delta " },
      { glyph: "ε", label: "epsilon", latex: "\\epsilon " },
      { glyph: "ζ", label: "zeta", latex: "\\zeta " },
      { glyph: "η", label: "eta", latex: "\\eta " },
      { glyph: "θ", label: "theta", latex: "\\theta " },
      { glyph: "ι", label: "iota", latex: "\\iota " },
      { glyph: "κ", label: "kappa", latex: "\\kappa " },
      { glyph: "λ", label: "lambda", latex: "\\lambda " },
      { glyph: "μ", label: "mu", latex: "\\mu " },
      { glyph: "ν", label: "nu", latex: "\\nu " },
      { glyph: "ξ", label: "xi", latex: "\\xi " },
      { glyph: "π", label: "pi", latex: "\\pi " },
      { glyph: "ρ", label: "rho", latex: "\\rho " },
      { glyph: "σ", label: "sigma", latex: "\\sigma " },
      { glyph: "τ", label: "tau", latex: "\\tau " },
      { glyph: "υ", label: "upsilon", latex: "\\upsilon " },
      { glyph: "φ", label: "phi", latex: "\\phi " },
      { glyph: "χ", label: "chi", latex: "\\chi " },
      { glyph: "ψ", label: "psi", latex: "\\psi " },
      { glyph: "ω", label: "omega", latex: "\\omega " },
      { glyph: "Γ", label: "Gamma", latex: "\\Gamma " },
      { glyph: "Δ", label: "Delta", latex: "\\Delta " },
      { glyph: "Θ", label: "Theta", latex: "\\Theta " },
      { glyph: "Λ", label: "Lambda", latex: "\\Lambda " },
      { glyph: "Ξ", label: "Xi", latex: "\\Xi " },
      { glyph: "Π", label: "Pi", latex: "\\Pi " },
      { glyph: "Σ", label: "Sigma", latex: "\\Sigma " },
      { glyph: "Φ", label: "Phi", latex: "\\Phi " },
      { glyph: "Ψ", label: "Psi", latex: "\\Psi " },
      { glyph: "Ω", label: "Omega", latex: "\\Omega " },
    ],
  },
  {
    id: "arrows", label: "箭头与逻辑",
    items: [
      { glyph: "→", label: "右箭头", latex: "\\rightarrow " },
      { glyph: "←", label: "左箭头", latex: "\\leftarrow " },
      { glyph: "↔", label: "双向箭头", latex: "\\leftrightarrow " },
      { glyph: "⇒", label: "推出", latex: "\\Rightarrow " },
      { glyph: "⇐", label: "反向推出", latex: "\\Leftarrow " },
      { glyph: "⇔", label: "等价", latex: "\\Leftrightarrow " },
      { glyph: "↑", label: "上箭头", latex: "\\uparrow " },
      { glyph: "↓", label: "下箭头", latex: "\\downarrow " },
      { glyph: "↦", label: "映射", latex: "\\mapsto " },
      { glyph: "⟹", label: "长推出", latex: "\\Longrightarrow " },
      { glyph: "⟺", label: "长等价", latex: "\\Longleftrightarrow " },
      { glyph: "¬", label: "非", latex: "\\neg " },
      { glyph: "∧", label: "与", latex: "\\land " },
      { glyph: "∨", label: "或", latex: "\\lor " },
      { glyph: "∴", label: "所以", latex: "\\therefore " },
      { glyph: "∵", label: "因为", latex: "\\because " },
      { glyph: "⊥", label: "垂直", latex: "\\perp " },
      { glyph: "∥", label: "平行", latex: "\\parallel " },
      { glyph: "∠", label: "角", latex: "\\angle " },
      { glyph: "⟨", label: "左尖括号", latex: "\\langle " },
      { glyph: "⟩", label: "右尖括号", latex: "\\rangle " },
    ],
  },
];

export const MATH_STRUCTURE_CATEGORIES: readonly MathStructureCategory[] = [
  {
    id: "fraction", label: "分式", badge: "x/y",
    items: [
      { preview: "x/y", label: "普通分式", template: "\\frac{$1}{$2}" },
      { preview: "X/Y", label: "展示分式", template: "\\dfrac{$1}{$2}" },
      { preview: "x⁄y", label: "行内分式", template: "\\tfrac{$1}{$2}" },
      { preview: "∂y/∂x", label: "偏导数", template: "\\frac{\\partial $1}{\\partial $2}" },
      { preview: "dy/dx", label: "导数", template: "\\frac{d$1}{d$2}" },
    ],
  },
  {
    id: "script", label: "上下标", badge: "eˣ",
    items: [
      { preview: "xⁿ", label: "上标", template: "$1^{$2}" },
      { preview: "xᵢ", label: "下标", template: "$1_{$2}" },
      { preview: "xᵢⁿ", label: "上下标", template: "$1_{$2}^{n}" },
      { preview: "eˣ", label: "指数", template: "e^{$1}" },
      { preview: "ⁿᵢx", label: "左上下标", template: "{}_{$2}^{n}$1" },
    ],
  },
  {
    id: "radical", label: "根式", badge: "ⁿ√x",
    items: [
      { preview: "√x", label: "平方根", template: "\\sqrt{$1}" },
      { preview: "ⁿ√x", label: "n次根", template: "\\sqrt[$2]{$1}" },
      { preview: "∛x", label: "立方根", template: "\\sqrt[3]{$1}" },
    ],
  },
  {
    id: "integral", label: "积分", badge: "∫",
    items: [
      { preview: "∫x dx", label: "不定积分", template: "\\int $1\\,dx" },
      { preview: "∫ₐᵇx dx", label: "定积分", template: "\\int_{$2}^{b} $1\\,dx" },
      { preview: "∬ₛx dS", label: "二重积分", template: "\\iint_{$2} $1\\,dS" },
      { preview: "∮ₗx dl", label: "闭合曲线积分", template: "\\oint_{$2} $1\\,dl" },
    ],
  },
  {
    id: "largeop", label: "大型运算", badge: "∑",
    items: [
      { preview: "∑ᵢⁿx", label: "求和", template: "\\sum_{i=1}^{n} $1" },
      { preview: "∏ᵢⁿx", label: "连乘", template: "\\prod_{i=1}^{n} $1" },
      { preview: "⋃ᵢⁿA", label: "广义并集", template: "\\bigcup_{i=1}^{n} $1" },
      { preview: "⋂ᵢⁿA", label: "广义交集", template: "\\bigcap_{i=1}^{n} $1" },
    ],
  },
  {
    id: "bracket", label: "括号", badge: "{( )}",
    items: [
      { preview: "(x)", label: "圆括号", template: "\\left( $1 \\right)" },
      { preview: "[x]", label: "方括号", template: "\\left[ $1 \\right]" },
      { preview: "{x}", label: "花括号", template: "\\left\\{ $1 \\right\\}" },
      { preview: "|x|", label: "绝对值", template: "\\left| $1 \\right|" },
      { preview: "‖x‖", label: "范数", template: "\\left\\| $1 \\right\\|" },
      { preview: "{⋮", label: "分段函数", template: "\\begin{cases} $1 & x > 0 \\\\ $2 & x \\le 0 \\end{cases}", preferDisplay: true },
    ],
  },
  {
    id: "func", label: "函数", badge: "sinθ",
    items: [
      { preview: "sin(x)", label: "正弦", template: "\\sin($1)" },
      { preview: "cos(x)", label: "余弦", template: "\\cos($1)" },
      { preview: "tan(x)", label: "正切", template: "\\tan($1)" },
      { preview: "exp(x)", label: "指数函数", template: "\\exp($1)" },
      { preview: "ln(x)", label: "自然对数", template: "\\ln($1)" },
      { preview: "logₐ(x)", label: "指定底数", template: "\\log_{$2}($1)" },
      { preview: "max(x)", label: "最大值", template: "\\max($1)" },
      { preview: "min(x)", label: "最小值", template: "\\min($1)" },
      { preview: "arg min", label: "最小值点", template: "\\arg\\min_{$2} $1" },
    ],
  },
  {
    id: "accent", label: "标注", badge: "ä",
    items: [
      { preview: "x̂", label: "帽号", template: "\\hat{$1}" },
      { preview: "x̄", label: "短横线", template: "\\bar{$1}" },
      { preview: "x⃗", label: "向量", template: "\\vec{$1}" },
      { preview: "x̃", label: "波浪号", template: "\\tilde{$1}" },
      { preview: "ẋ", label: "上点", template: "\\dot{$1}" },
      { preview: "ẍ", label: "双上点", template: "\\ddot{$1}" },
      { preview: "xy̅", label: "上划线", template: "\\overline{$1}" },
      { preview: "𝐱", label: "粗体", template: "\\mathbf{$1}" },
      { preview: "𝒜", label: "花体", template: "\\mathcal{$1}" },
      { preview: "ℝ", label: "双线体", template: "\\mathbb{$1}" },
    ],
  },
  {
    id: "limit", label: "极限对数", badge: "lim",
    items: [
      { preview: "lim x→∞", label: "变量极限", template: "\\lim_{x \\to \\infty} $1" },
      { preview: "lim n→∞", label: "数列极限", template: "\\lim_{n \\to \\infty} $1" },
      { preview: "log₂(x)", label: "二进制对数", template: "\\log_{2}($1)" },
      { preview: "ln(x)", label: "自然对数", template: "\\ln($1)" },
    ],
  },
  {
    id: "matrix", label: "矩阵", badge: "[∶]",
    items: [
      { preview: "(2×2)", label: "2×2 括号矩阵", template: "\\begin{pmatrix} $1 & $2 \\\\ c & d \\end{pmatrix}", preferDisplay: true },
      { preview: "[2×2]", label: "2×2 方括号矩阵", template: "\\begin{bmatrix} $1 & $2 \\\\ c & d \\end{bmatrix}", preferDisplay: true },
      { preview: "[3×3]", label: "3×3 矩阵", template: "\\begin{bmatrix} $1 & b & c \\\\ d & e & f \\\\ g & h & i \\end{bmatrix}", preferDisplay: true },
      { preview: "|2×2|", label: "2×2 行列式", template: "\\begin{vmatrix} $1 & $2 \\\\ c & d \\end{vmatrix}", preferDisplay: true },
      { preview: "x = …", label: "多行对齐公式", template: "\\begin{aligned} $1 &= $2 \\\\ &= \\end{aligned}", preferDisplay: true },
    ],
  },
];

export function applyMathTemplate(
  value: string, selectionStart: number, selectionEnd: number, template: string
) {
  const clamp = (offset: number) => Math.max(0, Math.min(value.length, Math.trunc(offset) || 0));
  const a = clamp(selectionStart), b = clamp(selectionEnd);
  const start = Math.min(a, b), end = Math.max(a, b);
  const selected = value.slice(start, end);
  const slot = selected ? "$2" : "$1";
  // Expand only template tokens, preserving literal dollar signs in the selection.
  let inserted = "";
  let cursor: number | undefined;
  for (const part of template.split(/(\$[12])/)) {
    if (part === slot) cursor ??= start + inserted.length;
    if (part === "$1") inserted += selected;
    else if (part !== "$2") inserted += part;
  }
  cursor ??= start + inserted.length;
  return {
    value: value.slice(0, start) + inserted + value.slice(end),
    selectionStart: cursor,
    selectionEnd: cursor,
  };
}

export function normalizeMathLatex(raw: string): string {
  const body = raw.trim();
  for (const [open, close] of [["$$", "$$"], ["$", "$"], ["\\[", "\\]"], ["\\(", "\\)"]]) {
    if (body.length >= open.length + close.length && body.startsWith(open) && body.endsWith(close)) {
      return body.slice(open.length, -close.length).trim();
    }
  }
  return body;
}

export function buildMathNoteHtml(latex: string, displayMode: boolean): string {
  const body = normalizeMathLatex(latex);
  if (!body) return "";
  const escaped = body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return displayMode
    ? '<pre class="math">$$' + escaped + '$$</pre>'
    : '<span class="math">$' + escaped + '$</span>';
}
