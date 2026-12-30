// Which warnings are serious, and which component or strap each one is about. Pure.
// A warning reads "WHO: what", WHO being a label such as "chamber 1", "headpost 1 strap 2 hole 1" or two of them joined by "and".
export const severe = (w) => /^cannot|cuts|too sharply|overlap|runs into|not joined|cannot be built|no room|in the way|no straight driver|no screws hold/i.test(w);

/** Is a warning about this component (its straps included) or strap? */
export function about(label, w) {
  const who = ` ${w.split(':')[0]} `.replace(/ and /g, ' | ');
  return who.includes(` ${label} `) && who.split('|').some((x) => x.trim() === label || x.trim().startsWith(`${label} `));
}
/** Numbers of serious and other warnings, of everything or of one label. */
export function tally(ws, label = null) {
  const mine = label ? ws.filter((w) => about(label, w)) : ws, bad = mine.filter(severe).length;
  return { bad, warn: mine.length - bad };
}
