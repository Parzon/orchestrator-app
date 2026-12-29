// Small pieces of the page that several screens use.

/** A desktop with room beside the ring. The same words stand in home.css. */
export const isWide = () => matchMedia("(min-width: 1400px) and (min-height: 780px)").matches;

export function make(name, className, ...children) {
  const made = document.createElement(name);
  if (className) made.className = className;
  made.append(...children);
  return made;
}

/** What is meant for the eye, behind one line that says what it is. */
export function folded(blocks) {
  const count = (name) => blocks.reduce((sum, block) => sum + block.querySelectorAll(name).length, 0);
  const [rows, points] = [count("tr") - count("table"), count("li")];
  const title = rows > 0 ? `Table, ${rows} ${rows === 1 ? "row" : "rows"}` : points > 1 ? `List, ${points} points` : "Details";
  return make("details", "show", make("summary", "", title), make("div", "", ...blocks));
}
