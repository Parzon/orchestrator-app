// Where each agent stands round the globe. Pure. The names bend round it in two arcs and are never tilted; every
// agent keeps its place, so that a thumb learns it. Every day stands on the right, Making things on the left, The
// server at the bottom of both.

const SIDES = { "every-day": "right", making: "left" };
const GROUP_GAP = 0.35;                      // of a row, between two groups

/** The crew in two columns, from top to bottom. The server and groups we do not know fill the shorter side. */
export function sidesOf(crew) {
  const sides = { right: [], left: [] };
  for (const one of crew) if (SIDES[one.group]) sides[SIDES[one.group]].push(one);
  const rest = crew.filter((one) => !SIDES[one.group]);
  for (const one of rest) (sides.right.length <= sides.left.length ? sides.right : sides.left).push(one);
  return sides;
}

/**
 * Places for the crew in a field of `width` and `height` round its middle.
 * `ring` is the radius of the scale; `spread` how far the names stand from the middle at its height.
 * Each: { one, side, x, y, from: [x, y] } with x, y where the name begins and `from` the foot of its ray on the scale.
 */
export function placesOf(crew, { width, height, ring, spread, mostRow = 46 }) {
  const sides = sidesOf(crew);
  const units = (column) => column.reduce((sum, one, i) => sum + 1 + (i && one.group !== column[i - 1].group ? GROUP_GAP : 0), 0);
  const row = Math.min(mostRow, height / Math.max(1, units(sides.right), units(sides.left)));
  return Object.entries(sides).flatMap(([side, column]) => {
    const sign = side === "right" ? 1 : -1;
    const bend = Math.max(1, (units(column) * row) / 2 + row * 0.75);
    let at = -(units(column) * row) / 2 + row / 2;
    return column.map((one, i) => {
      if (i) at += row * (one.group === column[i - 1].group ? 1 : 1 + GROUP_GAP);
      const out = spread * Math.sqrt(1 - (at / bend) ** 2);
      const angle = Math.atan2(at, out);
      const [cx, cy] = [width / 2, height / 2];
      return { one, side, row, x: cx + sign * out, y: cy + at, from: [cx + sign * Math.cos(angle) * ring, cy + Math.sin(angle) * ring] };
    });
  });
}

/** The agent under a finger: the nearest name on that side, or null in the globe and far outside. */
export function nearest(places, x, y, { width, height, ring }) {
  if (Math.hypot(x - width / 2, y - height / 2) < ring) return null;
  const side = x > width / 2 ? "right" : "left";
  const column = places.filter((place) => place.side === side);
  const best = column.reduce((found, place) => (!found || Math.abs(place.y - y) < Math.abs(found.y - y) ? place : found), null);
  return best && Math.abs(best.y - y) <= best.row ? best : null;
}
