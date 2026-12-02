// 从 PDF 文本层还原段落：按基线组行 → 行内大空隙切分栏位 → 分栏排序 → 合并段落
import { Util } from '../vendor/pdfjs/pdf.mjs';

const LIGATURES = {
  'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'ft', 'ﬆ': 'st',
  ' ': ' ', '‐': '-', '‑': '-',
};

export function normalizeText(s = '') {
  let out = s.replace(/[ﬁﬂﬀﬃﬄﬅﬆ\u00a0‐‑]/g, (c) => LIGATURES[c] || c);
  out = out.replace(/\u00ad/g, '');
  out = out.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  out = out.replace(/\s+/g, ' ').trim();
  return out;
}

function median(nums) {
  if (!nums.length) return 0;
  const a = [...nums].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * @param {object} textContent pdf.js getTextContent() 结果
 * @param {{width:number,height:number,transform:number[]}} viewport scale=1 的 viewport
 * @param {number} pageNo
 */
export function extractParagraphs(textContent, viewport, pageNo) {
  const PW = viewport.width;
  const PH = viewport.height;
  const items = [];

  for (const it of textContent.items) {
    if (!it.str || !it.str.trim()) continue;
    const tx = Util.transform(viewport.transform, it.transform);
    const angle = Math.atan2(tx[1], tx[0]);
    if (Math.abs(angle) > 0.08) continue; // 跳过旋转文字（侧边栏、水印）
    const fh = Math.hypot(tx[2], tx[3]);
    if (fh < 1.2 || fh > 60) continue;
    const left = tx[4];
    const top = tx[5] - fh;
    const w = Math.max(0.5, it.width || 0);
    items.push({
      str: it.str, left, top, baseline: tx[5], right: left + w, width: w, fh,
      bottom: top + fh,
    });
  }
  if (!items.length) return { page: pageNo, paragraphs: [] };

  // 1) 按基线组行（上下标通过垂直重叠并入同一行）
  items.sort((a, b) => a.baseline - b.baseline || a.left - b.left);
  const lines = [];
  for (const it of items) {
    let target = null;
    for (let k = lines.length - 1; k >= 0 && k >= lines.length - 4; k--) {
      const ln = lines[k];
      if (it.baseline > ln.baseline + ln.fh * 1.3) break;
      const overlap = Math.min(it.bottom, ln.bottom) - Math.max(it.top, ln.top);
      const minH = Math.min(it.fh, ln.fh);
      if (overlap > minH * 0.3 && Math.abs(it.baseline - ln.baseline) < ln.fh * 0.75) {
        target = ln;
        break;
      }
    }
    if (target) {
      target.items.push(it);
      target.top = Math.min(target.top, it.top);
      target.bottom = Math.max(target.bottom, it.bottom);
      target.fh = Math.max(target.fh, it.fh);
    } else {
      lines.push({ baseline: it.baseline, top: it.top, bottom: it.bottom, fh: it.fh, items: [it] });
    }
  }

  // 2) 行内按大空隙切成“段”（双栏的栏间距会被切开，通栏摘要不会被切开）
  const segments = [];
  for (const ln of lines) {
    ln.items.sort((a, b) => a.left - b.left);
    const groups = [];
    let cur = [];
    let prev = null;
    const threshold = Math.max(9.5, ln.fh * 1.35);
    for (const it of ln.items) {
      if (prev && it.left - prev.right > threshold && cur.length) {
        groups.push(cur);
        cur = [];
      }
      cur.push(it);
      prev = it;
    }
    if (cur.length) groups.push(cur);

    for (const g of groups) {
      let text = '';
      let p = null;
      for (const it of g) {
        if (p) {
          const gap = it.left - p.right;
          if (gap > Math.min(2.8, it.fh * 0.18) && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' ';
        }
        text += it.str;
        p = it;
      }
      text = text.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const left = Math.min(...g.map((i) => i.left));
      const right = Math.max(...g.map((i) => i.right));
      const top = Math.min(...g.map((i) => i.top));
      const bottom = Math.max(...g.map((i) => i.bottom));
      segments.push({
        text, left, right, top, bottom,
        width: right - left, height: bottom - top,
        fh: median(g.map((i) => i.fh)),
      });
    }
  }
  if (!segments.length) return { page: pageNo, paragraphs: [] };

  // 3) 过滤页眉页脚、页码、图内小字
  const bodyFh = median(segments.map((s) => s.fh).filter((x) => x > 3)) || 10;
  const filtered = segments.filter((s) => {
    const yCenter = (s.top + s.bottom) / 2;
    const inMargin = yCenter < PH * 0.055 || yCenter > PH * 0.945;
    if (/^\s*(\d{1,4}|page\s+\d+(\s+of\s+\d+)?|-\s*\d+\s*-)\s*$/i.test(s.text)) return false;
    if (inMargin && s.text.length < 70) return false;
    if (s.fh < Math.min(5.5, bodyFh * 0.66) && s.text.length < 80) return false;
    if (s.fh < bodyFh * 0.7 && s.text.length < 40) return false;
    if (s.text.length < 2) return false;
    if (s.width < PW * 0.02 && s.text.length < 6) return false;
    return true;
  });
  if (!filtered.length) return { page: pageNo, paragraphs: [] };

  // 4) 判断是否双栏：统计同一基线上同时存在左右两段的“行”
  const mid = PW / 2;
  const colOf = (s) => {
    if (s.right <= mid + 6) return 'L';
    if (s.left >= mid - 6) return 'R';
    return 'W';
  };
  const leftProse = filtered.filter((s) => s.right <= mid + 6 && s.width > PW * 0.15 && s.text.length > 24).length;
  const rightProse = filtered.filter((s) => s.left >= mid - 6 && s.width > PW * 0.15 && s.text.length > 24).length;
  const wideProse = filtered.filter((s) => s.left < mid - 20 && s.right > mid + 20).length;
  const twoCol = filtered.length >= 10 && leftProse >= 3 && rightProse >= 3
    && leftProse + rightProse >= wideProse * 0.55;

  // 5) 阅读顺序：通栏段作为分隔带，带内先左栏后右栏
  const ordered = [];
  if (!twoCol) {
    ordered.push(...filtered.sort((a, b) => a.top - b.top || a.left - b.left));
  } else {
    const sorted = [...filtered].sort((a, b) => a.top - b.top || a.left - b.left);
    let band = [];
    const flush = () => {
      if (!band.length) return;
      const L = band.filter((s) => colOf(s) === 'L').sort((a, b) => a.top - b.top || a.left - b.left);
      const R = band.filter((s) => colOf(s) === 'R').sort((a, b) => a.top - b.top || a.left - b.left);
      const W = band.filter((s) => colOf(s) === 'W').sort((a, b) => a.top - b.top || a.left - b.left);
      if (L.length && R.length) ordered.push(...L, ...R, ...W);
      else ordered.push(...band.sort((a, b) => a.top - b.top || a.left - b.left));
      band = [];
    };
    for (const s of sorted) {
      if (colOf(s) === 'W') {
        flush();
        ordered.push(s);
      } else {
        band.push(s);
      }
    }
    flush();
  }

  // 6) 合并为段落
  const paragraphs = [];
  let cur = null;
  let curCol = null;

  const finish = () => {
    if (!cur) return;
    const joined = joinSegments(cur.segs);
    const minLen = cur.segs.length === 1 ? 12 : 8;
    if (joined && joined.length >= minLen && !/^[\d\s.,;:()[\]-]+$/.test(joined)) {
      paragraphs.push({
        page: pageNo,
        text: joined,
        x: Math.min(...cur.segs.map((s) => s.left)),
        y: Math.min(...cur.segs.map((s) => s.top)),
        w: Math.max(...cur.segs.map((s) => s.right)) - Math.min(...cur.segs.map((s) => s.left)),
        h: Math.max(...cur.segs.map((s) => s.bottom)) - Math.min(...cur.segs.map((s) => s.top)),
        fontSize: median(cur.segs.map((s) => s.fh)),
        lineCount: cur.segs.length,
      });
    }
    cur = null;
  };

  for (const s of ordered) {
    const col = twoCol ? colOf(s) : 'S';
    if (!cur) {
      cur = { segs: [s], col };
      curCol = col;
      continue;
    }
    const gap = s.top - Math.max(...cur.segs.map((x) => x.bottom));
    const lh = Math.max(s.fh, median(cur.segs.map((x) => x.fh)));
    const indent = s.left - Math.min(...cur.segs.map((x) => x.left)) > lh * 1.1;
    const prevText = cur.segs[cur.segs.length - 1].text;
    const prevEnds = /[.!?]["')\]”’]*$/.test(prevText);
    const fontChanged = Math.abs(s.fh - median(cur.segs.map((x) => x.fh))) > Math.max(1.1, lh * 0.14);

    const isNew = col !== curCol
      || gap > lh * 1.45
      || fontChanged
      || (indent && gap > lh * 0.45)
      || (prevEnds && gap > lh * 0.95);

    if (isNew) {
      finish();
      cur = { segs: [s], col };
      curCol = col;
    } else {
      cur.segs.push(s);
    }
  }
  finish();

  // 7) 去重并生成 id
  const seen = new Set();
  const out = [];
  for (const p of paragraphs) {
    const key = `${Math.round(p.x)}|${Math.round(p.y)}|${p.text.slice(0, 40)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...p,
      id: `p${pageNo}-${out.length}`,
      x: round2(p.x), y: round2(p.y), w: round2(p.w), h: round2(p.h),
      fontSize: round2(p.fontSize),
    });
  }
  return { page: pageNo, paragraphs: out };
}

function joinSegments(segs) {
  let out = '';
  for (const s of segs) {
    const t = s.text.trim();
    if (!t) continue;
    if (!out) { out = t; continue; }
    if (/[A-Za-z]-$/.test(out) && /^[a-z]/.test(t)) out = out.slice(0, -1) + t;
    else out = `${out.replace(/\s+$/, '')} ${t}`;
  }
  return normalizeText(out);
}

// 拆分为句子（用于引擎限长）
export function splitSentences(text, maxLen = 900) {
  const parts = [];
  let buf = '';
  const sentences = text.match(/[^.!?。！？]+[.!?。！？]+["')\]]?|[^.!?。！？]+$/g) || [text];
  for (const s of sentences) {
    if ((buf + s).length > maxLen && buf) {
      parts.push(buf);
      buf = s;
    } else {
      buf += s;
    }
  }
  if (buf) parts.push(buf);
  return parts;
}
