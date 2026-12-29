// The little Markdown that agents send to be looked at, as elements. Text goes in as text, never as HTML, and links
// only to the web: what an agent returns may come from outside.

const INLINE = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

function element(document, name, ...children) {
  const made = document.createElement(name);
  made.append(...children);
  return made;
}

/** One line with `code`, **bold**, *italic* and [links](https://...). */
export function inline(document, text) {
  const parts = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    parts.push(text.slice(from, match.index));
    from = match.index + match[0].length;
    if (match[1]) parts.push(element(document, "code", match[1]));
    else if (match[2]) parts.push(element(document, "strong", match[2]));
    else if (match[3]) parts.push(element(document, "em", match[3]));
    else {
      const link = element(document, "a", match[4]);
      Object.assign(link, { href: match[5], target: "_blank", rel: "noreferrer noopener" });
      parts.push(link);
    }
  }
  return [...parts, text.slice(from)].filter((part) => part !== "");
}

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
const isRule = (line) => /^\s*\|?\s*:?-{2,}/.test(line ?? "") && line.includes("-");
const KINDS = [["pre", /^```/], ["h3", /^#{1,6}\s+/], ["ul", /^\s*[-*+]\s+/], ["ol", /^\s*\d+[.)]\s+/]];
const kindOf = (line) => KINDS.find(([, pattern]) => pattern.test(line)) ?? ["p", null];

/** Headings, lists, tables, code and paragraphs. */
export function markdown(document, text) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks = [];
  while (lines.length) {
    const [kind, pattern] = kindOf(lines[0]);
    if (!lines[0].trim()) lines.shift();
    else if (kind === "pre") blocks.push(code(document, lines));
    else if (kind === "h3") blocks.push(element(document, "h3", ...inline(document, lines.shift().replace(pattern, ""))));
    else if (pattern) blocks.push(list(document, lines, kind, pattern));
    else if (lines[0].includes("|") && isRule(lines[1])) blocks.push(table(document, lines));
    else blocks.push(paragraph(document, lines));
  }
  return blocks;
}

function code(document, lines) {
  lines.shift();
  const end = lines.findIndex((line) => line.startsWith("```"));
  const inside = lines.splice(0, end < 0 ? lines.length : end);
  lines.shift();
  return element(document, "pre", inside.join("\n"));
}

function list(document, lines, kind, pattern) {
  const items = [];
  while (lines.length && pattern.test(lines[0])) items.push(element(document, "li", ...inline(document, lines.shift().replace(pattern, ""))));
  return element(document, kind, ...items);
}

function table(document, lines) {
  const row = (line, name) => element(document, "tr", ...cells(line).map((cell) => element(document, name, ...inline(document, cell))));
  const rows = [row(lines.shift(), "th")];
  lines.shift();
  while (lines.length && lines[0].includes("|")) rows.push(row(lines.shift(), "td"));
  const wide = element(document, "div", element(document, "table", ...rows));
  wide.className = "wide";
  return wide;
}

function paragraph(document, lines) {
  const text = [lines.shift()];
  while (lines.length && lines[0].trim() && kindOf(lines[0])[0] === "p") text.push(lines.shift());
  return element(document, "p", ...inline(document, text.join(" ")));
}
