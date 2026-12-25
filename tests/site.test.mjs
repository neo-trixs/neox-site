// 首页 / 英文页交互端到端：归因、方案带入、事件上报、表单提交、命令复制。
// 用本地 mock API 替身，不碰线上 Worker。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { serve, launch, chromePath } from './cdp.mjs';
import { REPO } from './lib.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (page, expr, ms = 2500) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate('return (' + expr + ')')) return true;
    await wait(50);
  }
  return false;
};

const ev = (page, expr) => page.evaluate('return ' + expr);

let requests = [];
let mock;
let mockUrl;
let srv;
let browser;

before(async () => {
  mock = createServer(async (req, res) => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type',
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url, 'http://mock');
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    requests.push({ method: req.method, path: url.pathname, body });
    res.writeHead(200, { 'content-type': 'application/json', ...cors });
    if (url.pathname === '/api/visit') res.end(JSON.stringify({ ok: true, visits_today: 5, visits_total: 42 }));
    else if (url.pathname === '/api/message') res.end(JSON.stringify({ ok: true, id: 7, notified: false }));
    else res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  mockUrl = `http://127.0.0.1:${mock.address().port}`;
  const zh = readFileSync(REPO + 'zh/index.html', 'utf8');
  const en = readFileSync(REPO + 'index.html', 'utf8');
  const inject = (h, src) => h.replace(src, `<script>window.NEOX_API_BASE=${JSON.stringify(mockUrl)}</script>${src}`);
  srv = await serve(REPO, {
    virtual: {
      '/__t_zh.html': inject(zh, '<script src="/assets/site.js" defer></script>'),
      '/__t_en.html': inject(en, '<script src="assets/site.js" defer></script>'),
    },
  });
  if (chromePath()) browser = await launch();
});

after(async () => {
  try { if (browser) await browser.close(); } catch {}
  try { if (srv) srv.close(); } catch {}
  try { if (mock) mock.close(); } catch {}
});

test('中文首页：归因、实时读数、方案带入、事件、表单、复制', { timeout: 40000 }, async (t) => {
  if (!browser) return t.skip('no Chrome/Chromium');
  requests = [];
  const page = browser.page;
  await page.goto(`${srv.url}/__t_zh.html?utm_source=hn&utm_medium=post&utm_campaign=launch`);
  await wait(300);
  const attr = await ev(page, `localStorage.getItem('neox_attr_v1')`);
  const parsed = JSON.parse(attr);
  assert.equal(parsed.source, 'hn');
  assert.equal(parsed.medium, 'post');
  assert.equal(parsed.campaign, 'launch');
  assert.ok(requests.some((r) => r.path === '/api/visit' && r.body.utm.source === 'hn'));

  assert.ok(await waitFor(page, `document.getElementById('live-stats').hidden === false`));
  assert.equal(await ev(page, `document.getElementById('ls-total').textContent`), '42');

  await page.evaluate(`document.querySelector('[data-plan="checkup"]').click()`);
  await wait(100);
  assert.equal(await ev(page, `document.getElementById('form-plan').value`), 'checkup');
  assert.match(await ev(page, `document.getElementById('chosen-plan').textContent`), /门证付费体检/);
  assert.ok(requests.some((r) => r.path === '/api/event' && r.body.event === 'cta_click' && r.body.detail === 'plan-checkup'));

  // 原生校验：坏邮箱不触发提交
  await page.evaluate(`(() => { const f = document.getElementById('msg-form'); f.elements.name.value='张三'; f.elements.email.value='bad'; f.elements.body.value='想看门证'; f.requestSubmit(); })()`);
  await wait(150);
  assert.equal(await ev(page, `document.getElementById('msg-form').elements.email.checkValidity()`), false);
  assert.ok(!requests.some((r) => r.path === '/api/message'));

  await page.evaluate(`(() => { const f = document.getElementById('msg-form'); f.elements.email.value='zh@example.com'; f.requestSubmit(); })()`);
  assert.ok(await waitFor(page, `document.getElementById('msg-status').textContent.includes('已收到')`));
  const msg = requests.find((r) => r.path === '/api/message');
  assert.ok(msg);
  assert.equal(msg.body.email, 'zh@example.com');
  assert.equal(msg.body.plan, 'checkup');
  assert.equal(msg.body.utm.source, 'hn');
  assert.equal(msg.body.path, '/__t_zh.html');
  assert.ok(requests.some((r) => r.path === '/api/event' && r.body.event === 'lead_submit' && r.body.detail === 'checkup'));
  assert.equal(await ev(page, `document.getElementById('form-plan').value`), '');
  assert.equal(await ev(page, `document.getElementById('chosen-plan').hidden`), true);

  // 命令块点击复制
  await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__copied = t; } }, configurable: true }); document.querySelector('pre.cmd').click();`);
  await wait(150);
  const copied = await ev(page, `window.__copied || ''`);
  assert.match(copied, /pgrep/);
  assert.ok(!copied.includes('#'));
  assert.ok(requests.some((r) => r.path === '/api/event' && r.body.event === 'copy_command'));

  // 价格区曝光
  await page.evaluate(`document.getElementById('pricing').scrollIntoView()`);
  assert.ok(await waitFor(page, `sessionStorage.getItem('neox_pricing_seen') === '1'`));
  assert.ok(requests.some((r) => r.path === '/api/event' && r.body.event === 'pricing_view'));
});

test('英中双语结构：根站与证据页为英文，中文页保留在 /zh/', () => {
  const en = readFileSync(REPO + 'index.html', 'utf8');
  const enEvidence = readFileSync(REPO + 'evidence/index.html', 'utf8');
  for (const [name, html] of [['index.html', en], ['evidence/index.html', enEvidence]]) {
    assert.equal(/[\u4e00-\u9fff]/.test(html), false, `${name} 仍含中文字符`);
    assert.match(html, /<html lang="en">/);
    assert.match(html, /rel="canonical" href="https:\/\/neox\.loc\.cc\/(?:evidence\/)?"/);
  }
  assert.match(en, /hreflang="zh-CN" href="https:\/\/neox\.loc\.cc\/zh\/"/);
  assert.match(en, /hreflang="en" href="https:\/\/neox\.loc\.cc\/"/);
  const zh = readFileSync(REPO + 'zh/index.html', 'utf8');
  assert.match(zh, /<html lang="zh-CN">/);
  assert.match(zh, /rel="canonical" href="https:\/\/neox\.loc\.cc\/zh\/"/);
  const zhEvidence = readFileSync(REPO + 'zh/evidence/index.html', 'utf8');
  assert.match(zhEvidence, /rel="canonical" href="https:\/\/neox\.loc\.cc\/zh\/evidence\/"/);
});

test('英文页：英文文案、方案带入与提交', { timeout: 40000 }, async (t) => {
  if (!browser) return t.skip('no Chrome/Chromium');
  requests = [];
  const page = browser.page;
  await page.goto(`${srv.url}/__t_en.html?utm_source=x&utm_medium=social`);
  await wait(300);
  assert.equal(await ev(page, `document.documentElement.lang`), 'en');
  await page.evaluate(`document.querySelector('[data-plan="landing"]').click()`);
  await wait(100);
  assert.match(await ev(page, `document.getElementById('chosen-plan').textContent`), /Selected: GateProof Landing/);
  assert.equal(await ev(page, `document.getElementById('form-plan').value`), 'landing');
  await page.evaluate(`(() => { const f = document.getElementById('msg-form'); f.elements.email.value='en@example.com'; f.elements.body.value='Need an audit'; f.requestSubmit(); })()`);
  assert.ok(await waitFor(page, `document.getElementById('msg-status').textContent.includes('Sent')`));
  const msg = requests.find((r) => r.path === '/api/message');
  assert.ok(msg);
  assert.equal(msg.body.plan, 'landing');
  assert.equal(msg.body.utm.source, 'x');
  assert.equal(msg.body.email, 'en@example.com');
});
