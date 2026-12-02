// AI 能力：全文速读、段落精读、问答、术语表、高质量翻译
import { settings, persistSettings } from './store.js';
import { canonicalModelId } from './util.js';
import { apiFetch } from './net.js';

export function aiReady() {
  return !!(settings.ai && settings.ai.apiKey);
}

function resolvedModel() {
  const fixed = canonicalModelId(settings.ai.baseUrl, settings.ai.model);
  if (fixed && fixed !== settings.ai.model) {
    settings.ai.model = fixed;
    persistSettings();
  }
  if (/commandcode\.ai/i.test(settings.ai.baseUrl || '') && fixed && !fixed.includes('/')) {
    throw new Error('模型 ID 格式不对：Command Code 需要形如 deepseek/deepseek-v4.1-flash 的 ID，请在设置里点「读取模型」选择');
  }
  return fixed;
}

function aiUrl() {
  const base = (settings.ai.baseUrl || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
  return `${base}/chat/completions`;
}

export async function chatComplete(messages, opts = {}) {
  if (!aiReady()) throw new Error('未配置 AI：请在「设置 → AI」填写 API Key');
  const body = {
    model: resolvedModel() || 'deepseek-chat',
    messages,
    temperature: opts.temperature ?? settings.ai.temperature ?? 0.3,
    stream: false,
    max_tokens: opts.maxTokens || 4096,
  };
  const r = await apiFetch(aiUrl(), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${settings.ai.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`AI 请求失败 (${r.status}) ${t.slice(0, 300)}`);
  }
  const j = await r.json();
  const content = j.choices?.[0]?.message?.content;
  if (!content) throw new Error('AI 返回为空');
  return content;
}

export async function chatStream(messages, { onDelta, signal, maxTokens = 4096, temperature = 0.3 } = {}) {
  if (!aiReady()) throw new Error('未配置 AI：请在「设置 → AI」填写 API Key');
  const body = {
    model: resolvedModel() || 'deepseek-chat',
    messages,
    temperature,
    stream: true,
    max_tokens: maxTokens,
  };
  const r = await apiFetch(aiUrl(), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${settings.ai.apiKey}`,
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`AI 请求失败 (${r.status}) ${t.slice(0, 300)}`);
  }
  if (!r.body) {
    const j = await r.json();
    const c = j.choices?.[0]?.message?.content || '';
    onDelta && onDelta(c, c);
    return c;
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buffer = '';
  let full = '';
  while (true) {
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    buffer += dec.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const data = s.slice(5).trim();
      if (data === '[DONE]') return full;
      try {
        const j = JSON.parse(data);
        const d = j.choices?.[0]?.delta?.content;
        if (d) { full += d; onDelta && onDelta(d, full); }
      } catch { /* 忽略心跳 */ }
    }
  }
  return full;
}

function truncate(text, n) {
  if (!text || text.length <= n) return text;
  return `${text.slice(0, n)}\n\n...[已截断，共 ${text.length} 字符]`;
}

export const PROMPTS = {
  summarize: (title, text) => [
    {
      role: 'system',
      content: `你是资深科研工作者和中文期刊编辑，擅长把英文论文讲清楚。请阅读用户提供的论文原文，用简体中文输出结构化速读笔记，使用 Markdown。要求：
1. 一句话结论（不超过 40 字，直接给结论）
2. 研究问题与动机
3. 方法/模型（关键设计，尽量具体）
4. 数据与实验设置
5. 主要结果（带关键数字）
6. 创新点与贡献
7. 局限与可改进之处
8. 对读者最有价值的 3 个 takeaway
9. 关键术语表（英文术语 → 中文译名 → 一句话解释，5-8 条）
不得编造原文没有的数据或结论；不确定处标注「文中未明确」。`,
    },
    { role: 'user', content: `论文标题：${title || '（未知）'}\n\n论文原文：\n${text}` },
  ],
  explain: (passage) => [
    {
      role: 'system',
      content: `你是耐心的导师，帮助中国研究者精读英文论文段落。请用简体中文输出：
### 段落翻译
给出准确、符合学术表达习惯的中文翻译。
### 逐句拆解
按句子给出「英文原句 → 中文 → 这句话在论证中的作用（背景/方法/结果/解释/转折）」。
### 难点与术语
列出长难句的语法结构、专业术语（英文 → 中文 → 解释）。
### 我的理解
用 2-3 句话概括这段到底在说什么。
只依据给定文本，不要编造。`,
    },
    { role: 'user', content: `请精读以下段落：\n\n${passage}` },
  ],
  ask: (question, context) => [
    {
      role: 'system',
      content: `你是论文阅读助手。基于提供的论文内容回答问题，用简体中文，条理清晰。若论文内容不足以回答，请明确说明，并给出你的一般性知识（需标注）。引用原文时附上简短英文原句。`,
    },
    { role: 'user', content: `论文内容：\n${context}\n\n问题：${question}` },
  ],
};

export async function summarizePaper({ title, text, signal }) {
  return chatStream(PROMPTS.summarize(title, truncate(text, 60000)), { signal, maxTokens: 3500, temperature: 0.25 });
}

export async function explainPassage(passage, { signal } = {}) {
  return chatStream(PROMPTS.explain(truncate(passage, 8000)), { signal, maxTokens: 2600, temperature: 0.2 });
}

export async function askPaper(question, context, { signal } = {}) {
  return chatStream(PROMPTS.ask(question, truncate(context, 30000)), { signal, maxTokens: 2200, temperature: 0.3 });
}

export function buildPaperContext(paragraphs, maxChars = 30000) {
  let out = '';
  for (const p of paragraphs) {
    if (out.length + p.text.length > maxChars) break;
    out += p.text + '\n\n';
  }
  return out;
}
