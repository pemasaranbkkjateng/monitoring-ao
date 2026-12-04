/* Monitoring Angsuran AO - logika aplikasi (vanilla JS, tanpa framework) */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const HASIL_BISA = 'Bisa dihubungi';
  const HASIL_TIDAK = 'Tidak bisa dihubungi';
  const PAGE = 40;

  const state = {
    token: localStorage.getItem('ao_token') || '',
    ao: JSON.parse(localStorage.getItem('ao_info') || 'null'),
    list: [],
    filter: 'semua',
    q: '',
    shown: PAGE,
    current: null,
    saving: false,
    deferredInstall: null
  };

  /* ------------------------------ util ------------------------------ */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rupiah = n => 'Rp ' + new Intl.NumberFormat('id-ID').format(Number(n) || 0);
  const pad = n => String(n).padStart(2, '0');
  const isoToDMY = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

  function normHP(h) {
    const d = String(h || '').replace(/\D/g, '');
    if (d.length < 9 || /^(\d)\1+$/.test(d)) return '';   // kosong / 999999999999 / 000000...
    if (d.startsWith('62')) return d;
    if (d.startsWith('0')) return '62' + d.slice(1);
    if (d.startsWith('8')) return '62' + d;
    return '';
  }

  let toastTimer;
  function toast(msg, type = '') {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast ' + type;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  function show(view) {
    ['login', 'home', 'form'].forEach(v => { $('#view-' + v).hidden = v !== view; });
    window.scrollTo(0, 0);
  }

  /* ------------------------------ API ------------------------------ */
  async function api(action, payload = {}) {
    if (!window.API_URL || /PASTE|ISI_URL/i.test(window.API_URL)) {
      throw new Error('URL API belum diisi di config.js');
    }
    let res;
    try {
      res = await fetch(window.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // text/plain => tanpa preflight CORS
        body: JSON.stringify(Object.assign({ action, token: state.token }, payload))
      });
    } catch (e) {
      const err = new Error('Tidak ada koneksi internet. Coba lagi.');
      err.offline = true;
      throw err;
    }
    let data;
    try { data = await res.json(); }
    catch (e) { throw new Error('Respon server tidak valid. Periksa URL API & pengaturan deployment (akses: Anyone).'); }
    if (!data.ok) {
      const err = new Error(data.error || 'Terjadi kesalahan.');
      err.code = data.code;
      throw err;
    }
    return data;
  }

  function handleAuthError(e) {
    if (e && e.code === 'AUTH') { doLogout(e.message); return true; }
    return false;
  }

  /* ----------------------------- sesi ------------------------------ */
  function saveSession(token, ao) {
    state.token = token; state.ao = ao;
    localStorage.setItem('ao_token', token);
    localStorage.setItem('ao_info', JSON.stringify(ao));
  }
  function doLogout(msg) {
    state.token = ''; state.ao = null; state.list = [];
    localStorage.removeItem('ao_token');
    localStorage.removeItem('ao_info');
    localStorage.removeItem('ao_list');
    $('#login-pw').value = '';
    show('login');
    if (msg) showLoginError(msg);
  }
  function showLoginError(msg) {
    const el = $('#login-error');
    el.textContent = msg; el.hidden = !msg;
  }

  /* ----------------------------- login ----------------------------- */
  $('#login-form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const nip = $('#login-nip').value.trim();
    const pw = $('#login-pw').value;
    showLoginError('');
    if (!nip || !pw) return showLoginError('NIP dan password wajib diisi.');
    const btn = $('#login-btn');
    btn.disabled = true; btn.textContent = 'Memeriksa...';
    try {
      const r = await api('login', { nip, password: pw });
      saveSession(r.token, r.ao);
      $('#login-pw').value = '';
      await enterHome(true);
      if (r.passwordDefault) toast('Password Anda masih sama dengan NIP. Silakan ubah (ikon perisai).');
    } catch (e) {
      showLoginError(e.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Masuk';
    }
  });

  $$('.pw-toggle').forEach(b => b.addEventListener('click', () => {
    const inp = $('#' + b.dataset.toggle);
    const hid = inp.type === 'password';
    inp.type = hid ? 'text' : 'password';
    b.textContent = hid ? 'Sembunyi' : 'Lihat';
  }));

  $('#btn-logout').addEventListener('click', () => {
    if (confirm('Keluar dari aplikasi?')) doLogout();
  });

  /* ----------------------------- beranda --------------------------- */
  async function enterHome(freshLogin) {
    $('#ao-nama').textContent = state.ao ? state.ao.nama || state.ao.nip : '-';
    $('#ao-cabang').textContent = state.ao ? `NIP ${state.ao.nip}${state.ao.cabang ? ' • ' + state.ao.cabang : ''}` : '';
    show('home');
    if (!freshLogin) {
      const cached = localStorage.getItem('ao_list');
      if (cached) { try { state.list = JSON.parse(cached); render(); } catch (e) { /* abaikan */ } }
    }
    await loadList();
  }

  async function loadList() {
    const btn = $('#btn-refresh');
    btn.disabled = true;
    $('#empty').hidden = true;
    state.loadError = '';
    if (!state.list.length) { $('#list').innerHTML = '<div class="empty">Memuat data debitur...</div>'; }
    try {
      const r = await api('debitur');
      state.list = r.list;
      state.loadError = '';
      if (r.ao) { state.ao = r.ao; localStorage.setItem('ao_info', JSON.stringify(r.ao)); $('#ao-nama').textContent = r.ao.nama || r.ao.nip; }
      localStorage.setItem('ao_list', JSON.stringify(r.list));
      $('#offline-bar').hidden = true;
    } catch (e) {
      if (handleAuthError(e)) return;
      if (state.list.length) {
        const bar = $('#offline-bar');
        bar.textContent = 'Tidak bisa memuat data terbaru - menampilkan data tersimpan terakhir.';
        bar.hidden = false;
      } else {
        state.loadError = e.message;
      }
    } finally {
      btn.disabled = false;
      render();
    }
  }
  $('#btn-refresh').addEventListener('click', loadList);

  function kategori(d) {
    if (d.status === HASIL_BISA) return 'bisa';
    if (d.status === HASIL_TIDAK) return 'tidak';
    return 'belum';
  }

  function render() {
    const total = state.list.length;
    const sudah = state.list.filter(d => d.status).length;
    const belum = total - sudah;
    const pct = total ? Math.round(sudah * 100 / total) : 0;
    $('#s-total').textContent = total;
    $('#s-sudah').textContent = sudah;
    $('#s-belum').textContent = belum;
    $('#s-bar').style.width = pct + '%';
    $('#s-pct').textContent = `Progres monitoring bulan ini: ${pct}%`;

    const q = state.q.trim().toLowerCase();
    let rows = state.list.filter(d => {
      const k = kategori(d);
      if (state.filter === 'belum' && k !== 'belum') return false;
      if (state.filter === 'sudah' && k === 'belum') return false;
      if (state.filter === 'bisa' && k !== 'bisa') return false;
      if (state.filter === 'tidak' && k !== 'tidak') return false;
      if (q && !(d.nama.toLowerCase().includes(q) || d.rek.includes(q))) return false;
      return true;
    });
    // belum dimonitor di atas, lalu urut tanggal jatuh tempo, lalu nama
    rows.sort((a, b) => (!!a.status - !!b.status) || (a.tgl - b.tgl) || a.nama.localeCompare(b.nama));

    const slice = rows.slice(0, state.shown);
    $('#list').innerHTML = slice.map(cardHTML).join('');
    $('#btn-more').hidden = rows.length <= state.shown;
    $('#btn-more').textContent = `Tampilkan lebih banyak (${rows.length - state.shown} lagi)`;
    const em = $('#empty');
    if (rows.length) { em.hidden = true; }
    else {
      em.textContent = state.list.length ? 'Tidak ada debitur yang cocok.'
        : (state.loadError || 'Belum ada debitur kelolaan untuk akun ini. Hubungi admin.');
      em.hidden = false;
    }
  }

  function cardHTML(d) {
    const k = kategori(d);
    const label = k === 'bisa' ? 'Bisa dihubungi' : k === 'tidak' ? 'Tidak bisa dihubungi' : 'Belum dimonitor';
    const hp = normHP(d.hp);
    const call = hp
      ? `<a class="btn round call" href="tel:+${hp}" aria-label="Telepon">${ICON_CALL}</a>`
      : `<span class="btn round off" aria-hidden="true">${ICON_CALL}</span>`;
    const wa = hp
      ? `<a class="btn round wa" href="https://wa.me/${hp}" target="_blank" rel="noopener" aria-label="WhatsApp">${ICON_WA}</a>`
      : `<span class="btn round off" aria-hidden="true">${ICON_WA}</span>`;
    const note = d.tglMon ? `<div class="d-note">Dimonitor ${esc(d.tglMon)}${d.tglKom ? ' • Komitmen ' + esc(d.tglKom) : ''}</div>` : '';
    return `<article class="card">
      <div class="d-head">
        <div><div class="d-name">${esc(d.nama)}</div><div class="d-rek mono">${esc(d.rek)}</div></div>
        <span class="badge ${k}">${label}</span>
      </div>
      <div class="d-info">
        <div><span>Saldo</span><b>${rupiah(d.nominal)}</b></div>
        <div><span>Jatuh Tempo</span><b>${d.tgl ? 'Tgl ' + d.tgl + ' / bulan' : '-'}</b></div>
        ${d.tunggakan > 0 ? `<div class="tung"><span>Tunggakan</span><b>${rupiah(d.tunggakan)}</b></div>` : ''}
        ${d.dpd > 0 ? `<div class="tung"><span>DPD</span><b>${d.dpd} hari</b></div>` : ''}
      </div>
      ${note}
      <div class="d-actions">
        <button class="btn btn-primary" data-act="input" data-rek="${esc(d.rek)}">${k === 'belum' ? 'Input Monitoring' : 'Input Ulang'}</button>
        ${call}${wa}
      </div>
    </article>`;
  }

  const ICON_CALL = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25c1.1.37 2.3.57 3.6.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.6a1 1 0 0 1-.25 1z"/></svg>';
  const ICON_WA = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.5 15.2L2 22l4.9-1.5A10 10 0 1 0 12 2zm5.2 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.2-4.6-4-4.7-4.2-.1-.2-1.1-1.5-1.1-2.8s.7-2 1-2.2c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 1.9c.1.2.1.4 0 .5l-.4.6-.3.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.1 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1.1c.2-.3.4-.2.6-.1l1.8.9c.3.1.5.2.5.3.1.2.1.8-.1 1.4z"/></svg>';

  $('#list').addEventListener('click', ev => {
    const b = ev.target.closest('[data-act="input"]');
    if (!b) return;
    const d = state.list.find(x => x.rek === b.dataset.rek);
    if (d) openForm(d);
  });
  $('#btn-more').addEventListener('click', () => { state.shown += PAGE; render(); });

  let searchTimer;
  $('#search').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.q = e.target.value; state.shown = PAGE; render(); }, 200);
  });
  $('#chips').addEventListener('click', e => {
    const c = e.target.closest('.chip'); if (!c) return;
    $$('.chip').forEach(x => x.classList.toggle('active', x === c));
    state.filter = c.dataset.f; state.shown = PAGE; render();
  });

  /* ------------------------------ form ----------------------------- */
  function openForm(d) {
    state.current = d;
    $('#f-nama').textContent = d.nama;
    $('#f-rek').textContent = d.rek;
    $('#f-nom').textContent = rupiah(d.nominal);
    $('#f-tgl').textContent = d.tgl ? 'Tgl ' + d.tgl + ' setiap bulan' : '-';
    $('#f-hp').textContent = d.hp && normHP(d.hp) ? d.hp : '-';
    const last = $('#f-last');
    if (d.status) {
      last.hidden = false;
      last.textContent = `Terakhir: ${d.status}${d.tglMon ? ' (' + d.tglMon + ')' : ''}${d.tglKom ? ' • komitmen ' + d.tglKom : ''}. Menyimpan lagi akan menambah catatan baru.`;
    } else last.hidden = true;

    $('#f-hasil').value = '';
    $('#f-ket').value = '';
    $('#f-count').textContent = '0';
    $('#f-tgl-komit').value = '';
    $('#f-tgl-komit').min = todayISO();
    applyHasil();
    clearErrors();
    setSaving(false);
    show('form');
  }

  function applyHasil() {
    const h = $('#f-hasil').value;
    const inp = $('#f-tgl-komit');
    const hint = $('#h-tgl');
    $('#req-tgl').hidden = h !== HASIL_BISA;
    if (h === HASIL_BISA) {
      inp.disabled = false;
      hint.textContent = 'Wajib diisi. Format tersimpan: DD/MM/YYYY.';
    } else {
      inp.disabled = true; inp.value = '';
      hint.textContent = h === HASIL_TIDAK ? 'Tidak perlu diisi bila debitur tidak bisa dihubungi.' : 'Pilih hasil monitoring terlebih dahulu.';
    }
    updateTglHint();
  }
  function updateTglHint() {
    const v = $('#f-tgl-komit').value;
    if (v) $('#h-tgl').textContent = 'Tanggal komitmen: ' + isoToDMY(v);
  }

  $('#f-hasil').addEventListener('change', () => { applyHasil(); clearErrors(); });
  $('#f-tgl-komit').addEventListener('change', updateTglHint);
  $('#f-ket').addEventListener('input', e => { $('#f-count').textContent = e.target.value.length; });
  $('#btn-back').addEventListener('click', () => { if (!state.saving) show('home'); });

  function clearErrors() {
    ['hasil', 'tgl', 'ket'].forEach(k => { const e = $('#e-' + k); e.hidden = true; e.textContent = ''; });
    $$('#mon-form .field').forEach(f => f.classList.remove('invalid'));
  }
  function setErr(key, msg, fieldEl) {
    const e = $('#e-' + key); e.textContent = msg; e.hidden = false;
    fieldEl.closest('.field').classList.add('invalid');
  }
  function setSaving(on) {
    state.saving = on;
    $('#btn-save').disabled = on;
    $('#btn-save .btn-label').textContent = on ? 'Menyimpan...' : 'Simpan';
    $('#btn-save .spinner').hidden = !on;
  }

  $('#mon-form').addEventListener('submit', async ev => {
    ev.preventDefault();
    if (state.saving) return;
    clearErrors();
    const hasil = $('#f-hasil').value;
    const tglIso = $('#f-tgl-komit').value;
    const ket = $('#f-ket').value.trim();
    let ok = true;

    if (!hasil) { setErr('hasil', 'Hasil monitoring wajib dipilih.', $('#f-hasil')); ok = false; }
    if (hasil === HASIL_BISA) {
      if (!tglIso) { setErr('tgl', 'Tanggal komitmen bayar wajib diisi.', $('#f-tgl-komit')); ok = false; }
      else if (tglIso < todayISO()) { setErr('tgl', 'Tanggal komitmen tidak boleh sebelum hari ini.', $('#f-tgl-komit')); ok = false; }
    }
    if (!ket) { setErr('ket', 'Keterangan hasil monitoring wajib diisi.', $('#f-ket')); ok = false; }
    if (!ok) { const f = $('#mon-form .invalid'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }

    setSaving(true);
    try {
      const r = await api('simpan', {
        rek: state.current.rek,
        hasil,
        tgl: hasil === HASIL_BISA ? isoToDMY(tglIso) : '',
        ket
      });
      const it = state.list.find(x => x.rek === r.item.rek);
      if (it) { it.status = r.item.status; it.tglMon = r.item.tglMon; it.tglKom = r.item.tglKom; }
      localStorage.setItem('ao_list', JSON.stringify(state.list));
      setSaving(false);
      show('home'); render();
      toast('Data berhasil tersimpan ke Dashboard', 'success');
    } catch (e) {
      setSaving(false);
      if (handleAuthError(e)) return;
      toast(e.message, 'fail');
    }
  });

  /* -------------------------- ubah password ------------------------- */
  const modal = $('#modal-pw');
  $('#btn-pw').addEventListener('click', () => {
    $('#pw-form').reset(); $('#pw-error').hidden = true; modal.hidden = false;
  });
  $('#pw-cancel').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', e => { if (e.target === modal) modal.hidden = true; });
  $('#pw-form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const err = $('#pw-error');
    const lama = $('#pw-old').value, baru = $('#pw-new').value, ulang = $('#pw-new2').value;
    const fail = m => { err.textContent = m; err.hidden = false; };
    err.hidden = true;
    if (!lama || !baru) return fail('Semua kolom wajib diisi.');
    if (baru.length < 6) return fail('Password baru minimal 6 karakter.');
    if (baru !== ulang) return fail('Konfirmasi password tidak sama.');
    const btn = $('#pw-save'); btn.disabled = true;
    try {
      const r = await api('ubahPassword', { lama, baru });
      saveSession(r.token, state.ao);
      modal.hidden = true;
      toast('Password berhasil diubah', 'success');
    } catch (e) {
      if (!handleAuthError(e)) fail(e.message);
    } finally { btn.disabled = false; }
  });

  /* --------------------------- pasang aplikasi ---------------------- */
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  function renderInstall() {
    const boxes = [$('#install-login'), $('#install-home')];
    if (isStandalone() || localStorage.getItem('install_dismissed')) { boxes.forEach(b => b.hidden = true); return; }
    let html = '';
    if (state.deferredInstall) {
      html = '<button class="x" aria-label="Tutup">&times;</button><b>Pasang aplikasi di HP Anda</b><br>Akses lebih cepat langsung dari layar utama.<br><button class="btn btn-primary" data-install>Pasang sekarang</button>';
    } else if (isIOS) {
      html = '<button class="x" aria-label="Tutup">&times;</button><b>Pasang di iPhone/iPad:</b> ketuk tombol <b>Bagikan</b> (kotak dengan panah) lalu pilih <b>Tambah ke Layar Utama</b>.';
    } else return boxes.forEach(b => b.hidden = true);
    boxes.forEach(b => { b.innerHTML = html; b.hidden = false; });
  }
  document.addEventListener('click', async e => {
    if (e.target.closest('.install-box .x')) { localStorage.setItem('install_dismissed', '1'); renderInstall(); }
    if (e.target.closest('[data-install]') && state.deferredInstall) {
      state.deferredInstall.prompt();
      await state.deferredInstall.userChoice;
      state.deferredInstall = null; renderInstall();
    }
  });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); state.deferredInstall = e; renderInstall(); });
  window.addEventListener('appinstalled', () => { state.deferredInstall = null; renderInstall(); });

  /* ------------------------------ start ----------------------------- */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }
  renderInstall();
  if (state.token && state.ao) enterHome(false); else show('login');
})();
