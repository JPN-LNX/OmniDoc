// Affichage d'un document converti en HTML (Word, LibreOffice, RTF, Markdown, page web).
// Le contenu est nettoyé (DOMPurify : ni scripts, ni formulaires) puis placé dans un
// « shadow DOM », pour que ses styles n'affectent pas l'interface d'OmniDoc.

import DOMPurify from "./vendor/dompurify/purify.es.js";
import { fold } from "./search.js";

const BASE_CSS = `
:host {
  display: block;
  font-size: calc(16px * var(--doc-scale, 1));
  line-height: 1.5;
  color: #1b1d21;
  font-family: Carlito, Calibri, "Liberation Sans", system-ui, "Roboto", sans-serif;
  overflow-wrap: anywhere;
}
.omnidoc-body > :first-child { margin-top: 0; }
p { margin: 0 0 .6em; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1em 0 .5em; }
h1 { font-size: 1.6em; } h2 { font-size: 1.35em; } h3 { font-size: 1.17em; } h4 { font-size: 1.05em; }
ul, ol { padding-left: 1.6em; margin: 0 0 .6em; }
img, svg, video { max-width: 100%; height: auto; }
table { border-collapse: collapse; margin: .4em 0 1em; max-width: 100%; display: block; overflow-x: auto; }
td, th { border: 1px solid #c8ccd3; padding: 4px 6px; vertical-align: top; }
td > p:last-child, th > p:last-child { margin-bottom: 0; }
pre, code { font-family: ui-monospace, "Roboto Mono", monospace; font-size: .9em; }
pre { white-space: pre-wrap; background: #f4f5f7; padding: 10px 12px; border-radius: 6px; }
blockquote { margin: 0 0 .6em; padding-left: 1em; border-left: 3px solid #c8ccd3; color: #4a505b; }
a { color: #1f4e8c; }
hr { border: none; border-top: 1px solid #c8ccd3; margin: 1.2em 0; }
sup, sub { line-height: 0; }
.omnidoc-notice {
  margin: 0 0 1em; padding: 8px 10px; border-radius: 8px;
  background: #eef2f8; color: #4a505b; font-size: .85em;
}
.omnidoc-footnotes { margin-top: 1.5em; padding-top: .5em; border-top: 1px solid #c8ccd3; font-size: .85em; }
mark.omnidoc-hit { background: #ffe08a; color: inherit; border-radius: 2px; }
mark.omnidoc-hit.current { background: #f2a93b; }
`;

const PURIFY_OPTIONS = {
  FORCE_BODY: true,
  FORBID_TAGS: ["form", "input", "button", "textarea", "select", "option", "iframe", "frame", "frameset",
    "object", "embed", "link", "meta", "base", "script", "noscript", "template", "dialog"],
  FORBID_ATTR: ["srcset", "ping", "formaction", "action", "background"],
  ALLOW_DATA_ATTR: false,
};

/** Nettoie du HTML venu d'un document. */
export function sanitize(html) {
  return DOMPurify.sanitize(html, PURIFY_OPTIONS);
}

/** Nettoie du CSS venu d'un document (aucun chargement externe, pas d'@import). */
export function sanitizeCss(css) {
  return css
    .replace(/@import[^;]*;?/gi, "")
    .replace(/url\(\s*(['"]?)(?!data:)[^)]*\1\s*\)/gi, "none")
    .replace(/:host|::?slotted/gi, "_");
}

/**
 * Affiche le HTML (déjà nettoyé ou non : il est nettoyé ici) et renvoie l'objet lecteur.
 * options.css : styles propres au document ; options.notice : bandeau d'information.
 */
export function openHtml(html, ui, { css = "", notice = "" } = {}) {
  const container = document.getElementById("docContainer");
  const host = document.getElementById("docHost");
  container.hidden = false;
  container.scrollTop = 0;

  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  root.innerHTML = "";
  const style = document.createElement("style");
  style.textContent = BASE_CSS + "\n" + sanitizeCss(css);
  const body = document.createElement("div");
  body.className = "omnidoc-body";
  if (notice) {
    const n = document.createElement("div");
    n.className = "omnidoc-notice";
    n.textContent = notice;
    body.append(n);
  }
  const content = document.createElement("div");
  content.innerHTML = sanitize(html);
  // Images externes : jamais chargées (pas d'accès internet) ; on les retire pour éviter les icônes cassées.
  content.querySelectorAll("img").forEach((img) => {
    if (!/^data:image\//i.test(img.getAttribute("src") || "")) img.remove();
  });
  body.append(content);
  root.append(style, body);

  // Les liens internes (#ancre) défilent dans le document ; les autres partent au navigateur.
  root.addEventListener("click", (e) => {
    const link = e.target.closest?.("a[href]");
    if (!link) return;
    const href = link.getAttribute("href");
    if (href.startsWith("#")) {
      e.preventDefault();
      const id = decodeURIComponent(href.slice(1));
      const target = root.getElementById?.(id) ?? root.querySelector(`[name="${CSS.escape(id)}"]`);
      target?.scrollIntoView({ block: "start" });
    }
  });

  // Zoom par pincement (taille du texte).
  let pinchStart = 0;
  let scaleStart = 1;
  let scale = 1;
  const distance = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  container.ontouchstart = (e) => {
    if (e.touches.length === 2) {
      pinchStart = distance(e.touches);
      scaleStart = scale;
    }
  };
  container.addEventListener("touchmove", (e) => {
    if (e.touches.length === 2 && pinchStart) {
      e.preventDefault();
      scale = Math.min(3, Math.max(0.6, scaleStart * distance(e.touches) / pinchStart));
      host.style.setProperty("--doc-scale", scale.toFixed(2));
    }
  }, { passive: false });
  container.ontouchend = (e) => {
    if (e.touches.length < 2) pinchStart = 0;
  };
  host.style.setProperty("--doc-scale", "1");

  // ----- Recherche -----
  let marks = [];
  let current = -1;

  function clearMarks() {
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    }
    marks = [];
    current = -1;
  }

  function select(index) {
    if (!marks.length) return;
    if (current >= 0) marks[current].classList.remove("current");
    current = (index + marks.length) % marks.length;
    marks[current].classList.add("current");
    marks[current].scrollIntoView({ block: "center", inline: "nearest" });
    ui.setSearchCount(current + 1, marks.length);
  }

  function search(query) {
    clearMarks();
    if (!query) {
      ui.setSearchCount(0, 0, true);
      return;
    }
    const needle = fold(query);
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.parentElement?.closest("style")) continue;
      nodes.push(n);
    }
    for (const node of nodes) {
      const folded = fold(node.data);
      const hits = [];
      let i = folded.indexOf(needle);
      while (i !== -1) {
        hits.push(i);
        i = folded.indexOf(needle, i + needle.length);
      }
      // De la fin vers le début, pour garder les positions valables.
      const created = [];
      for (let k = hits.length - 1; k >= 0; k--) {
        const start = hits[k];
        const after = node.splitText(start);
        after.splitText(needle.length);
        const mark = document.createElement("mark");
        mark.className = "omnidoc-hit";
        after.parentNode.replaceChild(mark, after);
        mark.append(after);
        created.unshift(mark);
      }
      marks.push(...created);
      if (marks.length > 10_000) break;
    }
    if (marks.length) select(0);
    else ui.setSearchCount(0, 0);
  }

  const words = (content.textContent.match(/\S+/g) || []).length;

  return {
    search,
    next() { select(current + 1); },
    previous() { select(current - 1); },
    clear() { search(""); },
    info() { return [["Mots", words.toLocaleString("fr-FR")]]; },
  };
}
