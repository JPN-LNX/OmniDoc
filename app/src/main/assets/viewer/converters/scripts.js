// Chargement à la demande des bibliothèques non modulaires (Mammoth, JSZip).

const loaded = new Map();

export function loadScript(path) {
  if (!loaded.has(path)) {
    loaded.set(path, new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL(path, import.meta.url).href;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Chargement impossible : ${path}`));
      document.head.append(script);
    }));
  }
  return loaded.get(path);
}

export async function getJSZip() {
  await loadScript("../vendor/jszip/jszip.min.js");
  return window.JSZip;
}

export async function getMammoth() {
  await loadScript("../vendor/mammoth/mammoth.browser.min.js");
  return window.mammoth;
}

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function imageMime(path) {
  const ext = path.split(".").pop().toLowerCase();
  return {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml",
  }[ext] ?? null;
}
