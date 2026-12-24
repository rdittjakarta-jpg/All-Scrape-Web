#!/usr/bin/env node
/**
 * ANIMEIN SCRAPER  (animeinweb.com)
 * Creator : nexa
 *
 * Ambil daftar anime, detail, semua episode, dan LINK STREAM tiap episode
 * (embed + direct per kualitas) lewat API seluler AnimeIn (JSON, tanpa scraping HTML).
 *
 * Instal   : tidak butuh paket apa pun (Node 18+).
 * Jalankan : node animein-scraper.js [opsi]
 *
 * Pilih apa yang diambil (salah satu; tanpa pilihan = katalog beranda):
 *   --ongoing           hanya anime yang sedang tayang (ONGOING) dari beranda
 *   --search "a,b,c"    cari berdasarkan kata kunci (pisah koma untuk banyak kata)
 *   --id 1234,5678      ambil anime berdasarkan ID langsung
 *   --explore           jelajahi katalog halaman demi halaman (lihat --pages)
 *   --pages N           jumlah halaman untuk --explore (default 3, tiap halaman ~60 anime)
 *
 * Opsi lain:
 *   --limit N           batasi N anime (untuk uji atau per batch)
 *   --offset N          mulai dari anime ke-N (bersama --limit untuk bagi per batch: --limit 200 --offset 200)
 *   --no-stream         tanpa link stream (hanya daftar episode)
 *   --resume            lewati anime yang semua episodenya sudah punya link stream
 *   --refresh           ambil ulang semua link stream (kalau link lama sudah mati)
 *   --anime N           jumlah anime diproses bersamaan        (default 3)
 *   --concurrency N     jumlah episode diproses bersamaan      (default 4)
 *   --delay MS          jeda antar-permintaan episode          (default 100)
 *   --out FILE          file hasil                             (default animein.json)
 *   --new               mulai file baru (abaikan hasil lama; default: digabung)
 *   --api URL           alamat API (atau env ANIMEIN_API_URL, mis. Cloudflare Worker proxy)
 *   --help              tampilkan bantuan ini
 *
 * Hasil digabung ke file yang sama, jadi bisa dijalankan berulang dengan kata kunci berbeda.
 * Bila muncul HTTP 403/429/503, IP kamu kemungkinan diblokir: pakai proxy lewat --api / ANIMEIN_API_URL.
 * Pakai untuk keperluan pribadi/belajar dan hormati aturan situs sumber.
 */
const fs = require("fs");

const CREATOR = "nexa";
const SITE = "https://animeinweb.com";

const args = process.argv.slice(2);
const flag = n => args.includes(`--${n}`);
const opt = (n, fb) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fb;
};

const API = String(opt("api", process.env.ANIMEIN_API_URL || "https://xyz-api.animein.net")).replace(/\/+$/, "");
const OUTPUT = String(opt("out", "animein.json"));
const AUTH = { id_user: "0", key_client: "guest", apk_ver: "5.2.2" };
const HEADERS = { "User-Agent": "okhttp/4.12.0", apk_ver: "5.2.2", Accept: "application/json" };
const PAGE_SIZE = 60;
const EPISODE_PAGE_SIZE = 30;
const MAX_EPISODE_PAGES = 60;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const short = (t, n = 38) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const clean = v => String(v ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const toNumber = v => {
  const m = String(v ?? "").replace(",", ".").match(/-?\d+(?:\.\d+)?/);
  const n = m ? Number(m[0]) : NaN;
  return Number.isFinite(n) ? n : null;
};
const qualityRank = v => Number(String(v ?? "").replace(/\D/g, "")) || 0;
const pick = (o, ...keys) => {
  for (const k of keys) {
    const v = o?.[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
};

async function retry(fn, { tries = 3, base = 800 } = {}) {
  let last;
  for (let t = 1; t <= tries; t++) {
    try {
      return await fn(t);
    } catch (e) {
      last = e;
      if ([400, 404].includes(e.status)) break; // percobaan ulang tidak akan membantu
      if (t < tries) await sleep(base * t);
    }
  }
  throw last;
}

async function pool(items, size, fn) {
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const idx = next++;
      await fn(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
}

// ------------------------------------------------------------------------------------------
// API
// ------------------------------------------------------------------------------------------
async function api(path, params = {}) {
  const url = new URL(path, `${API}/`);
  for (const [k, v] of Object.entries({ ...AUTH, ...params })) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  return retry(async () => {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      const blocked = [403, 429, 503].includes(res.status);
      const err = new Error(
        `Respons bukan JSON (HTTP ${res.status}).${blocked ? " IP kemungkinan diblokir: pakai proxy lewat --api atau env ANIMEIN_API_URL." : ` Cuplikan: ${clean(text.replace(/<[^>]+>/g, " ")).slice(0, 100)}`}`
      );
      err.status = res.status;
      throw err;
    }
    if (!res.ok || !body || body.error || (body.status && body.status !== 200)) {
      const err = new Error(`API: ${body?.message || body?.error || `HTTP ${res.status}`}`);
      err.status = Number(body?.status) || res.status;
      throw err;
    }
    return body.data;
  });
}

// ------------------------------------------------------------------------------------------
// Pemetaan field (toleran terhadap beda nama field)
// ------------------------------------------------------------------------------------------
function absUrl(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  try {
    const u = new URL(s, `${API}/`);
    u.pathname = u.pathname.replace(/\/{2,}/g, "/"); // API kadang mengirim "host//assets/..."
    return u.href;
  } catch {
    return null;
  }
}

function genresOf(v) {
  if (!v) return [];
  const arr = Array.isArray(v) ? v : String(v).split(/[,|]/);
  const out = [];
  for (const g of arr) {
    const n = clean(typeof g === "object" && g ? pick(g, "name", "title", "genre", "label") : g);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

const posterOf = m => absUrl(pick(m, "image_poster", "poster", "image_cover", "cover", "image", "thumbnail", "thumb", "img"));

function yearOf(m) {
  const direct = toNumber(pick(m, "year", "release_year", "tahun"));
  if (direct && direct > 1900 && direct < 2100) return direct;
  const hit = String(pick(m, "aired", "release_date", "date_release", "season", "premiered") || "").match(/\b(19|20)\d{2}\b/);
  return hit ? Number(hit[0]) : null;
}

function scoreOf(m) {
  const n = toNumber(pick(m, "score", "rating", "rate", "mal_score"));
  return n && n > 0 && n <= 10 ? n : null;
}

function card(m) {
  const id = pick(m, "id", "id_movie", "movie_id");
  const title = clean(pick(m, "title", "name", "judul"));
  if (id == null || !title) return null;
  return {
    id: String(id),
    title,
    poster: posterOf(m),
    status: clean(pick(m, "status") ?? "") || null,
    genres: genresOf(pick(m, "genre", "genres")),
    score: scoreOf(m),
  };
}

function cardsOf(list) {
  const out = new Map();
  for (const m of list ?? []) {
    const c = card(m);
    if (c && !out.has(c.id)) out.set(c.id, c);
  }
  return [...out.values()];
}

// ------------------------------------------------------------------------------------------
// Daftar anime
// ------------------------------------------------------------------------------------------
async function listHome({ ongoingOnly = false } = {}) {
  console.log("Mengambil katalog beranda...");
  const data = await api("/3/2/home/hot", { page: 0 });
  let list = data?.movie ?? [];
  if (ongoingOnly) list = list.filter(m => String(m?.status ?? "").toUpperCase() === "ONGOING");
  return cardsOf(list);
}

async function listSearch(keywords) {
  const found = new Map();
  for (const kw of keywords) {
    try {
      const data = await api("/3/2/explore/movie", { page: 0, sort: "latest", keyword: kw });
      const list = cardsOf(data?.movie);
      console.log(`  "${kw}": ${list.length} anime`);
      list.forEach(c => found.has(c.id) || found.set(c.id, c));
    } catch (e) {
      console.log(`  "${kw}": gagal (${e.message})`);
    }
  }
  return [...found.values()];
}

async function listExplore(pages) {
  const found = new Map();
  for (let page = 0; page < pages; page++) {
    try {
      const data = await api("/3/2/explore/movie", { page, sort: "latest" });
      const list = cardsOf(data?.movie);
      console.log(`  halaman ${page + 1}: ${list.length} anime`);
      list.forEach(c => found.has(c.id) || found.set(c.id, c));
      if (list.length < PAGE_SIZE / 2) break;
    } catch (e) {
      console.log(`  halaman ${page + 1}: gagal (${e.message})`);
      break;
    }
  }
  return [...found.values()];
}

// ------------------------------------------------------------------------------------------
// Detail + episode
// ------------------------------------------------------------------------------------------
function episodeNumber(e, title) {
  const n = toNumber(pick(e, "number", "episode_number", "episode", "eps", "no"));
  if (n != null) return n;
  return toNumber((String(title).match(/(?:episode|eps?)\s*([\d.]+)/i) || [])[1]) ?? toNumber(title);
}

async function allEpisodes(id) {
  const out = [];
  const seen = new Set();
  for (let page = 0; page < MAX_EPISODE_PAGES; page++) {
    const data = await api(`/3/2/movie/episode/${encodeURIComponent(id)}`, { page });
    const list = data?.episode ?? [];
    for (const e of list) {
      const eid = pick(e, "id", "id_episode", "episode_id");
      if (eid == null || seen.has(String(eid))) continue;
      seen.add(String(eid));
      const title = clean(pick(e, "title", "name", "episode_title") ?? "") || `Episode ${out.length + 1}`;
      out.push({ id: String(eid), number: episodeNumber(e, title), title });
    }
    if (list.length < EPISODE_PAGE_SIZE) break;
  }
  out.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  out.forEach((e, i) => {
    if (e.number == null) e.number = i + 1;
  });
  return out;
}

async function getDetail(id) {
  const data = await api(`/3/2/movie/detail/${encodeURIComponent(id)}`);
  const m = data?.movie && !Array.isArray(data.movie) && typeof data.movie === "object" ? data.movie : data;
  const title = clean(pick(m, "title", "name", "judul"));
  if (!title) throw new Error("anime tidak ditemukan / format data tidak dikenali");
  const episodes = await allEpisodes(id);
  return {
    id: String(id),
    title,
    poster: posterOf(m),
    synopsis: clean(pick(m, "synopsis", "sinopsis", "description", "desc", "overview") ?? "").replace(/<[^>]+>/g, "") || null,
    genres: genresOf(pick(m, "genre", "genres")),
    score: scoreOf(m),
    status: clean(pick(m, "status") ?? "") || null,
    studio: clean(pick(m, "studio", "studios") ?? "") || null,
    year: yearOf(m),
    total_episodes: toNumber(pick(m, "total_episode", "total_episodes", "episode_total", "episodes")) ?? (episodes.length || null),
    episode_count: episodes.length,
    episodes,
  };
}

// ------------------------------------------------------------------------------------------
// Link stream per episode
// ------------------------------------------------------------------------------------------
const typeOf = u => (/\.m3u8(\?|$)/i.test(u) ? "hls" : /\.mpd(\?|$)/i.test(u) ? "dash" : "mp4");

async function getStreams(epId) {
  const data = await api(`/3/2/episode/streamnew/${encodeURIComponent(epId)}`);
  if (!data?.episode) return null;
  const servers = (data.server ?? []).filter(s => s?.link).sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));

  const embed = servers.filter(s => s.type === "semi").map(s => ({ name: clean(pick(s, "name", "server", "title") ?? "") || null, url: s.link }));
  const qualities = {};
  for (const s of servers) if (s.type === "direct" && s.quality && !qualities[s.quality]) qualities[s.quality] = s.link;
  const extra = servers.filter(s => s.type !== "semi" && s.type !== "direct").map(s => ({ type: s.type ?? null, quality: s.quality ?? null, url: s.link }));

  const heights = Object.keys(qualities).sort((a, b) => qualityRank(b) - qualityRank(a));
  // Bawaan 720p (hemat kuota); kalau tidak ada, ambil kualitas tengah.
  const def = heights.find(h => qualityRank(h) === 720) || heights[Math.floor(heights.length / 2)] || heights[0];
  const best = def ? qualities[def] : null;
  const url = best || embed[0]?.url || null;
  if (!url) return null;
  return {
    stream_url: url,
    stream_type: best ? typeOf(best) : "embed",
    ...(heights.length ? { qualities } : {}),
    ...(embed.length ? { embed } : {}),
    ...(extra.length ? { extra } : {}),
  };
}

async function attachStreams(anime, { concurrency, delay, refresh }) {
  const todo = anime.episodes.filter(e => refresh || !e.stream_url);
  let added = 0;
  await pool(todo, concurrency, async ep => {
    try {
      const s = await getStreams(ep.id);
      if (s) {
        for (const k of ["stream_url", "stream_type", "qualities", "embed", "extra"]) delete ep[k];
        Object.assign(ep, s);
        delete ep.stream_error;
        added += 1;
      } else {
        ep.stream_error = "tidak ada link stream untuk episode ini";
      }
    } catch (e) {
      ep.stream_error = e.message;
    }
    if (delay) await sleep(delay);
  });
  anime.stream_count = anime.episodes.filter(e => e.stream_url).length;
  return added;
}

// ------------------------------------------------------------------------------------------
// Simpan / bantuan
// ------------------------------------------------------------------------------------------
let carry = []; // anime lama yang tetap disimpan (digabung)
function saveFile(results) {
  const list = [...carry, ...results.filter(Boolean)];
  const data = {
    creator: CREATOR,
    source: SITE,
    generated_at: new Date().toISOString(),
    total_anime: list.length,
    total_episodes: list.reduce((s, a) => s + (a.episode_count || 0), 0),
    total_streams: list.reduce((s, a) => s + a.episodes.filter(e => e.stream_url).length, 0),
    anime: list,
  };
  const tmp = `${OUTPUT}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, OUTPUT); // tulis aman: file lama tidak rusak bila berhenti di tengah
}

function printHelp() {
  const m = fs.readFileSync(__filename, "utf8").match(/\/\*\*([\s\S]*?)\*\//);
  console.log(m ? m[1].replace(/^ \* ?/gm, "").trim() : "Lihat komentar di awal file.");
}

// ------------------------------------------------------------------------------------------
async function main() {
  if (flag("help") || flag("h")) return printHelp();

  console.log("================================");
  console.log(" ANIMEIN SCRAPER  |  creator: " + CREATOR);
  console.log("================================");

  const limit = Number(opt("limit", 0)) || 0;
  const animePar = Math.max(1, Number(opt("anime", 3)) || 3);
  const concurrency = Math.max(1, Number(opt("concurrency", 4)) || 4);
  const delay = Math.max(0, Number(opt("delay", 100)) || 0);
  const wantStreams = !flag("no-stream");
  const refresh = flag("refresh");
  const resume = flag("resume");
  const started = Date.now();

  // 1) Tentukan daftar anime
  let cards;
  const searchArg = opt("search", null);
  const idArg = opt("id", null);
  if (idArg) {
    cards = String(idArg).split(",").map(s => s.trim()).filter(s => /^\d{1,12}$/.test(s)).map(id => ({ id, title: `#${id}`, poster: null, status: null, genres: [], score: null }));
  } else if (searchArg) {
    const kws = String(searchArg).split(",").map(s => s.trim()).filter(Boolean);
    console.log("Mencari:", kws.join(" | "));
    cards = await listSearch(kws);
  } else if (flag("explore")) {
    console.log("Menjelajah katalog...");
    cards = await listExplore(Math.max(1, Number(opt("pages", 3)) || 3));
  } else {
    cards = await listHome({ ongoingOnly: flag("ongoing") });
  }
  console.log("Anime ditemukan:", cards.length);
  const offset = Math.max(0, Number(opt("offset", 0)) || 0);
  if (offset || limit) cards = cards.slice(offset, limit ? offset + limit : undefined);
  if (!cards.length) return console.log("Tidak ada anime untuk diproses.");

  // 2) Muat hasil lama (digabung)
  let previous = new Map();
  if (!flag("new")) {
    try {
      const old = JSON.parse(fs.readFileSync(OUTPUT, "utf8"));
      previous = new Map((old.anime || []).map(a => [String(a.id), a]));
      console.log("Hasil sebelumnya dimuat:", previous.size, "anime");
    } catch {}
  }
  const ids = new Set(cards.map(c => c.id));
  carry = [...previous.values()].filter(a => !ids.has(String(a.id)));

  // 3) Proses paralel
  const results = new Array(cards.length);
  const total = cards.length;
  await pool(cards, animePar, async (c, idx) => {
    const tag = `[${idx + 1}/${total}]`;
    const prev = previous.get(c.id);
    try {
      if (resume && !refresh && prev?.episodes?.length && (!wantStreams || prev.episodes.every(e => e.stream_url))) {
        results[idx] = { ...prev, title: c.title.startsWith("#") ? prev.title : c.title };
        console.log(`${tag} ${short(prev.title)} -> lewati (lengkap, ${prev.episodes.length} eps)`);
        saveFile(results);
        return;
      }

      const d = await getDetail(c.id);
      const anime = {
        ...d,
        status: d.status ?? c.status,
        score: d.score ?? c.score,
        genres: d.genres.length ? d.genres : c.genres,
        poster: d.poster ?? c.poster,
        creator: CREATOR,
      };

      // Bawa link stream lama (kecuali --refresh)
      if (prev && !refresh) {
        const byId = new Map((prev.episodes || []).map(e => [e.id, e]));
        anime.episodes = anime.episodes.map(e => {
          const o = byId.get(e.id);
          return o?.stream_url ? { ...e, ...Object.fromEntries(["stream_url", "stream_type", "qualities", "embed", "extra"].filter(k => o[k] !== undefined).map(k => [k, o[k]])) } : e;
        });
      }

      let added = 0;
      if (wantStreams) added = await attachStreams(anime, { concurrency, delay, refresh });
      anime.stream_count = anime.episodes.filter(e => e.stream_url).length;

      results[idx] = anime;
      saveFile(results);
      console.log(`${tag} ${short(anime.title)} -> ${anime.episode_count} eps, stream ${anime.stream_count} (baru ${added})`);
    } catch (e) {
      console.log(`${tag} ${short(c.title)} -> ERROR: ${e.message}`);
      if (prev) results[idx] = prev; // jangan hilangkan data lama
      saveFile(results);
    }
  });

  const list = results.filter(Boolean);
  const eps = list.reduce((s, a) => s + (a.episode_count || 0), 0);
  const streams = list.reduce((s, a) => s + a.episodes.filter(e => e.stream_url).length, 0);
  const noStream = list.filter(a => wantStreams && a.episode_count > 0 && a.stream_count < a.episode_count).length;
  console.log("\n================================");
  console.log("SELESAI dalam", Math.round((Date.now() - started) / 1000), "detik  |  creator:", CREATOR);
  console.log("Anime diproses:", list.length, `(total di file: ${carry.length + list.length})`);
  console.log("Episode:", eps);
  console.log("Episode dengan link stream:", streams);
  if (noStream) console.log(`Anime dengan episode tanpa stream: ${noStream} -> jalankan lagi dengan --resume`);
  console.log("File:", OUTPUT);
  console.log("================================");
}

if (require.main === module) {
  main().catch(e => {
    console.error("SCRAPER ERROR:", e.message || e);
    process.exitCode = 1;
  });
}

module.exports = { api, getDetail, getStreams, listHome, listSearch, listExplore, CREATOR };
