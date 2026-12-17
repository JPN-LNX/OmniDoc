// RTF → HTML : texte, paragraphes, alignement, gras, italique, souligné, barré,
// caractères accentués (\'hh et \uN), tableaux simplifiés. Images et en-têtes ignorés.

import { escapeHtml } from "./scripts.js";

// Groupes dont le contenu n'est pas du texte à afficher.
const SKIP = new Set([
  "fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "headerl", "headerr", "headerf",
  "footer", "footerl", "footerr", "footerf", "object", "fldinst", "xmlnstbl", "listtable",
  "listoverridetable", "rsidtbl", "generator", "themedata", "colorschememapping", "datastore",
  "latentstyles", "pgdsctbl", "mmathPr", "filetbl", "revtbl", "bkmkstart", "bkmkend", "nonshppict",
  "shp", "shpinst", "atnid", "atnauthor", "annotation", "footnote", "xe", "tc", "template",
]);

const SPECIAL = {
  emdash: "\u2014", endash: "\u2013", bullet: "\u2022", lquote: "\u2018", rquote: "\u2019",
  ldblquote: "\u201c", rdblquote: "\u201d", emspace: "\u2003", enspace: "\u2002", qmspace: "\u2005",
};

const SYMBOL = { 0xb7: "\u2022", 0xa7: "\u25aa", 0xa8: "\u25e6", 0xd8: "\u27a2", 0x6f: "\u25e6", 0xfc: "\u2713", 0x2d: "\u2013" };

const CODEPAGES = { 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 65001: "utf-8" };

export function rtfToHtml(bytes) {
  const src = new TextDecoder("latin1").decode(bytes);
  let decoder = new TextDecoder("windows-1252");

  const paragraphs = [];
  let runs = [];
  let align = "";
  let pendingBytes = [];

  let state = { b: false, i: false, u: false, s: false, skip: false, uc: 1 };
  const stack = [];
  let skipChars = 0;

  function flushBytes() {
    if (!pendingBytes.length) return;
    const text = decoder.decode(new Uint8Array(pendingBytes));
    pendingBytes = [];
    addText(text);
  }

  function addText(text) {
    if (state.skip || !text) return;
    // Caractères de la police Symbol (puces de listes Word) → équivalents Unicode.
    text = text.replace(/[\uf020-\uf0ff]/g, (ch) => SYMBOL[ch.charCodeAt(0) & 0xff] ?? "\u2022");
    const last = runs[runs.length - 1];
    const fmt = `${+state.b}${+state.i}${+state.u}${+state.s}`;
    if (last && last.fmt === fmt) last.text += text;
    else runs.push({ fmt, text, ...state });
  }

  function endParagraph() {
    flushBytes();
    paragraphs.push({ runs, align });
    runs = [];
  }

  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];

    if (c === "{") {
      flushBytes();
      stack.push({ ...state });
      i++;
      // Destination ignorable : {\*\motclé …}
      if (src.startsWith("\\*", i)) state.skip = true;
      continue;
    }
    if (c === "}") {
      flushBytes();
      state = stack.pop() ?? state;
      i++;
      continue;
    }
    if (c === "\\") {
      const next = src[i + 1];
      if (next === "\\" || next === "{" || next === "}") {
        if (skipChars > 0) skipChars--; else { flushBytes(); addText(next); }
        i += 2;
        continue;
      }
      if (next === "'") {
        const hex = parseInt(src.substr(i + 2, 2), 16);
        i += 4;
        if (skipChars > 0) { skipChars--; continue; }
        if (!Number.isNaN(hex) && !state.skip) pendingBytes.push(hex);
        continue;
      }
      if (next === "~") { flushBytes(); addText("\u00a0"); i += 2; continue; }
      if (next === "-") { i += 2; continue; }
      if (next === "_") { flushBytes(); addText("\u2011"); i += 2; continue; }
      if (next === "*") { state.skip = true; i += 2; continue; }
      if (next === "\n" || next === "\r") { endParagraph(); i += 2; continue; }

      const m = /^([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(src.slice(i + 1, i + 50));
      if (!m) { i += 2; continue; }
      i += 1 + m[0].length;
      const word = m[1];
      const param = m[2] !== undefined ? parseInt(m[2], 10) : null;

      if (word === "bin") { i += Math.max(0, param ?? 0); continue; } // données binaires brutes
      if (SKIP.has(word)) { state.skip = true; continue; }
      if (word === "u" && param !== null) {
        flushBytes();
        addText(String.fromCharCode(param < 0 ? param + 65536 : param));
        skipChars = state.uc;
        continue;
      }
      if (state.skip) continue;

      switch (word) {
        case "par": case "sect": case "page": case "row": endParagraph(); break;
        case "line": flushBytes(); addText("\n"); break;
        case "tab": flushBytes(); addText("\t"); break;
        case "cell": case "nestcell": flushBytes(); addText("\u2003\u2502\u2003"); break;
        case "pard": align = ""; break;
        case "plain": state.b = state.i = state.u = state.s = false; break;
        case "b": state.b = param !== 0; break;
        case "i": state.i = param !== 0; break;
        case "ul": case "uld": case "uldb": case "ulw": state.u = param !== 0; break;
        case "ulnone": state.u = false; break;
        case "strike": case "striked": state.s = param !== 0; break;
        case "qc": align = "center"; break;
        case "qr": align = "right"; break;
        case "qj": align = "justify"; break;
        case "ql": align = ""; break;
        case "uc": state.uc = param ?? 1; break;
        case "ansicpg": {
          const label = CODEPAGES[param] ?? `windows-${param}`;
          try { decoder = new TextDecoder(label); } catch { /* code page inconnue : on garde 1252 */ }
          break;
        }
        default:
          if (SPECIAL[word]) { flushBytes(); addText(SPECIAL[word]); }
      }
      continue;
    }
    if (c === "\r" || c === "\n") { i++; continue; }

    // Texte ordinaire.
    if (skipChars > 0) { skipChars--; i++; continue; }
    if (!state.skip) pendingBytes.push(src.charCodeAt(i) & 0xff);
    i++;
  }
  endParagraph();

  // Supprime les paragraphes vides en fin de document.
  while (paragraphs.length && !paragraphs[paragraphs.length - 1].runs.some((r) => r.text.trim())) {
    paragraphs.pop();
  }

  return paragraphs.map(({ runs, align }) => {
    const inner = runs.map((r) => {
      let html = escapeHtml(r.text).replace(/\n/g, "<br>").replace(/\t/g, "&nbsp;&nbsp;&nbsp;&nbsp;");
      if (r.b) html = `<strong>${html}</strong>`;
      if (r.i) html = `<em>${html}</em>`;
      if (r.u) html = `<u>${html}</u>`;
      if (r.s) html = `<s>${html}</s>`;
      return html;
    }).join("");
    const style = align ? ` style="text-align:${align}"` : "";
    return `<p${style}>${inner || "&nbsp;"}</p>`;
  }).join("\n");
}
