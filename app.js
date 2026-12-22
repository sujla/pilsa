/* 필사 — iPad 성경 필사 웹앱. 서버 없이 이 기기(IndexedDB)에만 저장합니다. */
'use strict';

/* ================= 기본 데이터 ================= */
const BIBLE = { books: [] };
const ABBR = ['창','출','레','민','신','수','삿','룻','삼상','삼하','왕상','왕하','대상','대하','스','느','에','욥','시','잠','전','아','사','렘','애','겔','단','호','욜','암','옵','욘','미','나','합','습','학','슥','말',
  '마','막','눅','요','행','롬','고전','고후','갈','엡','빌','골','살전','살후','딤전','딤후','딛','몬','히','약','벧전','벧후','요일','요이','요삼','유','계'];
const OT_CH = 929, NT_CH = 260;
const LOOSE = /[\s.,!?;:'"()\[\]「」『』·\-]/;

const DEFAULT_STATE = () => ({
  v: 1,
  settings: { font: 'serif', size: 32, lh: 1.55, autoNext: true },
  last: { b: 0, c: 1 },
  ch: {},        // "b:c" → { r: 완료한 회차 수, v: 현재 절, d: 쓰던 글자, at }
  daily: {},     // "YYYY-MM-DD" → 그날 쓴 절 수
  mem: [],       // { k: "b:c:v", at, st: 'learning'|'done', stage, n, last }
  memos: {},     // "b:c:v" → { t, at }
  total: 0,
  lastBackup: null,
  started: null
});
let S = DEFAULT_STATE();

/* ================= 저장소 (IndexedDB) ================= */
let db = null;
function reqP(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function txDone(tx) { return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); }
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('pilsa', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('meta'); d.createObjectStore('entries'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function metaGet(k) { return reqP(db.transaction('meta').objectStore('meta').get(k)); }
async function metaPut(k, v) { const tx = db.transaction('meta', 'readwrite'); tx.objectStore('meta').put(v, k); return txDone(tx); }
async function entryPut(key, val) { const tx = db.transaction('entries', 'readwrite'); tx.objectStore('entries').put(val, key); return txDone(tx); }
async function entriesFor(b, c, r) {
  const store = db.transaction('entries').objectStore('entries');
  const range = IDBKeyRange.bound(`${b}:${c}:${r}:`, `${b}:${c}:${r}:\uffff`);
  const [keys, vals] = await Promise.all([reqP(store.getAllKeys(range)), reqP(store.getAll(range))]);
  const out = {};
  keys.forEach((k, i) => { out[+k.split(':')[3]] = vals[i]; });
  return out;
}
async function allEntries() {
  const store = db.transaction('entries').objectStore('entries');
  const [keys, vals] = await Promise.all([reqP(store.getAllKeys()), reqP(store.getAll())]);
  return keys.map((k, i) => [k, vals[i]]);
}
let saveTimer = null;
function save(now) {
  clearTimeout(saveTimer);
  const run = () => metaPut('state', S).catch(() => toast('저장하지 못했어요. 저장 공간을 확인해 주세요.'));
  if (now) return run();
  saveTimer = setTimeout(run, 250);
}
window.addEventListener('pagehide', () => { if (saveTimer) { clearTimeout(saveTimer); metaPut('state', S); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && saveTimer) { clearTimeout(saveTimer); metaPut('state', S); } });

/* ================= 유틸 ================= */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const fmtNum = (n) => n.toLocaleString('ko-KR');
const book = (b) => BIBLE.books[b];
const unit = (b) => (book(b).c === 'PSA' ? '편' : '장');
const chName = (b, c) => `${book(b).n} ${c}${unit(b)}`;
const verseText = (b, c, v) => book(b).ch[c - 1][v - 1];
const nVerses = (b, c) => book(b).ch[c - 1].length;
const refName = (k) => { const [b, c, v] = k.split(':').map(Number); return `${book(b).n} ${c}:${v}`; };
const chState = (b, c) => S.ch[`${b}:${c}`] || { r: 0, v: 1, d: '' };
// 띄어쓰기·문장부호까지 똑같아야 맞은 것으로 봄. 「」는 키보드로 치기 어려워 따옴표로 써도 됨
const same = (d, t) => d === t || ((t === '「' || t === '」') && /["'“”‘’]/.test(d || ''));
const matches = (draft, target) => draft.length === target.length && [...draft].every((ch, i) => same(ch, target[i]));
const icons = {
  back: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/></svg>',
  pen: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16z"/><path d="M13 7l4 4"/></svg>',
  star: (on) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="${on ? '#E0A93A' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4l2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z"/></svg>`,
  search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  flame: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C2622D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 1.5 1 3 2 3 4"/></svg>',
  phone: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#F2C46D" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0;margin-top:2px"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M10 18h4"/></svg>'
};
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
function applyTypeVars() {
  const r = document.documentElement.style;
  r.setProperty('--type-size', S.settings.size + 'px');
  r.setProperty('--type-lh', S.settings.lh);
  r.setProperty('--type-font', S.settings.font === 'serif' ? 'var(--serif)' : 'var(--sans)');
}

/* ================= 통계 ================= */
function streak() {
  let n = 0; const d = new Date();
  if (!S.daily[dayKey(d)]) d.setDate(d.getDate() - 1);
  while (S.daily[dayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function completedChapters(filter) {
  let n = 0;
  for (const k in S.ch) { if (S.ch[k].r > 0 && (!filter || filter(+k.split(':')[0]))) n++; }
  return n;
}
function monthDays() {
  const pre = dayKey().slice(0, 7); let n = 0;
  for (const k in S.daily) if (k.startsWith(pre) && S.daily[k] > 0) n++;
  return n;
}

/* ================= 라우터 ================= */
const app = () => $('#app');
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
window.addEventListener('hashchange', render);
let cleanup = null;
// 필사·노트 화면끼리는 방문 기록을 쌓지 않고 바꿔치기함. 그래서 진입했던 화면이 항상 기록의 바로 한 칸 앞에 있음
const isWriting = (r) => r === 'type' || r === 'note';
let entered = false; // 이번 실행에서 다른 화면을 거쳐 필사로 들어왔는지
function swap(hash) { location.replace(hash); }
function leaveWriting() {
  if (entered) return history.back();
  // 필사 화면에서 새로고침했거나 주소로 바로 연 경우
  swap(sessionStorage.getItem('pilsa-from') || '#/home');
}
function render() {
  if (cleanup) { cleanup(); cleanup = null; }
  const parts = (location.hash || '#/home').slice(2).split('/');
  const [r, a, b2, c2] = parts;
  window.scrollTo(0, 0);
  if (!isWriting(r)) {
    // 책 번호 없는 '#/books'는 마지막 필사 위치에 따라 내용이 바뀌므로, 지금 보는 책을 주소에 남김
    if (r === 'books' && a === undefined) history.replaceState(null, '', `#/books/${S.last.b}`);
    entered = true;
    sessionStorage.setItem('pilsa-from', location.hash || '#/home');
  }
  if (r === 'books') return renderBooks(a !== undefined ? +a : S.last.b);
  if (r === 'type') return renderType(+a, +b2);
  if (r === 'note') return renderNote(+a, +b2, +c2, parts[4] === 'done');
  if (r === 'mem') return a === 'practice' ? renderPractice(b2, +c2) : renderMem(a);
  if (r === 'settings') return renderSettings();
  return renderHome();
}
function tabbar(on) {
  const t = [['home', '홈'], ['books', '성경'], ['mem', '암송'], ['settings', '설정']];
  return `<nav class="tabbar" aria-label="주요 탭">${t.map(([k, l]) => `<a href="#/${k}" class="${on === k ? 'on' : ''}" ${on === k ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
}
function bindClicks(root, actions) {
  const h = (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || !root.contains(el)) return;
    const fn = actions[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el.dataset, el, e); }
  };
  root.addEventListener('click', h);
  return () => root.removeEventListener('click', h);
}

/* ================= 홈 ================= */
let calView = 'month';
function renderHome() {
  const now = new Date();
  const { b, c } = S.last;
  const st = chState(b, c);
  const total = nVerses(b, c);
  const v = Math.min(st.v, total);
  const pct = ((v - 1) / total) * 100;
  const fresh = !S.started;
  const learning = S.mem.filter((m) => m.st === 'learning');
  const todayMem = learning[0] || S.mem[0];
  const s = streak();

  app().innerHTML = `
  <div class="page">
    <div class="home-head">
      <div>
        <div class="date">${now.getMonth() + 1}월 ${now.getDate()}일 ${DOW[now.getDay()]}요일</div>
        <h1>오늘도 한 절씩, 천천히</h1>
      </div>
      ${s ? `<div class="streak">${icons.flame}<b style="color:var(--ink)">${s}일</b> 연속 필사 중</div>` : ''}
    </div>
    <div class="home-grid">
      <section class="hero">
        <div>
          <h2>${esc(chName(b, c))} ${v}절</h2>
          <p>${esc(verseText(b, c, v))}</p>
        </div>
        <div class="row">
          <div style="flex:1">
            <div class="meta"><span>${c}${unit(b)} 진행률</span><span>${v - 1} / ${total}절</span></div>
            <div class="track"><i style="width:${pct}%"></i></div>
          </div>
          <a class="btn gold" href="#/type/${b}/${c}">${fresh ? '필사 시작' : '이어쓰기'} →</a>
        </div>
      </section>
      <section class="card cal" id="cal"></section>
      <section class="card">
        <h2>성경 전체 진행률</h2>
        <div style="margin-top:14px">
          <div class="prog-row"><div class="lab"><span>구약 ${OT_CH}장</span><span>${completedChapters((x) => x < 39)}장 · ${(completedChapters((x) => x < 39) / OT_CH * 100).toFixed(1)}%</span></div><div class="bar"><i style="width:${completedChapters((x) => x < 39) / OT_CH * 100}%"></i></div></div>
          <div class="prog-row"><div class="lab"><span>신약 ${NT_CH}장</span><span>${completedChapters((x) => x >= 39)}장 · ${(completedChapters((x) => x >= 39) / NT_CH * 100).toFixed(1)}%</span></div><div class="bar"><i style="width:${completedChapters((x) => x >= 39) / NT_CH * 100}%"></i></div></div>
        </div>
        <a class="btn" style="width:100%;margin-top:24px" href="#/books">다른 장 고르기</a>
      </section>
      <section class="card mem-card flex-col">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <h2>오늘의 암송</h2>
          ${S.mem.length ? `<a href="#/mem" style="font-size:13px;min-height:32px;display:flex;align-items:center">${S.mem.length}개 모두 보기 ›</a>` : ''}
        </div>
        ${todayMem ? `
          <div style="display:flex;align-items:center;gap:8px"><span class="ref">${esc(refName(todayMem.k))}</span><span class="pill ${todayMem.st === 'done' ? 'done' : ''}">${todayMem.st === 'done' ? '외움' : `외우는 중 · ${Math.min(todayMem.stage + 1, 3)}단계`}</span></div>
          <p>${esc(verseText(...todayMem.k.split(':').map(Number)))}</p>
          <a class="btn primary push" href="#/mem/${todayMem.k}">암송 연습</a>`
        : `<p class="empty-note" style="font-family:var(--sans);font-weight:400">필사하다가 진한 절 옆의 ☆를 누르면 외우고 싶은 구절이 여기에 나와요.</p>`}
      </section>
      <section class="card">
        <h2>나의 필사</h2>
        <div class="stats4">
          <div class="stat"><div class="k">현재 연속</div><div class="v">${s}일</div></div>
          <div class="stat"><div class="k">이번 달 필사한 날</div><div class="v">${monthDays()}일</div></div>
          <div class="stat"><div class="k">총 필사</div><div class="v">${fmtNum(S.total)}절</div></div>
          <div class="stat"><div class="k">완료한 장</div><div class="v">${completedChapters()}장</div></div>
        </div>
      </section>
    </div>
  </div>${tabbar('home')}`;
  drawCal();
  cleanup = bindClicks(app(), { cal: (d) => { calView = d.v; drawCal(); } });
}
function drawCal() {
  const el = $('#cal'); if (!el) return;
  const now = new Date(); const today = dayKey(now);
  let body;
  if (calView === 'month') {
    const y = now.getFullYear(), m = now.getMonth();
    const first = new Date(y, m, 1).getDay(); const days = new Date(y, m + 1, 0).getDate();
    let cells = DOW.map((d, i) => `<div class="dow ${i === 0 ? 'sun' : ''}">${d}</div>`).join('');
    for (let i = 0; i < first; i++) cells += '<div></div>';
    for (let d = 1; d <= days; d++) {
      const k = `${y}-${pad(m + 1)}-${pad(d)}`;
      const cls = ['d', S.daily[k] ? 'done' : '', k === today ? 'today' : '', k > today ? 'future' : ''].join(' ');
      cells += `<div class="${cls}" ${S.daily[k] ? `title="${S.daily[k]}절"` : ''}>${d}</div>`;
    }
    body = `<div class="cal-grid">${cells}</div>`;
  } else {
    const list = []; let sum = 0, cnt = 0;
    for (let i = 0; i < 7; i++) { // 이번 주 일요일 ~ 토요일
      const d = new Date(now); d.setDate(d.getDate() - now.getDay() + i);
      const k = dayKey(d); const n = S.daily[k] || 0; sum += n; if (n) cnt++;
      list.push({ d, n, isToday: k === today });
    }
    const s = streak();
    const msg = S.daily[today] ? `오늘 ${S.daily[today]}절 썼어요.` : s ? `오늘 한 절만 써도 연속 ${s + 1}일이 돼요.` : '오늘 한 절부터 시작해 볼까요?';
    const a = list[0].d, z = list[6].d;
    body = `<div class="week">${list.map((x) => `
      <div class="w ${x.isToday ? 'isToday' : ''}"><span>${x.isToday ? '오늘' : DOW[x.d.getDay()]}</span>
      <span class="c ${x.n ? 'done' : x.isToday ? 'today' : 'empty'}">${x.d.getDate()}</span>
      <span style="font-size:11px">${x.n ? x.n + '절' : '—'}</span></div>`).join('')}</div>
      <div class="week-sum">${a.getMonth() + 1}월 ${a.getDate()}일 – ${z.getMonth() + 1 === a.getMonth() + 1 ? '' : z.getMonth() + 1 + '월 '}${z.getDate()}일 · <b style="color:var(--ink)">${cnt}일 필사, ${sum}절</b><br>${msg}</div>`;
  }
  el.innerHTML = `
    <div class="cal-head">
      <h2>${calView === 'month' ? `${now.getFullYear()}년 ${now.getMonth() + 1}월` : '이번 주'}</h2>
      <div class="seg" role="group" aria-label="달력 보기">
        <button class="${calView === 'week' ? 'on' : ''}" aria-pressed="${calView === 'week'}" data-act="cal" data-v="week">Weekly</button>
        <button class="${calView === 'month' ? 'on' : ''}" aria-pressed="${calView === 'month'}" data-act="cal" data-v="month">Monthly</button>
      </div>
    </div>${body}`;
}

/* ================= 성경 목차 ================= */
let booksTest = null;
function ringSvg(r, pct) {
  const o = (x) => (x ? 1 : 0);
  const dash = r ? '100 0' : pct > 0 ? `${Math.max(pct, 3)} 100` : '0 100';
  return `<svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
    <circle cx="28" cy="28" r="25" fill="none" stroke="#F0EDE6" stroke-width="5" stroke-opacity="${o(!r && pct > 0)}"/>
    <circle cx="28" cy="28" r="25" fill="none" stroke="#42F991" stroke-width="5" stroke-linecap="round" pathLength="100" stroke-dasharray="${dash}" stroke-opacity="${o(r || pct > 0)}" transform="rotate(-90 28 28)"/>
    <circle cx="28" cy="28" r="20" fill="none" stroke="#6D50FF" stroke-width="5" stroke-opacity="${o(r >= 2)}"/>
    <circle cx="28" cy="28" r="15" fill="none" stroke="#FF6161" stroke-width="5" stroke-opacity="${o(r >= 3)}"/>
  </svg>`;
}
function renderBooks(b) {
  if (!(b >= 0 && b < 66)) b = 0;
  booksTest = book(b).t; // 보고 있는 책에 맞춰 구약/신약 목록을 맞춤
  const bk = book(b);
  const list = BIBLE.books.map((x, i) => ({ x, i })).filter((o) => o.x.t === booksTest);
  let done = 0, prog = 0, progCh = 0;
  const chs = bk.ch.map((vs, i) => {
    const c = i + 1; const st = chState(b, c);
    const pct = st.v > 1 || st.d ? ((st.v - 1) / vs.length) * 100 : 0;
    if (st.r) done++;
    if (pct > 0) { prog++; if (!progCh) progCh = c; }
    const lab = `${c}${unit(b)} ${st.r ? '완료' + (st.r > 1 ? ' · ' + st.r + '회차' : '') : ''}${pct > 0 ? ' 진행 중 ' + Math.round(pct) + '%' : ''}${!st.r && !pct ? ' 시작 전' : ''}`;
    return `<button class="ch ${st.r || pct > 0 ? 'has' : ''}" data-act="ch" data-c="${c}" aria-label="${lab}">${st.r || pct > 0 ? ringSvg(st.r, pct) : ''}<span>${c}</span></button>`;
  }).join('');
  app().innerHTML = `
  <div class="books">
    <aside>
      <a href="#/home" class="icon-btn back" aria-label="홈">${icons.back}</a>
      <div class="seg" role="group" aria-label="구약 신약">
        <button class="${booksTest === 'o' ? 'on' : ''}" data-act="test" data-t="o">구약 39권</button>
        <button class="${booksTest === 'n' ? 'on' : ''}" data-act="test" data-t="n">신약 27권</button>
      </div>
      <form class="search" id="sform" role="search">${icons.search}
        <input id="sq" placeholder="책 이름 또는 '요 3:16'" aria-label="성경 검색" autocomplete="off" autocorrect="off" spellcheck="false">
      </form>
      <div class="book-list">${list.map(({ x, i }) => {
        const d = x.ch.reduce((a, _, ci) => a + (chState(i, ci + 1).r ? 1 : 0), 0);
        return `<button class="${i === b ? 'on' : ''}" data-act="book" data-b="${i}"><span class="nm">${esc(x.n)}</span><span class="ct">${d}/${x.ch.length}</span><span class="mini"><i style="width:${d / x.ch.length * 100}%"></i></span></button>`;
      }).join('')}</div>
    </aside>
    <main>
      <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:16px">
        <div><h1>${esc(bk.n)}</h1><div class="sub">완료 ${done}${unit(b)} · 진행 중 ${prog}${unit(b)}</div></div>
        ${progCh ? `<a class="btn primary" style="min-height:48px;font-size:15px;font-weight:700" href="#/type/${b}/${progCh}">${progCh}${unit(b)} 이어쓰기 →</a>` : ''}
      </div>
      <div class="card" style="border-radius:20px;padding:28px"><div class="ch-grid">${chs}</div></div>
    </main>
  </div>${tabbar('books')}`;
  const on = $('.book-list .on'), bl = $('.book-list'); if (on && bl) bl.scrollTop = on.offsetTop - bl.offsetTop - bl.clientHeight / 2 + on.offsetHeight / 2;
  $('#sform').addEventListener('submit', (e) => { e.preventDefault(); searchGo($('#sq').value); });
  cleanup = bindClicks(app(), {
    test: (d) => { booksTest = d.t; const first = BIBLE.books.findIndex((x) => x.t === d.t); go(`#/books/${b < 39 === (d.t === 'o') ? b : first}`); },
    book: (d) => go(`#/books/${d.b}`),
    ch: (d) => go(`#/type/${b}/${d.c}`)
  });
}
function findBook(q) {
  q = q.replace(/\s/g, '');
  let i = ABBR.indexOf(q); if (i >= 0) return i;
  i = BIBLE.books.findIndex((x) => x.n === q); if (i >= 0) return i;
  i = BIBLE.books.findIndex((x) => x.n.startsWith(q)); return i;
}
function searchGo(q) {
  q = q.trim(); if (!q) return;
  const m = q.match(/^(.+?)\s*(\d+)(?:\s*[:장편]\s*(\d+))?/);
  const name = m ? m[1] : q;
  const b = findBook(name);
  if (b < 0) return toast('그런 책을 찾지 못했어요');
  if (!m) { booksTest = book(b).t; return go(`#/books/${b}`); }
  const c = Math.min(+m[2], book(b).ch.length);
  go(`#/type/${b}/${c}`);
}

/* ================= 필사 화면 ================= */
// 이모지는 필사·암송 입력에 들어오지 못하게 함 (메모 입력창은 그대로 허용)
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u{E0020}-\u{E007F}\u200D\u20E3\uFE0F]/u;
const EMOJI_G = new RegExp(EMOJI.source, 'gu');
const stripEmoji = (s) => s.replace(EMOJI_G, '');
function blockEmoji(el) {
  el.addEventListener('beforeinput', (e) => { if (e.data && EMOJI.test(e.data)) e.preventDefault(); });
  // beforeinput으로 막지 못한 경우(붙여넣기 등)에는 들어온 뒤에 지움
  el.addEventListener('input', () => { if (EMOJI.test(el.value)) el.value = stripEmoji(el.value); });
}
// 앞으로 8글자가 몇 개나 맞는지 (d는 쓴 글, t는 본문)
function ahead(d, i, end, t, j) {
  let hit = 0;
  for (let n = 0; n < 8 && i + n < end && j + n < t.length; n++) if (same(d[i + n], t[j + n])) hit++;
  return hit;
}
// 글자를 빠뜨리거나 더 써서 뒤가 통째로 밀렸을 때 다시 맞물리는 자리를 찾음. (띄어쓰기·부호만 틀린 경우는 slipped에서 먼저 걸러짐)
// 양수 k: 본문 k글자가 빠짐, 음수: 쓴 글자가 군더더기, 'back' k: 커서 앞에서 본문을 k글자 더 셈
function resync(d, i, end, t, j, atCaret, pending) {
  const base = ahead(d, i, end, t, j);
  const left = Math.min(8, end - i);
  let best = { k: 0, back: 0 }, top = base;
  const see = (di, tj, r) => {
    if (di >= end || !same(d[di], t[tj])) return; // 다시 맞물리는 첫 글자는 꼭 맞아야 함
    const hit = ahead(d, di, end, t, tj);
    if (hit > top && (hit >= base + 2 || (atCaret && hit === left))) { top = hit; best = r; }
  };
  const max = atCaret ? t.length - j : 12;
  for (let k = 1; k <= max; k++) {
    if (!pending) see(i, j + k, { k, back: 0 });
    if (atCaret && k <= 3 && j - k >= 0) see(i, j - k, { k: 0, back: k });
    if (k <= 12) see(i + k, j, { k: -k, back: 0 });
  }
  return best;
}
// 띄어쓰기·부호를 빠뜨리거나 더 써서 뒤가 밀렸는지. 이때는 자리를 다시 맞추지 않고 뒤를 모두 틀린 것으로 보여 줌
function slipped(d, i, t, j) {
  const base = ahead(d, i, d.length, t, j);
  for (let k = 1; j + k < t.length && LOOSE.test(t[j + k - 1]); k++) if (ahead(d, i, d.length, t, j + k) > base) return true;
  for (let k = 1; i + k < d.length && LOOSE.test(d[i + k - 1]); k++) if (ahead(d, i + k, d.length, t, j) > base) return true;
  return false;
}
// 쓴 글을 본문과 비교해 그림. 커서 바로 앞 글자는 아직 쓰는 중으로 보고 오타로 표시하지 않음.
// (iPad에서는 한글 조합 이벤트가 빠질 수 있어 조합 상태에 기대지 않음)
// caret: 커서 위치(없으면 맨 끝, -1이면 커서 없음) / from: 선택 시작 / judgeAll: 쓰는 중인 글자까지 모두 판정
// sync: false면 빠진 글자를 찾아 보여주지 않음 (가리고 쓰는 암송용)
function compareRender(draft, target, { caret = draft.length, from = caret, judgeAll = false, sync = true } = {}) {
  const n = draft.length;
  const pend = judgeAll ? -1 : (caret < 0 ? n : caret) - 1;
  let i = 0, j = 0, html = '', mark = '', run = '', runCls = '', slip = false;
  const flush = () => { if (run) html += `<span class="${runCls}">${run}</span>`; run = ''; };
  const open = (cls, at) => {
    const s = `<span class="${cls}${mark}${at >= from && at < caret ? ' sel' : ''}"${at === undefined ? '' : ` data-i="${at}"`}>`;
    mark = ''; return s;
  };
  const put = (cls, ch, at) => {
    const c = esc(ch);
    if (caret < 0) { if (cls !== runCls) { flush(); runCls = cls; } run += c; return; } // 커서 없는 줄은 묶어서 가볍게
    html += `${open(cls, at)}${c}</span>`;
  };
  // 틀린 글자. 본문 글자를 투명하게 깔아 자리를 지키고 그 위에 쓴 글자를 얹어, 폭이 달라도 뒤의 가이드가 움직이지 않음
  const putBad = (dc, tc, at) => {
    flush();
    if (tc === undefined) { html += `${open('bad over', at)}${dc === ' ' ? '&#160;' : esc(dc)}</span>`; return; }
    const cls = LOOSE.test(tc) && !LOOSE.test(dc) ? 'bad cell tight' : 'bad cell';
    html += `${open(cls, at)}${esc(tc)}${dc === ' ' ? '' : `<i>${esc(dc)}</i>`}</span>`;
  };
  // 글 중간의 커서는 바로 뒤 글자의 왼쪽에 그림(at). 따로 요소를 넣으면 줄이 바뀌는 자리에서 윗줄 끝에 남음
  let marked = false;
  while (i < n) {
    if (i === caret && !marked) { mark = ' at'; marked = true; }
    const dc = draft[i], tc = target[j];
    // 밀렸다가 뒤에서 다시 제자리로 돌아오면(3글자 이상 이어서 맞으면) 거기서부터는 맞은 것으로 봄
    if (slip && same(dc, tc)) { const m = Math.min(8, n - i); if (m >= 3 && ahead(draft, i, n, target, j) === m) slip = false; }
    if (!slip && same(dc, tc)) { put('ok', dc, i); i++; j++; continue; }
    if (!slip && tc !== undefined) slip = slipped(draft, i, target, j);
    if (slip) { putBad(dc, tc, i); i++; j++; continue; }
    const r = sync ? resync(draft, i, i < caret ? caret : n, target, j, i === caret, i === pend) : { k: 0, back: 0 };
    if (r.back) { j -= r.back; continue; }
    if (r.k > 0) { put(i === caret ? 'hole' : 'miss', target.slice(j, j + r.k)); j += r.k; continue; }
    // 띄어쓰기·부호 자리에 글자를 썼거나 그 반대면 조합이 끝나지 않았어도 틀린 것
    const sure = tc === undefined || LOOSE.test(dc) || LOOSE.test(tc);
    if (i === pend && !sure) put('comp', dc, i);
    else putBad(dc, r.k < 0 ? undefined : tc, i);
    i++; if (r.k === 0) j++;
  }
  flush();
  if (caret === n) html += '<span class="caret"></span>';
  if (j < target.length) html += `<span class="rest">${esc(target.slice(j))}</span>`;
  return { html };
}
// 필사 화면 상태. st.v는 앞으로 써 나갈 절, T.v는 지금 커서가 있는 절(지난 절을 고칠 때는 st.v보다 작음)
let T = null;
async function renderType(b, c) {
  if (!(b >= 0 && b < 66) || !(c >= 1 && c <= book(b).ch.length)) return go('#/books');
  const key = `${b}:${c}`;
  const st = S.ch[key] || (S.ch[key] = { r: 0, v: 1, d: '' });
  if (st.v > nVerses(b, c)) st.v = nVerses(b, c);
  S.last = { b, c }; save();
  const past = await entriesFor(b, c, st.r + 1);
  T = { b, c, key, st, past, v: st.v, composing: false, judgeAll: false, dirty: false, goalX: null, pop: null };
  applyTypeVars();
  app().innerHTML = `
  <div class="type">
    <header class="tbar">
      <h1>${esc(chName(b, c))}</h1>
      <button class="icon-btn back" data-act="back" aria-label="뒤로">${icons.back}</button>
      <div class="r">
        <button class="icon-btn" id="memoBtn" data-act="memo" aria-label="묵상 메모 (⌘M)">${icons.pen}</button>
        <button class="icon-btn aa" id="aaBtn" data-act="aa" aria-label="글꼴과 보기 설정">Aa</button>
      </div>
    </header>
    <section class="tguide" id="tguide" aria-label="지금 쓸 절"></section>
    <main class="tscroll" id="tscroll" aria-label="내가 쓴 필사"><div class="tcol" id="tcol"></div></main>
    <div class="tfade"></div>
    <button class="tap-hint" id="tapHint" data-act="focus" hidden>화면을 탭하면 이어서 쓸 수 있어요</button>
    <textarea id="ime" wrap="off" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="필사 입력"></textarea>
    <div id="popHost"></div>
  </div>`;
  const ime = $('#ime');
  blockEmoji(ime);
  ime.value = stripEmoji(st.d || ''); // 쓰던 글자를 먼저 넣고 그려야 화면에 바로 보임
  drawType(true);
  const onInput = () => {
    let val = ime.value; T.judgeAll = false; T.goalX = null;
    if (val.includes('\n')) { val = val.replace(/\n/g, ''); ime.value = val; setDraft(val); return submitVerse(); }
    S.started = S.started || Date.now(); setDraft(val);
    drawCur(); snapToCurrent();
    maybeAuto();
  };
  const onKey = (e) => {
    if (!T || T.pop) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 'd' || e.key === 'D' || e.key === 'ㅇ')) { e.preventDefault(); toggleMem(); return; }
    if (mod && (e.key === 'm' || e.key === 'M' || e.key === 'ㅡ')) { e.preventDefault(); openMemo(); return; }
    if (e.key === 'Escape') { e.preventDefault(); ime.blur(); return; }
    if (!mod && !e.altKey && navKey(e)) { e.preventDefault(); return; }
    if (e.key === 'Enter') {
      if (e.isComposing || e.keyCode === 229) return; // 조합 중 Enter는 input에서 처리
      e.preventDefault(); submitVerse();
    }
  };
  const onFocus = () => { $('#tapHint').hidden = true; navigator.storage && navigator.storage.persist && navigator.storage.persist(); };
  const onBlur = () => { setTimeout(() => { const h = $('#tapHint'); if (T && h && document.activeElement !== ime && !T.pop) h.hidden = false; }, 120); };
  ime.addEventListener('compositionstart', () => { T.composing = true; });
  ime.addEventListener('compositionend', () => { T.composing = false; setTimeout(() => { drawCur(); maybeAuto(); }, 0); });
  ime.addEventListener('input', onInput);
  ime.addEventListener('keydown', onKey);
  ime.addEventListener('focus', onFocus);
  ime.addEventListener('blur', onBlur);
  const docKey = (e) => {
    if (!T || document.activeElement === ime || T.pop) return;
    if (e.key === 'Escape') return;
    if (e.metaKey || e.ctrlKey || e.altKey) { onKey(e); return; }
    if (e.key.length === 1 || e.key === 'Enter') { ime.focus(); }
  };
  document.addEventListener('keydown', docKey);
  // ⌘←, 길게 눌러 선택 등 브라우저가 커서를 옮긴 경우에도 커서를 다시 그림
  const onSel = () => { if (T && document.activeElement === ime && (ime.selectionEnd !== T.pos || ime.selectionStart !== T.from)) drawCur(); };
  document.addEventListener('selectionchange', onSel);
  const tap = (e) => {
    if (e.target.closest('button,a,.pop')) return;
    const row = e.target.closest('#tcol .vrow'), p = row && $('p', row), v = row ? +row.dataset.v : 0;
    if (!p || v > T.st.v) return focusIme();
    if (e.target.closest('.rest')) return moveTo(v, 'end');
    moveTo(v, { x: e.clientX, line: lineOf(e.clientY, p) });
  };
  $('#tscroll').addEventListener('click', tap);
  $('#tguide').addEventListener('click', tap);
  const unbind = bindClicks(app(), {
    back: () => leaveWriting(), memo: () => openMemo(), aa: () => openAa(), star: () => toggleMem(), focus: () => focusIme()
  });
  focusIme();
  setTimeout(() => { const h = $('#tapHint'); if (T && h && document.activeElement !== ime) h.hidden = false; }, 400);
  cleanup = () => { document.removeEventListener('keydown', docKey); document.removeEventListener('selectionchange', onSel); unbind(); T = null; };
}
function focusIme() { const ime = $('#ime'); if (ime) { ime.focus({ preventScroll: true }); } }
const draftOf = (v) => (v === T.st.v ? T.st.d || '' : T.past[v] ? T.past[v].t : '');
function setDraft(val) {
  if (val === draftOf(T.v)) return;
  T.dirty = true;
  if (T.v === T.st.v) { T.st.d = val; save(); return; }
  // 지난 절을 고치는 중: 쓴 날짜와 절 수는 그대로 두고 내용만 바꿈
  const old = T.past[T.v];
  const entry = T.past[T.v] = { t: val, at: old ? old.at : Date.now() };
  entryPut(`${T.b}:${T.c}:${T.st.r + 1}:${T.v}`, entry).catch(() => toast('저장하지 못했어요'));
}
/* ---- 커서 옮기기 ---- */
const lineOf = (y, p) => Math.max(0, Math.floor((y - p.getBoundingClientRect().top) / (S.settings.size * S.settings.lh)));
// 지금 쓰는 줄에서 글자 사이사이의 화면 위치. 줄이 바뀌는 자리는 커서가 그려지는 아랫줄 것만 씀
const caretRect = () => $('#curp .caret, #curp .at').getClientRects()[0];
function caretSpots() {
  const p = $('#curp'), at = new Map();
  p.querySelectorAll('[data-i]').forEach((el) => {
    const r = el.getBoundingClientRect(), i = +el.dataset.i, line = lineOf(r.top + r.height / 2, p);
    at.set(i, { pos: i, x: r.left, line }); at.set(i + 1, { pos: i + 1, x: r.right, line });
  });
  const c = caretRect(); // 지금 커서는 실제로 그려진 자리를 씀 (앞에 채워 넣을 글자가 보일 수 있음)
  at.set(T.pos, { pos: T.pos, x: c.left, line: lineOf(c.top + c.height / 2, p) });
  return [...at.values()];
}
function nearest(spots, x) { return spots.reduce((a, s) => (!a || Math.abs(s.x - x) < Math.abs(a.x - x) ? s : a), null); }
function setPos(pos) {
  const ime = $('#ime');
  T.judgeAll = true;
  ime.focus({ preventScroll: true }); ime.setSelectionRange(pos, pos);
  drawCur(); snapToCurrent();
}
// 절 v로 커서를 옮김. where: 'start' | 'end' | { x, line } (line: 화면 줄 번호, 'last'는 마지막 줄)
function moveTo(v, where) {
  if (!T || v < 1 || v > T.st.v) return;
  clearTimeout(autoTimer);
  const ime = $('#ime');
  ime.blur(); T.composing = false; // 조합 중이던 글자를 확정
  if (v !== T.v) {
    T.v = v; T.dirty = false;
    ime.value = stripEmoji(draftOf(v));
    ime.setSelectionRange(ime.value.length, ime.value.length);
    drawType(false);
  }
  let pos = where === 'start' ? 0 : ime.value.length;
  if (typeof where === 'object') {
    const spots = caretSpots(), last = Math.max(0, ...spots.map((s) => s.line));
    const line = where.line === 'last' ? last : Math.min(where.line, last);
    const s = nearest(spots.filter((o) => o.line === line), where.x);
    if (s) pos = s.pos;
  }
  setPos(pos);
}
// 방향키·Tab·백스페이스. 처리했으면 true
let navAt = { key: '', t: 0 };
function navKey(e) {
  const ime = $('#ime'), pos = ime.selectionEnd, n = ime.value.length;
  const comp = e.isComposing || T.composing;
  if (e.key === 'Backspace') {
    if (pos !== 0 || (comp && n)) return false;
    if (!e.repeat) moveTo(T.v - 1, 'end'); // 길게 눌러 지우다가 앞 절까지 지우지 않게, 새로 눌렀을 때만 넘어감
    return true;
  }
  if (e.key === 'Tab') { moveTo(T.v + (e.shiftKey ? -1 : 1), 'end'); return true; }
  if (e.shiftKey) return false;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (comp) return false; // 조합 중에는 브라우저가 글자를 확정하고 옮김
    T.goalX = null;
    const left = e.key === 'ArrowLeft';
    if (ime.selectionStart !== pos) setPos(left ? ime.selectionStart : pos);
    else if (left) { if (pos > 0) setPos(pos - 1); else moveTo(T.v - 1, 'end'); }
    else if (pos < n) setPos(pos + 1); else moveTo(T.v + 1, 'start');
    return true;
  }
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false;
  // 조합 중에 누르면 같은 키가 두 번 들어오는 브라우저가 있어 한 번만 처리
  const now = Date.now();
  if (!e.repeat && navAt.key === e.key && now - navAt.t < 40) return true;
  navAt = { key: comp ? e.key : '', t: now };
  const up = e.key === 'ArrowUp', r = caretRect();
  const line = lineOf(r.top + r.height / 2, $('#curp'));
  const x = T.goalX === null ? r.left : T.goalX;
  const spots = caretSpots().filter((s) => (up ? s.line < line : s.line > line));
  if (spots.length) moveTo(T.v, { x, line: up ? Math.max(...spots.map((s) => s.line)) : Math.min(...spots.map((s) => s.line)) });
  else moveTo(T.v + (up ? -1 : 1), { x, line: up ? 'last' : 0 });
  if (T) T.goalX = x; // 위아래로 이어서 옮길 때 가로 위치 유지
  return true;
}
function drawType(instant) {
  const { b, c, st } = T;
  // 위쪽 고정 영역: 지금 커서가 있는 절 하나만
  const memOn = S.mem.some((m) => m.k === `${b}:${c}:${T.v}`);
  const guide = $('#tguide');
  guide.innerHTML = `<div class="vrow"><span class="n">${T.v}</span><p>${esc(verseText(b, c, T.v))}</p>
    <button class="star ${memOn ? 'on' : ''}" data-act="star" aria-pressed="${memOn}" aria-label="이 절을 암송 구절에 ${memOn ? '추가됨' : '추가'} (⌘D)">${icons.star(memOn)}</button></div>`;
  guide.scrollTop = 0;
  // 스크롤 영역: 이번 회차에 쓴 절(틀린 글자는 빨갛게, 덜 쓴 부분은 회색) + 지금 쓰는 줄 + 앞으로 쓸 절(회색)
  let html = '';
  for (let v = 1; v <= nVerses(b, c); v++) {
    const text = verseText(b, c, v);
    const cls = v === T.v ? 'cur' : v < st.v ? 'past' : v === st.v ? 'past front' : 'next';
    const body = v === T.v ? '' : v > st.v ? esc(text) : compareRender(draftOf(v), text, { caret: -1, judgeAll: v < st.v }).html;
    html += `<div class="vrow ${cls}" data-v="${v}"${v === T.v ? ' id="cur"' : ''}><span class="n">${v}</span><p${v === T.v ? ' id="curp"' : ''}>${body}</p></div>`;
  }
  $('#tcol').innerHTML = html;
  const memoBtn = $('#memoBtn');
  const hasMemo = !!S.memos[`${b}:${c}:${T.v}`];
  memoBtn.innerHTML = icons.pen + (hasMemo ? '<span class="dot"></span>' : '');
  drawCur();
  requestAnimationFrame(() => snapToCurrent(instant ? 'auto' : 'smooth', true));
}
function drawCur() {
  if (!T) return;
  const ime = $('#ime');
  T.pos = ime.selectionEnd; T.from = ime.selectionStart;
  $('#curp').innerHTML = compareRender(ime.value, verseText(T.b, T.c, T.v), { caret: T.pos, from: T.from, judgeAll: T.judgeAll }).html;
}
function snapToCurrent(behavior, force) {
  const sc = $('#tscroll'), cur = $('#cur');
  if (!sc || !cur) return;
  // 지금 쓰는 줄을 위쪽 고정 구절 바로 밑에 둠 (24px은 .tcol의 위 여백·절 간격과 같음). 지난 절은 위로 스크롤하면 보임
  const top = Math.max(0, cur.offsetTop - 24);
  if (force || Math.abs(sc.scrollTop - top) > 6) sc.scrollTo({ top, behavior: behavior || 'smooth' });
}
let autoTimer = null;
function maybeAuto() {
  if (!T || !T.dirty || !S.settings.autoNext) return; // 고친 것 없이 커서만 옮겼을 때는 넘어가지 않음
  const target = verseText(T.b, T.c, T.v);
  const d = $('#ime').value;
  if (matches(d, target)) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => { if (T && matches($('#ime').value, target)) submitVerse(); }, T.composing ? 350 : 120);
  }
}
async function submitVerse() {
  if (!T) return;
  clearTimeout(autoTimer);
  const ime = $('#ime');
  const draft = ime.value.replace(/\n/g, '');
  const target = verseText(T.b, T.c, T.v);
  const fixing = T.v < T.st.v;
  if (!draft.trim() && !fixing) return;
  if (!matches(draft, target)) {
    T.judgeAll = true; drawCur(); // 마지막 글자가 틀린 경우도 빨갛게 보여 줌
    const cur = $('#cur'); cur.classList.remove('shake'); void cur.offsetWidth; cur.classList.add('shake');
    toast('틀린 글자를 고쳐야 다음 절로 넘어가요');
    return;
  }
  if (fixing) return moveTo(T.st.v, 'end'); // 지난 절을 고친 뒤에는 쓰던 절로 돌아감
  const { b, c, st } = T;
  const round = st.r + 1;
  const entry = { t: draft, at: Date.now() };
  T.past[st.v] = entry;
  entryPut(`${b}:${c}:${round}:${st.v}`, entry).catch(() => toast('저장하지 못했어요'));
  const today = dayKey();
  S.daily[today] = (S.daily[today] || 0) + 1;
  S.total++;
  // 입력창 비우기 (조합 상태 끊기)
  ime.blur(); ime.value = ''; T.composing = false; T.judgeAll = false; st.d = '';
  if (st.v >= nVerses(b, c)) {
    st.r = round; st.v = 1; st.at = Date.now();
    const nc = c < book(b).ch.length ? [b, c + 1] : b < 65 ? [b + 1, 1] : [b, c];
    S.last = { b: nc[0], c: nc[1] };
    save(true);
    return swap(`#/note/${b}/${c}/${round}/done`);
  }
  st.v++; st.at = Date.now(); T.v = st.v; T.dirty = false;
  save();
  drawType(false);
  focusIme();
}
function toggleMem() {
  if (!T) return;
  const k = `${T.b}:${T.c}:${T.v}`;
  const i = S.mem.findIndex((m) => m.k === k);
  if (i >= 0) { S.mem.splice(i, 1); toast('암송 구절에서 뺐어요'); }
  else { S.mem.unshift({ k, at: Date.now(), st: 'learning', stage: 0, n: 0, last: null }); toast(`암송 구절에 추가했어요 · ${refName(k)}`); }
  save();
  const on = i < 0; const btn = $('#tguide .star');
  btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', on); btn.innerHTML = icons.star(on);
}
function closePop() {
  if (!T || !T.pop) return;
  T.pop = null; $('#popHost').innerHTML = '';
  $('#memoBtn').classList.remove('on'); $('#aaBtn').classList.remove('on');
  focusIme();
}
function popKeys(el, onSave) {
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closePop(); }
    if (onSave && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSave(); }
  });
}
function openMemo() {
  if (!T) return;
  if (T.pop === 'memo') return closePop();
  closePop();
  const k = `${T.b}:${T.c}:${T.v}`; const m = S.memos[k];
  T.pop = 'memo'; $('#memoBtn').classList.add('on');
  $('#popHost').innerHTML = `<div class="pop-scrim" data-act="close"></div>
  <section class="pop" role="dialog" aria-label="묵상 메모">
    <div style="display:flex;justify-content:space-between;align-items:center"><h2>${esc(refName(k))} 메모</h2><span class="hint">${m ? new Date(m.at).toLocaleDateString('ko-KR') : '메모 없음'}</span></div>
    <p class="quote">${esc(verseText(T.b, T.c, T.v))}</p>
    <label><div class="lab">이 구절을 쓰며 든 생각</div><textarea id="memoTa" placeholder="자유롭게 적어 주세요">${esc(m ? m.t : '')}</textarea></label>
    <div class="foot"><span class="hint">Esc 닫기 · ⌘↩ 저장</span>
      <div style="display:flex;gap:8px">${m ? '<button class="btn danger" data-act="memoDel">삭제</button>' : ''}<button class="btn" data-act="close">취소</button><button class="btn primary" data-act="memoSave">저장</button></div></div>
  </section>`;
  const ta = $('#memoTa');
  const doSave = () => {
    const t = ta.value.trim();
    if (t) S.memos[k] = { t, at: Date.now() }; else delete S.memos[k];
    save(); toast(t ? '메모를 저장했어요' : '메모를 지웠어요');
    $('#memoBtn').innerHTML = icons.pen + (S.memos[k] ? '<span class="dot"></span>' : '');
    closePop();
  };
  popKeys($('.pop'), doSave);
  const host = $('#popHost');
  const h = (e) => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    e.stopPropagation();
    if (a.dataset.act === 'close') closePop();
    if (a.dataset.act === 'memoSave') doSave();
    if (a.dataset.act === 'memoDel') { delete S.memos[k]; save(); toast('메모를 지웠어요'); $('#memoBtn').innerHTML = icons.pen; closePop(); }
  };
  host.onclick = h;
  setTimeout(() => ta.focus(), 30);
}
function openAa() {
  if (!T) return;
  if (T.pop === 'aa') return closePop();
  closePop();
  T.pop = 'aa'; $('#aaBtn').classList.add('on');
  const s = S.settings;
  const seg = (name, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(s[name]) === String(v) ? 'on' : ''}" data-set="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
  $('#popHost').innerHTML = `<div class="pop-scrim" data-close="1"></div>
  <section class="pop" role="dialog" aria-label="글꼴과 보기 설정" style="width:360px">
    <div><div class="lab">글꼴</div>${seg('font', [['serif', '명조'], ['sans', '고딕']])}</div>
    <div><div class="lab" style="display:flex;justify-content:space-between"><span>글자 크기</span><span style="color:var(--ink)" id="sizeVal">${s.size}pt</span></div>
      <div class="range"><span style="font-family:var(--serif);font-size:14px">가</span><input type="range" min="22" max="44" step="1" value="${s.size}" id="sizeIn" aria-label="글자 크기"><span style="font-family:var(--serif);font-size:22px">가</span></div></div>
    <div><div class="lab">줄 간격</div>${seg('lh', [[1.4, '좁게'], [1.55, '보통'], [1.8, '넓게']])}</div>
    <div><div class="lab">단축키</div><div class="keys"><kbd>Return</kbd><span>다음 절</span><kbd>↑ ↓</kbd><span>앞뒤 줄·절로 이동 (탭해도 돼요)</span><kbd>⌫</kbd><span>절 맨 앞에서 누르면 앞 절로</span><kbd>⌘ M</kbd><span>묵상 메모</span><kbd>⌘ D</kbd><span>암송 구절에 추가</span><kbd>Esc</kbd><span>잠시 멈추기</span></div></div>
  </section>`;
  const host = $('#popHost');
  host.onclick = (e) => {
    if (e.target.dataset.close) return closePop();
    const bt = e.target.closest('[data-set]'); if (!bt) return;
    const name = bt.dataset.set; let v = bt.dataset.v; if (name === 'lh') v = +v;
    s[name] = v; save(); applyTypeVars(); drawCur();
    bt.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === bt));
    requestAnimationFrame(() => snapToCurrent('auto', true));
  };
  $('#sizeIn').addEventListener('input', (e) => { s.size = +e.target.value; $('#sizeVal').textContent = s.size + 'pt'; applyTypeVars(); save(); snapToCurrent('auto', true); });
  popKeys($('.pop'));
  $('.pop').tabIndex = -1; $('.pop').focus();
}

/* ================= 필사 노트 ================= */
async function renderNote(b, c, r, justDone) {
  if (!(b >= 0 && b < 66)) return go('#/books');
  const es = await entriesFor(b, c, r);
  const vs = Object.keys(es).map(Number).sort((x, y) => x - y);
  const ats = vs.map((v) => es[v].at);
  const d1 = ats.length ? new Date(Math.min(...ats)) : new Date();
  const d2 = ats.length ? new Date(Math.max(...ats)) : new Date();
  const f = (d) => `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}`;
  const dateStr = dayKey(d1) === dayKey(d2) ? f(d1) : `${f(d1)} – ${d2.getMonth() + 1}. ${d2.getDate()}`;
  const nb = S.last;
  // 방금 끝낸 장이고 다음 회차를 아직 시작하지 않았으면 마지막 절로 되돌아갈 수 있음
  const st = S.ch[`${b}:${c}`], n = nVerses(b, c);
  const canUndo = justDone && st && st.r === r && st.v === 1 && !st.d && es[n];
  app().innerHTML = `
  <div class="note">
    <header class="tbar"><button class="icon-btn back" data-act="back" aria-label="뒤로">${icons.back}</button><span></span></header>
    <div class="note-body">
      ${justDone ? `<div class="done-banner"><div><b>${esc(chName(b, c))}을 다 썼어요</b><div style="font-size:13px;color:#B8C3D6;margin-top:4px">${r > 1 ? r + '회차 필사' : '수고했어요'}</div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">${canUndo ? '<button class="btn" style="min-height:46px" data-act="undo">돌아가서 고치기</button>' : ''}
        <a class="btn gold" style="font-size:15px;min-height:46px" data-act="next" href="#/type/${nb.b}/${nb.c}">${esc(chName(nb.b, nb.c))} →</a></div></div>` : ''}
      <div class="note-head"><h1>${esc(chName(b, c))}</h1><span>${dateStr}</span></div>
      ${vs.map((v) => `<p><sup>${v}</sup>${esc(es[v].t)}</p>`).join('') || '<p class="empty-note">저장된 필사가 없어요.</p>'}
    </div>
  </div>`;
  cleanup = bindClicks(app(), {
    back: () => leaveWriting(), next: (d, el) => swap(el.getAttribute('href')),
    undo: () => {
      if (!canUndo) return;
      // 마지막 절을 '쓰는 중'으로 되돌림. 다시 끝내면 그때 한 번만 세도록 절 수도 되돌림
      st.r = r - 1; st.v = n; st.d = es[n].t;
      const day = dayKey(new Date(es[n].at));
      if (S.daily[day] > 1) S.daily[day]--; else delete S.daily[day];
      S.total = Math.max(0, S.total - 1);
      S.last = { b, c };
      save(true); swap(`#/type/${b}/${c}`);
    }
  });
}

/* ================= 암송 ================= */
let memFilter = 'all';
function memStageLabel(m) { return m.st === 'done' ? '외움' : '외우는 중'; }
function hintText(t) {
  return t.split(' ').map((w) => (w ? esc(w[0]) + '<span class="blank"></span>'.repeat(Math.max(0, w.length - 1)) : '')).join('&#160; ');
}
function renderMem(sel) {
  const learning = S.mem.filter((m) => m.st === 'learning').length;
  const doneN = S.mem.length - learning;
  const list = S.mem.filter((m) => memFilter === 'all' || (memFilter === 'learning' ? m.st === 'learning' : m.st === 'done'));
  const cur = S.mem.find((m) => m.k === sel) || list[0];
  let detail;
  if (!cur) {
    detail = `<div class="empty-note" style="margin:auto;text-align:center;max-width:360px">아직 암송 구절이 없어요.<br>필사 화면에서 진한 절 옆의 ☆(⌘D)를 누르면 여기에 쌓여요.<br><br><a class="btn primary" href="#/type/${S.last.b}/${S.last.c}">필사하러 가기</a></div>`;
  } else {
    const [b, c, v] = cur.k.split(':').map(Number);
    const text = verseText(b, c, v);
    const nextStage = Math.min(cur.stage + 1, 3);
    const added = new Date(cur.at);
    detail = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
        <div><div class="meta">${added.getMonth() + 1}월 ${added.getDate()}일 ${esc(chName(b, c))} 필사 중 추가 · 연습 ${cur.n}회${cur.last ? ' · 마지막 연습 ' + new Date(cur.last).toLocaleDateString('ko-KR') : ''}</div><h2>${esc(refName(cur.k))}</h2></div>
        <button class="icon-btn" style="border:1px solid var(--line);border-radius:12px" data-act="del" data-k="${cur.k}" aria-label="암송 구절에서 빼기"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>
      </div>
      <p class="verse">${esc(text)}</p>
      <div><div style="font-size:15px;font-weight:700;margin-bottom:12px">연습 방법</div>
        <div class="stages">
          ${[[1, '보고 쓰기', '필사처럼 회색 가이드 위에 타이핑'], [2, '첫 글자 힌트', '단어 첫 글자만 보고 타이핑'], [3, '가리고 쓰기', '장·절만 보고 처음부터 끝까지']].map(([n, t, d]) =>
            `<button class="${n === nextStage ? 'on' : ''}" data-act="practice" data-k="${cur.k}" data-s="${n}"><b>${n}단계 · ${t}</b><span>${d}</span>${cur.stage >= n ? '<div class="ok">✓ 통과</div>' : ''}</button>`).join('')}
        </div></div>
      <div class="preview"><div style="font-size:12px;color:var(--muted)">2단계 미리보기</div><p>${hintText(text)}</p>
        <div class="push" style="font-size:13px;color:var(--ink-3)">3단계를 틀리지 않고 마치면 '외움'으로 바뀌어요.</div></div>
      <div class="mem-actions">
        <button class="btn" data-act="toggleDone" data-k="${cur.k}">${cur.st === 'done' ? '다시 외우는 중으로' : '외움으로 표시'}</button>
        <a class="btn primary" style="min-height:48px;padding:0 24px;font-weight:700" href="#/mem/practice/${cur.k}/${nextStage}">연습 시작</a>
      </div>`;
  }
  app().innerHTML = `
  <div class="page">
    <div class="mem">
      <section class="card mem-list" style="padding:22px 0 8px">
        <div class="hd"><h1>암송 구절</h1><span style="font-size:13px;color:var(--muted)">추가한 순</span></div>
        <div class="chips">
          <button class="${memFilter === 'all' ? 'on' : ''}" data-act="filter" data-f="all">전체 ${S.mem.length}</button>
          <button class="${memFilter === 'learning' ? 'on' : ''}" data-act="filter" data-f="learning">외우는 중 ${learning}</button>
          <button class="${memFilter === 'done' ? 'on' : ''}" data-act="filter" data-f="done">외움 ${doneN}</button>
        </div>
        <div class="mem-items">${list.map((m) => {
          const [b, c, v] = m.k.split(':').map(Number);
          return `<button class="${cur && m.k === cur.k ? 'on' : ''}" data-act="sel" data-k="${m.k}"><span class="t"><b>${esc(refName(m.k))}</b><span class="pill ${m.st === 'done' ? 'done' : ''}">${memStageLabel(m)}</span></span><span class="x">${esc(verseText(b, c, v))}</span></button>`;
        }).join('')}</div>
      </section>
      <section class="card mem-detail">${detail}</section>
    </div>
  </div>${tabbar('mem')}`;
  cleanup = bindClicks(app(), {
    filter: (d) => { memFilter = d.f; renderMem(sel); },
    sel: (d) => go(`#/mem/${d.k}`),
    del: (d) => { if (!confirm('이 구절을 암송 목록에서 뺄까요?')) return; S.mem = S.mem.filter((m) => m.k !== d.k); save(); go('#/mem'); },
    toggleDone: (d) => { const m = S.mem.find((x) => x.k === d.k); m.st = m.st === 'done' ? 'learning' : 'done'; if (m.st === 'done') m.stage = 3; save(); renderMem(d.k); },
    practice: (d) => go(`#/mem/practice/${d.k}/${d.s}`)
  });
}
function renderPractice(k, stage) {
  const m = S.mem.find((x) => x.k === k);
  if (!m || !(stage >= 1 && stage <= 3)) return go('#/mem');
  const [b, c, v] = k.split(':').map(Number);
  const target = verseText(b, c, v);
  applyTypeVars();
  const names = { 1: '보고 쓰기', 2: '첫 글자 힌트', 3: '가리고 쓰기' };
  app().innerHTML = `
  <div class="type">
    <header class="tbar"><h1>${esc(refName(k))} · ${stage}단계</h1><a href="#/mem/${k}" class="icon-btn back" aria-label="암송으로">${icons.back}</a><span></span></header>
    <main class="tscroll"><div class="tcol" style="padding-bottom:40px">
      <div style="padding-top:48px;font-size:15px;color:var(--muted)">${stage}단계 · ${names[stage]}${stage === 3 ? ' — 기억나는 대로 처음부터 써 보세요' : ''}</div>
      ${stage === 2 ? `<div class="vrow next"><span class="n">${v}</span><p>${hintText(target)}</p></div>` : ''}
      <div class="vrow cur" id="cur"><span class="n">${v}</span><p id="curp"></p></div>
      <div id="res"></div>
    </div></main>
    <button class="tap-hint" id="tapHint" data-act="focus" hidden>화면을 탭하면 쓸 수 있어요</button>
    <textarea id="ime" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="암송 입력"></textarea>
  </div>`;
  const ime = $('#ime'); let judgeAll = false; let finished = false;
  blockEmoji(ime);
  const draw = () => {
    if (stage === 1) { $('#curp').innerHTML = compareRender(ime.value, target, { judgeAll }).html; return; }
    // 2·3단계: 남은 부분은 보여주지 않음
    const r = compareRender(ime.value, target, { judgeAll, sync: false });
    $('#curp').innerHTML = r.html.replace(/<span class="rest">[\s\S]*<\/span>$/, '');
  };
  const finish = () => {
    if (finished) return;
    const ok = matches(ime.value, target);
    if (!ok) { judgeAll = true; draw(); const cur = $('#cur'); cur.classList.remove('shake'); void cur.offsetWidth; cur.classList.add('shake'); toast('조금 달라요. 다시 확인해 보세요'); return; }
    finished = true; ime.blur();
    m.n++; m.last = Date.now(); m.stage = Math.max(m.stage, stage);
    if (stage === 3) m.st = 'done';
    save();
    $('#curp').innerHTML = `<span class="ok">${esc(target)}</span>`;
    $('#res').innerHTML = `<div class="result"><span>${stage === 3 ? '외웠어요! 암송 목록에서 \'외움\'으로 바뀌었어요.' : `${stage}단계 통과! 다음 단계로 가 볼까요?`}</span>
      ${stage < 3 ? `<a class="btn primary" href="#/mem/practice/${k}/${stage + 1}">${stage + 1}단계 →</a>` : `<a class="btn primary" href="#/mem/${k}">목록으로</a>`}</div>`;
  };
  ime.addEventListener('compositionend', () => setTimeout(draw, 0));
  ime.addEventListener('input', () => {
    judgeAll = false;
    if (ime.value.includes('\n')) { ime.value = ime.value.replace(/\n/g, ''); draw(); return finish(); }
    draw();
  });
  ime.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); finish(); }
    if (e.key === 'Escape') ime.blur();
  });
  ime.addEventListener('focus', () => { $('#tapHint').hidden = true; });
  ime.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ime && $('#tapHint')) $('#tapHint').hidden = false; }, 120));
  draw();
  const unbind = bindClicks(app(), { focus: () => ime.focus() });
  const tap = (e) => { if (!e.target.closest('button,a')) ime.focus(); };
  $('.tscroll').addEventListener('click', tap);
  ime.focus();
  setTimeout(() => { const h = $('#tapHint'); if (h && document.activeElement !== ime) h.hidden = false; }, 400);
  cleanup = unbind;
}

/* ================= 설정 ================= */
async function renderSettings() {
  const s = S.settings;
  const sw = (name, label) => `<div class="row"><span>${label}</span><button class="switch" role="switch" aria-checked="${!!s[name]}" aria-label="${label}" data-act="toggle" data-n="${name}"></button></div>`;
  const seg = (name, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(s[name]) === String(v) ? 'on' : ''}" data-act="set" data-n="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const days = S.lastBackup ? Math.floor((Date.now() - S.lastBackup) / 864e5) : null;
  app().innerHTML = `
  <div class="page">
    <div class="set-grid">
      <div>
        <h2>필사</h2>
        <div class="group">
          <div class="row"><span>번역본</span><span class="val">개역한글</span></div>
          ${sw('autoNext', '절을 다 쓰면 자동으로 다음 절')}
        </div>
        <h2>화면</h2>
        <div class="group">
          <div class="row"><span>본문 글꼴</span>${seg('font', [['serif', '명조'], ['sans', '고딕']])}</div>
          <div class="row"><span>글자 크기</span><div class="range" style="width:260px"><input type="range" min="22" max="44" step="1" value="${s.size}" id="sizeIn" aria-label="글자 크기"><span id="sizeVal" style="width:40px;text-align:right;color:var(--muted)">${s.size}pt</span></div></div>
          <div class="row"><span>줄 간격</span>${seg('lh', [[1.4, '좁게'], [1.55, '보통'], [1.8, '넓게']])}</div>
        </div>
      </div>
      <div>
        <h2>데이터 · 백업</h2>
        <div class="notice">${icons.phone}<div><b>모든 기록은 이 iPad에만 저장돼요</b>
          <p>서버로 보내지 않아요. 앱을 지우거나 기기를 바꾸면 기록이 사라지니 가끔 백업 파일을 만들어 두세요.</p>
          <div class="when">${days === null ? '아직 백업한 적이 없어요' : days === 0 ? '마지막 백업 · 오늘' : `마지막 백업 · ${days}일 전`}</div></div></div>
        <div class="group">
          <div class="row"><button class="link" data-act="export">백업 파일 내보내기<small>.json · 파일 앱에 저장</small></button></div>
          <div class="row"><button class="link" data-act="import">백업 파일 가져오기<small>현재 기록과 합치기</small></button></div>
        </div>
        <div class="group">
          <div class="row"><span>사용 중인 저장 공간</span><span class="val" id="usage">계산 중…</span></div>
          <div class="row"><button class="link" style="color:#B3261E" data-act="reset">모든 기록 초기화</button></div>
        </div>
        <p class="foot-note">성경 본문: 성경전서 개역한글판 (대한성서공회) · 저작재산권 보호기간 만료, 퍼블릭 도메인</p>
        <input type="file" id="fileIn" accept="application/json,.json" hidden>
      </div>
    </div>
  </div>${tabbar('settings')}`;
  if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then((e) => { const el = $('#usage'); if (el) el.textContent = (e.usage / 1048576).toFixed(1) + ' MB'; });
  else $('#usage').textContent = '—';
  $('#sizeIn').addEventListener('input', (e) => { s.size = +e.target.value; $('#sizeVal').textContent = s.size + 'pt'; save(); });
  $('#fileIn').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importBackup(f); e.target.value = ''; });
  cleanup = bindClicks(app(), {
    toggle: (d, el) => { s[d.n] = !s[d.n]; el.setAttribute('aria-checked', s[d.n]); save(); },
    set: (d, el) => { s[d.n] = d.n === 'lh' ? +d.v : d.v; save(); el.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === el)); },
    export: () => exportBackup(),
    import: () => $('#fileIn').click(),
    reset: async () => {
      if (!confirm('모든 필사 기록, 암송 구절, 메모가 지워져요. 되돌릴 수 없어요. 계속할까요?')) return;
      if (!confirm('정말 모두 지울까요? 먼저 백업 파일을 내보내 두는 걸 권해요.')) return;
      const tx = db.transaction(['meta', 'entries'], 'readwrite');
      tx.objectStore('meta').clear(); tx.objectStore('entries').clear();
      await txDone(tx);
      S = DEFAULT_STATE(); toast('모든 기록을 지웠어요'); go('#/home');
    }
  });
}
async function exportBackup() {
  const data = { app: 'pilsa', format: 1, exportedAt: new Date().toISOString(), state: S, entries: await allEntries() };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const name = `pilsa-backup-${dayKey().replace(/-/g, '')}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  // 실제로 저장했을 때만 '마지막 백업'을 기록 (공유 창을 취소하면 기록하지 않음)
  const done = () => {
    S.lastBackup = Date.now(); save(true);
    toast('백업 파일을 만들었어요');
    if ((location.hash || '').startsWith('#/settings')) renderSettings();
  };
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return done(); } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  done();
}
async function importBackup(f) {
  let data;
  try { data = JSON.parse(await f.text()); } catch (e) { return toast('백업 파일을 읽지 못했어요'); }
  if (!data || data.app !== 'pilsa' || !data.state) return toast('필사 앱의 백업 파일이 아니에요');
  if (!confirm('백업 파일의 기록을 지금 기록과 합칠까요?')) return;
  const I = data.state;
  for (const k in I.ch || {}) {
    const a = S.ch[k], x = I.ch[k];
    if (!a || x.r > a.r || (x.r === a.r && x.v > a.v)) S.ch[k] = x;
  }
  for (const k in I.daily || {}) S.daily[k] = Math.max(S.daily[k] || 0, I.daily[k]);
  for (const m of I.mem || []) if (!S.mem.some((x) => x.k === m.k)) S.mem.push(m);
  for (const k in I.memos || {}) if (!S.memos[k] || I.memos[k].at > S.memos[k].at) S.memos[k] = I.memos[k];
  S.total = Math.max(S.total, I.total || 0);
  if (I.settings) S.settings = Object.assign({}, S.settings, I.settings);
  if (!S.started) S.started = I.started;
  const tx = db.transaction('entries', 'readwrite');
  const st = tx.objectStore('entries');
  for (const [k, v] of data.entries || []) st.put(v, k);
  await txDone(tx);
  await save(true);
  toast('백업을 가져왔어요'); renderSettings();
}

/* ================= 시작 ================= */
(async function boot() {
  try {
    const [res, d] = await Promise.all([fetch('bible-krv.json'), openDB()]);
    db = d;
    const data = await res.json();
    BIBLE.books = data.books;
    const saved = await metaGet('state');
    if (saved) S = Object.assign(DEFAULT_STATE(), saved, { settings: Object.assign(DEFAULT_STATE().settings, saved.settings || {}) });
    applyTypeVars();
    render();
  } catch (e) {
    app().innerHTML = `<div class="boot">앱을 여는 중 문제가 생겼어요. 다시 열어 주세요.<br><small>${esc(e && e.message || e)}</small></div>`;
  }
})();
