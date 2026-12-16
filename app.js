'use strict';
/* פרומפטר במה – אפליקציית PWA לקריין */
const APP_VERSION = '1.1.5';
const DATA_KEY = 'prompter.data.v1';
const SET_KEY = 'prompter.settings.v1';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ===================== נתונים ===================== */
const DEFAULT_SETTINGS = {
  speed: 7, fontSize: 34, theme: 'dark', dim: true, listSide: 'left',
  keys: { play: [' ', 'Enter', 'MediaPlayPause', 'k'], next: ['PageDown', 'ArrowDown'], prev: ['PageUp', 'ArrowUp'], faster: ['+', '='], slower: ['-'] },
};
function loadJSON(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } }
let data = loadJSON(DATA_KEY, null) || { shows: [], deleted: {} };
if (!data.deleted) data.deleted = {};
let settings = Object.assign({}, DEFAULT_SETTINGS, loadJSON(SET_KEY, {}));
settings.keys = Object.assign({}, DEFAULT_SETTINGS.keys, settings.keys || {});

const listeners = new Set(), homeListeners = new Set();
function saveData(touchedShow) {
  if (touchedShow) touchedShow.updated = Date.now();
  try { localStorage.setItem(DATA_KEY, JSON.stringify(data)); } catch (e) { toast('שגיאה בשמירה: אין מקום פנוי'); }
  listeners.forEach(f => f());
}
function saveSettings() { localStorage.setItem(SET_KEY, JSON.stringify(settings)); }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ===================== ניקוי HTML ===================== */
function sanitize(html) {
  const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
  const out = document.createElement('div');
  (function walk(src, dst) {
    for (const n of src.childNodes) {
      if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.nodeValue)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName;
      if (tag === 'BR') { dst.appendChild(document.createElement('br')); continue; }
      if (tag === 'MARK' && n.classList.contains('hl')) {
        const m = document.createElement('mark'); m.className = 'hl';
        const c = n.getAttribute('data-c'); if (/^[ygpbo]$/.test(c)) m.dataset.c = c; else m.dataset.c = 'y';
        walk(n, m); dst.appendChild(m); continue;
      }
      if (tag === 'DIV' || tag === 'P' || /^H[1-6]$/.test(tag) || tag === 'LI') {
        const d = document.createElement('div'); walk(n, d);
        if (!d.childNodes.length) d.appendChild(document.createElement('br'));
        dst.appendChild(d); continue;
      }
      if (tag === 'SCRIPT' || tag === 'STYLE') continue;
      walk(n, dst); // span/b/i/etc → תוכן בלבד
    }
  })(doc.body.firstChild, out);
  return out.innerHTML;
}
function textToHtml(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  if (!lines.length) return '<div><br></div>';
  return lines.map(l => l.trim() ? `<div>${esc(l)}</div>` : '<div><br></div>').join('');
}

/* ===================== ניווט ===================== */
let curShow = null;
function showView(id) { $$('.view').forEach(v => v.classList.toggle('active', v.id === id)); }

function openShow(id, push = true) {
  curShow = data.shows.find(s => s.id === id);
  if (!curShow) return;
  if (push) history.pushState({ v: 'show', id }, '');
  showView('showView');
  editing = false; document.body.classList.remove('editing');
  const idx = Math.max(0, curShow.segments.findIndex(s => s.id === curShow.lastSeg));
  currentIdx = idx;
  applyShowSettings();
  renderShow();
  requestWakeLock();
  requestAnimationFrame(() => {
    layoutReader();
    if (curShow.segments.length) jumpTo(idx, false);
  });
}
function closeShow() {
  stop();
  if (editing) exitEdit();
  curShow = null;
  showView('homeView');
  renderHome();
  releaseWakeLock();
  homeListeners.forEach(f => f());
}
window.addEventListener('popstate', e => {
  if (afterPop) { const f = afterPop; afterPop = null; f(); return; }
  if (!$('#sheet').hidden) { closeSheet(true); return; }
  if (!$('#menu').hidden) { closeMenu(); }
  if (curShow && (!e.state || e.state.v !== 'show')) closeShow();
});

/* ===================== מסך ראשי ===================== */
const CARD_COLORS = ['#f2b544', '#6cc4a1', '#7aa7ff', '#ff8f7a', '#c79bff', '#5fd0e0'];
function renderHome() {
  const grid = $('#showGrid');
  const shows = [...data.shows].sort((a, b) => (b.opened || b.updated || 0) - (a.opened || a.updated || 0));
  grid.innerHTML = '';
  $('#homeEmpty').hidden = shows.length > 0;
  shows.forEach((s, i) => {
    const card = document.createElement('div');
    card.className = 'card'; card.setAttribute('role', 'button'); card.tabIndex = 0;
    card.style.setProperty('--card-c', s.color || CARD_COLORS[i % CARD_COLORS.length]);
    const n = s.segments.length;
    card.innerHTML = `<h2>${esc(s.title || 'ללא שם')}</h2><div class="meta">${n} ${n === 1 ? 'קטע' : 'קטעים'}</div>` +
      (n ? `<ol>${s.segments.slice(0, 5).map(g => `<li>${esc(g.title)}</li>`).join('')}${n > 5 ? '<li>…</li>' : ''}</ol>` : '') +
      `<button class="card-menu" aria-label="אפשרויות"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.6" class="fill"/><circle cx="12" cy="12" r="1.6" class="fill"/><circle cx="12" cy="19" r="1.6" class="fill"/></svg></button>`;
    card.addEventListener('click', e => {
      if (e.target.closest('.card-menu')) { showCardMenu(s, e.target.closest('.card-menu')); return; }
      s.opened = Date.now(); saveData();
      openShow(s.id);
    });
    grid.appendChild(card);
  });
}
function showCardMenu(s, anchor) {
  openMenu(anchor, [
    ['שינוי שם', () => renameShow(s)],
    ['שכפול מופע', () => {
      const c = JSON.parse(JSON.stringify(s)); c.id = uid(); c.title = s.title + ' (עותק)';
      c.segments.forEach(g => g.id = uid()); c.created = Date.now();
      data.shows.push(c); saveData(c); renderHome(); toast('המופע שוכפל');
    }],
    ['ייצוא לקובץ', () => exportData([s], s.title)],
    ['מחיקת מופע', () => confirmSheet(`למחוק את "${s.title}"?`, 'המחיקה סופית. כדאי לייצא גיבוי קודם.', 'מחיקה', () => {
      data.shows = data.shows.filter(x => x.id !== s.id); data.deleted[s.id] = Date.now(); saveData(); renderHome(); toast('המופע נמחק');
    }), 'danger'],
  ]);
}
function newShowDialog() {
  openSheet(`<h2>מופע חדש</h2>
    <input class="field" id="nsName" placeholder="שם המופע" autocomplete="off">
    <p class="hint">אפשר להדביק כאן את כל הטקסט מהפתק בגוגל קיפ. בשלב הבא תראו איך הוא מתחלק לקטעים ותוכלו לתקן.</p>
    <textarea class="field" id="nsText" placeholder="הדבקת טקסט מגוגל קיפ (לא חובה)"></textarea>
    <div class="row"><button class="btn primary" id="nsOk">המשך</button><button class="btn" data-close>ביטול</button></div>`);
  const name = $('#nsName'); setTimeout(() => name.focus(), 50);
  $('#nsOk').onclick = () => {
    const title = name.value.trim() || 'מופע חדש';
    const text = $('#nsText').value;
    const show = { id: uid(), title, segments: [], created: Date.now(), updated: Date.now(), opened: Date.now(),
      speed: settings.speed, fontSize: settings.fontSize };
    if (text.trim()) {
      importPreview(text, segs => { show.segments = segs; data.shows.push(show); saveData(show); closeSheet(false, () => openShow(show.id)); });
    } else {
      data.shows.push(show); saveData(show); closeSheet(false, () => openShow(show.id));
    }
  };
}
function renameShow(s) {
  openSheet(`<h2>שינוי שם המופע</h2><input class="field" id="rnName" value="${esc(s.title)}"><div class="row"><button class="btn primary" id="rnOk">שמירה</button><button class="btn" data-close>ביטול</button></div>`);
  const f = $('#rnName'); setTimeout(() => { f.focus(); f.select(); }, 50);
  const ok = () => { s.title = f.value.trim() || s.title; saveData(s); closeSheet(); if (curShow === s) $('#showTitle').textContent = s.title; else renderHome(); };
  $('#rnOk').onclick = ok; f.onkeydown = e => { if (e.key === 'Enter') ok(); };
}

/* ===================== ייבוא מגוגל קיפ ===================== */
function detectTitles(lines) {
  const isT = new Array(lines.length).fill(false);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim(); if (!l) continue;
    const words = l.split(/\s+/).length;
    const prevBlank = i === 0 || !lines[i - 1].trim();
    let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
    const hasNext = j < lines.length;
    const marker = /^(\d{1,2}[.)\-]|#|\*|קטע|מעבר|שיר|פתיחה|סיום|הקדמה|אחרי|לפני)/.test(l) || /:$/.test(l);
    const short = words <= 7 && l.length <= 48;
    const noSentenceEnd = !/[.,!?…;"״'’]$/.test(l);
    if (short && noSentenceEnd && hasNext && (prevBlank || marker)) isT[i] = true;
  }
  // כותרת שמיד אחריה עוד כותרת – רק הראשונה נשארת כותרת אם השנייה ארוכה; פשוט: לא שתי כותרות ברצף בלי טקסט
  for (let i = 0; i < lines.length; i++) if (isT[i]) {
    let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
    if (j < lines.length && isT[j]) { /* השאר את שתיהן – אפשר לתקן בתצוגה */ }
  }
  return isT;
}
function buildSegments(lines, isT) {
  const segs = []; let cur = null;
  const push = () => { if (cur) { cur.html = textToHtml(cur.lines.join('\n')); delete cur.lines; segs.push(cur); } };
  lines.forEach((l, i) => {
    if (isT[i]) { push(); cur = { id: uid(), title: l.trim().replace(/[:：]$/, '').replace(/^#+\s*/, ''), lines: [] }; }
    else {
      if (!cur) { if (!l.trim()) return; cur = { id: uid(), title: 'פתיחה', lines: [] }; }
      cur.lines.push(l);
    }
  });
  push();
  return segs;
}
function paragraphSegments(lines) {
  const isT = new Array(lines.length).fill(false);
  for (let i = 0; i < lines.length; i++) if (lines[i].trim() && (i === 0 || !lines[i - 1].trim())) isT[i] = 'p';
  return isT;
}
function importPreview(text, onDone) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let isT = detectTitles(lines);
  const render = () => {
    const box = $('#impList'); box.innerHTML = '';
    let count = 0;
    lines.forEach((l, i) => {
      if (!l.trim()) return;
      const b = document.createElement('button');
      b.className = 'imp-line' + (isT[i] === true ? ' title' : '');
      b.textContent = isT[i] === 'p' ? '— ' + l : l;
      if (isT[i] === true || isT[i] === 'p') count++;
      b.onclick = () => { isT[i] = isT[i] === true ? false : true; render(); };
      box.appendChild(b);
    });
    $('#impCount').textContent = count ? `${count} קטעים` : 'לא סומנו כותרות: כל הטקסט יהיה קטע אחד';
  };
  openSheet(`<h2>חלוקה לקטעים</h2>
    <p class="hint">שורות מודגשות הן כותרות של קטעים. לחיצה על שורה הופכת אותה לכותרת או מבטלת.</p>
    <div class="row" style="margin:0 0 10px"><button class="btn small" id="impAuto">זיהוי אוטומטי</button><button class="btn small" id="impPara">כל פסקה = קטע</button><button class="btn small" id="impNone">ניקוי כותרות</button></div>
    <div class="imp-list" id="impList"></div>
    <div class="imp-count" id="impCount"></div>
    <div class="row"><button class="btn primary" id="impOk">שמירה</button><button class="btn" data-close>ביטול</button></div>`);
  $('#impAuto').onclick = () => { isT = detectTitles(lines); render(); };
  $('#impPara').onclick = () => { isT = paragraphSegments(lines); render(); };
  $('#impNone').onclick = () => { isT = isT.map(() => false); render(); };
  $('#impOk').onclick = () => {
    let segs;
    if (isT.some(v => v === 'p')) {
      // פסקאות: כותרת = תחילת הפסקה
      segs = []; let cur = null;
      lines.forEach((l, i) => {
        if (isT[i] === 'p' || isT[i] === true) {
          if (cur) segs.push(cur);
          const w = l.trim().split(/\s+/);
          cur = { id: uid(), title: isT[i] === true ? l.trim() : (w.slice(0, 5).join(' ') + (w.length > 5 ? '…' : '')), lines: isT[i] === true ? [] : [l] };
        } else if (cur) cur.lines.push(l);
      });
      if (cur) segs.push(cur);
      segs.forEach(s => { s.html = textToHtml(s.lines.join('\n')); delete s.lines; });
    } else if (!isT.some(Boolean)) {
      segs = [{ id: uid(), title: 'קטע 1', html: textToHtml(text) }];
    } else segs = buildSegments(lines, isT);
    onDone(segs);
  };
  render();
}

/* ===================== מסך מופע ===================== */
const content = $('#content'), scroller = $('#scroller'), segListEl = $('#segList');
let editing = false, playing = false;

function applyShowSettings() {
  document.body.classList.toggle('dim-on', !!settings.dim);
  $('#dimBtn').classList.toggle('on', !!settings.dim);
  $('#showBody').classList.toggle('list-right', settings.listSide === 'right');
  setFont(curShow.fontSize || settings.fontSize, false);
  setSpeed(curShow.speed || settings.speed, false);
  $('#showTitle').textContent = curShow.title;
}
function renderShow() {
  renderList(); renderContent();
  $('#emptyShow').hidden = curShow.segments.length > 0;
}
function renderList() {
  segListEl.innerHTML = '';
  curShow.segments.forEach((s, i) => {
    const li = document.createElement('li');
    li.className = 'seg-item'; li.dataset.id = s.id;
    li.innerHTML = `<span class="num">${i + 1}</span><span class="name"></span><span class="grip"><svg viewBox="0 0 14 20"><circle cx="4" cy="4" r="1.5" class="fill"/><circle cx="10" cy="4" r="1.5" class="fill"/><circle cx="4" cy="10" r="1.5" class="fill"/><circle cx="10" cy="10" r="1.5" class="fill"/><circle cx="4" cy="16" r="1.5" class="fill"/><circle cx="10" cy="16" r="1.5" class="fill"/></svg></span>`;
    li.querySelector('.name').textContent = s.title || 'ללא שם';
    segListEl.appendChild(li);
  });
  markCurrent(currentIdx, true);
}
function renderContent() {
  content.innerHTML = '';
  curShow.segments.forEach((s, i) => {
    const sec = document.createElement('section'); sec.className = 'seg'; sec.dataset.id = s.id;
    sec.innerHTML = `<div class="seg-title"><span class="t-num">${i + 1}.</span><span class="t-text"></span></div><div class="seg-text"></div><hr class="seg-end">`;
    const tt = sec.querySelector('.t-text'); tt.textContent = s.title;
    sec.querySelector('.seg-text').innerHTML = s.html || '<div><br></div>';
    if (editing) { tt.contentEditable = 'plaintext-only'; if (tt.contentEditable !== 'plaintext-only') tt.contentEditable = 'true'; sec.querySelector('.seg-text').contentEditable = 'true'; }
    content.appendChild(sec);
  });
  if (curShow.segments.length) content.lastElementChild.querySelector('.seg-end').style.visibility = 'hidden';
}

/* ---------- גאומטריה ---------- */
let lineH = 52, bandTop = 90, bandBot = 500;
function layoutReader() {
  const h = scroller.clientHeight;
  document.documentElement.style.setProperty('--half', Math.round(h / 2) + 'px');
  $('#dimOverlay').style.setProperty('--scroller-h', h + 'px');
  lineH = (curShow ? (curShow.fontSize || settings.fontSize) : settings.fontSize) * 1.55;
  // אזור בהיר: מתחיל כשתי שורות מתחת לראש המסך ונגמר בכ־72% מהגובה (לפחות 3 שורות)
  bandTop = Math.round(Math.min(lineH * 1.75, h * 0.3));
  bandBot = Math.round(Math.max(h * 0.72, bandTop + lineH * 3, h / 2 + lineH));
  document.documentElement.style.setProperty('--band-top', bandTop + 'px');
  document.documentElement.style.setProperty('--band-bot', bandBot + 'px');
  const wide = $('#showView').clientWidth >= 600;
  document.body.classList.toggle('narrow', !wide);
  document.body.classList.toggle('wide', wide);
}
const secs = () => content.children;
function yIn(el) { // מיקום אנכי של אלמנט בתוך התוכן הנגלל
  return el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
}
function textTop(i) { return yIn(secs()[i].querySelector('.seg-text')); }
function lastLineMid(i) {
  const t = secs()[i].querySelector('.seg-text');
  const w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
  let last = null, n; while ((n = w.nextNode())) if (n.nodeValue.trim()) last = n;
  const sTop = scroller.getBoundingClientRect().top - scroller.scrollTop;
  if (!last) { const r = secs()[i].querySelector('.seg-title').getBoundingClientRect(); return (r.top + r.bottom) / 2 - sTop; }
  const v = last.nodeValue; let end = v.length; while (end > 0 && /\s/.test(v[end - 1])) end--;
  const r = document.createRange(); r.setStart(last, Math.max(0, end - 1)); r.setEnd(last, end);
  const rects = r.getClientRects(); const rc = rects[rects.length - 1] || r.getBoundingClientRect();
  // אמצע השורה (לפי גובה שורה מלא)
  return (rc.top + rc.bottom) / 2 - sTop;
}
const centerY = () => scroller.clientHeight / 2;
function startTarget(i) { return Math.max(0, textTop(i) - bandTop); }
function endTarget(i) { return lastLineMid(i) - centerY(); }
function maxScroll() { return scroller.scrollHeight - scroller.clientHeight; }

/* ---------- קטע נוכחי ---------- */
let currentIdx = 0, keepListScroll = false;
function idxAtCenter() {
  const s = secs(); if (!s.length) return 0;
  const y = scroller.scrollTop + Math.min(bandTop + lineH * 0.5, centerY()) + 2; // הקטע שבראש האזור המואר
  let idx = 0;
  for (let i = 0; i < s.length; i++) { if (yIn(s[i]) <= y) idx = i; else break; }
  return idx;
}
function markCurrent(i, force) {
  if (!curShow) return;
  i = clamp(i, 0, Math.max(0, curShow.segments.length - 1));
  if (i === currentIdx && !force) return;
  currentIdx = i;
  $$('.seg-item', segListEl).forEach((li, k) => li.classList.toggle('current', k === i));
  const li = segListEl.children[i];
  if (li && !drag && !keepListScroll) {
    const sc = $('#segScroll'); const top = li.offsetTop, bot = top + li.offsetHeight;
    if (top < sc.scrollTop + 8 || bot > sc.scrollTop + sc.clientHeight - 8) sc.scrollTo({ top: top - sc.clientHeight / 2 + li.offsetHeight / 2, behavior: force ? 'auto' : 'smooth' });
  }
  const s = curShow.segments[i]; if (s && curShow.lastSeg !== s.id) { curShow.lastSeg = s.id; try { localStorage.setItem(DATA_KEY, JSON.stringify(data)); } catch {} }
}
let scrollRaf = 0;
scroller.addEventListener('scroll', () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; markCurrent(playing ? playIdx : endedAt != null ? endedAt : idxAtCenter()); });
}, { passive: true });

/* ---------- גלילה מונפשת (קפיצה לקטע) ---------- */
let animRaf = 0, jumpIdx = -1;
function animateTo(y, ms = 420) {
  cancelAnimationFrame(animRaf);
  y = clamp(y, 0, maxScroll());
  const from = scroller.scrollTop, d = y - from, t0 = performance.now();
  if (Math.abs(d) < 1) { scroller.scrollTop = y; return; }
  const step = t => {
    const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3);
    scroller.scrollTop = from + d * e;
    if (p < 1) animRaf = requestAnimationFrame(step); else animRaf = 0;
  };
  animRaf = requestAnimationFrame(step);
}
function jumpTo(i, smooth = true) {
  if (!curShow.segments.length) return;
  i = clamp(i, 0, curShow.segments.length - 1);
  endedAt = null;
  const y = startTarget(i);
  jumpIdx = i;
  if (smooth) animateTo(y); else scroller.scrollTop = y;
  markCurrent(i, !smooth);
}

/* ===================== מנוע הפרומפטר ===================== */
let pos = 0, lastT = 0, playRaf = 0, stopAt = 0, playIdx = 0, endedAt = null;
function speedPx() { return (curShow.speed || settings.speed) * 0.085 * lineH; } // שורות לשנייה * גובה שורה
function play() {
  if (!curShow || !curShow.segments.length) return;
  if (editing) exitEdit();
  closePops();
  cancelAnimationFrame(animRaf);
  pos = scroller.scrollTop;
  let i = idxAtCenter();
  let target = endTarget(i);
  if (pos >= target - 3) { // כבר בסוף הקטע – ממשיכים לקטע הבא
    if (i >= curShow.segments.length - 1) { toast('זה סוף המופע'); return; }
    i++; target = endTarget(i);
  }
  playIdx = i; stopAt = Math.min(target, maxScroll()); markCurrent(i);
  endedAt = null;
  playing = true; document.body.classList.add('playing');
  $('#playBtn').setAttribute('aria-label', 'עצירה');
  lastT = performance.now();
  playRaf = requestAnimationFrame(tick);
}
function tick(t) {
  if (!playing) return;
  const dt = Math.min(0.05, (t - lastT) / 1000); lastT = t;
  let step = speedPx() * dt;
  const remaining = stopAt - pos;
  const ease = lineH * 0.6;
  if (remaining < ease) step *= Math.max(0.2, remaining / ease); // האטה עדינה ממש לפני העצירה
  pos += step;
  if (pos >= stopAt - 0.25) {
    pos = stopAt; setPos(pos);
    stop(); endedAt = playIdx;
    return;
  }
  setPos(pos);
  playRaf = requestAnimationFrame(tick);
}
// גלילה חלקה בתת-פיקסל: החלק השלם בגלילה, השבר בהזזה גרפית
function setPos(y) {
  const whole = Math.floor(y);
  scroller.scrollTop = whole;
  const frac = y - scroller.scrollTop;
  content.style.transform = frac > 0.01 ? `translate3d(0,${-frac.toFixed(3)}px,0)` : '';
}
function stop() {
  if (!playing) return;
  playing = false; cancelAnimationFrame(playRaf);
  if (content.style.transform) { content.style.transform = ''; scroller.scrollTop = Math.round(pos); }
  document.body.classList.remove('playing');
  $('#playBtn').setAttribute('aria-label', 'פליי');
}
function togglePlay() { playing ? stop() : play(); }

// נגיעה בטקסט בזמן פליי עוצרת במקום – בלי קפיצה
scroller.addEventListener('pointerdown', () => { if (playing) stop(); cancelAnimationFrame(animRaf); }, true);
scroller.addEventListener('wheel', () => { if (playing) stop(); }, { passive: true });

// אחרי עצירה בסוף קטע: גלילה קלה קדימה מביאה לתחילת הקטע הבא
let touching = false, userScrolled = false, settleTimer = 0;
scroller.addEventListener('touchstart', () => { touching = true; userScrolled = false; }, { passive: true });
scroller.addEventListener('touchend', () => { touching = false; scheduleSettle(); }, { passive: true });
scroller.addEventListener('touchmove', () => { userScrolled = true; }, { passive: true });
scroller.addEventListener('wheel', () => { userScrolled = true; scheduleSettle(); }, { passive: true });
scroller.addEventListener('scroll', () => { if (!touching && userScrolled) scheduleSettle(); }, { passive: true });
function scheduleSettle() { clearTimeout(settleTimer); settleTimer = setTimeout(settle, 140); }
function settle() {
  if (touching || playing || endedAt == null || !userScrolled || editing) return;
  const i = endedAt, y = scroller.scrollTop, end = endTarget(i);
  userScrolled = false;
  if (i < curShow.segments.length - 1) {
    const next = startTarget(i + 1);
    if (y > end + 6 && y < next + lineH * 2.5) { endedAt = null; animateTo(next, 380); return; }
  }
  if (Math.abs(y - end) > 6) { endedAt = null; markCurrent(idxAtCenter()); }
}

/* ---------- מהירות וגודל ---------- */
function setSpeed(v, persist = true) {
  v = clamp(Math.round(v), 1, 20);
  $('#speedVal').textContent = v;
  if (curShow) curShow.speed = v;
  if (persist) { settings.speed = v; saveSettings(); saveData(curShow); }
}
function setFont(px, persist = true) {
  px = clamp(Math.round(px), 18, 80);
  // שמירת מיקום הקריאה
  let anchor = null;
  if (curShow && secs().length && scroller.clientHeight) {
    const i = idxAtCenter(), t = secs()[i].querySelector('.seg-text');
    const top = yIn(t), h = t.offsetHeight || 1;
    anchor = { i, r: (scroller.scrollTop + centerY() - top) / h };
  }
  document.documentElement.style.setProperty('--fs', px + 'px');
  $('#fontVal').textContent = px;
  if (curShow) curShow.fontSize = px;
  layoutReader();
  if (anchor) restoreAnchor(anchor);
  if (persist) { settings.fontSize = px; saveSettings(); saveData(curShow); }
}
function restoreAnchor(a) {
  const t = secs()[a.i]?.querySelector('.seg-text'); if (!t) return;
  scroller.scrollTop = yIn(t) + a.r * t.offsetHeight - centerY();
}
new ResizeObserver(() => {
  if (!curShow || !$('#showView').classList.contains('active')) return;
  let anchor = null;
  if (curShow.segments.length && secs().length) {
    const i = currentIdx, t = secs()[i].querySelector('.seg-text');
    anchor = { i, r: (scroller.scrollTop + parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--half')) - yIn(t)) / (t.offsetHeight || 1) };
  }
  const wasPlaying = playing; if (wasPlaying) stop();
  layoutReader();
  if (anchor) restoreAnchor(anchor);
}).observe($('#reader'));

/* ===================== רשימת קטעים: לחיצה וגרירה ===================== */
let drag = null, suppressClick = false;
segListEl.addEventListener('click', e => {
  if (suppressClick) { suppressClick = false; return; }
  const li = e.target.closest('.seg-item'); if (!li) return;
  const i = [...segListEl.children].indexOf(li);
  if (playing) stop();
  jumpTo(i);
  if ($('#segPanel').classList.contains('open')) setTimeout(() => togglePanel(false), 120);
});
segListEl.addEventListener('contextmenu', e => e.preventDefault());

(function setupDrag() {
  let timer = 0, sx = 0, sy = 0, pendingLi = null;
  const LONG = 380;
  const start = (li, x, y) => {
    if (playing || !li) return;
    pendingLi = li; sx = x; sy = y;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = 0; beginDrag(pendingLi, sx, sy); }, LONG);
  };
  const move = (x, y, ev) => {
    if (drag) { ev && ev.cancelable && ev.preventDefault(); drag.x = x; drag.y = y; updateDrag(); return; }
    if (timer && (Math.abs(x - sx) > 9 || Math.abs(y - sy) > 9)) { clearTimeout(timer); timer = 0; }
  };
  const end = () => { clearTimeout(timer); timer = 0; if (drag) endDrag(); };
  segListEl.addEventListener('touchstart', e => { if (e.touches.length !== 1) return end(); const t = e.touches[0]; start(e.target.closest('.seg-item'), t.clientX, t.clientY); }, { passive: true });
  segListEl.addEventListener('touchmove', e => { const t = e.touches[0]; move(t.clientX, t.clientY, e); }, { passive: false });
  segListEl.addEventListener('touchend', e => { if (drag) e.preventDefault(); end(); });
  segListEl.addEventListener('touchcancel', end);
  segListEl.addEventListener('mousedown', e => {
    if (e.button !== 0) return; start(e.target.closest('.seg-item'), e.clientX, e.clientY);
    const mm = ev => move(ev.clientX, ev.clientY, ev);
    const mu = () => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); end(); };
    window.addEventListener('mousemove', mm); window.addEventListener('mouseup', mu);
  });
})();

function beginDrag(li, x, y) {
  const items = [...segListEl.children];
  const from = items.indexOf(li); if (from < 0) return;
  const r = li.getBoundingClientRect();
  const listTop = segListEl.getBoundingClientRect().top;
  const tops = items.map(it => it.getBoundingClientRect().top - listTop);
  const step = items.length > 1 ? (tops[1] - tops[0]) : r.height + 4;
  const ghost = li.cloneNode(true); ghost.classList.add('ghost'); ghost.classList.remove('current');
  if (li.classList.contains('current')) ghost.classList.add('current');
  Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  document.body.appendChild(ghost);
  li.classList.add('placeholder');
  items.forEach(it => it.classList.add('shifting'));
  drag = { li, from, to: from, items, tops, step, ghost, grabDy: y - r.top, x, y, h: r.height, lastT: performance.now(), raf: 0 };
  navigator.vibrate && navigator.vibrate(18);
  document.body.style.userSelect = 'none';
  drag.raf = requestAnimationFrame(autoScrollLoop);
}
function updateDrag() {
  const d = drag; if (!d) return;
  const sc = $('#segScroll'), sr = sc.getBoundingClientRect();
  const gy = clamp(d.y - d.grabDy, sr.top - d.h / 2, sr.bottom - d.h / 2);
  d.ghost.style.top = gy + 'px';
  const listTop = segListEl.getBoundingClientRect().top;
  const center = gy + d.h / 2 - listTop;
  let to = 0;
  for (let j = 0; j < d.items.length; j++) { if (j === d.from) continue; if (d.tops[j] + d.h / 2 < center) to++; }
  to = clamp(to, 0, d.items.length - 1);
  if (to !== d.to) {
    d.to = to;
    navigator.vibrate && navigator.vibrate(6);
    d.items.forEach((it, j) => {
      let off = 0;
      if (d.from < to && j > d.from && j <= to) off = -d.step;
      else if (d.from > to && j >= to && j < d.from) off = d.step;
      it.style.transform = j === d.from ? `translateY(${(to - d.from) * d.step}px)` : (off ? `translateY(${off}px)` : '');
    });
  }
}
function autoScrollLoop(t) {
  const d = drag; if (!d) return;
  const dt = Math.min(0.05, (t - d.lastT) / 1000); d.lastT = t;
  const sc = $('#segScroll'), sr = sc.getBoundingClientRect();
  const zone = Math.min(90, sr.height * 0.18);
  let v = 0; // פיקסלים לשנייה
  if (d.y < sr.top + zone) v = -Math.pow(clamp((sr.top + zone - d.y) / zone, 0, 1), 1.6) * 300;
  else if (d.y > sr.bottom - zone) v = Math.pow(clamp((d.y - (sr.bottom - zone)) / zone, 0, 1), 1.6) * 300;
  if (v) {
    const before = sc.scrollTop;
    sc.scrollTop = clamp(before + v * dt, 0, sc.scrollHeight - sc.clientHeight);
    if (sc.scrollTop !== before) updateDrag();
  }
  d.raf = requestAnimationFrame(autoScrollLoop);
}
function endDrag() {
  const d = drag; if (!d) return;
  cancelAnimationFrame(d.raf);
  suppressClick = true; setTimeout(() => { suppressClick = false; }, 400);
  const listTop = segListEl.getBoundingClientRect().top;
  const finalTop = listTop + d.tops[d.to];
  d.ghost.classList.add('settle');
  d.ghost.style.top = finalTop + 'px'; d.ghost.style.transform = 'scale(1)';
  setTimeout(() => {
    d.ghost.remove();
    d.items.forEach(it => { it.classList.remove('shifting', 'placeholder'); it.style.transform = ''; });
    document.body.style.userSelect = '';
    drag = null;
    if (d.to !== d.from) {
      pushHistory();
      const curId = curShow.segments[currentIdx]?.id;
      const [m] = curShow.segments.splice(d.from, 1);
      curShow.segments.splice(d.to, 0, m);
      saveData(curShow);
      // שמירת מיקום הקריאה על אותו קטע שהיה מוצג
      const anchorId = curId; const keepI = curShow.segments.findIndex(s => s.id === anchorId);
      const t = secs()[currentIdx]?.querySelector('.seg-text');
      const rel = t ? scroller.scrollTop - yIn(t) : 0;
      const ls = $('#segScroll').scrollTop;
      keepListScroll = true; renderShow(); $('#segScroll').scrollTop = ls;
      if (keepI >= 0) { scroller.scrollTop = yIn(secs()[keepI].querySelector('.seg-text')) + rel; markCurrent(keepI, true); }
      keepListScroll = false;
      toast(`"${m.title}" הועבר למקום ${d.to + 1}`, 'ביטול', undo);
    }
  }, 170);
}

/* ---------- רשימה צרה (Fold סגור / טלפון) ---------- */
function togglePanel(open) {
  const p = $('#segPanel'); open = open ?? !p.classList.contains('open');
  p.classList.toggle('open', open);
  if (open) { const li = segListEl.children[currentIdx]; if (li) $('#segScroll').scrollTop = li.offsetTop - 80; }
}
$('#panelToggle').onclick = () => togglePanel();
$('#panelBackdrop').onclick = () => togglePanel(false);

/* ===================== עריכה ===================== */
let hist = [], redoStack = [], typingSnap = false, typingTimer = 0, saveTimer = 0;
const snap = () => JSON.stringify(curShow.segments);
let lastSaved = '';
function pushHistory() { hist.push(lastSaved || snap()); if (hist.length > 60) hist.shift(); redoStack = []; lastSaved = ''; updateUndo(); }
function updateUndo() { $('#undoBtn').disabled = !hist.length; $('#redoBtn').disabled = !redoStack.length; }
function restoreState(json) {
  const i = currentIdx;
  curShow.segments = JSON.parse(json); saveData(curShow); lastSaved = json;
  renderShow(); layoutReader();
  if (curShow.segments.length) { jumpTo(Math.min(i, curShow.segments.length - 1), false); }
  updateUndo();
}
function undo() { flushSave(); if (!hist.length) return; redoStack.push(snap()); restoreState(hist.pop()); }
function redo() { flushSave(); if (!redoStack.length) return; hist.push(snap()); restoreState(redoStack.pop()); }

function enterEdit() {
  if (playing) stop();
  editing = true; document.body.classList.add('editing');
  $('#viewTools').hidden = true; $('#editTools').hidden = false;
  lastSaved = snap(); hist = []; redoStack = []; updateUndo();
  const a = getAnchor();
  renderContent();
  if (a) restoreAnchor(a);
  toast('מצב עריכה: לחצו על הטקסט כדי לערוך');
}
function exitEdit() {
  flushSave();
  editing = false; document.body.classList.remove('editing');
  $('#viewTools').hidden = false; $('#editTools').hidden = true;
  if (document.activeElement && content.contains(document.activeElement)) document.activeElement.blur();
  const a = getAnchor();
  renderShow();
  if (a) { restoreAnchor(a); markCurrent(a.i, true); }
}
function getAnchor() {
  if (!secs().length) return null;
  const i = idxAtCenter(), t = secs()[i].querySelector('.seg-text');
  return { i, r: (scroller.scrollTop + centerY() - yIn(t)) / (t.offsetHeight || 1) };
}
function syncFromDom(sec) {
  const s = curShow.segments.find(x => x.id === sec.dataset.id); if (!s) return;
  s.title = sec.querySelector('.t-text').textContent.replace(/\s+/g, ' ').trim();
  s.html = sanitize(sec.querySelector('.seg-text').innerHTML);
  const li = segListEl.querySelector(`[data-id="${s.id}"] .name`); if (li) li.textContent = s.title || 'ללא שם';
}
function flushSave() {
  if (!saveTimer) return; clearTimeout(saveTimer); saveTimer = 0;
  $$('.seg', content).forEach(sec => { if (sec.dataset.dirty) { delete sec.dataset.dirty; syncFromDom(sec); } });
  saveData(curShow); lastSaved = snap();
}
content.addEventListener('beforeinput', () => {
  if (!editing) return;
  if (!typingSnap) { hist.push(lastSaved || snap()); if (hist.length > 60) hist.shift(); redoStack = []; typingSnap = true; updateUndo(); }
  clearTimeout(typingTimer); typingTimer = setTimeout(() => { typingSnap = false; }, 1200);
});
content.addEventListener('input', e => {
  if (!editing) return;
  const sec = e.target.closest ? e.target.closest('.seg') : null;
  (sec ? [sec] : $$('.seg', content)).forEach(s => s.dataset.dirty = '1');
  clearTimeout(saveTimer); saveTimer = setTimeout(() => { saveTimer = 1; flushSave(); }, 500);
  if (sec && e.target.classList.contains('t-text')) syncFromDom(sec);
});
content.addEventListener('keydown', e => {
  if (!editing) return;
  if (e.target.classList && e.target.classList.contains('t-text') && e.key === 'Enter') {
    e.preventDefault(); const t = e.target.closest('.seg').querySelector('.seg-text'); t.focus(); placeCaret(t, true);
  }
});
content.addEventListener('paste', e => {
  if (!editing) return;
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData('text/plain');
  const inTitle = !!(e.target.closest && e.target.closest('.t-text'));
  const sec = e.target.closest && e.target.closest('.seg');
  const plain = () => document.execCommand('insertText', false, inTitle ? text.replace(/\s*\n\s*/g, ' ') : text);
  const lines = text.split(/\r?\n/).filter(l => l.trim()).length;
  if (lines < 3 || !sec) { plain(); return; }
  // טקסט ארוך – מציעים חלוקה לקטעים כמו ביצירת מופע
  const sel = getSelection(); const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  const target = e.target.closest('[contenteditable]');
  const i = [...secs()].indexOf(sec);
  const seg = curShow.segments[i];
  syncFromDom(sec);
  const isEmpty = !(seg.html || '').replace(/<[^>]+>/g, '').trim() && (!seg.title || seg.title === 'קטע חדש' || inTitle);
  openSheet(`<h2>הדבקת טקסט ארוך</h2><p class="hint">נראה שהדבקתם כמה קטעים. לחלק אותם לקטעים נפרדים, עם זיהוי כותרות אוטומטי?</p>
    <div class="row"><button class="btn primary" id="psSplit">חלוקה לקטעים</button><button class="btn" id="psPlain">הדבקה כטקסט רגיל</button></div>`);
  $('#psPlain').onclick = () => closeSheet(false, () => {
    if (target) { target.focus(); if (range) { sel.removeAllRanges(); sel.addRange(range); } }
    plain();
  });
  $('#psSplit').onclick = () => importPreview(text, segs => {
    flushSave(); pushHistory();
    if (isEmpty) curShow.segments.splice(i, 1, ...segs); else curShow.segments.splice(i + 1, 0, ...segs);
    const first = isEmpty ? i : i + 1;
    saveData(curShow); lastSaved = snap();
    closeSheet(false, () => { renderShow(); layoutReader(); jumpTo(first, false); toast(`נוספו ${segs.length} קטעים`); });
  });
});
content.addEventListener('focusin', e => {
  const sec = e.target.closest && e.target.closest('.seg'); if (!sec) return;
  const i = [...secs()].indexOf(sec); if (i >= 0) markCurrent(i);
});
function placeCaret(el, atStart) {
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(!!atStart);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
function caretSection() {
  const s = getSelection(); if (!s.rangeCount) return null;
  const n = s.getRangeAt(0).startContainer; const el = n.nodeType === 1 ? n : n.parentElement;
  return el && el.closest ? el.closest('.seg') : null;
}

function addSegment() {
  if (playing) return;
  if (!editing) enterEdit();
  flushSave(); pushHistory();
  const i = curShow.segments.length ? currentIdx + 1 : 0;
  const seg = { id: uid(), title: 'קטע חדש', html: '<div><br></div>' };
  curShow.segments.splice(i, 0, seg); saveData(curShow); lastSaved = snap();
  renderShow(); layoutReader(); jumpTo(i, false);
  const tt = secs()[i].querySelector('.t-text'); tt.focus();
  const r = document.createRange(); r.selectNodeContents(tt); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
function deleteSegment() {
  if (!curShow.segments.length) return;
  const sec = caretSection(); const i = sec ? [...secs()].indexOf(sec) : currentIdx;
  flushSave(); pushHistory();
  const [g] = curShow.segments.splice(i, 1); saveData(curShow); lastSaved = snap();
  renderShow(); layoutReader();
  if (curShow.segments.length) jumpTo(Math.min(i, curShow.segments.length - 1), false);
  toast(`הקטע "${g.title}" נמחק`, 'ביטול', undo);
}
function mergeSegment() {
  const sec = caretSection(); const i = sec ? [...secs()].indexOf(sec) : currentIdx;
  if (i <= 0) { toast('זה הקטע הראשון, אין קטע קודם לאחד איתו'); return; }
  flushSave(); pushHistory();
  const prev = curShow.segments[i - 1], cur = curShow.segments[i];
  prev.html = (prev.html || '') + (cur.html || '');
  curShow.segments.splice(i, 1); saveData(curShow); lastSaved = snap();
  renderShow(); layoutReader(); jumpTo(i - 1, false);
  toast(`"${cur.title}" אוחד עם "${prev.title}"`, 'ביטול', undo);
}
function splitSegment() {
  const s = getSelection(); const sec = caretSection();
  if (!sec || !s.rangeCount) { toast('שימו את הסמן בטקסט, במקום שבו יתחיל הקטע החדש'); return; }
  const text = sec.querySelector('.seg-text');
  const r = s.getRangeAt(0); if (!text.contains(r.startContainer)) { toast('שימו את הסמן בתוך הטקסט'); return; }
  flushSave(); pushHistory();
  const tail = document.createRange(); tail.setStart(r.startContainer, r.startOffset); tail.setEnd(text, text.childNodes.length);
  const frag = tail.extractContents(); const box = document.createElement('div'); box.appendChild(frag);
  syncFromDom(sec);
  const i = [...secs()].indexOf(sec);
  let html = sanitize(box.innerHTML).replace(/^(<div><br><\/div>)+/, '');
  if (!html.replace(/<[^>]+>/g, '').trim()) html = '<div><br></div>';
  const seg = { id: uid(), title: 'קטע חדש', html };
  curShow.segments.splice(i + 1, 0, seg); saveData(curShow); lastSaved = snap();
  renderShow(); layoutReader(); jumpTo(i + 1, false);
  const tt = secs()[i + 1].querySelector('.t-text'); tt.focus();
  const rr = document.createRange(); rr.selectNodeContents(tt); s.removeAllRanges(); s.addRange(rr);
  toast('הקטע פוצל. תנו שם לקטע החדש');
}

/* ===================== מרקר ===================== */
let savedRange = null;
document.addEventListener('selectionchange', () => {
  const s = getSelection(); if (!s.rangeCount) return;
  const r = s.getRangeAt(0);
  if (!r.collapsed && content.contains(r.commonAncestorContainer)) savedRange = r.cloneRange();
});
function openMarker(btn) {
  const s = getSelection();
  if (s.rangeCount && !s.getRangeAt(0).collapsed && content.contains(s.getRangeAt(0).commonAncestorContainer)) savedRange = s.getRangeAt(0).cloneRange();
  if (!savedRange || savedRange.collapsed) { toast('קודם סמנו מילה או משפט בטקסט (לחיצה ארוכה על מילה)'); return; }
  closePops(); $('#markerPop').hidden = false;
}
['markerBtn', 'markerBtn2'].forEach(id => { const b = $('#' + id); b.addEventListener('pointerdown', e => e.preventDefault()); b.addEventListener('mousedown', e => e.preventDefault()); b.onclick = () => openMarker(b); });
$$('#markerPop .swatch').forEach(b => {
  b.addEventListener('pointerdown', e => e.preventDefault()); b.addEventListener('mousedown', e => e.preventDefault());
  b.onclick = () => { applyMarker(b.dataset.c); $('#markerPop').hidden = true; };
});
function applyMarker(color) {
  const r = savedRange; if (!r) return;
  flushSave();
  const before = snap();
  // פיצול צמתי טקסט בגבולות הבחירה
  let { startContainer: sc, startOffset: so, endContainer: ec, endOffset: eo } = r;
  if (ec.nodeType === 3 && eo < ec.nodeValue.length) { ec.splitText(eo); }
  if (sc.nodeType === 3 && so > 0) { const nn = sc.splitText(so); if (ec === sc) { ec = nn; } sc = nn; so = 0; }
  const rng = document.createRange();
  rng.setStart(sc, so);
  if (ec.nodeType === 3) rng.setEnd(ec, ec.nodeValue.length); else rng.setEnd(ec, eo);
  const nodes = [];
  const w = document.createTreeWalker(rng.commonAncestorContainer.nodeType === 3 ? rng.commonAncestorContainer.parentNode : rng.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  let n; while ((n = w.nextNode())) {
    if (!rng.intersectsNode(n) || !n.nodeValue.length) continue;
    const txt = n.parentElement && n.parentElement.closest('.seg-text'); if (!txt) continue;
    nodes.push(n);
  }
  const touched = new Set();
  nodes.forEach(t => {
    touched.add(t.parentElement.closest('.seg'));
    let m = t.parentElement.closest('mark.hl');
    if (m) {
      // בידוד צומת הטקסט בתוך מרקר קיים
      const parent = m.parentNode;
      const kids = [...m.childNodes]; const k = kids.indexOf(t);
      if (k > 0) { const pre = m.cloneNode(false); kids.slice(0, k).forEach(c => pre.appendChild(c)); parent.insertBefore(pre, m); }
      if (k >= 0 && k < kids.length - 1) { const post = m.cloneNode(false); kids.slice(k + 1).forEach(c => post.appendChild(c)); parent.insertBefore(post, m.nextSibling); }
      if (k < 0) return; // מקונן עמוק – מדלגים
      if (color) m.dataset.c = color; else { parent.insertBefore(t, m); m.remove(); }
    } else if (color) {
      if (!t.nodeValue.trim() && !t.parentElement.closest('.seg-text').contains(t)) return;
      m = document.createElement('mark'); m.className = 'hl'; m.dataset.c = color;
      t.parentNode.insertBefore(m, t); m.appendChild(t);
    }
  });
  touched.forEach(sec => { if (sec) { mergeMarks(sec.querySelector('.seg-text')); syncFromDom(sec); } });
  if (touched.size) {
    hist.push(before); redoStack = []; updateUndo();
    saveData(curShow); lastSaved = snap();
    if (!editing) toast(color ? 'סומן במרקר' : 'המרקר הוסר', 'ביטול', () => { const now = snap(); curShow.segments = JSON.parse(before); saveData(curShow); lastSaved = before; redoStack.push(now); hist.pop(); keepPosRender(); });
  }
  getSelection().removeAllRanges(); savedRange = null;
}
function mergeMarks(root) {
  $$('mark.hl', root).forEach(m => {
    if (!m.isConnected) return;
    let nx = m.nextSibling;
    while (nx && nx.nodeType === 1 && nx.matches('mark.hl') && nx.dataset.c === m.dataset.c) {
      while (nx.firstChild) m.appendChild(nx.firstChild);
      const gone = nx; nx = nx.nextSibling; gone.remove();
    }
    if (!m.textContent) m.remove();
  });
  root.normalize();
}
function keepPosRender() {
  const i = currentIdx; const t = secs()[i]?.querySelector('.seg-text'); const rel = t ? scroller.scrollTop - yIn(t) : 0;
  renderShow(); if (secs()[i]) scroller.scrollTop = yIn(secs()[i].querySelector('.seg-text')) + rel;
}

/* ===================== כפתורים ===================== */
$('#playBtn').onclick = togglePlay;
$('#fasterBtn').onclick = () => setSpeed((curShow.speed || settings.speed) + 1);
$('#slowerBtn').onclick = () => setSpeed((curShow.speed || settings.speed) - 1);
$('#fontBtn').onclick = () => { const p = $('#fontPop'); const o = p.hidden; closePops(); p.hidden = !o; };
$('#fontUp').onclick = () => setFont((curShow.fontSize || settings.fontSize) + 2);
$('#fontDown').onclick = () => setFont((curShow.fontSize || settings.fontSize) - 2);
$('#invertBtn').onclick = () => setTheme(settings.theme === 'dark' ? 'light' : 'dark');
$('#homeThemeBtn').onclick = () => setTheme(settings.theme === 'dark' ? 'light' : 'dark');
$('#dimBtn').onclick = () => { settings.dim = !settings.dim; saveSettings(); document.body.classList.toggle('dim-on', settings.dim); $('#dimBtn').classList.toggle('on', settings.dim); toast(settings.dim ? 'מיקוד: שלוש שורות בולטות' : 'מיקוד כבוי'); };
$('#editBtn').onclick = enterEdit;
$('#doneBtn').onclick = exitEdit;
$('#undoBtn').onclick = undo;
$('#redoBtn').onclick = redo;
['undoBtn', 'redoBtn', 'splitBtn', 'mergeBtn', 'delSegBtn'].forEach(id => $('#' + id).addEventListener('mousedown', e => e.preventDefault()));
$('#splitBtn').addEventListener('pointerdown', e => e.preventDefault());
$('#splitBtn').onclick = splitSegment;
$('#delSegBtn').onclick = deleteSegment;
$('#mergeBtn').onclick = mergeSegment;
$('#mergeBtn').addEventListener('pointerdown', e => e.preventDefault());
$('#addSegBtn').onclick = addSegment;
$('#backBtn').onclick = () => history.back();
$('#newShowBtn').onclick = newShowDialog;
$('#settingsBtn').onclick = settingsDialog;
$('#emptyPasteBtn').onclick = () => pasteIntoShow();
$('#showMenuBtn').onclick = e => openMenu(e.currentTarget, [
  ['שינוי שם המופע', () => renameShow(curShow)],
  ['הדבקת טקסט מגוגל קיפ', () => pasteIntoShow()],
  ['רשימה בצד ' + (settings.listSide === 'left' ? 'ימין' : 'שמאל'), () => { settings.listSide = settings.listSide === 'left' ? 'right' : 'left'; saveSettings(); $('#showBody').classList.toggle('list-right', settings.listSide === 'right'); }],
  ['שלט Bluetooth', () => remoteDialog()],
  ['ייצוא המופע לקובץ', () => exportData([curShow], curShow.title)],
]);
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('.pop') && !e.target.closest('#fontBtn') && !e.target.closest('#markerBtn') && !e.target.closest('#markerBtn2')) closePops();
}, true);
function closePops() { $('#fontPop').hidden = true; $('#markerPop').hidden = true; }
function setTheme(t) {
  settings.theme = t; saveSettings();
  document.body.classList.toggle('theme-dark', t === 'dark'); document.body.classList.toggle('theme-light', t === 'light');
  $('meta[name=theme-color]').content = t === 'dark' ? '#121417' : '#faf8f3';
}
function pasteIntoShow() {
  openSheet(`<h2>הדבקת טקסט מגוגל קיפ</h2><p class="hint">הטקסט יתווסף כקטעים בסוף המופע.</p>
    <textarea class="field" id="pText" placeholder="הדביקו כאן"></textarea>
    <div class="row"><button class="btn primary" id="pOk">המשך</button><button class="btn" data-close>ביטול</button></div>`);
  setTimeout(() => $('#pText').focus(), 50);
  $('#pOk').onclick = () => {
    const t = $('#pText').value; if (!t.trim()) return closeSheet();
    importPreview(t, segs => {
      pushHistory(); const start = curShow.segments.length;
      curShow.segments.push(...segs); saveData(curShow); lastSaved = snap(); closeSheet();
      renderShow(); layoutReader(); jumpTo(start, false); toast(`נוספו ${segs.length} קטעים`);
    });
  };
}

/* ===================== מקלדת ושלט Bluetooth ===================== */
let learning = null;
const keyName = e => (e.key === 'Unidentified' || !e.key) ? 'code:' + (e.code || e.keyCode) : e.key;
document.addEventListener('keydown', e => {
  const k = keyName(e);
  if (learning) { e.preventDefault(); learning(k); return; }
  if (!curShow || editing || !$('#sheet').hidden) return;
  if (e.target.matches && e.target.matches('input,textarea,[contenteditable="true"]')) return;
  const K = settings.keys;
  if (K.play.includes(k)) { e.preventDefault(); togglePlay(); }
  else if (K.next.includes(k)) { e.preventDefault(); if (playing) stop(); jumpTo(nextIdxForKey(1)); }
  else if (K.prev.includes(k)) { e.preventDefault(); if (playing) stop(); jumpTo(nextIdxForKey(-1)); }
  else if (K.faster.includes(k)) { e.preventDefault(); setSpeed((curShow.speed || settings.speed) + 1); }
  else if (K.slower.includes(k)) { e.preventDefault(); setSpeed((curShow.speed || settings.speed) - 1); }
});
function nextIdxForKey(dir) {
  if (animRaf && jumpIdx >= 0) return jumpIdx + dir;
  const i = idxAtCenter();
  if (dir < 0) { // אם אנחנו באמצע קטע – חוזרים לתחילתו
    if (scroller.scrollTop > startTarget(i) + lineH) return i;
    return i - 1;
  }
  return i + 1;
}
function remoteDialog() {
  const actions = [['play', 'פליי / עצירה'], ['next', 'קטע הבא'], ['prev', 'קטע קודם'], ['faster', 'מהר יותר'], ['slower', 'לאט יותר']];
  const fmt = k => k === ' ' ? 'רווח' : k;
  openSheet(`<h2>שלט Bluetooth / דוושה</h2>
    <p class="hint">שלט פרומפטר או דוושת דפדוף שמתחברים לטלפון כמו מקלדת עובדים מיד. אם כפתור לא מגיב, לחצו "לימוד" ואז על הכפתור בשלט.</p>
    ${actions.map(([a, n]) => `<div class="set-group"><h3>${n}</h3><div class="row" style="align-items:center;margin:0"><button class="btn small" data-learn="${a}">לימוד כפתור</button><button class="btn small" data-reset="${a}">איפוס</button></div><div class="keylist">${settings.keys[a].map(k => `<kbd>${esc(fmt(k))}</kbd>`).join(' ')}</div></div>`).join('')}
    <div class="row"><button class="btn primary" data-close>סגירה</button></div>`);
  $$('[data-learn]').forEach(b => b.onclick = () => {
    const a = b.dataset.learn; b.textContent = 'לחצו על כפתור בשלט…';
    learning = k => { learning = null; if (!settings.keys[a].includes(k)) { Object.keys(settings.keys).forEach(x => settings.keys[x] = settings.keys[x].filter(y => y !== k)); settings.keys[a].push(k); } saveSettings(); remoteDialog(); toast('הכפתור נשמר'); };
  });
  $$('[data-reset]').forEach(b => b.onclick = () => { settings.keys[b.dataset.reset] = [...DEFAULT_SETTINGS.keys[b.dataset.reset]]; saveSettings(); remoteDialog(); });
}

/* ===================== מסך תמיד דולק ===================== */
let wakeLock = null;
async function requestWakeLock() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {} }
function releaseWakeLock() { try { wakeLock && wakeLock.release(); } catch {} wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && curShow) requestWakeLock(); if (document.visibilityState === 'hidden' && playing) stop(); });

/* ===================== גיבוי וייבוא ===================== */
function exportData(shows, name) {
  const payload = JSON.stringify({ app: 'prompter', version: 1, exported: Date.now(), shows }, null, 1);
  const fname = (name || 'גיבוי-פרומפטר').replace(/[\\/:*?"<>|]/g, '') + '.json';
  const file = new File([payload], fname, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: fname }).catch(() => {});
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = fname; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
}
function importFile() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json,text/plain,*/*';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const txt = await f.text();
      let obj = null; try { obj = JSON.parse(txt); } catch {}
      if (!obj || !Array.isArray(obj.shows)) {
        // קובץ טקסט רגיל – יוצרים ממנו מופע
        const show = { id: uid(), title: f.name.replace(/\.[^.]+$/, ''), segments: [], created: Date.now(), speed: settings.speed, fontSize: settings.fontSize };
        importPreview(txt, segs => { show.segments = segs; data.shows.push(show); saveData(show); closeSheet(); renderHome(); toast('המופע נוסף'); });
        return;
      }
      let added = 0, replaced = 0;
      obj.shows.forEach(s => {
        s.segments = (s.segments || []).map(g => ({ id: g.id || uid(), title: String(g.title || ''), html: sanitize(g.html || '') }));
        const i = data.shows.findIndex(x => x.id === s.id);
        if (i >= 0) { data.shows[i] = s; replaced++; } else { data.shows.push(s); added++; }
        delete data.deleted[s.id];
      });
      saveData(); closeSheet(); renderHome();
      toast(`יובאו ${added + replaced} מופעים`);
    } catch (e) { toast('לא הצלחתי לקרוא את הקובץ'); }
  };
  inp.click();
}

function settingsDialog() {
  openSheet(`<h2>הגדרות וגיבוי</h2>
    <div class="set-group"><h3>צבעים</h3><div class="seg-choice" id="sTheme"><button data-v="dark">לבן על שחור</button><button data-v="light">שחור על לבן</button></div></div>
    <div class="set-group"><h3>מיקום רשימת הקטעים</h3><div class="seg-choice" id="sSide"><button data-v="left">משמאל</button><button data-v="right">מימין</button></div></div>
    <div class="set-group"><h3>גוגל דרייב</h3><div id="driveBox"></div></div>
    <div class="set-group"><h3>גיבוי לקובץ</h3><p class="hint">שמירת כל המופעים לקובץ, למשל לשליחה בווטסאפ או לשמירה בדרייב.</p>
      <div class="row" style="margin:0"><button class="btn" id="sExport">ייצוא כל המופעים</button><button class="btn" id="sImport">ייבוא מקובץ</button></div></div>
    <div class="set-group"><h3>שלט Bluetooth</h3><div class="row" style="margin:0"><button class="btn" id="sRemote">הגדרת כפתורי שלט</button></div></div>
    <div class="row"><button class="btn primary" data-close>סגירה</button></div>
    <p class="hint" style="margin-top:14px;text-align:center">גרסה ${APP_VERSION} · <a href="privacy.html" target="_blank" style="color:inherit">פרטיות</a></p>`);
  const mark = () => {
    $$('#sTheme button').forEach(b => b.classList.toggle('on', b.dataset.v === settings.theme));
    $$('#sSide button').forEach(b => b.classList.toggle('on', b.dataset.v === settings.listSide));
  };
  $$('#sTheme button').forEach(b => b.onclick = () => { setTheme(b.dataset.v); mark(); });
  $$('#sSide button').forEach(b => b.onclick = () => { settings.listSide = b.dataset.v; saveSettings(); $('#showBody').classList.toggle('list-right', settings.listSide === 'right'); mark(); });
  $('#sExport').onclick = () => exportData(data.shows, 'גיבוי-פרומפטר-' + new Date().toISOString().slice(0, 10));
  $('#sImport').onclick = importFile;
  $('#sRemote').onclick = remoteDialog;
  mark();
  if (typeof DriveSync !== 'undefined') DriveSync.renderSettings($('#driveBox'));
  else $('#driveBox').innerHTML = '<p class="hint">סנכרון אוטומטי לגוגל דרייב יופעל בקרוב.</p>';
}

/* ===================== חלונות, תפריטים, הודעות ===================== */
function openSheet(html) {
  const sh = $('#sheet');
  if (sh.hidden) history.pushState({ v: curShow ? 'show' : 'home', sheet: 1, id: curShow?.id }, '');
  $('#sheetBody').innerHTML = html; sh.hidden = false;
  $$('[data-close]', sh).forEach(b => b.onclick = () => closeSheet());
}
let afterPop = null;
function closeSheet(fromPop, then) {
  learning = null;
  if ($('#sheet').hidden) { then && then(); return; }
  $('#sheet').hidden = true; $('#sheetBody').innerHTML = '';
  if (!fromPop && history.state && history.state.sheet) { afterPop = then || null; history.back(); }
  else then && then();
}
function confirmSheet(title, text, okLabel, onOk) {
  openSheet(`<h2>${esc(title)}</h2><p class="hint">${esc(text)}</p><div class="row"><button class="btn primary danger" id="cOk">${esc(okLabel)}</button><button class="btn" data-close>ביטול</button></div>`);
  $('#cOk').onclick = () => { closeSheet(); onOk(); };
}
function openMenu(anchor, items) {
  const m = $('#menu'); m.innerHTML = ''; m.hidden = false;
  const card = document.createElement('div'); card.className = 'menu-card';
  items.forEach(([label, fn, cls]) => { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = () => { closeMenu(); fn(); }; card.appendChild(b); });
  m.appendChild(card);
  const r = anchor.getBoundingClientRect();
  const cw = card.offsetWidth, ch = card.offsetHeight;
  let left = r.right - cw; if (left < 8) left = 8; if (left + cw > innerWidth - 8) left = innerWidth - cw - 8;
  let top = r.bottom + 4; if (top + ch > innerHeight - 8) top = Math.max(8, r.top - ch - 4);
  card.style.left = left + 'px'; card.style.top = top + 'px';
  m.onclick = e => { if (e.target === m) closeMenu(); };
}
function closeMenu() { $('#menu').hidden = true; $('#menu').innerHTML = ''; }
let toastTimer = 0;
function toast(text, actionLabel, action) {
  const t = $('#toast'); $('#toastText').textContent = text;
  const b = $('#toastAction'); b.hidden = !actionLabel;
  if (actionLabel) { b.textContent = actionLabel; b.onclick = () => { t.hidden = true; action(); }; }
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, actionLabel ? 5000 : 2400);
}

/* ===================== ממשק לסנכרון ===================== */
window.App = {
  getData: () => data,
  canSync: () => !playing && !editing,
  onHome: f => homeListeners.add(f),
  onChange: f => listeners.add(f),
  toast: (...a) => toast(...a),
  replaceData(m) {
    let reopen = null;
    if (curShow) {
      const i = m.shows.findIndex(s => s.id === curShow.id);
      if (i >= 0 && m.shows[i] !== curShow) {
        if (!editing && !playing && (m.shows[i].updated || 0) > (curShow.updated || 0)) reopen = m.shows[i]; // עדכון ממכשיר אחר
        else m.shows[i] = curShow; // לא מחליפים מופע באמצע עבודה
      }
    }
    if (curShow && editing) flushSave();
    data.shows = m.shows; data.deleted = m.deleted;
    try { localStorage.setItem(DATA_KEY, JSON.stringify(data)); } catch {}
    if (!curShow) renderHome();
    else if (reopen) {
      const a = getAnchor(); curShow = reopen;
      renderShow(); layoutReader(); if (a) { restoreAnchor(a); markCurrent(idxAtCenter(), true); }
      $('#showTitle').textContent = curShow.title;
    }
  },
};

/* ===================== אתחול ===================== */
setTheme(settings.theme);
renderHome();
history.replaceState({ v: 'home' }, '');
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(r => { r.update().catch(() => {}); }).catch(() => {});
  // גרסה חדשה הותקנה – טוענים מחדש פעם אחת, רק כשלא באמצע הופעה
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (curShow || editing) { toast('יש גרסה חדשה. היא תיטען בפתיחה הבאה'); return; }
    location.reload();
  });
}
window.addEventListener('resize', () => { if (curShow) layoutReader(); });
