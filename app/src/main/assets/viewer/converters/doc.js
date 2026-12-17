// Ancien Word .doc (97 à 2003) → texte en paragraphes et tableaux simples.
// Lit la table des morceaux de texte (« piece table ») du flux WordDocument.

import { readCfb } from "./cfb.js";
import { escapeHtml } from "./scripts.js";

export class DocError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // "not-word" | "too-old" | "encrypted"
  }
}

export function isWordOle(bytes) {
  try {
    return readCfb(bytes).names.includes("WordDocument");
  } catch {
    return false;
  }
}

function extractText(bytes) {
  const cfb = readCfb(bytes);
  const wd = cfb.getStream("WordDocument");
  if (!wd) throw new DocError("not-word");
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  const ident = dv.getUint16(0, true);
  if (ident !== 0xa5ec) throw new DocError("too-old");
  const flags = dv.getUint16(0x0a, true);
  if (flags & 0x0100) throw new DocError("encrypted");

  const table = cfb.getStream(flags & 0x0200 ? "1Table" : "0Table");
  if (!table) throw new DocError("not-word");
  const tv = new DataView(table.buffer, table.byteOffset, table.byteLength);

  const ccpText = dv.getInt32(0x4c, true);
  const fcClx = dv.getUint32(0x1a2, true);

  // CLX : blocs Prc (0x01) à sauter, puis le Pcdt (0x02).
  let pos = fcClx;
  while (table[pos] === 0x01) pos += 3 + tv.getUint16(pos + 1, true);
  if (table[pos] !== 0x02) throw new DocError("not-word");
  const lcb = tv.getUint32(pos + 1, true);
  pos += 5;
  const count = (lcb - 4) / 12;

  const cp1252 = new TextDecoder("windows-1252");
  const utf16 = new TextDecoder("utf-16le");
  let text = "";
  for (let k = 0; k < count; k++) {
    const cpStart = tv.getUint32(pos + k * 4, true);
    const cpEnd = Math.min(tv.getUint32(pos + (k + 1) * 4, true), ccpText);
    if (cpStart >= ccpText) break;
    const length = cpEnd - cpStart;
    if (length <= 0) continue;
    const pcd = pos + (count + 1) * 4 + k * 8;
    const fc = tv.getUint32(pcd + 2, true);
    if (fc & 0x40000000) {
      const start = (fc & 0x3fffffff) / 2;
      text += cp1252.decode(wd.subarray(start, start + length));
    } else {
      text += utf16.decode(wd.subarray(fc, fc + 2 * length));
    }
  }
  return text;
}

export function docToHtml(bytes) {
  const raw = extractText(bytes);

  // Champs Word : { instruction \x14 résultat } → on garde le résultat.
  let text = "";
  const fields = [];
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code === 0x13) { fields.push(true); continue; }
    if (code === 0x14) { if (fields.length) fields[fields.length - 1] = false; continue; }
    if (code === 0x15) { fields.pop(); continue; }
    if (fields.length && fields[fields.length - 1]) continue;
    text += ch;
  }

  const out = [];
  let paragraph = "";
  let cell = [];
  let row = [];
  let rows = [];
  let columns = 0;

  const clean = (s) => escapeHtml(
    s.replace(/\x0b/g, "\n").replace(/\x1e/g, "-").replace(/[\x00-\x08\x0e-\x1f]/g, "")
  ).replace(/\n/g, "<br>").replace(/\t/g, "&nbsp;&nbsp;&nbsp;&nbsp;");

  function flushTable() {
    if (!rows.length) return;
    out.push(`<table><tbody>${rows.map((r) =>
      `<tr>${r.map((c) => `<td>${c.map((p) => `<p>${clean(p) || "&nbsp;"}</p>`).join("")}</td>`).join("")}</tr>`
    ).join("")}</tbody></table>`);
    rows = [];
    columns = 0;
  }

  for (const ch of text) {
    if (ch === "\r" || ch === "\x0c") {
      if (row.length) {
        cell.push(paragraph); // paragraphe à l'intérieur d'une cellule
      } else {
        flushTable();
        out.push(`<p>${clean(paragraph) || "&nbsp;"}</p>`);
      }
      paragraph = "";
    } else if (ch === "\x07") {
      // Fin de cellule, ou fin de ligne de tableau (marque vide après la dernière cellule).
      const endOfRow = paragraph === "" && !cell.length && row.length && (columns === 0 || row.length >= columns);
      if (endOfRow) {
        if (!columns) columns = row.length;
        rows.push(row);
        row = [];
      } else {
        cell.push(paragraph);
        row.push(cell);
        cell = [];
      }
      paragraph = "";
    } else {
      paragraph += ch;
    }
  }
  if (row.length) rows.push(row);
  flushTable();
  if (paragraph) out.push(`<p>${clean(paragraph)}</p>`);

  while (out.length && out[out.length - 1] === "<p>&nbsp;</p>") out.pop();
  return out.join("\n");
}
