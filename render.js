function renderMath(value, target, options) {
  // In a one-line formula TeX treats a bare % and the rest as a comment.
  // Fall back to visible source instead of displaying a different quantity.
  if (!value.includes("\n") && /(?:^|[^\\])(?:\\\\)*%/.test(value)) throw Error("公式中的百分号请写成 \\%.");
  if (!katex.__renderToDomTree) return katex.render(value, target, options);
  const tree = katex.__renderToDomTree(value, options);
  const stack = [tree];
  let widths = false;
  while (stack.length) {
    const part = stack.pop(), attrs = part.attributes;
    if (attrs?.viewBox && /^\d+(?:\.\d+)?em$/.test(attrs.width) && attrs.style === "width:" + attrs.width) {
      delete attrs.style;
      attrs["data-math-width"] = attrs.width;
      widths = true;
    }
    if (part.children) for (const child of part.children) stack.push(child);
  }
  const fragment = tree.toNode();
  if (widths) for (const svg of fragment.querySelectorAll("svg[data-math-width]")) {
    svg.style.width = svg.getAttribute("data-math-width");
    svg.removeAttribute("data-math-width");
  }
  target.replaceChildren(fragment);
}

function missingArgument(latex) {
  if (!/\{\s*\}/.test(latex)) return false;
  const empty = arg => arg?.type === "ordgroup" && !arg.body.length;
  const pending = katex.__parse(latex, {trust: false, maxExpand: 500, maxSize: 20});
  while (pending.length) {
    const part = pending.pop();
    if (Array.isArray(part)) { pending.push(...part); continue; }
    if (!part || typeof part !== "object") continue;
    if (empty(part.numer) || empty(part.denom) || empty(part.sup) || empty(part.sub) ||
        part.type === "accent" && empty(part.base) ||
        ["sqrt", "overline", "underline"].includes(part.type) && empty(part.body)) return true;
    for (const key of ["body", "base", "numer", "denom", "sup", "sub", "index"])
      if (part[key]) pending.push(part[key]);
  }
  return false;
}
// The server preview takes fragments. Keep the local preview on raw text and math only.
function localMath(value, validate = false) {
  const root = node("div", null, "parts");
  function appendText(text) {
    // In math, [f(x)+1](x-2) is multiplication, not a Markdown link.
    if (validate && /!?\[[^\]\n]*\]\s*\(|<a(?=[\s/>])[^<>]*>/i.test(text)) throw Error();
    root.append(document.createTextNode(text));
  }
  let start = 0, i = 0;
  while (i < value.length) {
    const pair = value.slice(i, i + 2);
    const close = {"\\(": "\\)", "\\[": "\\]", "$$": "$$"}[pair] || (value[i] === "$" ? "$" : "");
    if (!close) {
      if (validate && value[i] === "\\" && value[i + 1] !== "$") throw Error();
      i += value[i] === "\\" ? 2 : 1;
      continue;
    }
    if (start < i) appendText(value.slice(start, i));
    const from = i + close.length, displayMode = close === "$$" || close === "\\]";
    let end = from;
    while (end < value.length && !value.startsWith(close, end)) end += value[end] === "\\" ? 2 : 1;
    const box = node("span", null, displayMode ? "formula-display" : "formula");
    const latex = value.slice(from, end);
    if (validate) {
      if (close[0] !== "$" || !latex.trim() || end >= value.length || missingArgument(latex)) throw Error();
      // A single JSON backslash in e.g. \neq becomes a real newline.
      // Only accept display line breaks at explicit alignment boundaries.
      if (latex.includes("\n") && (!displayMode || latex.trim()
          .replace(/(\\begin\{(?:aligned|cases|gathered)\}|\\\\)[ ]*\n/g, "$1")
          .replace(/\n[ ]*(?=\\end\{(?:aligned|cases|gathered)\})/g, "").includes("\n"))) throw Error();
    }
    try {
      if (end >= value.length) throw new Error();
      renderMath(latex, box, {displayMode, trust: false, throwOnError: true, strict: "ignore",
        ...(validate ? {maxExpand: 500, maxSize: 20} : {})});
    } catch {
      if (validate) throw Error();
      box.textContent = value.slice(i, end + close.length);
      box.classList.add("formula-error");
    }
    root.append(box);
    start = i = end + close.length;
  }
  if (start < value.length) appendText(value.slice(start));
  return root;
}
