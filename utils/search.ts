/**
 * One search for every list.
 * - Ignores capitals and accents.
 * - Every word must match, in any order.
 * - Numbers match with or without spaces, dashes and dots: 19900501-00000-12345 and 1990050100000.
 * - Phone numbers match however they are written: 0755 123 456, 255755123456, +255-755-123-456.
 * - If nothing matches exactly, it looks for close spellings: "muhamed" finds "Mohamed".
 */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const joinDigits = (s: string) => s.replace(/(\d)[\s\-./()]+(?=\d)/g, '$1');

/** Prepares the text of one row once, so typing stays fast on long lists. */
export const prepare = (text: string) => { const t = fold(text || ''); const j = joinDigits(t); return j === t ? t : `${t} ${j}`; };

const phoneForms = (w: string) => {
  const d = w.replace(/^\+/, '');
  if (!/^\d{3,}$/.test(d)) return [w];
  if (d.startsWith('255') && d.length > 3) return [d, `0${d.slice(3)}`, d.slice(3)];
  if (d.startsWith('0')) return [d, `255${d.slice(1)}`];
  return [d];
};
const words = (q: string) => joinDigits(fold(q)).split(/\s+/).filter(Boolean);

export function matcher(query: string) {
  const ws = words(query).map(phoneForms);
  return ws.length ? (hay: string) => ws.every(forms => forms.some(f => hay.includes(f))) : null;
}

/** How many letters differ, giving up after `max`. A swap of two neighbours counts once. */
function distance(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], prev2[j - 2] + 1);
      best = Math.min(best, row[j]);
    }
    if (best > max) return max + 1;
    prev2 = prev; prev = row;
  }
  return prev[b.length];
}
export function closeMatcher(query: string) {
  const ws = words(query);
  if (!ws.some(w => w.length >= 4 && !/\d/.test(w))) return null;
  return (hay: string) => {
    const tokens = hay.split(/[^a-z0-9]+/);
    return ws.every(w => {
      if (hay.includes(w)) return true;
      if (w.length < 4 || /\d/.test(w)) return false;
      const max = w.length >= 7 ? 2 : 1;
      // Compare with the start of longer words too, so a half-typed name still counts.
      return tokens.some(t => t.length >= 3 && (distance(w, t, max) <= max || (t.length > w.length && t[0] === w[0] && distance(w, t.slice(0, w.length), 1) <= 1)));
    });
  };
}

/** Higher is better. Names that start with the words come first. */
export function rank(query: string, title: string) {
  const t = fold(title), q = fold(query).trim();
  if (t === q) return 4;
  if (t.startsWith(q)) return 3;
  const first = words(query)[0] || '';
  return t.split(/\s+/).some(x => x.startsWith(first)) ? 2 : t.includes(first) ? 1 : 0;
}
