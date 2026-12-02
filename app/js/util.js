// 通用工具
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function uid(prefix = '') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function hash(str) {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h1 ^= str.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(36);
}

export function escapeHtml(s = '') {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function debounce(fn, wait = 200) {
  let t;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export function throttle(fn, wait = 120) {
  let last = 0;
  let timer = null;
  return (...args) => {
    const now = Date.now();
    const remain = wait - (now - last);
    if (remain <= 0) {
      clearTimeout(timer);
      timer = null;
      last = now;
      fn(...args);
    } else if (!timer) {
      timer = setTimeout(() => {
        last = Date.now();
        timer = null;
        fn(...args);
      }, remain);
    }
  };
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(n) / Math.log(1024));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return `今天 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function download(filename, content, type = 'text/markdown;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

let toastTimer = null;
export function toast(message, type = 'info', ms = 2600) {
  let host = $('#toastRoot');
  if (!host) {
    host = h('div', { id: 'toastRoot' });
    document.body.append(host);
  }
  host.textContent = '';
  const t = h('div', { class: `toast toast-${type}` }, message);
  host.append(t);
  clearTimeout(toastTimer);
  requestAnimationFrame(() => t.classList.add('in'));
  toastTimer = setTimeout(() => {
    t.classList.remove('in');
    setTimeout(() => t.remove(), 220);
  }, ms);
}

// ——— 极简 Markdown 渲染（AI 输出用，安全优先）———
export function mdToHtml(md = '') {
  const esc = escapeHtml;
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let inCode = false;
  let code = [];
  let list = null;

  const closeList = () => {
    if (list) { out.push(`</${list}>`); list = null; }
  };
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,:;!?]|$)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>');

  for (; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
      if (inCode) {
        out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
        code = [];
        inCode = false;
      } else {
        closeList();
        inCode = true;
      }
      continue;
    }
    if (inCode) { code.push(line); continue; }

    if (!line.trim()) { closeList(); continue; }

    const hd = line.match(/^(#{1,4})\s+(.*)$/);
    if (hd) {
      closeList();
      const lv = Math.min(6, hd[1].length + 1);
      out.push(`<h${lv}>${inline(hd[2])}</h${lv}>`);
      continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { closeList(); out.push('<hr>'); continue; }

    const bq = line.match(/^>\s?(.*)$/);
    if (bq) { closeList(); out.push(`<blockquote>${inline(bq[1])}</blockquote>`); continue; }

    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      const want = ul ? 'ul' : 'ol';
      if (list !== want) { closeList(); out.push(`<${want}>`); list = want; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
      continue;
    }
    closeList();

    if (/^\|.+\|$/.test(line.trim()) && /^\|?[\s:-]+\|/.test(lines[i + 1] || '')) {
      const rows = [];
      const header = line.trim().slice(1, -1).split('|').map((s) => s.trim());
      i++;
      while (i + 1 < lines.length && /^\|.+\|$/.test(lines[i + 1].trim())) {
        i++;
        rows.push(lines[i].trim().slice(1, -1).split('|').map((s) => s.trim()));
      }
      out.push('<table><thead><tr>' + header.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }

    out.push(`<p>${inline(line)}</p>`);
  }
  if (inCode) out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
  closeList();
  return out.join('');
}

// Command Code 常见错误模型名 → 真实模型 ID
const CC_MODEL_ALIASES = new Map([
  ['deepseekv41', 'deepseek/deepseek-v4.1-flash'],
  ['deepseekv41flash', 'deepseek/deepseek-v4.1-flash'],
  ['deepseekv41latest', 'deepseek/deepseek-v4.1-flash'],
  ['deepseekv4', 'deepseek/deepseek-v4-flash'],
  ['deepseekv4flash', 'deepseek/deepseek-v4-flash'],
  ['deepseekv4pro', 'deepseek/deepseek-v4-pro'],
  ['deepseekchat', 'deepseek/deepseek-v4.1-flash'],
  ['deepseekv3', 'deepseek/deepseek-v4.1-flash'],
  ['deepseekv3chat', 'deepseek/deepseek-v4.1-flash'],
]);

export function canonicalModelId(baseUrl = '', model = '') {
  const m = String(model || '').trim();
  if (!m) return m;
  if (!/commandcode\.ai/i.test(baseUrl || '')) return m;
  if (m.includes('/')) return m; // 已经是合法 ID
  const n = m.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (CC_MODEL_ALIASES.has(n)) return CC_MODEL_ALIASES.get(n);
  if (/deepseek/.test(n) && /v41/.test(n)) return 'deepseek/deepseek-v4.1-flash';
  if (/deepseek/.test(n) && /v4/.test(n) && /pro/.test(n)) return 'deepseek/deepseek-v4-pro';
  if (/deepseek/.test(n) && /v4/.test(n)) return 'deepseek/deepseek-v4-flash';
  return m;
}

export function sentenceAround(text, start, end) {
  const isEnd = (ch) => /[.!?。！？]/.test(ch);
  let s = start;
  while (s > 0 && !isEnd(text[s - 1])) s--;
  let e = end;
  while (e < text.length && !isEnd(text[e])) e++;
  e = Math.min(text.length, e + 1);
  return { text: text.slice(s, e).trim(), start: s, end: e };
}
