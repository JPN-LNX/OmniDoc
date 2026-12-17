// Détection du format d'un document : signature binaire d'abord, puis extension et type MIME.

const TEXT_EXT = new Set([
  "txt", "text", "csv", "tsv", "json", "xml", "log",
  "ini", "cfg", "conf", "yaml", "yml", "srt", "vtt",
]);

// Formats affichés en police à chasse fixe (données, journaux).
const MONO_EXT = new Set(["csv", "tsv", "json", "xml", "log", "ini", "cfg", "conf", "yaml", "yml"]);

// Traitements de texte et pages lus depuis le lot 2.
const DOCUMENTS = {
  docx: { kind: "docx", label: "Word (.docx)" },
  docm: { kind: "docx", label: "Word (.docm)" },
  dotx: { kind: "docx", label: "Modèle Word (.dotx)" },
  odt: { kind: "odt", label: "LibreOffice Writer (.odt)" },
  ott: { kind: "odt", label: "Modèle LibreOffice (.ott)" },
  doc: { kind: "doc", label: "Word 97-2003 (.doc)" },
  rtf: { kind: "rtf", label: "RTF (.rtf)" },
  html: { kind: "html", label: "page web (.html)" },
  htm: { kind: "html", label: "page web (.htm)" },
  md: { kind: "markdown", label: "Markdown (.md)" },
  markdown: { kind: "markdown", label: "Markdown (.md)" },
};

// Formats prévus dans les prochains lots.
const LATER = {
  xlsx: "Excel (.xlsx)",
  xls: "Excel (.xls)",
  ods: "LibreOffice Calc (.ods)",
  pptx: "PowerPoint (.pptx)",
  odp: "LibreOffice Impress (.odp)",
};

const MIME_EXT = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/msword": "doc",
  "application/vnd.oasis.opendocument.text": "odt",
  "application/rtf": "rtf",
  "text/rtf": "rtf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.oasis.opendocument.presentation": "odp",
  "text/html": "html",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
  "application/xml": "xml",
  "text/xml": "xml",
};

export function extensionOf(name) {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(name || "");
  return match ? match[1].toLowerCase() : "";
}

function startsWith(bytes, signature) {
  if (bytes.length < signature.length) return false;
  return signature.every((b, i) => bytes[i] === b);
}

function containsAscii(bytes, text, limit) {
  const end = Math.min(bytes.length, limit) - text.length;
  outer: for (let i = 0; i <= end; i++) {
    for (let j = 0; j < text.length; j++) {
      if (bytes[i + j] !== text.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

/** Décode du texte ; renvoie null si le contenu est binaire. */
export function decodeText(bytes) {
  if (startsWith(bytes, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(bytes);
  if (startsWith(bytes, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(bytes);
  const probe = bytes.subarray(0, 8192);
  let control = 0;
  for (const b of probe) {
    if (b === 0) return null;
    if (b < 9 || (b > 13 && b < 32)) control++;
  }
  if (probe.length && control / probe.length > 0.05) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/**
 * Renvoie { kind, ext, label, … } avec kind parmi :
 * "pdf", "text", "docx", "odt", "doc", "rtf", "html", "markdown",
 * "later" (prévu plus tard), "unknown", "empty".
 */
export function detectFormat(bytes, name, mime) {
  const ext = extensionOf(name) || MIME_EXT[(mime || "").split(";")[0].trim()] || "";

  if (bytes.length === 0) return { kind: "empty", ext };

  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46]) || containsAscii(bytes, "%PDF-", 1024)) {
    return { kind: "pdf", ext: "pdf", label: "PDF" };
  }

  // Conteneur ZIP : formats Office modernes et OpenDocument.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (DOCUMENTS[ext]?.kind === "docx" || DOCUMENTS[ext]?.kind === "odt") return { ...DOCUMENTS[ext], ext };
    if (LATER[ext]) return { kind: "later", ext, label: LATER[ext] };
    if (containsAscii(bytes, "opendocument.text", 4096)) return { ...DOCUMENTS.odt, ext: "odt" };
    if (containsAscii(bytes, "word/", 4096)) return { ...DOCUMENTS.docx, ext: "docx" };
    if (containsAscii(bytes, "xl/", 4096)) return { kind: "later", ext: "xlsx", label: LATER.xlsx };
    if (containsAscii(bytes, "ppt/", 4096)) return { kind: "later", ext: "pptx", label: LATER.pptx };
    if (containsAscii(bytes, "opendocument.spreadsheet", 4096)) return { kind: "later", ext: "ods", label: LATER.ods };
    if (containsAscii(bytes, "opendocument.presentation", 4096)) return { kind: "later", ext: "odp", label: LATER.odp };
    return { kind: "unknown", ext, label: "archive ZIP" };
  }

  // Ancien format binaire Microsoft Office (.doc, .xls, .ppt).
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (LATER[ext]) return { kind: "later", ext, label: LATER[ext] };
    if (ext === "ppt") return { kind: "unknown", ext, label: "PowerPoint 97-2003 (.ppt)" };
    // .doc, ou fichier sans extension : le lecteur vérifie qu'il s'agit bien de Word.
    return { ...DOCUMENTS.doc, ext: "doc" };
  }

  if (containsAscii(bytes, "{\\rtf", 16)) return { ...DOCUMENTS.rtf, ext: "rtf" };

  const text = decodeText(bytes);
  if (text !== null) {
    const head = text.slice(0, 600).trimStart().toLowerCase();
    if (ext === "html" || ext === "htm" || head.startsWith("<!doctype html") || head.startsWith("<html")) {
      return { ...DOCUMENTS.html, ext: ext || "html", text };
    }
    if (ext === "md" || ext === "markdown") return { ...DOCUMENTS.markdown, ext, text };
    const looksJson = !ext && (head.startsWith("{") || head.startsWith("["));
    return {
      kind: "text",
      ext: ext || (looksJson ? "json" : "txt"),
      label: ext ? `texte (.${ext})` : "texte",
      mono: MONO_EXT.has(ext) || looksJson,
      text,
    };
  }

  if (LATER[ext]) return { kind: "later", ext, label: LATER[ext] };
  return { kind: "unknown", ext, label: ext ? `.${ext}` : "inconnu" };
}

export function isKnownTextExtension(ext) {
  return TEXT_EXT.has(ext);
}
