// Word .docx → HTML, avec Mammoth.js (titres, listes, tableaux, gras/italique, images, notes).

import { getMammoth } from "./scripts.js";

const STYLE_MAP = [
  "p[style-name='Title'] => h1.title:fresh",
  "p[style-name='Titre'] => h1.title:fresh",
  "p[style-name='Subtitle'] => h2.subtitle:fresh",
  "p[style-name='Sous-titre'] => h2.subtitle:fresh",
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='Citation'] => blockquote:fresh",
  "r[style-name='Strong'] => strong",
  "u => u",
  "strike => s",
];

export async function docxToHtml(bytes) {
  const mammoth = await getMammoth();
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const result = await mammoth.convertToHtml(
    { arrayBuffer: buffer },
    { styleMap: STYLE_MAP, includeDefaultStyleMap: true, ignoreEmptyParagraphs: false }
  );
  return result.value;
}
