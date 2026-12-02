import puppeteer from '../app/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
import fs from 'node:fs';

const OUT = '/Users/liyuhan/Downloads/文献阅读器/test/screenshots';
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:4173/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  userDataDir: '/tmp/pl-profile',
  args: ['--no-sandbox', '--font-render-hinting=none'],
  defaultViewport: { width: 1440, height: 920, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
await page.setCacheEnabled(false);
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.goto(BASE, { waitUntil: 'networkidle0' });

// 导入
await (await page.$('#fileInput')).uploadFile(new URL('./assets/attention.pdf', import.meta.url).pathname);
await page.waitForSelector('#viewReader:not([hidden])', { timeout: 20000 });
await page.waitForFunction(() => window.__PL?.viewer()?.numPages > 0, { timeout: 20000 });
await sleep(1500);

// 翻译本页
await page.click('#btnTranslatePage');
console.log('waiting translation…');
await page.waitForFunction(() => {
  const zh = [...document.querySelectorAll('.tr-zh')];
  return zh.length > 0 && zh.some((e) => /[\u4e00-\u9fa5]/.test(e.textContent) && !/等待翻译/.test(e.textContent));
}, { timeout: 90000, polling: 500 });
await sleep(1200);
await page.screenshot({ path: `${OUT}/03-translation.png` });

const trSample = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.tr-row')].slice(0, 4);
  return rows.map((r) => ({ en: r.querySelector('.tr-en').textContent.slice(0, 60), zh: r.querySelector('.tr-zh').textContent.slice(0, 80) }));
});
console.log('TRANSLATION', JSON.stringify(trSample, null, 2));

// 划词
await page.evaluate(() => {
  const spans = [...document.querySelectorAll('.page[data-page="1"] .text-layer span')];
  const span = spans.find((s) => /Attention/.test(s.textContent)) || spans[10];
  const range = document.createRange();
  range.selectNodeContents(span);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.getElementById('pdfScroll').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
});
await page.waitForSelector('#selPopup:not([hidden])', { timeout: 5000 });
await page.waitForFunction(() => {
  const t = document.querySelector('#selPopup .sp-tr');
  return t && t.textContent.trim().length > 1 && !document.querySelector('#selPopup .sp-loading');
}, { timeout: 60000, polling: 300 });
await page.screenshot({ path: `${OUT}/04-selection.png` });
const popText = await page.evaluate(() => document.querySelector('#selPopup .sp-tr').textContent.trim());
console.log('POPUP', popText);

// 高亮
await page.evaluate(() => document.querySelector('#selPopup .color-dot').click());
await sleep(600);
const afterHl = await page.evaluate(() => ({
  notes: window.__PL.state.notes.length,
  hl: document.querySelectorAll('.hl').length,
  badge: document.getElementById('notesBadge').textContent,
}));
console.log('HIGHLIGHT', afterHl);

// 覆盖模式
await page.click('#btnOverlay');
await sleep(1800);
await page.screenshot({ path: `${OUT}/05-overlay.png` });
const overlays = await page.evaluate(() => document.querySelectorAll('.tr-overlay').length);
console.log('OVERLAYS', overlays);
await page.click('#btnOverlay');

// 搜索
await page.click('.side-left .tab[data-tab="search"]');
await page.type('#docSearchInput', 'multi-head attention');
await page.keyboard.press('Enter');
await page.waitForFunction(() => document.querySelectorAll('.sr-item').length > 0, { timeout: 30000 });
const hits = await page.evaluate(() => document.querySelectorAll('.sr-item').length);
console.log('SEARCH HITS', hits);

// AI 面板
await page.click('.side-right .tab[data-tab="ai"]');
await sleep(300);
const aiSetup = await page.evaluate(() => !!document.querySelector('.ai-setup'));
console.log('AI SETUP CARD', aiSetup);
await page.screenshot({ path: `${OUT}/06-ai.png` });

// 设置
await page.click('#btnSettings');
await page.waitForSelector('.modal', { timeout: 3000 });
await sleep(400);
await page.screenshot({ path: `${OUT}/07-settings.png` });
await page.keyboard.press('Escape');

// 刷新持久化
const docUrl = await page.evaluate(() => location.href);
await page.goto(docUrl, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__PL?.viewer()?.numPages > 0, { timeout: 20000 });
await sleep(1500);
const persisted = await page.evaluate(() => ({
  notes: window.__PL.state.notes.length,
  hl: document.querySelectorAll('.hl').length,
  trRows: [...document.querySelectorAll('.tr-row')].length,
}));
console.log('PERSISTED', persisted);

console.log('ERRORS\n' + (errors.join('\n') || '(none)'));
await browser.close();
