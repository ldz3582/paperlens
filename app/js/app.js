// PaperLens 主应用
import {
  $, $$, h, uid, debounce, throttle, clamp, fmtBytes, fmtDate, escapeHtml,
  download, copyText, toast, mdToHtml, sentenceAround, canonicalModelId,
} from './util.js';
import { Docs, Notes, Vocab, Cache, settings, persistSettings } from './store.js';
import { Viewer, inspectPdf } from './viewer.js';
import {
  translateTexts, translateOne, lookupWord, providerLabel, resolveProvider,
  primeTranslator, browserAvailable, PROVIDERS, hasChinese, getCachedTranslation,
} from './translate.js';
import { aiReady, chatStream, PROMPTS, buildPaperContext } from './ai.js';
import { apiFetch } from './net.js';

const APP_VERSION = '1.0.3';
const $id = (id) => document.getElementById(id);

const state = {
  docs: [],
  filter: '',
  doc: null,
  viewer: null,
  notes: [],
  vocab: [],
  translations: new Map(),
  allParagraphs: null,
  trBusy: false,
  trAbort: null,
  trToken: 0,
  overlay: false,
  currentPage: 1,
  scrollRatio: 0,
  selection: null,
  selectionParagraph: null,
  selToken: 0,
  aiBusy: false,
  aiAbort: null,
  aiMessages: [],
  rightTab: 'translate',
  leftTab: 'outline',
  modalStack: [],
  allPromise: null,
  searchToken: 0,
  autoTranslating: false,
};

let els = {};
const ICON_NS = 'http://www.w3.org/2000/svg';

function icon(name) {
  const svg = document.createElementNS(ICON_NS, 'svg');
  const use = document.createElementNS(ICON_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function iconBtn(name, title, onclick, cls = 'icon-btn sm') {
  const b = h('button', { class: cls, title, type: 'button' }, icon(name));
  if (onclick) b.addEventListener('click', onclick);
  return b;
}

function pill(text, cls = '') {
  return h('span', { class: `pill ${cls}`, text });
}

// ============ 启动 ============
init();

async function init() {
  els = {
    viewHome: $id('viewHome'),
    viewReader: $id('viewReader'),
    topbarDoc: $id('topbarDoc'),
    docTitle: $id('docTitle'),
    docSub: $id('docSub'),
    homeActions: $id('homeActions'),
    readerActions: $id('readerActions'),
    providerChip: $id('providerChip'),
    leftPanel: $id('leftPanel'),
    rightPanel: $id('rightPanel'),
    leftTabs: $id('leftTabs'),
    rightTabs: $id('rightTabs'),
    outlineList: $id('outlineList'),
    notesList: $id('notesList'),
    notesBadge: $id('notesBadge'),
    searchResults: $id('searchResults'),
    docSearchInput: $id('docSearchInput'),
    pdfScroll: $id('pdfScroll'),
    pages: $id('pages'),
    pageInput: $id('pageInput'),
    pageTotal: $id('pageTotal'),
    zoomLabel: $id('zoomLabel'),
    readProgressBar: $id('readProgressBar'),
    trStatus: $id('trStatus'),
    trBar: $id('trBar'),
    trList: $id('trList'),
    aiChat: $id('aiChat'),
    aiInput: $id('aiInput'),
    vocabList: $id('vocabList'),
    vocabSearch: $id('vocabSearch'),
    selPopup: $id('selPopup'),
    modalRoot: $id('modalRoot'),
    docGrid: $id('docGrid'),
    docCount: $id('docCount'),
    emptyLib: $id('emptyLib'),
    librarySearch: $id('librarySearch'),
    fileInput: $id('fileInput'),
    dropzone: $id('dropzone'),
    dropOverlay: $id('dropOverlay'),
    btnTranslateAll: $id('btnTranslateAll'),
    btnOverlay: $id('btnOverlay'),
  };

  applyTheme();
  bindTopbar();
  bindHome();
  bindReader();
  bindKeyboard();
  bindDrop();
  bindTranslatorProgress();

  const fixedModel = canonicalModelId(settings.ai.baseUrl, settings.ai.model);
  if (fixedModel && fixedModel !== settings.ai.model) {
    settings.ai.model = fixedModel;
    persistSettings();
  }

  state.vocab = await Vocab.list();
  renderVocab();
  await refreshLibrary();

  if (window.innerWidth < 760) els.rightPanel.classList.add('collapsed');

  const params = new URLSearchParams(location.search);
  const docId = params.get('doc');
  if (docId) {
    const page = Number(params.get('page')) || 0;
    const doc = await Docs.get(docId);
    if (doc) openDoc(docId, page);
  }

  window.__PL = { state, settings, viewer: () => state.viewer };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveProgressNow();
  });
  window.addEventListener('beforeunload', () => { saveProgressNow(); });
}

// ============ 主题 / 顶栏 ============
function applyTheme() {
  const t = settings.theme;
  const dark = t === 'dark' || (t === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

function updateProviderChip() {
  els.providerChip.textContent = providerLabel(settings.provider);
  els.providerChip.title = `当前翻译引擎：${providerLabel(settings.provider)}（可在设置中修改）`;
}

function bindTopbar() {
  const brand = $id('brand');
  brand.addEventListener('click', () => { if (state.doc) closeReader(); });
  brand.addEventListener('keydown', (e) => { if (e.key === 'Enter') brand.click(); });
  $id('btnBack').addEventListener('click', closeReader);
  $id('btnSettingsHome').addEventListener('click', () => openSettings('translation'));
  $id('btnSettings').addEventListener('click', () => openSettings('translation'));
  $id('btnExport').addEventListener('click', openExportMenu);
  $id('btnTranslatePage').addEventListener('click', () => {
    primeTranslator().catch(() => {});
    translatePage(state.currentPage, { force: false });
  });
  els.btnOverlay.addEventListener('click', toggleOverlay);
  $id('btnHeroSettings').addEventListener('click', () => openSettings('translation'));
}

// ============ 首页 / 文献库 ============
function bindHome() {
  for (const id of ['btnImport', 'btnImport2', 'btnImport3']) {
    const b = $id(id);
    if (b) b.addEventListener('click', () => els.fileInput.click());
  }
  els.fileInput.addEventListener('change', async () => {
    const files = [...els.fileInput.files];
    els.fileInput.value = '';
    await importFiles(files);
  });
  els.librarySearch.addEventListener('input', debounce(() => {
    state.filter = els.librarySearch.value.trim().toLowerCase();
    renderDocs();
  }, 150));
  els.dropzone.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    els.fileInput.click();
  });
}

async function refreshLibrary() {
  state.docs = await Docs.list();
  renderDocs();
}

function renderDocs() {
  const grid = els.docGrid;
  grid.textContent = '';
  let docs = state.docs;
  if (state.filter) {
    docs = docs.filter((d) => `${d.title} ${(d.tags || []).join(' ')}`.toLowerCase().includes(state.filter));
  }
  els.docCount.textContent = String(state.docs.length);
  els.emptyLib.hidden = state.docs.length > 0;
  grid.hidden = state.docs.length === 0;
  for (const doc of docs) {
    grid.append(docCard(doc));
  }
}

function coverLetter(title) {
  const t = (title || '').trim();
  if (!t) return 'PDF';
  if (/^[\u4e00-\u9fa5]/.test(t)) return t.slice(0, 2);
  const words = t.match(/[A-Za-z]+/g) || [];
  return (words.slice(0, 2).map((w) => w[0]).join('') || 'PDF').toUpperCase();
}

function docCard(doc) {
  const pct = doc.pages ? clamp(Math.round(((doc.page || 1) / doc.pages) * 100), 0, 100) : 0;
  const card = h('div', { class: 'doc-card', role: 'button', tabindex: '0' },
    h('div', { class: 'doc-cover' }, h('b', { text: coverLetter(doc.title) })),
    h('div', { class: 'doc-progress' }, h('i', { style: { width: `${pct}%` } })),
    h('div', { class: 'doc-info' },
      h('b', { text: doc.title, title: doc.title }),
      h('div', { class: 'doc-meta' },
        h('span', { text: doc.pages ? `${doc.pages} 页` : 'PDF' }),
        h('i', { class: 'dot-sep' }),
        h('span', { text: doc.lastReadAt ? `上次阅读 ${fmtDate(doc.lastReadAt)}` : `导入于 ${fmtDate(doc.addedAt)}` })),
      doc.tags && doc.tags.length ? h('div', { class: 'tag-row' }, ...doc.tags.slice(0, 3).map((t) => h('span', { class: 'tag', text: t }))) : null),
  );
  card.append(iconBtn('menu', '文献信息', (e) => { e.stopPropagation(); openDocMenu(doc); }, 'icon-btn sm card-menu'));
  card.addEventListener('click', (e) => {
    if (e.target.closest('.card-menu')) return;
    openDoc(doc.id);
  });
  card.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDoc(doc.id); });
  return card;
}

async function importFiles(files) {
  const pdfs = files.filter((f) => f && (/\.pdf$/i.test(f.name) || f.type === 'application/pdf'));
  if (!pdfs.length) { toast('请选择 PDF 文件', 'error'); return; }
  let first = null;
  for (const f of pdfs) {
    try {
      let meta = { pages: 0, title: '', author: '' };
      try { meta = await inspectPdf(await f.arrayBuffer()); } catch { /* 元数据失败不影响导入 */ }
      const doc = await Docs.add(f, {
        title: meta.title || f.name.replace(/\.pdf$/i, ''),
        author: meta.author || '',
        pages: meta.pages || 0,
      });
      if (!first) first = doc;
    } catch (e) {
      console.error(e);
      toast(`导入 ${f.name} 失败：${e.message}`, 'error');
    }
  }
  await refreshLibrary();
  if (first) {
    toast(pdfs.length > 1 ? `已导入 ${pdfs.length} 篇文献` : '导入成功', 'success');
    openDoc(first.id);
  }
}

function openDocMenu(doc) {
  const titleInput = h('input', { class: 'input', value: doc.title });
  const tagsInput = h('input', { class: 'input', value: (doc.tags || []).join(', '), placeholder: '用逗号分隔，例如：Transformer, NLP' });
  const { close } = openModal({
    title: '文献信息',
    body: h('div', {},
      h('div', { class: 'form-row' }, h('label', { text: '标题' }), titleInput),
      h('div', { class: 'form-row' }, h('label', { text: '标签' }), tagsInput),
      h('div', { class: 'form-row' },
        h('div', { class: 'hint', text: `文件：${doc.fileName} · ${fmtBytes(doc.size)} · ${doc.pages || '?'} 页 · 导入于 ${fmtDate(doc.addedAt)}` })),
    ),
    footer: [
      h('button', { class: 'btn btn-danger', onclick: async () => {
        if (!confirm(`确定删除《${doc.title}》？笔记会一并删除，且不可恢复。`)) return;
        await Docs.remove(doc.id);
        close();
        if (state.doc && state.doc.id === doc.id) closeReader();
        await refreshLibrary();
        toast('已删除');
      }, text: '删除' }),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => close(), text: '取消' }),
      h('button', { class: 'btn btn-primary', onclick: async () => {
        doc.title = titleInput.value.trim() || doc.title;
        doc.tags = tagsInput.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
        await Docs.save(doc);
        close();
        if (state.doc && state.doc.id === doc.id) { state.doc.title = doc.title; state.doc.tags = doc.tags; updateReaderChrome(); }
        await refreshLibrary();
        toast('已保存', 'success');
      }, text: '保存' }),
    ],
  });
}

// ============ 阅读器 ============
function bindReader() {
  $id('btnPrevPage').addEventListener('click', () => state.viewer && state.viewer.scrollToPage(state.currentPage - 1));
  $id('btnNextPage').addEventListener('click', () => state.viewer && state.viewer.scrollToPage(state.currentPage + 1));
  els.pageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const n = Number(els.pageInput.value);
      if (n) state.viewer && state.viewer.scrollToPage(n);
      els.pageInput.blur();
    }
  });
  $id('btnZoomIn').addEventListener('click', () => zoomBy(1.15));
  $id('btnZoomOut').addEventListener('click', () => zoomBy(1 / 1.15));
  $id('btnFit').addEventListener('click', () => {
    if (!state.viewer) return;
    state.viewer.setScale(state.viewer.fitWidthScale(), { keepFit: true });
    updateZoomLabel();
  });
  $id('btnToggleLeft').addEventListener('click', () => {
    els.leftPanel.classList.toggle('collapsed');
    $id('btnToggleLeft').classList.toggle('active', !els.leftPanel.classList.contains('collapsed'));
  });
  $id('btnToggleRight').addEventListener('click', () => {
    els.rightPanel.classList.toggle('collapsed');
    $id('btnToggleRight').classList.toggle('active', !els.rightPanel.classList.contains('collapsed'));
    if (!els.rightPanel.classList.contains('collapsed') && state.rightTab === 'translate') renderTranslationPanel();
  });

  els.leftTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (tab) setLeftTab(tab.dataset.tab);
  });
  els.rightTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (tab) setRightTab(tab.dataset.tab);
  });

  els.btnTranslateAll.addEventListener('click', () => { primeTranslator().catch(() => {}); translateAll(); });
  $id('btnTranslateCur').addEventListener('click', () => { primeTranslator().catch(() => {}); translatePage(state.currentPage, { force: false }); });
  $id('btnRetranslate').addEventListener('click', () => { primeTranslator().catch(() => {}); translatePage(state.currentPage, { force: true }); });

  els.trList.addEventListener('click', onTrListClick);
  els.aiChat.parentElement.querySelector('.ai-actions').addEventListener('click', onAiQuick);
  $id('btnAiSend').addEventListener('click', sendAiChat);
  els.aiInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendAiChat(); }
  });

  els.docSearchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
  els.docSearchInput.addEventListener('input', debounce(() => { if (els.docSearchInput.value.trim().length >= 2) runSearch(); }, 500));

  els.vocabSearch.addEventListener('input', () => renderVocab());
  $id('btnExportVocab').addEventListener('click', exportVocab);

  els.pdfScroll.addEventListener('mouseup', () => setTimeout(handleSelection, 10));
  document.addEventListener('mouseup', (e) => {
    if (els.selPopup.hidden) return;
    if (!els.selPopup.contains(e.target) && !els.pdfScroll.contains(e.target)) hidePopup();
  });
  window.addEventListener('resize', hidePopup);
  els.pdfScroll.addEventListener('scroll', hidePopup, { passive: true });
}

function switchView(name) {
  const reader = name === 'reader';
  els.viewHome.hidden = reader;
  els.viewReader.hidden = !reader;
  els.topbarDoc.hidden = !reader;
  els.homeActions.hidden = reader;
  els.readerActions.hidden = !reader;
  document.body.classList.toggle('in-reader', reader);
}

async function openDoc(id, page = 0) {
  if (state.doc && state.doc.id !== id) saveProgressNow();
  const doc = await Docs.get(id);
  if (!doc) { toast('文献不存在', 'error'); return; }
  const blob = await Docs.file(id);
  if (!blob) { toast('文献文件丢失，请重新导入', 'error'); return; }

  closeViewerOnly();
  state.doc = doc;
  state.currentPage = 1;
  state.scrollRatio = doc.scrollRatio || 0;
  state.translations = new Map();
  state.allParagraphs = null;
  state.paragraphs = new Map();
  state.notes = await Notes.forDoc(id);
  state.aiMessages = [];
  state.pageTranslating = new Set();
  state.selection = null;
  state.overlay = false;
  els.btnOverlay.classList.remove('active');
  els.btnTranslateAll.textContent = '翻译整篇';
  els.trList.textContent = '';
  els.aiChat.textContent = '';
  els.searchResults.textContent = '';
  els.docSearchInput.value = '';

  switchView('reader');
  updateReaderChrome();
  history.replaceState(null, '', `?doc=${encodeURIComponent(id)}`);

  state.viewer = new Viewer({
    scrollEl: els.pdfScroll,
    pagesEl: els.pages,
    onPageChange,
    onProgress,
  });
  state.viewer.onNoteClick = (note) => openNoteEditor({ note });

  try {
    const buf = await blob.arrayBuffer();
    await state.viewer.load(buf, { page: page || doc.page || 1 });
  } catch (e) {
    console.error(e);
    toast(`PDF 打开失败：${e.message}`, 'error');
    closeReader();
    return;
  }

  doc.pages = state.viewer.numPages;
  doc.lastReadAt = Date.now();
  await Docs.save(doc);
  els.pageTotal.textContent = String(doc.pages);
  updateReaderChrome();
  updateZoomLabel();
  state.viewer.setTranslations(state.translations);
  state.viewer.setNotes(state.notes);
  if (!page && doc.scrollRatio) {
    requestAnimationFrame(() => state.viewer.scrollToPage(doc.page || 1, { ratio: doc.scrollRatio }));
  }

  renderOutline();
  renderNotes();
  resetAiChat();
  renderVocab();
  renderTranslationPanel();
  updatePageNav();

  // 元数据补全标题
  try {
    const meta = await state.viewer.pdf.getMetadata();
    const t = meta && meta.info && meta.info.Title;
    const defaultTitle = doc.fileName.replace(/\.pdf$/i, '');
    if (t && t.trim() && (doc.title === defaultTitle || !doc.title)) {
      doc.title = t.trim().slice(0, 200);
      await Docs.save(doc);
      updateReaderChrome();
      refreshLibrary();
    }
  } catch { /* ignore */ }

  if (settings.autoTranslatePage) {
    setTimeout(() => translatePage(state.currentPage, { silent: true }), 500);
  }
}

function closeViewerOnly() {
  if (state.viewer) {
    state.viewer.destroy();
    state.viewer = null;
  }
  els.pages.textContent = '';
  els.trList.textContent = '';
  hidePopup();
  if (state.trAbort) { try { state.trAbort.abort(); } catch { /* noop */ } state.trAbort = null; state.trBusy = false; }
  if (state.aiAbort) { try { state.aiAbort.abort(); } catch { /* noop */ } state.aiAbort = null; state.aiBusy = false; }
}

function closeReader() {
  saveProgressNow();
  closeViewerOnly();
  state.doc = null;
  state.selection = null;
  switchView('home');
  history.replaceState(null, '', location.pathname);
  refreshLibrary();
}

function updateReaderChrome() {
  const doc = state.doc;
  if (!doc) return;
  els.docTitle.textContent = doc.title;
  const pct = doc.pages ? clamp(Math.round(((state.currentPage || 1) / doc.pages) * 100), 0, 100) : 0;
  const author = doc.author ? ` · ${doc.author}` : '';
  els.docSub.textContent = `${doc.pages || '?'} 页${author} · 已读 ${pct}%`;
  els.docTitle.title = doc.title;
  updateProviderChip();
}

function updatePageNav() {
  if (!state.doc) return;
  const pct = state.doc.pages ? clamp(Math.round((state.currentPage / state.doc.pages) * 100), 0, 100) : 0;
  els.docSub.textContent = `${state.doc.pages || '?'} 页 · 已读 ${pct}% · 第 ${state.currentPage} 页`;
}

function onPageChange(page, total) {
  state.currentPage = page;
  els.pageInput.value = String(page);
  els.pageTotal.textContent = String(total);
  updatePageNav();
  if (state.rightTab === 'translate') renderTranslationPanel();
  saveProgressSoon();
  if (settings.autoTranslatePage && !state.autoTranslating) {
    state.autoTranslating = true;
    setTimeout(async () => {
      await translatePage(page, { silent: true });
      state.autoTranslating = false;
    }, 700);
  }
}

function onProgress(ratio) {
  state.scrollRatio = ratio;
  els.readProgressBar.style.width = `${Math.round(ratio * 100)}%`;
  saveProgressSoon();
}

function updateZoomLabel() {
  if (!state.viewer) return;
  els.zoomLabel.textContent = `${Math.round(state.viewer.scale * 100)}%`;
}

function zoomBy(factor) {
  if (!state.viewer) return;
  state.viewer.setScale(state.viewer.scale * factor);
  updateZoomLabel();
}

const saveProgressSoon = debounce(saveProgressNow, 800);

async function saveProgressNow() {
  if (!state.doc) return;
  state.doc.page = state.currentPage;
  state.doc.scrollRatio = state.scrollRatio;
  state.doc.lastReadAt = Date.now();
  try { await Docs.save(state.doc); } catch { /* noop */ }
}

// ============ 左侧面板 ============
function setRightTab(tab) {
  state.rightTab = tab;
  $$('.tab', els.rightTabs).forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('#rightPanel .pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === tab));
  if (tab === 'translate') renderTranslationPanel();
  if (tab === 'vocab') renderVocab();
  if (tab === 'ai') {
    if (!state.viewer) return;
    requestAnimationFrame(() => { els.aiChat.parentElement.scrollTop = els.aiChat.parentElement.scrollHeight; });
  }
}

function setLeftTab(tab) {
  state.leftTab = tab;
  $$('.tab', els.leftTabs).forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('#leftPanel .pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === tab));
  if (tab === 'notes') renderNotes();
  if (tab === 'search') els.docSearchInput.focus();
}

async function renderOutline() {
  const box = els.outlineList;
  box.textContent = '';
  if (!state.viewer) return;
  let outline = [];
  try { outline = await state.viewer.getOutline(); } catch { outline = []; }
  if (!outline.length) {
    box.innerHTML = '<div class="outline-empty">这篇 PDF 没有书签目录。<br>可以试试左侧「搜索」，或直接翻页阅读。</div>';
    return;
  }
  const walk = (items, depth) => {
    for (const item of items) {
      const btn = h('button', { class: `outline-item lv${Math.min(depth + 1, 3)}`, title: item.title, text: item.title });
      btn.style.paddingLeft = `${8 + depth * 13}px`;
      btn.addEventListener('click', async () => {
        const page = await state.viewer.resolveDest(item.dest);
        if (page) state.viewer.scrollToPage(page);
      });
      box.append(btn);
      if (item.items && item.items.length) walk(item.items, depth + 1);
    }
  };
  walk(outline, 0);
}

function renderNotes() {
  const box = els.notesList;
  box.textContent = '';
  els.notesBadge.textContent = String(state.notes.length);
  els.notesBadge.hidden = state.notes.length === 0;

  box.append(h('button', {
    class: 'btn btn-ghost btn-sm', style: { width: '100%', marginBottom: '8px' },
    onclick: () => openNoteEditor({ quote: '', page: state.currentPage, rects: [], color: 'yellow' }),
  }, icon('note'), '为当前页添加笔记'));

  if (!state.notes.length) {
    box.append(h('div', { class: 'notes-empty', html: '还没有笔记。<br>在 PDF 里划选文字，点「高亮」或「笔记」即可保存。<br>所有内容只存在你的电脑上。' }));
    return;
  }
  const sorted = [...state.notes].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
  for (const note of sorted) {
    const item = h('div', { class: 'note-item', style: { borderLeftColor: colorHex(note.color) } },
      note.text ? h('div', { class: 'nq', text: note.text }) : null,
      note.comment ? h('div', { class: 'nc', text: note.comment }) : null,
      h('div', { class: 'nm' },
        h('span', { class: 'pg', text: `P${note.page}` }),
        h('span', { text: fmtDate(note.createdAt) })),
    );
    const acts = h('div', { class: 'nacts' },
      iconBtn('note', '编辑', (e) => { e.stopPropagation(); openNoteEditor({ note }); }),
      iconBtn('trash', '删除', async (e) => {
        e.stopPropagation();
        await Notes.remove(note.id);
        state.notes = state.notes.filter((n) => n.id !== note.id);
        state.viewer && state.viewer.setNotes(state.notes);
        renderNotes();
        toast('已删除笔记');
      }),
    );
    item.append(acts);
    item.addEventListener('click', () => { state.viewer && state.viewer.scrollToPage(note.page); });
    box.append(item);
  }
}

function colorHex(c) {
  return { yellow: '#f0c040', green: '#57c789', blue: '#5aa9e6', pink: '#e67fa6' }[c] || '#f0c040';
}

// ============ 搜索 ============
async function ensureAllParagraphs() {
  if (state.allParagraphs) return state.allParagraphs;
  if (!state.viewer) return [];
  if (!state.allPromise) {
    state.allPromise = (async () => {
      try {
        const all = await state.viewer.getAllParagraphs((n, total) => {
          if (state.rightTab === 'translate') setTrStatus(`正在解析文本层 ${n}/${total} 页…`);
        });
        state.allParagraphs = all;
        return all;
      } finally {
        state.allPromise = null;
      }
    })();
  }
  return state.allPromise;
}

async function runSearch() {
  const q = els.docSearchInput.value.trim();
  const token = ++state.searchToken;
  if (!q) { els.searchResults.textContent = ''; return; }
  els.searchResults.innerHTML = '<div class="sr-empty">正在检索全文…</div>';
  const all = await ensureAllParagraphs();
  if (token !== state.searchToken) return;
  const lq = q.toLowerCase();
  const hits = all.filter((p) => p.text.toLowerCase().includes(lq)).slice(0, 80);
  els.searchResults.textContent = '';
  if (!hits.length) {
    els.searchResults.innerHTML = '<div class="sr-empty">没有找到匹配内容</div>';
    return;
  }
  for (const p of hits) {
    const idx = p.text.toLowerCase().indexOf(lq);
    const start = Math.max(0, idx - 30);
    const snippet = (start > 0 ? '…' : '') + p.text.slice(start, idx + q.length + 70) + '…';
    const btn = h('button', { class: 'sr-item' },
      h('div', { class: 'srm', text: `第 ${p.page} 页` }),
      h('div', { class: 'srt', html: escapeHtml(snippet).replace(new RegExp(escapeRegExp(q), 'ig'), (m) => `<mark>${escapeHtml(m)}</mark>`) }),
    );
    btn.addEventListener('click', () => {
      state.viewer.scrollToPage(p.page);
      setTimeout(() => state.viewer.flashParagraph(p), 300);
    });
    els.searchResults.append(btn);
  }
}

function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// ============ 对照翻译 ============
function isNoiseParagraph(p) {
  if (/@/.test(p.text)) return true;
  if (/^\s*(arxiv:|doi:|https?:\/\/)/i.test(p.text)) return true;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(p.text)) return true;
  // 图内标签/坐标轴文字：短、无标点、字母占比低
  if (p.text.length < 42 && !/[.,;:!?]/.test(p.text)) return true;
  const letters = (p.text.match(/[A-Za-z\u4e00-\u9fa5]/g) || []).length;
  if (letters / p.text.length < 0.55) return true;
  return false;
}

function setTrStatus(text) { els.trStatus.textContent = text; }
function setTrBar(pct) { els.trBar.style.width = `${clamp(pct, 0, 100)}%`; }

function updateTrButtons() {
  if (!els.btnTranslateAll) return;
  els.btnTranslateAll.textContent = state.trBusy ? '停止翻译' : '翻译整篇';
  els.btnTranslateAll.classList.toggle('btn-danger', state.trBusy);
}

async function renderTranslationPanel() {
  if (!state.viewer) return;
  const token = ++state.trToken;
  const page = state.currentPage;
  const paras = (await state.viewer.getParagraphs(page)).filter((p) => !isNoiseParagraph(p));
  if (token !== state.trToken || !state.viewer) return;

  // 先尝试从本地缓存恢复译文，重新打开文献时无需再翻译
  const missing = paras.filter((p) => !state.translations.get(p.id));
  if (missing.length) {
    let restored = 0;
    for (const p of missing) {
      // eslint-disable-next-line no-await-in-loop
      const cached = await getCachedTranslation(p.text, settings.provider);
      if (cached) { state.translations.set(p.id, cached); restored++; }
    }
    if (restored) {
      state.viewer.setTranslations(state.translations);
      if (state.overlay) state.viewer.setOverlay(true);
    }
  }
  if (token !== state.trToken || !state.viewer) return;

  const list = els.trList;
  list.textContent = '';
  if (!paras.length) {
    list.append(h('div', { class: 'tr-empty', html: '本页没有提取到文本层。<br>很可能是扫描版 PDF，暂不支持全文翻译。' }));
    setTrStatus('本页无可翻译文本');
    return;
  }
  const translated = paras.filter((p) => state.translations.get(p.id)).length;
  const total = paras.length;
  setTrStatus(`第 ${page} 页 · ${total} 段 · 已翻译 ${translated}/${total}`);
  setTrBar((translated / total) * 100);

  if (translated === 0) {
    list.append(h('div', { class: 'tr-empty' },
      h('div', { text: '本页还没有译文。' }),
      h('button', { class: 'btn btn-accent btn-sm', style: { marginTop: '8px' }, onclick: () => { primeTranslator().catch(() => {}); translatePage(page, { silent: false }); } }, `翻译本页（${providerLabel(settings.provider)}）`)));
  }

  for (const p of paras) {
    const tr = state.translations.get(p.id);
    const row = h('div', { class: 'tr-row', dataset: { pid: p.id } },
      h('div', { class: 'tr-en', text: p.text, title: '点击展开 / 收起原文' }),
      h('div', { class: `tr-zh${tr ? '' : ' loading'}`, text: tr || '等待翻译…' }),
      h('div', { class: 'tr-tools' },
        iconBtn('copy', '复制译文', () => copyText(state.translations.get(p.id) || '')),
        iconBtn('ai', 'AI 精读这段', () => aiExplain(p.text)),
        iconBtn('highlight', '译文覆盖这段', () => { state.overlay = true; els.btnOverlay.classList.add('active'); state.viewer.setOverlay(true); })),
    );
    row.querySelector('.tr-en').addEventListener('click', () => row.classList.toggle('open'));
    row.addEventListener('click', (e) => {
      if (e.target.closest('.tr-tools')) return;
      state.viewer.scrollToPage(p.page);
      setTimeout(() => state.viewer.flashParagraph(p), 60);
    });
    list.append(row);
  }
}

function updateTrRow(pid) {
  const row = els.trList.querySelector(`[data-pid="${pid}"]`);
  if (!row) return;
  const zh = row.querySelector('.tr-zh');
  const tr = state.translations.get(pid);
  if (tr) {
    zh.textContent = tr;
    zh.classList.remove('loading');
    const empty = els.trList.querySelector('.tr-empty');
    if (empty) empty.remove();
  }
}

async function translatePage(page, { force = false, silent = false, signal = null } = {}) {
  if (!state.viewer) return;
  if (!silent && state.trBusy) { toast('正在翻译中，请稍候…'); return; }
  state.pageTranslating = state.pageTranslating || new Set();
  if (state.pageTranslating.has(page)) return;
  state.pageTranslating.add(page);
  let paras = [];
  try { paras = await state.viewer.getParagraphs(page); } catch { /* noop */ }
  if (!paras.length) {
    state.pageTranslating.delete(page);
    if (!silent) toast('本页没有可翻译的文本');
    return;
  }
  const todo = force ? paras : paras.filter((p) => !state.translations.get(p.id));
  if (!todo.length) {
    state.pageTranslating.delete(page);
    if (!silent) toast('本页已翻译完成');
    if (state.overlay) state.viewer.setOverlay(true);
    return;
  }

  const controller = new AbortController();
  const useSignal = signal || controller.signal;
  if (!silent) {
    state.trBusy = true;
    state.trAbort = controller;
    updateTrButtons();
    setTrStatus(`正在翻译第 ${page} 页（${providerLabel(settings.provider)}）…`);
    if (page === state.currentPage) els.trList.querySelectorAll('.tr-empty').forEach((el) => el.remove());
  }

  const provider = resolveProvider(settings.provider);
  const batch = provider === 'llm' ? 4 : (provider === 'browser' || provider === 'mymemory' || provider === 'google') ? 2 : 8;
  let done = 0;

  try {
    for (let i = 0; i < todo.length; i += batch) {
      if (useSignal.aborted) throw new Error('已取消');
      const chunk = todo.slice(i, i + batch);
      if (!silent) setTrStatus(`正在翻译第 ${page} 页 · ${done}/${todo.length} 段（${providerLabel(settings.provider)}）`);
      // eslint-disable-next-line no-await-in-loop
      const out = await translateTexts(chunk.map((p) => p.text), { providerId: settings.provider, signal: useSignal, force });
      chunk.forEach((p, j) => { if (out[j]) state.translations.set(p.id, out[j]); });
      done += chunk.length;
      state.viewer && state.viewer.setTranslations(state.translations);
      if (page === state.currentPage) chunk.forEach((p) => updateTrRow(p.id));
      if (!silent) setTrBar((done / todo.length) * 100);
      if (!silent) setTrStatus(`第 ${page} 页 · 已翻译 ${done}/${todo.length} 段`);
    }
    if (!silent) { toast(`第 ${page} 页翻译完成`, 'success'); setTrBar(100); }
    if (state.overlay && page === state.currentPage) state.viewer.setOverlay(true);
  } catch (e) {
    if (useSignal.aborted || /已取消/.test(e.message)) {
      if (!silent) toast('已停止翻译');
    } else {
      console.error(e);
      if (!silent) { toast(`翻译失败：${e.message}`, 'error'); setTrStatus(`翻译失败：${e.message}`); }
    }
  } finally {
    state.pageTranslating.delete(page);
    if (!silent) {
      state.trBusy = false;
      state.trAbort = null;
      updateTrButtons();
      if (page === state.currentPage && state.rightTab === 'translate') renderTranslationPanel();
    }
  }
}

async function translateAll() {
  if (state.trBusy) {
    if (state.trAbort) state.trAbort.abort();
    return;
  }
  if (!state.viewer) return;
  const total = state.viewer.numPages;
  state.trBusy = true;
  state.trAbort = new AbortController();
  const signal = state.trAbort.signal;
  updateTrButtons();
  try {
    for (let page = 1; page <= total; page++) {
      if (signal.aborted) throw new Error('已取消');
      setTrStatus(`整篇翻译 · 第 ${page}/${total} 页`);
      setTrBar(((page - 1) / total) * 100);
      // eslint-disable-next-line no-await-in-loop
      await translatePage(page, { silent: true, signal });
      if (page === state.currentPage && state.rightTab === 'translate') renderTranslationPanel();
      setTrBar((page / total) * 100);
    }
    toast('整篇翻译完成', 'success');
    setTrStatus(`整篇已翻译 · 共 ${total} 页`);
  } catch (e) {
    if (signal.aborted) toast('已停止翻译');
    else { console.error(e); toast(`翻译中断：${e.message}`, 'error'); }
  } finally {
    state.trBusy = false;
    state.trAbort = null;
    updateTrButtons();
    renderTranslationPanel();
  }
}

function toggleOverlay() {
  primeTranslator().catch(() => {});
  state.overlay = !state.overlay;
  els.btnOverlay.classList.toggle('active', state.overlay);
  if (!state.viewer) return;
  state.viewer.setOverlay(state.overlay);
  if (state.overlay) {
    const untranslated = (state.viewer.paragraphCache.get(state.currentPage) || []).some((p) => !state.translations.get(p.id));
    if (untranslated) translatePage(state.currentPage, { silent: true });
  }
}

function onTrListClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const pid = btn.closest('.tr-row').dataset.pid;
  const tr = state.translations.get(pid);
  if (btn.dataset.act === 'copy' && tr) copyText(tr).then(() => toast('已复制'));
}

// ============ 划词弹窗 ============
function handleSelection() {
  if (!state.viewer) return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return;
  const anchor = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
  if (anchor && anchor.closest('.tr-overlay')) return;
  const info = state.viewer.getSelectionInfo();
  if (!info) return;
  if (info.text.length > 3000) info.text = info.text.slice(0, 3000);
  state.selection = info;
  state.selectionParagraph = state.viewer.paragraphAt(info.page, info.rects);
  showPopup(info);
}

function showPopup(info) {
  const pop = els.selPopup;
  state.selToken++;
  const token = state.selToken;
  pop.hidden = false;
  pop.textContent = '';

  const src = h('div', { class: 'sp-src', text: info.text.length > 420 ? `${info.text.slice(0, 420)}…` : info.text });
  const zh = h('div', { class: 'sp-tr' }, h('div', { class: 'sp-loading' }, h('i'), h('i')));
  const dict = h('div', { class: 'sp-dict' });
  dict.hidden = true;

  const head = h('div', { class: 'sp-head' },
    h('span', { class: 'sp-engine', text: `${providerLabel(settings.provider)} · 第 ${info.page} 页` }),
    h('div', { class: 'sp-actions' }, iconBtn('close', '关闭', hidePopup)),
  );

  const engineSelect = h('select', { class: 'sp-engine-select', title: '切换翻译引擎' },
    ...['auto', 'llm', 'browser', 'mymemory', 'google', 'deepl', 'libre'].map((id) => h('option', { value: id, text: PROVIDERS[id].label, selected: settings.provider === id })));
  engineSelect.addEventListener('change', () => {
    head.querySelector('.sp-engine').textContent = `${PROVIDERS[engineSelect.value].label} · 第 ${info.page} 页`;
    zh.textContent = '';
    zh.append(h('div', { class: 'sp-loading' }, h('i'), h('i')));
    translateSelection(info, token, zh, dict, engineSelect.value);
  });

  const foot = h('div', { class: 'sp-foot' },
    smallBtn('复制', 'copy'), smallBtn('朗读', 'speak'),
    h('span', { class: 'sp-colors' },
      ...['yellow', 'green', 'blue', 'pink'].map((c) => h('button', {
        class: 'color-dot', title: `高亮：${c}`, dataset: { color: c },
        style: { background: colorHex(c) },
      }))),
    smallBtn('笔记', 'note'), smallBtn('生词', 'vocab'), smallBtn('AI 解释', 'ai'),
    engineSelect,
  );

  pop.append(head, src, zh, dict, foot);
  placePopup(info.rect);

  pop.onclick = async (e) => {
    if (e.target.closest('.sp-engine-select')) return;
    const dot = e.target.closest('[data-color]');
    if (dot) { await addHighlight(info, dot.dataset.color); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'copy') { await copyText(info.text); toast('已复制'); }
    else if (act === 'speak') speak(info.text);
    else if (act === 'note') { hidePopup(); openNoteEditor({ quote: info.text, page: info.page, rects: info.rects, color: 'yellow' }); }
    else if (act === 'vocab') addVocabFlow(info);
    else if (act === 'ai') { hidePopup(); setRightTab('ai'); aiExplain(info.text); }
  };

  translateSelection(info, token, zh, dict, settings.provider);
}

function smallBtn(label, act) {
  return h('button', { class: 'btn btn-ghost', dataset: { act }, text: label, type: 'button' });
}

function placePopup(rect) {
  const pop = els.selPopup;
  if (pop.hidden) return;
  const pad = 10;
  const w = pop.offsetWidth;
  const ht = pop.offsetHeight;
  let left = clamp(rect.left + rect.width / 2 - w / 2, pad, window.innerWidth - w - pad);
  let top = rect.top - ht - 10;
  if (top < 112) top = Math.min(window.innerHeight - ht - pad, rect.bottom + 10);
  top = clamp(top, 58, Math.max(58, window.innerHeight - ht - pad));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

async function translateSelection(info, token, zhEl, dictEl, providerId) {
  if (isSingleWord(info.text)) {
    try {
      const d = await lookupWord(info.text);
      if (token !== state.selToken) return;
      if (d && d.meanings && d.meanings.length) {
        renderDict(dictEl, d, info.text);
        const zhText = d.meanings.slice(0, 2)
          .map((m) => `${m.pos ? `${m.pos} ` : ''}${m.definitions.map((x) => x.definition).join('；')}`)
          .join('\n');
        if (hasChinese(zhText)) {
          zhEl.textContent = zhText;
          info.translation = d.meanings[0].definitions[0] ? d.meanings[0].definitions[0].definition : '';
          placePopup(info.rect);
          return;
        }
      }
    } catch { /* 继续走机器翻译 */ }
  }
  try {
    const out = await translateTexts([info.text], { providerId });
    if (token !== state.selToken) return;
    info.translation = out[0] || '';
    zhEl.textContent = info.translation || '（没有返回译文）';
    placePopup(info.rect);
  } catch (e) {
    if (token !== state.selToken) return;
    zhEl.textContent = '';
    zhEl.append(h('span', { class: 'sp-note', text: `翻译失败：${e.message}` }));
    zhEl.append(h('div', { class: 'hint', style: { fontSize: '11px', marginTop: '6px' }, text: '可以在设置中切换翻译引擎（推荐 AI 学术翻译）' }));
    placePopup(info.rect);
  }
  if (isSingleWord(info.text)) {
    try {
      const d = await lookupWord(info.text);
      if (token !== state.selToken) return;
      if (d) { renderDict(dictEl, d, info.text); placePopup(info.rect); }
    } catch { /* ignore */ }
  }
}

function isSingleWord(text) {
  return /^[A-Za-z][A-Za-z'-]{1,39}$/.test(text.trim());
}

function renderDict(box, d, word) {
  box.textContent = '';
  if (!d) { box.hidden = true; return; }
  box.hidden = false;
  const actions = h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '2px' } });
  if (d.audio) actions.append(iconBtn('speaker', '播放发音', () => { const a = new Audio(d.audio); a.play().catch(() => speak(word)); }));
  actions.append(iconBtn('speaker', '朗读', () => speak(word)));
  box.append(h('div', { class: 'dw' }, h('b', { text: d.word }), h('span', { text: d.phonetic || '' }), actions));
  for (const m of d.meanings.slice(0, 2)) {
    const defs = m.definitions.slice(0, 4).map((x) => x.definition).join('；');
    box.append(h('div', { class: 'dm' }, m.pos ? h('em', { text: m.pos }) : null, defs));
    const ex = m.definitions.find((x) => x.example)?.example;
    if (ex) box.append(h('div', { class: 'dex', text: `“${ex}”` }));
  }
}

function hidePopup() {
  if (!els.selPopup) return;
  state.selToken++;
  els.selPopup.hidden = true;
  els.selPopup.textContent = '';
  if (state.viewer) state.viewer.clearSelection();
}

function speak(text) {
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.slice(0, 600));
    u.lang = 'en-US';
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  } catch { toast('当前浏览器不支持朗读', 'error'); }
}

async function addHighlight(info, color) {
  if (!state.doc) return;
  const note = {
    id: uid('note_'),
    docId: state.doc.id,
    page: info.page,
    color,
    rects: info.rects,
    text: info.text,
    comment: '',
    createdAt: Date.now(),
  };
  await Notes.save(note);
  state.notes.push(note);
  state.viewer && state.viewer.setNotes(state.notes);
  renderNotes();
  hidePopup();
  toast('已高亮', 'success');
}

function contextSentence(info) {
  const p = state.selectionParagraph;
  if (!p) return '';
  const idx = p.text.toLowerCase().indexOf(info.text.toLowerCase());
  if (idx < 0) return p.text.slice(0, 240);
  return sentenceAround(p.text, idx, idx + info.text.length).text;
}

async function addVocabFlow(info) {
  const word = info.text.trim().replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
  if (!word || /\s/.test(word)) { toast('请选择一个单词', 'error'); return; }
  if (await Vocab.hasWord(word.toLowerCase())) { toast('这个单词已经在生词本里了'); hidePopup(); return; }
  let meaning = info.translation;
  if (!meaning) {
    try { meaning = await translateOne(word, { providerId: settings.provider }); } catch { meaning = ''; }
  }
  let phonetic = '';
  if (isSingleWord(word)) {
    try { const d = await lookupWord(word); phonetic = d?.phonetic || ''; } catch { /* noop */ }
  }
  const item = {
    id: uid('v_'),
    word: word.toLowerCase(),
    phonetic,
    meaning: meaning || '',
    context: contextSentence(info),
    docId: state.doc?.id || '',
    docTitle: state.doc?.title || '',
    createdAt: Date.now(),
    known: false,
  };
  await Vocab.save(item);
  state.vocab.unshift(item);
  renderVocab();
  hidePopup();
  toast('已加入生词本', 'success');
}

// ============ 笔记编辑 ============
function openNoteEditor({ note = null, quote = '', page = 1, rects = [], color = 'yellow' }) {
  let selectedColor = note?.color || color;
  const textarea = h('textarea', { class: 'input', rows: '4', placeholder: '写下你的理解、疑问或灵感…' });
  if (note) textarea.value = note.comment || '';
  const dots = h('div', { class: 'sp-colors', style: { marginTop: '4px' } },
    ...['yellow', 'green', 'blue', 'pink'].map((c) => {
      const d = h('button', {
        class: 'color-dot', title: c, dataset: { c },
        style: { background: colorHex(c), outline: c === selectedColor ? '2px solid var(--accent)' : 'none', outlineOffset: '2px' },
      });
      d.addEventListener('click', () => {
        selectedColor = c;
        [...dots.children].forEach((x) => { x.style.outline = x.dataset.c === c ? '2px solid var(--accent)' : 'none'; x.style.outlineOffset = '2px'; });
      });
      return d;
    }));

  const { close } = openModal({
    title: note ? '编辑笔记' : '新建笔记',
    body: h('div', {},
      note?.text || quote ? h('div', { class: 'note-editor-quote', text: note?.text || quote }) : null,
      h('div', { class: 'form-row' }, h('label', { text: '笔记内容' }), textarea),
      h('div', { class: 'form-row' }, h('label', { text: '高亮颜色' }), dots),
      h('div', { class: 'hint', text: `第 ${note?.page || page} 页` }),
    ),
    footer: [
      note ? h('button', { class: 'btn btn-danger', onclick: async () => {
        await Notes.remove(note.id);
        state.notes = state.notes.filter((n) => n.id !== note.id);
        state.viewer && state.viewer.setNotes(state.notes);
        renderNotes();
        close();
        toast('已删除');
      }, text: '删除' }) : null,
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => close(), text: '取消' }),
      h('button', { class: 'btn btn-primary', onclick: async () => {
        const comment = textarea.value.trim();
        if (note) {
          note.comment = comment;
          note.color = selectedColor;
          note.updatedAt = Date.now();
          await Notes.save(note);
          state.notes = state.notes.map((n) => (n.id === note.id ? note : n));
        } else {
          const n = {
            id: uid('note_'), docId: state.doc.id, page, rects,
            text: quote, comment, color: selectedColor, createdAt: Date.now(),
          };
          await Notes.save(n);
          state.notes.push(n);
        }
        state.viewer && state.viewer.setNotes(state.notes);
        renderNotes();
        close();
        toast('已保存', 'success');
      }, text: '保存' }),
    ].filter(Boolean),
  });
  setTimeout(() => textarea.focus(), 80);
}

// ============ 生词本 ============
function renderVocab() {
  const box = els.vocabList;
  if (!box) return;
  box.textContent = '';
  const q = (els.vocabSearch.value || '').trim().toLowerCase();
  const items = state.vocab.filter((v) => !q || v.word.includes(q) || (v.meaning || '').toLowerCase().includes(q));
  if (!items.length) {
    box.append(h('div', { class: 'vocab-empty', html: q ? '没有匹配的生词' : '还没有生词。<br>划选单词后点「生词」即可收藏。' }));
    return;
  }
  for (const v of items) {
    const item = h('div', { class: 'vocab-item' },
      h('div', { class: 'vw' }, h('b', { text: v.word }), v.phonetic ? h('span', { class: 'ph', text: v.phonetic }) : null),
      h('div', { class: 'vm', text: v.meaning || '' }),
      v.context ? h('div', { class: 'vc', text: v.context }) : null,
    );
    item.append(h('div', { class: 'vacts' },
      iconBtn('speaker', '朗读', () => speak(v.word)),
      iconBtn('trash', '删除', async () => {
        await Vocab.remove(v.id);
        state.vocab = state.vocab.filter((x) => x.id !== v.id);
        renderVocab();
      })));
    box.append(item);
  }
}

function exportVocab() {
  if (!state.vocab.length) { toast('生词本还是空的'); return; }
  const md = ['# 生词本', '', `导出时间：${new Date().toLocaleString('zh-CN')}`, ''];
  for (const v of state.vocab) {
    md.push(`## ${v.word}${v.phonetic ? ` ${v.phonetic}` : ''}`, '', `- 释义：${v.meaning || ''}`);
    if (v.context) md.push(`- 语境：${v.context}`);
    if (v.docTitle) md.push(`- 出处：${v.docTitle}`);
    md.push('');
  }
  download(`生词本-${new Date().toISOString().slice(0, 10)}.md`, md.join('\n'));
  toast('已导出', 'success');
}

// ============ AI ============
function resetAiChat() {
  els.aiChat.textContent = '';
  if (!aiReady()) {
    els.aiChat.append(h('div', { class: 'ai-setup' },
      h('b', { text: '未配置 AI 模型' }),
      h('div', { html: '配置后可以使用全文速读、段落精读、术语表和问答。推荐 DeepSeek（便宜且中文好）：' }),
      h('button', { class: 'btn btn-accent btn-sm', style: { marginTop: '8px' }, onclick: () => openSettings('ai') }, '去配置 AI'),
    ));
    return;
  }
  els.aiChat.append(h('div', { class: 'ai-empty', html: 'AI 已就绪。先试试点上面的「全文速读」，<br>或者在下面直接提问，比如：<br>「这篇文章的核心创新是什么？」' }));
}

async function aiExplain(text) {
  if (!aiReady()) { resetAiChat(); toast('请先配置 AI'); return; }
  setRightTab('ai');
  if (state.aiBusy) state.aiAbort?.abort();
  await aiRun(PROMPTS.explain(text.slice(0, 8000)), { label: '精读这段内容' });
}

function onAiQuick(e) {
  const btn = e.target.closest('[data-ai]');
  if (!btn) return;
  const kind = btn.dataset.ai;
  if (kind === 'exportNotes') { exportNotesMarkdown(); return; }
  if (!aiReady()) { resetAiChat(); toast('请先在设置中配置 AI', 'error'); return; }
  if (state.aiBusy) state.aiAbort?.abort();

  if (kind === 'summarize') {
    aiRun(async () => {
      const all = await ensureAllParagraphs();
      if (!all.length) throw new Error('没有提取到文本');
      const text = buildPaperContext(all, 60000);
      return PROMPTS.summarize(state.doc.title, text);
    }, { label: '全文速读' });
  } else if (kind === 'explain') {
    aiRun(async () => {
      const text = state.selection?.text || await currentPageText();
      return PROMPTS.explain(text.slice(0, 8000));
    }, { label: '精读本页' });
  } else if (kind === 'glossary') {
    aiRun(async () => {
      const all = await ensureAllParagraphs();
      const text = buildPaperContext(all, 30000);
      return [
        { role: 'system', content: '你是学术术语助手。请从论文中提取 12-18 个最关键的专业术语，用简体中文输出 Markdown 表格：| 英文术语 | 中文译名 | 一句话解释 | 首次出现位置 |。只输出表格和一句简短说明，不要编造论文没有的术语。' },
        { role: 'user', content: `论文标题：${state.doc.title}\n\n${text}` },
      ];
    }, { label: '生成术语表' });
  }
}

async function currentPageText() {
  const ps = await state.viewer.getParagraphs(state.currentPage);
  return ps.map((p) => p.text).join('\n\n');
}

async function aiRun(messagesOrFactory, { label } = {}) {
  if (!aiReady()) { resetAiChat(); toast('请先在设置中配置 AI', 'error'); return; }
  if (state.aiBusy && state.aiAbort) state.aiAbort.abort();
  const controller = new AbortController();
  state.aiAbort = controller;
  state.aiBusy = true;

  const empty = els.aiChat.querySelector('.ai-empty');
  if (empty) empty.remove();
  if (label) els.aiChat.append(h('div', { class: 'msg user', text: label }));
  const bubble = h('div', { class: 'msg ai' }, h('div', { class: 'md typing', text: '思考中…' }));
  els.aiChat.append(bubble);
  scrollAiBottom();

  let full = '';
  let last = 0;
  try {
    const messages = typeof messagesOrFactory === 'function' ? await messagesOrFactory() : messagesOrFactory;
    await chatStream(messages, {
      signal: controller.signal,
      onDelta: (d, all) => {
        full = all;
        const now = Date.now();
        if (now - last > 130) {
          last = now;
          bubble.querySelector('.md').innerHTML = mdToHtml(full);
          scrollAiBottom();
        }
      },
    });
    bubble.querySelector('.md').classList.remove('typing');
    bubble.querySelector('.md').innerHTML = mdToHtml(full || '（没有返回内容）');
    if (full) state.aiMessages.push({ role: 'assistant', content: full });
    scrollAiBottom();
  } catch (e) {
    if (e.name === 'AbortError' || /aborted/i.test(e.message)) {
      bubble.querySelector('.md').innerHTML = `<p style="color:var(--muted)">已停止</p>`;
    } else {
      console.error(e);
      bubble.querySelector('.md').innerHTML = `<p style="color:var(--danger)">${escapeHtml(e.message)}</p>`;
    }
  } finally {
    state.aiBusy = false;
    if (state.aiAbort === controller) state.aiAbort = null;
  }
}

async function sendAiChat() {
  const q = els.aiInput.value.trim();
  if (!q) return;
  if (!aiReady()) { resetAiChat(); toast('请先配置 AI', 'error'); return; }
  els.aiInput.value = '';
  const history = state.aiMessages.slice(-6);
  aiRun(async () => {
    const ctx = await buildAskContext();
    return [
      { role: 'system', content: '你是严谨的论文阅读助手，用简体中文回答，条理清晰。只依据给定的论文内容回答；内容不足时明确说明，并可补充一般知识但要标注。引用原文时附短英文原句。' },
      ...history,
      { role: 'user', content: `论文内容：\n${ctx}\n\n问题：${q}` },
    ];
  }, { label: q });
  state.aiMessages.push({ role: 'user', content: q });
}

async function buildAskContext() {
  if (!state.viewer) return '';
  const from = Math.max(1, state.currentPage - 1);
  const to = Math.min(state.viewer.numPages, state.currentPage + 1);
  let out = `论文标题：${state.doc?.title || ''}\n\n`;
  for (let p = from; p <= to; p++) {
    // eslint-disable-next-line no-await-in-loop
    const ps = await state.viewer.getParagraphs(p);
    out += ps.map((x) => x.text).join('\n\n') + '\n\n';
    if (out.length > 24000) break;
  }
  if (state.selection?.text) out += `\n\n当前选中的文字：\n${state.selection.text}`;
  return out.slice(0, 28000);
}

function scrollAiBottom() {
  els.aiChat.parentElement.scrollTop = els.aiChat.parentElement.scrollHeight;
}

// ============ 设置 ============
function openSettings(tab = 'translation') {
  const tabs = [['translation', '翻译'], ['ai', 'AI'], ['glossary', '术语表'], ['appearance', '外观'], ['data', '数据']];
  const body = h('div', { class: 'modal-body' });
  const panes = {};
  const tabsBar = h('div', { class: 'tabs' });

  let api;
  api = openModal({
    title: '设置',
    wide: true,
    body,
    headExtra: tabsBar,
    footer: [
      h('span', { class: 'hint', text: `设置会自动保存，仅存在本机 · v${APP_VERSION}` }),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn btn-primary', onclick: () => api.close(), text: '完成' }),
    ],
  });
  const { mask, modal, close } = api;

  const show = (key) => {
    Object.entries(panes).forEach(([k, el]) => { el.hidden = k !== key; });
    [...tabsBar.children].forEach((b) => b.classList.toggle('active', b.dataset.k === key));
  };
  for (const [k, label] of tabs) {
    const b = h('button', { class: 'tab', dataset: { k }, text: label });
    b.addEventListener('click', () => show(k));
    tabsBar.append(b);
  }

  panes.translation = translationPane();
  panes.ai = aiPane();
  panes.glossary = glossaryPane();
  panes.appearance = appearancePane();
  panes.data = dataPane();
  for (const [k, el] of Object.entries(panes)) { el.hidden = k !== tab; body.append(el); }
  [...tabsBar.children].forEach((b) => b.classList.toggle('active', b.dataset.k === tab));
  return { mask, modal, close };
}

function formRow(label, input, hint) {
  return h('div', { class: 'form-row' }, h('label', { text: label }), input, hint ? h('div', { class: 'hint', text: hint }) : null);
}

function translationPane() {
  const wrap = h('div');
  const list = h('div', { class: 'provider-list' });
  const labels = {};

  const refresh = () => {
    for (const [id, label] of Object.entries(labels)) {
      label.classList.toggle('active', settings.provider === id);
      label.querySelector('input').checked = settings.provider === id;
    }
  };

  for (const id of ['auto', 'llm', 'browser', 'mymemory', 'google', 'deepl', 'libre']) {
    const p = PROVIDERS[id];
    let available = true;
    let availText = '可用';
    let cls = 'ok';
    if (id === 'browser' && !browserAvailable()) { available = false; availText = '不支持'; cls = 'no'; }
    if (id === 'llm' && !aiReady()) { available = false; availText = '需要 Key'; cls = 'warn'; }
    if (id === 'deepl' && !settings.deeplKey) { available = false; availText = '需要 Key'; cls = 'warn'; }
    if (id === 'libre' && !settings.libreUrl) { available = false; availText = '需要地址'; cls = 'warn'; }
    if (id === 'google') { available = true; availText = '需网络'; cls = 'warn'; }

    const label = h('label', { class: `provider-opt${settings.provider === id ? ' active' : ''}` },
      h('input', { type: 'radio', name: 'provider', value: id, checked: settings.provider === id }),
      h('div', { class: 'po-main' },
        h('b', {}, p.label, pill(availText, cls)),
        h('span', { text: p.desc })));
    label.querySelector('input').addEventListener('change', () => {
      settings.provider = id;
      persistSettings();
      refresh();
      updateProviderChip();
      if (state.viewer) renderTranslationPanel();
    });
    labels[id] = label;
    list.append(label);
  }
  wrap.append(h('div', { class: 'form-row' }, h('label', { text: '翻译引擎（划词与全文翻译共用）' }), list));

  const auto = h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px' } },
    h('input', { type: 'checkbox', checked: !!settings.autoTranslatePage }),
    h('span', { text: '翻页时自动翻译当前页（消耗额度 / 需要语言包）' }));
  auto.querySelector('input').addEventListener('change', (e) => { settings.autoTranslatePage = e.target.checked; persistSettings(); });
  wrap.append(h('div', { class: 'form-row' }, auto));

  const email = h('input', { class: 'input', value: settings.mymemoryEmail || '', placeholder: '可选，提高每日免费额度' });
  email.addEventListener('input', () => { settings.mymemoryEmail = email.value.trim(); persistSettings(); });
  wrap.append(formRow('MyMemory 邮箱（可选）', email));

  const deepl = h('input', { class: 'input', type: 'password', value: settings.deeplKey || '', placeholder: 'DeepL API Key（免费版以 :fx 结尾）' });
  deepl.addEventListener('input', () => { settings.deeplKey = deepl.value.trim(); persistSettings(); });
  wrap.append(formRow('DeepL Key', deepl));

  const libreUrl = h('input', { class: 'input', value: settings.libreUrl || '', placeholder: 'https://your-libretranslate.example.com' });
  const libreKey = h('input', { class: 'input', type: 'password', value: settings.libreKey || '', placeholder: '可选' });
  libreUrl.addEventListener('input', () => { settings.libreUrl = libreUrl.value.trim(); persistSettings(); });
  libreKey.addEventListener('input', () => { settings.libreKey = libreKey.value.trim(); persistSettings(); });
  wrap.append(formRow('LibreTranslate 地址', h('div', { class: 'grid-2' }, libreUrl, libreKey)));

  const proxy = h('input', { class: 'input', value: settings.googleProxy || '', placeholder: '可选，把 {url} 替换为编码后的 Google 地址' });
  proxy.addEventListener('input', () => { settings.googleProxy = proxy.value.trim(); persistSettings(); });
  wrap.append(formRow('Google 代理（可选）', proxy));

  const testOut = h('div', { class: 'hint', style: { marginTop: '6px' } });
  const testBtn = h('button', { class: 'btn btn-accent btn-sm', text: '测试当前引擎', onclick: async () => {
    testBtn.disabled = true;
    testOut.textContent = '正在测试…';
    try {
      if (resolveProvider(settings.provider) === 'browser') {
        testOut.textContent = '正在准备语言包（首次较慢）…';
        primeTranslator().catch(() => {});
      }
      const r = await import('./translate.js').then((m) => m.testProvider(settings.provider));
      testOut.textContent = `✓ ${r}`;
      testOut.style.color = 'var(--accent)';
    } catch (e) {
      testOut.textContent = `✗ ${e.message}`;
      testOut.style.color = 'var(--danger)';
    } finally { testBtn.disabled = false; }
  } });
  wrap.append(h('div', { class: 'form-row' }, testBtn, testOut));

  wrap.append(h('div', { class: 'hint', text: '提示：AI 学术翻译质量最好且能统一术语，DeepSeek 的 API 价格很低（一篇论文通常几分钱）。Chrome 内置翻译完全免费离线，但专业术语一般。' }));
  return wrap;
}

function aiPane() {
  const wrap = h('div');

  const preset = h('select', { class: 'select' },
    h('option', { value: 'commandcode', text: 'Command Code（Provider API）' }),
    h('option', { value: 'deepseek', text: 'DeepSeek 官方' }),
    h('option', { value: 'openai', text: 'OpenAI 官方' }),
    h('option', { value: 'custom', text: '自定义 / 其他兼容接口' }));

  const base = h('input', { class: 'input', value: settings.ai.baseUrl, placeholder: 'https://api.commandcode.ai/provider/v1' });
  const key = h('input', { class: 'input', type: 'password', value: settings.ai.apiKey, placeholder: '粘贴你的 API Key' });
  const model = h('input', { class: 'input', value: settings.ai.model, placeholder: 'deepseek/deepseek-v4.1-flash' });
  const temp = h('input', { class: 'input', type: 'number', min: '0', max: '1.5', step: '0.1', value: String(settings.ai.temperature) });
  const datalist = h('datalist', { id: 'aiModelList' });
  model.setAttribute('list', 'aiModelList');
  const modelSelect = h('select', { class: 'select ai-model-select', style: { display: 'none' } });
  let catalog = [];
  const planHint = h('div', { class: 'hint', style: { marginTop: '4px', lineHeight: '1.7' } });

  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const setModel = (id, message) => {
    model.value = id;
    settings.ai.model = id;
    persistSettings();
    if (modelSelect.value !== id) modelSelect.value = id;
    if (message) toast(message, 'success', 3200);
  };
  const guessModel = (value) => {
    const n = norm(value);
    if (!n || !catalog.length) return null;
    let hits = catalog.filter((m) => norm(m.id) === n || norm(m.name) === n);
    if (!hits.length) {
      hits = catalog.filter((m) => norm(m.name).includes(n) || norm(m.id).includes(n));
    }
    if (!hits.length) return null;
    hits.sort((a, b) => a.id.length - b.id.length);
    return hits[0];
  };

  const presets = {
    commandcode: { base: 'https://api.commandcode.ai/provider/v1', model: 'deepseek/deepseek-v4.1-flash' },
    deepseek: { base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    openai: { base: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' },
  };

  const updateHint = () => {
    const id = preset.value;
    if (id === 'commandcode') {
      planHint.innerHTML = 'Key 在 <b>commandcode.ai/studio</b> 生成。GOAT / Pro / Max 额度可抵扣 API；Go 套餐的 API 走 credits（原价）。'
        + '<br>推荐 <code>deepseek/deepseek-v4.1-flash</code>，支持 Kimi、GLM、Qwen 等 100+ 模型。';
    } else if (id === 'deepseek') {
      planHint.innerHTML = 'DeepSeek 官方 Key：<b>platform.deepseek.com</b>。按 token 计费，读一篇论文通常几分钱。';
    } else if (id === 'openai') {
      planHint.innerHTML = 'OpenAI 官方 Key：<b>platform.openai.com</b>。需要可访问的网络环境。';
    } else {
      planHint.innerHTML = '任意 OpenAI 兼容接口都可以。Base URL 需要包含版本路径，例如 <code>https://example.com/v1</code>。';
    }
  };

  const inferPreset = () => {
    const u = settings.ai.baseUrl || '';
    if (/commandcode\.ai/.test(u)) return 'commandcode';
    if (/api\.deepseek\.com/.test(u)) return 'deepseek';
    if (/api\.openai\.com/.test(u)) return 'openai';
    return 'custom';
  };
  preset.value = inferPreset();
  updateHint();
  const fixedOnOpen = canonicalModelId(base.value, model.value);
  if (fixedOnOpen && fixedOnOpen !== model.value) {
    model.value = fixedOnOpen;
    settings.ai.model = fixedOnOpen;
    persistSettings();
    planHint.innerHTML += `<br><span style="color:var(--accent)">已自动修正模型 ID：${fixedOnOpen}</span>`;
  }

  preset.addEventListener('change', () => {
    const p = presets[preset.value];
    if (p) {
      base.value = p.base;
      settings.ai.baseUrl = p.base;
      model.value = p.model;
      settings.ai.model = p.model;
      persistSettings();
    }
    updateHint();
  });

  base.addEventListener('input', () => { settings.ai.baseUrl = base.value.trim(); persistSettings(); });
  key.addEventListener('input', () => { settings.ai.apiKey = key.value.trim(); persistSettings(); });
  model.addEventListener('input', () => { settings.ai.model = model.value.trim(); persistSettings(); });
  temp.addEventListener('input', () => { settings.ai.temperature = Number(temp.value) || 0.3; persistSettings(); });

  wrap.append(formRow('服务商预设', preset));
  wrap.append(formRow('API Base URL', base, 'Command Code 为 https://api.commandcode.ai/provider/v1'));
  wrap.append(formRow('API Key', key, '只保存在本机浏览器 localStorage 中，不会上传到任何第三方'));
  const loadBtn = h('button', { class: 'btn btn-ghost btn-sm', text: '读取模型' });
  wrap.append(formRow('模型', h('div', { style: { display: 'flex', gap: '6px' } }, model, loadBtn), '必须填 API 的模型 ID（不是展示名），例如 deepseek/deepseek-v4.1-flash；点「读取模型」可直接选择'));
  wrap.append(modelSelect);
  wrap.append(datalist);

  model.addEventListener('blur', () => {
    if (!model.value.trim() || !catalog.length) return;
    if (catalog.some((m) => m.id === model.value.trim())) return;
    const g = guessModel(model.value.trim());
    if (g) setModel(g.id, `已自动修正为模型 ID：${g.id}`);
  });
  modelSelect.addEventListener('change', () => {
    if (modelSelect.value) setModel(modelSelect.value);
  });
  wrap.append(formRow('温度', temp, '0 更稳定，0.3~0.7 更发散'));
  wrap.append(planHint);

  const out = h('div', { class: 'hint', style: { marginTop: '6px' } });
  const btn = h('button', { class: 'btn btn-accent btn-sm', text: '测试连接', onclick: async () => {
    btn.disabled = true;
    const fixed = canonicalModelId(base.value, model.value);
    if (fixed && fixed !== model.value) {
      model.value = fixed;
      settings.ai.model = fixed;
      persistSettings();
      out.textContent = `已修正模型 ID 为 ${fixed}，正在测试…`;
    } else {
      out.textContent = '正在测试…';
    }
    try {
      const m = await import('./ai.js');
      const r = await m.chatComplete([{ role: 'user', content: '只回复两个字：正常' }], { maxTokens: 32 });
      out.textContent = `✓ 连接成功：${r.slice(0, 50)}`;
      out.style.color = 'var(--accent)';
    } catch (e) {
      const msg = e.message || String(e);
      out.textContent = `✗ ${msg}`;
      out.style.color = 'var(--danger)';
      if (/unsupported_model|is not supported|model.*not.*found/i.test(msg)) {
        out.append(h('div', { class: 'hint', style: { marginTop: '6px' } },
          '模型字段要填 API 的模型 ID，不是展示名。Command Code 请用 ',
          h('code', { text: 'deepseek/deepseek-v4.1-flash' }),
          ' 这样的 ID；点「读取模型」可以直接下拉选择。'));
        if (!catalog.length) loadBtn.click();
      } else if (/401|unauthorized|invalid.*token/i.test(msg)) {
        out.append(h('div', { class: 'hint', style: { marginTop: '6px' }, text: 'Key 无效或未授权：请到 commandcode.ai/studio 重新生成 API Key。' }));
      }
    } finally { btn.disabled = false; }
  } });

  loadBtn.addEventListener('click', async () => {
    const baseUrl = (base.value || '').trim().replace(/\/+$/, '');
    if (!baseUrl) { toast('先填写 Base URL', 'error'); return; }
    loadBtn.disabled = true;
    out.style.color = '';
    out.textContent = '正在读取模型列表…';
    try {
      const headers = {};
      if (key.value.trim()) headers.authorization = `Bearer ${key.value.trim()}`;
      const r = await apiFetch(`${baseUrl}/models`, { headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const arr = j.data || j.models || [];
      catalog = arr
        .filter((m) => {
          const eps = m.supported_endpoints;
          return !eps || eps.some((e) => /chat\/completions/.test(e));
        })
        .map((m) => ({ id: m.id || m.name, name: m.name || '' }))
        .filter((m) => m.id);
      datalist.textContent = '';
      catalog.forEach((m) => datalist.append(h('option', { value: m.id })));
      modelSelect.textContent = '';
      modelSelect.append(h('option', { value: '', text: `从 ${catalog.length} 个模型中选择…` }));
      catalog.forEach((m) => modelSelect.append(h('option', {
        value: m.id,
        text: m.name ? `${m.name} — ${m.id}` : m.id,
      })));
      modelSelect.style.display = 'block';
      if (catalog.some((m) => m.id === model.value.trim())) modelSelect.value = model.value.trim();
      out.textContent = `共读取到 ${catalog.length} 个可用模型，可直接在上方下拉选择`;
      out.style.color = 'var(--accent)';
      if (model.value && !catalog.some((m) => m.id === model.value.trim())) {
        const original = model.value.trim();
        const g = guessModel(original);
        if (g) {
          setModel(g.id);
          out.textContent += `；已把「${original}」修正为 ${g.id}`;
        }
      } else if (!model.value && catalog.length) {
        setModel(catalog[0].id);
      }
    } catch (e) {
      out.textContent = `✗ 读取失败：${e.message}`;
      out.style.color = 'var(--danger)';
    } finally {
      loadBtn.disabled = false;
    }
  });

  wrap.append(h('div', { class: 'form-row' }, btn, out));
  return wrap;
}

function glossaryPane() {
  const wrap = h('div');
  wrap.append(h('div', { class: 'hint', style: { marginBottom: '10px' }, text: '术语表会在 AI 翻译时强制统一译名，例如 attention mechanism → 注意力机制。' }));
  const table = h('div', { class: 'glossary-table' });

  const rerender = () => {
    table.textContent = '';
    if (!settings.glossary.length) {
      table.append(h('div', { class: 'hint', text: '还没有术语。点击下方「添加术语」。' }));
    }
    settings.glossary.forEach((g, idx) => {
      const en = h('input', { class: 'input', value: g.en || '', placeholder: 'English term' });
      const zh = h('input', { class: 'input', value: g.zh || '', placeholder: '中文译名' });
      en.addEventListener('input', () => { g.en = en.value; persistSettings(); });
      zh.addEventListener('input', () => { g.zh = zh.value; persistSettings(); });
      const del = iconBtn('trash', '删除', () => {
        settings.glossary.splice(idx, 1);
        persistSettings();
        rerender();
      });
      table.append(h('div', { class: 'glossary-row' }, en, zh, del));
    });
  };
  rerender();
  wrap.append(table);
  wrap.append(h('button', { class: 'btn btn-ghost btn-sm', style: { marginTop: '10px' }, onclick: () => {
    settings.glossary.push({ en: '', zh: '' });
    persistSettings();
    rerender();
  } }, '添加术语'));
  return wrap;
}

function appearancePane() {
  const wrap = h('div');
  const sel = h('select', { class: 'select' },
    h('option', { value: 'light', text: '浅色', selected: settings.theme === 'light' }),
    h('option', { value: 'dark', text: '深色', selected: settings.theme === 'dark' }),
    h('option', { value: 'auto', text: '跟随系统', selected: settings.theme === 'auto' }));
  sel.addEventListener('change', () => { settings.theme = sel.value; persistSettings(); applyTheme(); });
  wrap.append(formRow('界面主题', sel));

  const reset = h('button', { class: 'btn btn-ghost btn-sm', text: '恢复默认视图', onclick: () => {
    els.leftPanel.classList.remove('collapsed');
    els.rightPanel.classList.remove('collapsed');
    toast('已恢复');
  } });
  wrap.append(formRow('面板', reset));
  wrap.append(h('div', { class: 'hint', text: '提示：阅读时按 ← / → 翻页；Cmd/Ctrl + F 全文搜索；Esc 关闭弹窗。' }));
  return wrap;
}

function dataPane() {
  const wrap = h('div');
  wrap.append(h('div', { class: 'form-row' }, h('label', { text: '导出' }),
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      h('button', { class: 'btn btn-ghost btn-sm', text: '全部笔记', onclick: exportAllNotes }),
      h('button', { class: 'btn btn-ghost btn-sm', text: '全部生词', onclick: exportVocab }))));
  wrap.append(h('div', { class: 'form-row' }, h('label', { text: '缓存' }),
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      h('button', { class: 'btn btn-ghost btn-sm', text: '清空翻译缓存', onclick: async () => {
        await Cache.clear();
        toast('翻译缓存已清空', 'success');
      } }),
      h('button', { class: 'btn btn-danger btn-sm', text: '清空全部数据', onclick: async () => {
        if (!confirm('会删除所有文献、笔记、生词和设置，无法恢复。确定继续？')) return;
        indexedDB.deleteDatabase('paperlens');
        localStorage.removeItem('paperlens.settings.v1');
        location.reload();
      } }))));
  wrap.append(h('div', { class: 'hint', text: '所有文献与笔记都保存在浏览器 IndexedDB 中。换浏览器或清理浏览器数据会丢失，建议定期导出笔记。' }));
  return wrap;
}

// ============ 导出 ============
function openExportMenu() {
  if (!state.doc) return;
  const opts = [
    ['导出笔记（Markdown）', '高亮引文 + 批注，按页排序', () => exportNotesMarkdown()],
    ['导出双语对照（Markdown）', '已翻译段落的英文原文 + 中文译文', () => exportBilingual()],
    ['导出原文文本', '提取的英文段落，方便喂给其他工具', () => exportOriginal()],
    ['导出 AI 对话', '与 AI 的问答记录', () => exportAiChat()],
  ];
  const body = h('div', { class: 'provider-list' });
  const { close } = openModal({
    title: '导出',
    body,
    footer: [h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => close(), text: '关闭' })],
  });
  for (const [title, desc, fn] of opts) {
    const b = h('button', { class: 'provider-opt', style: { textAlign: 'left', width: '100%' } },
      h('div', { class: 'po-main' }, h('b', { text: title }), h('span', { text: desc })));
    b.addEventListener('click', () => { close(); fn(); });
    body.append(b);
  }
}

function safeName(s) { return (s || 'document').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80); }

function exportNotesMarkdown() {
  if (!state.doc) return;
  if (!state.notes.length) { toast('还没有笔记'); return; }
  const lines = [`# ${state.doc.title}`, '', `> 笔记导出：${new Date().toLocaleString('zh-CN')}`, ''];
  let lastPage = null;
  for (const n of [...state.notes].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)) {
    if (n.page !== lastPage) { lines.push(`## 第 ${n.page} 页`, ''); lastPage = n.page; }
    if (n.text) lines.push(`> ${n.text.replace(/\n/g, ' ')}`, '');
    if (n.comment) lines.push(n.comment, '');
    lines.push('---', '');
  }
  download(`${safeName(state.doc.title)}-笔记.md`, lines.join('\n'));
  toast('已导出笔记', 'success');
}

async function exportAllNotes() {
  const docs = await Docs.list();
  const lines = ['# PaperLens 全部笔记', '', `导出时间：${new Date().toLocaleString('zh-CN')}`, ''];
  for (const d of docs) {
    const notes = await Notes.forDoc(d.id);
    if (!notes.length) continue;
    lines.push(`# ${d.title}`, '');
    for (const n of notes.sort((a, b) => a.page - b.page)) {
      lines.push(`### 第 ${n.page} 页`, '');
      if (n.text) lines.push(`> ${n.text}`, '');
      if (n.comment) lines.push(n.comment, '');
    }
    lines.push('');
  }
  if (lines.length <= 4) { toast('还没有任何笔记'); return; }
  download('PaperLens-全部笔记.md', lines.join('\n'));
}

async function exportBilingual() {
  if (!state.translations.size) { toast('还没有译文，先翻译几页吧'); return; }
  const all = await ensureAllParagraphs();
  const lines = [`# ${state.doc.title}`, '', `> 双语对照导出：${new Date().toLocaleString('zh-CN')}`, ''];
  let lastPage = null;
  let count = 0;
  for (const p of all) {
    const tr = state.translations.get(p.id);
    if (!tr) continue;
    if (p.page !== lastPage) { lines.push(`## 第 ${p.page} 页`, ''); lastPage = p.page; }
    lines.push(p.text, '', `**${tr}**`, '');
    count++;
  }
  if (!count) { toast('还没有译文'); return; }
  download(`${safeName(state.doc.title)}-双语.md`, lines.join('\n'));
  toast('已导出双语对照', 'success');
}

async function exportOriginal() {
  const all = await ensureAllParagraphs();
  const lines = [`# ${state.doc.title}`, ''];
  let lastPage = null;
  for (const p of all) {
    if (p.page !== lastPage) { lines.push(`## 第 ${p.page} 页`, ''); lastPage = p.page; }
    lines.push(p.text, '');
  }
  download(`${safeName(state.doc.title)}-原文.md`, lines.join('\n'));
  toast('已导出原文', 'success');
}

function exportAiChat() {
  if (!state.aiMessages.length) { toast('还没有 AI 对话'); return; }
  const lines = [`# ${state.doc.title} · AI 对话`, '', `导出时间：${new Date().toLocaleString('zh-CN')}`, ''];
  for (const m of state.aiMessages) lines.push(m.role === 'user' ? `## 我` : `## AI`, '', m.content, '');
  download(`${safeName(state.doc.title)}-AI对话.md`, lines.join('\n'));
  toast('已导出 AI 对话', 'success');
}

// ============ 弹窗骨架 ============
function openModal({ title, body, footer, wide = false, headExtra = null, onClose = null }) {
  const mask = h('div', { class: 'modal-mask' });
  const modal = h('div', { class: `modal${wide ? ' wide' : ''}` });
  const close = () => {
    mask.remove();
    const i = state.modalStack.indexOf(close);
    if (i >= 0) state.modalStack.splice(i, 1);
    onClose && onClose();
  };
  const head = h('div', { class: 'modal-head' },
    h('h3', { text: title }),
    h('div', { class: 'spacer', style: { flex: '1' } }),
    iconBtn('close', '关闭', close, 'icon-btn'));
  modal.append(head);
  if (headExtra) modal.append(headExtra);
  modal.append(body);
  if (footer && footer.length) modal.append(h('div', { class: 'modal-foot' }, ...footer));
  mask.append(modal);
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) close(); });
  els.modalRoot.append(mask);
  state.modalStack.push(close);
  return { mask, modal, close };
}

// ============ 快捷键 / 拖拽 ============
function bindKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.modalStack.length) { state.modalStack.pop()(); return; }
      if (!els.selPopup.hidden) { hidePopup(); return; }
      return;
    }
    if (!state.viewer) return;
    const active = document.activeElement;
    if (active && (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) || active.isContentEditable)) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setLeftTab('search');
      els.docSearchInput.focus();
      els.docSearchInput.select();
      return;
    }
    if (e.key === 'ArrowRight' && !e.metaKey && !e.ctrlKey && !e.altKey) { state.viewer.scrollToPage(state.currentPage + 1); }
    if (e.key === 'ArrowLeft' && !e.metaKey && !e.ctrlKey && !e.altKey) { state.viewer.scrollToPage(state.currentPage - 1); }
  });
}

function bindDrop() {
  let depth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
    depth++;
    els.dropOverlay.hidden = false;
  });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) els.dropOverlay.hidden = true;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    depth = 0;
    els.dropOverlay.hidden = true;
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) await importFiles(files);
  });
}

function bindTranslatorProgress() {
  let lastToast = 0;
  window.addEventListener('pl-translator-progress', (e) => {
    if (resolveProvider(settings.provider) !== 'browser') return;
    const pct = Math.round((e.detail.loaded || 0) * 100);
    if (!els.trStatus) return;
    setTrStatus(`正在下载 Chrome 离线语言包 ${pct}%（只需一次）…`);
    const now = Date.now();
    if (pct >= 100 && now - lastToast > 3000) {
      lastToast = now;
      toast('离线语言包已就绪，之后翻译完全免费', 'success', 3200);
    }
  });
}
