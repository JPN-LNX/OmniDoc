// Lecteur PDF fondé sur PDF.js (Mozilla) : rendu fidèle, zoom, recherche, formulaires affichés.

const BASE = new URL("./vendor/pdfjs/", import.meta.url).href;

let pdfjs = null;
let components = null;

async function loadLibraries() {
  if (pdfjs) return;
  pdfjs = await import("./vendor/pdfjs/build/pdf.min.js");
  pdfjs.GlobalWorkerOptions.workerSrc = `${BASE}build/pdf.worker.min.js`;
  // Les composants d'affichage de PDF.js lisent la bibliothèque dans globalThis.
  globalThis.pdfjsLib = pdfjs;
  components = await import("./vendor/pdfjs/web/pdf_viewer.js");
}

export class PasswordCancelled extends Error {}

export async function openPdf(bytes, ui) {
  await loadLibraries();
  const { EventBus, PDFLinkService, PDFFindController, PDFViewer, FindState } = components;

  const container = document.getElementById("pdfContainer");
  const viewerElement = document.getElementById("pdfViewer");
  container.hidden = false;

  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus });
  const findController = new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({
    container,
    viewer: viewerElement,
    eventBus,
    linkService,
    findController,
    removePageBorders: true,
    annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS,
  });
  linkService.setViewer(viewer);

  eventBus.on("pagesinit", () => {
    viewer.currentScaleValue = "page-width";
  });
  eventBus.on("pagechanging", (e) => ui.setPage(e.pageNumber, viewer.pagesCount));

  let lastQuery = "";
  const reportCount = ({ current, total }) => ui.setSearchCount(current, total);
  eventBus.on("updatefindmatchescount", (e) => reportCount(e.matchesCount));
  eventBus.on("updatefindcontrolstate", (e) => {
    if (e.state === FindState.NOT_FOUND) ui.setSearchCount(0, 0);
    else if (e.matchesCount) reportCount(e.matchesCount);
  });

  const task = pdfjs.getDocument({
    data: bytes,
    cMapUrl: `${BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${BASE}standard_fonts/`,
    isEvalSupported: false,
    enableXfa: false,
  });
  task.onPassword = (updatePassword, reason) => {
    const wrong = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
    const password = window.prompt(
      wrong ? "Mot de passe incorrect. Réessayez :" : "Ce PDF est protégé par un mot de passe :"
    );
    if (password === null) {
      task.destroy();
      task.cancelled = true;
    } else {
      updatePassword(password);
    }
  };

  let doc;
  try {
    doc = await task.promise;
  } catch (error) {
    if (task.cancelled) throw new PasswordCancelled();
    throw error;
  }

  viewer.setDocument(doc);
  linkService.setDocument(doc, null);
  ui.setPage(1, doc.numPages);

  // Zoom par pincement, centré sur les doigts.
  let pinchDistance = 0;
  const distance = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  container.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) pinchDistance = distance(e.touches);
  }, { passive: true });
  container.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 2 || !pinchDistance) return;
    e.preventDefault();
    const d = distance(e.touches);
    const factor = d / pinchDistance;
    if (Math.abs(factor - 1) < 0.03) return;
    pinchDistance = d;
    const origin = [
      (e.touches[0].clientX + e.touches[1].clientX) / 2,
      (e.touches[0].clientY + e.touches[1].clientY) / 2,
    ];
    viewer.updateScale({ drawingDelay: 300, scaleFactor: factor, origin });
  }, { passive: false });
  container.addEventListener("touchend", (e) => {
    if (e.touches.length < 2) pinchDistance = 0;
  });

  // Rotation de l'écran : on réajuste la largeur.
  window.addEventListener("resize", () => {
    const mode = viewer.currentScaleValue;
    if (mode === "page-width" || mode === "page-fit" || mode === "auto") {
      viewer.currentScaleValue = mode;
    } else {
      viewer.update();
    }
  });

  function find(type, previous = false) {
    eventBus.dispatch("find", {
      source: null,
      type,
      query: lastQuery,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    });
  }

  const metadata = await doc.getMetadata().catch(() => null);

  return {
    search(query) {
      lastQuery = query;
      if (!query) {
        eventBus.dispatch("findbarclose", { source: null });
        ui.setSearchCount(0, 0, true);
        return;
      }
      find("");
    },
    next() { if (lastQuery) find("again"); },
    previous() { if (lastQuery) find("again", true); },
    clear() {
      lastQuery = "";
      eventBus.dispatch("findbarclose", { source: null });
    },
    zoomIn() { viewer.increaseScale(); },
    zoomOut() { viewer.decreaseScale(); },
    goToPage(n) { viewer.currentPageNumber = n; },
    pageCount() { return doc.numPages; },
    info() {
      const rows = [["Pages", String(doc.numPages)]];
      const title = metadata?.info?.Title;
      const author = metadata?.info?.Author;
      if (title) rows.push(["Titre", title]);
      if (author) rows.push(["Auteur", author]);
      if (metadata?.info?.IsAcroFormPresent) rows.push(["Formulaire", "oui"]);
      return rows;
    },
  };
}
