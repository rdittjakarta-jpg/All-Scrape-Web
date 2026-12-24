#!/usr/bin/env node
/**
 * BRAT generator (gambar teks gaya brat) - by nexa
 *
 * Instal di Termux : npm install @napi-rs/canvas
 * Pakai            : node brat.js "kata mama aku boong itu dosa"
 *
 * Opsi:
 *   --bg putih|hijau|hitam|#RRGGBB   warna latar            (default putih)
 *   --fg #RRGGBB                     warna teks             (default #000000)
 *   --blur 2.2                       tingkat blur           (default 2.2)
 *   --squeeze 0.85                   lebar huruf, makin kecil makin sempit (default 0.85)
 *   --max 0.235                      batas ukuran huruf (rasio lebar gambar)
 *   --size 1080                      ukuran gambar (px)
 *   --font /path/font.ttf            font sendiri (mis. arialn.ttf)
 *   --out file.png                   nama file hasil
 *     Creator: Nexa Tampan
 *     Note: Gatau
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

let createCanvas, GlobalFonts;
try {
  ({ createCanvas, GlobalFonts } = require("@napi-rs/canvas"));
} catch {
  console.error("Modul canvas belum terpasang. Jalankan dulu di folder ini:\n  npm install @napi-rs/canvas");
  process.exit(1);
}

// ---------------------------------------------------------------- argumen
const argv = process.argv.slice(2);
const words = [];
const opts = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i].slice(2)] = argv[++i];
  else words.push(argv[i]);
}
if (!words.length || opts.help !== undefined) {
  console.log('Pakai: node brat.js "teks kamu" [--bg hijau] [--blur 2.2] [--squeeze 0.85] [--font file.ttf] [--out brat.png]');
  process.exit(words.length ? 0 : 1);
}

const text = words.join(" ").toLowerCase().trim();
const S = Number(opts.size) || 1080;
const BLUR = opts.blur !== undefined ? Number(opts.blur) : 2.2;
const SQUEEZE = Number(opts.squeeze) || 0.85;
const MAXR = Number(opts.max) || 0.235;
const FG = opts.fg || "#000000";
const BGS = { putih: "#ffffff", hijau: "#8ACE00", hitam: "#000000" };
const BG = BGS[String(opts.bg || "putih").toLowerCase()] || opts.bg;

// ---------------------------------------------------------------- font
const FONTS = [
  opts.font,
  "/system/fonts/RobotoCondensed-Regular.ttf",
  "/system/fonts/SamsungOneUI-Regular.ttf",
  "/system/fonts/Roboto-Regular.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSansNarrow-Regular.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  path.join(process.env.PREFIX || "/data/data/com.termux/files/usr", "share/fonts/TTF/DejaVuSans.ttf"),
];
const fontPath = FONTS.find(p => p && fs.existsSync(p));
if (!fontPath) {
  console.error("Font tidak ketemu. Pakai --font /path/ke/font.ttf");
  process.exit(1);
}
GlobalFonts.registerFromPath(fontPath, "BratFont");

// ---------------------------------------------------------------- tata letak
const margin = Math.round(S * 0.035);
const wideW = S / SQUEEZE; // disusun pada kanvas yang dilebarkan, lalu dipipihkan saat digambar
const boxW = wideW - 2 * (margin / SQUEEZE);
const boxH = S - 2 * margin;

const canvas = createCanvas(S, S);
const ctx = canvas.getContext("2d");
const measure = (t, size) => {
  ctx.font = `${size}px BratFont`;
  return ctx.measureText(t).width;
};

function wrap(ws, size) {
  const lines = [];
  let cur = [];
  for (const w of ws) {
    if (cur.length && measure([...cur, w].join(" "), size) > boxW) {
      lines.push(cur);
      cur = [w];
    } else cur.push(w);
  }
  if (cur.length) lines.push(cur);
  return lines;
}

const ws = text.split(/\s+/);
let layout = null;
for (let size = Math.floor(S * MAXR); size >= 20; size -= 2) {
  if (ws.some(w => measure(w, size) > boxW)) continue;
  const lineH = Math.round(size * 1.02);
  const lines = wrap(ws, size);
  if (lineH * lines.length <= boxH) {
    layout = { size, lineH, lines };
    break;
  }
}
if (!layout) {
  console.error("Teks terlalu panjang untuk dimuat.");
  process.exit(1);
}

// ---------------------------------------------------------------- gambar
ctx.fillStyle = BG;
ctx.fillRect(0, 0, S, S);
ctx.save();
ctx.scale(SQUEEZE, 1);
ctx.fillStyle = FG;
ctx.textBaseline = "top";
ctx.font = `${layout.size}px BratFont`;
const x0 = margin / SQUEEZE;
let y = margin;
layout.lines.forEach((ln, i) => {
  const last = i === layout.lines.length - 1;
  if (ln.length === 1 || (last && layout.lines.length > 1)) {
    ctx.fillText(ln.join(" "), x0, y); // 1 kata / baris terakhir: rata kiri
  } else {
    // baris lain (dan teks 1 baris): rentang penuh kiri-kanan
    const total = ln.reduce((s, w) => s + measure(w, layout.size), 0);
    const gap = (boxW - total) / (ln.length - 1);
    let x = x0;
    for (const w of ln) {
      ctx.fillText(w, x, y);
      x += measure(w, layout.size) + gap;
    }
  }
  y += layout.lineH;
});
ctx.restore();

// ---------------------------------------------------------------- blur
let out = canvas;
if (BLUR > 0) {
  const c2 = createCanvas(S, S);
  const g = c2.getContext("2d");
  g.fillStyle = BG;
  g.fillRect(0, 0, S, S);
  g.filter = `blur(${BLUR}px)`;
  g.drawImage(canvas, 0, 0);
  g.filter = "none";
  out = c2;
}

// ---------------------------------------------------------------- simpan
let file = opts.out;
if (!file) {
  const dl = path.join(os.homedir(), "storage", "downloads");
  file = path.join(fs.existsSync(dl) ? dl : process.cwd(), "brat.png");
}
fs.writeFileSync(file, out.toBuffer("image/png"));
console.log(`Tersimpan: ${path.resolve(file)} (${Math.round(fs.statSync(file).size / 1024)} KB, font ${path.basename(fontPath)}, ${layout.size}px, ${layout.lines.length} baris)`);
