// =====================================================================
// Portal Belajar Vibe Coding — js/app.js (GitHub Pages SPA + GAS REST API)
// Scale Turbo + Instant UX: boot 0 ms (localStorage), SWR, deduplikasi RPC in-flight,
// Optimistic UI + rollback, filter lokal 0 RPC, auto-drain antrean notifikasi.
// =====================================================================

// ===== BLOK: CORE (state, panggil, toast, util) =====
const LS_BOOT = 'vbc_boot_v1';
const SS_SWR_PFX = 'vbc_swr_v2_';
const SS_QR = 'vbc_qr_v1';
const TTL_BOOT = 10 * 60 * 1000;
const TTL_QR = 15 * 60 * 1000;
const TTL_AWAL = 45 * 1000;
const TTL_ADMIN = 30 * 1000;
const TTL_KONTEN = 45 * 1000;
const TTL_DETAIL = 2 * 60 * 1000;

const AppState = {
  token: '',
  profil: null,
  konfig: null,
  jalur: [],
  pengumuman: [],
  materiTerbaru: [],
  ringkasan: null,
  tsAwal: 0,
  currentJalurId: '',
  currentMateriId: '',
  daftarMateri: [],
  progressMap: {},
  punyaAkses: false,
  detailCache: {},
  filterLevel: 'SEMUA',
  qJalur: '',
  sudahIsiMasukan: false
};
try { AppState.token = sessionStorage.getItem('vbc_token') || ''; } catch (e) {}

const $ = function (id) { return document.getElementById(id); };
const $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
const esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
};
const rupiah = function (n) { return 'Rp ' + Number(n || 0).toLocaleString('id-ID'); };
const tgl = function (iso) { if (!iso) return '—'; const d = new Date(iso); if (isNaN(d)) return '—'; return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }); };
const jam = function (iso) { if (!iso) return ''; const d = new Date(iso); if (isNaN(d)) return ''; return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB'; };
const tglJam = function (iso) { const t = tgl(iso); const j = jam(iso); return j ? t + ', ' + j : t; };
function ikon(n, cls) { return '<svg class="ic' + (cls ? ' ' + cls : '') + '"><use href="#i-' + n + '"/></svg>'; }
function inisial(nama) {
  const p = String(nama || '?').trim().split(/\s+/);
  return ((p[0] || '?').charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : '')).toUpperCase();
}
function fmtDurasi(menit) {
  const m = Math.max(0, Math.round(Number(menit) || 0));
  if (m < 60) return m + 'm';
  const j = Math.floor(m / 60), s = m % 60;
  return j + 'j' + (s ? ' ' + (s < 10 ? '0' : '') + s + 'm' : '');
}
function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
function ssGet(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } }
function ssSet(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) {} }
function debounce(fn, ms) { let t; return function () { clearTimeout(t); const a = arguments, self = this; t = setTimeout(function () { fn.apply(self, a); }, ms); }; }

let _loading = 0;
function showLoading(on) {
  _loading += on ? 1 : -1;
  if (_loading < 0) _loading = 0;
  const el = $('loading-overlay');
  if (el) el.hidden = _loading === 0;
}

function toast(pesan, tipe) {
  const root = $('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast' + (tipe ? ' ' + tipe : '');
  el.innerHTML = ikon(tipe === 'err' ? 'alert' : (tipe === 'ok' ? 'check-c' : 'help')) + '<span>' + esc(pesan) + '</span>';
  root.appendChild(el);
  setTimeout(function () { el.remove(); }, 4500);
}

function setBtnLoading(btn, on, teks) {
  if (!btn) return;
  if (on) { btn.dataset.teksAsli = btn.innerHTML; btn.classList.add('loading'); btn.disabled = true; if (teks) btn.textContent = teks; }
  else { btn.classList.remove('loading'); btn.disabled = false; if (btn.dataset.teksAsli) { btn.innerHTML = btn.dataset.teksAsli; delete btn.dataset.teksAsli; } }
}

/**
 * Pembungkus seragam panggilan server. Kontrak respons { ok, data, pesan, nq?, ms? }.
 * opts.silent  : tanpa overlay spinner penuh (refresh latar belakang).
 * opts.noToast : jangan tampilkan toast bila gagal (refresh senyap).
 * Panggilan BACA identik yang berjalan serentak disatukan menjadi 1 RPC (deduplikasi in-flight).
 */
/** Telemetri klien (Prinsip 0): pantau durasi total, waktu server, latensi jaringan, dan rasio cache hit. */
const Perf = window.Perf = {
  log: [],
  catat: function (aksi, totalMs, serverMs, cached, ok) {
    const netMs = serverMs != null ? Math.max(0, totalMs - serverMs) : null;
    this.log.push({ aksi: aksi, totalMs: totalMs, serverMs: serverMs, netMs: netMs, cached: !!cached, ok: !!ok, ts: Date.now() });
    if (this.log.length > 60) this.log.shift();
  },
  ringkas: function () {
    const n = this.log.length;
    if (!n) return { jumlah: 0 };
    let tot = 0, srv = 0, srvN = 0, hit = 0;
    this.log.forEach(function (x) {
      tot += x.totalMs;
      if (x.serverMs != null) { srv += x.serverMs; srvN++; }
      if (x.cached) hit++;
    });
    return {
      jumlah: n, rataTotalMs: Math.round(tot / n),
      rataServerMs: srvN ? Math.round(srv / srvN) : 0,
      cacheHit: hit + '/' + n
    };
  }
};

function buatReqId_() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** Hash ringan FNV-1a untuk mendeteksi perubahan payload SWR (cegah re-render DOM identik). */
function hashRingan_(obj) {
  let s = '';
  try { s = JSON.stringify(obj); } catch (e) { return String(Date.now()); }
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + ':' + s.length;
}

/** Lookup O(1) jalur by ID (diperbarui otomatis saat AppState.jalur berubah). */
let _jalurMapRef = null, _jalurMap = {};
function jalurById(id) {
  if (_jalurMapRef !== AppState.jalur) {
    _jalurMap = {};
    (AppState.jalur || []).forEach(function (j) { _jalurMap[j.JalurID] = j; });
    _jalurMapRef = AppState.jalur;
  }
  return _jalurMap[id] || null;
}

/** Tombol paginasi lokal 0 RPC untuk tabel besar (render bertahap per 50 baris). */
const PAGE_STEP = 50;
function renderMoreBar(elId, tampil, total, onMore) {
  const el = $(elId);
  if (!el) return;
  if (total <= tampil) { el.hidden = true; el.innerHTML = ''; return; }
  const sisa = total - tampil;
  const tambah = Math.min(PAGE_STEP, sisa);
  el.hidden = false;
  el.innerHTML = '<span class="muted">Menampilkan ' + tampil + ' dari ' + total + ' baris</span>' +
    '<button type="button" class="btn btn-secondary btn-sm">Tampilkan ' + tambah + ' lagi</button>';
  el.querySelector('button').onclick = onMore;
}

const RPC_BACA = {
  konfigPublik: 1, muatAwal: 1, daftarJalur: 1, detailJalur: 1, daftarPengumuman: 1, daftarPembayaranSaya: 1, daftarMasukanSaya: 1,
  ambilGambarQr: 1, adminRingkasan: 1, adminDaftarPembayaran: 1, adminBootVerifikasi: 1, adminDaftarKode: 1,
  adminDaftarPengguna: 1, adminDaftarMateri: 1, adminDaftarMasukan: 1, progresSaya: 1, adminAmbilPengaturanWa: 1, adminBuktiPreview: 1, batchPanggil: 1
};
// Aksi baca yang didukung batchPanggil server (otomatis digabung dalam 1 tick event-loop -> maks 10 per POST)
const BATCH_BACA = {
  konfigPublik: 1, muatAwal: 1, daftarJalur: 1, detailJalur: 1, daftarPengumuman: 1, daftarPembayaranSaya: 1, daftarMasukanSaya: 1,
  progresSaya: 1, adminRingkasan: 1, adminDaftarPembayaran: 1, adminBootVerifikasi: 1, adminDaftarKode: 1,
  adminDaftarPengguna: 1, adminDaftarMateri: 1, adminDaftarMasukan: 1, adminAmbilPengaturanWa: 1
};
const _inflight = {};
let _writeEpoch = 0;
let _batchAntre = null;

function ambilGasUrl_() {
  return String((window.APP_CONFIG && window.APP_CONFIG.GAS_URL) || '').trim();
}
function gasUrlValid_() {
  const u = ambilGasUrl_();
  return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/i.test(u) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/exec$/i.test(u);
}

/** Simpan token sesi baru (sliding session turbo2 §3.8 / §4.1). */
function simpanTokenSesi_(tok) {
  if (!tok || tok === AppState.token) return;
  AppState.token = tok;
  try { sessionStorage.setItem('vbc_token', tok); } catch (e) {}
}

/** Hangatkan server ringan (?w=boot|admin, mode no-cors, cooldown 4 mnt di sessionStorage — turbo2 §4.1). */
function hangatkanServer_(lingkup) {
  try {
    if (!gasUrlValid_()) return;
    const scope = lingkup || 'boot';
    const k = 'vbc_warm_' + scope;
    const t = Number(sessionStorage.getItem(k) || 0);
    if (Date.now() - t < 240000) return;
    sessionStorage.setItem(k, String(Date.now()));
    fetch(ambilGasUrl_() + '?w=' + encodeURIComponent(scope), { mode: 'no-cors' }).catch(function () {});
  } catch (e) {}
}

/** Ekstrak argumen non-token untuk batchPanggil (cocok dengan bangunArgsBaca_ di Kode.gs). */
function ekstrakBatchArgs_(nama, args) {
  args = Array.isArray(args) ? args : [];
  if (nama === 'konfigPublik') return [];
  if (nama === 'detailJalur') return [args[0]];
  if (nama === 'progresSaya') return [args[1]];
  if (nama === 'adminDaftarPembayaran' || nama === 'adminDaftarKode' || nama === 'adminDaftarPengguna') return [args[1], args[2]];
  return [];
}

/** Kirim semua panggilan baca yang masuk pada tik yang sama sebagai 1 batchPanggil (maks 10 — turbo2 §4.2). */
function kirimAntreBatch_() {
  const antre = _batchAntre;
  _batchAntre = null;
  if (!antre || !antre.length) return;
  while (antre.length) {
    const paket = antre.splice(0, 10);
    if (paket.length === 1) {
      const item = paket[0];
      panggilLangsung_(item.nama, item.args, item.kunci, item.cb, item.opts);
      continue;
    }
    (function (grup) {
      const semuaSilent = grup.every(function (x) { return x.cb.silent; });
      const semuaNoToast = grup.every(function (x) { return x.cb.noToast; });
      const calls = grup.map(function (x) {
        const o = { fn: x.nama, args: ekstrakBatchArgs_(x.nama, x.args) };
        if (x.opts && x.opts.fresh) o._fresh = true;
        return o;
      });
      panggilLangsung_('batchPanggil', [AppState.token, calls], '', {
        silent: semuaSilent,
        noToast: semuaNoToast,
        ok: function (hasilList) {
          const arr = Array.isArray(hasilList) ? hasilList : [];
          grup.forEach(function (x, idx) {
            const sub = arr[idx] || { ok: false, pesan: 'Respons batch tidak lengkap.' };
            if (sub.tokenBaru) simpanTokenSesi_(sub.tokenBaru);
            if (sub.nq) jadwalkanDrain();
            const daftar = x.kunci ? (_inflight[x.kunci] || [x.cb]) : [x.cb];
            if (x.kunci) delete _inflight[x.kunci];
            daftar.forEach(function (c) {
              if (!c.silent) showLoading(false);
              if (sub.ok) {
                if (c.ok) c.ok(sub.data, sub.pesan, sub);
              } else {
                const msg = sub.pesan || (sub.error && sub.error.message) || 'Terjadi kesalahan sistem.';
                if ((sub.error && sub.error.code === 'AUTH_REQUIRED') || sesiDitolak(msg)) { paksaKeluar(msg); return; }
                if (!c.noToast) toast(msg, 'err');
                if (c.err) c.err(sub);
              }
            });
          });
        },
        err: function (er) {
          grup.forEach(function (x) {
            const daftar = x.kunci ? (_inflight[x.kunci] || [x.cb]) : [x.cb];
            if (x.kunci) delete _inflight[x.kunci];
            daftar.forEach(function (c) {
              if (!c.silent) showLoading(false);
              if (!c.noToast && semuaNoToast) toast((er && er.pesan) || 'Koneksi server gagal.', 'err');
              if (c.err) c.err(er);
            });
          });
        }
      }, { silent: true, noToast: semuaNoToast, retry: 2, _suppressLoadEnd: true });
    })(paket);
  }
}

/**
 * Klien REST API GAS standar turbo2 (§4.1):
 * - POST text/plain (tanpa preflight OPTIONS)
 * - Deduplikasi in-flight + _writeEpoch + auto-batcher per tik (maks 10 baca)
 * - Sliding session tokenBaru, auto-retry SERVER_BUSY (tulis & baca) & jaringan (baca saja)
 * - Dukungan opts.sesudah (tulis + baca 1 panggilan) dan opts.fresh (lewati L2)
 */
function panggil(nama, args, onOk, onErr, opts) {
  opts = opts || {};
  const adalahBaca = !!RPC_BACA[nama];
  const mutasi = !adalahBaca && nama !== 'drainAntrianNotif';
  if (mutasi) _writeEpoch++;
  const cb = { ok: onOk, err: onErr, silent: !!opts.silent, noToast: !!opts.noToast };
  const kunci = adalahBaca ? (_writeEpoch + '|' + nama + '|' + (opts.fresh ? 'F|' : '') + JSON.stringify(args || [])) : '';
  if (!cb.silent) showLoading(true);
  if (kunci && _inflight[kunci]) { _inflight[kunci].push(cb); return; }
  if (kunci) _inflight[kunci] = [cb];

  const bisaBatch = !!BATCH_BACA[nama] && !opts.noBatch && !opts.sesudah && (nama === 'konfigPublik' || !!AppState.token);
  if (bisaBatch) {
    if (!_batchAntre) { _batchAntre = []; setTimeout(kirimAntreBatch_, 0); }
    _batchAntre.push({ nama: nama, args: args || [], kunci: kunci, cb: cb, opts: opts });
    return;
  }
  panggilLangsung_(nama, args, kunci, cb, opts);
}

function panggilLangsung_(nama, args, kunci, cb, opts) {
  opts = opts || {};
  const adalahBaca = !!RPC_BACA[nama];
  const mutasi = !adalahBaca && nama !== 'drainAntrianNotif';

  function selesai(fn) {
    const daftar = kunci ? (_inflight[kunci] || [cb]) : [cb];
    if (kunci) delete _inflight[kunci];
    daftar.forEach(function (c) { if (!c.silent && !opts._suppressLoadEnd) showLoading(false); fn(c); });
  }
  const gasUrl = ambilGasUrl_();
  if (!gasUrlValid_()) {
    selesai(function (c) {
      const msg = 'Konfigurasi belum lengkap: isi URL /exec Apps Script di berkas js/config.js.';
      if (!c.noToast) toast(msg, 'err');
      if (c.err) c.err({ pesan: msg, unconfigured: true });
    });
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    perbaruiBannerOffline();
    selesai(function (c) { if (!c.noToast) toast('Anda sedang offline. Periksa koneksi internet.', 'err'); if (c.err) c.err({ pesan: 'offline' }); });
    return;
  }

  const maxRetry = adalahBaca ? (opts.retry != null ? opts.retry : 2) : 0;
  const timeoutMs = opts.timeoutMs || (adalahBaca ? 45000 : 90000);
  let percobaan = 0;
  let busyRetry = 0;
  const t0 = Date.now();
  const bodyObj = { action: nama, args: args || [] };
  if (opts.sesudah && opts.sesudah.length) bodyObj.sesudah = opts.sesudah;
  if (opts.fresh) bodyObj._fresh = true;
  const bodyJson = JSON.stringify(bodyObj);

  function jalankan() {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;

    fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // WAJIB text/plain agar bebas CORS preflight
      redirect: 'follow',
      body: bodyJson,
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.text();
      })
      .then(function (raw) {
        if (timer) clearTimeout(timer);
        let res;
        try { res = JSON.parse(raw); }
        catch (e) { throw new Error('Server membalas tidak valid. Pastikan akses Web App diatur "Siapa saja".'); }
        // SERVER_BUSY aman diulang otomatis (lock gagal sebelum tulis terjadi — turbo2 §4.1)
        if (res && !res.ok && res.error && res.error.code === 'SERVER_BUSY' && busyRetry < 2) {
          busyRetry++;
          setTimeout(jalankan, 700 * busyRetry);
          return;
        }
        const totalMs = Date.now() - t0;
        Perf.catat(nama, totalMs, res && res.ms != null ? res.ms : null, !!(res && res.cached), !!(res && res.ok));
        if (res && res.tokenBaru) simpanTokenSesi_(res.tokenBaru);
        if (res && res.ok && mutasi) swrTandaiSetelahTulis_();
        selesai(function (c) {
          if (res && res.ok) {
            if (res.nq) jadwalkanDrain();
            if (c.ok) c.ok(res.data, res.pesan, res);
          } else {
            const pesan = (res && res.pesan) || (res && res.error && res.error.message) || 'Terjadi kesalahan sistem.';
            const authErr = (res && res.error && res.error.code === 'AUTH_REQUIRED') || sesiDitolak(pesan);
            if (authErr && nama !== 'verifikasiGoogle') { paksaKeluar(pesan); return; }
            if (!c.noToast) toast(pesan, 'err');
            if (c.err) c.err(res || { pesan: pesan });
          }
        });
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        const msg = (err && err.name === 'AbortError') ? 'Koneksi melebihi batas waktu (timeout).' : ((err && err.message) || 'coba lagi');
        if (percobaan < maxRetry && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          percobaan++;
          setTimeout(jalankan, percobaan === 1 ? 600 : 1200);
          return;
        }
        Perf.catat(nama, Date.now() - t0, null, false, false);
        selesai(function (c) {
          if (!c.noToast) toast('Koneksi server gagal: ' + msg, 'err');
          if (c.err) c.err({ pesan: msg });
        });
      });
  }
  jalankan();
}
function panggilP(nama, args, opts) {
  return new Promise(function (resolve, reject) { panggil(nama, args, function (d) { resolve(d); }, function (e) { reject(e); }, opts); });
}
function panggilBatch(calls, onOk, onErr, opts) {
  panggil('batchPanggil', [AppState.token, calls], onOk, onErr, opts);
}
function sesiDitolak(pesan) { return /^(Sesi |Tanda tangan sesi|Akun dinonaktifkan)/i.test(String(pesan || '')) && !!AppState.token; }

/**
 * SWR + hash diff + write-epoch guard + persistensi sessionStorage per pengguna (turbo2 §4.2).
 * Setelah tulis: cache ditandai wajib-ambil-baru; setelah F5: pulih 0 ms dan segarkan diam di latar.
 */
const _swr = {};
const simpanSwrSesi_ = debounce(function () {
  try {
    const email = emailDariToken(AppState.token);
    if (!email) return;
    const out = {};
    Object.keys(_swr).sort(function (a, b) { return (_swr[b].ts || 0) - (_swr[a].ts || 0); }).slice(0, 30).forEach(function (k) {
      out[k] = _swr[k];
    });
    ssSet(SS_SWR_PFX + email, out);
  } catch (e) {}
}, 1200);

function pulihkanSwrSesi_() {
  try {
    const email = emailDariToken(AppState.token);
    if (!email) return;
    const saved = ssGet(SS_SWR_PFX + email);
    if (!saved || typeof saved !== 'object') return;
    Object.keys(saved).forEach(function (k) {
      if (saved[k] && saved[k].data !== undefined && !_swr[k]) {
        _swr[k] = Object.assign({}, saved[k], { basi: true, tulis: false });
      }
    });
  } catch (e) {}
}

function swrIsi_(kunci, data) {
  _swr[kunci] = { ts: Date.now(), data: data, hash: hashRingan_(data), basi: false, tulis: false };
  simpanSwrSesi_();
}

function swrTandaiSetelahTulis_() {
  Object.keys(_swr).forEach(function (k) { _swr[k].basi = true; _swr[k].tulis = true; });
}

function swr(kunci, ttl, ambil, render, paksa) {
  const e = _swr[kunci];
  const bisaTampilDulu = !!e && !e.tulis;
  if (bisaTampilDulu) render(e.data, true);
  if (bisaTampilDulu && !paksa && !e.basi && (Date.now() - e.ts) < ttl) return;
  const ep = _writeEpoch;
  ambil(function (data) {
    if (bisaTampilDulu && ep !== _writeEpoch) return;
    const h = hashRingan_(data);
    const sama = bisaTampilDulu && e.hash === h;
    _swr[kunci] = { ts: Date.now(), data: data, hash: h, basi: false, tulis: false };
    simpanSwrSesi_();
    if (!sama || paksa || !bisaTampilDulu) render(data, false);
  }, bisaTampilDulu);
}
function swrBuang(awalan) {
  Object.keys(_swr).forEach(function (k) { if (k.indexOf(awalan) === 0) delete _swr[k]; });
  simpanSwrSesi_();
}

/** Tunda tampilan skeleton 90 ms agar data dari cache/prefetch tampil instan tanpa kedip (turbo2 §4.5). */
function tundaSkel_(fn, ms) {
  let selesai = false;
  const seq = _navSeq;
  const tid = setTimeout(function () { if (!selesai && seq === _navSeq) fn(); }, ms == null ? 90 : ms);
  return function () { selesai = true; clearTimeout(tid); };
}

/** Kirim antrean WA + Email latar belakang (hanya saat tab aktif agar hemat kuota 30 eksekusi bersamaan). */
let _drainT = null, _drainJalan = false, _drainUlang = 0;
function jadwalkanDrain() {
  if (!AppState.token || _drainT) return;
  _drainT = setTimeout(function () {
    _drainT = null;
    if (_drainJalan || document.visibilityState === 'hidden') return;
    _drainJalan = true;
    panggil('drainAntrianNotif', [AppState.token], function (d) {
      _drainJalan = false;
      if (d && d.terkirim > 0) {
        swrBuang('admin:verifikasi');
        if (sectionAktif() === 'admin-verifikasi') muatAdminVerifikasi(true);
      }
      if (d && d.sisa && _drainUlang < 3) { _drainUlang++; setTimeout(jadwalkanDrain, 15000); } else { _drainUlang = 0; }
    }, function () { _drainJalan = false; }, { silent: true, noToast: true });
  }, 400);
}

/** Ketahanan jaringan HP: banner offline + sinkronisasi otomatis saat kembali online atau tab kembali aktif. */
function perbaruiBannerOffline() {
  const b = $('offline-banner');
  if (b) b.hidden = (typeof navigator === 'undefined' || navigator.onLine !== false);
}
let _terakhirHidden = 0;
window.addEventListener('offline', perbaruiBannerOffline);
window.addEventListener('online', function () {
  perbaruiBannerOffline();
  if (!AppState.token) return;
  const s = sectionAktif();
  if (s === 'admin-verifikasi') muatAdminVerifikasi(true);
  else segarkanAwalBilaBasi();
});
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'hidden') { _terakhirHidden = Date.now(); return; }
  if (!AppState.token) return;
  if (_terakhirHidden && (Date.now() - _terakhirHidden) > 45000) {
    if (sectionAktif() === 'admin-verifikasi') muatAdminVerifikasi();
    else segarkanAwalBilaBasi();
  }
});

function salinTeks(teks, btn) {
  if (!teks) return;
  const sukses = function () {
    toast('Disalin ke clipboard.', 'ok');
    if (btn) { const lama = btn.innerHTML; btn.textContent = 'Tersalin'; setTimeout(function () { btn.innerHTML = lama; }, 1500); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(teks).then(sukses).catch(function () { salinCadangan(teks, sukses); });
  } else { salinCadangan(teks, sukses); }
}
function salinCadangan(teks, sukses) {
  try {
    const ta = document.createElement('textarea');
    ta.value = teks; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove();
    if (ok) { sukses(); return; }
  } catch (e) {}
  toast('Salin manual teks yang tampil.', 'err');
}
// ===== AKHIR BLOK: CORE =====


// ===== BLOK: ILUSTRASI & KOMPONEN KARTU =====
function ilustrasiJalur(i) {
  const P = 'fill:var(--primary)', S = 'fill:#99F6E4', A = 'fill:#F59E0B', W = 'fill:var(--surface);stroke:var(--primary);stroke-width:2', D = 'fill:#0F172A';
  const v = [
    '<rect x="96" y="40" width="64" height="64" rx="12" style="' + P + '"/><rect x="108" y="58" width="40" height="8" rx="4" style="fill:#fff"/><rect x="108" y="74" width="26" height="8" rx="4" style="' + S + '"/><circle cx="196" cy="72" r="26" style="' + W + '"/><rect x="186" y="62" width="20" height="20" rx="5" style="' + A + '"/>',
    '<circle cx="104" cy="72" r="26" style="' + P + '"/><circle cx="104" cy="72" r="12" style="' + S + '"/><path d="M134 72h26" style="stroke:var(--primary);stroke-width:2;stroke-dasharray:4 4;fill:none"/><rect x="164" y="40" width="56" height="64" rx="10" style="' + W + '"/><rect x="174" y="54" width="36" height="7" rx="3" style="' + A + '"/><rect x="174" y="68" width="36" height="7" rx="3" style="fill:var(--border)"/><rect x="174" y="82" width="22" height="7" rx="3" style="fill:var(--border)"/>',
    '<rect x="70" y="36" width="156" height="72" rx="12" style="' + W + '"/><rect x="84" y="50" width="64" height="9" rx="4" style="' + D + '"/><rect x="84" y="66" width="52" height="7" rx="3" style="fill:var(--border)"/><rect x="84" y="82" width="40" height="14" rx="5" style="' + P + '"/><rect x="164" y="50" width="48" height="46" rx="8" style="' + S + '"/><circle cx="188" cy="73" r="10" style="' + A + '"/>',
    '<rect x="78" y="38" width="140" height="68" rx="12" style="' + D + '"/><path d="m140 56 26 16-26 16z" style="' + A + '"/><rect x="92" y="94" width="112" height="5" rx="2.500" style="fill:#334155"/><rect x="92" y="94" width="44" height="5" rx="2.500" style="' + S + '"/>'
  ];
  return '<svg viewBox="0 0 296 144" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + v[Math.abs(i) % v.length] + '</svg>';
}
function lvlBadge(level) {
  const l = String(level || 'Pemula');
  const k = l === 'Menengah' ? 'menengah' : (l === 'Lanjutan' ? 'lanjutan' : 'pemula');
  return '<span class="badge badge-lvl-' + k + '">' + esc(l) + '</span>';
}
function emptyState(ikonNama, judul, teks, aksiHtml) {
  return '<div class="panel empty"><div class="e-ic">' + ikon(ikonNama) + '</div><h4>' + esc(judul) + '</h4><p>' + esc(teks) + '</p>' + (aksiHtml || '') + '</div>';
}
function skelKartu(n) {
  let h = '';
  for (let i = 0; i < n; i++) h += '<div class="panel skel-card"><div class="skel skel-block"></div><div class="skel skel-line w60"></div><div class="skel skel-line w80"></div><div class="skel skel-line w40"></div></div>';
  return h;
}
function skelBaris(n, kolom) {
  let h = '';
  for (let i = 0; i < n; i++) {
    h += '<tr class="skel-row">';
    for (let c = 0; c < kolom; c++) h += '<td><div class="skel skel-line ' + (c % 2 ? 'w60' : 'w80') + '"></div></td>';
    h += '</tr>';
  }
  return h;
}
function kartuJalur(j, i) {
  const dimiliki = !!j.Dimiliki;
  const thumb = j.ThumbnailURL ? '<img src="' + esc(j.ThumbnailURL) + '" alt="" referrerpolicy="no-referrer" loading="lazy" decoding="async">' : ilustrasiJalur(i);
  let bawah;
  if (dimiliki) {
    const p = Number(j.Persen) || 0;
    const aksi = p >= 100 ? 'Buka Kembali' : (p > 0 ? 'Lanjutkan' : 'Mulai Belajar');
    bawah = '<div class="kartu-progres"><div class="row"><span>Progres</span><b>' + p + '%</b></div><div class="progres-track"><div class="progres-fill' + (p >= 100 ? ' selesai' : '') + '" style="width:' + p + '%"></div></div></div>' +
      '<div class="kartu-actions"><button type="button" class="btn ' + (p > 0 ? 'btn-primary' : 'btn-secondary') + ' btn-block" data-buka-jalur="' + esc(j.JalurID) + '">' + aksi + '</button></div>';
  } else {
    bawah = '<div class="kartu-harga"><span>Harga akses penuh</span><strong>' + rupiah(j.Harga) + '</strong></div>' +
      '<div class="kartu-actions"><button type="button" class="btn btn-primary btn-block" data-lihat-jalur="' + esc(j.JalurID) + '">Lihat Detail</button></div>';
  }
  return '<article class="kartu-jalur">' +
    '<div class="kartu-thumb">' + thumb + '</div>' +
    '<div class="kartu-body">' +
      '<div class="kartu-top">' + lvlBadge(j.Level) + '<span class="t">' + ikon('clock', 'ic-sm') + fmtDurasi(j.DurasiMenit) + '</span></div>' +
      '<h4 class="kartu-title">' + esc(j.Nama) + '</h4>' +
      '<p class="kartu-desc">' + esc(j.DeskripsiSingkat || '') + '</p>' +
      '<div class="kartu-meta"><span>' + ikon('book', 'ic-sm') + (j.JumlahMateri || 0) + ' Modul</span></div>' +
      bawah +
    '</div></article>';
}
// ===== AKHIR BLOK: ILUSTRASI =====


// ===== BLOK: TEMA, NAVIGASI & SIDEBAR =====
function setIkonTema(mode) {
  const btn = $('btn-theme');
  if (btn) btn.innerHTML = ikon(mode === 'dark' ? 'sun' : 'moon');
}
function initTheme() {
  let saved = 'light';
  try { saved = localStorage.getItem('vbc_theme') || 'light'; } catch (e) {}
  document.documentElement.setAttribute('data-theme', saved);
  setIkonTema(saved);
}
$('btn-theme') && $('btn-theme').addEventListener('click', function () {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('vbc_theme', next); } catch (e) {}
  setIkonTema(next);
});

function bukaSidebar(buka) {
  const sb = $('sidebar'), sc = $('sidebar-scrim');
  if (!sb) return;
  sb.classList.toggle('open', !!buka);
  if (sc) sc.hidden = !buka;
  const b = $('btn-menu'); if (b) b.setAttribute('aria-expanded', buka ? 'true' : 'false');
}
$('btn-menu') && $('btn-menu').addEventListener('click', function () { bukaSidebar(!$('sidebar').classList.contains('open')); });
$('bn-menu') && $('bn-menu').addEventListener('click', function () { bukaSidebar(true); });
$('sidebar-scrim') && $('sidebar-scrim').addEventListener('click', function () { bukaSidebar(false); });

function sectionAktif() {
  const a = document.querySelector('.app-section.active');
  return a ? a.id.replace(/^sec-/, '') : '';
}

let _navSeq = 0;
const _niatTerakhir = {};
let _prefetchPeranJalan = false;
let _bootSegarJalan = false;

/** Prefetch data halaman ke _swr / detailCache (diam; beberapa target dalam 1 tick otomatis digabung 1 batchPanggil). */
function prefetchTarget_(target) {
  if (!AppState.token || !target) return;
  if (target === 'bayar') {
    if (_swr['bayar:riwayat'] && !_swr['bayar:riwayat'].basi && !_swr['bayar:riwayat'].tulis) return;
    panggil('daftarPembayaranSaya', [AppState.token], function (rows) { swrIsi_('bayar:riwayat', rows); }, null, { silent: true, noToast: true });
    return;
  }
  if (target === 'admin-verifikasi' && apakahAdmin()) {
    if (_swr['admin:verifikasi'] && !_swr['admin:verifikasi'].basi && !_swr['admin:verifikasi'].tulis) return;
    panggil('adminBootVerifikasi', [AppState.token], function (d) { swrIsi_('admin:verifikasi', d); }, null, { silent: true, noToast: true });
    return;
  }
  if (target === 'admin-kode' && apakahAdmin()) {
    if (_swr['admin:kode'] && !_swr['admin:kode'].basi && !_swr['admin:kode'].tulis) return;
    panggil('adminDaftarKode', [AppState.token, 'SEMUA', ''], function (rows) { swrIsi_('admin:kode', rows); }, null, { silent: true, noToast: true });
    return;
  }
  if (target === 'admin-pengguna' && AppState.profil && (AppState.profil.peran === 'ADMIN' || AppState.profil.peran === 'INSTRUKTUR')) {
    if (_swr['admin:pengguna'] && !_swr['admin:pengguna'].basi && !_swr['admin:pengguna'].tulis) return;
    panggil('adminDaftarPengguna', [AppState.token, '', 'SEMUA'], function (rows) { swrIsi_('admin:pengguna', rows); }, null, { silent: true, noToast: true });
    return;
  }
  if (target === 'admin-konten' && AppState.profil && (AppState.profil.peran === 'ADMIN' || AppState.profil.peran === 'INSTRUKTUR')) {
    if (_swr['admin:konten'] && !_swr['admin:konten'].basi && !_swr['admin:konten'].tulis) return;
    panggil('adminDaftarMateri', [AppState.token], function (rows) { swrIsi_('admin:konten', rows); }, null, { silent: true, noToast: true });
    return;
  }
  if (target === 'masukan') {
    if (_swr['masukan:saya'] && !_swr['masukan:saya'].basi && !_swr['masukan:saya'].tulis) return;
    panggil('daftarMasukanSaya', [AppState.token], function (rows) { swrIsi_('masukan:saya', rows); }, null, { silent: true, noToast: true });
    return;
  }
  if (target === 'admin-masukan' && apakahAdmin()) {
    if (_swr['admin:masukan'] && !_swr['admin:masukan'].basi && !_swr['admin:masukan'].tulis) return;
    panggil('adminDaftarMasukan', [AppState.token], function (d) { swrIsi_('admin:masukan', d); }, null, { silent: true, noToast: true });
    return;
  }
  if (target.indexOf('jalur:') === 0) {
    const jid = target.slice(6);
    const c = AppState.detailCache[jid];
    if (c && (Date.now() - c.ts) < TTL_DETAIL) return;
    panggil('detailJalur', [jid, AppState.token], function (data) {
      AppState.detailCache[jid] = { ts: Date.now(), data: data };
    }, null, { silent: true, noToast: true });
  }
}

/** Prefetch saat idle sesuai peran pengguna (turbo2 §4.4: 1 batchPanggil di latar belakang). */
function jadwalkanPrefetchPeran_() {
  if (_prefetchPeranJalan || !AppState.token || !AppState.profil) return;
  _prefetchPeranJalan = true;
  const jalankan = function () {
    if (!AppState.token || !AppState.profil) return;
    const peran = AppState.profil.peran;
    if (peran === 'ADMIN') {
      ['admin-verifikasi', 'admin-kode', 'admin-pengguna', 'admin-konten', 'admin-masukan'].forEach(prefetchTarget_);
    } else if (peran === 'INSTRUKTUR') {
      ['admin-pengguna', 'admin-konten'].forEach(prefetchTarget_);
    } else {
      prefetchTarget_('bayar');
      const dimiliki = (AppState.jalur || []).filter(function (j) { return j.Dimiliki; });
      const lanjutId = (AppState.ringkasan && AppState.ringkasan.lanjut && AppState.ringkasan.lanjut.JalurID) || (dimiliki[0] && dimiliki[0].JalurID);
      if (lanjutId) prefetchTarget_('jalur:' + lanjutId);
    }
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(jalankan, { timeout: 2500 });
  else setTimeout(jalankan, 900);
}

// Prefetch per niat: kursor/sentuhan/fokus pada tombol menu atau kartu jalur (turbo2 §4.4)
['mouseover', 'touchstart', 'focusin'].forEach(function (ev) {
  document.addEventListener(ev, function (e) {
    if (!AppState.token || _bootSegarJalan) return;
    const navEl = e.target && e.target.closest && e.target.closest('[data-nav]');
    if (navEl) {
      const id = navEl.dataset.nav;
      if (!id || (Date.now() - (_niatTerakhir[id] || 0)) < 30000) return;
      _niatTerakhir[id] = Date.now();
      prefetchTarget_(id);
      return;
    }
    const jEl = e.target && e.target.closest && e.target.closest('[data-buka-jalur]');
    if (jEl) {
      const key = 'jalur:' + jEl.dataset.bukaJalur;
      if ((Date.now() - (_niatTerakhir[key] || 0)) < 30000) return;
      _niatTerakhir[key] = Date.now();
      prefetchTarget_(key);
    }
  }, { passive: true });
});

const ADMIN_SECTIONS = { 'admin-verifikasi': ['ADMIN'], 'admin-kode': ['ADMIN'], 'admin-pengguna': ['ADMIN', 'INSTRUKTUR'], 'admin-konten': ['ADMIN', 'INSTRUKTUR'], 'admin-masukan': ['ADMIN'] };
function navigateTo(section, opts) {
  _navSeq++;
  opts = opts || {};
  const izin = ADMIN_SECTIONS[section];
  if (izin && (!AppState.profil || izin.indexOf(AppState.profil.peran) === -1)) { toast('Anda tidak punya izin membuka halaman ini.', 'err'); section = 'beranda'; }
  $$('.app-section').forEach(function (s) { s.classList.remove('active'); });
  const target = $('sec-' + section);
  if (target) target.classList.add('active');
  const navKey = section === 'bayar' ? 'bayar' : section;
  $$('[data-nav]').forEach(function (b) { b.classList.toggle('active', b.dataset.nav === navKey); });
  bukaSidebar(false);
  if (section === 'beranda') muatBeranda();
  if (section === 'jalur') muatJalur();
  if (section === 'materi' && !opts.skipLoad) muatMateriDefault();
  if (section === 'pengumuman') muatPengumuman();
  if (section === 'bayar') muatBayar();
  if (section === 'masukan') muatMasukanSaya();
  if (section === 'admin-verifikasi') muatAdminVerifikasi();
  if (section === 'admin-kode') muatAdminKode();
  if (section === 'admin-pengguna') muatAdminPengguna();
  if (section === 'admin-konten') muatAdminKonten();
  if (section === 'admin-masukan') muatAdminMasukan();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
document.addEventListener('click', function (e) {
  const b = e.target.closest('[data-nav]');
  if (b) { e.preventDefault(); navigateTo(b.dataset.nav); }
});
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  tutupDrawerBukti();
  tutupModalAkses();
  tutupModalSurveyKeluar_();
  bukaSidebar(false);
  if (typeof AdminM !== 'undefined' && AdminM.editId) batalEditMateri();
});

/** Pencarian global di topbar: menuju katalog jalur dengan kata kunci terisi (filter lokal 0 RPC). */
const _cariGlobal = debounce(function () {
  const q = $('in-cari-global').value.trim();
  AppState.qJalur = q;
  const f = $('fq-jalur'); if (f) f.value = q;
  if (q && sectionAktif() !== 'jalur') navigateTo('jalur');
  else if (sectionAktif() === 'jalur') renderJalurSemua();
}, 250);
$('in-cari-global') && $('in-cari-global').addEventListener('input', _cariGlobal);
// ===== AKHIR BLOK: TEMA & NAVIGASI =====


// ===== BLOK: AUTH & BOOT =====
/** Tombol Chat CS WhatsApp mengambang (nomor dari sheet Pengaturan: WA_CS_NOMOR). */
function terapkanCs_(nomor) {
  const a = $('cs-wa');
  if (!a) return;
  const n = String(nomor || '').replace(/\D/g, '');
  if (n.length < 9) { a.hidden = true; return; }
  const app = (AppState.konfig && AppState.konfig.nama) || document.title || 'Portal';
  a.href = 'https://wa.me/' + n + '?text=' + encodeURIComponent('Halo CS ' + app + ', saya butuh bantuan.');
  a.hidden = false;
}

function setNamaApp(nama) {
  if (!nama) return;
  ['brand-name', 'brand-name-m', 'login-nama', 'login-nama-m'].forEach(function (id) { const el = $(id); if (el) el.textContent = nama; });
  const f = $('login-footer'); if (f) f.textContent = nama + ' · Powered by Google Apps Script';
  document.title = nama;
}

const LS_KONFIG = 'vbc_konfig_v1';
const TTL_KONFIG = 10 * 60 * 1000;

function initKonfig(lewatiTombol) {
  if (!gasUrlValid_()) {
    if (!lewatiTombol) {
      isiBantuanLogin(null);
      $('g-signin').innerHTML = pesanKonfigLogin(
        'Konfigurasi server belum diisi',
        'Buka berkas <code>js/config.js</code> lalu isi <code>GAS_URL</code> dengan URL Web App <code>/exec</code> dari Google Apps Script Anda.',
        'Setelah disimpan, lakukan <code>git add .</code> → <code>git commit</code> → <code>git push</code>.'
      );
    }
    return;
  }
  const cacheK = lsGet(LS_KONFIG);
  if (cacheK && cacheK.data && (Date.now() - cacheK.ts) < TTL_KONFIG && !lewatiTombol) {
    terapkanKonfigBoot(cacheK.data, false);
  }
  panggil('konfigPublik', [], function (data) {
    lsSet(LS_KONFIG, { ts: Date.now(), data: data });
    terapkanKonfigBoot(data, lewatiTombol);
  }, function (err) {
    if (!lewatiTombol && !(cacheK && cacheK.data)) {
      isiBantuanLogin(null);
      $('g-signin').innerHTML = pesanKonfigLogin(
        'Gagal terhubung ke server Apps Script',
        esc((err && err.pesan) || 'Periksa URL /exec di js/config.js dan pastikan akses deployment diatur "Siapa saja".'),
        'Muat ulang halaman ini setelah konfigurasi diperbaiki.'
      );
    }
  }, { silent: true, noToast: true });
}

function isiBantuanLogin(cfg) {
  const body = $('login-diag-body');
  if (!body) return;
  const origin = window.location.origin || '';
  const cid = (cfg && cfg.clientIdTerbaca) ? cfg.clientIdTerbaca : '(kosong)';
  const gas = ambilGasUrl_() || '(belum diisi di js/config.js)';
  body.innerHTML =
    '<div><strong>Authorized JavaScript origin (wajib terdaftar di Google Cloud Console):</strong>' +
      (origin ? '<button type="button" class="btn-copy-sm" id="btn-copy-origin">Salin</button>' : '') +
      '<br><code>' + esc(origin) + '</code></div>' +
    '<div style="margin-top:6px"><strong>Client ID terbaca:</strong><br><code>' + esc(cid) + '</code></div>' +
    '<div style="margin-top:6px"><strong>Alamat Server (GAS_URL):</strong><br><code>' + esc(gas) + '</code></div>' +
    '<div style="margin-top:8px">Di Google Cloud Console → Clients → OAuth client (Web application), tambahkan <strong>Authorized JavaScript origin</strong> di atas (tanpa garis miring di akhir). Tidak perlu mengisi Redirect URI maupun Client Secret untuk hosting GitHub Pages.</div>';
  const btnCopy = $('btn-copy-origin');
  if (btnCopy) btnCopy.addEventListener('click', function () { salinTeks(origin, btnCopy); });
}

function pesanKonfigLogin(judul, rincian, catatanBawah) {
  return '<div class="form-hint err" style="text-align:left;width:100%">' +
    '<strong>' + esc(judul) + '</strong>' +
    (rincian ? '<div style="margin-top:6px">' + rincian + '</div>' : '') +
    '<div style="margin-top:8px;font-size:13px;color:var(--muted)">' +
    (catatanBawah || 'Perbaiki di Spreadsheet → sheet <code>Pengaturan</code>, lalu muat ulang halaman ini.') +
    '</div></div>';
}

let _gisInitedCid = '';
function handleGoogleCredential(resp) {
  if (!resp || !resp.credential) { tampilErrorLogin('Gagal membaca kredensial Google. Coba lagi.'); return; }
  $('login-error').hidden = true;
  panggil('verifikasiGoogle', [resp.credential], function (d, pesan, res) {
    simpanTokenSesi_(d.token);
    ssDel(LS_BOOT); lsDel(LS_BOOT);
    const bootRes = d.boot || (res && res.sesudah && res.sesudah[0] && res.sesudah[0].ok && res.sesudah[0].data) || null;
    if (bootRes) {
      masukSelesai(d.profil, bootRes, { dariSnapshot: false });
    } else {
      masukSelesai(d.profil, null);
      panggil('muatAwal', [AppState.token], function (m) { terapkanMuatAwal(m, false); renderBeranda(); }, null, { silent: true });
    }
  }, function (err) {
    tampilErrorLogin((err && err.pesan) || 'Login Google ditolak server.');
  }, { sesudah: [{ fn: 'muatAwal', args: [] }] });
}

function renderTombolGoogle(cfg) {
  const host = $('g-signin');
  if (!host) return;
  isiBantuanLogin(cfg);
  if (cfg.clientIdError) {
    host.innerHTML = pesanKonfigLogin('Client ID Google tidak valid',
      esc(cfg.clientIdError) + '<div style="margin-top:6px">Nilai terbaca: <code>' + esc(cfg.clientIdTerbaca) + '</code></div>');
    return;
  }
  if (!cfg.clientId) {
    host.innerHTML = pesanKonfigLogin('Login Google belum dikonfigurasi',
      'Isi <code>GOOGLE_CLIENT_ID</code> di Spreadsheet → sheet <code>Pengaturan</code> dengan Client ID OAuth bertipe Web application.');
    return;
  }
  function pasangGis(sisa) {
    if (window.google && google.accounts && google.accounts.id) {
      if (_gisInitedCid !== cfg.clientId) {
        google.accounts.id.initialize({
          client_id: cfg.clientId,
          callback: handleGoogleCredential,
          auto_select: false,
          cancel_on_tap_outside: true
        });
        _gisInitedCid = cfg.clientId;
      }
      host.innerHTML = '';
      google.accounts.id.renderButton(host, {
        type: 'standard', theme: 'filled_blue', size: 'large',
        text: 'continue_with', shape: 'rectangular', locale: 'id',
        width: Math.min(340, Math.max(240, host.offsetWidth || 320))
      });
      return;
    }
    if (sisa > 0) {
      if (!host.innerHTML) host.innerHTML = '<span class="muted">Memuat tombol Login Google…</span>';
      setTimeout(function () { pasangGis(sisa - 1); }, 250);
    } else {
      host.innerHTML = pesanKonfigLogin('Layanan Login Google belum termuat',
        'Periksa koneksi internet atau nonaktifkan pemblokir skrip untuk <code>accounts.google.com</code>, lalu muat ulang halaman.');
    }
  }
  pasangGis(40);
}

function tampilErrorLogin(pesan) {
  const el = $('login-error');
  if (!el) return;
  el.textContent = pesan || 'Login Google gagal. Silakan coba lagi.';
  el.hidden = false;
}

function tampilkanLogin(pesanError) {
  $('section-app').hidden = true;
  $('section-login').hidden = false;
  if (pesanError) tampilErrorLogin(pesanError); else $('login-error').hidden = true;
  initKonfig(false);
}

/** Sesi ditolak server / logout: bersihkan token, snapshot, dan cache lalu kembali ke halaman login. */
function paksaKeluar(pesan) {
  const emailLama = emailDariToken(AppState.token);
  try { sessionStorage.removeItem('vbc_token'); } catch (e) {}
  if (emailLama) ssDel(SS_SWR_PFX + emailLama);
  ssDel(LS_BOOT); lsDel(LS_BOOT);
  AppState.token = ''; AppState.profil = null; AppState.detailCache = {};
  _prefetchPeranJalan = false;
  _bootSegarJalan = false;
  Object.keys(_swr).forEach(function (k) { delete _swr[k]; });
  tampilkanLogin(pesan);
}

function emailDariToken(t) { return String(t || '').split('|')[0].toLowerCase(); }

/** Terapkan payload muatAwal (boot, refresh senyap, atau snapshot localStorage). */
function terapkanMuatAwal(d, dariSnapshot) {
  if (!d) return;
  if (d.profil) AppState.profil = d.profil;
  AppState.jalur = d.jalur || [];
  AppState.pengumuman = d.pengumuman || [];
  AppState.materiTerbaru = d.materiTerbaru || [];
  AppState.ringkasan = d.ringkasan || {};
  AppState.sudahIsiMasukan = !!(d.sudahIsiMasukan || (AppState.ringkasan && AppState.ringkasan.sudahIsiMasukan));
  if (d.konfig) {
    AppState.konfig = Object.assign({}, AppState.konfig || {}, d.konfig);
    setNamaApp(d.konfig.nama);
    terapkanCs_(d.konfig.csWa);
    if ($('bayar-merchant')) $('bayar-merchant').textContent = d.konfig.qrNamaMerchant || '';
    if ($('bayar-catatan')) $('bayar-catatan').textContent = d.konfig.catatanBayar || '';
  }
  if (!dariSnapshot) {
    AppState.tsAwal = Date.now();
    ssSet(LS_BOOT, { email: AppState.profil ? AppState.profil.email : '', ts: Date.now(), data: d });
    lsDel(LS_BOOT);
  }
  isiProfilShell();
  const aktif = sectionAktif();
  if (aktif === 'beranda') renderBeranda();
  if (aktif === 'jalur') renderJalurSemua();
  if (aktif === 'pengumuman') renderPengumuman();
}

function isiProfilShell() {
  const p = AppState.profil;
  if (!p) return;
  const namaPendek = (p.nama || 'Pengguna').split(' ').slice(0, 2).join(' ');
  const peranLabel = p.peran === 'ADMIN' ? 'Admin' : (p.peran === 'INSTRUKTUR' ? 'Instruktur' : 'Peserta Aktif');
  $('user-nama').textContent = namaPendek;
  $('user-peran').textContent = peranLabel;
  $('side-nama').textContent = namaPendek;
  $('side-peran').textContent = peranLabel;
  ['user-avatar', 'side-avatar'].forEach(function (id) {
    const el = $(id);
    el.innerHTML = p.foto ? '<img src="' + esc(p.foto) + '" alt="" referrerpolicy="no-referrer">' : esc(inisial(p.nama));
    if (p.foto) { const im = el.querySelector('img'); im.onerror = function () { el.textContent = inisial(p.nama); }; }
  });
  renderAdminNav(p.peran);
  const r = AppState.ringkasan || {};
  const bd = $('nav-badge-verifikasi');
  if (bd) { bd.hidden = !(p.peran === 'ADMIN' && r.menunggu > 0); bd.textContent = r.menunggu || 0; }
  const bdm = $('nav-badge-masukan');
  if (bdm) { bdm.hidden = !(p.peran === 'ADMIN' && r.masukanBaru > 0); bdm.textContent = r.masukanBaru || 0; }
  perbaruiBannerSurvey_();
}

function renderAdminNav(peran) {
  const wrap = $('nav-admin');
  const staf = peran === 'ADMIN' || peran === 'INSTRUKTUR';
  wrap.hidden = !staf;
  $('nav-admin-label').textContent = peran === 'ADMIN' ? 'Panel Admin' : 'Panel Pengajar';
  $$('[data-admin-nav]').forEach(function (b) {
    const izin = ADMIN_SECTIONS[b.dataset.nav] || [];
    b.hidden = izin.indexOf(peran) === -1;
  });
  const sm = $('side-mode'); if (sm) sm.hidden = !staf;
  if ($('side-mode-teks')) $('side-mode-teks').textContent = peran === 'ADMIN' ? 'Mode Administrator' : 'Mode Instruktur';
}

function masukSelesai(profil, data, opts) {
  opts = opts || {};
  AppState.profil = profil;
  $('section-login').hidden = true;
  $('section-app').hidden = false;
  if (data) terapkanMuatAwal(Object.assign({ profil: profil }, data), !!opts.dariSnapshot);
  else isiProfilShell();
  navigateTo(opts.bukaSection || 'beranda');
  if (!opts.tundaPrefetch) jadwalkanPrefetchPeran_();
}

function eksekusiKeluar_() {
  tutupModalSurveyKeluar_();
  const tokenLama = AppState.token;
  paksaKeluar('');
  panggil('keluar', [tokenLama], null, null, { silent: true, noToast: true });
}
$('btn-keluar') && $('btn-keluar').addEventListener('click', function () {
  let sudahSkip = false;
  try { sudahSkip = sessionStorage.getItem('vbc_survey_skip') === '1'; } catch (e) {}
  if (AppState.token && !AppState.sudahIsiMasukan && !sudahSkip && $('modal-survey-keluar')) {
    bukaModalSurveyKeluar_();
    return;
  }
  eksekusiKeluar_();
});

function terapkanKonfigBoot(data, lewatiTombol) {
  if (!data) return;
  AppState.konfig = Object.assign({}, AppState.konfig || {}, data);
  setNamaApp(data.nama);
    terapkanCs_(data.csWa);
  if (data.qrNamaMerchant && $('bayar-merchant')) $('bayar-merchant').textContent = data.qrNamaMerchant;
  if (data.catatanBayar && $('bayar-catatan')) $('bayar-catatan').textContent = data.catatanBayar;
  if (!lewatiTombol) renderTombolGoogle(data);
}

function boot() {
  initTheme();
  perbaruiBannerOffline();
  const oauth = window.__OAUTH_BOOT__ || {};
  const konfigBoot = window.__KONFIG_BOOT__ || null;

  if (oauth.ok && oauth.token && oauth.profil) {
    AppState.token = oauth.token;
    try { sessionStorage.setItem('vbc_token', oauth.token); } catch (e) {}
    lsDel(LS_BOOT);
    if (oauth.bootData) {
      // 0 RPC pasca-login: bootstrap langsung disuntik dari doGet()
      masukSelesai(oauth.profil, oauth.bootData, { dariSnapshot: false });
    } else {
      _bootSegarJalan = true;
      masukSelesai(oauth.profil, null, { tundaPrefetch: true });
      panggil('muatAwal', [AppState.token], function (d) { _bootSegarJalan = false; terapkanMuatAwal(d, false); renderBeranda(); jadwalkanPrefetchPeran_(); }, function () { _bootSegarJalan = false; }, { silent: true });
    }
    return;
  }
  if (AppState.token) {
    pulihkanSwrSesi_();
    const snap = ssGet(LS_BOOT) || lsGet(LS_BOOT);
    const valid = snap && snap.data && snap.email === emailDariToken(AppState.token) && (Date.now() - snap.ts) < TTL_BOOT;
    if (valid) {
      // Boot instan 0 ms dari snapshot sessionStorage + 1 RPC refresh senyap; prefetch jalan SETELAH muatAwal selesai (cegah thundering herd)
      const hAwal = hashRingan_(snap.data);
      AppState.tsAwal = Date.now();
      _bootSegarJalan = true;
      masukSelesai(snap.data.profil, snap.data, { dariSnapshot: true, tundaPrefetch: true });
      panggil('muatAwal', [AppState.token], function (d) {
        _bootSegarJalan = false;
        if (hashRingan_(d) !== hAwal) terapkanMuatAwal(d, false);
        else { AppState.tsAwal = Date.now(); ssSet(LS_BOOT, { email: emailDariToken(AppState.token), ts: Date.now(), data: d }); }
        jadwalkanPrefetchPeran_();
      }, function () { _bootSegarJalan = false; jadwalkanPrefetchPeran_(); }, { silent: true, noToast: true });
    } else {
      panggil('muatAwal', [AppState.token], function (d) {
        masukSelesai(d.profil, d);
      }, function () {
        paksaKeluar(oauth.error && !oauth.staleReload ? oauth.error : '');
      });
    }
    return;
  }
  $('section-login').hidden = false;
  hangatkanServer_('boot');
  if (konfigBoot) terapkanKonfigBoot(konfigBoot, false); // 0 ms, 0 RPC tombol Login Google
  else initKonfig(false);
  if (oauth.error && !oauth.staleReload) tampilErrorLogin(oauth.error);
}
// ===== AKHIR BLOK: AUTH & BOOT =====


// ===== BLOK: BERANDA, JALUR, PENGUMUMAN =====
function segarkanAwalBilaBasi() {
  if (!AppState.token || (Date.now() - AppState.tsAwal) < TTL_AWAL) return;
  AppState.tsAwal = Date.now();
  panggil('muatAwal', [AppState.token], function (d) { terapkanMuatAwal(d, false); }, null, { silent: true, noToast: true });
}

function muatBeranda() { renderBeranda(); segarkanAwalBilaBasi(); }

function renderBeranda() {
  const p = AppState.profil || {};
  $('lbl-sapa').textContent = 'Selamat datang kembali, ' + (p.nama || 'Pengguna').split(' ')[0];
  const r = AppState.ringkasan || {};
  $('chip-jalur').textContent = (r.jumlahJalur || 0) + ' Jalur Aktif';
  $('chip-materi').textContent = (r.jumlahMateriBaru || 0) + ' Materi Belum Selesai';

  const l = r.lanjut;
  $('box-lanjut').hidden = !l;
  if (l) {
    $('lanjut-jalur').textContent = l.NamaJalur;
    $('lanjut-modul').textContent = 'Modul ' + l.Nomor + ': ' + l.Judul;
    $('lanjut-teks').textContent = l.Selesai + ' dari ' + l.TotalModul + ' modul selesai';
    $('lanjut-persen').textContent = (l.Persen || 0) + '%';
    $('lanjut-bar').style.width = (l.Persen || 0) + '%';
    $('btn-lanjut').dataset.bukaJalur = l.JalurID;
    $('btn-lanjut').dataset.materi = l.MateriID;
  }

  const memuat = !AppState.tsAwal && !AppState.jalur.length;   // boot OAuth: data belum tiba
  const urut = AppState.jalur.slice().sort(function (a, b) { return (b.Dimiliki ? 1 : 0) - (a.Dimiliki ? 1 : 0); });
  $('grid-jalur').innerHTML = memuat ? skelKartu(3) : (urut.length
    ? urut.map(kartuJalur).join('')
    : emptyState('route', 'Belum ada jalur tersedia', 'Jalur belajar akan tampil di sini setelah admin menambahkannya.'));

  const mt = AppState.materiTerbaru || [];
  $('list-materi-terbaru').innerHTML = memuat ? skelKartu(1) : mt.length ? mt.map(function (x) {
    return '<div class="item-terbaru"><div class="item-thumb">' + ikon('play-c') + '</div>' +
      '<div class="item-body"><div class="item-meta"><span class="badge badge-soft">' + esc(x.NamaJalur) + '</span><span>Modul ' + x.Nomor + '</span><span>' + ikon('clock', 'ic-sm') + ' ' + (x.DurasiMenit || 0) + ' menit</span></div>' +
      '<div class="item-title">' + esc(x.Judul) + '</div></div>' +
      '<button type="button" class="btn btn-primary btn-sm" data-buka-jalur="' + esc(x.JalurID) + '" data-materi="' + esc(x.MateriID) + '">Lanjut Belajar</button></div>';
  }).join('') : emptyState('book', 'Belum ada materi yang bisa dibuka', 'Klaim kode redeem atau lakukan pembayaran untuk membuka jalur belajar.', '<button type="button" class="btn btn-primary" data-nav="jalur">Buka Katalog</button>');

  const pm = (AppState.pengumuman || []).slice(0, 3);
  $('list-peng-mini').innerHTML = pm.length ? pm.map(function (x) {
    return '<div class="pm"><div class="pm-head">' + (x.Penting === 'YA' ? '<span class="badge peng-penting">Penting</span>' : '<span class="badge badge-soft">Info</span>') + '<span class="muted-sm">' + tgl(x.DibuatPada) + '</span></div>' +
      '<div class="pm-title">' + esc(x.Judul) + '</div><p class="pm-isi">' + esc(x.Isi) + '</p></div>';
  }).join('') : '<p class="muted" style="margin:0">Belum ada pengumuman.</p>';
}

function muatJalur() { renderJalurSemua(); segarkanAwalBilaBasi(); }

function renderJalurSemua() {
  const q = (AppState.qJalur || '').toLowerCase();
  const lv = AppState.filterLevel;
  const hasil = AppState.jalur.filter(function (j) {
    if (lv !== 'SEMUA' && (j.Level || 'Pemula') !== lv) return false;
    if (q && (String(j.Nama).toLowerCase().indexOf(q) === -1 && String(j.DeskripsiSingkat || '').toLowerCase().indexOf(q) === -1)) return false;
    return true;
  });
  $('text-jalur-count').textContent = AppState.jalur.length + ' Jalur Tersedia';
  $$('#filter-level .pill').forEach(function (b) { b.classList.toggle('active', b.dataset.level === lv); });
  $('grid-jalur-semua').innerHTML = hasil.length
    ? hasil.map(kartuJalur).join('')
    : emptyState('filter-x', 'Jalur belajar tidak ditemukan', 'Tidak ada jalur yang cocok dengan kata kunci atau filter level yang dipilih.', '<button type="button" class="btn btn-secondary" id="btn-reset-filter">Reset Filter</button>');
}
$('filter-level') && $('filter-level').addEventListener('click', function (e) {
  const b = e.target.closest('.pill'); if (!b) return;
  AppState.filterLevel = b.dataset.level; renderJalurSemua();
});
$('fq-jalur') && $('fq-jalur').addEventListener('input', debounce(function () {
  AppState.qJalur = $('fq-jalur').value.trim(); renderJalurSemua();
}, 150));
document.addEventListener('click', function (e) {
  if (e.target.closest('#btn-reset-filter')) {
    AppState.filterLevel = 'SEMUA'; AppState.qJalur = '';
    $('fq-jalur').value = ''; if ($('in-cari-global')) $('in-cari-global').value = '';
    renderJalurSemua();
  }
});

document.addEventListener('click', function (e) {
  const buka = e.target.closest('[data-buka-jalur]');
  if (buka) { bukaJalur(buka.dataset.bukaJalur, buka.dataset.materi || ''); return; }
  const lihat = e.target.closest('[data-lihat-jalur]');
  if (lihat) bukaBayarUntuk(lihat.dataset.lihatJalur);
});

function muatPengumuman() {
  renderPengumuman();
  swr('peng', 60000, function (done, silent) {
    panggil('daftarPengumuman', [AppState.token], done, null, { silent: silent, noToast: silent });
  }, function (data) { AppState.pengumuman = data; renderPengumuman(); });
}
function renderPengumuman() {
  const d = AppState.pengumuman || [];
  $('list-pengumuman').innerHTML = d.length ? d.map(function (p) {
    return '<div class="panel peng-item"><div class="peng-head"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      (p.Penting === 'YA' ? '<span class="badge peng-penting">' + ikon('alert', 'ic-sm') + ' Penting</span>' : '<span class="badge badge-soft">Info</span>') +
      '<h4>' + esc(p.Judul) + '</h4></div><span class="muted">' + tglJam(p.DibuatPada) + '</span></div><p class="peng-isi">' + esc(p.Isi) + '</p></div>';
  }).join('') : emptyState('megaphone', 'Belum ada pengumuman', 'Kabar terbaru dari pengajar akan muncul di sini.');
}
// ===== AKHIR BLOK: BERANDA, JALUR, PENGUMUMAN =====


// ===== BLOK: MATERI (silabus 0 RPC, Optimistic UI) =====
function muatDetailJalur(jalurId, selesai, silent) {
  const c = AppState.detailCache[jalurId];
  if (c && (Date.now() - c.ts) < TTL_DETAIL) { selesai(c.data); return; }
  panggil('detailJalur', [jalurId, AppState.token], function (data) {
    AppState.detailCache[jalurId] = { ts: Date.now(), data: data };
    selesai(data);
  }, null, { silent: !!silent });
}

function muatMateriDefault() {
  const dimiliki = AppState.jalur.filter(function (j) { return j.Dimiliki; });
  let last = ''; try { last = localStorage.getItem('vbc_last_jalur') || ''; } catch (e) {}
  const pilih = AppState.currentJalurId && dimiliki.some(function (j) { return j.JalurID === AppState.currentJalurId; }) ? AppState.currentJalurId
    : (dimiliki.some(function (j) { return j.JalurID === last; }) ? last
    : (AppState.ringkasan && AppState.ringkasan.lanjut ? AppState.ringkasan.lanjut.JalurID : (dimiliki[0] ? dimiliki[0].JalurID : '')));
  if (pilih) { bukaJalur(pilih, ''); return; }
  navigateTo('jalur');
  toast('Anda belum memiliki jalur. Klaim kode redeem atau beli jalur terlebih dahulu.');
}

function bukaJalur(jalurId, materiId) {
  muatDetailJalur(jalurId, function (data) {
    AppState.currentJalurId = jalurId;
    try { localStorage.setItem('vbc_last_jalur', jalurId); } catch (e) {}
    AppState.daftarMateri = data.materi || [];
    AppState.punyaAkses = !!data.punyaAkses;
    AppState.progressMap = Object.assign({}, (data.progres && data.progres.selesaiIds) || {});
    AppState.namaJalurAktif = data.jalur ? data.jalur.Nama : '';
    if (sectionAktif() !== 'materi') navigateTo('materi', { skipLoad: true });
    const buka = AppState.daftarMateri.filter(function (m) { return !m.Terkunci; });
    let target = materiId && AppState.daftarMateri.filter(function (m) { return m.MateriID === materiId && !m.Terkunci; })[0];
    if (!target) target = buka.filter(function (m) { return !AppState.progressMap[m.MateriID]; })[0] || buka[0];
    if (target) pilihMateri(target.MateriID);
    else tampilJalurTerkunci();
  });
}

function tampilJalurTerkunci() {
  AppState.currentMateriId = '';
  $('bc-jalur').textContent = AppState.namaJalurAktif || 'Jalur';
  $('bc-materi').textContent = 'Terkunci';
  $('mi-jalur').textContent = AppState.namaJalurAktif || '';
  $('materi-judul').textContent = AppState.daftarMateri.length ? 'Jalur belum terbuka' : 'Belum ada materi';
  $('materi-deskripsi').textContent = AppState.daftarMateri.length ? 'Klaim kode redeem atau selesaikan pembayaran untuk membuka materi jalur ini.' : 'Materi akan tampil di sini setelah ditambahkan pengajar.';
  $('materi-chips').innerHTML = '';
  renderPlayer(null);
  renderSilabus('');
  renderProgres();
  renderBerkas();
}

function hitungLokal() {
  const total = AppState.daftarMateri.length;
  let selesai = 0;
  AppState.daftarMateri.forEach(function (m) { if (AppState.progressMap[m.MateriID]) selesai++; });
  return { total: total, selesai: selesai, persen: total ? Math.round(selesai / total * 100) : 0 };
}
function renderProgres() {
  const p = hitungLokal();
  $('progres-jalur').textContent = AppState.namaJalurAktif || '';
  $('progres-persen').textContent = p.persen + '%';
  $('progres-teks').textContent = p.selesai + ' dari ' + p.total + ' modul selesai';
  $('progres-bar').style.width = p.persen + '%';
  const C = 326.73;
  $('progres-ring').setAttribute('stroke-dashoffset', String(C * (1 - p.persen / 100)));
}

function renderSilabus(aktifId) {
  const d = AppState.daftarMateri;
  $('silabus-jumlah').textContent = d.length + ' Modul';
  $('list-silabus').innerHTML = d.map(function (m, i) {
    const done = !!AppState.progressMap[m.MateriID];
    const cur = m.MateriID === aktifId;
    const cls = (cur ? 'current ' : '') + (done ? 'done ' : '') + (m.Terkunci ? 'locked' : '');
    const icon = m.Terkunci ? 'lock' : (done ? 'check-c' : (cur ? 'play-c' : 'clock'));
    const jPdf = Array.isArray(m.LampiranPDF) ? m.LampiranPDF.length : (Number(m.JumlahPDF) || 0);
    const pdfTag = jPdf ? (' • ' + jPdf + ' PDF') : '';
    const status = m.Terkunci ? 'Terkunci' : (done ? 'Selesai' : (cur ? 'Sedang Dipelajari' : (m.DurasiMenit || 0) + ' mnt'));
    return '<li class="' + cls + '" data-materi="' + esc(m.MateriID) + '"' + (m.Terkunci ? ' data-terkunci="1"' : '') + '>' +
      ikon(icon) + '<span><span class="sl-meta">Modul ' + (i + 1) + ' • ' + status + pdfTag + '</span><span class="sl-judul">' + esc(m.Judul) + '</span></span></li>';
  }).join('') || '<li class="locked"><span class="muted">Belum ada modul.</span></li>';
}
$('list-silabus') && $('list-silabus').addEventListener('click', function (e) {
  const li = e.target.closest('li[data-materi]'); if (!li) return;
  if (li.dataset.terkunci) { toast('Materi terkunci. Klaim kode redeem atau selesaikan pembayaran.', 'err'); return; }
  pilihMateri(li.dataset.materi);   // 0 RPC: memakai silabus dari detailJalur
});

/** Render Markdown ringan bebas XSS (heading, tebal, miring, daftar, tautan aman, kode/prompt + tombol Salin). */
function renderMarkdownAman_(raw) {
  const teks = String(raw || '').trim();
  if (!teks) return '';
  const blokKode = [];
  const tanpaBlok = teks.replace(/```[a-zA-Z0-9_-]*\r?\n?([\s\S]*?)```/g, function (_, isi) {
    const idx = blokKode.length;
    blokKode.push(isi.replace(/\r?\n$/, ''));
    return '\u0000CODEBLK_' + idx + '\u0000';
  });
  function formatInline(s) {
    let h = esc(s);
    h = h.replace(/`([^`]+)`/g, '<code class="md-ic">$1</code>');
    h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    h = h.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    h = h.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
    return h;
  }
  const lines = tanpaBlok.split(/\r?\n/);
  const out = [];
  let inUl = false, inOl = false, para = [];
  function flushPara() {
    if (!para.length) return;
    out.push('<p>' + para.map(formatInline).join('<br>') + '</p>');
    para = [];
  }
  function closeLists() {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  }
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const t = ln.trim();
    const mBlk = t.match(/^\u0000CODEBLK_(\d+)\u0000$/);
    if (mBlk) {
      flushPara(); closeLists();
      const rawCode = blokKode[Number(mBlk[1])] || '';
      out.push('<div class="md-code-wrap"><button type="button" class="btn-copy-sm md-copy">Salin</button><pre class="md-pre"><code>' + esc(rawCode) + '</code></pre></div>');
      continue;
    }
    if (!t) { flushPara(); closeLists(); continue; }
    const mH = t.match(/^(#{1,3})\s+(.+)$/);
    if (mH) {
      flushPara(); closeLists();
      const lvl = mH[1].length === 1 ? 'h2' : (mH[1].length === 2 ? 'h3' : 'h4');
      out.push('<' + lvl + '>' + formatInline(mH[2]) + '</' + lvl + '>');
      continue;
    }
    const mUl = t.match(/^[-*•]\s+(.+)$/);
    if (mUl) {
      flushPara();
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push('<li>' + formatInline(mUl[1]) + '</li>');
      continue;
    }
    const mOl = t.match(/^\d+\.\s+(.+)$/);
    if (mOl) {
      flushPara();
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push('<li>' + formatInline(mOl[1]) + '</li>');
      continue;
    }
    closeLists();
    para.push(ln);
  }
  flushPara(); closeLists();
  return out.join('');
}

document.addEventListener('click', function (e) {
  const cBtn = e.target.closest('.md-copy');
  if (!cBtn) return;
  const codeEl = cBtn.parentElement && cBtn.parentElement.querySelector('code');
  if (codeEl) salinTeks(codeEl.textContent || '', cBtn);
});

$('btn-buka-tab-pdf') && $('btn-buka-tab-pdf').addEventListener('click', function () {
  const tBtn = document.querySelector('#sec-materi .tab[data-tab="berkas"]');
  if (tBtn) tBtn.click();
});

function pdfModul_(m) {
  if (!m) return [];
  if (Array.isArray(m.LampiranPDF)) return m.LampiranPDF;
  if (m.Tipe === 'PDF' && (m.EmbedUrl || m.UnduhUrl)) {
    return [{ id: m.MateriID, nama: (m.Judul || 'Dokumen') + '.pdf', embedUrl: m.EmbedUrl || '', unduhUrl: m.UnduhUrl || '' }];
  }
  return [];
}

function pilihMateri(materiId) {
  const m = AppState.daftarMateri.filter(function (x) { return x.MateriID === materiId; })[0];
  if (!m) return;
  AppState.currentMateriId = materiId;
  const idx = AppState.daftarMateri.indexOf(m);
  const pdfs = pdfModul_(m);
  const adaVideo = !!(m.EmbedUrl && m.Provider !== 'Tanpa' && m.Tipe !== 'PDF' && m.Tipe !== 'Teks');
  const kontenTeks = String(m.KontenTeks || '').trim();

  $('bc-jalur').textContent = AppState.namaJalurAktif || 'Jalur';
  $('bc-materi').textContent = 'Modul ' + (idx + 1);
  $('mi-jalur').textContent = AppState.namaJalurAktif || '';
  $('materi-judul').textContent = 'Modul ' + (idx + 1) + ': ' + m.Judul;
  $('materi-deskripsi').textContent = m.Deskripsi || (kontenTeks ? '' : 'Tidak ada deskripsi untuk modul ini.');
  $('materi-deskripsi').hidden = !m.Deskripsi && !!kontenTeks;

  const ktEl = $('materi-konten-teks');
  if (ktEl) {
    if (kontenTeks) { ktEl.innerHTML = renderMarkdownAman_(kontenTeks); ktEl.hidden = false; }
    else { ktEl.innerHTML = ''; ktEl.hidden = true; }
  }
  const callout = $('materi-pdf-callout');
  if (callout) {
    callout.hidden = !pdfs.length;
    if (pdfs.length && $('materi-pdf-callout-teks')) {
      $('materi-pdf-callout-teks').textContent = 'Modul ini memiliki ' + pdfs.length + ' file PDF pendukung.';
    }
  }
  const tbBadge = $('tab-berkas-badge');
  if (tbBadge) { tbBadge.hidden = !pdfs.length; tbBadge.textContent = pdfs.length; }

  const chips = [];
  if (adaVideo) chips.push('<span class="chip chip-teal">' + ikon('play-c') + ' Video ' + esc(m.Provider || '') + '</span>');
  if (pdfs.length) chips.push('<span class="chip chip-amber">' + ikon('pdf') + ' ' + pdfs.length + ' PDF</span>');
  if (kontenTeks) chips.push('<span class="chip">' + ikon('file') + ' Materi Teks</span>');
  if (!chips.length) chips.push('<span class="chip chip-teal">' + esc(m.Tipe || 'Modul') + '</span>');
  if (m.DurasiMenit) chips.push('<span class="chip">' + ikon('clock') + ' ' + m.DurasiMenit + ' menit</span>');
  if (AppState.progressMap[materiId]) chips.push('<span class="chip chip-teal">' + ikon('check-c') + ' Selesai</span>');
  $('materi-chips').innerHTML = chips.join('');

  renderPlayer(m);
  renderSilabus(materiId);
  renderProgres();
  renderBerkas();
  renderTombolSelesai();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderTombolSelesai() {
  const btn = $('btn-tandai-selesai');
  const done = !!AppState.progressMap[AppState.currentMateriId];
  btn.disabled = !AppState.currentMateriId || done;
  $('btn-tandai-teks').textContent = done ? 'Sudah Selesai' : 'Tandai Selesai';
  const i = AppState.daftarMateri.findIndex(function (x) { return x.MateriID === AppState.currentMateriId; });
  $('btn-sebelumnya').disabled = i <= 0;
  const berikut = AppState.daftarMateri[i + 1];
  $('btn-selanjutnya').disabled = i < 0 || !berikut || !!berikut.Terkunci;
}

function renderPlayer(m) {
  const wrap = $('player-wrap');
  const host = $('player-host');
  const ph = $('btn-play-placeholder');
  const badge = $('player-durasi');
  const adaVideo = !!(m && m.EmbedUrl && m.Provider !== 'Tanpa' && m.Tipe !== 'Teks' && m.Tipe !== 'PDF');
  if (adaVideo) {
    if (wrap) wrap.hidden = false;
    ph.style.display = 'none';
    badge.hidden = true;
    // Jangan muat ulang iframe jika URL video sama (cegah video ter-reset saat klik Tandai Selesai)
    if (host.dataset.embedUrl === m.EmbedUrl && host.querySelector('iframe')) return;
    host.dataset.embedUrl = m.EmbedUrl;
    host.innerHTML = '<iframe src="' + esc(m.EmbedUrl) + '" allowfullscreen loading="lazy" title="' + esc(m.Judul) + '" referrerpolicy="no-referrer-when-downgrade"></iframe>';
    return;
  }
  delete host.dataset.embedUrl;
  host.innerHTML = '';
  const pdfs = pdfModul_(m);
  const adaTeks = !!(m && String(m.KontenTeks || '').trim());
  // Jika modul hanya berisi Teks atau PDF tanpa video, sembunyikan kotak video hitam agar pembacaan langsung lega
  if (m && (adaTeks || pdfs.length)) {
    if (wrap) wrap.hidden = true;
    return;
  }
  if (wrap) wrap.hidden = false;
  ph.style.display = 'flex';
  badge.hidden = !m;
  badge.textContent = m ? 'Sumber video belum diisi' : '';
}

function renderBarisPdf_(f, subTeks) {
  return '<div class="file-row"><span class="file-ic">' + ikon('pdf') + '</span>' +
    '<div class="file-meta"><div class="file-name">' + esc(f.nama || f.Judul || 'Dokumen.pdf') + '</div><div class="file-sub">' + esc(subTeks || 'PDF • Google Drive') + '</div></div>' +
    '<div class="file-actions">' +
    (f.embedUrl ? '<button type="button" class="btn btn-secondary btn-sm" data-pratinjau-berkas="' + esc(f.embedUrl) + '">' + ikon('eye', 'ic-sm') + ' Pratinjau</button>' : '') +
    (f.unduhUrl ? '<a class="btn btn-secondary btn-sm" target="_blank" rel="noopener" href="' + esc(f.unduhUrl) + '">' + ikon('download', 'ic-sm') + ' Unduh</a>' : '') +
    '</div></div>';
}

function renderBerkas() {
  const cur = AppState.daftarMateri.filter(function (x) { return x.MateriID === AppState.currentMateriId; })[0] || null;
  const pdfSaatIni = (cur && !cur.Terkunci) ? pdfModul_(cur) : [];
  $('berkas-preview').hidden = true; $('berkas-preview').removeAttribute('src');

  if ($('berkas-modul-jumlah')) $('berkas-modul-jumlah').textContent = pdfSaatIni.length ? pdfSaatIni.length + ' file PDF' : '';
  if ($('list-berkas-modul')) {
    $('list-berkas-modul').innerHTML = pdfSaatIni.length
      ? pdfSaatIni.map(function (f) { return renderBarisPdf_(f, 'PDF Modul Ini • Google Drive'); }).join('')
      : '<p class="muted">Modul ini tidak memiliki lampiran file PDF.</p>';
  }

  // Kumpulkan semua PDF dari seluruh modul lain di jalur ini sebagai referensi
  const semuaPdf = [];
  AppState.daftarMateri.forEach(function (m, idx) {
    if (m.Terkunci) return;
    pdfModul_(m).forEach(function (p) {
      semuaPdf.push({ nama: p.nama, embedUrl: p.embedUrl, unduhUrl: p.unduhUrl, sub: 'Modul ' + (idx + 1) + ': ' + m.Judul });
    });
  });
  const wrapJalur = $('wrap-berkas-jalur');
  if (wrapJalur) wrapJalur.hidden = !semuaPdf.length;
  $('berkas-jumlah').textContent = semuaPdf.length ? semuaPdf.length + ' berkas di jalur ini' : '';
  $('list-berkas').innerHTML = semuaPdf.map(function (f) { return renderBarisPdf_(f, f.sub); }).join('');
}
document.addEventListener('click', function (e) {
  const b = e.target.closest('[data-pratinjau-berkas]');
  if (b) { const f = $('berkas-preview'); f.src = b.dataset.pratinjauBerkas; f.hidden = false; f.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
});

/** Sinkronkan progres lokal ke AppState.jalur, ringkasan, dan snapshot localStorage (hemat 1 RPC muatAwal per modul). */
function sinkronProgresLokal_(jalurId, selesai, total, persen) {
  const j = jalurById(jalurId);
  if (j && j.Dimiliki) {
    const lama = Number(j.Selesai) || 0;
    const selisih = Math.max(0, (Number(selesai) || 0) - lama);
    j.Selesai = selesai;
    j.Persen = persen;
    if (AppState.ringkasan && selisih > 0) {
      AppState.ringkasan.jumlahMateriBaru = Math.max(0, (Number(AppState.ringkasan.jumlahMateriBaru) || 0) - selisih);
    }
  }
  const nextModul = AppState.daftarMateri.filter(function (m) { return !m.Terkunci && !AppState.progressMap[m.MateriID]; })[0] || null;
  if (AppState.ringkasan) {
    if (nextModul) {
      const idx = AppState.daftarMateri.indexOf(nextModul);
      const itemBaru = {
        JalurID: jalurId, NamaJalur: AppState.namaJalurAktif || (j ? j.Nama : ''),
        MateriID: nextModul.MateriID, Judul: nextModul.Judul, DurasiMenit: Number(nextModul.DurasiMenit) || 0,
        Nomor: idx + 1, TotalModul: AppState.daftarMateri.length, Selesai: selesai, Persen: persen, Terakhir: new Date().toISOString()
      };
      AppState.ringkasan.lanjut = itemBaru;
      AppState.materiTerbaru = [itemBaru].concat((AppState.materiTerbaru || []).filter(function (x) { return x.JalurID !== jalurId; })).slice(0, 3);
    } else {
      AppState.materiTerbaru = (AppState.materiTerbaru || []).filter(function (x) { return x.JalurID !== jalurId; });
      AppState.ringkasan.lanjut = AppState.materiTerbaru[0] || null;
    }
  }
  if (AppState.profil) {
    lsSet(LS_BOOT, {
      email: AppState.profil.email, ts: Date.now(),
      data: { profil: AppState.profil, jalur: AppState.jalur, pengumuman: AppState.pengumuman, materiTerbaru: AppState.materiTerbaru, ringkasan: AppState.ringkasan, konfig: AppState.konfig }
    });
  }
}

/** Tandai Selesai: Optimistic UI 0 ms tanpa reset video, 1 RPC senyap (tanpa muatAwal ke-2), rollback otomatis bila gagal. */
$('btn-tandai-selesai') && $('btn-tandai-selesai').addEventListener('click', function () {
  const materiId = AppState.currentMateriId, jalurId = AppState.currentJalurId;
  if (!materiId || AppState.progressMap[materiId]) return;
  AppState.progressMap[materiId] = true;
  const c = AppState.detailCache[jalurId];
  if (c && c.data.progres) c.data.progres.selesaiIds[materiId] = true;
  pilihMateriTanpaScroll(materiId);
  toast('Modul ditandai selesai.', 'ok');
  panggil('tandaiSelesai', [AppState.token, materiId], function (res) {
    if (res) sinkronProgresLokal_(jalurId, res.selesai, res.total, res.persen);
  }, function () {
    delete AppState.progressMap[materiId];
    if (c && c.data.progres) delete c.data.progres.selesaiIds[materiId];
    if (AppState.currentMateriId === materiId) pilihMateriTanpaScroll(materiId);
  }, { silent: true });
});
function pilihMateriTanpaScroll(id) { const y = window.scrollY; pilihMateri(id); window.scrollTo(0, y); }

$('btn-sebelumnya') && $('btn-sebelumnya').addEventListener('click', function () { navMateri(-1); });
$('btn-selanjutnya') && $('btn-selanjutnya').addEventListener('click', function () { navMateri(1); });
function navMateri(arah) {
  const i = AppState.daftarMateri.findIndex(function (x) { return x.MateriID === AppState.currentMateriId; });
  const berikut = AppState.daftarMateri[i + arah];
  if (berikut && !berikut.Terkunci) pilihMateri(berikut.MateriID);
}
$$('.tab').forEach(function (tab) {
  tab.addEventListener('click', function () {
    $$('.tab').forEach(function (t) { t.classList.remove('active'); });
    $$('.tab-pane').forEach(function (p) { p.classList.remove('active'); });
    tab.classList.add('active');
    $('tab-' + tab.dataset.tab).classList.add('active');
  });
});
$('btn-lanjut') && $('btn-lanjut').addEventListener('click', function () {
  if (this.dataset.bukaJalur) bukaJalur(this.dataset.bukaJalur, this.dataset.materi || '');
});
// ===== AKHIR BLOK: MATERI =====


// ===== BLOK: KLAIM KODE & PEMBAYARAN =====
$$('.form-klaim').forEach(function (form) {
  const inp = form.querySelector('.in-kode');
  inp.addEventListener('input', function () { inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    const out = form.parentElement.querySelector('.klaim-hasil');
    const btn = form.querySelector('button[type=submit]');
    const kode = inp.value.trim();
    out.hidden = false;
    if (kode.length !== 8) { out.className = 'form-hint klaim-hasil err'; out.textContent = 'Kode terdiri dari 8 karakter. Periksa kembali.'; return; }
    out.className = 'form-hint klaim-hasil'; out.textContent = 'Memproses…';
    setBtnLoading(btn, true);
    panggil('klaimKode', [AppState.token, kode], function (data, pesan) {
      setBtnLoading(btn, false);
      out.className = 'form-hint klaim-hasil ok';
      out.textContent = pesan + ' Jalur: ' + (data.namaJalur || data.jalurId);
      inp.value = '';
      toast('Jalur ' + (data.namaJalur || '') + ' terbuka.', 'ok');
      AppState.detailCache = {};
      if (data && data.boot) terapkanMuatAwal(data.boot, false);
      else panggil('muatAwal', [AppState.token], function (d) { terapkanMuatAwal(d, false); }, null, { silent: true, noToast: true });
    }, function (res) {
      setBtnLoading(btn, false);
      out.className = 'form-hint klaim-hasil err';
      out.textContent = (res && res.pesan) || 'Klaim gagal.';
    }, { noToast: true });
  });
});

function bukaBayarUntuk(jalurId) {
  AppState.currentBayarJalur = jalurId;
  navigateTo('bayar');
}

// --- Gambar QRIS: sessionStorage (0 ms saat kunjungan ulang) + fallback berantai ---
let _qrReqSeq = 0;
function qrDariCache() {
  try { const c = JSON.parse(sessionStorage.getItem(SS_QR)); if (c && c.sumber && c.sumber.length && (Date.now() - c.ts) < TTL_QR) return c; } catch (e) {}
  return null;
}
function qrSimpan(sumber, merchant, catatan) {
  try { sessionStorage.setItem(SS_QR, JSON.stringify({ ts: Date.now(), sumber: sumber, merchant: merchant, catatan: catatan })); } catch (e) {}
}
function tampilkanQrDenganFallback(sumberList, pesanGagal, reqId, meta) {
  const img = $('img-qr'), kosong = $('qr-kosong');
  if (!img || !kosong) return;
  const daftar = (sumberList || []).filter(Boolean);
  function gagal(pesan) {
    img.onload = null; img.onerror = null; img.hidden = true; img.removeAttribute('src');
    kosong.textContent = pesan; kosong.hidden = false;
  }
  if (!daftar.length) { gagal(pesanGagal || 'Gambar QR belum dikonfigurasi admin.'); return; }
  let idx = 0;
  function cobaBerikut() {
    if (reqId !== _qrReqSeq) return;
    if (idx >= daftar.length) { gagal(pesanGagal || 'Gambar QR gagal dimuat. Periksa pengaturan QR_FILE_ID atau hubungi admin.'); return; }
    const url = daftar[idx++];
    img.referrerPolicy = 'no-referrer';
    img.onload = function () {
      if (reqId !== _qrReqSeq) return;
      if (img.naturalWidth > 0) {
        img.hidden = false; kosong.hidden = true;
        if (meta) qrSimpan([url], meta.merchant, meta.catatan);
      } else cobaBerikut();
    };
    img.onerror = function () { if (reqId === _qrReqSeq) cobaBerikut(); };
    img.src = url;
  }
  cobaBerikut();
}
function muatGambarQr() {
  const img = $('img-qr'), kosong = $('qr-kosong');
  if (!img || !kosong) return;
  const reqId = ++_qrReqSeq;
  const c = qrDariCache();
  if (c) {
    if (c.merchant !== undefined) $('bayar-merchant').textContent = c.merchant;
    if (c.catatan !== undefined) $('bayar-catatan').textContent = c.catatan;
    tampilkanQrDenganFallback(c.sumber, '', reqId, null);
    return;
  }
  img.hidden = true; kosong.textContent = 'Memuat gambar QRIS…'; kosong.hidden = false;
  panggil('ambilGambarQr', [], function (d) {
    if (reqId !== _qrReqSeq) return;
    if (d.merchant !== undefined) $('bayar-merchant').textContent = d.merchant;
    if (d.catatan !== undefined) $('bayar-catatan').textContent = d.catatan;
    const sumber = [];
    if (d.dataUrl) sumber.push(d.dataUrl);
    (d.fallbackUrls || []).forEach(function (u) { if (u && sumber.indexOf(u) === -1) sumber.push(u); });
    tampilkanQrDenganFallback(sumber, d.pesanInfo, reqId, { merchant: d.merchant || '', catatan: d.catatan || '' });
  }, function () {
    if (reqId !== _qrReqSeq) return;
    const id = AppState.konfig && AppState.konfig.qrFileId;
    tampilkanQrDenganFallback(id ? ['https://lh3.googleusercontent.com/d/' + encodeURIComponent(id) + '=w1000', 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w1000'] : [], 'Gambar QR gagal dimuat. Muat ulang halaman atau hubungi admin.', reqId, null);
  }, { silent: true, noToast: true });
}

function jalurUntukBayar() {
  const belum = AppState.jalur.filter(function (j) { return !j.Dimiliki; });
  return belum.length ? belum : AppState.jalur;
}
function isiJalurBayar() {
  const sel = $('bayar-jalur-pilih');
  const daftar = jalurUntukBayar();
  sel.innerHTML = daftar.map(function (j) { return '<option value="' + esc(j.JalurID) + '">' + esc(j.Nama) + ' — ' + rupiah(j.Harga) + '</option>'; }).join('');
  let pilih = AppState.currentBayarJalur;
  if (!daftar.some(function (j) { return j.JalurID === pilih; })) pilih = daftar[0] ? daftar[0].JalurID : '';
  sel.value = pilih; AppState.currentBayarJalur = pilih;
  renderInfoBayar();
}
function renderInfoBayar() {
  const j = AppState.jalur.filter(function (x) { return x.JalurID === AppState.currentBayarJalur; })[0];
  $('bayar-jalur-nama').textContent = j ? j.Nama : 'Belum ada jalur';
  $('bayar-nominal').textContent = Number(j ? j.Harga : 0).toLocaleString('id-ID');
  $('bayar-jalur-meta').innerHTML = j ? lvlBadge(j.Level) + '<span class="chip">' + ikon('clock', 'ic-sm') + fmtDurasi(j.DurasiMenit) + '</span><span class="chip">' + ikon('book', 'ic-sm') + (j.JumlahMateri || 0) + ' Modul</span>' : '';
}
$('bayar-jalur-pilih') && $('bayar-jalur-pilih').addEventListener('change', function () { AppState.currentBayarJalur = this.value; renderInfoBayar(); });

function muatBayar() {
  muatGambarQr();
  isiJalurBayar();
  const inWa = $('bf-nowa');
  if (inWa && !inWa.value && AppState.profil && AppState.profil.noWa) inWa.value = AppState.profil.noWa;
  if ($('bf-nama') && !$('bf-nama').value && AppState.profil) $('bf-nama').value = AppState.profil.nama || '';
  swr('bayar:riwayat', 30000, function (done, silent) {
    const batalSkel = silent ? function () {} : tundaSkel_(function () { $('tbody-pembayaran-saya').innerHTML = skelBaris(2, 5); }, 90);
    panggil('daftarPembayaranSaya', [AppState.token], function (d) { batalSkel(); done(d); }, function () { batalSkel(); }, { silent: true, noToast: silent });
  }, renderRiwayatSaya);
}

function renderRiwayatSaya(rows) {
  const badgeCls = { 'Menunggu': 'badge-warn', 'Terverifikasi': 'badge-ok', 'Ditolak': 'badge-danger' };
  $('tbody-pembayaran-saya').innerHTML = rows.length ? rows.map(function (p) {
    const j = jalurById(p.JalurID);
    const kode = (p.Status === 'Terverifikasi' && p.KodeRedeem)
      ? '<div><code class="code-chip">' + esc(p.KodeRedeem) + '</code><button type="button" class="btn-copy-sm" data-salin-kode="' + esc(p.KodeRedeem) + '">' + ikon('copy', 'ic-sm') + ' Salin</button></div>' : '';
    const cat = p.CatatanAdmin && p.Status !== 'Terverifikasi' ? '<div class="muted">' + esc(p.CatatanAdmin) + '</div>' : '';
    return '<tr><td class="nw">' + tgl(p.DibuatPada) + '</td><td>' + esc(j ? j.Nama : p.JalurID) + '</td><td class="nw">' + rupiah(p.Nominal) + '</td>' +
      '<td><span class="badge dot-b ' + (badgeCls[p.Status] || 'badge-neutral') + '">' + esc(p.Status) + '</span></td><td>' + (kode + cat || '<span class="muted">—</span>') + '</td></tr>';
  }).join('') : '<tr><td colspan="5">' + emptyState('receipt', 'Belum ada riwayat pembayaran', 'Transaksi pembelian jalur belajar Anda melalui QRIS akan muncul di sini.').replace('panel empty', 'empty') + '</td></tr>';
}

function kompresGambar(file) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () {
      const img = new Image();
      img.onload = function () {
        const max = 1280;
        let w = img.width, h = img.height;
        const sisiTerpanjang = Math.max(w, h);
        if (sisiTerpanjang > max) {
          const skala = max / sisiTerpanjang;
          w = Math.round(w * skala);
          h = Math.round(h * skala);
        }
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve({ dataUrl: c.toDataURL('image/jpeg', 0.8), name: file.name.replace(/\.\w+$/, '') + '.jpg', mime: 'image/jpeg' });
      };
      img.onerror = function () { reject(new Error('File bukan gambar yang valid.')); };
      img.src = reader.result;
    };
    reader.onerror = function () { reject(new Error('File tidak dapat dibaca.')); };
    reader.readAsDataURL(file);
  });
}
function waValid(v) { const d = String(v || '').replace(/[\s\-().]/g, ''); return /^(\+?62|0)8\d{7,12}$/.test(d); }

let _previewObjUrl = '';
function tampilPreviewBukti(file) {
  const box = $('bf-preview');
  if (_previewObjUrl) { try { URL.revokeObjectURL(_previewObjUrl); } catch (e) {} _previewObjUrl = ''; }
  if (!file) { box.hidden = true; return; }
  _previewObjUrl = URL.createObjectURL(file);
  box.querySelector('img').src = _previewObjUrl;
  $('bf-preview-nama').textContent = file.name + ' (' + Math.round(file.size / 1024) + ' KB)';
  box.hidden = false;
}
$('bf-bukti') && $('bf-bukti').addEventListener('change', function () { tampilPreviewBukti(this.files[0]); });
['dragenter', 'dragover'].forEach(function (ev) { $('dropzone') && $('dropzone').addEventListener(ev, function () { $('dropzone').classList.add('drag'); }); });
['dragleave', 'drop'].forEach(function (ev) { $('dropzone') && $('dropzone').addEventListener(ev, function () { $('dropzone').classList.remove('drag'); }); });

$('form-bukti') && $('form-bukti').addEventListener('submit', async function (e) {
  e.preventDefault();
  const out = $('bukti-hasil'), btn = $('btn-kirim-bukti');
  if (btn && btn.disabled) return;
  const file = $('bf-bukti').files[0];
  const noWa = $('bf-nowa').value.trim();
  out.hidden = false; out.className = 'form-hint err';
  if (!AppState.currentBayarJalur) { out.textContent = 'Pilih jalur yang dibeli.'; return; }
  if (!$('bf-nama').value.trim() || !noWa || !$('bf-waktu').value) { out.textContent = 'Nama pengirim, nomor WhatsApp aktif, dan tanggal transfer wajib diisi.'; return; }
  if (!waValid(noWa)) { out.textContent = 'Nomor WhatsApp tidak valid. Contoh: 081234567890.'; return; }
  if (!file) { out.textContent = 'Screenshot bukti wajib diunggah.'; return; }
  out.className = 'form-hint'; out.textContent = 'Mengompres & mengunggah…';
  setBtnLoading(btn, true, 'Mengirim bukti…');
  try {
    const c = await kompresGambar(file);
    const reqId = buatReqId_();
    panggil('kirimBukti', [AppState.token, {
      jalurId: AppState.currentBayarJalur, namaPengirim: $('bf-nama').value.trim(), noWa: noWa,
      waktuTransfer: $('bf-waktu').value, noReferensi: $('bf-referensi').value.trim()
    }, c.dataUrl, c.name, c.mime, reqId], function (data, pesan) {
      setBtnLoading(btn, false);
      out.className = 'form-hint ok'; out.textContent = pesan + ' ID: ' + data.pembayaranId;
      toast('Bukti berhasil diunggah.', 'ok');
      if (AppState.profil) AppState.profil.noWa = noWa;
      $('bf-referensi').value = ''; $('bf-bukti').value = ''; tampilPreviewBukti(null);
      if (data && data.item) {
        const cur = (_swr['bayar:riwayat'] && Array.isArray(_swr['bayar:riwayat'].data)) ? _swr['bayar:riwayat'].data : [];
        const baru = [data.item].concat(cur.filter(function (x) { return x.PembayaranID !== data.item.PembayaranID; }));
        _swr['bayar:riwayat'] = { ts: Date.now(), data: baru, hash: hashRingan_(baru) };
        renderRiwayatSaya(baru);
      } else {
        swrBuang('bayar:riwayat'); muatBayar();
      }
    }, function (res) {
      setBtnLoading(btn, false);
      out.className = 'form-hint err'; out.textContent = (res && res.pesan) || 'Gagal mengirim bukti.';
    }, { noToast: true });
  } catch (err) { setBtnLoading(btn, false); out.className = 'form-hint err'; out.textContent = 'Gagal membaca gambar: ' + err.message; }
});

document.addEventListener('click', function (e) {
  const salin = e.target.closest('[data-salin-kode]');
  if (salin) salinTeks(salin.dataset.salinKode, salin);
});
// ===== AKHIR BLOK: KLAIM & PEMBAYARAN =====


// ===== BLOK: ADMIN — VERIFIKASI PEMBAYARAN =====
const AdminV = { pembayaran: [], ringkasan: null, filter: 'SEMUA', q: '', aktifId: '', buktiCache: {}, buktiOrder: [], limit: PAGE_STEP };
function simpanBuktiCache_(id, url) {
  AdminV.buktiCache[id] = url;
  const idx = AdminV.buktiOrder.indexOf(id);
  if (idx > -1) AdminV.buktiOrder.splice(idx, 1);
  AdminV.buktiOrder.push(id);
  while (AdminV.buktiOrder.length > 15) delete AdminV.buktiCache[AdminV.buktiOrder.shift()];
}

function isiFormPengaturanWa(d) {
  if (!d) return;
  const badge = $('wa-status-badge');
  if (badge) {
    if (!d.tokenAda) { badge.className = 'badge badge-warn dot-b'; badge.textContent = 'Token Fonnte Belum Diisi'; }
    else if (!d.aktif) { badge.className = 'badge badge-neutral dot-b'; badge.textContent = 'WA Nonaktif'; }
    else if (!d.groupLink) { badge.className = 'badge badge-warn dot-b'; badge.textContent = 'Link Grup WA Kosong'; }
    else { badge.className = 'badge badge-ok dot-b'; badge.textContent = 'WA Fonnte Siap'; }
  }
  $('wa-aktif').value = d.aktif ? 'YA' : 'TIDAK';
  $('wa-token').value = '';
  $('wa-token-info').textContent = d.tokenAda ? '(tersimpan: ' + d.tokenTersamar + ')' : '(belum diisi)';
  $('btn-hapus-token-wa').hidden = !d.tokenAda;
  $('wa-group-link').value = d.groupLink || '';
  $('wa-portal-url').value = d.portalUrl || '';
  $('wa-portal-url').placeholder = d.portalUrlOtomatis ? ('Otomatis: ' + d.portalUrlOtomatis) : 'Kosong = otomatis pakai APP_URL';
}

/** 1 RPC komposit (adminBootVerifikasi) + SWR 30 dtk; filter & pencarian berjalan lokal 0 RPC. */
function muatAdminVerifikasi(paksa) {
  swr('admin:verifikasi', TTL_ADMIN, function (done, silent) {
    const batalSkel = silent ? function () {} : tundaSkel_(function () { $('tbody-pembayaran').innerHTML = skelBaris(4, 7); }, 90);
    panggil('adminBootVerifikasi', [AppState.token], function (d) { batalSkel(); done(d); }, function () {
      batalSkel();
      if (!silent) $('tbody-pembayaran').innerHTML = '<tr><td colspan="7">' + emptyState('alert', 'Data belum dapat dimuat', 'Coba muat ulang halaman ini.').replace('panel empty', 'empty') + '</td></tr>';
    }, { silent: true, noToast: silent, fresh: !!paksa });
  }, function (d) {
    AdminV.pembayaran = d.pembayaran || [];
    AdminV.ringkasan = d.ringkasan || {};
    isiFormPengaturanWa(d.waKonfig);
    renderStatAdmin();
    renderTabelPembayaran();
    $('admin-waktu').textContent = 'Diperbarui ' + jam(new Date().toISOString());
  }, !!paksa);
}

function renderStatAdmin() {
  const r = AdminV.ringkasan || {};
  $('st-menunggu').textContent = r.menunggu || 0;
  $('st-hariini').textContent = r.disetujuiHariIni || 0;
  $('st-total').textContent = Number(r.totalPendaftar || 0).toLocaleString('id-ID');
  if (AppState.ringkasan) AppState.ringkasan.menunggu = r.menunggu || 0;
  const bd = $('nav-badge-verifikasi'); if (bd) { bd.textContent = r.menunggu || 0; bd.hidden = !(r.menunggu > 0); }
}

function renderTabelPembayaran() {
  const badgeCls = { 'Menunggu': 'badge-warn', 'Terverifikasi': 'badge-ok', 'Ditolak': 'badge-danger' };
  const waCls = { 'Terkirim': 'badge-ok', 'Antri': 'badge-warn', 'Gagal': 'badge-danger', 'Nonaktif': 'badge-neutral' };
  const q = AdminV.q.toLowerCase();
  const rows = AdminV.pembayaran.filter(function (p) {
    if (AdminV.filter !== 'SEMUA' && p.Status !== AdminV.filter) return false;
    if (!q) return true;
    return [p.NamaPengirim, p.Email, p.NoWA, p.KodeRedeem].some(function (v) { return String(v || '').toLowerCase().indexOf(q) > -1; });
  });
  const tampil = rows.slice(0, AdminV.limit);
  $$('#filter-pembayaran .pill').forEach(function (b) { b.classList.toggle('active', b.dataset.filter === AdminV.filter); });
  $('tbody-pembayaran').innerHTML = tampil.length ? tampil.map(function (p) {
    const j = jalurById(p.JalurID);
    const aksi = p.Status === 'Menunggu'
      ? '<button type="button" class="btn btn-primary btn-sm" data-periksa="' + esc(p.PembayaranID) + '">Periksa</button>'
      : (p.Status === 'Terverifikasi'
        ? '<button type="button" class="btn btn-secondary btn-sm" data-periksa="' + esc(p.PembayaranID) + '">' + (p.StatusWA === 'Terkirim' ? 'Kirim Ulang WA' : 'Kirim WA') + '</button>'
        : '<button type="button" class="btn btn-secondary btn-sm" data-periksa="' + esc(p.PembayaranID) + '">Lihat</button>');
    const bukti = p.BuktiFileID ? '<button type="button" class="bukti-btn" data-periksa="' + esc(p.PembayaranID) + '">' + ikon('receipt', 'ic-sm') + ' Lihat</button>' : '<span class="muted">—</span>';
    const kode = p.KodeRedeem ? '<code class="code-chip">' + esc(p.KodeRedeem) + '</code>' : '';
    const wa = p.StatusWA ? '<span class="badge dot-b ' + (waCls[p.StatusWA] || 'badge-neutral') + '">WA: ' + esc(p.StatusWA) + '</span>' : '';
    return '<tr data-row="' + esc(p.PembayaranID) + '"' + (p.PembayaranID === AdminV.aktifId ? ' class="row-aktif"' : '') + '>' +
      '<td class="nw">' + tgl(p.DibuatPada) + '<span class="sub">' + jam(p.DibuatPada) + '</span></td>' +
      '<td><strong>' + esc(p.NamaPengirim || p.NamaAkun || p.Email) + '</strong><span class="sub">' + esc(p.Email) + '</span>' + (p.NoWA ? '<span class="sub">WA: ' + esc(p.NoWA) + '</span>' : '') +
      '<span class="badge dot-b ' + (badgeCls[p.Status] || 'badge-neutral') + '" style="margin-top:6px">' + esc(p.Status) + '</span></td>' +
      '<td>' + esc(j ? j.Nama : p.JalurID) + '</td><td class="nw">' + rupiah(p.Nominal) + '</td><td>' + bukti + '</td>' +
      '<td>' + ((kode || wa) ? '<div class="wa-meta">' + kode + wa + '</div>' : '<span class="muted">—</span>') + '</td>' +
      '<td><div class="row-actions">' + aksi + '</div></td></tr>';
  }).join('') : '<tr><td colspan="7">' + (AdminV.pembayaran.length
      ? emptyState('filter-x', 'Tidak ada hasil', 'Tidak ada pembayaran yang cocok dengan filter atau kata kunci ini.')
      : emptyState('verify', 'Antrean verifikasi kosong', 'Belum ada bukti pembayaran yang masuk.')).replace('panel empty', 'empty') + '</td></tr>';
  renderMoreBar('more-pembayaran', tampil.length, rows.length, function () { AdminV.limit += PAGE_STEP; renderTabelPembayaran(); });
}
$('filter-pembayaran') && $('filter-pembayaran').addEventListener('click', function (e) {
  const b = e.target.closest('.pill'); if (!b) return;
  AdminV.filter = b.dataset.filter; AdminV.limit = PAGE_STEP; renderTabelPembayaran();
});
$('fq-pembayaran') && $('fq-pembayaran').addEventListener('input', debounce(function () { AdminV.q = $('fq-pembayaran').value.trim(); AdminV.limit = PAGE_STEP; renderTabelPembayaran(); }, 120));

// --- Drawer samping periksa bukti ---
function pembayaranById(id) { return AdminV.pembayaran.filter(function (x) { return x.PembayaranID === id; })[0]; }
function bukaDrawerBukti(id) {
  const p = pembayaranById(id); if (!p) return;
  AdminV.aktifId = id;
  const j = AppState.jalur.filter(function (x) { return x.JalurID === p.JalurID; })[0];
  const badgeCls = { 'Menunggu': 'badge-warn', 'Terverifikasi': 'badge-ok', 'Ditolak': 'badge-danger' };
  $('drawer-status').className = 'badge dot-b ' + (badgeCls[p.Status] || 'badge-neutral');
  $('drawer-status').textContent = p.Status;
  $('dr-nama').textContent = p.NamaPengirim || p.NamaAkun || '—';
  $('dr-email').textContent = p.Email;
  $('dr-wa').textContent = p.NoWA || '—';
  $('dr-jalur').textContent = j ? j.Nama : p.JalurID;
  $('dr-nominal').textContent = rupiah(p.Nominal);
  $('dr-waktu').textContent = tgl(p.WaktuTransfer);
  $('dr-ref').textContent = p.NoReferensi || '—';
  $('dr-kode-row').hidden = !p.KodeRedeem; $('dr-kode').textContent = p.KodeRedeem || '';
  $('dr-hasil').hidden = true;
  const menunggu = p.Status === 'Menunggu', terverif = p.Status === 'Terverifikasi';
  $('dr-aksi-menunggu').hidden = !menunggu;
  $('dr-catatan-wrap').hidden = terverif;
  $('dr-catatan').readOnly = !menunggu;
  $('dr-catatan-lbl').textContent = menunggu ? 'Catatan Admin' : 'Alasan penolakan';
  $('dr-catatan').value = menunggu ? '' : (p.CatatanAdmin || '');
  $('dr-wa-wrap').hidden = !terverif; $('dr-wa-input').value = p.NoWA || '';
  $('dr-kirim-ulang').hidden = !terverif;
  $('dr-kirim-ulang').lastChild.textContent = ' ' + (p.StatusWA === 'Terkirim' ? 'Kirim Ulang WA' : 'Kirim WA');
  $('modal-bukti').hidden = false;
  renderTabelPembayaran();
  muatPratinjauBukti(id);
}
function muatPratinjauBukti(id) {
  const box = $('drawer-preview');
  if (AdminV.buktiCache[id]) { box.innerHTML = '<img alt="Bukti pembayaran" src="' + esc(AdminV.buktiCache[id]) + '">'; return; }
  const p = pembayaranById(id);
  if (!p || !p.BuktiFileID) { box.innerHTML = '<span class="muted">Tidak ada bukti terlampir.</span>'; return; }
  box.innerHTML = '<div class="skel" style="width:100%;height:220px;border-radius:0"></div>';
  panggil('adminBuktiPreview', [AppState.token, id], function (d) {
    simpanBuktiCache_(id, d.dataUrl);
    if (AdminV.aktifId === id) box.innerHTML = '<img alt="Bukti pembayaran" src="' + esc(d.dataUrl) + '">';
  }, function () { if (AdminV.aktifId === id) box.innerHTML = '<span class="muted">Bukti gagal dimuat.</span>'; }, { silent: true });
}
function tutupDrawerBukti() {
  const d = $('modal-bukti'); if (!d || d.hidden) return;
  d.hidden = true; AdminV.aktifId = '';
  if (sectionAktif() === 'admin-verifikasi') renderTabelPembayaran();
}
$$('[data-close-modal]').forEach(function (el) { el.addEventListener('click', tutupDrawerBukti); });
document.addEventListener('click', function (e) {
  const b = e.target.closest('[data-periksa]');
  if (b) bukaDrawerBukti(b.dataset.periksa);
});

function ubahLokalPembayaran(id, patch) {
  const p = pembayaranById(id); if (!p) return null;
  const lama = Object.assign({}, p);
  Object.assign(p, patch);
  return lama;
}
function pulihkanPembayaran(id, lama, rLama) {
  const p = pembayaranById(id);
  if (p && lama) Object.keys(lama).forEach(function (k) { p[k] = lama[k]; });
  if (rLama) { AdminV.ringkasan = rLama; renderStatAdmin(); }
  renderTabelPembayaran();
}

/** Setujui: Optimistic UI (baris langsung Terverifikasi), respon server instan, WA+Email dikirim lewat auto-drain. */
$('dr-setujui') && $('dr-setujui').addEventListener('click', function () {
  const id = AdminV.aktifId; const p = pembayaranById(id); if (!p || p.Status !== 'Menunggu') return;
  const catatan = $('dr-catatan').value.trim();
  const rLama = Object.assign({}, AdminV.ringkasan);
  const lama = ubahLokalPembayaran(id, { Status: 'Terverifikasi', StatusWA: 'Antri' });
  AdminV.ringkasan.menunggu = Math.max(0, (rLama.menunggu || 0) - 1);
  AdminV.ringkasan.disetujuiHariIni = (rLama.disetujuiHariIni || 0) + 1;
  renderStatAdmin(); tutupDrawerBukti(); renderTabelPembayaran();
  panggil('adminSetujuiPembayaran', [AppState.token, id, catatan || 'Disetujui.'], function (d, pesan, res) {
    const seg = res && res.sesudah && res.sesudah[0] && res.sesudah[0].ok && res.sesudah[0].data;
    if (seg && Array.isArray(seg.pembayaran)) {
      AdminV.pembayaran = seg.pembayaran; AdminV.ringkasan = seg.ringkasan || AdminV.ringkasan;
      swrIsi_('admin:verifikasi', seg); renderStatAdmin(); renderTabelPembayaran();
    } else {
      ubahLokalPembayaran(id, { KodeRedeem: d.kodeRedeem, StatusWA: d.waStatus || 'Antri', DiverifikasiPada: new Date().toISOString(), NoWA: d.noWa || p.NoWA });
      renderTabelPembayaran(); swrBuang('admin:verifikasi');
    }
    swrBuang('admin:kode');
    toast(pesan, 'ok');
  }, function () { pulihkanPembayaran(id, lama, rLama); }, { silent: true, sesudah: [{ fn: 'adminBootVerifikasi', args: [] }] });
});

$('dr-tolak') && $('dr-tolak').addEventListener('click', function () {
  const id = AdminV.aktifId; const p = pembayaranById(id); if (!p || p.Status !== 'Menunggu') return;
  const alasan = $('dr-catatan').value.trim();
  const out = $('dr-hasil');
  if (alasan.length < 10) { out.hidden = false; out.className = 'form-hint err'; out.textContent = 'Alasan penolakan wajib diisi, minimal 10 karakter.'; $('dr-catatan').focus(); return; }
  const rLama = Object.assign({}, AdminV.ringkasan);
  const lama = ubahLokalPembayaran(id, { Status: 'Ditolak', CatatanAdmin: alasan });
  AdminV.ringkasan.menunggu = Math.max(0, (rLama.menunggu || 0) - 1);
  renderStatAdmin(); tutupDrawerBukti(); renderTabelPembayaran();
  panggil('adminTolakPembayaran', [AppState.token, id, alasan], function (d, pesan, res) {
    const seg = res && res.sesudah && res.sesudah[0] && res.sesudah[0].ok && res.sesudah[0].data;
    if (seg && Array.isArray(seg.pembayaran)) {
      AdminV.pembayaran = seg.pembayaran; AdminV.ringkasan = seg.ringkasan || AdminV.ringkasan;
      swrIsi_('admin:verifikasi', seg); renderStatAdmin(); renderTabelPembayaran();
    } else {
      ubahLokalPembayaran(id, { StatusWA: d.waStatus || '' }); renderTabelPembayaran(); swrBuang('admin:verifikasi');
    }
    toast(pesan, 'ok');
  }, function () { pulihkanPembayaran(id, lama, rLama); }, { silent: true, sesudah: [{ fn: 'adminBootVerifikasi', args: [] }] });
});

$('dr-kirim-ulang') && $('dr-kirim-ulang').addEventListener('click', function () {
  const id = AdminV.aktifId; const p = pembayaranById(id); if (!p) return;
  const nomor = $('dr-wa-input').value.trim();
  const out = $('dr-hasil');
  if (!waValid(nomor)) { out.hidden = false; out.className = 'form-hint err'; out.textContent = 'Nomor WhatsApp tidak valid. Contoh: 081234567890.'; return; }
  const btn = $('dr-kirim-ulang');
  setBtnLoading(btn, true, 'Mengirim…');
  panggil('adminKirimUlangWaPembayaran', [AppState.token, id, nomor], function (d, pesan) {
    setBtnLoading(btn, false);
    ubahLokalPembayaran(id, { StatusWA: 'Terkirim', NoWA: d.noWa || nomor });
    renderTabelPembayaran(); swrBuang('admin:verifikasi');
    out.hidden = false; out.className = 'form-hint ok'; out.textContent = pesan;
    toast(pesan, 'ok');
  }, function (res) {
    setBtnLoading(btn, false);
    out.hidden = false; out.className = 'form-hint err'; out.textContent = (res && res.pesan) || 'Gagal mengirim WA.';
  }, { noToast: true });
});

// --- Pengaturan Konfirmasi WA (Fonnte) ---
$('form-wa-konfig') && $('form-wa-konfig').addEventListener('submit', function (e) {
  e.preventDefault();
  const out = $('wa-konfig-hasil'), btn = $('btn-simpan-wa');
  out.hidden = false; out.className = 'form-hint'; out.textContent = 'Menyimpan…';
  setBtnLoading(btn, true);
  panggil('adminSimpanPengaturanWa', [AppState.token, {
    aktif: $('wa-aktif').value, fonnteToken: $('wa-token').value.trim(),
    groupLink: $('wa-group-link').value.trim(), portalUrl: $('wa-portal-url').value.trim()
  }], function (d) {
    setBtnLoading(btn, false);
    isiFormPengaturanWa(d); swrBuang('admin:verifikasi');
    out.className = 'form-hint ok'; out.textContent = 'Pengaturan WA Fonnte tersimpan.';
    toast('Pengaturan WA Fonnte tersimpan.', 'ok');
  }, function (res) { setBtnLoading(btn, false); out.className = 'form-hint err'; out.textContent = (res && res.pesan) || 'Gagal menyimpan.'; }, { noToast: true });
});
$('btn-hapus-token-wa') && $('btn-hapus-token-wa').addEventListener('click', function () {
  if (!confirm('Hapus Token API Fonnte dari Script Properties?')) return;
  panggil('adminSimpanPengaturanWa', [AppState.token, {
    aktif: $('wa-aktif').value, fonnteToken: '__HAPUS__', groupLink: $('wa-group-link').value.trim(), portalUrl: $('wa-portal-url').value.trim()
  }], function (d) { isiFormPengaturanWa(d); swrBuang('admin:verifikasi'); toast('Token Fonnte dihapus.', 'ok'); });
});
$('btn-uji-wa') && $('btn-uji-wa').addEventListener('click', function () {
  const nomor = $('wa-uji-nomor').value.trim() || (AppState.profil && AppState.profil.noWa) || '';
  const out = $('wa-konfig-hasil');
  if (!waValid(nomor)) { out.hidden = false; out.className = 'form-hint err'; out.textContent = 'Isi nomor WA uji coba yang valid (contoh: 081234567890).'; $('wa-uji-nomor').focus(); return; }
  const btn = $('btn-uji-wa');
  setBtnLoading(btn, true, 'Mengirim…');
  panggil('adminUjiKirimWa', [AppState.token, nomor], function (d, pesan) {
    setBtnLoading(btn, false); out.hidden = false; out.className = 'form-hint ok'; out.textContent = pesan; toast(pesan, 'ok');
  }, function (res) { setBtnLoading(btn, false); out.hidden = false; out.className = 'form-hint err'; out.textContent = (res && res.pesan) || 'Gagal.'; }, { noToast: true });
});
// ===== AKHIR BLOK: ADMIN VERIFIKASI =====


// ===== BLOK: ADMIN — KODE REDEEM =====
const AdminK = { rows: [], filter: 'SEMUA', q: '', baru: [], limit: PAGE_STEP };
function namaJalur(id) { const j = jalurById(id); return j ? j.Nama : id; }

function isiSelectJalur(sel, nilai) {
  if (!sel) return;
  sel.innerHTML = AppState.jalur.map(function (j) { return '<option value="' + esc(j.JalurID) + '">' + esc(j.Nama) + '</option>'; }).join('');
  if (nilai) sel.value = nilai;
}

function muatAdminKode() {
  isiSelectJalur($('kb-jalur'), $('kb-jalur').value);     // 0 RPC: memakai AppState.jalur
  swr('admin:kode', TTL_ADMIN, function (done, silent) {
    const batalSkel = silent ? function () {} : tundaSkel_(function () { $('tbody-kode').innerHTML = skelBaris(4, 7); }, 90);
    panggil('adminDaftarKode', [AppState.token, 'SEMUA', ''], function (d) { batalSkel(); done(d); }, function () { batalSkel(); }, { silent: true, noToast: silent });
  }, function (rows) { AdminK.rows = rows; renderTabelKode(); });
}
function renderTabelKode() {
  const st = { 'Tersedia': 'badge-ok', 'Terpakai': 'badge-soft', 'Dibatalkan': 'badge-danger', 'Kadaluarsa': 'badge-warn' };
  const q = AdminK.q.toLowerCase();
  const rows = AdminK.rows.filter(function (k) {
    if (AdminK.filter !== 'SEMUA' && k.Status !== AdminK.filter) return false;
    return !q || String(k.Kode).toLowerCase().indexOf(q) > -1 || String(k.EmailPemilik || '').toLowerCase().indexOf(q) > -1;
  });
  const tampil = rows.slice(0, AdminK.limit);
  $$('#filter-kode .pill').forEach(function (b) { b.classList.toggle('active', b.dataset.filter === AdminK.filter); });
  $('tbody-kode').innerHTML = tampil.length ? tampil.map(function (k) {
    const aksi = k.Status === 'Tersedia' ? '<button type="button" class="btn btn-danger btn-sm" data-batal-kode="' + esc(k.KodeID) + '">Batalkan</button>' : '<span class="muted">—</span>';
    return '<tr><td><code class="code-chip' + (k.Status === 'Dibatalkan' ? ' kode-batal' : '') + '">' + esc(k.Kode) + '</code></td><td>' + esc(namaJalur(k.JalurID)) + '</td>' +
      '<td class="mono" style="font-family:var(--font-mono);font-size:12px;color:var(--muted)">' + esc(k.BatchID || '—') + '</td>' +
      '<td><span class="badge dot-b ' + (st[k.Status] || 'badge-neutral') + '">' + esc(k.Status) + '</span></td>' +
      '<td>' + esc(k.EmailPemilik || '—') + '</td><td>' + (k.TanggalKlaim ? tglJam(k.TanggalKlaim) : '—') + '</td><td>' + aksi + '</td></tr>';
  }).join('') : '<tr><td colspan="7">' + emptyState('ticket', 'Belum ada kode', 'Generate batch kode redeem untuk mulai membagikan akses.').replace('panel empty', 'empty') + '</td></tr>';
  renderMoreBar('more-kode', tampil.length, rows.length, function () { AdminK.limit += PAGE_STEP; renderTabelKode(); });
}
$('filter-kode') && $('filter-kode').addEventListener('click', function (e) {
  const b = e.target.closest('.pill'); if (!b) return; AdminK.filter = b.dataset.filter; AdminK.limit = PAGE_STEP; renderTabelKode();
});
$('fq-kode') && $('fq-kode').addEventListener('input', debounce(function () { AdminK.q = $('fq-kode').value.trim(); AdminK.limit = PAGE_STEP; renderTabelKode(); }, 120));

$('form-kode-batch') && $('form-kode-batch').addEventListener('submit', function (e) {
  e.preventDefault();
  const jumlah = Number($('kb-jumlah').value);
  if (!$('kb-jalur').value) { toast('Pilih jalur tujuan kode.', 'err'); return; }
  if (!(jumlah >= 1 && jumlah <= 500)) { toast('Jumlah kode harus 1 sampai 500.', 'err'); return; }
  const btn = $('btn-generate-kode');
  if (btn && btn.disabled) return;
  setBtnLoading(btn, true, 'Membuat kode…');
  panggil('adminGenerateKode', [AppState.token, jumlah, $('kb-jalur').value, $('kb-kadaluarsa').value, buatReqId_()], function (d, pesan) {
    setBtnLoading(btn, false);
    toast(pesan, 'ok');
    AdminK.baru = d.kode || [];
    $('kode-hasil').hidden = false;
    $('kode-hasil-lbl').textContent = 'Kode terbaru (' + AdminK.baru.length + '):';
    const tampil = AdminK.baru.slice(0, 12);
    $('kode-hasil-chips').innerHTML = tampil.map(function (k) { return '<code>' + esc(k) + '</code>'; }).join('') +
      (AdminK.baru.length > 12 ? '<span class="muted">+' + (AdminK.baru.length - 12) + ' lainnya</span>' : '');
    if (d && Array.isArray(d.items) && d.items.length) {
      AdminK.rows = d.items.concat(AdminK.rows).slice(0, 500);
      _swr['admin:kode'] = { ts: Date.now(), data: AdminK.rows, hash: hashRingan_(AdminK.rows) };
      renderTabelKode();
    } else {
      swrBuang('admin:kode'); muatAdminKode();
    }
  }, function () { setBtnLoading(btn, false); });
});
$('btn-salin-semua') && $('btn-salin-semua').addEventListener('click', function () { salinTeks(AdminK.baru.join('\n'), this); });

document.addEventListener('click', function (e) {
  const b = e.target.closest('[data-batal-kode]');
  if (!b) return;
  const id = b.dataset.batalKode;
  const k = AdminK.rows.filter(function (x) { return x.KodeID === id; })[0];
  if (!k) return;
  const lama = k.Status;
  k.Status = 'Dibatalkan'; renderTabelKode();                 // Optimistic UI
  panggil('adminBatalkanKode', [AppState.token, id], function (d, pesan, res) {
    const seg = res && res.sesudah && res.sesudah[0] && res.sesudah[0].ok && res.sesudah[0].data;
    if (Array.isArray(seg)) { AdminK.rows = seg; swrIsi_('admin:kode', seg); renderTabelKode(); }
    else swrBuang('admin:kode');
    toast(pesan, 'ok');
  }, function () { k.Status = lama; renderTabelKode(); }, { silent: true, sesudah: [{ fn: 'adminDaftarKode', args: ['SEMUA', ''] }] });
});
// ===== AKHIR BLOK: ADMIN KODE =====


// ===== BLOK: ADMIN — PENGGUNA & AKSES MANUAL =====
const AdminU = { rows: [], filter: 'SEMUA', q: '', limit: PAGE_STEP };
function apakahAdmin() { return AppState.profil && AppState.profil.peran === 'ADMIN'; }

function muatAdminPengguna() {
  const adm = apakahAdmin();
  $('btn-akses-manual').hidden = !adm;
  $('pengguna-sub').textContent = adm ? 'Atur peran pengguna, status akun, dan berikan akses jalur belajar secara manual.' : 'Daftar pengguna terdaftar (hanya lihat).';
  swr('admin:pengguna', TTL_ADMIN, function (done, silent) {
    const batalSkel = silent ? function () {} : tundaSkel_(function () { $('tbody-pengguna').innerHTML = skelBaris(4, 6); }, 90);
    panggil('adminDaftarPengguna', [AppState.token, '', 'SEMUA'], function (d) { batalSkel(); done(d); }, function () { batalSkel(); }, { silent: true, noToast: silent });
  }, function (rows) { AdminU.rows = rows; renderTabelPengguna(); });
}
function renderTabelPengguna() {
  const adm = apakahAdmin();
  const q = AdminU.q.toLowerCase();
  const rows = AdminU.rows.filter(function (u) {
    if (AdminU.filter !== 'SEMUA' && u.Peran !== AdminU.filter) return false;
    return !q || [u.Nama, u.Email, u.NoWA].some(function (v) { return String(v || '').toLowerCase().indexOf(q) > -1; });
  });
  const tampil = rows.slice(0, AdminU.limit);
  $$('#filter-peran .pill').forEach(function (b) { b.classList.toggle('active', b.dataset.filter === AdminU.filter); });
  $('tbody-pengguna').innerHTML = tampil.length ? tampil.map(function (u) {
    const peranUi = adm
      ? '<select class="select-sm" data-ubah-peran="' + esc(u.PenggunaID) + '" aria-label="Peran ' + esc(u.Nama) + '">' +
        ['PESERTA', 'INSTRUKTUR', 'ADMIN'].map(function (p) { return '<option value="' + p + '"' + (u.Peran === p ? ' selected' : '') + '>' + p + '</option>'; }).join('') + '</select>'
      : '<span class="badge badge-soft">' + esc(u.Peran) + '</span>';
    const aktif = u.Status !== 'Nonaktif';
    const aksi = adm
      ? '<div class="row-actions"><button type="button" class="btn btn-primary btn-sm" data-beri-akses="' + esc(u.Email) + '">Beri Akses</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-toggle-status="' + esc(u.PenggunaID) + '">' + (aktif ? 'Nonaktifkan' : 'Aktifkan') + '</button></div>'
      : '<span class="muted">—</span>';
    return '<tr><td><div class="user-cell"><span class="avatar">' + esc(inisial(u.Nama)) + '</span><div><strong>' + esc(u.Nama) + '</strong><span class="sub">' + esc(u.Email) + '</span></div></div></td>' +
      '<td style="font-family:var(--font-mono);font-size:13px">' + esc(u.NoWA || '—') + '</td><td>' + peranUi + '</td>' +
      '<td><span class="badge dot-b ' + (aktif ? 'badge-ok' : 'badge-danger') + '">' + (aktif ? 'Aktif' : 'Nonaktif') + '</span></td>' +
      '<td>' + (u.TerakhirLogin ? tglJam(u.TerakhirLogin) : '—') + '</td><td>' + aksi + '</td></tr>';
  }).join('') : '<tr><td colspan="6">' + emptyState('users', 'Pengguna tidak ditemukan', 'Coba ubah kata kunci atau filter peran.').replace('panel empty', 'empty') + '</td></tr>';
  $('pengguna-hitung').textContent = 'Menampilkan ' + tampil.length + ' dari ' + rows.length + ' pengguna cocok (total ' + AdminU.rows.length + ')';
  renderMoreBar('more-pengguna', tampil.length, rows.length, function () { AdminU.limit += PAGE_STEP; renderTabelPengguna(); });
}
$('filter-peran') && $('filter-peran').addEventListener('click', function (e) {
  const b = e.target.closest('.pill'); if (!b) return; AdminU.filter = b.dataset.filter; AdminU.limit = PAGE_STEP; renderTabelPengguna();
});
$('fq-pengguna') && $('fq-pengguna').addEventListener('input', debounce(function () { AdminU.q = $('fq-pengguna').value.trim(); AdminU.limit = PAGE_STEP; renderTabelPengguna(); }, 120));

/** Ubah peran / status: Optimistic UI + rollback otomatis bila server menolak. */
document.addEventListener('change', function (e) {
  const sel = e.target.closest('[data-ubah-peran]');
  if (!sel) return;
  const u = AdminU.rows.filter(function (x) { return x.PenggunaID === sel.dataset.ubahPeran; })[0]; if (!u) return;
  const lama = u.Peran; u.Peran = sel.value;
  panggil('adminUbahPengguna', [AppState.token, u.PenggunaID, { Peran: sel.value }], function (d, pesan, res) {
    const seg = res && res.sesudah && res.sesudah[0] && res.sesudah[0].ok && res.sesudah[0].data;
    if (Array.isArray(seg)) { AdminU.rows = seg; swrIsi_('admin:pengguna', seg); renderTabelPengguna(); }
    else swrBuang('admin:pengguna');
    toast(pesan, 'ok');
  }, function () { u.Peran = lama; renderTabelPengguna(); }, { silent: true, sesudah: [{ fn: 'adminDaftarPengguna', args: ['', 'SEMUA'] }] });
});
document.addEventListener('click', function (e) {
  const t = e.target.closest('[data-toggle-status]');
  if (t) {
    const u = AdminU.rows.filter(function (x) { return x.PenggunaID === t.dataset.toggleStatus; })[0]; if (!u) return;
    const lama = u.Status; const baru = lama === 'Nonaktif' ? 'Aktif' : 'Nonaktif';
    if (baru === 'Nonaktif' && !confirm('Nonaktifkan akun ' + u.Email + '? Pengguna tidak bisa masuk sampai diaktifkan kembali.')) return;
    u.Status = baru; renderTabelPengguna();
    panggil('adminUbahPengguna', [AppState.token, u.PenggunaID, { Status: baru }], function (d, pesan, res) {
      const seg = res && res.sesudah && res.sesudah[0] && res.sesudah[0].ok && res.sesudah[0].data;
      if (Array.isArray(seg)) { AdminU.rows = seg; swrIsi_('admin:pengguna', seg); renderTabelPengguna(); }
      else swrBuang('admin:pengguna');
      toast(pesan, 'ok');
    }, function () { u.Status = lama; renderTabelPengguna(); }, { silent: true, sesudah: [{ fn: 'adminDaftarPengguna', args: ['', 'SEMUA'] }] });
    return;
  }
  const a = e.target.closest('[data-beri-akses]');
  if (a) bukaModalAkses(a.dataset.beriAkses);
});

function bukaModalAkses(email) {
  isiSelectJalur($('ak-jalur'));
  $('ak-email').value = email || ''; $('ak-hasil').hidden = true;
  $('modal-akses').hidden = false;
  setTimeout(function () { (email ? $('ak-jalur') : $('ak-email')).focus(); }, 30);
}
function tutupModalAkses() { const m = $('modal-akses'); if (m) m.hidden = true; }
$('btn-akses-manual') && $('btn-akses-manual').addEventListener('click', function () { bukaModalAkses(''); });
$$('[data-close-akses]').forEach(function (el) { el.addEventListener('click', tutupModalAkses); });
$('form-akses') && $('form-akses').addEventListener('submit', function (e) {
  e.preventDefault();
  const out = $('ak-hasil'), btn = $('btn-simpan-akses');
  const email = $('ak-email').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { out.hidden = false; out.className = 'form-hint err'; out.textContent = 'Masukkan email yang valid.'; return; }
  setBtnLoading(btn, true);
  panggil('adminTambahAksesManual', [AppState.token, email, $('ak-jalur').value], function (d, pesan) {
    setBtnLoading(btn, false); toast(pesan, 'ok'); tutupModalAkses();
  }, function (res) { setBtnLoading(btn, false); out.hidden = false; out.className = 'form-hint err'; out.textContent = (res && res.pesan) || 'Gagal.'; }, { noToast: true });
});
// ===== AKHIR BLOK: ADMIN PENGGUNA =====


// ===== BLOK: ADMIN — KELOLA KONTEN =====
const AdminM = { rows: [], q: '', jalurFilter: 'SEMUA', limit: PAGE_STEP, editId: '', selected: {}, pdfs: [], uploading: false };

function isiFilterJalurMateri() {
  const sel = $('ff-materi-jalur');
  if (!sel) return;
  const cur = AdminM.jalurFilter || 'SEMUA';
  sel.innerHTML = '<option value="SEMUA">Semua Jalur</option>' +
    AppState.jalur.map(function (j) { return '<option value="' + esc(j.JalurID) + '">' + esc(j.Nama) + '</option>'; }).join('');
  sel.value = (cur === 'SEMUA' || jalurById(cur)) ? cur : 'SEMUA';
  AdminM.jalurFilter = sel.value;
}

function materiTersaring_() {
  const q = AdminM.q.toLowerCase();
  const jf = AdminM.jalurFilter;
  return AdminM.rows.filter(function (m) {
    if (jf && jf !== 'SEMUA' && m.JalurID !== jf) return false;
    if (!q) return true;
    return String(m.Judul).toLowerCase().indexOf(q) > -1 || namaJalur(m.JalurID).toLowerCase().indexOf(q) > -1;
  });
}

function sinkronSeleksiMateri_(tampil, totalHasil) {
  const adm = apakahAdmin();
  const thCb = $('th-materi-check');
  if (thCb) thCb.hidden = !adm;
  const validMap = {};
  AdminM.rows.forEach(function (m) { validMap[m.MateriID] = true; });
  Object.keys(AdminM.selected).forEach(function (id) { if (!validMap[id]) delete AdminM.selected[id]; });

  const idsTerpilih = Object.keys(AdminM.selected);
  const bar = $('materi-bulk-bar');
  if (bar) bar.hidden = !adm || idsTerpilih.length === 0;
  if ($('materi-sel-count')) $('materi-sel-count').textContent = idsTerpilih.length + ' materi dipilih';

  const btnSemua = $('btn-materi-pilih-semua');
  if (btnSemua) {
    const perluSemua = adm && totalHasil > tampil.length && idsTerpilih.length < totalHasil;
    btnSemua.hidden = !perluSemua;
    if (perluSemua) btnSemua.textContent = 'Pilih semua ' + totalHasil + ' hasil';
  }

  const cbAll = $('cb-materi-all');
  if (cbAll) {
    let cocok = 0;
    tampil.forEach(function (m) { if (AdminM.selected[m.MateriID]) cocok++; });
    cbAll.disabled = !tampil.length;
    cbAll.checked = tampil.length > 0 && cocok === tampil.length;
    cbAll.indeterminate = cocok > 0 && cocok < tampil.length;
  }
}

function muatAdminKonten() {
  isiSelectJalur($('mt-jalur'), $('mt-jalur').value);
  isiFilterJalurMateri();
  sesuaikanFormMateri();
  swr('admin:konten', TTL_KONTEN, function (done, silent) {
    const batalSkel = silent ? function () {} : tundaSkel_(function () { $('tbody-admin-materi').innerHTML = skelBaris(4, apakahAdmin() ? 7 : 6); }, 90);
    panggil('adminDaftarMateri', [AppState.token], function (d) { batalSkel(); done(d); }, function () { batalSkel(); }, { silent: true, noToast: silent });
  }, function (rows) { AdminM.rows = rows; renderTabelMateri(); });
}

function renderTabelMateri() {
  const adm = apakahAdmin();
  const rows = materiTersaring_();
  const tampil = rows.slice(0, AdminM.limit);
  const colspan = adm ? 7 : 6;
  $('tbody-admin-materi').innerHTML = tampil.length ? tampil.map(function (m) {
    const dipilih = !!AdminM.selected[m.MateriID];
    const sedangEdit = AdminM.editId === m.MateriID;
    const trCls = (sedangEdit ? 'row-aktif ' : '') + (dipilih ? 'row-sel' : '');
    const cbCell = adm
      ? '<td class="col-check"><input type="checkbox" class="cb" data-pilih-materi="' + esc(m.MateriID) + '"' + (dipilih ? ' checked' : '') + ' aria-label="Pilih ' + esc(m.Judul) + '"></td>'
      : '';
    const sub = m.Deskripsi ? '<span class="sub">' + esc(String(m.Deskripsi).slice(0, 72)) + (String(m.Deskripsi).length > 72 ? '…' : '') + '</span>' : '';
    const aksi = '<div class="row-actions">' +
      '<button type="button" class="btn btn-secondary btn-sm" data-edit-materi="' + esc(m.MateriID) + '">' + ikon('edit', 'ic-sm') + ' Edit</button>' +
      (adm ? '<button type="button" class="btn btn-danger btn-sm" data-hapus-materi="' + esc(m.MateriID) + '">' + ikon('trash', 'ic-sm') + ' Hapus</button>' : '') +
      '</div>';
    const pdfArr = Array.isArray(m.LampiranPDF) ? m.LampiranPDF : [];
    const adaVid = !!(m.SumberID && m.Provider !== 'Tanpa' && m.Tipe !== 'PDF' && m.Tipe !== 'Teks');
    const adaTeks = !!String(m.KontenTeks || '').trim();
    const badges = [];
    if (adaVid) badges.push('<span class="badge badge-soft">' + esc(m.Provider || 'Video') + '</span>');
    if (pdfArr.length) badges.push('<span class="badge badge-warn">' + pdfArr.length + ' PDF</span>');
    if (adaTeks) badges.push('<span class="badge badge-ok">Teks</span>');
    if (!badges.length) badges.push('<span class="badge badge-neutral">' + esc(m.Tipe || 'Kosong') + '</span>');
    return '<tr' + (trCls ? ' class="' + trCls.trim() + '"' : '') + '>' + cbCell +
      '<td>' + (m.Urutan || 0) + '</td>' +
      '<td><strong>' + esc(m.Judul) + '</strong>' + sub + '</td>' +
      '<td>' + esc(namaJalur(m.JalurID)) + '</td>' +
      '<td><div class="isi-badges">' + badges.join('') + '</div></td>' +
      '<td class="muted nw">' + (Number(m.DurasiMenit) || 0) + ' mnt</td>' +
      '<td>' + aksi + '</td></tr>';
  }).join('') : '<tr><td colspan="' + colspan + '">' + emptyState('file', 'Belum ada materi', 'Tambahkan materi pertama lewat formulir di atas.').replace('panel empty', 'empty') + '</td></tr>';
  sinkronSeleksiMateri_(tampil, rows.length);
  renderMoreBar('more-materi', tampil.length, rows.length, function () { AdminM.limit += PAGE_STEP; renderTabelMateri(); });
}

$('fq-materi') && $('fq-materi').addEventListener('input', debounce(function () { AdminM.q = $('fq-materi').value.trim(); AdminM.limit = PAGE_STEP; renderTabelMateri(); }, 120));
$('ff-materi-jalur') && $('ff-materi-jalur').addEventListener('change', function () { AdminM.jalurFilter = this.value; AdminM.limit = PAGE_STEP; renderTabelMateri(); });

function renderPdfEditorList_() {
  const box = $('mt-pdf-list');
  if (!box) return;
  if (!AdminM.pdfs.length) {
    box.innerHTML = '<p class="muted-sm" style="margin:2px 0 0">Belum ada file PDF terlampir di modul ini.</p>';
    return;
  }
  box.innerHTML = AdminM.pdfs.map(function (p, i) {
    const urlPrev = p.embedUrl || ('https://drive.google.com/file/d/' + p.id + '/preview');
    return '<div class="pdf-ed-item">' +
      '<div class="pdf-ed-info">' + ikon('pdf', 'ic-sm') +
      '<div style="min-width:0"><div class="pdf-ed-nama">' + esc(p.nama) + '</div><div class="pdf-ed-id">' + esc(p.id) + '</div></div></div>' +
      '<div class="pdf-ed-aksi">' +
      (i > 0 ? '<button type="button" class="btn btn-secondary btn-sm" data-pdf-up="' + i + '" title="Geser naik">↑</button>' : '') +
      (i < AdminM.pdfs.length - 1 ? '<button type="button" class="btn btn-secondary btn-sm" data-pdf-dn="' + i + '" title="Geser turun">↓</button>' : '') +
      '<a class="btn btn-secondary btn-sm" target="_blank" rel="noopener" href="' + esc(urlPrev) + '">Cek</a>' +
      '<button type="button" class="btn btn-danger btn-sm" data-pdf-del="' + i + '">Hapus</button>' +
      '</div></div>';
  }).join('');
}

function mulaiEditMateri(materiId) {
  const m = AdminM.rows.filter(function (x) { return x.MateriID === materiId; })[0];
  if (!m) return;
  AdminM.editId = m.MateriID;
  $('mt-id').value = m.MateriID;
  isiSelectJalur($('mt-jalur'), m.JalurID);
  $('mt-judul').value = m.Judul || '';
  const isLegacyPdf = m.Tipe === 'PDF' && (!Array.isArray(m.LampiranPDF) || !m.LampiranPDF.length);
  const prov = (m.Tipe === 'Teks' || isLegacyPdf || !m.SumberID) ? 'Tanpa' : (m.Provider || 'YouTube');
  $('mt-provider').value = prov;
  sesuaikanFormMateri();
  $('mt-sumber').value = prov === 'Tanpa' ? '' : (m.SumberID || '');
  $('mt-durasi').value = Number(m.DurasiMenit) || 0;
  $('mt-urutan').value = m.Urutan ? String(m.Urutan) : '';
  $('mt-deskripsi').value = m.Deskripsi || '';
  if ($('mt-konten-teks')) $('mt-konten-teks').value = m.KontenTeks || '';
  AdminM.pdfs = Array.isArray(m.LampiranPDF) ? m.LampiranPDF.map(function (x) { return Object.assign({}, x); }) : [];
  renderPdfEditorList_();
  if ($('mt-video-preview-wrap')) { $('mt-video-preview-wrap').hidden = true; $('mt-video-preview').removeAttribute('src'); }
  if ($('mt-teks-preview')) $('mt-teks-preview').hidden = true;
  $('mt-form-judul').textContent = 'Edit Modul';
  $('mt-edit-badge').hidden = false;
  $('btn-batal-materi').hidden = false;
  $('btn-simpan-materi').textContent = 'Simpan Perubahan';
  renderTabelMateri();
  const panel = $('panel-form-materi');
  if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(function () { $('mt-judul') && $('mt-judul').focus(); }, 120);
}

function batalEditMateri() {
  AdminM.editId = '';
  AdminM.pdfs = [];
  $('mt-id').value = '';
  $('mt-judul').value = '';
  $('mt-provider').value = 'YouTube';
  sesuaikanFormMateri();
  $('mt-sumber').value = '';
  $('mt-durasi').value = '10';
  $('mt-urutan').value = '';
  $('mt-deskripsi').value = '';
  if ($('mt-konten-teks')) $('mt-konten-teks').value = '';
  if ($('mt-pdf-url')) $('mt-pdf-url').value = '';
  if ($('mt-pdf-nama')) $('mt-pdf-nama').value = '';
  if ($('mt-pdf-status')) $('mt-pdf-status').hidden = true;
  if ($('mt-video-preview-wrap')) { $('mt-video-preview-wrap').hidden = true; $('mt-video-preview').removeAttribute('src'); }
  if ($('mt-teks-preview')) $('mt-teks-preview').hidden = true;
  renderPdfEditorList_();
  $('mt-form-judul').textContent = 'Tambah Modul';
  $('mt-edit-badge').hidden = true;
  $('btn-batal-materi').hidden = true;
  $('btn-simpan-materi').textContent = 'Simpan Modul';
  if (sectionAktif() === 'admin-konten') renderTabelMateri();
}
$('btn-batal-materi') && $('btn-batal-materi').addEventListener('click', batalEditMateri);

/** Hapus 1 atau banyak materi terpilih dengan Optimistic UI 0 ms + rollback otomatis bila gagal. */
function hapusDaftarMateri_(ids) {
  if (!apakahAdmin()) { toast('Hanya admin yang dapat menghapus materi.', 'err'); return; }
  const unik = [];
  const peta = {};
  (ids || []).forEach(function (id) { if (id && !peta[id]) { peta[id] = true; unik.push(id); } });
  if (!unik.length) return;
  const msg = unik.length === 1
    ? 'Hapus materi "' + ((AdminM.rows.filter(function (x) { return x.MateriID === unik[0]; })[0] || {}).Judul || unik[0]) + '"? Materi akan dinonaktifkan dari kurikulum.'
    : 'Hapus ' + unik.length + ' materi terpilih? Semua materi tersebut akan dinonaktifkan dari kurikulum.';
  if (!confirm(msg)) return;

  const rowsLama = AdminM.rows.slice();
  const selLama = Object.assign({}, AdminM.selected);
  const jumlahPerJalur = {};
  AdminM.rows.forEach(function (m) { if (peta[m.MateriID]) jumlahPerJalur[m.JalurID] = (jumlahPerJalur[m.JalurID] || 0) + 1; });

  AdminM.rows = AdminM.rows.filter(function (m) { return !peta[m.MateriID]; });
  unik.forEach(function (id) { delete AdminM.selected[id]; });
  if (AdminM.editId && peta[AdminM.editId]) batalEditMateri();
  Object.keys(jumlahPerJalur).forEach(function (jid) {
    const j = jalurById(jid);
    if (j) j.JumlahMateri = Math.max(0, (Number(j.JumlahMateri) || 0) - jumlahPerJalur[jid]);
  });
  _swr['admin:konten'] = { ts: Date.now(), data: AdminM.rows, hash: hashRingan_(AdminM.rows) };
  AppState.detailCache = {};
  AppState.tsAwal = 0;
  renderTabelMateri();

  const fn = unik.length === 1 ? 'adminHapusMateri' : 'adminHapusBanyakMateri';
  const args = unik.length === 1 ? [AppState.token, unik[0]] : [AppState.token, unik];
  panggil(fn, args, function (d, pesan) {
    toast(pesan || (unik.length + ' materi dihapus.'), 'ok');
  }, function () {
    // Rollback otomatis bila server menolak / gagal koneksi
    AdminM.rows = rowsLama;
    AdminM.selected = selLama;
    Object.keys(jumlahPerJalur).forEach(function (jid) {
      const j = jalurById(jid);
      if (j) j.JumlahMateri = (Number(j.JumlahMateri) || 0) + jumlahPerJalur[jid];
    });
    _swr['admin:konten'] = { ts: Date.now(), data: AdminM.rows, hash: hashRingan_(AdminM.rows) };
    renderTabelMateri();
  }, { silent: true });
}

$('cb-materi-all') && $('cb-materi-all').addEventListener('change', function () {
  const tampil = materiTersaring_().slice(0, AdminM.limit);
  const centang = this.checked;
  tampil.forEach(function (m) {
    if (centang) AdminM.selected[m.MateriID] = true;
    else delete AdminM.selected[m.MateriID];
  });
  renderTabelMateri();
});
$('btn-materi-pilih-semua') && $('btn-materi-pilih-semua').addEventListener('click', function () {
  materiTersaring_().forEach(function (m) { AdminM.selected[m.MateriID] = true; });
  renderTabelMateri();
});
$('btn-materi-batal-pilih') && $('btn-materi-batal-pilih').addEventListener('click', function () {
  AdminM.selected = {};
  renderTabelMateri();
});
$('btn-materi-hapus-sel') && $('btn-materi-hapus-sel').addEventListener('click', function () {
  hapusDaftarMateri_(Object.keys(AdminM.selected));
});
$('tbody-admin-materi') && $('tbody-admin-materi').addEventListener('change', function (e) {
  const cb = e.target.closest('[data-pilih-materi]');
  if (!cb) return;
  const id = cb.dataset.pilihMateri;
  if (cb.checked) AdminM.selected[id] = true;
  else delete AdminM.selected[id];
  const tr = cb.closest('tr');
  if (tr) tr.classList.toggle('row-sel', cb.checked);
  const rows = materiTersaring_();
  sinkronSeleksiMateri_(rows.slice(0, AdminM.limit), rows.length);
});
$('tbody-admin-materi') && $('tbody-admin-materi').addEventListener('click', function (e) {
  const ed = e.target.closest('[data-edit-materi]');
  if (ed) { mulaiEditMateri(ed.dataset.editMateri); return; }
  const hp = e.target.closest('[data-hapus-materi]');
  if (hp) hapusDaftarMateri_([hp.dataset.hapusMateri]);
});

function sesuaikanFormMateri() {
  const prov = $('mt-provider') ? $('mt-provider').value : 'YouTube';
  const tanpa = prov === 'Tanpa';
  if ($('mt-sumber-wrap')) $('mt-sumber-wrap').hidden = tanpa;
  if ($('btn-uji-video')) $('btn-uji-video').hidden = tanpa;
  if (tanpa && $('mt-video-preview-wrap')) { $('mt-video-preview-wrap').hidden = true; $('mt-video-preview').removeAttribute('src'); }
  if (!tanpa && $('mt-sumber-lbl')) {
    $('mt-sumber-lbl').textContent = prov === 'Drive' ? 'URL / File ID Video Google Drive' : 'URL / ID Video YouTube';
    $('mt-sumber').placeholder = prov === 'Drive' ? 'https://drive.google.com/file/d/…/view' : 'https://youtube.com/watch?v=… atau https://youtu.be/…';
  }
  renderPdfEditorList_();
}
$('mt-provider') && $('mt-provider').addEventListener('change', sesuaikanFormMateri);
function ekstrakIdDrive(v) {
  const m = String(v || '').match(/\/d\/([\w-]{10,})|[?&]id=([\w-]{10,})/);
  return m ? (m[1] || m[2]) : String(v || '').trim();
}
function ekstrakIdYoutube_(v) {
  const m = String(v || '').match(/(?:youtu\.be\/|embed\/|v=|shorts\/|live\/)([\w-]{6,15})/);
  return m ? m[1] : String(v || '').trim();
}

// Auto-deteksi YouTube vs Google Drive saat admin menempel URL video
$('mt-sumber') && $('mt-sumber').addEventListener('input', function () {
  const v = this.value.trim();
  if (/youtu\.be|youtube\.com/i.test(v) && $('mt-provider').value !== 'YouTube') {
    $('mt-provider').value = 'YouTube'; sesuaikanFormMateri();
  } else if (/drive\.google\.com/i.test(v) && $('mt-provider').value !== 'Drive') {
    $('mt-provider').value = 'Drive'; sesuaikanFormMateri();
  }
});

// Uji Pratinjau Video langsung di form Admin
$('btn-uji-video') && $('btn-uji-video').addEventListener('click', function () {
  const wrap = $('mt-video-preview-wrap'), fr = $('mt-video-preview');
  const prov = $('mt-provider').value, raw = ($('mt-sumber').value || '').trim();
  if (!raw || prov === 'Tanpa') { toast('Masukkan URL atau ID video terlebih dahulu.', 'err'); return; }
  const embed = prov === 'YouTube'
    ? ('https://www.youtube.com/embed/' + encodeURIComponent(ekstrakIdYoutube_(raw)) + '?rel=0')
    : ('https://drive.google.com/file/d/' + encodeURIComponent(ekstrakIdDrive(raw)) + '/preview');
  fr.src = embed;
  wrap.hidden = false;
});

// Pratinjau Materi Teks Markdown di form Admin
$('btn-preview-teks') && $('btn-preview-teks').addEventListener('click', function () {
  const box = $('mt-teks-preview');
  if (!box) return;
  if (!box.hidden) { box.hidden = true; return; }
  const val = ($('mt-konten-teks').value || '').trim();
  box.innerHTML = val ? renderMarkdownAman_(val) : '<p class="muted">Belum ada teks untuk dipratinjau.</p>';
  box.hidden = false;
});

// Tambah PDF via URL Google Drive
$('btn-tambah-pdf-url') && $('btn-tambah-pdf-url').addEventListener('click', function () {
  const raw = ($('mt-pdf-url').value || '').trim();
  if (!raw) { toast('Tempel URL atau File ID PDF Google Drive terlebih dahulu.', 'err'); return; }
  const fid = ekstrakIdDrive(raw);
  if (!fid || fid.length < 10) { toast('URL / File ID Google Drive tidak valid.', 'err'); return; }
  if (AdminM.pdfs.some(function (x) { return x.id === fid; })) { toast('File PDF ini sudah ada di daftar.', 'err'); return; }
  if (AdminM.pdfs.length >= 20) { toast('Maksimal 20 file PDF per modul.', 'err'); return; }
  const nama = ($('mt-pdf-nama').value || '').trim() || ('Lampiran-' + (AdminM.pdfs.length + 1) + '.pdf');
  AdminM.pdfs.push({
    id: fid, nama: nama,
    embedUrl: 'https://drive.google.com/file/d/' + fid + '/preview',
    unduhUrl: 'https://drive.google.com/uc?export=download&id=' + fid
  });
  $('mt-pdf-url').value = '';
  $('mt-pdf-nama').value = '';
  renderPdfEditorList_();
});

// Unggah 1 atau beberapa file PDF langsung ke Google Drive (<= 8 MB per file)
$('mt-pdf-file') && $('mt-pdf-file').addEventListener('change', function () {
  const files = Array.prototype.slice.call(this.files || []);
  this.value = '';
  if (!files.length) return;
  const st = $('mt-pdf-status');
  let idx = 0;
  AdminM.uploading = true;
  function unggahBerikutnya() {
    if (idx >= files.length) {
      AdminM.uploading = false;
      if (st) { st.textContent = 'Unggah selesai (' + AdminM.pdfs.length + ' PDF terlampir).'; st.hidden = false; }
      return;
    }
    const f = files[idx++];
    if (!/pdf/i.test(f.type) && !/\.pdf$/i.test(f.name)) {
      toast(f.name + ' dilewati (hanya file .pdf).', 'err'); unggahBerikutnya(); return;
    }
    if (f.size > 8 * 1024 * 1024) {
      toast(f.name + ' melebihi 8 MB. Unggah ke Google Drive lalu tempel linknya.', 'err'); unggahBerikutnya(); return;
    }
    if (AdminM.pdfs.length >= 20) { toast('Maksimal 20 file PDF per modul.', 'err'); AdminM.uploading = false; return; }
    if (st) { st.textContent = 'Mengunggah ' + f.name + ' (' + idx + '/' + files.length + ')…'; st.hidden = false; }
    const reader = new FileReader();
    reader.onload = function () {
      panggil('adminUnggahPdfMateri', [AppState.token, String(reader.result || ''), f.name, f.type || 'application/pdf'], function (d) {
        if (d && d.id) { AdminM.pdfs.push(d); renderPdfEditorList_(); toast(f.name + ' berhasil diunggah.', 'ok'); }
        unggahBerikutnya();
      }, function () { unggahBerikutnya(); }, { silent: true });
    };
    reader.onerror = function () { toast('Gagal membaca ' + f.name, 'err'); unggahBerikutnya(); };
    reader.readAsDataURL(f);
  }
  unggahBerikutnya();
});

// Delegasi tombol naik/turun/hapus pada daftar PDF editor
$('mt-pdf-list') && $('mt-pdf-list').addEventListener('click', function (e) {
  const del = e.target.closest('[data-pdf-del]');
  if (del) { AdminM.pdfs.splice(Number(del.dataset.pdfDel), 1); renderPdfEditorList_(); return; }
  const up = e.target.closest('[data-pdf-up]');
  if (up) {
    const i = Number(up.dataset.pdfUp);
    if (i > 0) { const tmp = AdminM.pdfs[i - 1]; AdminM.pdfs[i - 1] = AdminM.pdfs[i]; AdminM.pdfs[i] = tmp; renderPdfEditorList_(); }
    return;
  }
  const dn = e.target.closest('[data-pdf-dn]');
  if (dn) {
    const i = Number(dn.dataset.pdfDn);
    if (i < AdminM.pdfs.length - 1) { const tmp = AdminM.pdfs[i + 1]; AdminM.pdfs[i + 1] = AdminM.pdfs[i]; AdminM.pdfs[i] = tmp; renderPdfEditorList_(); }
  }
});

$('form-materi') && $('form-materi').addEventListener('submit', function (e) {
  e.preventDefault();
  if (AdminM.uploading) { toast('Tunggu hingga unggahan PDF selesai.', 'err'); return; }
  const judul = $('mt-judul').value.trim();
  if (!$('mt-jalur').value || !judul) { toast('Jalur dan judul modul wajib diisi.', 'err'); return; }
  const provider = $('mt-provider').value;
  const rawSumber = ($('mt-sumber').value || '').trim();
  const sumber = provider === 'Tanpa' ? '' : (provider === 'Drive' ? ekstrakIdDrive(rawSumber) : ekstrakIdYoutube_(rawSumber));
  const kontenTeks = $('mt-konten-teks') ? $('mt-konten-teks').value.trim() : '';
  const editId = ($('mt-id').value || '').trim();
  const lamaObj = editId ? AdminM.rows.filter(function (x) { return x.MateriID === editId; })[0] : null;
  const btn = $('btn-simpan-materi');
  if (btn && btn.disabled) return;
  setBtnLoading(btn, true, editId ? 'Menyimpan perubahan…' : 'Menyimpan…');
  panggil('adminSimpanMateri', [AppState.token, {
    MateriID: editId, JalurID: $('mt-jalur').value, Judul: judul,
    Provider: provider, SumberID: sumber, DurasiMenit: Number($('mt-durasi').value) || 0,
    Urutan: Number($('mt-urutan').value) || 0, Deskripsi: $('mt-deskripsi').value.trim(),
    LampiranPDF: AdminM.pdfs.map(function (p) { return { id: p.id, nama: p.nama }; }),
    KontenTeks: kontenTeks
  }], function (d, pesan) {
    setBtnLoading(btn, false); toast(pesan, 'ok');
    AppState.detailCache = {};
    if (d && d.materi) {
      AdminM.rows = AdminM.rows.filter(function (x) { return x.MateriID !== d.materi.MateriID; }).concat([d.materi]).sort(function (a, b) {
        return String(a.JalurID).localeCompare(String(b.JalurID)) || ((Number(a.Urutan) || 0) - (Number(b.Urutan) || 0));
      });
      _swr['admin:konten'] = { ts: Date.now(), data: AdminM.rows, hash: hashRingan_(AdminM.rows) };
      if (!editId) {
        const jBaru = jalurById(d.materi.JalurID);
        if (jBaru) jBaru.JumlahMateri = (Number(jBaru.JumlahMateri) || 0) + 1;
      } else if (lamaObj && lamaObj.JalurID !== d.materi.JalurID) {
        const jLama = jalurById(lamaObj.JalurID);
        const jBaru = jalurById(d.materi.JalurID);
        if (jLama) jLama.JumlahMateri = Math.max(0, (Number(jLama.JumlahMateri) || 0) - 1);
        if (jBaru) jBaru.JumlahMateri = (Number(jBaru.JumlahMateri) || 0) + 1;
      }
      AppState.tsAwal = 0;
      batalEditMateri();
      renderTabelMateri();
    } else {
      batalEditMateri();
      swrBuang('admin:konten'); muatAdminKonten();
      panggil('muatAwal', [AppState.token], function (x) { terapkanMuatAwal(x, false); }, null, { silent: true, noToast: true });
    }
  }, function () { setBtnLoading(btn, false); });
});
// ===== AKHIR BLOK: ADMIN KONTEN =====


// ===== BLOK: MASUKAN & SURVEI PENGGUNA (HYBRID) =====
const LABEL_BINTANG = { 1: '1 — Sangat Kurang', 2: '2 — Kurang', 3: '3 — Cukup', 4: '4 — Bagus', 5: '5 — Sangat Bagus' };
const MskForm = { rating: 0, kategori: 'Tampilan', klRating: 0, klKategori: 'Tampilan' };
const AdminMsk = { ringkasan: null, items: [], status: 'SEMUA', kategori: 'SEMUA', q: '', limit: PAGE_STEP };

function perbaruiBannerSurvey_() {
  const el = $('banner-survey');
  if (!el) return;
  let ditunda = false;
  try { ditunda = sessionStorage.getItem('vbc_survey_skip') === '1'; } catch (e) {}
  el.hidden = !AppState.token || !!AppState.sudahIsiMasukan || ditunda;
}
$('btn-banner-masukan') && $('btn-banner-masukan').addEventListener('click', function () { navigateTo('masukan'); });
$('btn-banner-tutup') && $('btn-banner-tutup').addEventListener('click', function () {
  try { sessionStorage.setItem('vbc_survey_skip', '1'); } catch (e) {}
  perbaruiBannerSurvey_();
});

function renderBintangPilih_(wrapId, lblId, val, hintId) {
  const wrap = $(wrapId);
  if (wrap) {
    $$('.star-btn', wrap).forEach(function (b) {
      const n = Number(b.dataset.star) || 0;
      const aktif = n <= val;
      b.classList.toggle('aktif', aktif);
      b.setAttribute('aria-checked', String(n === val));
      const use = b.querySelector('use');
      if (use) use.setAttribute('href', aktif ? '#i-star-fill' : '#i-star');
    });
  }
  const lbl = $(lblId);
  if (lbl) lbl.textContent = LABEL_BINTANG[val] || 'Pilih bintang';
  const hint = hintId ? $(hintId) : null;
  if (hint) hint.textContent = (val > 0 && val <= 3) ? '(wajib min. 5 karakter agar kami bisa memperbaiki)' : '(opsional untuk bintang 4–5)';
}

function pasangStarGroup_(wrapId, lblId, hintId, onChange) {
  const wrap = $(wrapId);
  if (!wrap) return;
  wrap.addEventListener('click', function (e) {
    const b = e.target.closest('.star-btn');
    if (!b) return;
    const v = Number(b.dataset.star) || 0;
    onChange(v);
    renderBintangPilih_(wrapId, lblId, v, hintId);
  });
}
function pasangKatGroup_(wrapId, onChange) {
  const wrap = $(wrapId);
  if (!wrap) return;
  wrap.addEventListener('click', function (e) {
    const b = e.target.closest('.pill');
    if (!b) return;
    $$('.pill', wrap).forEach(function (p) { p.classList.toggle('active', p === b); });
    onChange(b.dataset.kat || 'Lainnya');
  });
}

pasangStarGroup_('msk-stars', 'msk-star-lbl', 'msk-pesan-hint', function (v) { MskForm.rating = v; });
pasangKatGroup_('msk-kat-pills', function (k) { MskForm.kategori = k; });
pasangStarGroup_('kl-stars', 'kl-star-lbl', '', function (v) { MskForm.klRating = v; });
pasangKatGroup_('kl-kat-pills', function (k) { MskForm.klKategori = k; });

function infoPerangkat_() {
  return (window.innerWidth && window.innerWidth < 768) ? 'HP' : 'Desktop';
}
function ringkasPerfTeks_() {
  try {
    const r = Perf.ringkas();
    if (!r || !r.jumlah) return '';
    return 'srv:' + r.rataServerMs + 'ms tot:' + r.rataTotalMs + 'ms hit:' + r.cacheHit;
  } catch (e) { return ''; }
}
function bintangMiniHtml_(n) {
  const v = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
  let s = '<span class="msk-stars-mini" title="' + v + '/5">';
  for (let i = 1; i <= 5; i++) s += ikon(i <= v ? 'star-fill' : 'star', 'ic-sm');
  return s + '<span>' + v + '</span></span>';
}

function muatMasukanSaya() {
  swr('masukan:saya', TTL_ADMIN, function (done, silent) {
    const batalSkel = silent ? function () {} : tundaSkel_(function () {
      const box = $('list-masukan-saya');
      if (box) box.innerHTML = '<div class="skel" style="height:64px"></div><div class="skel" style="height:64px;margin-top:8px"></div>';
    }, 90);
    panggil('daftarMasukanSaya', [AppState.token], function (rows) { batalSkel(); done(rows); }, function () { batalSkel(); }, { silent: true, noToast: silent });
  }, renderMasukanSaya);
}

function renderMasukanSaya(rows) {
  const box = $('list-masukan-saya');
  if (!box) return;
  const stCls = { Baru: 'badge-warn', Ditinjau: 'badge-soft', Selesai: 'badge-ok' };
  box.innerHTML = (rows && rows.length) ? rows.map(function (m) {
    return '<div class="msk-item">' +
      '<div class="msk-item-head">' + bintangMiniHtml_(m.Rating) +
      '<span class="badge ' + (stCls[m.Status] || 'badge-neutral') + '">' + esc(m.Status || 'Baru') + '</span></div>' +
      '<div class="muted-sm">' + esc(m.Kategori || 'Lainnya') + ' · ' + tglJam(m.Waktu) + '</div>' +
      (m.Pesan ? '<p class="msk-pesan-teks">' + esc(m.Pesan) + '</p>' : '<p class="muted-sm" style="margin:4px 0 0">(Tanpa catatan tambahan)</p>') +
      '</div>';
  }).join('') : emptyState('chat', 'Belum ada masukan', 'Penilaian & saran yang Anda kirim akan tercatat di sini.');
}

$('form-masukan') && $('form-masukan').addEventListener('submit', function (e) {
  e.preventDefault();
  const out = $('msk-hasil'), btn = $('btn-kirim-masukan');
  const pesan = ($('msk-pesan').value || '').trim();
  if (!MskForm.rating) { out.hidden = false; out.className = 'form-hint err'; out.textContent = 'Pilih rating bintang 1–5 terlebih dahulu.'; return; }
  if (MskForm.rating <= 3 && pesan.length < 5) { out.hidden = false; out.className = 'form-hint err'; out.textContent = 'Tuliskan masukan singkat minimal 5 karakter untuk bintang 1–3.'; $('msk-pesan').focus(); return; }
  out.hidden = true;
  setBtnLoading(btn, true, 'Mengirim…');
  panggil('kirimMasukan', [AppState.token, {
    rating: MskForm.rating, kategori: MskForm.kategori, pesan: pesan,
    halaman: sectionAktif(), perangkat: infoPerangkat_(), perfRingkas: ringkasPerfTeks_(), sumber: 'Menu'
  }], function (d, msg) {
    setBtnLoading(btn, false);
    AppState.sudahIsiMasukan = true;
    perbaruiBannerSurvey_();
    MskForm.rating = 0;
    renderBintangPilih_('msk-stars', 'msk-star-lbl', 0, 'msk-pesan-hint');
    $('msk-pesan').value = '';
    out.hidden = false; out.className = 'form-hint ok'; out.textContent = msg || 'Terima kasih atas masukan Anda!';
    toast(msg || 'Masukan terkirim.', 'ok');
    if (d && d.item) {
      const lama = (_swr['masukan:saya'] && Array.isArray(_swr['masukan:saya'].data)) ? _swr['masukan:saya'].data : [];
      const baru = [d.item].concat(lama);
      swrIsi_('masukan:saya', baru);
      renderMasukanSaya(baru);
    }
    swrBuang('admin:masukan');
  }, function (res) {
    setBtnLoading(btn, false);
    out.hidden = false; out.className = 'form-hint err'; out.textContent = (res && res.pesan) || 'Gagal mengirim masukan.';
  }, { noToast: true });
});

// --- Modal survei cepat opsional saat Logout ---
function bukaModalSurveyKeluar_() {
  MskForm.klRating = 0;
  MskForm.klKategori = 'Tampilan';
  renderBintangPilih_('kl-stars', 'kl-star-lbl', 0);
  const kp = $('kl-kat-pills');
  if (kp) $$('.pill', kp).forEach(function (p) { p.classList.toggle('active', p.dataset.kat === 'Tampilan'); });
  if ($('kl-pesan')) $('kl-pesan').value = '';
  if ($('kl-hasil')) $('kl-hasil').hidden = true;
  if ($('modal-survey-keluar')) $('modal-survey-keluar').hidden = false;
}
function tutupModalSurveyKeluar_() {
  const m = $('modal-survey-keluar');
  if (m) m.hidden = true;
}
$$('[data-close-survey-keluar]').forEach(function (el) { el.addEventListener('click', tutupModalSurveyKeluar_); });
$('btn-keluar-lewati') && $('btn-keluar-lewati').addEventListener('click', function () {
  try { sessionStorage.setItem('vbc_survey_skip', '1'); } catch (e) {}
  eksekusiKeluar_();
});
$('form-survey-keluar') && $('form-survey-keluar').addEventListener('submit', function (e) {
  e.preventDefault();
  const out = $('kl-hasil'), btn = $('btn-keluar-kirim');
  const pesan = ($('kl-pesan').value || '').trim();
  if (!MskForm.klRating) { out.hidden = false; out.className = 'form-hint err'; out.textContent = 'Pilih bintang 1–5 atau klik "Lewati & Keluar".'; return; }
  if (MskForm.klRating <= 3 && pesan.length < 5) { out.hidden = false; out.className = 'form-hint err'; out.textContent = 'Tuliskan catatan singkat minimal 5 karakter (atau klik "Lewati & Keluar").'; return; }
  setBtnLoading(btn, true, 'Mengirim…');
  panggil('kirimMasukan', [AppState.token, {
    rating: MskForm.klRating, kategori: MskForm.klKategori, pesan: pesan,
    halaman: sectionAktif(), perangkat: infoPerangkat_(), perfRingkas: ringkasPerfTeks_(), sumber: 'Logout'
  }], function () {
    setBtnLoading(btn, false);
    AppState.sudahIsiMasukan = true;
    toast('Terima kasih atas masukan Anda!', 'ok');
    eksekusiKeluar_();
  }, function (res) {
    setBtnLoading(btn, false);
    out.hidden = false; out.className = 'form-hint err'; out.textContent = (res && res.pesan) || 'Gagal mengirim. Anda bisa klik "Lewati & Keluar".';
  }, { noToast: true });
});

// --- Panel Admin: Masukan & Survei ---
function muatAdminMasukan(paksa) {
  swr('admin:masukan', TTL_ADMIN, function (done, silent) {
    const batalSkel = silent ? function () {} : tundaSkel_(function () {
      const tb = $('tbody-admin-masukan');
      if (tb) tb.innerHTML = skelBaris(4, 6);
    }, 90);
    panggil('adminDaftarMasukan', [AppState.token], function (d) { batalSkel(); done(d); }, function () { batalSkel(); }, { silent: true, noToast: silent, fresh: !!paksa });
  }, function (d) {
    AdminMsk.ringkasan = (d && d.ringkasan) || {};
    AdminMsk.items = (d && d.items) || [];
    renderRingkasanMasukanAdmin_();
    renderTabelMasukanAdmin_();
  }, !!paksa);
}

function renderRingkasanMasukanAdmin_() {
  const r = AdminMsk.ringkasan || {};
  if ($('msk-st-rata')) $('msk-st-rata').textContent = r.rataRating ? (r.rataRating + ' / 5') : '—';
  if ($('msk-st-total')) $('msk-st-total').textContent = r.total || 0;
  if ($('msk-st-unik')) $('msk-st-unik').textContent = r.respondenUnik || 0;
  if ($('msk-st-baru')) $('msk-st-baru').textContent = r.baru || 0;
  if (AppState.ringkasan) AppState.ringkasan.masukanBaru = r.baru || 0;
  const bdm = $('nav-badge-masukan');
  if (bdm) { bdm.hidden = !(apakahAdmin() && r.baru > 0); bdm.textContent = r.baru || 0; }

  const tot = Math.max(1, r.total || 0);
  const dist = r.distribusiBintang || {};
  const bEl = $('msk-dist-bintang');
  if (bEl) {
    bEl.innerHTML = [5, 4, 3, 2, 1].map(function (b) {
      const n = dist[b] || 0, pct = Math.round((n / tot) * 100);
      return '<div class="dist-row"><span>' + b + ' Bintang</span><div class="dist-track"><div class="dist-fill amber" style="width:' + pct + '%"></div></div><span class="dist-cnt">' + n + '</span></div>';
    }).join('');
  }
  const kat = r.perKategori || {};
  const kEl = $('msk-dist-kat');
  if (kEl) {
    const keys = Object.keys(kat).sort(function (a, b) { return kat[b] - kat[a]; });
    kEl.innerHTML = keys.length ? keys.map(function (k) {
      const n = kat[k] || 0, pct = Math.round((n / tot) * 100);
      return '<div class="dist-row"><span>' + esc(k) + '</span><div class="dist-track"><div class="dist-fill" style="width:' + pct + '%"></div></div><span class="dist-cnt">' + n + '</span></div>';
    }).join('') : '<span class="muted">Belum ada data kategori.</span>';
  }
}

function renderTabelMasukanAdmin_() {
  const tb = $('tbody-admin-masukan');
  if (!tb) return;
  const q = AdminMsk.q.toLowerCase();
  const rows = AdminMsk.items.filter(function (m) {
    if (AdminMsk.status !== 'SEMUA' && String(m.Status || 'Baru') !== AdminMsk.status) return false;
    if (AdminMsk.kategori !== 'SEMUA' && String(m.Kategori || 'Lainnya') !== AdminMsk.kategori) return false;
    if (!q) return true;
    return [m.Nama, m.Email, m.Kategori, m.Pesan, m.Halaman, m.Perangkat].some(function (v) { return String(v || '').toLowerCase().indexOf(q) > -1; });
  });
  const tampil = rows.slice(0, AdminMsk.limit);
  $$('#filter-msk-status .pill').forEach(function (b) { b.classList.toggle('active', b.dataset.filter === AdminMsk.status); });
  tb.innerHTML = tampil.length ? tampil.map(function (m) {
    const st = String(m.Status || 'Baru');
    const sel = '<select class="select-sm" data-ubah-st-msk="' + esc(m.MasukanID) + '" aria-label="Status masukan">' +
      ['Baru', 'Ditinjau', 'Selesai'].map(function (x) { return '<option value="' + x + '"' + (st === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select>';
    const meta = [m.Perangkat, m.Halaman, m.Sumber].filter(Boolean).join(' · ');
    return '<tr><td class="nw">' + tgl(m.Waktu) + '<span class="sub">' + jam(m.Waktu) + '</span></td>' +
      '<td><strong>' + esc(m.Nama || m.Email) + '</strong><span class="sub">' + esc(m.Email) + ' (' + esc(m.Peran || '') + ')</span>' + (meta ? '<span class="sub">' + esc(meta) + '</span>' : '') + '</td>' +
      '<td class="nw">' + bintangMiniHtml_(m.Rating) + '</td>' +
      '<td><span class="badge badge-soft">' + esc(m.Kategori || 'Lainnya') + '</span></td>' +
      '<td><div class="msk-pesan-teks">' + (m.Pesan ? esc(m.Pesan) : '<span class="muted">—</span>') + '</div>' + (m.PerfRingkas ? '<span class="sub mono">' + esc(m.PerfRingkas) + '</span>' : '') + '</td>' +
      '<td>' + sel + '</td></tr>';
  }).join('') : '<tr><td colspan="6">' + emptyState('chat', 'Belum ada masukan', 'Masukan dan survei dari pengguna yang login akan muncul di sini.').replace('panel empty', 'empty') + '</td></tr>';
  renderMoreBar('more-masukan', tampil.length, rows.length, function () { AdminMsk.limit += PAGE_STEP; renderTabelMasukanAdmin_(); });
}

$('filter-msk-status') && $('filter-msk-status').addEventListener('click', function (e) {
  const b = e.target.closest('.pill'); if (!b) return;
  AdminMsk.status = b.dataset.filter; AdminMsk.limit = PAGE_STEP; renderTabelMasukanAdmin_();
});
$('ff-msk-kat') && $('ff-msk-kat').addEventListener('change', function () {
  AdminMsk.kategori = this.value; AdminMsk.limit = PAGE_STEP; renderTabelMasukanAdmin_();
});
$('fq-masukan') && $('fq-masukan').addEventListener('input', debounce(function () {
  AdminMsk.q = $('fq-masukan').value.trim(); AdminMsk.limit = PAGE_STEP; renderTabelMasukanAdmin_();
}, 120));
$('btn-segarkan-masukan') && $('btn-segarkan-masukan').addEventListener('click', function () { muatAdminMasukan(true); });

document.addEventListener('change', function (e) {
  const sel = e.target.closest('[data-ubah-st-msk]');
  if (!sel) return;
  const id = sel.dataset.ubahStMsk;
  const item = AdminMsk.items.filter(function (x) { return x.MasukanID === id; })[0];
  if (!item) return;
  const lama = item.Status || 'Baru', baru = sel.value;
  item.Status = baru;
  if (AdminMsk.ringkasan) {
    AdminMsk.ringkasan.baru = AdminMsk.items.filter(function (x) { return String(x.Status || 'Baru') === 'Baru'; }).length;
    renderRingkasanMasukanAdmin_();
  }
  panggil('adminUbahStatusMasukan', [AppState.token, id, baru], function (d, pesan, res) {
    const seg = res && res.sesudah && res.sesudah[0] && res.sesudah[0].ok && res.sesudah[0].data;
    if (seg && seg.ringkasan) {
      AdminMsk.ringkasan = seg.ringkasan; AdminMsk.items = seg.items || [];
      swrIsi_('admin:masukan', seg); renderRingkasanMasukanAdmin_(); renderTabelMasukanAdmin_();
    } else swrBuang('admin:masukan');
    toast(pesan, 'ok');
  }, function () { item.Status = lama; renderTabelMasukanAdmin_(); }, { silent: true, sesudah: [{ fn: 'adminDaftarMasukan', args: [] }] });
});

$('btn-salin-ringkasan-msk') && $('btn-salin-ringkasan-msk').addEventListener('click', function () {
  const r = AdminMsk.ringkasan || {};
  const kat = r.perKategori || {};
  const baris = [
    'RINGKASAN MASUKAN PORTAL (' + new Date().toLocaleDateString('id-ID') + ')',
    '- Rata-rata rating: ' + (r.rataRating || 0) + ' / 5',
    '- Total masukan: ' + (r.total || 0) + ' (' + (r.respondenUnik || 0) + ' responden unik, ' + (r.baru || 0) + ' baru)',
    '- Kategori: ' + Object.keys(kat).map(function (k) { return k + ' (' + kat[k] + ')'; }).join(', '),
    '',
    'DAFTAR MASUKAN TERBARU:'
  ];
  AdminMsk.items.slice(0, 50).forEach(function (m, idx) {
    baris.push((idx + 1) + '. [' + (m.Rating || 0) + '★ | ' + (m.Kategori || '-') + '] ' + (m.Nama || m.Email) + ' (' + (m.Perangkat || '-') + '): ' + (m.Pesan || '(tanpa pesan)'));
  });
  salinTeks(baris.join('\n'), this);
});

$('btn-csv-masukan') && $('btn-csv-masukan').addEventListener('click', function () {
  if (!AdminMsk.items.length) { toast('Belum ada data masukan untuk diunduh.'); return; }
  const cols = ['MasukanID', 'Waktu', 'Email', 'Nama', 'Peran', 'Rating', 'Kategori', 'Pesan', 'Halaman', 'Perangkat', 'PerfRingkas', 'Sumber', 'Status'];
  const csvEsc = function (v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const lines = [cols.join(',')].concat(AdminMsk.items.map(function (m) {
    return cols.map(function (c) { return csvEsc(m[c]); }).join(',');
  }));
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'masukan-portal-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
});
// ===== AKHIR BLOK: MASUKAN & SURVEI =====

// Daftarkan Service Worker PWA (aman di GitHub Pages HTTPS)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('./sw.js').catch(function () {});
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
