// Markdown et pages HTML → HTML affichable (le nettoyage est fait par html-viewer.js).

import { marked } from "../vendor/marked/marked.js";

export function markdownToHtml(text) {
  return marked.parse(text, { gfm: true, breaks: false, async: false });
}

/** Sépare une page HTML en { html, css } : contenu du body et feuilles de style internes. */
export function htmlPage(text) {
  const doc = new DOMParser().parseFromString(text, "text/html");
  const css = [...doc.querySelectorAll("style")].map((s) => s.textContent).join("\n");
  doc.querySelectorAll("style, script, link, meta, base").forEach((el) => el.remove());
  const title = doc.title?.trim() || "";
  return { html: doc.body ? doc.body.innerHTML : "", css, title };
}
