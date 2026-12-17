// Lecteur de fichiers texte : affichage, recherche, zoom par pincement.

const MAX_CHARS = 3_000_000; // au-delà, on n'affiche que le début (mémoire)
const MAX_MATCHES = 10_000;

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function openText(format, ui) {
  const container = document.getElementById("textContainer");
  const pre = document.getElementById("textContent");
  container.hidden = false;

  let text = format.text;
  let notice = "";

  if (format.ext === "json" && text.length < 5_000_000) {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // JSON invalide : on l'affiche tel quel.
    }
  }
  const totalLines = text.split("\n").length;
  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS);
    notice = "Fichier très long : seul le début est affiché.";
  }

  pre.className = format.mono ? "mono" : "";

  let marks = [];
  let current = -1;

  function render(fragments) {
    pre.replaceChildren();
    if (notice) {
      const n = document.createElement("span");
      n.className = "notice";
      n.textContent = notice;
      pre.append(n);
    }
    pre.append(...fragments);
  }

  function select(index) {
    if (!marks.length) return;
    if (current >= 0) marks[current].classList.remove("current");
    current = (index + marks.length) % marks.length;
    const mark = marks[current];
    mark.classList.add("current");
    mark.scrollIntoView({ block: "center", inline: "nearest" });
    ui.setSearchCount(current + 1, marks.length);
  }

  render([document.createTextNode(text)]);

  // Zoom du texte par pincement.
  let pinchStart = 0;
  let sizeStart = 15;
  const distance = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  container.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) {
      pinchStart = distance(e.touches);
      sizeStart = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-size")) || 15;
    }
  }, { passive: true });
  container.addEventListener("touchmove", (e) => {
    if (e.touches.length === 2 && pinchStart) {
      e.preventDefault();
      const size = Math.min(40, Math.max(10, sizeStart * distance(e.touches) / pinchStart));
      document.documentElement.style.setProperty("--text-size", `${size.toFixed(1)}px`);
    }
  }, { passive: false });
  container.addEventListener("touchend", (e) => {
    if (e.touches.length < 2) pinchStart = 0;
  });

  return {
    search(query) {
      marks = [];
      current = -1;
      if (!query) {
        render([document.createTextNode(text)]);
        ui.setSearchCount(0, 0, true);
        return;
      }
      const regex = new RegExp(escapeRegExp(query), "giu");
      const parts = [];
      let last = 0;
      let match;
      while ((match = regex.exec(text)) && marks.length < MAX_MATCHES) {
        if (match[0].length === 0) { regex.lastIndex++; continue; }
        parts.push(document.createTextNode(text.slice(last, match.index)));
        const mark = document.createElement("mark");
        mark.textContent = match[0];
        parts.push(mark);
        marks.push(mark);
        last = match.index + match[0].length;
      }
      parts.push(document.createTextNode(text.slice(last)));
      render(parts);
      if (marks.length) {
        select(0);
      } else {
        ui.setSearchCount(0, 0);
      }
    },
    next() { select(current + 1); },
    previous() { select(current - 1); },
    clear() { this.search(""); },
    info() {
      return [["Lignes", totalLines.toLocaleString("fr-FR")]];
    },
  };
}
