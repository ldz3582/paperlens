// 翻译引擎：Chrome 内置 / AI / MyMemory / Google / DeepL / LibreTranslate
import { Cache, settings } from './store.js';
import { hash, sleep } from './util.js';
import { splitSentences } from './pdftext.js';
import { apiFetch } from './net.js';
import { aiReady, chatComplete } from './ai.js';

export const PROVIDERS = {
  auto: { id: 'auto', label: '自动（推荐）', desc: '依次尝试：AI → MyMemory → Chrome 离线，失败自动降级' },
  llm: { id: 'llm', label: 'AI 学术翻译', desc: 'DeepSeek / OpenAI 兼容接口，术语统一、质量最佳' },
  browser: { id: 'browser', label: 'Chrome 内置翻译', desc: '免费、离线、不上传；首次需下载语言包' },
  mymemory: { id: 'mymemory', label: 'MyMemory 免费翻译', desc: '无需 Key，有每日额度限制' },
  google: { id: 'google', label: 'Google 翻译', desc: '需可访问 translate.googleapis.com' },
  deepl: { id: 'deepl', label: 'DeepL', desc: '需要 DeepL API Key' },
  libre: { id: 'libre', label: 'LibreTranslate', desc: '自建或公共实例' },
};

export function browserAvailable() {
  return typeof Translator !== 'undefined';
}

export function targetLang() {
  return settings.targetLang || 'zh';
}

export function providerChain(id = settings.provider) {
  if (id && id !== 'auto') return [id];
  const chain = [];
  if (aiReady()) chain.push('llm');
  chain.push('mymemory');
  if (browserAvailable()) chain.push('browser');
  return chain;
}

export function resolveProvider(id = settings.provider) {
  return providerChain(id)[0];
}

export function providerLabel(id = settings.provider) {
  const real = resolveProvider(id);
  return (PROVIDERS[real] || PROVIDERS.auto).label;
}

// ——— Chrome 内置翻译 ———
let chromePromise = null;
let chromeTranslator = null;
let chromeTarget = null;

export function primeTranslator() {
  if (!browserAvailable()) return Promise.reject(new Error('当前浏览器不支持内置翻译，请使用 Chrome 138+'));
  const target = targetLang();
  if (chromePromise && chromeTarget === target) return chromePromise;
  chromeTarget = target;
  const timeout = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('离线语言包下载超时（网络受限），请改用 AI 学术翻译或 MyMemory')), 45000);
  });
  const create = Translator.create({
    sourceLanguage: 'en',
    targetLanguage: target,
    monitor(m) {
      m.addEventListener('downloadprogress', (e) => {
        window.dispatchEvent(new CustomEvent('pl-translator-progress', { detail: { loaded: e.loaded } }));
      });
    },
  });
  chromePromise = Promise.race([create, timeout])
    .then((t) => { chromeTranslator = t; return t; })
    .catch((err) => { chromePromise = null; chromeTranslator = null; throw err; });
  return chromePromise;
}

async function browserTranslate(text) {
  const t = chromeTranslator || await primeTranslator();
  const chunks = splitSentences(text, 1100);
  let out = '';
  for (const c of chunks) {
    // eslint-disable-next-line no-await-in-loop
    const r = await t.translate(c);
    out += r;
  }
  return out;
}

// ——— MyMemory ———
function decodeEntities(s) {
  const el = document.createElement('textarea');
  el.innerHTML = s;
  return el.value;
}

async function mymemoryTranslate(text) {
  const chunks = splitSentences(text, 380);
  let out = '';
  for (const c of chunks) {
    const q = encodeURIComponent(c);
    let url = `https://api.mymemory.translated.net/get?q=${q}&langpair=en|zh-CN`;
    if (settings.mymemoryEmail) url += `&de=${encodeURIComponent(settings.mymemoryEmail)}`;
    // eslint-disable-next-line no-await-in-loop
    const r = await apiFetch(url);
    if (!r.ok) throw new Error(`MyMemory HTTP ${r.status}`);
    // eslint-disable-next-line no-await-in-loop
    const j = await r.json();
    if (j.responseStatus !== 200 || !j.responseData || !j.responseData.translatedText) {
      throw new Error(j.responseDetails || 'MyMemory 额度可能已用尽');
    }
    const t = decodeEntities(j.responseData.translatedText);
    if (/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(t)) throw new Error('MyMemory 请求超限');
    out += t;
    // eslint-disable-next-line no-await-in-loop
    await sleep(150);
  }
  return out;
}

// ——— Google ———
async function googleTranslate(text) {
  const chunks = splitSentences(text, 1500);
  let out = '';
  for (const c of chunks) {
    let url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(c)}`;
    if (settings.googleProxy) url = settings.googleProxy.replace('{url}', encodeURIComponent(url));
    // eslint-disable-next-line no-await-in-loop
    const r = await apiFetch(url);
    if (!r.ok) throw new Error(`Google HTTP ${r.status}`);
    // eslint-disable-next-line no-await-in-loop
    const j = await r.json();
    out += (j[0] || []).map((x) => x[0]).join('');
  }
  return out;
}

// ——— DeepL ———
async function deeplTranslateBatch(texts) {
  const key = settings.deeplKey;
  if (!key) throw new Error('未配置 DeepL Key');
  const free = /:fx$/.test(key);
  const url = free ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate';
  const body = new URLSearchParams();
  body.set('auth_key', key);
  body.set('source_lang', 'EN');
  body.set('target_lang', 'ZH');
  for (const t of texts) body.append('text', t);
  const r = await apiFetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  if (!r.ok) throw new Error(`DeepL HTTP ${r.status}`);
  const j = await r.json();
  return (j.translations || []).map((x) => x.text);
}

// ——— LibreTranslate ———
async function libreTranslateBatch(texts) {
  const base = (settings.libreUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('未配置 LibreTranslate 地址');
  const r = await apiFetch(`${base}/translate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: texts, source: 'en', target: targetLang().startsWith('zh') ? 'zh' : targetLang(), format: 'text', api_key: settings.libreKey || undefined }),
  });
  if (!r.ok) throw new Error(`LibreTranslate HTTP ${r.status}`);
  const j = await r.json();
  if (Array.isArray(j.translatedText)) return j.translatedText;
  return [j.translatedText];
}

// ——— AI 翻译 ———
function glossaryText() {
  const g = settings.glossary || [];
  if (!g.length) return '（无）';
  return g.map((x) => `${x.en} => ${x.zh}`).join('\n');
}

async function llmTranslateBatch(texts) {
  const content = await chatComplete([
    {
      role: 'system',
      content: `你是英文学术文献翻译专家，翻译成果将直接用于论文精读。请把用户给出的英文段落翻译成简体中文：
- 忠实、通顺，符合中文科技论文表达；不要逐词硬译
- 保留公式、变量、引用编号（如 [12]）、图表编号、URL
- 专业术语按下方术语表统一；表中没有的，选择领域内通用译名
- 不要添加解释、不要省略内容、不要合并段落
术语表：
${glossaryText()}
只输出严格 JSON 对象：{"translations": ["第一段译文", "第二段译文"]}，数组长度必须与输入段落数一致。`,
    },
    { role: 'user', content: JSON.stringify({ paragraphs: texts }) },
  ], { temperature: 0.15, maxTokens: Math.min(7800, 1200 + Math.ceil(texts.reduce((a, t) => a + t.length, 0) * 1.5)) });
  let raw = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('AI 翻译返回格式异常');
    data = JSON.parse(m[0]);
  }
  const arr = Array.isArray(data) ? data : data.translations;
  if (!Array.isArray(arr) || arr.length !== texts.length) throw new Error('AI 翻译段落数不匹配');
  return arr.map((s) => String(s || '').trim());
}

// ——— 统一调度 ———
const GROUP_SIZE = { llm: 4, deepl: 20, libre: 20 };

function cacheKey(provider, text) {
  return `tr|${provider}|${targetLang()}|${hash(text)}`;
}

async function translateGroup(provider, texts) {
  switch (provider) {
    case 'browser': {
      const out = [];
      for (const t of texts) out.push(await browserTranslate(t));
      return out;
    }
    case 'mymemory': {
      const out = [];
      for (const t of texts) out.push(await mymemoryTranslate(t));
      return out;
    }
    case 'google': {
      const out = [];
      for (const t of texts) out.push(await googleTranslate(t));
      return out;
    }
    case 'deepl': return deeplTranslateBatch(texts);
    case 'libre': return libreTranslateBatch(texts);
    case 'llm': return llmTranslateBatch(texts);
    default: throw new Error(`未知翻译引擎：${provider}`);
  }
}

/**
 * 批量翻译段落（auto 模式按引擎链降级）
 * @returns {Promise<string[]>} 与 texts 等长
 */
export async function translateTexts(texts, { providerId, onProgress, signal, force = false } = {}) {
  const chain = providerChain(providerId);
  const results = new Array(texts.length).fill(null);
  const total = texts.length;
  let done = 0;
  const bump = () => { done++; onProgress && onProgress(done, total); };

  let pending = texts.map((text, i) => ({ i, text }));
  let lastError = null;

  for (const provider of chain) {
    if (!pending.length) break;
    if (signal && signal.aborted) throw new Error('已取消');

    const still = [];
    for (const item of pending) {
      // eslint-disable-next-line no-await-in-loop
      const cached = force ? null : await Cache.get(cacheKey(provider, item.text));
      if (cached != null) {
        results[item.i] = cached;
        bump();
      } else {
        still.push(item);
      }
    }
    pending = still;
    if (!pending.length) break;

    try {
      await runProviderBatch(provider, pending, results, { signal, onProgress: bump });
    } catch (err) {
      lastError = err;
      if (signal && signal.aborted) throw err;
    }
    pending = pending.filter((x) => results[x.i] == null);
  }

  if (pending.length) {
    throw lastError || new Error('所有翻译引擎都失败了，请检查网络或在设置中更换引擎');
  }
  return results;
}

async function runProviderBatch(provider, items, results, { signal, onProgress } = {}) {
  const groupSize = GROUP_SIZE[provider] || 1;
  const limit = provider === 'llm' ? 3600 : 8000;
  const groups = [];
  let cur = [];
  let curLen = 0;
  for (const item of items) {
    if (cur.length >= groupSize || (cur.length && curLen + item.text.length > limit)) {
      groups.push(cur);
      cur = [];
      curLen = 0;
    }
    cur.push(item);
    curLen += item.text.length;
  }
  if (cur.length) groups.push(cur);

  const concurrency = provider === 'llm' || provider === 'deepl' || provider === 'libre' ? 2 : 1;
  let next = 0;

  const worker = async () => {
    while (next < groups.length) {
      if (signal && signal.aborted) throw new Error('已取消');
      const g = groups[next++];
      let outs;
      try {
        outs = await translateGroup(provider, g.map((x) => x.text));
      } catch (err) {
        if (g.length > 1) {
          outs = [];
          for (const item of g) {
            // eslint-disable-next-line no-await-in-loop
            outs.push((await translateGroup(provider, [item.text]))[0]);
          }
        } else {
          throw err;
        }
      }
      for (let k = 0; k < g.length; k++) {
        const item = g[k];
        const t = (outs[k] || '').trim();
        if (!t) { results[item.i] = null; continue; }
        results[item.i] = t;
        // eslint-disable-next-line no-await-in-loop
        await Cache.set(cacheKey(provider, item.text), t);
        onProgress && onProgress();
      }
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, groups.length) }, () => worker());
  await Promise.all(workers);
}

export async function getCachedTranslation(text, providerId = settings.provider) {
  for (const provider of providerChain(providerId)) {
    // eslint-disable-next-line no-await-in-loop
    const cached = await Cache.get(cacheKey(provider, text));
    if (cached != null) return cached;
  }
  return null;
}

export async function translateOne(text, opts = {}) {
  const r = await translateTexts([text], opts);
  return r[0];
}

export async function testProvider(providerId) {
  const sample = 'Attention is all you need. The Transformer relies entirely on self-attention.';
  let lastError = null;
  for (const provider of providerChain(providerId)) {
    try {
      if (provider === 'browser') await primeTranslator();
      const out = await translateGroup(provider, [sample]);
      return out[0];
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error('所有引擎都失败了');
}

// ——— 词典（有道优先，英文释义兜底）———
async function lookupYoudao(word) {
  const r = await apiFetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`);
  if (!r.ok) return null;
  const j = await r.json();
  const w = j.ec && j.ec.word && j.ec.word[0];
  if (!w) return null;
  const phonetic = w.usphone ? `/${w.usphone}/` : (w.ukphone ? `/${w.ukphone}/` : '');
  const byPos = new Map();
  for (const tr of w.trs || []) {
    for (const t of tr.tr || []) {
      const text = t.l && t.l.i && t.l.i[0];
      if (!text) continue;
      const m = String(text).match(/^([a-z]+\.)\s*(.*)$/i);
      const pos = m ? `${m[1].toLowerCase().replace(/\.$/, '')}.` : '';
      const bodyText = m ? m[2] : String(text);
      const defs = bodyText.split(/[；;]/).map((x) => x.trim()).filter(Boolean);
      if (!defs.length) continue;
      if (!byPos.has(pos)) byPos.set(pos, []);
      const list = byPos.get(pos);
      for (const d of defs) {
        if (!list.some((x) => x.definition === d)) list.push({ definition: d, example: '' });
      }
    }
  }
  const meanings = [...byPos.entries()].slice(0, 3).map(([pos, defs]) => ({ pos, definitions: defs.slice(0, 6) }));
  if (!meanings.length) return null;
  return {
    word: (w['return-phrase'] && w['return-phrase'].l && w['return-phrase'].l.i) || word,
    phonetic,
    audio: `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`,
    meanings: meanings.slice(0, 3),
    source: 'youdao',
  };
}

async function lookupEnglish(word) {
  const r = await apiFetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
  if (!r.ok) return null;
  const arr = await r.json();
  if (!Array.isArray(arr) || !arr[0]) return null;
  const e = arr[0];
  const phonetic = (e.phonetics || []).find((p) => p.text)?.text || e.phonetic || '';
  const audio = (e.phonetics || []).find((p) => p.audio)?.audio || '';
  const meanings = (e.meanings || []).slice(0, 3).map((m) => ({
    pos: m.partOfSpeech,
    definitions: (m.definitions || []).slice(0, 3).map((d) => ({ definition: d.definition, example: d.example || '' })),
  }));
  return { word: e.word || word, phonetic, audio, meanings, source: 'dictionaryapi' };
}

export async function lookupWord(raw) {
  const word = String(raw || '').toLowerCase().replace(/[^a-z'-]/g, '');
  if (!word || word.length < 2) return null;
  const key = `dict2|${word}`;
  const cached = await Cache.get(key);
  if (cached) return cached;
  let result = null;
  try { result = await lookupYoudao(word); } catch { result = null; }
  if (!result) {
    try { result = await lookupEnglish(word); } catch { result = null; }
  }
  if (result) await Cache.set(key, result);
  return result;
}

export function hasChinese(text) {
  return /[\u4e00-\u9fa5]/.test(text || '');
}
