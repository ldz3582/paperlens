// PDF 渲染引擎：虚拟滚动、文本层、高亮、译文覆盖
import * as pdfjsLib from '../vendor/pdfjs/pdf.mjs';
import { Util } from '../vendor/pdfjs/pdf.mjs';
import { extractParagraphs } from './pdftext.js';
import { clamp, throttle, debounce } from './util.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.mjs', import.meta.url).href;

const DPR = () => Math.min(window.devicePixelRatio || 1, 2);

export async function inspectPdf(data) {
  const doc = await pdfjsLib.getDocument({ data, isEvalSupported: false, useSystemFonts: true }).promise;
  let title = '';
  let author = '';
  try {
    const meta = await doc.getMetadata();
    title = (meta?.info?.Title || '').trim();
    author = (meta?.info?.Author || '').trim();
  } catch { /* noop */ }
  const pages = doc.numPages;
  try { await doc.destroy(); } catch { /* noop */ }
  return { pages, title, author };
}
const GAP = 22;
const PAD_TOP = 26;

export class Viewer {
  constructor({ scrollEl, pagesEl, onPageChange, onProgress }) {
    this.scrollEl = scrollEl;
    this.pagesEl = pagesEl;
    this.onPageChange = onPageChange || (() => {});
    this.onProgress = onProgress || (() => {});
    this.pdf = null;
    this.numPages = 0;
    this.metas = [];
    this.offsets = [];
    this.scale = 1.2;
    this.fitMode = true;
    this.rendered = new Map(); // page -> {renderedScale, task}
    this.textCache = new Map();
    this.paragraphCache = new Map();
    this.notes = [];
    this.translations = new Map();
    this.overlay = false;
    this.current = 1;
    this.epoch = 0;
    this.destroyed = false;

    this._onScroll = throttle(() => this.handleScroll(), 70);
    this._onResize = debounce(() => {
      if (!this.pdf) return;
      if (this.fitMode) this.setScale(this.fitWidthScale(), { keepFit: true });
      else this.handleScroll();
    }, 180);
    scrollEl.addEventListener('scroll', this._onScroll, { passive: true });
    window.addEventListener('resize', this._onResize);
  }

  async load(data, { page = 1, scale = 0 } = {}) {
    this.pdf = await pdfjsLib.getDocument({
      data,
      cMapUrl: new URL('../vendor/pdfjs/cmaps/', import.meta.url).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href,
      isEvalSupported: false,
      useSystemFonts: true,
    }).promise;
    this.numPages = this.pdf.numPages;
    this.metas = [];
    for (let i = 1; i <= this.numPages; i++) {
      // eslint-disable-next-line no-await-in-loop
      const p = await this.pdf.getPage(i);
      this.metas.push(p.getViewport({ scale: 1 }));
    }
    this.buildPages();
    this.scale = scale || this.fitWidthScale();
    this.applySizes();
    this.renderVisible(true);
    this.scrollToPage(page, { ratio: 0 });
    return this.pdf;
  }

  buildPages() {
    this.pagesEl.textContent = '';
    const frag = document.createDocumentFragment();
    for (let i = 1; i <= this.numPages; i++) {
      const el = document.createElement('div');
      el.className = 'page';
      el.dataset.page = String(i);
      el.innerHTML = `<canvas></canvas><div class="hl-layer"></div><div class="text-layer"></div><div class="overlay-layer"></div><div class="page-tag">${i} / ${this.numPages}</div>`;
      frag.append(el);
    }
    this.pagesEl.append(frag);
    this.pageEls = [...this.pagesEl.querySelectorAll('.page')];
  }

  fitWidthScale() {
    const maxW = Math.max(...this.metas.map((m) => m.width));
    const avail = Math.max(320, this.scrollEl.clientWidth - 56);
    return clamp(avail / maxW, 0.35, 3);
  }

  applySizes() {
    this.epoch++;
    this.rendered.clear();
    this.offsets = [];
    let top = PAD_TOP;
    for (let i = 0; i < this.numPages; i++) {
      const m = this.metas[i];
      const w = Math.round(m.width * this.scale);
      const h = Math.round(m.height * this.scale);
      const el = this.pageEls[i];
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.querySelector('canvas').style.width = `${w}px`;
      el.querySelector('canvas').style.height = `${h}px`;
      // 清空，等待重新渲染
      const tl = el.querySelector('.text-layer');
      const hl = el.querySelector('.hl-layer');
      const ov = el.querySelector('.overlay-layer');
      if (tl) tl.textContent = '';
      if (hl) hl.textContent = '';
      if (ov) ov.textContent = '';
      this.offsets.push(top);
      top += h + GAP;
    }
    this.pagesEl.style.height = `${top + PAD_TOP}px`;
  }

  resize() {
    if (!this.pdf) return;
    if (this.fitMode) {
      this.setScale(this.fitWidthScale(), { keepFit: true });
    } else {
      this.applySizes();
      this.renderVisible(true);
    }
  }

  setScale(scale, opts = {}) {
    if (!this.pdf) return;
    const next = clamp(scale, 0.35, 4);
    if (Math.abs(next - this.scale) < 0.001 && !opts.force) return;
    const page = this.current;
    const oldTop = this.offsets[page - 1] || 0;
    const oldH = this.metas[page - 1].height * this.scale;
    const ratio = clamp((this.scrollEl.scrollTop - oldTop + 8) / Math.max(1, oldH), 0, 1);
    this.scale = next;
    if (!opts.keepFit) this.fitMode = false;
    this.applySizes();
    this.scrollToPage(page, { ratio });
    this.renderVisible(true);
    this.onPageChange(page, this.numPages, { scaleChanged: true });
  }

  pageAt(y) {
    if (!this.offsets.length) return 1;
    let lo = 0; let hi = this.offsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.offsets[mid] <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }

  scrollToPage(n, { ratio = 0 } = {}) {
    if (!this.numPages) return;
    n = clamp(Math.round(n), 1, this.numPages);
    const top = this.offsets[n - 1] + ratio * this.metas[n - 1].height * this.scale;
    this.scrollEl.scrollTo({ top: Math.max(0, top - 8), behavior: 'auto' });
    this.current = n;
    this.onPageChange(n, this.numPages);
    this.renderVisible(true);
  }

  handleScroll() {
    if (!this.pdf || this.destroyed) return;
    const anchor = this.scrollEl.scrollTop + this.scrollEl.clientHeight * 0.32;
    const page = this.pageAt(anchor);
    if (page !== this.current) {
      this.current = page;
      this.onPageChange(page, this.numPages);
    }
    this.renderVisible(false);
    const total = this.pagesEl.scrollHeight - this.scrollEl.clientHeight;
    this.onProgress(total > 0 ? clamp(this.scrollEl.scrollTop / total, 0, 1) : 0);
  }

  renderVisible(force = false) {
    if (!this.pdf) return;
    const st = this.scrollEl.scrollTop;
    const ch = this.scrollEl.clientHeight;
    const from = Math.max(1, this.pageAt(Math.max(0, st - ch * 0.6)));
    const to = Math.min(this.numPages, this.pageAt(st + ch * 1.6));
    for (let n = from; n <= to; n++) this.renderPage(n, force);
    // 卸载远处页面释放显存
    for (const [n, rec] of this.rendered) {
      if (n < from - 2 || n > to + 2) this.unrenderPage(n);
    }
  }

  async renderPage(n, force = false) {
    const rec = this.rendered.get(n);
    if (rec && Math.abs(rec.scale - this.scale) < 0.001 && !force) return;
    if (rec && rec.rendering) return;
    this.rendered.set(n, { scale: this.scale, rendering: true });
    const epoch = this.epoch;
    const el = this.pageEls[n - 1];
    const page = await this.pdf.getPage(n);
    if (epoch !== this.epoch || this.destroyed) return;
    const vp = page.getViewport({ scale: this.scale });
    const canvas = el.querySelector('canvas');
    const dpr = DPR();
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    try {
      await page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
    } catch (e) {
      console.warn('render fail', n, e);
    }
    if (epoch !== this.epoch) return;
    // 文本层
    const tc = await this.getTextContent(n);
    if (epoch !== this.epoch) return;
    this.buildTextLayer(el.querySelector('.text-layer'), tc, vp);
    this.renderHighlights(n);
    this.renderOverlays(n);
    this.rendered.set(n, { scale: this.scale, rendering: false });
  }

  unrenderPage(n) {
    const el = this.pageEls[n - 1];
    if (!el) return;
    const canvas = el.querySelector('canvas');
    canvas.width = 0;
    canvas.height = 0;
    el.querySelector('.text-layer').textContent = '';
    el.querySelector('.hl-layer').textContent = '';
    el.querySelector('.overlay-layer').textContent = '';
    this.rendered.delete(n);
  }

  buildTextLayer(layer, textContent, vp) {
    layer.textContent = '';
    const frag = document.createDocumentFragment();
    const styles = textContent.styles || {};
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    for (const item of textContent.items) {
      if (!item.str) continue;
      const tx = Util.transform(vp.transform, item.transform);
      const angle = Math.atan2(tx[1], tx[0]);
      if (Math.abs(angle) > 0.08) continue;
      const fh = Math.hypot(tx[2], tx[3]);
      if (fh < 1.2) continue;
      const left = tx[4];
      const top = tx[5] - fh;
      const st = styles[item.fontName] || {};
      const family = st.fontFamily || 'sans-serif';
      const span = document.createElement('span');
      span.textContent = item.str;
      span.style.left = `${left}px`;
      span.style.top = `${top}px`;
      span.style.fontSize = `${fh}px`;
      span.style.fontFamily = family;
      if (st.fontStyle) span.style.fontStyle = st.fontStyle;
      ctx.font = `${st.fontStyle || ''} ${fh}px ${family}`;
      const mw = ctx.measureText(item.str).width || 1;
      const target = Math.max(0.5, item.width * this.scale);
      span.style.transform = `rotate(${angle}rad) scaleX(${(target / mw).toFixed(3)})`;
      frag.append(span);
    }
    layer.append(frag);
  }

  async getTextContent(n) {
    if (this.textCache.has(n)) return this.textCache.get(n);
    const page = await this.pdf.getPage(n);
    const tc = await page.getTextContent();
    this.textCache.set(n, tc);
    return tc;
  }

  async getParagraphs(n) {
    if (this.paragraphCache.has(n)) return this.paragraphCache.get(n);
    const tc = await this.getTextContent(n);
    const { paragraphs } = extractParagraphs(tc, this.metas[n - 1], n);
    this.paragraphCache.set(n, paragraphs);
    return paragraphs;
  }

  async getAllParagraphs(onPage) {
    const all = [];
    for (let n = 1; n <= this.numPages; n++) {
      // eslint-disable-next-line no-await-in-loop
      const ps = await this.getParagraphs(n);
      all.push(...ps);
      if (onPage) onPage(n, this.numPages);
    }
    return all;
  }

  setNotes(notes) {
    this.notes = notes || [];
    for (const n of this.rendered.keys()) this.renderHighlights(n);
    this.renderOverlays(this.current);
  }

  renderHighlights(n) {
    const el = this.pageEls[n - 1];
    if (!el) return;
    const layer = el.querySelector('.hl-layer');
    layer.textContent = '';
    const m = this.metas[n - 1];
    const w = m.width * this.scale;
    const h = m.height * this.scale;
    for (const note of this.notes.filter((x) => x.page === n)) {
      for (const r of note.rects || []) {
        const d = document.createElement('div');
        d.className = `hl hl-${note.color || 'yellow'}`;
        d.style.left = `${r.x * w}px`;
        d.style.top = `${r.y * h}px`;
        d.style.width = `${r.w * w}px`;
        d.style.height = `${r.h * h}px`;
        layer.append(d);
      }
      const last = (note.rects || [])[note.rects.length - 1];
      if (last) {
        const dot = document.createElement('button');
        dot.className = 'hl-dot';
        dot.title = note.comment ? note.comment.slice(0, 80) : '查看笔记';
        dot.style.left = `${(last.x + last.w) * w + 2}px`;
        dot.style.top = `${last.y * h}px`;
        dot.onclick = (e) => {
          e.stopPropagation();
          this.onNoteClick && this.onNoteClick(note, e);
        };
        layer.append(dot);
      }
    }
    layer.style.pointerEvents = 'none';
    layer.querySelectorAll('.hl-dot').forEach((d) => { d.style.pointerEvents = 'auto'; });
  }

  setTranslations(map) {
    this.translations = map || new Map();
    if (this.overlay) for (const n of this.rendered.keys()) this.renderOverlays(n);
  }

  setOverlay(on) {
    this.overlay = !!on;
    this.pagesEl.classList.toggle('overlay-on', this.overlay);
    for (const n of this.rendered.keys()) this.renderOverlays(n);
  }

  async renderOverlays(n) {
    const el = this.pageEls[n - 1];
    if (!el) return;
    const layer = el.querySelector('.overlay-layer');
    layer.textContent = '';
    if (!this.overlay) return;
    let paragraphs = [];
    try { paragraphs = await this.getParagraphs(n); } catch { return; }
    const m = this.metas[n - 1];
    for (const p of paragraphs) {
      const tr = this.translations.get(p.id);
      if (!tr) continue;
      if (p.text.length < 24) continue;
      if (/@|https?:\/\//.test(p.text)) continue;
      const box = document.createElement('div');
      box.className = 'tr-overlay';
      box.style.left = `${p.x * this.scale}px`;
      box.style.top = `${p.y * this.scale}px`;
      box.style.width = `${p.w * this.scale}px`;
      box.style.height = `${p.h * this.scale}px`;
      box.textContent = tr;
      layer.append(box);
      const start = Math.min(21, Math.max(9, p.fontSize * this.scale * 0.85));
      this.fitOverlay(box, p.h * this.scale, start);
    }
  }

  fitOverlay(box, maxH, startSize = 11) {
    let size = startSize;
    box.style.fontSize = `${size}px`;
    box.style.lineHeight = '1.45';
    let guard = 0;
    while (box.scrollHeight > maxH + 1 && size > 8.5 && guard < 30) {
      size -= 0.5;
      box.style.fontSize = `${size}px`;
      guard++;
    }
    if (box.scrollHeight > maxH + 2) box.classList.add('overflow');
    box.style.fontSize = `${size}px`;
  }

  flashParagraph(p) {
    const el = this.pageEls[p.page - 1];
    if (!el) return;
    const layer = el.querySelector('.hl-layer');
    const d = document.createElement('div');
    d.className = 'hl-flash';
    d.style.left = `${p.x * this.scale}px`;
    d.style.top = `${p.y * this.scale}px`;
    d.style.width = `${p.w * this.scale}px`;
    d.style.height = `${p.h * this.scale}px`;
    layer.append(d);
    setTimeout(() => d.remove(), 1500);
  }

  getSelectionInfo() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const range = sel.getRangeAt(0);
    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const pageEl = startEl && startEl.closest ? startEl.closest('.page') : null;
    if (!pageEl) return null;
    const n = Number(pageEl.dataset.page);
    const pageRect = pageEl.getBoundingClientRect();
    const rects = [...range.getClientRects()]
      .filter((r) => r.width > 1 && r.height > 1)
      .map((r) => ({
        x: (r.left - pageRect.left) / pageRect.width,
        y: (r.top - pageRect.top) / pageRect.height,
        w: r.width / pageRect.width,
        h: r.height / pageRect.height,
      }));
    if (!rects.length) return null;
    return {
      text,
      page: n,
      rects,
      rect: range.getBoundingClientRect(),
      pageRect: { left: pageRect.left, top: pageRect.top, width: pageRect.width, height: pageRect.height },
    };
  }

  clearSelection() {
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
  }

  paragraphAt(page, rects) {
    const ps = this.paragraphCache.get(page);
    if (!ps || !ps.length) return null;
    const r = rects[0];
    let best = null; let bestArea = 0;
    for (const p of ps) {
      const pr = { x: p.x / this.metas[page - 1].width, y: p.y / this.metas[page - 1].height, w: p.w / this.metas[page - 1].width, h: p.h / this.metas[page - 1].height };
      const ix = Math.max(0, Math.min(pr.x + pr.w, r.x + r.w) - Math.max(pr.x, r.x));
      const iy = Math.max(0, Math.min(pr.y + pr.h, r.y + r.h) - Math.max(pr.y, r.y));
      const area = ix * iy;
      if (area > bestArea) { bestArea = area; best = p; }
    }
    return best;
  }

  getPageSize(n) {
    const m = this.metas[n - 1];
    return { width: m.width * this.scale, height: m.height * this.scale };
  }

  async getOutline() {
    if (!this.pdf) return [];
    try {
      const outline = await this.pdf.getOutline();
      return outline || [];
    } catch {
      return [];
    }
  }

  async resolveDest(dest) {
    try {
      let d = dest;
      if (typeof d === 'string') d = await this.pdf.getDestination(d);
      if (!Array.isArray(d)) return null;
      const ref = d[0];
      const idx = await this.pdf.getPageIndex(ref);
      return idx + 1;
    } catch {
      return null;
    }
  }

  destroy() {
    this.destroyed = true;
    this.scrollEl.removeEventListener('scroll', this._onScroll);
    window.removeEventListener('resize', this._onResize);
    if (this.pdf) { try { this.pdf.destroy(); } catch { /* noop */ } }
    this.pagesEl.textContent = '';
    this.rendered.clear();
    this.textCache.clear();
    this.paragraphCache.clear();
  }
}
