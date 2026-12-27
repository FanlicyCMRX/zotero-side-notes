import test from "node:test";
import assert from "node:assert/strict";
import { MATH_STRUCTURE_CATEGORIES, MATH_SYMBOL_GROUPS } from "../src/ui/mathCatalog";
import { readPngScene, stripPrivatePngChunks, writePngScene } from "../src/image/pngScene";
import { buildFormulaSvgDataUrl, clearFormulaCache, latexToMathML, rasterizeFormula } from "../src/image/formula";
import {
  cloneObject, cloneScene, createEmptyScene, getObjectBounds, hitTestHandle, hitTestObject, moveObject,
  constrainAxisMove, snapLineEndpointAngle, buildCanvasFont, measureTextBox, TEXT_FONT_FAMILY,
  resizeObjectByHandle, SceneHistory, simplifyPoints, exportSceneToPngBytes,
  renderSceneObjects, renderSelectionOverlay,
  getHandleCursor, computeMoveSnap, computeResizeSnap, renderAlignmentGuides,
} from "../src/image/scene";
import { EditorBridge } from "../src/notes/editorBridge";
import type { ImageShapeObject, ImageEditSession } from "../src/types";

const png = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
const scene = createEmptyScene(100, 80, "image/png");
const rect: ImageShapeObject = {
  id: "rect", kind: "shape", shape: "rect", x: 10, y: 10, w: 60, h: 20, rotation: 0,
  style: { stroke: "red", strokeWidth: 2, fill: null, opacity: 1, dash: "solid" },
};
const line: ImageShapeObject = {
  ...rect, shape: "arrow", id: "arrow", points: [{ x: 0, y: 0 }, { x: 80, y: 80 }],
};

test("object and scene clones isolate styles, point arrays and each endpoint", () => {
  const source = { ...scene, objects: [line] };
  const snapshot = cloneScene(source);
  assert.notEqual(snapshot.objects, source.objects);
  for (const copy of [cloneObject(line), snapshot.objects[0]]) {
    assert.ok(copy.kind === "shape" && copy.points);
    assert.deepEqual(copy, line);
    assert.notEqual(copy, line);
    assert.notEqual(copy.style, line.style);
    assert.notEqual(copy.points, line.points);
    copy.style.stroke = "blue";
    moveObject(copy, 10, 5);
    assert.equal(line.style.stroke, "red");
    assert.deepEqual(line.points, [{ x: 0, y: 0 }, { x: 80, y: 80 }]);
  }
});

test("axis lock keeps the dominant signed displacement and favors x on ties", () => {
  assert.deepEqual(constrainAxisMove(-7, 3), { dx: -7, dy: 0, axis: "x" });
  assert.deepEqual(constrainAxisMove(2, -9), { dx: 0, dy: -9, axis: "y" });
  assert.deepEqual(constrainAxisMove(5, -5), { dx: 5, dy: 0, axis: "x" });
});

test("line angle snapping preserves length around a nonzero origin and handles tiny drags", () => {
  const start = { x: 8, y: 12 }, end = { x: 12, y: 9 };
  const snapped = snapLineEndpointAngle(start, end);
  assert.ok(Math.abs(snapped.x - (8 + 5 * Math.cos(Math.PI / 6))) < 1e-10);
  assert.ok(Math.abs(snapped.y - 9.5) < 1e-10);
  assert.deepEqual(snapLineEndpointAngle(start, end, Math.PI / 2), { x: 13, y: 12 });
  const tiny = { x: 8, y: 12 + 1e-7 };
  const result = snapLineEndpointAngle(start, tiny);
  assert.deepEqual(result, tiny);
  assert.notEqual(result, tiny);
});

test("auto width uses the styled canvas font, widest paragraph and explicit blank lines", () => {
  const style = { ...rect.style, italic: true, bold: true, fontSize: 20 };
  const ctx = {
    font: "", measureText(s: string) {
      assert.equal(ctx.font, `italic bold 20px ${TEXT_FONT_FAMILY}`);
      return { width: s.length * 8.25 };
    },
  } as CanvasRenderingContext2D;
  assert.equal(buildCanvasFont(rect.style, 18), `18px ${TEXT_FONT_FAMILY}`);
  assert.deepEqual(measureTextBox(ctx, "one two\r\n\n三\n", style, { autoWidth: true, maxWidth: 50 }), {
    lines: ["one two", "", "三", ""], width: 70, height: 116,
  });
  assert.deepEqual(measureTextBox(null, "中文ab", style), { lines: ["中文ab"], width: 75, height: 35 });
  assert.deepEqual(measureTextBox(null, "", rect.style), { lines: [""], width: 48, height: 38 });
});

test("fixed width respects words, CJK characters, long tokens and empty paragraphs", () => {
  const style = { ...rect.style, fontSize: 10 };
  const box = measureTextBox(null, "one two\n中文汉字\n\nabcdefg\n", style, { maxWidth: 42, minWidth: 20 });
  assert.deepEqual(box, {
    lines: ["one", "two", "中文汉", "字", "", "abcde", "fg", ""], width: 42, height: 116,
  });
  assert.deepEqual(measureTextBox(null, "中ab 文", style, { maxWidth: 42 }), {
    lines: ["中ab", "文"], width: 48, height: 35,
  });
});

test("text rendering uses measured line breaks and padded left, center and right anchors", () => {
  for (const [textAlign, x] of [[undefined, 6], ["left", 6], ["center", 30], ["right", 54]] as const) {
    const calls: unknown[] = [];
    const ctx = {
      save() {}, restore() {}, setLineDash() {}, translate() {}, beginPath() {}, rect() {}, clip() {},
      measureText: (s: string) => ({ width: s.length * 10 }),
      fillText(text: string, px: number, y: number) {
        calls.push([text, px, y, ctx.textAlign, ctx.textBaseline, ctx.font]);
      },
    } as unknown as CanvasRenderingContext2D;
    const style = { ...rect.style, strokeWidth: 0, fontSize: 20, textAlign };
    renderSceneObjects(ctx, [{ ...rect, kind: "text", text: "ab cd", h: 80, style }], new Map());
    const expected = [textAlign ?? "left", "top", buildCanvasFont(style)];
    assert.deepEqual(calls, [["ab", x, 4, ...expected], ["cd", x, 31, ...expected]]);
  }
});

test("box borders use screen pixels after rotation and knobs win at corners", () => {
  const view = { scale: 2, tx: 13, ty: -4 };
  for (const rotation of [0, Math.PI / 3]) {
    const box = { ...rect, h: 40, rotation };
    for (const [x, y, expected] of [
      [-30, -46, "n"], [30, 45, "s"], [-55, 20, "w"], [66, -20, "e"],
      [-55, -35, "nw"], [65, 45, "se"], [0, -64, "rotate"], [30, -48, null],
    ] as const) {
      const pt = { x: 93 + x * Math.cos(rotation) - y * Math.sin(rotation),
        y: 56 + x * Math.sin(rotation) + y * Math.cos(rotation) };
      assert.equal(hitTestHandle(box, pt, view), expected);
    }
  }
  assert.equal(hitTestHandle(line, { x: 93, y: -4 }, view), null);
});

test("resize cursors follow screen direction and preserve special handles", () => {
  assert.equal(getHandleCursor("e"), "ew-resize");
  assert.equal(getHandleCursor("n", Math.PI / 4), "nesw-resize");
  assert.equal(getHandleCursor("w", Math.PI / 4), "nwse-resize");
  assert.equal(getHandleCursor("e", Math.PI / 2), "ns-resize");
  assert.equal(getHandleCursor("se", -Math.PI / 4), "ew-resize");
  assert.equal(getHandleCursor("rotate"), "grab");
  assert.equal(getHandleCursor("p0"), "crosshair");
  assert.equal(getHandleCursor(null), "default");
});

const alignmentScene = { ...scene, width: 600, height: 400, objects: [rect] };
const moving = { ...rect, id: "moving", x: 13, y: 34, w: 20, h: 40 };

test("move snaps left and touching edges, merging spans after both offsets", () => {
  const sibling = { ...rect, id: "other", y: 100 };
  assert.deepEqual(computeMoveSnap({ ...alignmentScene, objects: [rect, sibling, moving] }, moving, 1), {
    dx: -3, dy: -4, guides: [
      { axis: "x", pos: 10, from: 10, to: 120 },
      { axis: "y", pos: 30, from: 10, to: 70 },
    ],
  });
  const centered = computeMoveSnap(alignmentScene, { ...moving, x: 28, y: 2 }, 1);
  assert.deepEqual([centered.dx, centered.dy], [2, -2]);
});

test("move snaps to canvas center, excludes self and respects zoom", () => {
  assert.deepEqual(computeMoveSnap(alignmentScene, { ...moving, x: 294, y: 177 }, 1), {
    dx: -4, dy: 3, guides: [
      { axis: "x", pos: 300, from: 0, to: 400 },
      { axis: "y", pos: 200, from: 0, to: 600 },
    ],
  });
  const empty = { dx: 0, dy: 0, guides: [] };
  assert.deepEqual(computeMoveSnap(alignmentScene, { ...rect }, 1), empty);
  assert.deepEqual(computeMoveSnap(alignmentScene, moving, 3), empty);
});

test("locked moves snap only along the drag axis but show exact guides on both axes", () => {
  assert.deepEqual(computeMoveSnap(alignmentScene, moving, 1, 6, { lockAxis: "x" }), {
    dx: -3, dy: 0, guides: [{ axis: "x", pos: 10, from: 10, to: 74 }],
  });
  assert.deepEqual(computeMoveSnap(alignmentScene, moving, 1, 6, { lockAxis: "y" }), {
    dx: 0, dy: -4, guides: [{ axis: "y", pos: 30, from: 10, to: 70 }],
  });
  const guides = [
    { axis: "x", pos: 10, from: 10, to: 70 },
    { axis: "y", pos: 30, from: 10, to: 70 },
  ];
  assert.deepEqual(computeMoveSnap(alignmentScene, { ...moving, y: 30 }, 1, 6, { lockAxis: "x" }),
    { dx: -3, dy: 0, guides });
  assert.deepEqual(computeMoveSnap(alignmentScene, { ...moving, x: 10 }, 1, 6, { lockAxis: "y" }),
    { dx: 0, dy: -4, guides });
});

test("resize snaps only dragged edges and keeps the opposite edges fixed", () => {
  const east = computeResizeSnap(alignmentScene, { ...moving, x: 47 }, "e", 1);
  assert.deepEqual(getObjectBounds(east.obj), { x: 47, y: 34, w: 23, h: 40 });
  assert.deepEqual(east.guides, [{ axis: "x", pos: 70, from: 10, to: 74 }]);
  const north = computeResizeSnap(alignmentScene, moving, "n", 1);
  assert.deepEqual(getObjectBounds(north.obj), { x: 13, y: 30, w: 20, h: 44 });
  assert.deepEqual(north.guides, [{ axis: "y", pos: 30, from: 10, to: 70 }]);
  const small = computeResizeSnap(alignmentScene, { ...moving, x: 12, w: 5 }, "w", 1);
  assert.equal(small.obj.w, 8);
  assert.equal(small.obj.x, 9);
  assert.deepEqual(small.guides, []);
  const rotated = { ...moving, rotation: 0.2 };
  assert.equal(computeResizeSnap(alignmentScene, rotated, "n", 1).obj, rotated);
  assert.deepEqual(computeResizeSnap(alignmentScene, moving, "rotate", 1), { obj: moving, guides: [] });
});

test("endpoint snap updates cloned points and bounds on both axes", () => {
  const arrow = { ...line, points: [{ x: 90, y: 5 }, { x: 68, y: 33 }] };
  const { obj, guides } = computeResizeSnap(alignmentScene, arrow, "p1", 1);
  assert.deepEqual((obj as ImageShapeObject).points, [{ x: 90, y: 5 }, { x: 70, y: 30 }]);
  assert.deepEqual(arrow.points[1], { x: 68, y: 33 });
  assert.deepEqual([obj.x, obj.y, obj.w, obj.h], [70, 5, 20, 25]);
  assert.deepEqual(guides, [
    { axis: "x", pos: 70, from: 5, to: 30 },
    { axis: "y", pos: 30, from: 10, to: 90 },
  ]);
});

test("guides use screen-space dashes and solid three-pixel ticks", () => {
  const calls: unknown[] = [];
  const ctx = {
    save() { calls.push("save"); }, restore() { calls.push("restore"); },
    beginPath() {}, stroke() {},
    setLineDash(dash: number[]) { calls.push(dash); },
    moveTo(x: number, y: number) { calls.push(["M", x, y]); },
    lineTo(x: number, y: number) { calls.push(["L", x, y]); },
  } as unknown as CanvasRenderingContext2D;
  renderAlignmentGuides(ctx, [
    { axis: "x", pos: 4, from: 1, to: 8 },
    { axis: "y", pos: 4, from: 1, to: 8 },
  ], { scale: 2, tx: 10, ty: 20 });
  assert.equal(ctx.lineWidth, 1);
  assert.equal(ctx.strokeStyle, "#ff3b30");
  assert.deepEqual(calls, [
    "save", [4, 3], ["M", 18.5, 22.5], ["L", 18.5, 36.5], [],
    ["M", 17, 22.5], ["L", 20, 22.5], ["M", 17, 36.5], ["L", 20, 36.5],
    [4, 3], ["M", 12.5, 28.5], ["L", 26.5, 28.5], [],
    ["M", 12.5, 27], ["L", 12.5, 30], ["M", 26.5, 27], ["L", 26.5, 30], "restore",
  ]);
});

test("PNG verifies standard CRCs, JSON, pristine bytes and every chunk including IEND", () => {
  const s = { ...scene, objects: [{ ...rect, id: "标记" }] };
  const output = writePngScene(png, png, s);
  assert.deepEqual(readPngScene(output), { scene: s, originalBytes: png });
  assert.deepEqual(stripPrivatePngChunks(output), png);
  for (const type of ["IHDR", "IDAT", "zSNs", "zSNb", "IEND"]) {
    const bad = output.slice();
    const offset = Buffer.from(output).indexOf(type);
    assert.ok(offset > 0);
    bad[offset + 4] ^= 1;
    assert.equal(readPngScene(bad), null);
    assert.throws(() => stripPrivatePngChunks(bad));
  }
  for (const n of [0, 8, 24, output.length - 1]) assert.equal(readPngScene(output.slice(0, n)), null);
  assert.equal(readPngScene(writePngScene(png, png, { ...scene, version: 2 } as any)), null);
  assert.equal(readPngScene(writePngScene(png, png, { ...scene, width: "1" } as any)), null);
  const jpeg = Uint8Array.of(255, 216, 255, 217);
  assert.deepEqual(readPngScene(writePngScene(png, jpeg, scene))?.originalBytes, jpeg);
});

test("20 edits strip both inputs without nesting or growth", () => {
  let output = writePngScene(png, png, scene);
  const size = output.length;
  for (let i = 0; i < 20; i++) {
    output = writePngScene(output, output, scene);
    assert.equal(output.length, size);
    assert.deepEqual(readPngScene(output)?.originalBytes, png);
  }
});

test("every catalog symbol and structure emits balanced MathML and resolved commands", () => {
  function check(latex: string) {
    const xml = latexToMathML(latex);
    assert.match(xml, /^<math xmlns="http:\/\/www.w3.org\/1998\/Math\/MathML"[^>]*><mrow>.+<\/mrow><\/math>$/s, latex);
    assert.doesNotMatch(xml, /\\|<mo>[a-zA-Z]+<\/mo>|&(?!amp;|lt;|gt;|quot;|apos;)/, latex);
    const stack: string[] = [];
    for (const [tag, close, name] of xml.matchAll(/<(\/?)(m\w+)\b[^>]*>/g)) {
      if (close) assert.equal(stack.pop(), name, latex);
      else if (!tag.endsWith("/>")) stack.push(name);
    }
    assert.deepEqual(stack, [], latex);
    return xml;
  }
  for (const group of MATH_SYMBOL_GROUPS) for (const { latex, glyph } of group.items) {
    const xml = check(latex);
    if (latex.startsWith("^")) assert.match(xml, /<msup>.*∘.*<\/msup>/);
    else assert.ok(xml.includes(glyph === "~" ? "∼" : glyph.replace("<", "&lt;").replace(">", "&gt;")), latex);
  }
  assert.equal(MATH_STRUCTURE_CATEGORIES.length, 10);
  for (const category of MATH_STRUCTURE_CATEGORIES) for (const { template } of category.items) {
    const xml = check(template.replaceAll("$1", "x").replaceAll("$2", "y"));
    if (template.includes("\\begin")) assert.match(xml, /<mtable\b/);
    if (template.includes("$2")) assert.match(xml, /<mi>y<\/mi>/);
  }
  assert.match(check("\\binom{a}{b}"), /<mfrac linethickness="0">/);
  assert.match(check("\\iiint_0^1\\implies\\iff\\setminus\\supset\\supseteq\\simeq\\varnothing\\lnot"), /∭.*⟹.*⟺.*∖.*⊃.*⊇.*≃.*∅.*¬/);
  assert.match(check("\\underbrace{x}_a\\overbrace{y}^b"), /⏟.*⏞/);
  assert.match(check("\\left\\lfloor x\\right\\rfloor\\lceil y\\rceil\\|"), /⌊.*⌋.*⌈.*⌉.*‖/);
  assert.match(check("\\ "), /<mspace/);
  for (const name of ["csc","sec","cot","arcsin","arccos","arctan","sinh","cosh","tanh","sup","inf","det"]) {
    assert.ok(check("\\" + name).includes("<mi>" + name + "</mi>"));
  }
});

test("MathML structures, symbols, matrices and safe text", () => {
  const cases = [
    ["\\frac{a}{b}", "mfrac"], ["x_i^2", "msubsup"], ["x^2", "msup"], ["x_i", "msub"],
    ["\\sqrt{x}", "msqrt"], ["\\sqrt[3]{x}", "mroot"], ["\\sum_{i=1}^n", "munderover"],
    ["\\int_0^1", "munderover"], ["\\lim_{x\\to0}", "munder"], ["\\prod^n", "mover"],
    ["\\hat{x}", "mover"], ["\\vec{F}", "mover"], ["\\underline{z}", "munder"],
  ];
  for (const [latex, tag] of cases) assert.ok(latexToMathML(latex).includes("<" + tag + ">"), latex);
  assert.match(latexToMathML("$\\alpha\\Gamma\\omega\\leq\\infty$"), /α.*Γ.*ω.*≤.*∞/);
  for (const env of ["pmatrix", "cases", "vmatrix", "bmatrix", "Bmatrix", "matrix", "aligned"]) {
    const xml = latexToMathML("\\begin{" + env + "}a&b\\\\c&d\\end{" + env + "}");
    assert.match(xml, /<mtable[^>]*><mtr><mtd>/);
    assert.equal(xml.match(/<mtd>/g)?.length, 4);
    assert.equal(xml.match(/<mtr>/g)?.length, 2);
  }
  assert.match(latexToMathML("\\text{&<>\"'}"), /&amp;&lt;&gt;&quot;&apos;/);
  const svg = decodeURIComponent(buildFormulaSvgDataUrl("x", 16, "url(https://bad)").url);
  assert.match(svg, /<foreignObject.*<math/);
  assert.doesNotMatch(svg, /https:\/\/bad/);
});

test("formula fallback uses a clean canvas and cache is clearable", async () => {
  const calls: string[] = [];
  const doc = { createElement: () => ({ getContext: () => ({
    measureText: () => ({ width: 20 }), fillText: (s: string) => calls.push(s),
  }) }) } as any;
  const render = () => rasterizeFormula(doc, "\\alpha^2", 20, "black");
  assert.equal(await render(), await render());
  clearFormulaCache();
  await render();
  assert.deepEqual(calls, ["α²", "α²"]);
});

test("history snapshots, cap, branching and reset", () => {
  const history = new SceneHistory(scene, 3);
  for (const width of [1, 2, 3]) history.push({ ...scene, width });
  assert.ok(history.undo() && history.undo());
  assert.equal(history.current.width, 1);
  assert.equal(history.canUndo, false);
  assert.ok(history.redo());
  assert.equal(history.current.width, 2);
  history.push(scene);
  assert.equal(history.canRedo, false);
  history.reset(scene);
  history.current.width++;
  assert.equal(scene.width, 100);
  assert.equal(history.canUndo, false);
});

test("simplification, inverse rotation, z-order and screen tolerance", () => {
  const points = [{x:0,y:0}, {x:1,y:.01}, {x:2,y:0}, {x:2,y:2}];
  assert.deepEqual(simplifyPoints(points, .1), [points[0], points[2], points[3]]);
  const rotated = { ...rect, rotation: Math.PI / 2 };
  const s = { ...scene, objects: [rotated, line] };
  assert.equal(hitTestObject(s, {x:40,y:40}, 0, 1), line);
  assert.equal(hitTestObject(s, {x:40,y:0}, 0, 1), rotated);
  assert.equal(hitTestObject(s, {x:65,y:20}, 0, 1), null);
  assert.equal(hitTestObject(s, {x:70,y:75}, 3, 1), line);
  assert.equal(hitTestObject(s, {x:70,y:75}, 3, 2), null);
});

test("small text and formula hits stay 24 screen pixels wide and respect stacking", () => {
  const formula = { ...rect, kind: "formula" as const, latex: "x", w: 4, h: 4 };
  const text = { ...formula, kind: "text" as const, text: "y", rotation: Math.PI / 2 };
  for (const scale of [0.5, 1, 2]) {
    const pt = { x: 12 + 11 / scale, y: 12 };
    assert.equal(hitTestObject({ ...scene, objects: [text, formula] }, pt, 0, scale), formula);
    assert.equal(hitTestObject({ ...scene, objects: [formula, text] }, pt, 0, scale), text);
    assert.equal(hitTestObject({ ...scene, objects: [formula, text] }, { x: 12, y: 12 + 13 / scale }, 0, scale), null);
  }
});

test("formula changes reuse only matching LaTeX until the exact size and color arrive", () => {
  const calls: unknown[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_, key) => key === "drawImage" || key === "fillText" ? (v: unknown) => calls.push(v) : () => {},
  });
  const obj = { ...rect, kind: "formula" as const, latex: "|x|", style: { ...rect.style, fontSize: 160, textColor: "red" } };
  const bitmap = () => ({ canvas: {} as HTMLCanvasElement, width: 20, height: 10 });
  const old = bitmap(), current = bitmap();
  const cache = new Map([["|x||8|blue", old], ["|x||y|8|red", bitmap()]]);
  renderSceneObjects(ctx, [obj], cache);
  cache.set("|x||160|red", current);
  cache.set("|x||26|green", bitmap());
  renderSceneObjects(ctx, [obj], cache);
  renderSceneObjects(ctx, [obj], new Map());
  assert.equal(calls.length, 3);
  assert.equal(calls[0], old.canvas);
  assert.equal(calls[1], current.canvas);
  assert.equal(calls[2], obj.latex);
});

test("screen handles, resizing, rotation, endpoint and move", () => {
  const view = { scale: 2, tx: 4, ty: 5 };
  assert.equal(hitTestHandle(rect, {x:144,y:65}, view), "se");
  assert.equal(hitTestHandle(rect, {x:84,y:1}, view), "rotate");
  assert.equal(hitTestHandle(line, {x:164,y:165}, view), "p1");
  const p = {x:100,y:35};
  assert.deepEqual(getObjectBounds(resizeObjectByHandle(rect,"se",p,false)), {x:10,y:10,w:90,h:25});
  const locked = resizeObjectByHandle(rect,"se",p,true);
  assert.equal(locked.w / locked.h, 3);
  const turned = resizeObjectByHandle(rect,"rotate",{x:70,y:20},false);
  assert.equal(turned.rotation, Math.PI / 2);
  assert.equal(hitTestHandle(turned, {x:128,y:45}, view), "rotate");
  const moved = resizeObjectByHandle(line, "p0", p, false) as ImageShapeObject;
  moveObject(moved, 1, 2);
  assert.deepEqual(moved.points, [{x:101,y:37}, {x:81,y:82}]);
  assert.equal(line.points![0].x, 0);
});

test("export writes metadata with either canvas encoder", async () => {
  for (const blob of [true, false]) {
    const doc = { createElement: () => ({
      getContext: () => ({ drawImage() {} }),
      toBlob: blob ? (cb: Function) => cb(new Blob([png])) : undefined,
      toDataURL: () => "data:image/png;base64," + Buffer.from(png).toString("base64"),
    }) } as any;
    const result = await exportSceneToPngBytes(doc, {} as any, cloneScene(scene), png);
    assert.deepEqual(readPngScene(result), { scene, originalBytes: png });
  }
});

async function editorFixture(t: import("node:test").TestContext, key = "OLD") {
  const note = { libraryID: 10, key: "NOTE", id: 2, isEditable: () => true };
  const imageSrc = "data:image/png;base64," + Buffer.from(png).toString("base64");
  const img = {
    localName: "img", closest: () => true, src: key ? "blob:preview" : imageSrc,
    getAttribute: (name: string) => name === "data-attachment-key" ? key : null,
  };
  const attrs = { width: 42, height: 31, annotation: { page: 3 }, alt: "a", title: "b", src: key ? null : imageSrc };
  let node = { type: { name: "image" }, attrs, marks: [] };
  const changes: any[] = [], imports: any[] = [], warnings: string[] = [], edits: ImageEditSession[] = [];
  const view = {
    state: {
      doc: { nodeAt: (pos: number) => pos === 5 ? node : null, descendants: (visit: Function) => visit(node, 5) },
      tr: { setNodeMarkup: (...args: any[]) => args },
    },
    posAtDOM: () => 5, nodeDOM: () => img,
    dispatch: (tr: any) => { changes.push(tr); },
  };
  const win = Object.assign(new EventTarget(), {
    document: { createElement: () => ({ setAttribute() {}, remove() {} }), head: { appendChild() {} }, querySelector: () => null },
    wrappedJSObject: { _currentEditorInstance: { _editorCore: { view } } },
    alert: (s: string) => warnings.push(s),
  });
  let inst = { _item: note, _iframeWindow: win, instanceID: "editor" };
  const host = { appendChild() {} };
  const editor = {
    parentElement: host, getCurrentInstance: () => inst, setAttribute() {}, remove() {},
    set item(value: typeof note) { inst = { ...inst, _item: value }; },
  };
  let erased = 0;
  const item = { parentItemID: 2, libraryID: 10, attachmentContentType: "image/png", getFilePathAsync: async () => "/original.png" };
  const zotero = {
    Items: { getByLibraryAndKey: (library: number, id: string) => library === 10 && id === "OLD" ? item : null },
    Attachments: { importEmbeddedImage: async (options: any) => {
      imports.push(options);
      return { key: "NEW", eraseTx: async () => erased++ };
    } },
  };
  const env = globalThis as any;
  const bridge = new EditorBridge();
  for (const [k, value] of Object.entries({
    Zotero: zotero, IOUtils: { read: async () => png },
    Components: { utils: { cloneInto: (obj: any) => structuredClone(obj) } },
  })) {
    const old = Object.getOwnPropertyDescriptor(env, k);
    env[k] = value;
    t.after(() => { if (old) Object.defineProperty(env, k, old); else delete env[k]; });
  }
  t.after(() => bridge.unmount());
  const mount = (noteItem = note, readOnly = false) => bridge.mountNote({
    doc: { createXULElement: () => editor } as any, hostEl: host as any, noteItem, readOnly,
    tabID: "tab", onEditImage: session => edits.push(session),
  });
  await mount();
  async function click() {
    const event = new Event("dblclick", { cancelable: true });
    Object.defineProperty(event, "target", { value: img });
    win.dispatchEvent(event);
    await new Promise(resolve => setImmediate(resolve));
    return event.defaultPrevented;
  }
  return { bridge, edits, click, changes, imports, warnings, mount, note, attrs, view, zotero, item, img,
    erased: () => erased, swap: () => { node = { ...node }; } };
}

test("double-click loads original attachment and replacement preserves image metadata", async t => {
  const f = await editorFixture(t);
  assert.ok(await f.click());
  const session = f.edits[0];
  assert.deepEqual(session.bytes, png);
  assert.equal(session.mime, "image/png");
  assert.ok((await f.bridge.replaceImage(session.token, png)).ok);
  assert.equal(f.imports[0].parentItemID, 2);
  assert.equal(f.imports[0].blob.type, "image/png");
  assert.equal(f.imports[0].saveOptions.notifierData.noteEditorID, "editor");
  assert.deepEqual(f.changes[0], [5, undefined, {
    ...f.attrs, attachmentKey: "NEW", src: null, tempSrc: null, originalSrc: null,
  }, []]);
  assert.equal((await f.bridge.replaceImage(session.token, png)).ok, false);
});

test("data URLs work without Zotero attachment API", async t => {
  const f = await editorFixture(t, "");
  Reflect.deleteProperty(f.zotero, "Attachments");
  await f.click();
  assert.deepEqual(f.edits[0].bytes, png);
  assert.ok((await f.bridge.replaceImage(f.edits[0].token, png)).ok);
  assert.equal(f.changes[0][2].src, f.img.src);
});

test("note switch and read-only mode block stale writes", async t => {
  const f = await editorFixture(t);
  await f.click();
  await f.mount({ ...f.note, id: 8, key: "OTHER" }, true);
  assert.equal(await f.click(), false);
  assert.equal((await f.bridge.replaceImage(f.edits[0].token, png)).ok, false);
  assert.equal(f.imports.length, 0);
});

test("dispatch failure or node replacement during import rolls back only the new attachment", async t => {
  const f = await editorFixture(t);
  await f.click();
  f.view.dispatch = () => { throw Error("dispatch"); };
  assert.equal((await f.bridge.replaceImage(f.edits[0].token, png)).ok, false);
  assert.equal(f.erased(), 1);
  f.view.dispatch = tr => f.changes.push(tr);
  const pending = f.bridge.replaceImage(f.edits[0].token, png);
  f.swap();
  assert.equal((await pending).ok, false);
  assert.equal(f.erased(), 2);
  assert.equal(f.changes.length, 0);
});

test("foreign attachments are rejected with a warning", async t => {
  const f = await editorFixture(t);
  f.item.parentItemID = 9;
  await f.click();
  assert.match(f.warnings[0], /附件/);
  assert.equal(f.edits.length, 0);
});

test("switching notes during import compensates the pending write", async t => {
  const f = await editorFixture(t);
  await f.click();
  const pending = f.bridge.replaceImage(f.edits[0].token, png);
  await f.mount({ ...f.note, id: 3, key: "NEXT" });
  assert.equal((await pending).ok, false);
  assert.equal(f.changes.length, 0);
  assert.equal(f.erased(), 1);
});

test("external images warn without fetching them", async t => {
  const f = await editorFixture(t, "");
  f.img.src = f.attrs.src = "https://example.org/example.png";
  await f.click();
  assert.match(f.warnings[0], /外部图片/);
  assert.equal(f.edits.length, 0);
});

test("measured SVG viewports leave room for tall and wide formulas at custom sizes", async () => {
  for (const latex of [
    "\\begin{bmatrix}a&b&c\\\\d&e&f\\\\g&h&i\\end{bmatrix}",
    "\\begin{cases}x&x>0\\\\y&x\\le 0\\end{cases}",
    "\\iiint_0^1 x\\,dx",
  ]) for (const size of [8, 37.5, 160]) {
    const px = size * 2;
    let removed = false, svg = "";
    const box = {
      style: {}, appendChild() {}, remove() { removed = true; },
      getBoundingClientRect: () => ({ width: 8 * px, height: 6 * px }),
    };
    const doc = {
      documentElement: { appendChild() {} }, importNode() {},
      defaultView: {
        DOMParser: class { parseFromString() { return { documentElement: {} }; } },
        Image: class { onload!: () => void; set src(url: string) { svg = decodeURIComponent(url); this.onload(); } },
      },
      createElementNS(_: string, name: string) {
        if (name === "div") return box;
        return { getContext: () => ({
          drawImage() {},
          getImageData(_x: number, _y: number, w: number, h: number) {
            const data = new Uint8ClampedArray(w * h * 4);
            data[(px * w + px) * 4 + 3] = 255;
            data[((7 * px - 1) * w + 9 * px - 1) * 4 + 3] = 255;
            return { data };
          },
        }) };
      },
    };
    const result = await rasterizeFormula(doc as any, latex, size, "black");
    assert.ok(removed && svg.includes('width="' + 10 * px + '" height="' + 8 * px + '"'));
    assert.deepEqual([result.width, result.height], [8 * px + 8, 6 * px + 8]);
  }
  clearFormulaCache();
});

test("formula rasterization trims actual ink and isolates blocked or empty SVG probes", async () => {
  for (const mode of ["ink", "blocked", "empty"]) {
    clearFormulaCache();
    let fallback = false;
    const canvases: any[] = [];
    const doc = {
      defaultView: { Image: class { onload!: () => void; set src(_: string) { this.onload(); } } },
      createElement() {
        const canvas = { getContext: () => ({
          drawImage() {},
          getImageData(_x: number, _y: number, w: number, h: number) {
            if (mode === "blocked") throw Error("Readback blocked");
            const data = new Uint8ClampedArray(w * h * 4);
            if (mode === "ink") {
              data[(w * 8 + 12) * 4 + 3] = 255;
              data[(w * 17 + 31) * 4 + 3] = 255;
            }
            return { data };
          },
          measureText: () => ({ width: 33 }),
          fillText() { fallback = true; },
        }) };
        canvases.push(canvas);
        return canvas;
      },
    };
    const rendered = await rasterizeFormula(doc as any, "x", 20, "#000", 2);
    assert.notEqual(rendered.canvas, canvases[0]);
    assert.equal(fallback, mode !== "ink");
    if (!fallback) assert.deepEqual([rendered.width, rendered.height], [28, 18]);
  }
  clearFormulaCache();
});

test("selection strokes the halo first and uses screen-space graphite circles", () => {
  const strokes: unknown[] = [], radii: number[] = [];
  const ctx = {
    save() {}, restore() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    stroke() { strokes.push([ctx.strokeStyle, ctx.lineWidth]); },
    fill() { assert.equal(ctx.fillStyle, "#ffffff"); },
    arc(_x: number, _y: number, radius: number) { radii.push(radius); },
  } as unknown as CanvasRenderingContext2D;
  const view = { scale: 3, tx: 0, ty: 0 };
  renderSelectionOverlay(ctx, rect, view);
  renderSelectionOverlay(ctx, line, view);
  assert.deepEqual(strokes.slice(0, 2), [["rgba(255, 255, 255, 0.85)", 2.5], ["#27272a", 1.25]]);
  assert.deepEqual(strokes.slice(2), Array(11).fill(["#27272a", 1.5]));
  assert.deepEqual(radii, [...Array(8).fill(4), 4.5, 4, 4]);
});

test("all shape paths, wrapped text, formula fit and selection handles render", () => {
  const calls: string[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get(target, key) {
      if (key === "measureText") return (s: string) => ({ width: s.length * 10 });
      return Reflect.get(target, key) ?? (() => calls.push(String(key)));
    },
  });
  const shapes: ImageShapeObject["shape"][] = [
    "line", "arrow", "double-arrow", "elbow-arrow", "rect", "round-rect", "ellipse", "triangle",
    "diamond", "highlight", "callout", "brace-left", "brace-right", "block-arrow", "freehand",
  ];
  const objects = shapes.map(shape => ({ ...rect, shape,
    points: shape === "freehand" ? [{x:1,y:1},{x:4,y:3},{x:9,y:6}] : undefined }));
  renderSceneObjects(ctx, [
    ...objects, { ...rect, kind:"text", text:"ab cd ef" }, { ...rect, kind:"formula", latex:"x" },
  ], new Map([["x|26|#1d1d1f", { canvas: {} as HTMLCanvasElement, width:100, height:30 }]]));
  renderSelectionOverlay(ctx, rect, { scale:2, tx:0, ty:0 });
  renderSelectionOverlay(ctx, line, { scale:2, tx:0, ty:0 });
  for (const method of ["quadraticCurveTo","bezierCurveTo","drawImage","arcTo","roundRect","ellipse"]) {
    assert.ok(calls.includes(method), method);
  }
  assert.equal(calls.filter(v => v === "fillText").length, 3);
  assert.equal(calls.filter(v => v === "arc").length, 11);
  assert.equal(calls.filter(v => v === "save").length, calls.filter(v => v === "restore").length);
});
