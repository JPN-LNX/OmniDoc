// LibreOffice Writer .odt → HTML.
// Lit content.xml et styles.xml dans l'archive, et traduit paragraphes, titres, styles
// de caractères, listes, tableaux, liens, images et notes de bas de page.

import { getJSZip, escapeHtml, bytesToBase64, imageMime } from "./scripts.js";

const NS = {
  office: "urn:oasis:names:tc:opendocument:xmlns:office:1.0",
  style: "urn:oasis:names:tc:opendocument:xmlns:style:1.0",
  text: "urn:oasis:names:tc:opendocument:xmlns:text:1.0",
  table: "urn:oasis:names:tc:opendocument:xmlns:table:1.0",
  draw: "urn:oasis:names:tc:opendocument:xmlns:drawing:1.0",
  fo: "urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0",
  xlink: "http://www.w3.org/1999/xlink",
};

const attr = (el, ns, name) => el.getAttributeNS(NS[ns], name);

function length(value) {
  // Longueurs ODF (cm, mm, in, pt) → em approximatifs, pour suivre le zoom.
  const m = /^(-?[\d.]+)(cm|mm|in|pt|px)?$/.exec(value || "");
  if (!m) return null;
  const n = parseFloat(m[1]);
  const pt = { cm: 28.35, mm: 2.835, in: 72, pt: 1, px: 0.75 }[m[2] || "pt"] * n;
  return `${(pt / 12).toFixed(2)}em`;
}

function cssFromStyle(styleEl) {
  const rules = [];
  const text = styleEl.getElementsByTagNameNS(NS.style, "text-properties")[0];
  if (text) {
    if (attr(text, "fo", "font-weight") === "bold") rules.push("font-weight:bold");
    if (attr(text, "fo", "font-style") === "italic") rules.push("font-style:italic");
    const decorations = [];
    const under = attr(text, "style", "text-underline-style");
    if (under && under !== "none") decorations.push("underline");
    const strike = attr(text, "style", "text-line-through-style");
    if (strike && strike !== "none") decorations.push("line-through");
    if (decorations.length) rules.push(`text-decoration:${decorations.join(" ")}`);
    const color = attr(text, "fo", "color");
    if (color && /^#[0-9a-f]{6}$/i.test(color)) rules.push(`color:${color}`);
    const bg = attr(text, "fo", "background-color");
    if (bg && /^#[0-9a-f]{6}$/i.test(bg)) rules.push(`background-color:${bg}`);
    const size = attr(text, "fo", "font-size");
    if (size?.endsWith("pt")) rules.push(`font-size:${(parseFloat(size) / 12).toFixed(2)}em`);
    else if (size?.endsWith("%")) rules.push(`font-size:${size}`);
    const position = attr(text, "style", "text-position");
    if (position?.startsWith("super")) rules.push("vertical-align:super;font-size:.75em");
    else if (position?.startsWith("sub")) rules.push("vertical-align:sub;font-size:.75em");
  }
  const para = styleEl.getElementsByTagNameNS(NS.style, "paragraph-properties")[0];
  if (para) {
    const align = attr(para, "fo", "text-align");
    const map = { start: "left", left: "left", end: "right", right: "right", center: "center", justify: "justify" };
    if (map[align]) rules.push(`text-align:${map[align]}`);
    const indent = length(attr(para, "fo", "margin-left"));
    if (indent && parseFloat(indent) > 0) rules.push(`margin-left:${indent}`);
  }
  const cell = styleEl.getElementsByTagNameNS(NS.style, "table-cell-properties")[0];
  if (cell) {
    const bg = attr(cell, "fo", "background-color");
    if (bg && /^#[0-9a-f]{6}$/i.test(bg)) rules.push(`background-color:${bg}`);
  }
  return rules;
}

class Styles {
  constructor(docs) {
    this.styles = new Map();
    this.orderedLists = new Set();
    for (const doc of docs) {
      if (!doc) continue;
      for (const el of doc.getElementsByTagNameNS(NS.style, "style")) {
        this.styles.set(attr(el, "style", "name"), {
          parent: attr(el, "style", "parent-style-name"),
          display: attr(el, "style", "display-name") || attr(el, "style", "name") || "",
          rules: cssFromStyle(el),
        });
      }
      for (const list of doc.getElementsByTagNameNS(NS.text, "list-style")) {
        const first = list.firstElementChild;
        if (first?.localName === "list-level-style-number") {
          this.orderedLists.add(attr(list, "style", "name"));
        }
      }
    }
  }

  css(name) {
    const chain = [];
    for (let s = this.styles.get(name), depth = 0; s && depth < 10; s = this.styles.get(s.parent), depth++) {
      chain.unshift(...s.rules);
    }
    return chain.length ? ` style="${escapeHtml(chain.join(";"))}"` : "";
  }

  names(name) {
    const out = [];
    for (let s = this.styles.get(name), depth = 0; s && depth < 10; s = this.styles.get(s.parent), depth++) {
      out.push(s.display);
    }
    return out.join("|");
  }
}

export async function odtToHtml(bytes) {
  const JSZip = await getJSZip();
  const zip = await JSZip.loadAsync(bytes);
  const contentFile = zip.file("content.xml");
  if (!contentFile) throw new Error("content.xml manquant");
  const parser = new DOMParser();
  const content = parser.parseFromString(await contentFile.async("string"), "application/xml");
  const stylesFile = zip.file("styles.xml");
  const stylesDoc = stylesFile ? parser.parseFromString(await stylesFile.async("string"), "application/xml") : null;
  const styles = new Styles([stylesDoc, content]);

  // Images intégrées → adresses data: (aucun accès externe).
  const images = new Map();
  for (const img of content.getElementsByTagNameNS(NS.draw, "image")) {
    const href = attr(img, "xlink", "href");
    const mime = href && imageMime(href);
    const file = href && mime && zip.file(href.replace(/^\.\//, ""));
    if (file && !images.has(href)) {
      images.set(href, `data:${mime};base64,${bytesToBase64(await file.async("uint8array"))}`);
    }
  }

  const footnotes = [];

  function children(node, listOrdered) {
    let out = "";
    for (const child of node.childNodes) out += convert(child, listOrdered);
    return out;
  }

  function convert(node, listOrdered = false) {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.data);
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const ns = node.namespaceURI;
    const name = node.localName;

    if (ns === NS.text) {
      switch (name) {
        case "p": {
          const styleName = attr(node, "text", "style-name");
          const inner = children(node);
          const kind = styles.names(styleName);
          if (/(^|\|)(Title|Titre)(\||$)/.test(kind)) return `<h1${styles.css(styleName)}>${inner}</h1>`;
          if (/(^|\|)(Subtitle|Sous-titre)(\||$)/.test(kind)) return `<h2${styles.css(styleName)}>${inner}</h2>`;
          return `<p${styles.css(styleName)}>${inner || "&nbsp;"}</p>`;
        }
        case "h": {
          const level = Math.min(6, Math.max(1, parseInt(attr(node, "text", "outline-level") || "1", 10)));
          return `<h${level}${styles.css(attr(node, "text", "style-name"))}>${children(node)}</h${level}>`;
        }
        case "span":
          return `<span${styles.css(attr(node, "text", "style-name"))}>${children(node)}</span>`;
        case "a": {
          const href = attr(node, "xlink", "href") || "";
          return `<a href="${escapeHtml(href)}">${children(node)}</a>`;
        }
        case "s": {
          const count = Math.min(200, parseInt(attr(node, "text", "c") || "1", 10));
          return "&nbsp;".repeat(count);
        }
        case "tab":
          return "&nbsp;&nbsp;&nbsp;&nbsp;";
        case "line-break":
          return "<br>";
        case "list": {
          const styleName = attr(node, "text", "style-name");
          const ordered = styleName ? styles.orderedLists.has(styleName) : listOrdered;
          const tag = ordered ? "ol" : "ul";
          return `<${tag}>${children(node, ordered)}</${tag}>`;
        }
        case "list-item":
        case "list-header":
          return `<li>${children(node, listOrdered)}</li>`;
        case "note": {
          const citation = node.getElementsByTagNameNS(NS.text, "note-citation")[0]?.textContent || String(footnotes.length + 1);
          const body = node.getElementsByTagNameNS(NS.text, "note-body")[0];
          footnotes.push(`<div><sup>${escapeHtml(citation)}</sup> ${body ? children(body) : ""}</div>`);
          return `<sup>${escapeHtml(citation)}</sup>`;
        }
        case "table-of-content-source":
        case "tracked-changes":
        case "sequence-decls":
        case "variable-decls":
        case "user-field-decls":
        case "soft-page-break":
        case "bookmark":
        case "bookmark-start":
        case "bookmark-end":
        case "reference-mark-start":
        case "reference-mark-end":
          return "";
        default:
          return children(node, listOrdered);
      }
    }

    if (ns === NS.table) {
      switch (name) {
        case "table":
          return `<table><tbody>${children(node)}</tbody></table>`;
        case "table-row": {
          const repeat = Math.min(50, parseInt(attr(node, "table", "number-rows-repeated") || "1", 10));
          return `<tr>${children(node)}</tr>`.repeat(repeat);
        }
        case "table-cell": {
          const span = [];
          const cols = attr(node, "table", "number-columns-spanned");
          const rows = attr(node, "table", "number-rows-spanned");
          if (cols && cols !== "1") span.push(` colspan="${parseInt(cols, 10)}"`);
          if (rows && rows !== "1") span.push(` rowspan="${parseInt(rows, 10)}"`);
          const cell = `<td${span.join("")}${styles.css(attr(node, "table", "style-name"))}>${children(node)}</td>`;
          const repeat = Math.min(50, parseInt(attr(node, "table", "number-columns-repeated") || "1", 10));
          return cell.repeat(repeat);
        }
        case "covered-table-cell":
        case "table-column":
        case "table-columns":
          return "";
        default:
          return children(node);
      }
    }

    if (ns === NS.draw) {
      if (name === "image") {
        const src = images.get(attr(node, "xlink", "href"));
        return src ? `<img src="${src}" alt="">` : "";
      }
      if (name === "frame" || name === "text-box" || name === "a" || name === "g") return children(node);
      return "";
    }

    if (ns === NS.office && name === "annotation") return "";
    return children(node);
  }

  const body = content.getElementsByTagNameNS(NS.office, "text")[0];
  if (!body) throw new Error("Pas de texte dans ce document");
  let html = children(body);
  if (footnotes.length) html += `<div class="omnidoc-footnotes">${footnotes.join("")}</div>`;
  return html;
}
