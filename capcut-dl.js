#!/usr/bin/env node
/**
 * Name : CapCut Template Scraper (versi lengkap)
 * Creator : nexa
 * Type : Scraper
 * Description : Ambil info template CapCut dari link publik: judul, kreator, cover, jumlah pemakai
 *               dan like, rasio, jumlah klip, tanggal, tagar, template terkait, dan link video
 *               preview. Mendukung banyak link sekaligus, redirect link pendek, retry otomatis,
 *               timeout, unduh dengan progress bar, dan simpan hasil ke JSON.
 * Usage : node capcut-scraper.js "<link>"
 *         node capcut-scraper.js "<link1>" "<link2>" --dl
 *         node capcut-scraper.js --file links.txt --dl --dir hasil --out data.json
 *         Opsi: --dl  --dir <folder>  --out <file.json>  --file <links.txt>  --retry 3
 *               --timeout 20000  --delay 800  --debug  --quiet  --no-color  --help
 * Link yang didukung : capcut.com/tv2/<kode>, /t/<kode>, /template-detail/<slug>/<id>,
 *                      /id/template-detail/..., dan link share lain dari capcut.com
 * Note : Tanpa dependensi (Node 18 ke atas). Data dibaca dari meta tag OpenGraph, JSON-LD, dan
 *        teks halaman publik, yaitu data yang memang disediakan untuk pratinjau saat link dibagikan.
 *        Link CDN bertanda tangan dan kedaluwarsa, jadi unduh segera setelah di-scrape.
 *        Script ini TIDAK menembus captcha atau proteksi bot. Jika diblok, berhenti dan lapor.
 *        Pakai untuk keperluan pribadi dan hormati hak cipta kreator.
 **/
const fs = require('fs');
const path = require('path');

const CREATOR = 'nexa';
const VERSION = '2.0.0';
const UA =
  'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const HOST_OK = /^([\w-]+\.)?capcut\.com$/i;

// ------------------------------------------------------------------ util umum
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  String(s ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const unescapeJs = (s) =>
  String(s ?? '')
    .replace(/\\u002F/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003D/gi, '=')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
const stripTags = (h) =>
  decode(String(h).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
const safeName = (s, n = 40) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, n) || 'capcut';
const stampNow = () => new Date().toISOString().replace(/\D/g, '').slice(2, 14);
const fmtBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`);

/** "6.86K" -> 6860, "1,2 jt" -> 1200000, "6859" -> 6859 */
function parseCount(str) {
  if (!str) return null;
  const m = /([\d][\d.,]*)\s*([KkMmBb]|rb|jt)?/i.exec(String(str));
  if (!m) return null;
  let num = m[1];
  if (/^\d{1,3}([.,]\d{3})+$/.test(num)) num = num.replace(/[.,]/g, '');
  else num = num.replace(',', '.');
  let v = parseFloat(num);
  if (Number.isNaN(v)) return null;
  const u = (m[2] || '').toLowerCase();
  if (u === 'k' || u === 'rb') v *= 1e3;
  else if (u === 'm' || u === 'jt') v *= 1e6;
  else if (u === 'b') v *= 1e9;
  return Math.round(v);
}

// ------------------------------------------------------------------ log
const state = { quiet: false, color: process.stderr.isTTY !== false };
const paint = (c, s) => (state.color ? `\x1b[${c}m${s}\x1b[0m` : s);
const log = {
  info: (m) => !state.quiet && console.error(paint(36, '[info] ') + m),
  ok: (m) => !state.quiet && console.error(paint(32, '[ ok ] ') + m),
  warn: (m) => console.error(paint(33, '[warn] ') + m),
  err: (m) => console.error(paint(31, '[gagal] ') + m),
};

// ------------------------------------------------------------------ http
class CapcutError extends Error {
  constructor(msg, code, status) {
    super(msg);
    this.name = 'CapcutError';
    this.code = code;
    this.status = status;
  }
}

async function fetchTimeout(url, opt = {}, timeout = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    return await fetch(url, { ...opt, signal: ctl.signal });
  } catch (e) {
    if (e.name === 'AbortError') throw new CapcutError(`Timeout ${timeout} ms`, 'TIMEOUT');
    throw new CapcutError(`Jaringan: ${e.cause?.code || e.message}`, 'NETWORK');
  } finally {
    clearTimeout(t);
  }
}

/** GET dengan redirect manual (mencatat rantai) dan retry untuk 429/5xx/jaringan. */
async function get(url, { retry = 3, timeout = 20000, allowAnyHost = false, headers = {} } = {}) {
  const chain = [];
  let cur = url;
  for (let hop = 0; hop < 8; hop++) {
    let res;
    let attempt = 0;
    for (;;) {
      try {
        res = await fetchTimeout(cur, { redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'en,id;q=0.8', ...headers } }, timeout);
        if ((res.status === 429 || res.status >= 500) && attempt < retry) throw new CapcutError(`HTTP ${res.status}`, 'RETRY', res.status);
        break;
      } catch (e) {
        if (attempt >= retry || !['TIMEOUT', 'NETWORK', 'RETRY'].includes(e.code)) throw e;
        attempt++;
        const wait = 700 * 2 ** attempt;
        log.warn(`${e.message}, ulang ke-${attempt} dalam ${wait} ms`);
        await sleep(wait);
      }
    }
    chain.push({ url: cur, status: res.status });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      cur = new URL(res.headers.get('location'), cur).href;
      const host = new URL(cur).hostname;
      if (!allowAnyHost && !HOST_OK.test(host)) throw new CapcutError(`Redirect ke domain lain ditolak: ${host}`, 'HOST');
      continue;
    }
    if (res.status === 403 || res.status === 401) throw new CapcutError(`HTTP ${res.status}: halaman memblok akses otomatis. Script ini tidak menembus proteksi.`, 'BLOCKED', res.status);
    if (!res.ok) throw new CapcutError(`HTTP ${res.status} untuk ${cur}`, 'HTTP', res.status);
    return { html: await res.text(), finalUrl: cur, chain, headers: res.headers };
  }
  throw new CapcutError('Terlalu banyak redirect', 'REDIRECT');
}

// ------------------------------------------------------------------ parser
function meta(html, p) {
  const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const a = new RegExp(`<meta[^>]+(?:property|name)=["']${esc}["'][^>]*?content=["']([^"']*)["']`, 'i').exec(html);
  const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*?(?:property|name)=["']${esc}["']`, 'i').exec(html);
  return decode((a || b || [])[1] || '');
}

function jsonLd(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const j = JSON.parse(m[1].trim());
      out.push(...(Array.isArray(j) ? j : [j]));
    } catch {
      /* abaikan blok rusak */
    }
  }
  return out;
}

/** Cari link mp4/m3u8 apa pun di HTML (termasuk di dalam JSON yang di-escape). */
function findMedia(html) {
  const src = unescapeJs(html);
  const found = new Set();
  const re = /https?:\/\/[^\s"'<>\\)]+?(?:\.mp4|mime_type=video_mp4|\.m3u8)[^\s"'<>\\)]*/gi;
  let m;
  while ((m = re.exec(src))) found.add(decode(m[0]));
  return [...found];
}

function relatedTemplates(html, selfId) {
  const seen = new Map();
  const re = /<a\b[^>]*href=["']([^"']*\/template-detail\/([^/"'?#]+)\/(\d{10,})[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const id = m[3];
    if (id === selfId || seen.has(id)) continue;
    const img = /<img[^>]+(?:data-src|src)=["']([^"']+)["']/i.exec(m[4]);
    seen.set(id, {
      id,
      slug: m[2],
      title: stripTags(m[4]) || m[2].replace(/-/g, ' '),
      url: new URL(decode(m[1]), 'https://www.capcut.com').href,
      thumb: img ? new URL(decode(img[1]), 'https://www.capcut.com').href : '',
    });
  }
  return [...seen.values()];
}

function parse(html, finalUrl) {
  const canonical = decode((/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i.exec(html) || [])[1] || '') || finalUrl;
  const ld = jsonLd(html);
  const ldVideo = ld.find((x) => /VideoObject/i.test(String(x['@type'])));
  const ogTitle = meta(html, 'og:title');
  const pageTitle = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '').trim();
  const desc = meta(html, 'og:description') || meta(html, 'description') || meta(html, 'twitter:description');
  const title = (pageTitle.replace(/\s*[-|]\s*CapCut\s*$/i, '') || ogTitle.replace(/^CapCut template:\s*/i, '') || ldVideo?.name || '').trim();
  const body = stripTags(html);

  const usesM = /([\d][\d.,]*\s*[KkMm]?)\s*uses/i.exec(desc) || /([\d][\d.,]*\s*[KkMm]?)\s*uses/i.exec(body);
  const likesM = /([\d][\d.,]*\s*[KkMm]?)\s*likes?/i.exec(desc) || /([\d][\d.,]*\s*[KkMm]?)\s*likes?/i.exec(body);
  const kreator = (/Check out (.+?)(?:'s|’s) template/i.exec(desc) || [])[1] || ld.find((x) => x.author)?.author?.name || '';
  const media = findMedia(html);
  const ogVideo = meta(html, 'og:video:secure_url') || meta(html, 'og:video:url') || meta(html, 'og:video') || ldVideo?.contentUrl || '';
  const video = ogVideo || media.find((u) => /mp4/i.test(u)) || '';
  const id = (/\/(\d{10,})\/?(?:[?#].*)?$/.exec(canonical) || [])[1] || '';
  const tagar = [...new Set((desc + ' ' + body.slice(0, 2000)).match(/#[\p{L}\p{N}_]{2,30}/gu) || [])].slice(0, 15);
  const klip = (/Requires:\s*(\d+)\s*clips?/i.exec(body) || [])[1];

  return {
    creator: CREATOR,
    status: !!(title || video),
    id,
    url: canonical,
    title,
    kreator,
    deskripsi: desc,
    tagar,
    cover: meta(html, 'og:image') || meta(html, 'twitter:image') || ldVideo?.thumbnailUrl || '',
    coverUkuran: meta(html, 'og:image:width') ? `${meta(html, 'og:image:width')}x${meta(html, 'og:image:height')}` : '',
    pemakai: usesM ? usesM[1].trim() : '',
    pemakaiAngka: usesM ? parseCount(usesM[1]) : null,
    like: likesM ? likesM[1].trim() : '',
    likeAngka: likesM ? parseCount(likesM[1]) : null,
    tanggal: (/\b(20\d{2}-\d{2}-\d{2})\b/.exec(body) || [])[1] || (ldVideo?.uploadDate || '').slice(0, 10),
    kebutuhanKlip: klip ? Number(klip) : null,
    rasio: (/Aspect ratio:\s*(\d+:\d+)/i.exec(body) || [])[1] || '',
    durasi: ldVideo?.duration || '',
    video,
    videoLain: media.filter((u) => u !== video).slice(0, 5),
    terkait: relatedTemplates(html, id),
  };
}

// ------------------------------------------------------------------ inti
function validasiLink(link) {
  let u;
  try {
    u = new URL(String(link).trim());
  } catch {
    throw new CapcutError(`Bukan URL yang valid: ${link}`, 'URL');
  }
  if (!/^https?:$/.test(u.protocol) || !HOST_OK.test(u.hostname)) throw new CapcutError('Link harus dari capcut.com (contoh: https://www.capcut.com/tv2/XXXX/)', 'URL');
  return u.href;
}

async function capcut(link, opt = {}) {
  const url = opt.allowAnyHost ? String(link).trim() : validasiLink(link);
  const { html, finalUrl, chain } = await get(url, opt);
  if (opt.debug) {
    const f = `capcut-debug-${stampNow()}.html`;
    fs.writeFileSync(f, html);
    log.info(`HTML mentah disimpan: ${f}`);
  }
  if (/cf-turnstile|challenge-platform|Just a moment|captcha/i.test(html) && !/og:title/i.test(html)) {
    throw new CapcutError('Halaman meminta verifikasi (captcha/bot check). Script berhenti.', 'BLOCKED');
  }
  const data = parse(html, finalUrl);
  data.link = url;
  data.redirect = chain;
  return data;
}

/** Unduh file dengan progress bar; tulis ke .part lalu ganti nama saat selesai. */
async function download(u, file, { timeout = 60000, retry = 2, onProgress } = {}) {
  let attempt = 0;
  for (;;) {
    const part = `${file}.part`;
    try {
      const res = await fetchTimeout(u, { headers: { 'user-agent': UA, referer: 'https://www.capcut.com/', accept: '*/*' } }, timeout);
      if (!res.ok) throw new CapcutError(`HTTP ${res.status} saat mengunduh`, res.status >= 500 ? 'RETRY' : 'HTTP', res.status);
      const total = Number(res.headers.get('content-length')) || 0;
      const out = fs.createWriteStream(part);
      let got = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        if (!out.write(value)) await new Promise((r) => out.once('drain', r));
        if (onProgress) onProgress(got, total);
      }
      await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
      fs.renameSync(part, file);
      return { file, bytes: got, type: res.headers.get('content-type') || '' };
    } catch (e) {
      try {
        fs.rmSync(part, { force: true });
      } catch {
        /* abaikan */
      }
      if (attempt >= retry || (e.code && !['RETRY', 'TIMEOUT', 'NETWORK'].includes(e.code))) throw e;
      attempt++;
      log.warn(`Unduh gagal (${e.message}), ulang ke-${attempt}`);
      await sleep(900 * attempt);
    }
  }
}

function progressBar(label) {
  let last = 0;
  return (got, total) => {
    const now = Date.now();
    if (state.quiet || now - last < 150) return;
    last = now;
    const w = 24;
    const pct = total ? got / total : 0;
    const fill = total ? Math.round(pct * w) : 0;
    const bar = total ? '#'.repeat(fill) + '-'.repeat(w - fill) : '?'.repeat(w);
    process.stderr.write(`\r${label} [${bar}] ${total ? Math.round(pct * 100) + '%' : ''} ${fmtBytes(got)}${total ? ' / ' + fmtBytes(total) : ''}   `);
  };
}

/** Scrape satu link (dan opsional unduh). Tidak pernah melempar: error dikembalikan di hasil. */
async function proses(link, opt = {}) {
  try {
    const d = await capcut(link, opt);
    if (!d.status) return { ...d, error: 'Data tidak ditemukan di halaman (coba --debug).' };
    if (opt.dl) {
      fs.mkdirSync(opt.dir || '.', { recursive: true });
      const base = path.join(opt.dir || '.', `capcut-${safeName(d.title)}-${(d.id || stampNow()).slice(-6)}-${stampNow()}`);
      if (d.video) {
        const r = await download(d.video, `${base}.mp4`, { onProgress: progressBar('video') });
        if (!state.quiet) process.stderr.write('\n');
        d.fileVideo = r.file;
        d.ukuranVideo = fmtBytes(r.bytes);
        if (!/video|octet/i.test(r.type)) log.warn(`Tipe file tidak biasa: ${r.type}`);
      } else log.warn('Tidak ada link video di halaman ini.');
      if (d.cover) {
        const r = await download(d.cover, `${base}.jpg`, { onProgress: progressBar('cover') });
        if (!state.quiet) process.stderr.write('\n');
        d.fileCover = r.file;
      }
    }
    return d;
  } catch (e) {
    return { creator: CREATOR, status: false, link: String(link), error: e.message, kode: e.code || 'ERR' };
  }
}

async function banyak(links, opt = {}) {
  const hasil = [];
  const unik = [...new Set(links.map((l) => l.trim()).filter(Boolean))];
  for (let i = 0; i < unik.length; i++) {
    log.info(`(${i + 1}/${unik.length}) ${unik[i]}`);
    const r = await proses(unik[i], opt);
    r.status ? log.ok(`${r.title || r.id} | ${r.kreator} | ${r.pemakai} pemakai`) : log.err(`${r.link}: ${r.error}`);
    hasil.push(r);
    if (i < unik.length - 1) await sleep(opt.delay ?? 800);
  }
  return { creator: CREATOR, versi: VERSION, total: hasil.length, berhasil: hasil.filter((x) => x.status).length, hasil };
}

module.exports = { capcut, proses, banyak, download, parse, parseCount, creator: CREATOR };

// ------------------------------------------------------------------ CLI
const HELP = `CapCut Template Scraper v${VERSION} (creator: ${CREATOR})

Pakai:
  node capcut-scraper.js "<link>" ["<link2>" ...] [opsi]
  node capcut-scraper.js --file links.txt [opsi]

Opsi:
  --dl             unduh video preview dan cover
  --dir <folder>   folder tujuan unduhan (default: folder saat ini)
  --out <file>     simpan hasil ke JSON
  --file <file>    baca daftar link dari file (satu link per baris, # = komentar)
  --retry <n>      jumlah ulang jika gagal (default 3)
  --timeout <ms>   batas waktu request (default 20000)
  --delay <ms>     jeda antar link (default 800)
  --debug          simpan HTML mentah
  --quiet          matikan log
  --no-color       matikan warna
  --help           bantuan ini`;

if (require.main === module) {
  (async () => {
    const argv = process.argv.slice(2);
    const flags = new Set(['dl', 'debug', 'quiet', 'no-color', 'help']);
    const opt = {};
    const links = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a.startsWith('--')) {
        const k = a.slice(2);
        if (flags.has(k)) opt[k] = true;
        else opt[k] = argv[++i];
      } else links.push(a);
    }
    if (opt.help) return console.log(HELP);
    if (opt['no-color']) state.color = false;
    if (opt.quiet) state.quiet = true;
    if (opt.file) {
      if (!fs.existsSync(opt.file)) throw new Error(`File tidak ada: ${opt.file}`);
      links.push(...fs.readFileSync(opt.file, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#')));
    }
    if (!links.length) {
      console.log(HELP);
      process.exit(1);
    }
    const o = {
      dl: !!opt.dl,
      dir: opt.dir,
      debug: !!opt.debug,
      retry: opt.retry !== undefined ? Number(opt.retry) : 3,
      timeout: opt.timeout !== undefined ? Number(opt.timeout) : 20000,
      delay: opt.delay !== undefined ? Number(opt.delay) : 800,
      allowAnyHost: process.env.CAPCUT_ALLOW_ANY_HOST === '1',
    };
    const res = links.length === 1 ? await proses(links[0], o) : await banyak(links, o);
    const json = JSON.stringify(res, null, 2);
    if (opt.out) {
      fs.writeFileSync(opt.out, json);
      log.ok(`Tersimpan: ${opt.out} (creator: ${CREATOR})`);
    } else console.log(json);
    const gagal = links.length === 1 ? !res.status : res.berhasil === 0;
    process.exit(gagal ? 1 : 0);
  })().catch((e) => {
    log.err(e.message);
    process.exit(1);
  });
}
