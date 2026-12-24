<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0055FF,100:00E5FF&height=190&section=header&text=ALL-SCRAPE-WEB&fontSize=52&fontColor=ffffff&fontAlignY=40&desc=Scraper%20%2B%20Canvas%20Tools%20Collection&descSize=17&descAlignY=62" />

<img src="https://readme-typing-svg.herokuapp.com?font=JetBrains+Mono&size=18&duration=2500&pause=1000&color=00E5FF&center=true&vCenter=true&width=520&lines=Web+Scraping+Collection;Canvas+Image+Generator;Simple+Tools+in+Pure+JavaScript;Beginner+Friendly+%7C+Termux+Ready" />

<br/>

<img src="https://img.shields.io/badge/LANGUAGE-JAVASCRIPT-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" />
<img src="https://img.shields.io/badge/RUNTIME-NODE.JS-339933?style=for-the-badge&logo=node.js&logoColor=white" />
<img src="https://img.shields.io/badge/PLATFORM-TERMUX-000000?style=for-the-badge&logo=android&logoColor=white" />
<img src="https://img.shields.io/badge/LICENSE-OPEN%20SOURCE-0055FF?style=for-the-badge&logo=github&logoColor=white" />

<br/><br/>

**Scraper Pemula Bang.**
Kumpulan script JavaScript untuk scraping dan pembuat gambar berbasis canvas.

</div>

---

## Tentang Project

**All-Scrape-Web** adalah repository berisi script JavaScript siap pakai: scraper website dan generator gambar memakai canvas. Semua script berdiri sendiri (satu file satu fungsi), ringan, dan bisa dijalankan langsung dari Termux maupun terminal biasa.

Dibuat untuk belajar, bereksperimen, dan dipakai sebagai modul di bot.

---

## Daftar Tools

| File | Tipe | Fungsi |
| :-- | :-- | :-- |
| `animein-scraper.js` | Scraper | Mengambil data anime dari AnimeIn |
| `brat-generator.js` | Canvas | Membuat gambar teks bergaya brat |
| `meme-ketagihan.js` | Canvas | Meme thumbnail "Apa yang Terjadi Saat Orang Ketagihan ...?" |
| `lobby-ff.js` | Canvas | Menulis nickname di kotak lobby Free Fire |

---

## Struktur Project

```text
All-Scrape-Web/
├── README.md
├── animein-scraper.js
├── brat-generator.js
├── meme-ketagihan.js
└── lobby-ff.js
```

---

## Persiapan

| Kebutuhan | Keterangan |
| :-- | :-- |
| Node.js | Versi 18 ke atas disarankan |
| Git | Untuk clone repository |
| Terminal | Termux, Linux, macOS, atau Windows |
| `@napi-rs/canvas` | Khusus script bertipe Canvas |

---

## Instalasi

**01. Clone repository**

```bash
git clone https://github.com/rdittjakarta/All-Scrape-Web.git
```

**02. Masuk ke folder**

```bash
cd All-Scrape-Web
```

**03. Cek Node.js**

```bash
node -v
```

**04. Pasang modul canvas** (untuk script Canvas)

```bash
npm install @napi-rs/canvas
```

> Di Termux pakai `@napi-rs/canvas`, jangan `canvas` biasa. `canvas` harus dikompilasi dan sering gagal, sedangkan `@napi-rs/canvas` sudah punya versi siap pakai untuk Android arm64.

---

## Cara Pakai

### AnimeIn Scraper

```bash
node animein-scraper.js
```

### Brat Generator

```bash
node brat-generator.js "kata mama aku boong itu dosa"
```

Opsi tambahan:

| Opsi | Fungsi | Default |
| :-- | :-- | :-- |
| `--bg` | Warna latar: `putih`, `hijau`, `hitam`, atau `#RRGGBB` | putih |
| `--fg` | Warna teks | `#000000` |
| `--blur` | Tingkat blur | 2.2 |
| `--squeeze` | Lebar huruf, makin kecil makin sempit | 0.85 |
| `--size` | Ukuran gambar (px) | 1080 |
| `--font` | Path font sendiri | font sistem |
| `--out` | Nama file hasil | brat.png |

Contoh:

```bash
node brat-generator.js "halo dunia" --bg hijau --blur 3
```

### Meme Ketagihan

Format: `teks thumbnail|teks caption`

```bash
node meme-ketagihan.js "Pecut ey ay|Pecut Ey Ay"
```

| Bagian | Hasil |
| :-- | :-- |
| Baris 1 thumbnail | Selalu `KETAGIHAN` |
| Teks sebelum `\|` | Baris 2 thumbnail (huruf besar + tanda tanya) |
| Teks sesudah `\|` | Ekor judul, ditulis persis seperti diketik |
| Tanpa `\|` | Thumbnail dan caption memakai teks yang sama |

Template gambar dan font sudah tertanam di dalam file. Hasil disimpan dengan nama unik `meme-ketagihan-<teks>-<waktu>.png`.

### Lobby FF

Format: `nama/gambar=nomor`

```bash
node lobby-ff.js "Rdit/gambar=3"
```

| Bagian | Hasil |
| :-- | :-- |
| `nama` | Nickname yang ditulis di kotak kosong (warna kuning) |
| `gambar` | Nomor gambar lobby, 1 sampai 12 (default 1) |

Letakkan file font `Teuton Normal.otf` di folder yang sama, atau di folder Download. Hasil disimpan dengan nama unik `lobby-ff-<nama>-g<nomor>-<waktu>.png`.

---

## Pemakaian di Bot

Script Canvas bisa dipanggil sebagai modul dan mengembalikan Buffer PNG.

```js
const { canvasTeks } = require('./meme-ketagihan');

const hasil = await canvasTeks('Pecut ey ay|Pecut Ey Ay');
// hasil.creator -> 'nexa'
// hasil.buffer  -> Buffer PNG, siap dikirim sebagai gambar
```

---

## Catatan

- Setiap script menyertakan header **Name / Creator / Type / Description / Note**.
- Posisi dan ukuran teks pada script Canvas bisa disesuaikan lewat konstanta di bagian atas file.
- Jika hasil kurang rapi atau tidak sesuai, sesuaikan sendiri.

---

## Disclaimer

Project ini dibuat untuk tujuan edukasi dan pembelajaran. Gunakan tools secara bijak dan hormati ketentuan website yang di-scrape.

---

<div align="center">

<img src="https://readme-typing-svg.herokuapp.com?font=Fira+Code&size=16&duration=2500&pause=1000&color=00E5FF&center=true&vCenter=true&width=380&lines=THANKS+FOR+VISITING;KEEP+LEARNING;KEEP+CODING" />

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0055FF,100:00E5FF&height=120&section=footer" />

**&copy; 2026 ALL-SCRAPE-WEB**

</div>
