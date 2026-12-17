// Lecteur minimal du format « Compound File Binary » (conteneur des anciens .doc, .xls, .ppt).

const END = 0xfffffffa; // valeurs ≥ : fin de chaîne, secteur libre, etc.

export function readCfb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (!signature.every((b, i) => bytes[i] === b)) throw new Error("Pas un fichier OLE");

  const sectorSize = 1 << dv.getUint16(0x1e, true);
  const miniSectorSize = 1 << dv.getUint16(0x20, true);
  const numFatSectors = dv.getUint32(0x2c, true);
  const firstDirSector = dv.getUint32(0x30, true);
  const miniCutoff = dv.getUint32(0x38, true);
  const firstMiniFat = dv.getUint32(0x3c, true);
  let difatSector = dv.getUint32(0x44, true);
  const numDifat = dv.getUint32(0x48, true);

  const offsetOf = (sector) => (sector + 1) * sectorSize;
  const u32 = (offset) => (offset + 4 <= bytes.length ? dv.getUint32(offset, true) : 0xffffffff);

  // Table d'allocation (FAT), via le DIFAT.
  const fatSectors = [];
  for (let k = 0; k < 109; k++) {
    const s = u32(0x4c + k * 4);
    if (s < END) fatSectors.push(s);
  }
  const perDifat = sectorSize / 4 - 1;
  for (let guard = 0; difatSector < END && guard <= numDifat; guard++) {
    const base = offsetOf(difatSector);
    for (let k = 0; k < perDifat; k++) {
      const s = u32(base + k * 4);
      if (s < END) fatSectors.push(s);
    }
    difatSector = u32(base + perDifat * 4);
  }
  fatSectors.length = Math.min(fatSectors.length, numFatSectors || fatSectors.length);

  const perSector = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * perSector);
  fatSectors.forEach((s, k) => {
    const base = offsetOf(s);
    for (let j = 0; j < perSector; j++) fat[k * perSector + j] = u32(base + j * 4);
  });

  function chain(start, table) {
    const out = [];
    const seen = new Set();
    for (let s = start; s < END && s < table.length && !seen.has(s); s = table[s]) {
      seen.add(s);
      out.push(s);
    }
    return out;
  }

  function readChain(start, size) {
    const sectors = chain(start, fat);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((s, k) => {
      const from = offsetOf(s);
      out.set(bytes.subarray(from, Math.min(from + sectorSize, bytes.length)), k * sectorSize);
    });
    return size === undefined ? out : out.subarray(0, Math.min(size, out.length));
  }

  // Répertoire des flux.
  const dir = readChain(firstDirSector);
  const dirView = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const nameLength = dirView.getUint16(off + 0x40, true);
    const type = dir[off + 0x42];
    if (!type) continue;
    const name = new TextDecoder("utf-16le").decode(dir.subarray(off, off + Math.max(0, nameLength - 2)));
    entries.push({
      name,
      type,
      start: dirView.getUint32(off + 0x74, true),
      size: dirView.getUint32(off + 0x78, true),
    });
  }
  const root = entries.find((e) => e.type === 5);

  let miniStream = null;
  let miniFat = null;
  function ensureMini() {
    if (miniStream) return;
    miniStream = root ? readChain(root.start, root.size) : new Uint8Array(0);
    const raw = readChain(firstMiniFat);
    miniFat = new Uint32Array(raw.slice().buffer, 0, Math.floor(raw.length / 4));
  }

  function getStream(name) {
    const entry = entries.find((e) => e.type === 2 && e.name === name);
    if (!entry) return null;
    if (entry.size >= miniCutoff) return readChain(entry.start, entry.size);
    ensureMini();
    const sectors = chain(entry.start, miniFat);
    const out = new Uint8Array(sectors.length * miniSectorSize);
    sectors.forEach((s, k) => {
      out.set(miniStream.subarray(s * miniSectorSize, (s + 1) * miniSectorSize), k * miniSectorSize);
    });
    return out.subarray(0, entry.size);
  }

  return { getStream, names: entries.map((e) => e.name) };
}
