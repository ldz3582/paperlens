import puppeteer from '../app/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
import fs from 'node:fs';

const OUT = '/Users/liyuhan/Downloads/文献阅读器/test/screenshots';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  userDataDir: '/tmp/pl-profile',
  args: ['--no-sandbox', '--font-render-hinting=none'],
  defaultViewport: { width: 1440, height: 920, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
await page.setCacheEnabled(false);
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 800));
await page.screenshot({ path: `${OUT}/01-home.png` });

const input = await page.$('#fileInput');
await input.uploadFile(new URL('./assets/attention.pdf', import.meta.url).pathname);
await page.waitForSelector('#viewReader:not([hidden])', { timeout: 20000 });
await new Promise((r) => setTimeout(r, 2500));
await page.screenshot({ path: `${OUT}/02-reader.png` });

const info = await page.evaluate(() => {
  const v = window.__PL.viewer();
  return {
    pages: v.numPages,
    scale: v.scale,
    current: v.current,
    rendered: v.rendered.size,
    page1paras: (v.paragraphCache.get(1) || []).length,
    textLayerSpans: document.querySelectorAll('.page .text-layer span').length,
    canvas: !!document.querySelector('.page canvas'),
  };
});
console.log('INFO', JSON.stringify(info, null, 2));
console.log('LOGS\n' + logs.join('\n'));
await browser.close();
