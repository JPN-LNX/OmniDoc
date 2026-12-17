// Recherche insensible à la casse et aux accents (« deuxieme » trouve « Deuxième »).
// Chaque caractère est replié en un seul caractère, pour que les positions restent identiques.

const cache = new Map();

function foldChar(c) {
  let f = cache.get(c);
  if (f === undefined) {
    const stripped = c.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
    f = stripped.length === 1 ? stripped : c.toLowerCase().length === 1 ? c.toLowerCase() : c;
    cache.set(c, f);
  }
  return f;
}

/** Texte replié, de même longueur (en unités UTF-16) que l'original. */
export function fold(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // Moitiés de paires de substitution : laissées telles quelles.
    out += code >= 0xd800 && code <= 0xdfff ? text[i] : foldChar(text[i]);
  }
  return out;
}

/** Positions de toutes les occurrences de `query` dans `text` (au plus `limit`). */
export function findAll(text, query, limit = 10_000) {
  const needle = fold(query);
  if (!needle) return [];
  const haystack = fold(text);
  const result = [];
  let index = haystack.indexOf(needle);
  while (index !== -1 && result.length < limit) {
    result.push(index);
    index = haystack.indexOf(needle, index + needle.length);
  }
  return result;
}
