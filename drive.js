'use strict';
/* סנכרון לגוגל דרייב – קובץ גלוי בדרייב של המשתמש (הרשאת drive.file בלבד) */
const DriveSync = (() => {
  const CLIENT_ID = window.PROMPTER_GOOGLE_CLIENT_ID || '';
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const FILE_NAME = 'פרומפטר - גיבוי אוטומטי.json';
  const K = { on: 'prompter.drive.on', file: 'prompter.drive.fileId', last: 'prompter.drive.last', tok: 'prompter.drive.tok', email: 'prompter.drive.email' };
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(K.tok)) || {}; } catch {}
  let token = saved.t || null, tokenExp = saved.e || 0, tokenClient = null, pendingResolve = null, pendingReject = null;
  let busy = false, pushTimer = 0, lastErr = '';
  const enabled = () => localStorage.getItem(K.on) === '1';
  const configured = () => !!CLIENT_ID;
  const hasToken = () => token && Date.now() < tokenExp - 60000;

  function loadGis() {
    return new Promise((res, rej) => {
      if (window.google && google.accounts && google.accounts.oauth2) return res();
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => res(); s.onerror = () => rej(new Error('gis')); document.head.appendChild(s);
    });
  }
  async function init() {
    if (!configured()) return;
    try {
      await loadGis();
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID, scope: SCOPE,
        callback: r => {
          if (r.error) { pendingReject && pendingReject(r); }
          else { token = r.access_token; tokenExp = Date.now() + (r.expires_in || 3600) * 1000; localStorage.setItem(K.tok, JSON.stringify({ t: token, e: tokenExp })); pendingResolve && pendingResolve(token); rememberEmail(); }
          pendingResolve = pendingReject = null; refreshBadge();
        },
        error_callback: e => { pendingReject && pendingReject(e); pendingResolve = pendingReject = null; refreshBadge(); },
      });
    } catch { lastErr = 'אין חיבור לגוגל'; }
    refreshBadge();
    if (enabled()) { App.onChange(() => schedulePush()); setTimeout(pull, 300); }
  }
  App.onHome && App.onHome(() => pull());
  // חייב להיקרא ישירות מלחיצה של המשתמש
  function connect(consent) {
    if (!tokenClient) { App.toast('החיבור לגוגל עדיין נטען, נסו שוב בעוד רגע'); return Promise.reject(); }
    return new Promise((res, rej) => {
      pendingResolve = res; pendingReject = rej;
      const hint = localStorage.getItem(K.email);
      tokenClient.requestAccessToken(consent ? { prompt: 'consent' } : Object.assign({ prompt: '' }, hint ? { login_hint: hint } : {}));
    });
  }
  async function api(path, opts = {}) {
    const r = await fetch('https://www.googleapis.com' + path, Object.assign({}, opts, { headers: Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {}) }));
    if (r.status === 401) { token = null; localStorage.removeItem(K.tok); refreshBadge(); throw new Error('auth'); }
    if (!r.ok) throw new Error('http ' + r.status);
    return r;
  }
  // שומרים את כתובת החשבון כדי שהחיבור הבא ייעשה אוטומטית בלי לבחור חשבון
  async function rememberEmail() {
    try { const j = await api('/drive/v3/about?fields=user(emailAddress)').then(r => r.json()); if (j.user && j.user.emailAddress) localStorage.setItem(K.email, j.user.emailAddress); } catch {}
  }
  // חידוש חיבור אוטומטי: בנגיעה הראשונה במסך הראשי (גוגל דורש פעולה של המשתמש), לא בזמן מופע
  let lastAuto = 0;
  document.addEventListener('pointerup', () => {
    if (!enabled() || hasToken() || !tokenClient || !navigator.onLine) return;
    if (!document.getElementById('homeView').classList.contains('active')) return;
    if (Date.now() - lastAuto < 5 * 60000) return;
    lastAuto = Date.now();
    connect(false).then(sync).catch(() => {});
  }, true);
  // כל קבצי הגיבוי שהאפליקציה יצרה בדרייב של המשתמש, מהישן לחדש
  async function listFiles() {
    const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
    const j = await api(`/drive/v3/files?q=${q}&spaces=drive&fields=files(id,createdTime)&orderBy=createdTime`).then(r => r.json());
    return (j.files || []).map(f => f.id);
  }
  async function upload(id, body) {
    if (id) {
      await api(`/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
      return id;
    }
    const meta = { name: FILE_NAME, mimeType: 'application/json' };
    const b = 'prompterboundary' + Date.now();
    const multipart = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
    const j = await api('/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: multipart }).then(r => r.json());
    localStorage.setItem(K.file, j.id);
    return j.id;
  }
  function merge(local, remote) {
    const deleted = Object.assign({}, remote.deleted || {}, local.deleted || {});
    Object.keys(remote.deleted || {}).forEach(k => { deleted[k] = Math.max(deleted[k] || 0, remote.deleted[k]); });
    const byId = new Map();
    [...(remote.shows || []), ...(local.shows || [])].forEach(s => {
      const cur = byId.get(s.id);
      if (!cur || (s.updated || 0) >= (cur.updated || 0)) byId.set(s.id, s);
    });
    const shows = [...byId.values()].filter(s => !(deleted[s.id] && deleted[s.id] >= (s.updated || 0)));
    return { shows, deleted };
  }
  async function sync() {
    if (busy || !hasToken()) return;
    busy = true; lastErr = ''; refreshBadge();
    try {
      const ids = await listFiles();
      let merged = App.getData();
      for (const id of ids) {
        try { const remote = await api(`/drive/v3/files/${id}?alt=media`).then(r => r.json()); merged = merge(merged, remote); }
        catch (e) { if (e.message === 'auth') throw e; }
      }
      App.replaceData(merged);
      const body = JSON.stringify({ app: 'prompter', version: 1, saved: Date.now(), shows: merged.shows, deleted: merged.deleted });
      const id = await upload(ids[0] || null, body);
      localStorage.setItem(K.file, id);
      // קבצים כפולים (אם שני מכשירים יצרו קובץ במקביל) – אוחדו, מעבירים לאשפה
      for (const extra of ids.slice(1)) {
        try { await api(`/drive/v3/files/${extra}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); } catch {}
      }
      localStorage.setItem(K.last, Date.now());
    } catch (e) { lastErr = e.message === 'auth' ? 'צריך להתחבר מחדש' : 'הסנכרון נכשל, ננסה שוב'; }
    busy = false; refreshBadge();
  }
  // משיכת שינויים ממכשירים אחרים: בפתיחה, בחזרה לאפליקציה וכל דקה במסך הראשי
  function pull() { if (enabled() && hasToken() && App.canSync()) sync(); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); });
  setInterval(pull, 60000);
  function schedulePush() {
    if (!enabled() || !hasToken()) { refreshBadge(); return; }
    clearTimeout(pushTimer); pushTimer = setTimeout(sync, 4000);
  }
  function ago(t) {
    if (!t) return 'עוד לא סונכרן';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'סונכרן עכשיו'; if (m < 60) return `סונכרן לפני ${m} דק׳`;
    const h = Math.round(m / 60); if (h < 24) return `סונכרן לפני ${h} שע׳`;
    return `סונכרן לפני ${Math.round(h / 24)} ימים`;
  }
  function refreshBadge() {
    const el = document.getElementById('syncBadge'); if (!el) return;
    if (!configured() || !enabled()) { el.hidden = true; return; }
    el.hidden = false;
    if (busy) { el.textContent = '☁ מסנכרן…'; el.onclick = null; return; }
    if (!hasToken()) {
      el.innerHTML = '☁ <u>לחצו לסנכרון עם גוגל דרייב</u>';
      el.onclick = () => connect(false).then(sync).catch(() => {});
      return;
    }
    el.textContent = '☁ ' + (lastErr || ago(+localStorage.getItem(K.last)));
    el.onclick = () => sync();
  }
  function renderSettings(box) {
    if (!configured()) { box.innerHTML = '<p class="hint">הסנכרון לגוגל דרייב עוד לא הופעל באפליקציה הזו.</p>'; return; }
    if (!enabled()) {
      box.innerHTML = `<p class="hint">כל השינויים יישמרו אוטומטית לקובץ בגוגל דרייב שלכם, ואפשר לפתוח את אותם מופעים גם במכשיר אחר.</p><button class="btn primary" id="dConnect">חיבור לגוגל דרייב</button>`;
      box.querySelector('#dConnect').onclick = () => connect(true).then(() => { localStorage.setItem(K.on, '1'); App.onChange(() => schedulePush()); renderSettings(box); return sync(); }).then(() => { renderSettings(box); App.toast('מחובר לגוגל דרייב'); }).catch(() => App.toast('החיבור בוטל'));
      return;
    }
    box.innerHTML = `<p class="hint" id="dState">${lastErr || ago(+localStorage.getItem(K.last))}</p><div class="row" style="margin:0"><button class="btn" id="dNow">סנכרון עכשיו</button><button class="btn danger" id="dOff">ניתוק</button></div>`;
    box.querySelector('#dNow').onclick = () => (hasToken() ? Promise.resolve() : connect(false)).then(sync).then(() => renderSettings(box)).catch(() => {});
    box.querySelector('#dOff').onclick = () => { localStorage.removeItem(K.on); localStorage.removeItem(K.tok); localStorage.removeItem(K.email); token = null; try { google.accounts.oauth2.revoke && token && google.accounts.oauth2.revoke(token); } catch {} renderSettings(box); refreshBadge(); };
  }
  setInterval(refreshBadge, 60000);
  return { init, renderSettings, sync, merge };
})();
DriveSync.init();
