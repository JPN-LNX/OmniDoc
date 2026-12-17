// OmniDoc — chef d'orchestre de l'interface : accueil, ouverture, recherche, menus.

import { detectFormat } from "./formats.js";
import { openText } from "./text-viewer.js";
import { openPdf, PasswordCancelled } from "./pdf-viewer.js";
import { openHtml } from "./html-viewer.js";

// Convertisseurs chargés à la demande, pour garder une ouverture rapide.
const converters = {
  docx: () => import("./converters/docx.js"),
  odt: () => import("./converters/odt.js"),
  doc: () => import("./converters/doc.js"),
  rtf: () => import("./converters/rtf.js"),
  markup: () => import("./converters/markup.js"),
};

const PREVIEW_NOTICE = "Aperçu : le texte est complet, la mise en page peut différer de l'original.";

const android = window.OmniDocAndroid ?? null;
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

let viewer = null;
let current = null; // { name, size, format }

// ---------- Interface partagée avec les lecteurs ----------

const ui = {
  setPage(page, total) {
    $("pageIndicator").textContent = `${page} / ${total}`;
  },
  setSearchCount(index, total, empty = false) {
    $("searchCount").textContent = empty ? "" : total ? `${index} / ${total}` : "Aucun";
  },
};

// ---------- Accueil ----------

function showHome() {
  $("reader").hidden = true;
  $("home").hidden = false;
}

function openFilePicker() {
  if (android) {
    android.openFile();
    return;
  }
  // Hors de l'app (test dans un navigateur) : sélecteur de fichiers du navigateur.
  const input = document.createElement("input");
  input.type = "file";
  input.onchange = () => {
    const file = input.files[0];
    if (file) openDocument({ name: file.name, mime: file.type, size: file.size, load: () => file.arrayBuffer() });
  };
  input.click();
}

// ---------- Ouverture d'un document ----------

function resetStage() {
  for (const id of ["pdfContainer", "textContainer", "docContainer", "message", "loading", "pdfBar", "searchbar", "menu"]) {
    $(id).hidden = true;
  }
  $("searchButton").hidden = false;
  $("searchInput").value = "";
  ui.setSearchCount(0, 0, true);
}

function showMessage(title, text, { openWith = true } = {}) {
  $("loading").hidden = true;
  $("searchButton").hidden = true;
  $("messageTitle").textContent = title;
  $("messageText").textContent = text;
  $("messageOpenWith").hidden = !openWith || !android;
  $("message").hidden = false;
}

async function openDocument({ name, mime, size, load }) {
  $("home").hidden = true;
  $("reader").hidden = false;
  resetStage();
  viewer = null;
  current = { name, size };
  $("docTitle").textContent = name || "Document";
  document.title = `${name} — OmniDoc`;
  $("loading").hidden = false;

  let bytes;
  try {
    bytes = new Uint8Array(await load());
  } catch {
    showMessage("Fichier inaccessible", "OmniDoc n'a pas pu lire ce fichier. Il a peut-être été déplacé ou supprimé.", { openWith: false });
    return;
  }
  if (!size || size < 0) current.size = bytes.length;

  const format = detectFormat(bytes, name, mime);
  current.format = format;

  try {
    switch (format.kind) {
      case "pdf":
        viewer = await openPdf(bytes, ui);
        $("pdfBar").hidden = false;
        break;
      case "text":
        viewer = openText(format, ui);
        break;
      case "docx": {
        const { docxToHtml } = await converters.docx();
        viewer = openHtml(await docxToHtml(bytes), ui, { notice: PREVIEW_NOTICE });
        break;
      }
      case "odt": {
        const { odtToHtml } = await converters.odt();
        viewer = openHtml(await odtToHtml(bytes), ui, { notice: PREVIEW_NOTICE });
        break;
      }
      case "doc": {
        const { docToHtml, DocError } = await converters.doc();
        try {
          viewer = openHtml(docToHtml(bytes), ui, {
            notice: "Ancien format Word (.doc) : texte seul, sans mise en forme ni images.",
          });
        } catch (error) {
          if (!(error instanceof DocError)) throw error;
          const reasons = {
            "too-old": ["Version de Word trop ancienne", "Ce fichier vient de Word 95 ou plus ancien, qu'OmniDoc ne sait pas lire."],
            encrypted: ["Document Word protégé", "Ce fichier est protégé par un mot de passe."],
            "not-word": ["Format non reconnu", "Ce fichier Office ancien n'est pas un document Word (peut-être Excel ou PowerPoint)."],
          };
          const [title, text] = reasons[error.code];
          showMessage(title, `${text} Vous pouvez l'ouvrir avec une autre app.`);
          return;
        }
        break;
      }
      case "rtf": {
        const { rtfToHtml } = await converters.rtf();
        viewer = openHtml(rtfToHtml(bytes), ui, { notice: PREVIEW_NOTICE });
        break;
      }
      case "markdown": {
        const { markdownToHtml } = await converters.markup();
        viewer = openHtml(markdownToHtml(format.text), ui);
        break;
      }
      case "html": {
        const { htmlPage } = await converters.markup();
        const page = htmlPage(format.text);
        viewer = openHtml(page.html, ui, {
          css: page.css,
          notice: "Page web affichée sans scripts ni contenus externes.",
        });
        break;
      }
      case "later":
        showMessage(
          "Bientôt dans OmniDoc",
          `Les fichiers ${format.label} seront lisibles dans une prochaine version. En attendant, vous pouvez l'ouvrir avec une autre app.`
        );
        return;
      case "empty":
        showMessage("Fichier vide", "Ce fichier ne contient rien à afficher.", { openWith: false });
        return;
      default:
        showMessage(
          "Format non reconnu",
          `OmniDoc ne sait pas lire ce type de fichier (${format.label}). Vous pouvez l'ouvrir avec une autre app.`
        );
        return;
    }
    $("loading").hidden = true;
  } catch (error) {
    console.error(error);
    if (error instanceof PasswordCancelled) {
      showMessage("PDF protégé", "Ce document demande un mot de passe pour être ouvert.", { openWith: false });
    } else {
      showMessage("Impossible d'ouvrir ce fichier", "Il est peut-être endommagé ou incomplet.");
    }
  }
}

function formatSize(bytes) {
  if (!bytes || bytes < 0) return "inconnue";
  if (bytes < 1024) return `${bytes} octets`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} Mo`;
}

function showInfo() {
  if (!current) return;
  const rows = [
    ["Nom", current.name],
    ["Format", current.format?.label ?? "—"],
    ["Taille", formatSize(current.size)],
    ...(viewer?.info?.() ?? []),
  ];
  window.alert(rows.map(([k, v]) => `${k} : ${v}`).join("\n"));
}

// ---------- Recherche ----------

let searchTimer = 0;

function openSearch() {
  if (!viewer) return;
  $("searchbar").hidden = false;
  $("searchInput").focus();
}

function closeSearch() {
  $("searchbar").hidden = true;
  $("searchInput").value = "";
  ui.setSearchCount(0, 0, true);
  viewer?.clear();
}

$("searchInput").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => viewer?.search($("searchInput").value.trim()), 250);
});
$("searchInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    viewer?.next();
  }
});
$("searchNext").addEventListener("click", () => viewer?.next());
$("searchPrev").addEventListener("click", () => viewer?.previous());
$("searchClose").addEventListener("click", closeSearch);
$("searchButton").addEventListener("click", () => ($("searchbar").hidden ? openSearch() : closeSearch()));

// ---------- Barres et menus ----------

$("openButton").addEventListener("click", openFilePicker);
$("messageOpen").addEventListener("click", openFilePicker);
$("messageOpenWith").addEventListener("click", () => android?.openWithOtherApp());
$("backButton").addEventListener("click", () => (android ? android.goHome() : showHome()));

$("menuButton").addEventListener("click", (e) => {
  e.stopPropagation();
  $("menu").hidden = !$("menu").hidden;
  $("menuOpenWith").hidden = !android;
});
document.addEventListener("click", () => ($("menu").hidden = true));
$("menuOpen").addEventListener("click", openFilePicker);
$("menuOpenWith").addEventListener("click", () => android?.openWithOtherApp());
$("menuInfo").addEventListener("click", showInfo);

$("zoomIn").addEventListener("click", () => viewer?.zoomIn?.());
$("zoomOut").addEventListener("click", () => viewer?.zoomOut?.());
$("pageIndicator").addEventListener("click", () => {
  const total = viewer?.pageCount?.();
  if (!total) return;
  const answer = window.prompt(`Aller à la page (1 à ${total}) :`);
  const page = parseInt(answer ?? "", 10);
  if (page >= 1 && page <= total) viewer.goToPage(page);
});

// ---------- Démarrage ----------

const docUrl = params.get("doc");
if (docUrl) {
  openDocument({
    name: params.get("name") || "Document",
    mime: params.get("mime") || "",
    size: Number(params.get("size") || -1),
    load: async () => {
      const response = await fetch(docUrl, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.arrayBuffer();
    },
  });
} else {
  showHome();
}
