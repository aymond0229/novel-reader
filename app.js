'use strict';
// ================= 工具 =================
const $ = id => document.getElementById(id);
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 1800); }

// ================= IndexedDB =================
const DB = (() => {
  let db;
  const open = () => db ? Promise.resolve(db) : new Promise((ok, no) => {
    const r = indexedDB.open('novel-reader', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('books', { keyPath: 'id' });
      d.createObjectStore('chapters', { keyPath: 'key' });   // key = url
      const h = d.createObjectStore('highlights', { keyPath: 'id' });
      h.createIndex('book', 'bookId');
    };
    r.onsuccess = () => { db = r.result; ok(db); };
    r.onerror = () => no(r.error);
  });
  const run = async (store, mode, fn) => {
    const d = await open();
    return new Promise((ok, no) => {
      const tx = d.transaction(store, mode), s = tx.objectStore(store);
      const req = fn(s);
      tx.oncomplete = () => ok(req && req.result);
      tx.onerror = () => no(tx.error);
    });
  };
  return {
    all: store => run(store, 'readonly', s => s.getAll()),
    get: (store, k) => run(store, 'readonly', s => s.get(k)),
    put: (store, v) => run(store, 'readwrite', s => s.put(v)),
    del: (store, k) => run(store, 'readwrite', s => s.delete(k)),
    keys: store => run(store, 'readonly', s => s.getAllKeys()),
    hlByBook: id => run('highlights', 'readonly', s => s.index('book').getAll(id))
  };
})();

// ================= 设置 =================
const prefs = Object.assign({ size: 19, line: 1.8, theme: 'paper', autoSpeed: 12, flip: true, ttsRate: 1, ttsPitchD: 1.15, ttsPitchN: 1, ttsRateD: 1, ttsEmo: true, voiceN: '', voiceD: '', font: 'serif', daily: true, hlColor: 'huang' }, JSON.parse(localStorage.getItem('prefs') || '{}'));
function applyPrefs() {
  document.body.dataset.theme = prefs.theme;
  document.documentElement.style.setProperty('--fs', prefs.size + 'px');
  document.documentElement.style.setProperty('--lh', prefs.line);
  document.documentElement.style.setProperty('--rf', prefs.font === 'sans' ? '-apple-system,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif' : '"Noto Serif SC","Noto Serif CJK SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif');
  document.querySelectorAll('.themes button[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === prefs.theme));
  document.querySelectorAll('#font-row button').forEach(b => b.classList.toggle('on', b.dataset.f === prefs.font));
  localStorage.setItem('prefs', JSON.stringify(prefs));
  const m = document.querySelector('meta[name=theme-color]');
  m.content = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#f6f1e7';
}
applyPrefs();
$('s-size').value = prefs.size; $('s-line').value = prefs.line;
$('s-size').oninput = e => { prefs.size = +e.target.value; applyPrefs(); };
$('s-line').oninput = e => { prefs.line = +e.target.value; applyPrefs(); };
document.querySelectorAll('.themes button[data-t]').forEach(b => b.onclick = () => { prefs.theme = b.dataset.t; applyPrefs(); });
document.querySelectorAll('#font-row button').forEach(b => b.onclick = () => { prefs.font = b.dataset.f; applyPrefs(); });
$('s-daily').checked = !!prefs.daily; $('s-daily').onchange = e => { prefs.daily = e.target.checked; applyPrefs(); };
$('s-flip').checked = !!prefs.flip; $('s-flip').onchange = e => { prefs.flip = e.target.checked; applyPrefs(); };
$('r-set').onclick = () => $('settings').hidden = false;
$('s-close').onclick = () => $('settings').hidden = true;

// ================= 视图切换 =================
const views = ['lib', 'read', 'hl', 'search'];
let lastView = 'lib';
function show(v) {
  if (v !== 'read') stopPlay();
  views.forEach(n => $('v-' + n).hidden = n !== v);
  lastView = v;
}

// ================= 书架 =================
async function renderLib() {
  const books = (await DB.all('books')).sort((a, b) => b.updated - a.updated);
  const have = new Set(await DB.keys('chapters'));
  const alive = await serverAlive();   // 连不上电脑服务时，不显示“下载全书”
  $('lib-empty').hidden = books.length > 0;
  $('lib-list').innerHTML = books.map(b => {
    const total = b.chapters ? b.chapters.length : 0;
    const n = b.chapters ? b.chapters.filter(c => have.has(c.url)).length : 0;
    const off = b.chapters ? (n === total ? `<span class="off">✓ 已离线 ${total}/${total} 章</span>` : `离线 ${n}/${total} 章`) : '';
    return `
    <div class="card book" data-id="${b.id}">
      <div class="info"><div class="t">${esc(b.name)}</div>
      <div class="s">${b.pos && b.pos.title ? '读到：' + esc(b.pos.title) : '未开始'}</div>
      ${off ? `<div class="s">${off}</div>` : ''}
      <div class="bk-acts">${alive && b.chapters && n < total ? `<button data-dl="${b.id}">⬇ 下载全书</button>` : ''}${b.chapters ? `<button data-exp="${b.id}">导出文件</button>` : ''}</div></div>
      <button class="x" data-del="${b.id}" aria-label="删除">✕</button>
    </div>`;
  }).join('');
}
$('lib-list').onclick = async e => {
  const dl = e.target.closest('[data-dl]'); if (dl) return downloadBook(dl.dataset.dl, dl);
  const ex = e.target.closest('[data-exp]'); if (ex) return exportBook(ex.dataset.exp);
  const del = e.target.closest('[data-del]');
  if (del) {
    if (!confirm('从书架移除这本书？它的高亮句子也会一并删除。')) return;
    const id = del.dataset.del;
    for (const h of await DB.hlByBook(id)) await DB.del('highlights', h.id);
    await DB.del('books', id); return renderLib();
  }
  const card = e.target.closest('[data-id]');
  if (card) openBook(card.dataset.id);
};
$('add-form').onsubmit = async e => {
  e.preventDefault();
  const url = $('add-url').value.trim(), typed = $('add-name').value.trim();
  const btn = e.target.querySelector('.primary'); btn.disabled = true; btn.textContent = '识别中…';
  let chapters = null, tocBook = '';
  try {
    const r = await fetch('/api/toc?url=' + encodeURIComponent(url));
    const j = await r.json();
    if (r.ok && j.chapters && !j.chapters.some(c => c.url === url)) { chapters = j.chapters; tocBook = j.book; }
  } catch {}
  btn.disabled = false; btn.textContent = '添加并开始阅读';
  if (!chapters && !(await serverAlive())) { toast('连不上电脑上的服务。离线时只能导入书籍文件'); return; }
  const first = chapters ? chapters[0].url : url;
  const book = { id: uid(), name: typed || tocBook || '新书', startUrl: first, chapters, pos: { url: first, para: 0, frac: 0, title: '' }, updated: Date.now(), autoName: !typed && !tocBook };
  await DB.put('books', book);
  if (chapters) toast('已识别目录：共 ' + chapters.length + ' 章');
  $('add-url').value = ''; $('add-name').value = '';
  openBook(book.id);
};

// ================= 阅读器 =================
let flashPara = null, book = null, chapter = null, highlights = [], saveTimer, loadingToken = 0;
const scroller = $('r-scroll'), body = $('r-body');

async function fetchChapter(url) {
  const cached = await DB.get('chapters', url);
  if (cached) return cached.data;
  const r = await fetch('/api/chapter?url=' + encodeURIComponent(url));
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || '加载失败');
  await DB.put('chapters', { key: url, data });
  return data;
}
function status(msg) { const s = $('r-status'); s.hidden = !msg; s.innerHTML = msg || ''; }

async function openBook(id) {
  book = await DB.get('books', id);
  show('read');
  $('r-title').textContent = book.name;
  $('v-read').classList.remove('immersive');
  highlights = await DB.hlByBook(id);
  await loadChapter(book.pos.url, book.pos.para, book.pos.frac);
}

async function loadChapter(url, para = 0, frac = 0) {
  const token = ++loadingToken;
  status('加载中…');
  body.innerHTML = '';
  try {
    const data = await fetchChapter(url);
    if (token !== loadingToken) return;
    chapter = { ...data, reqUrl: url };
    if (book.chapters) {
      const i = book.chapters.findIndex(c => c.url === url);
      if (i >= 0) { chapter.next = book.chapters[i + 1] ? book.chapters[i + 1].url : null; chapter.prev = i > 0 ? book.chapters[i - 1].url : null; if (!chapter.title || chapter.title.length > 40) chapter.title = book.chapters[i].title; }
    }
    if (book.autoName && data.book) { book.name = data.book; book.autoName = false; $('r-title').textContent = book.name; }
    book.pos = { url, para, frac, title: data.title };
    book.updated = Date.now(); await DB.put('books', book);
    status('');
    renderChapter();
    // 恢复到上次读到的位置
    requestAnimationFrame(() => {
      const p = body.querySelector(`p[data-i="${para}"]`);
      if (p && (para > 0 || frac > 0)) scroller.scrollTop = p.offsetTop + p.offsetHeight * frac - 10;
      else scroller.scrollTop = 0;
      if (flashPara !== null && p) { // 从搜索跳转过来：隐藏工具栏并闪一下该段
        $('v-read').classList.add('immersive'); scroller.scrollTop = Math.max(0, p.offsetTop - 60);
        p.classList.add('flash'); setTimeout(() => p.classList.remove('flash'), 3000);
      }
      flashPara = null;
    });
    if (chapter.next) fetchChapter(chapter.next).catch(() => {}); // 预加载下一章
    if (play.mode === 'tts') { if (play.paused) tts.cur = { i: para, k: 0 }; else ttsStart(para); }   // 朗读时换章：从新章继续读
  } catch (err) {
    if (token !== loadingToken) return;
    if (!navigator.onLine || /Failed to fetch|Load failed|NetworkError/i.test(err.message)) err = new Error('这一章还没有下载到手机，当前也连不上电脑。请回到家里 WiFi 下用“⬇ 下载全书”。');
    status(`<div>${esc(err.message)}</div><br><button id="retry" class="primary">重试</button>`);
    $('retry').onclick = () => loadChapter(url, para, frac);
  }
}

function paraHtml(text, i) {
  const segs = [];
  for (const h of highlights) if (h.chapterUrl === chapter.reqUrl) for (const s of h.segs) if (s.p === i) segs.push({ ...s, id: h.id, note: !!h.note, c: h.c || 'huang' });
  segs.sort((a, b) => a.s - b.s);
  let out = '', pos = 0;
  for (const s of segs) {
    const st = Math.max(s.s, pos), en = Math.min(s.e, text.length);
    if (en <= st) continue;
    const cls = ['c-' + s.c, s.note ? 'has-note' : '', s.id === inkId ? 'ink' : ''].filter(Boolean).join(' ');
    out += esc(text.slice(pos, st)) + `<mark data-h="${s.id}" class="${cls}">${esc(text.slice(st, en))}</mark>`;
    pos = en;
  }
  return out + esc(text.slice(pos));
}
function renderChapter() {
  const c = chapter;
  const seal = esc(((book && book.name) || c.title || '书').replace(/[《》\s]/g, '').charAt(0));
  const vt = esc(c.title).replace(/(\d{1,3})/g, '<span class="tcy">$1</span>');
  body.innerHTML = `<header class="ch-head"><h2 class="ch-title">${vt}</h2><div class="ch-line"></div><div class="ch-seal">${seal}</div></header>` +
    c.paragraphs.map((t, i) => `<p data-i="${i}"${i === 0 ? ' class="ch-first"' : ''}>${paraHtml(t, i)}</p>`).join('') +
    `<div class="end"><button data-nav="prev"${c.prev ? '' : ' disabled'}>上一章</button><button class="primary" data-nav="next"${c.next ? '' : ' disabled'}>${c.next ? '下一章' : '没有下一章了'}</button></div>`;
}
function rerenderParas() { // 只刷新段落，保持滚动位置
  const top = scroller.scrollTop;
  chapter.paragraphs.forEach((t, i) => { const p = body.querySelector(`p[data-i="${i}"]`); if (p) p.innerHTML = paraHtml(t, i); });
  scroller.scrollTop = top;
}

function goNext() { if (chapter && chapter.next) return turnPage('next', () => loadChapter(chapter.next)); toast('没有下一章了'); }
function goPrev() { if (chapter && chapter.prev) return turnPage('prev', () => loadChapter(chapter.prev)); toast('没有上一章了'); }
$('r-next').onclick = goNext; $('r-prev').onclick = goPrev;
$('r-back').onclick = () => { saveProgress(); show('lib'); renderLib(); };
$('r-hl').onclick = () => { saveProgress(); openHighlights(book.id); };

// ---- 记住阅读位置：记录屏幕顶部第一个段落 ----
function saveProgress() {
  if (!book || !chapter) return;
  const ps = body.querySelectorAll('p[data-i]');
  const top = scroller.scrollTop;
  let idx = 0, frac = 0;
  for (const p of ps) {
    if (p.offsetTop + p.offsetHeight > top + 4) { idx = +p.dataset.i; frac = Math.max(0, Math.min(1, (top - p.offsetTop) / p.offsetHeight)); break; }
    idx = +p.dataset.i;
  }
  book.pos = { url: chapter.reqUrl, para: idx, frac, title: chapter.title };
  book.updated = Date.now();
  DB.put('books', book);
}
scroller.addEventListener('scroll', () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveProgress, 400); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(); });
window.addEventListener('pagehide', saveProgress);

// ---- 点击：正文中间切换工具栏；高亮处弹菜单；章末按钮 ----
body.addEventListener('click', e => {
  const nav = e.target.closest('[data-nav]');
  if (nav) return nav.dataset.nav === 'next' ? goNext() : goPrev();
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const mk = e.target.closest('mark[data-h]');
  if (mk) return openHlMenu(mk.dataset.h);
  $('v-read').classList.toggle('immersive');
});

// ---- 选中文字 → 高亮 ----
function selectionSegs() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!body.contains(range.commonAncestorContainer)) return null;
  const segs = [];
  body.querySelectorAll('p[data-i]').forEach(p => {
    if (!range.intersectsNode(p)) return;
    const r = document.createRange(); r.selectNodeContents(p);
    if (range.compareBoundaryPoints(Range.START_TO_START, r) > 0) r.setStart(range.startContainer, range.startOffset);
    if (range.compareBoundaryPoints(Range.END_TO_END, r) < 0) r.setEnd(range.endContainer, range.endOffset);
    const pre = document.createRange(); pre.selectNodeContents(p); pre.setEnd(r.startContainer, r.startOffset);
    const s = pre.toString().length, len = r.toString().length;
    if (len > 0) segs.push({ p: +p.dataset.i, s, e: s + len });
  });
  return segs.length ? segs : null;
}
document.addEventListener('selectionchange', () => {
  $('sel-bar').hidden = !(lastView === 'read' && selectionSegs());
});
let inkId = null;
async function addHighlight(withNote, color) {
  const segs = selectionSegs(); if (!segs) return;
  const text = segs.map(s => chapter.paragraphs[s.p].slice(s.s, s.e)).join('\n');
  let note = '';
  if (withNote) { note = prompt('写点备注（可留空）：') || ''; }
  const h = { id: uid(), bookId: book.id, bookName: book.name, chapterUrl: chapter.reqUrl, chapterTitle: chapter.title, segs, text, note, c: color || prefs.hlColor || 'huang', ts: Date.now() };
  await DB.put('highlights', h); highlights.push(h);
  window.getSelection().removeAllRanges(); $('sel-bar').hidden = true;
  if (color) { prefs.hlColor = color; applyPrefs(); }
  inkId = h.id; rerenderParas(); inkId = null; toast('已收藏 ✦');
}
document.querySelectorAll('#sel-bar [data-c]').forEach(b => b.onclick = () => addHighlight(false, b.dataset.c));
$('sel-note').onclick = () => addHighlight(true);
// 防止点按钮时选区丢失
document.querySelectorAll('#sel-bar button').forEach(b => b.addEventListener('pointerdown', e => e.preventDefault()));

// ---- 点已有高亮 ----
let menuId = null;
function openHlMenu(id) {
  const h = highlights.find(x => x.id === id); if (!h) return;
  menuId = id; document.querySelectorAll('.hm-colors [data-hc]').forEach(b => b.classList.toggle('on', b.dataset.hc === (h.c || 'huang')));
  $('hm-text').textContent = h.text; $('hm-note').textContent = h.note ? '备注：' + h.note : '';
  $('hl-menu').hidden = false;
}
$('hm-close').onclick = () => $('hl-menu').hidden = true;
document.querySelectorAll('.hm-colors [data-hc]').forEach(b => b.onclick = async () => {
  const h = highlights.find(x => x.id === menuId); if (!h) return;
  h.c = b.dataset.hc; await DB.put('highlights', h);
  document.querySelectorAll('.hm-colors [data-hc]').forEach(x => x.classList.toggle('on', x === b));
  inkId = h.id; rerenderParas(); inkId = null;
});
$('hl-menu').onclick = e => { if (e.target.id === 'hl-menu') $('hl-menu').hidden = true; };
$('hm-card').onclick = () => { $('hl-menu').hidden = true; openCard(highlights.find(x => x.id === menuId)); };
$('hm-tag').onclick = async () => { const h = highlights.find(x => x.id === menuId); $('hl-menu').hidden = true; await editTags(h); };
$('hm-copy').onclick = async () => { await copyText(highlights.find(x => x.id === menuId).text); $('hl-menu').hidden = true; };
$('hm-edit').onclick = async () => {
  const h = highlights.find(x => x.id === menuId);
  const n = prompt('备注：', h.note || ''); if (n === null) return;
  h.note = n; await DB.put('highlights', h); $('hl-menu').hidden = true; rerenderParas();
};
$('hm-del').onclick = async () => {
  await DB.del('highlights', menuId); highlights = highlights.filter(x => x.id !== menuId);
  $('hl-menu').hidden = true; rerenderParas(); toast('已取消高亮');
};
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('已复制'); }
  catch { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); toast('已复制'); }
}

// ================= 句子收藏页 =================
let hlFilter = null, hlShown = [], tagFilter = null;
async function openHighlights(bookId) {
  hlFilter = bookId || null; show('hl');
  let list = await DB.all('highlights');
  if (hlFilter) list = list.filter(h => h.bookId === hlFilter);
  list.sort((a, b) => b.ts - a.ts);
  const allTags = [...new Set(list.flatMap(h => h.tags || []))];
  if (tagFilter && !allTags.includes(tagFilter)) tagFilter = null;
  $('tag-bar').innerHTML = allTags.length ? [`<button class="chip${tagFilter ? '' : ' on'}" data-tag="">全部</button>`, ...allTags.map(t => `<button class="chip${tagFilter === t ? ' on' : ''}" data-tag="${esc(t)}">#${esc(t)}</button>`)].join('') : '';
  if (tagFilter) list = list.filter(h => (h.tags || []).includes(tagFilter));
  hlShown = list;
  $('hl-title').textContent = hlFilter ? '本书句子' : '全部收藏句子';
  $('hl-empty').hidden = list.length > 0;
  let html = '', lastBook = null;
  for (const h of list) {
    if (!hlFilter && h.bookName !== lastBook) { html += `<div class="group">${esc(h.bookName)}</div>`; lastBook = h.bookName; }
    html += `<div class="hl-item" data-id="${h.id}"><div class="q c-${h.c || 'huang'}">${esc(h.text).replace(/\n/g, '<br>')}</div>
      ${h.note ? `<div class="n">✎ ${esc(h.note)}</div>` : ''}
      ${(h.tags || []).length ? `<div class="tags">${h.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="m">${esc(h.chapterTitle)} · ${new Date(h.ts).toLocaleDateString()}</div>
      <div class="acts"><button data-a="card">🖼 分享卡片</button><button data-a="tag">🏷 标签</button><button data-a="go">原文</button><button data-a="copy">复制</button><button data-a="note">备注</button><button data-a="del">删除</button></div></div>`;
  }
  $('hl-list').innerHTML = html;
}
$('hl-list').onclick = async e => {
  const btn = e.target.closest('[data-a]'); if (!btn) return;
  const id = btn.closest('.hl-item').dataset.id, h = hlShown.find(x => x.id === id);
  if (btn.dataset.a === 'copy') copyText(h.text);
  if (btn.dataset.a === 'card') openCard(h);
  if (btn.dataset.a === 'tag') { if (await editTags(h)) openHighlights(hlFilter); }
  if (btn.dataset.a === 'note') { const n = prompt('备注：', h.note || ''); if (n !== null) { h.note = n; await DB.put('highlights', h); openHighlights(hlFilter); } }
  if (btn.dataset.a === 'del') { if (confirm('删除这条收藏？')) { await DB.del('highlights', id); openHighlights(hlFilter); } }
  if (btn.dataset.a === 'go') {
    book = await DB.get('books', h.bookId); if (!book) return toast('这本书已被移除');
    highlights = await DB.hlByBook(book.id); show('read'); $('r-title').textContent = book.name;
    $('v-read').classList.remove('immersive');
    loadChapter(h.chapterUrl, h.segs[0].p, 0);
  }
};
$('tag-bar').onclick = e => { const c = e.target.closest('[data-tag]'); if (c) { tagFilter = c.dataset.tag || null; openHighlights(hlFilter); } };
$('hl-back').onclick = async () => {
  if (hlFilter && book) { show('read'); } else { show('lib'); renderLib(); }
};
$('btn-all-hl').onclick = () => openHighlights(null);
$('hl-export').onclick = () => {
  if (!hlShown.length) return toast('没有可导出的内容');
  const txt = hlShown.map(h => `【${h.bookName} · ${h.chapterTitle}】\n${h.text}${h.note ? '\n备注：' + h.note : ''}`).join('\n\n———\n\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain;charset=utf-8' }));
  a.download = '收藏句子.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

// ================= 启动 =================
(async () => {
  try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js'); } catch {}
  await renderLib();
  showDaily();
  // 打开APP时自动回到上次阅读的书
  const last = localStorage.getItem('lastBook');
  const books = await DB.all('books');
  if (last && books.find(b => b.id === last) && !sessionStorage.getItem('opened')) { sessionStorage.setItem('opened', '1'); openBook(last); }
})();
// 目录
$('r-toc').onclick = () => {
  if (!book.chapters) return toast('这本书没有目录（用目录页网址添加才有）');
  $('toc-head').textContent = book.name + ' · 共 ' + book.chapters.length + ' 章';
  $('toc-list').innerHTML = book.chapters.map((c, i) => `<div data-i="${i}" class="${c.url === chapter.reqUrl ? 'cur' : ''}">${esc(c.title)}</div>`).join('');
  $('toc-modal').hidden = false;
  const cur = $('toc-list').querySelector('.cur'); if (cur) cur.scrollIntoView({ block: 'center' });
};
$('toc-list').onclick = e => { const d = e.target.closest('[data-i]'); if (!d) return; $('toc-modal').hidden = true; saveProgress(); loadChapter(book.chapters[+d.dataset.i].url); };
$('toc-close').onclick = () => $('toc-modal').hidden = true;
$('toc-modal').onclick = e => { if (e.target.id === 'toc-modal') $('toc-modal').hidden = true; };
const _open = openBook;
openBook = async function (id) { localStorage.setItem('lastBook', id); return _open(id); };


// ================= 标签 =================
async function editTags(h) {
  const cur = (h.tags || []).join(' ');
  const v = prompt('标签（用空格或逗号分隔，例如：金句 伏笔 人物）：', cur);
  if (v === null) return false;
  h.tags = [...new Set(v.split(/[\s,，、#]+/).map(s => s.trim()).filter(Boolean))].slice(0, 8);
  await DB.put('highlights', h);
  toast('标签已保存');
  return true;
}

// ================= 分享书卡 =================
const CARD_THEMES = [
  { name: '纸张', bg: '#f6f1e7', fg: '#2b2a27', sub: '#8a8478', accent: '#b4572b', pill: '#eadfca' },
  { name: '墨夜', bg: '#1b1d23', fg: '#e8e6e1', sub: '#8d909a', accent: '#e8a15f', pill: '#2c2f38' },
  { name: '青竹', bg: '#e4eed8', fg: '#25331f', sub: '#6f8562', accent: '#3f7a3a', pill: '#d2e3c0' },
  { name: '胭脂', bg: '#f7e4e2', fg: '#3a2523', sub: '#a07a77', accent: '#b8403a', pill: '#efcfcc' }
];
let cardH = null, cardTheme = 0;
const SERIF = '"Songti SC","Noto Serif SC","Noto Serif CJK SC","Source Han Serif SC","STSong","SimSun",serif';

function wrapText(ctx, text, maxW) {
  const lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width > maxW && line) { lines.push(line); line = ch; }
      else line += ch;
    }
    lines.push(line);
  }
  return lines;
}
function drawCard(h, t) {
  const cv = $('card-cv'), ctx = cv.getContext('2d');
  const W = 1080, PAD = 100, maxW = W - PAD * 2;
  // 按字数选字号
  const n = h.text.length;
  const fs = n <= 40 ? 64 : n <= 90 ? 54 : n <= 180 ? 46 : 38;
  const lh = Math.round(fs * 1.85);
  ctx.font = `${fs}px ${SERIF}`;
  const lines = wrapText(ctx, h.text, maxW);
  const tags = (h.tags || []).map(x => '#' + x);
  // 标签换行布局
  ctx.font = `30px ${SERIF}`;
  const pills = []; let px = 0, py = 0;
  for (const tg of tags) {
    const w = ctx.measureText(tg).width + 44;
    if (px + w > maxW) { px = 0; py += 64; }
    pills.push({ tg, x: px, y: py, w }); px += w + 14;
  }
  const tagH = pills.length ? py + 64 : 0;
  const textTop = 380, textH = lines.length * lh;
  const metaTop = textTop + textH + 80;
  const noteH = h.note ? 110 : 0;
  const H = Math.max(1350, metaTop + noteH + 200 + tagH + 150);
  cv.width = W; cv.height = H;
  // 背景
  ctx.fillStyle = t.bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = t.accent; ctx.globalAlpha = .35; ctx.lineWidth = 3;
  ctx.strokeRect(40, 40, W - 80, H - 80); ctx.globalAlpha = 1;
  // 大引号
  ctx.fillStyle = t.accent; ctx.font = `bold 260px ${SERIF}`; ctx.textBaseline = 'alphabetic';
  ctx.fillText('\u201C', PAD - 10, 330);
  // 正文
  ctx.fillStyle = t.fg; ctx.font = `${fs}px ${SERIF}`;
  lines.forEach((l, i) => ctx.fillText(l, PAD, textTop + fs + i * lh));
  // 备注
  let y = metaTop;
  if (h.note) {
    ctx.fillStyle = t.accent; ctx.font = `34px ${SERIF}`;
    wrapText(ctx, '✎ ' + h.note, maxW).slice(0, 2).forEach((l, i) => ctx.fillText(l, PAD, y + i * 48));
    y += noteH;
  }
  // 分割线
  ctx.fillStyle = t.accent; ctx.fillRect(PAD, y, 90, 6);
  // 书名 / 章节
  ctx.fillStyle = t.fg; ctx.font = `bold 48px ${SERIF}`;
  ctx.fillText('《' + h.bookName + '》', PAD, y + 90);
  ctx.fillStyle = t.sub; ctx.font = `34px ${SERIF}`;
  const ch = wrapText(ctx, h.chapterTitle || '', maxW)[0] || '';
  ctx.fillText(ch, PAD, y + 150);
  // 标签
  ctx.font = `30px ${SERIF}`;
  pills.forEach(p => {
    const x = PAD + p.x, yy = y + 190 + p.y;
    ctx.fillStyle = t.pill; ctx.beginPath(); ctx.roundRect(x, yy, p.w, 50, 25); ctx.fill();
    ctx.fillStyle = t.accent; ctx.fillText(p.tg, x + 22, yy + 35);
  });
  // 页脚
  ctx.fillStyle = t.sub; ctx.font = `28px ${SERIF}`;
  const d = new Date(h.ts);
  ctx.fillText(`收藏于 ${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`, PAD, H - 90);
  ctx.textAlign = 'right'; ctx.fillText('小说阅读 · 藏句', W - PAD, H - 90); ctx.textAlign = 'left';
}
function openCard(h) {
  if (!h) return;
  cardH = h;
  $('card-themes').innerHTML = CARD_THEMES.map((t, i) => `<button data-ct="${i}">${t.name}</button>`).join('');
  $('card-modal').hidden = false;
  drawCard(h, CARD_THEMES[cardTheme]);
}
$('card-themes').onclick = e => { const b = e.target.closest('[data-ct]'); if (b) { cardTheme = +b.dataset.ct; drawCard(cardH, CARD_THEMES[cardTheme]); } };
$('card-close').onclick = () => $('card-modal').hidden = true;
$('card-modal').onclick = e => { if (e.target.id === 'card-modal') $('card-modal').hidden = true; };
const cardBlob = () => new Promise(ok => $('card-cv').toBlob(ok, 'image/png'));
$('card-save').onclick = async () => {
  const blob = await cardBlob(), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `${cardH.bookName}-藏句.png`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000); toast('已保存图片');
};
$('card-share').onclick = async () => {
  const blob = await cardBlob();
  const file = new File([blob], `${cardH.bookName}-藏句.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: cardH.bookName }); } catch {}
  } else { toast('当前环境不支持直接分享，已改为保存图片'); $('card-save').onclick(); }
};


// ================= 离线：下载整本 / 导出 / 导入 =================
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function serverAlive() {
  try { const r = await fetch('/api/ping', { cache: 'no-store', signal: AbortSignal.timeout(2000) }); return r.ok && (await r.json()).ok; } catch { return false; }
}
let downloading = false;
async function downloadBook(id, btn) {
  if (downloading) return toast('正在下载中，请稍等');
  if (!(await serverAlive())) return alert('连不上电脑上的服务。\n请先在电脑运行“启动.bat”，手机连同一个 WiFi，再点下载。');
  const b = await DB.get('books', id);
  const have = new Set(await DB.keys('chapters'));
  const todo = b.chapters.filter(c => !have.has(c.url));
  const total = b.chapters.length;
  let done = total - todo.length, fail = 0;
  downloading = true; btn.disabled = true;
  const upd = () => btn.textContent = `下载中 ${done}/${total}`; upd();
  const worker = async () => {
    while (todo.length) {
      const c = todo.shift(); let ok = false;
      for (let t = 0; t < 3 && !ok; t++) {
        try { await fetchChapter(c.url); ok = true; } catch { await sleep(800 * (t + 1)); }
      }
      ok ? done++ : fail++; upd();
      await sleep(150);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  downloading = false;
  try { await navigator.storage.persist(); } catch {}
  toast(fail ? `完成，但有 ${fail} 章失败，可再点一次重试` : '全书已下载，可以离线阅读了 ✓');
  renderLib();
}

async function exportBook(id) {
  const b = await DB.get('books', id);
  const chapters = []; let missing = 0;
  for (const c of b.chapters) {
    const d = await DB.get('chapters', c.url);
    if (!d) missing++;
    chapters.push({ title: c.title, url: c.url, paragraphs: d ? d.data.paragraphs : null });
  }
  if (missing && !confirm(`还有 ${missing} 章没下载，导出文件里不会包含它们。继续导出？`)) return;
  const file = { format: 'novel-reader-book', v: 1, name: b.name, startUrl: b.startUrl, chapters, highlights: await DB.hlByBook(id), pos: b.pos };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  a.download = `${b.name}.novelbook.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('已导出，可发给手机或存起来备份');
}

$('btn-import').onclick = () => $('import-file').click();
$('import-file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.format !== 'novel-reader-book') throw new Error('不是本App导出的书籍文件');
    const books = await DB.all('books');
    let b = books.find(x => x.startUrl === j.startUrl);
    if (!b) b = { id: uid(), name: j.name, startUrl: j.startUrl, pos: j.pos || { url: j.chapters[0].url, para: 0, frac: 0, title: '' } };
    const valid = j.chapters.filter(c => c.paragraphs);          // 跳过没有正文的条目（如“简介”页）
    if (!valid.length) throw new Error('文件里没有可读的章节');
    b.chapters = valid.map(c => ({ title: c.title, url: c.url })); b.updated = Date.now(); b.autoName = false;
    if (!b.pos || !valid.some(c => c.url === b.pos.url)) b.pos = { url: valid[0].url, para: 0, frac: 0, title: '' };
    await DB.put('books', b);
    for (const c of valid) await DB.put('chapters', { key: c.url, data: { url: c.url, title: c.title, book: j.name, paragraphs: c.paragraphs, next: null, prev: null, toc: null } });
    for (const h of j.highlights || []) { h.bookId = b.id; await DB.put('highlights', h); }
    try { await navigator.storage.persist(); } catch {}
    toast(`已导入《${j.name}》共 ${j.chapters.length} 章`); renderLib();
  } catch (err) { alert('导入失败：' + err.message); }
};


// ================= 搜索 =================
let srFrom = 'lib', srScope = 'all', srTimer, srToken = 0;
function srRenderScope() {
  $('sr-scope').querySelector('[data-s=book]').hidden = !(srFrom === 'read' && book);
  $('sr-scope').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.s === srScope));
}
function openSearch(from) {
  srFrom = from; srScope = from === 'read' ? 'book' : 'all';
  if (from === 'read') saveProgress();
  show('search'); $('sr-q').value = ''; $('sr-list').innerHTML = ''; $('sr-info').textContent = '输入想找的句子或词语，在已下载的书里查找';
  srRenderScope(); setTimeout(() => $('sr-q').focus(), 60);
}
$('btn-search').onclick = () => openSearch('lib');
$('r-search').onclick = () => openSearch('read');
$('sr-back').onclick = () => { if (srFrom === 'read' && book) show('read'); else { show('lib'); renderLib(); } };
$('sr-scope').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; srScope = b.dataset.s; srRenderScope(); runSearch(); };
$('sr-q').oninput = () => { clearTimeout(srTimer); srTimer = setTimeout(runSearch, 300); };
$('sr-q').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(srTimer); runSearch(); $('sr-q').blur(); } };

function snippet(text, idx, len) {
  const s = Math.max(0, idx - 35), e = Math.min(text.length, idx + len + 70);
  return (s > 0 ? '…' : '') + esc(text.slice(s, idx)) + '<mark>' + esc(text.slice(idx, idx + len)) + '</mark>' + esc(text.slice(idx + len, e)) + (e < text.length ? '…' : '');
}
async function runSearch() {
  const q = $('sr-q').value.trim().replace(/\s+/g, ' '), token = ++srToken, MAX = 200;
  if (!q) { $('sr-list').innerHTML = ''; $('sr-info').textContent = '输入想找的句子或词语，在已下载的书里查找'; return; }
  const ql = q.toLowerCase(); let html = '', count = 0;
  if (srScope === 'hl') {
    const list = (await DB.all('highlights')).sort((a, b) => b.ts - a.ts).filter(h =>
      (h.text + ' ' + (h.note || '') + ' ' + (h.tags || []).join(' ') + ' ' + h.bookName).toLowerCase().includes(ql));
    count = list.length;
    html = list.slice(0, MAX).map(h => { const i = h.text.toLowerCase().indexOf(ql);
      return `<div class="sr-item" data-hl="${h.id}"><div class="q">${i >= 0 ? snippet(h.text, i, q.length) : esc(h.text)}</div>${h.note ? `<div class="m">✎ ${esc(h.note)}</div>` : ''}<div class="m">《${esc(h.bookName)}》· ${esc(h.chapterTitle)}</div></div>`; }).join('');
  } else {
    const books = srScope === 'book' ? [book] : await DB.all('books');
    const cache = new Map((await DB.all('chapters')).map(x => [x.key, x.data]));
    outer: for (const b of books) {
      if (!b || !b.chapters) continue;
      for (const c of b.chapters) {
        const d = cache.get(c.url); if (!d) continue;
        for (let i = 0; i < d.paragraphs.length; i++) {
          const idx = d.paragraphs[i].toLowerCase().indexOf(ql);
          if (idx < 0) continue;
          count++;
          if (count <= MAX) html += `<div class="sr-item" data-b="${b.id}" data-u="${esc(c.url)}" data-i="${i}"><div class="q">${snippet(d.paragraphs[i], idx, q.length)}</div><div class="m">《${esc(b.name)}》· ${esc(c.title)}</div></div>`;
          else break outer;
        }
      }
    }
  }
  if (token !== srToken) return;
  $('sr-list').innerHTML = html;
  $('sr-info').textContent = !count ? '没有找到。换个词，或试试只搜几个字' : count > MAX ? `结果很多，只显示前 ${MAX} 处，请输入更具体的词` : `找到 ${count} 处`;
}
$('sr-list').onclick = async e => {
  const it = e.target.closest('.sr-item'); if (!it) return;
  if (it.dataset.hl) {
    const h = (await DB.all('highlights')).find(x => x.id === it.dataset.hl);
    if (h) openBookAt(h.bookId, h.chapterUrl, h.segs[0].p);
  } else openBookAt(it.dataset.b, it.dataset.u, +it.dataset.i);
};
async function openBookAt(id, url, para) {
  book = await DB.get('books', id); if (!book) return toast('这本书已被移除');
  localStorage.setItem('lastBook', id);
  highlights = await DB.hlByBook(id); show('read'); $('r-title').textContent = book.name;
  flashPara = para; await loadChapter(url, para, 0);
}


// ================= 翻页动画 =================
function makeFlip(dir) {
  const wrap = document.createElement('div'); wrap.className = 'flip-wrap';
  const shade = document.createElement('div'); shade.className = 'flip-shade' + (dir === 'prev' ? ' rev' : '');
  const pg = document.createElement('div'); pg.className = 'flip' + (dir === 'prev' ? ' rev' : '');
  const sc = scroller.cloneNode(true); sc.id = 'flip-scroll';
  const fb = sc.querySelector('#r-body'); if (fb) fb.id = 'flip-body';
  sc.style.paddingTop = getComputedStyle(scroller).paddingTop;
  pg.appendChild(sc); wrap.append(shade, pg);
  $('v-read').appendChild(wrap);
  sc.scrollTop = scroller.scrollTop;
  return wrap;
}
async function turnPage(dir, fn) {
  if (!prefs.flip || matchMedia('(prefers-reduced-motion: reduce)').matches) return fn();
  const wrap = makeFlip(dir);
  try { await fn(); } catch (e) { wrap.remove(); throw e; }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  wrap.classList.add('go');
  setTimeout(() => wrap.remove(), 950);
}

// ================= 播放：自动滚动 + 朗读 =================
const play = { mode: null, paused: false };
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on) { if (!wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } }
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && play.mode && !play.paused) keepAwake(true); });

function topParaIndex() {
  const top = scroller.scrollTop; let idx = 0;
  for (const p of body.querySelectorAll('p[data-i]')) { idx = +p.dataset.i; if (p.offsetTop + p.offsetHeight > top + 4) break; }
  return idx;
}
function playUi() {
  const run = !!play.mode;
  $('play-pill').hidden = !run;
  $('play-pill').textContent = play.paused ? '▶ 继续' : '⏸ 暂停';
  $('auto-toggle').textContent = play.mode === 'auto' ? '■ 停止滚动' : '▶ 开始滚动';
  $('tts-toggle').textContent = play.mode === 'tts' ? '■ 停止朗读' : '▶ 开始朗读';
}
function stopPlay() {
  cancelAnimationFrame(autoRaf); autoRaf = 0; autoTurning = false;
  tts.gen++; try { if (TTS_OK) speechSynthesis.cancel(); } catch {}
  clearTimeout(sleepT);
  document.querySelectorAll('#r-body p.speaking').forEach(p => p.classList.remove('speaking'));
  play.mode = null; play.paused = false; keepAwake(false); playUi();
}
function pausePlay() {
  if (!play.mode || play.paused) return;
  play.paused = true; keepAwake(false);
  if (play.mode === 'auto') { cancelAnimationFrame(autoRaf); autoRaf = 0; }
  else { tts.gen++; try { speechSynthesis.cancel(); } catch {} }
  playUi();
}
function resumePlay() {
  if (!play.mode || !play.paused) return;
  play.paused = false; keepAwake(true);
  if (play.mode === 'auto') { autoLast = performance.now(); autoRaf = requestAnimationFrame(autoLoop); }
  else ttsStart(tts.cur.i, tts.cur.k);
  playUi();
}
$('play-pill').onclick = () => play.paused ? resumePlay() : pausePlay();
$('r-play').onclick = () => { const p = $('play-panel'); p.hidden = !p.hidden; if (!p.hidden) { $('v-read').classList.remove('immersive'); syncPanel(); } };
$('pp-close').onclick = () => $('play-panel').hidden = true;
document.querySelectorAll('[data-pt]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-pt]').forEach(x => x.classList.toggle('on', x === b));
  $('pp-auto').hidden = b.dataset.pt !== 'auto'; $('pp-tts').hidden = b.dataset.pt !== 'tts';
});

// ---- 自动滚动 ----
let autoRaf = 0, autoAcc = 0, autoLast = 0, touching = false, touchTimer, autoTurning = false;
function selActive() { const s = window.getSelection(); return !!(s && !s.isCollapsed); }
function autoInfoText() {
  const fs = prefs.size, lhPx = fs * prefs.line, cpl = Math.max(8, Math.floor(body.clientWidth / fs));
  const cpm = Math.round(prefs.autoSpeed / lhPx * cpl * 60 / 10) * 10;
  return `≈ ${cpm} 字/分钟`;
}
function syncPanel() {
  $('auto-speed').value = prefs.autoSpeed; $('auto-info').textContent = autoInfoText();
  $('tts-rate').value = prefs.ttsRate; $('tts-rate-v').textContent = prefs.ttsRate.toFixed(2) + '×';
  $('tts-pitch').value = prefs.ttsPitchD; $('tts-pitch-n').value = prefs.ttsPitchN;
  $('tts-rate-d').value = prefs.ttsRateD; $('tts-rate-d-v').textContent = prefs.ttsRateD.toFixed(2) + '×'; $('tts-emo').checked = !!prefs.ttsEmo;
  playUi();
}
$('auto-speed').oninput = e => { prefs.autoSpeed = +e.target.value; applyPrefs(); $('auto-info').textContent = autoInfoText(); };
function startAuto() {
  stopPlay(); play.mode = 'auto'; play.paused = false; autoAcc = 0; autoLast = performance.now();
  $('v-read').classList.add('immersive'); keepAwake(true); playUi();
  autoRaf = requestAnimationFrame(autoLoop);
  toast('开始自动滚动，点屏幕可调出面板调速度');
}
$('auto-toggle').onclick = () => play.mode === 'auto' ? stopPlay() : startAuto();
function autoLoop(ts) {
  if (play.mode !== 'auto' || play.paused) return;
  const dt = Math.min(0.1, (ts - autoLast) / 1000); autoLast = ts;
  if (!touching && !selActive() && !autoTurning) {
    autoAcc += prefs.autoSpeed * dt;
    const dpr = window.devicePixelRatio || 1, step = Math.floor(autoAcc * dpr) / dpr;
    if (step > 0) { scroller.scrollTop += step; autoAcc -= step; }
    const end = body.querySelector('.end');
    if (end && end.getBoundingClientRect().top < scroller.getBoundingClientRect().top + scroller.clientHeight * 0.35) {
      if (chapter.next) { autoTurning = true; Promise.resolve(goNext()).finally(() => { autoTurning = false; autoAcc = 0; }); }
      else { stopPlay(); toast('已读到最后一章'); return; }
    }
  }
  autoRaf = requestAnimationFrame(autoLoop);
}
const holdTouch = () => { touching = true; clearTimeout(touchTimer); };
const freeTouch = () => { clearTimeout(touchTimer); touchTimer = setTimeout(() => touching = false, 1500); };
scroller.addEventListener('touchstart', holdTouch, { passive: true });
scroller.addEventListener('touchend', freeTouch, { passive: true });
scroller.addEventListener('touchcancel', freeTouch, { passive: true });
scroller.addEventListener('wheel', () => { holdTouch(); freeTouch(); }, { passive: true });

// ---- 朗读：旁白 / 对白分开声 ----
const TTS_OK = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const tts = { gen: 0, cur: { i: 0, k: 0 } };
let sleepT;
if (!TTS_OK) $('pt-tts').hidden = true;

// 按引号把一段拆成 旁白/对白
function ttsSegments(text) {
  const re = /“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|“[^”]*$/g;
  const out = []; let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: text.slice(last, m.index), d: false });
    out.push({ t: m[0], d: true }); last = re.lastIndex;
  }
  if (last < text.length) out.push({ t: text.slice(last), d: false });
  return out;
}
// 再切成适合朗读引擎的小块（过长的句子有的引擎会中途停）
function ttsChunks(text) {
  const res = [];
  for (const s of ttsSegments(text)) {
    const clean = s.t.replace(/[“”「」『』"]/g, '').trim();
    if (!clean) continue;
    const parts = clean.match(/[^。！？!?；;…，,、：:]+[。！？!?；;…，,、：:]*|[。！？!?；;…，,、：:]+/g) || [clean];
    let buf = '';
    for (const p of parts) { if (buf && (buf + p).length > 70) { res.push({ t: buf, d: s.d }); buf = p; } else buf += p; }
    if (buf) res.push({ t: buf, d: s.d });
  }
  return res.filter(c => /[一-鿿A-Za-z0-9]/.test(c.t));
}
const ttsVoices = () => TTS_OK ? speechSynthesis.getVoices().filter(v => /^(zh|cmn|yue)/i.test(v.lang)) : [];
function fillVoices() {
  if (!TTS_OK) return;
  const vs = ttsVoices();
  const mk = (sel, cur, first) => { sel.innerHTML = `<option value="">${first}</option>` + vs.map(v => `<option value="${esc(v.voiceURI)}">${esc(v.name)} (${esc(v.lang)})</option>`).join(''); sel.value = cur; };
  mk($('tts-v-n'), prefs.voiceN, '系统默认中文'); mk($('tts-v-d'), prefs.voiceD, '与旁白相同（用音调区分）');
}
if (TTS_OK) { fillVoices(); speechSynthesis.addEventListener('voiceschanged', fillVoices); }
const pickVoice = uri => uri ? (speechSynthesis.getVoices().find(v => v.voiceURI === uri) || null) : null;
$('tts-v-n').onchange = e => { prefs.voiceN = e.target.value; applyPrefs(); };
$('tts-v-d').onchange = e => { prefs.voiceD = e.target.value; applyPrefs(); };
$('tts-pitch').oninput = e => { prefs.ttsPitchD = +e.target.value; applyPrefs(); };
$('tts-pitch-n').oninput = e => { prefs.ttsPitchN = +e.target.value; applyPrefs(); };
$('tts-rate-d').oninput = e => { prefs.ttsRateD = +e.target.value; $('tts-rate-d-v').textContent = prefs.ttsRateD.toFixed(2) + '×'; applyPrefs(); };
$('tts-emo').onchange = e => { prefs.ttsEmo = e.target.checked; applyPrefs(); };
document.querySelectorAll('[data-pn]').forEach(b => b.onclick = () => { prefs.ttsPitchN = +b.dataset.pn; applyPrefs(); syncPanel(); });
document.querySelectorAll('[data-pd]').forEach(b => b.onclick = () => { prefs.ttsPitchD = +b.dataset.pd; applyPrefs(); syncPanel(); });
// 试听
function ttsTry(d) {
  if (play.mode === 'tts' && !play.paused) return toast('请先暂停或停止朗读，再试听');
  try { speechSynthesis.cancel(); } catch {}
  const u = ttsUtter(d ? '“你可知道，我等了你多久？”' : '月色清冷，山风拂过窗棂。', d);
  setTimeout(() => speechSynthesis.speak(u), 80);
}
$('tts-try-n').onclick = () => ttsTry(false);
$('tts-try-d').onclick = () => ttsTry(true);
// 语气：按句末标点微调语速/音调；停顿：按标点留白
function ttsEmo(t) {
  if (!prefs.ttsEmo) return { r: 1, p: 1 };
  if (/[！!]$/.test(t)) return { r: 1.06, p: 1.08 };
  if (/[？?]$/.test(t)) return { r: 1, p: 1.1 };
  if (/(…|\.\.\.)$/.test(t)) return { r: 0.9, p: 0.97 };
  return { r: 1, p: 1 };
}
function ttsDelay(t) {
  if (!prefs.ttsEmo) return 0;
  if (/(…|\.\.\.)$/.test(t)) return 330;
  if (/[！!？?]$/.test(t)) return 170;
  if (/。$/.test(t)) return 120;
  if (/[；;：:]$/.test(t)) return 100;
  if (/[，,、]$/.test(t)) return 50;
  return 0;
}
function ttsUtter(text, d) {
  const u = new SpeechSynthesisUtterance(text);
  const v = d ? (pickVoice(prefs.voiceD) || pickVoice(prefs.voiceN)) : pickVoice(prefs.voiceN);
  u.lang = v ? v.lang : 'zh-CN'; if (v) u.voice = v;
  const e = ttsEmo(text), clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  u.rate = clamp(prefs.ttsRate * (d ? prefs.ttsRateD : 1) * e.r, 0.4, 2.5);
  u.pitch = clamp((d ? prefs.ttsPitchD : prefs.ttsPitchN) * e.p, 0.1, 2);
  return u;
}
$('tts-rate').oninput = e => { prefs.ttsRate = +e.target.value; $('tts-rate-v').textContent = prefs.ttsRate.toFixed(2) + '×'; applyPrefs(); };
$('tts-timer').onchange = () => setSleep();
function setSleep() {
  clearTimeout(sleepT); const m = +$('tts-timer').value;
  if (m > 0 && play.mode === 'tts') sleepT = setTimeout(() => { stopPlay(); toast('定时时间到，已停止朗读'); }, m * 60000);
}
function startTts() {
  if (!chapter) return;
  if (!ttsVoices().length) toast('没找到中文语音，将使用系统默认；可在手机设置里下载中文语音');
  stopPlay(); play.mode = 'tts'; play.paused = false; keepAwake(true); setSleep(); playUi();
  ttsStart(topParaIndex());
}
$('tts-toggle').onclick = () => play.mode === 'tts' ? stopPlay() : startTts();

function ttsStart(i, k = 0) {
  try { speechSynthesis.cancel(); } catch {}
  const gen = ++tts.gen;
  setTimeout(() => speakPara(i, gen, k), 80);   // cancel 后稍等，避免部分浏览器吞掉下一句
}
function markSpeaking(i) {
  body.querySelectorAll('p.speaking').forEach(p => p.classList.remove('speaking'));
  const p = body.querySelector(`p[data-i="${i}"]`); if (!p) return;
  p.classList.add('speaking');
  const top = scroller.scrollTop, h = scroller.clientHeight;
  if (!touching && (p.offsetTop < top + 10 || p.offsetTop + p.offsetHeight > top + h * 0.8)) scroller.scrollTo({ top: Math.max(0, p.offsetTop - h * 0.2), behavior: 'smooth' });
}
function speakPara(i, gen, startK = 0) {
  if (gen !== tts.gen || play.mode !== 'tts') return;
  if (i >= chapter.paragraphs.length) return ttsNextChapter(gen);
  markSpeaking(i);
  const chunks = ttsChunks(chapter.paragraphs[i]); let k = startK;
  const next = () => {
    if (gen !== tts.gen) return;
    if (k >= chunks.length) { const dl = prefs.ttsEmo ? 320 : 0; return dl ? setTimeout(() => speakPara(i + 1, gen), dl) : speakPara(i + 1, gen); }
    const c = chunks[k]; tts.cur = { i, k }; k++;
    const u = ttsUtter(c.t, c.d);
    const after = () => { const dl = ttsDelay(c.t); dl ? setTimeout(next, dl) : next(); };
    u.onend = after;
    u.onerror = e => { if (e.error === 'interrupted' || e.error === 'canceled') return; after(); };
    speechSynthesis.speak(u);
  };
  next();
}
function ttsNextChapter(gen) {
  if (gen !== tts.gen) return;
  if (chapter.next) goNext();                 // 换章后 loadChapter 会接着朗读
  else { stopPlay(); toast('已读到最后一章'); }
}


// ================= 每日一句 =================
let dailyH = null, dailyTimer;
async function showDaily() {
  if (!prefs.daily || sessionStorage.getItem('daily')) return;
  sessionStorage.setItem('daily', '1');
  const all = await DB.all('highlights'); if (!all.length) return;
  const d = new Date(), seed = d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();   // 同一天是同一句
  dailyH = all.sort((a, b) => a.ts - b.ts)[seed % all.length];
  $('daily-text').textContent = dailyH.text.length > 160 ? dailyH.text.slice(0, 160) + '……' : dailyH.text;
  $('daily-from').textContent = `——《${dailyH.bookName}》· ${dailyH.chapterTitle || ''}`;
  $('daily').classList.remove('out'); $('daily').hidden = false;
  dailyTimer = setTimeout(closeDaily, 9000);
}
function closeDaily() {
  clearTimeout(dailyTimer); if ($('daily').hidden) return;
  $('daily').classList.add('out'); setTimeout(() => { $('daily').hidden = true; }, 700);
}
$('daily-close').onclick = closeDaily;
$('daily').onclick = e => { if (e.target.id === 'daily' || e.target.closest('.daily-card') && !e.target.closest('button')) closeDaily(); };
$('daily-go').onclick = () => { closeDaily(); if (dailyH) openBookAt(dailyH.bookId, dailyH.chapterUrl, dailyH.segs[0].p); };
