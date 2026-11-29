/*
 * acceptance/tools/shoot.mjs —— 「无限阅读」迁移基线截图工具
 *
 * 产出：
 *   acceptance/<版本>/shots/{序号}-{状态}-{屏幕}-{宽度}.png
 *   acceptance/<版本>/shots/manifest.json（每张图的元信息 + 未能截图项及原因 + console error / pageerror）
 *   （<版本> 取自根目录 VERSION；截图基线按需生成、不入库）
 *
 * 用法：node acceptance/tools/shoot.mjs [--state=empty|seeded] [--width=390|1280]
 *                                [--out=acceptance/…/shots] [--only=<PLAN.key>]
 *       --out：产出目录（相对仓库根；默认 acceptance/<版本>/shots 基线）；
 * --only：只落这个 key 的图（其余步骤照走，只是不截图）——逐屏前后截图用。
 *
 *  - 只新增文件，不改任何现有源码；页面一律 file:// 打开（双击 index.html 的真实形态），不联网。
 *  - Chromium 走系统 Chrome（channel:'chrome'），不下载浏览器。
 *  - empty  = 干净浏览器上下文（无存档）；seeded = 页面内播种一局（回合 / 分叉 / 图 / 存档点）之后。
 *  - 动效静默例外：浏览器上下文 reducedMotion:reduce（CSS @media 兜底 + JS 动画路径跳过），
 *    截图前把鼠标移到中性点（阅读页特意悬停舞台，让舞台按钮完整显示）并等动效稳定。
 *  - 只截 viewport（fullPage:false），deviceScaleFactor=1。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, launch } from './harness.mjs';

// 版本号只认根目录 VERSION：默认产出目录 acceptance/<版本>/shots 由它拼出来
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
// 生图 / 生视频停用位（src/core/featureFlags.ts）：停用期画师工作台 / 画风锚定的入口是 disabled，
// 这两步必然等到超时，直接跳过并记进 manifest.skipped，别让整轮 seeded 断在这里。
const IMAGE_VIDEO_DISABLED = /const\s+IMAGE_VIDEO_DISABLED\s*=\s*true/.test(
  fs.readFileSync(path.join(ROOT, 'src', 'core', 'featureFlags.ts'), 'utf8'));
// 本地服务三件套停用位（同一文件）：停用期「＋」菜单三个入口是 disabled，
// 写邮件 / 代下单两个弹窗打不开、定时主动那一跳也点不动，改从设置页拍同一批字段。
const SIDECAR_DISABLED = /const\s+SIDECAR_DISABLED\s*=\s*true/.test(
  fs.readFileSync(path.join(ROOT, 'src', 'core', 'featureFlags.ts'), 'utf8'));

// 产出目录默认是迁移基线；--out=<相对 ROOT 的目录> 可改写
let OUT = path.join(ROOT, 'acceptance', VERSION, 'shots');
let ONLY = null;   // --only=<PLAN.key>：只拍这个 key 的图（其余步骤照走，只是不落图）
// 「双击 index.html 的真实形态」 = 构建出的单文件产物（源码入口是 ES module，
// file:// 会被浏览器拦）。先 npm run build:single，再跑本脚本。
const APP_URL = pathToFileURL(path.join(ROOT, 'dist', 'single', 'index.html')).href;

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

/* ================= 截图清单（序号 = 下标 + 1，两个宽度共用） ================= */
const PLAN = [
  // —— empty：无存档 ——
  { key: 'start', state: 'empty', screen: 'start', expect: '#screen-start:not(.hidden)', note: '首页（无「继续上次」）：ASCII 无限符号 + 两张模式卡（剧情 / 聊天）+ 底部文字入口' },
  { key: 'shelf', state: 'empty', screen: 'shelf', expect: '#screen-shelf:not(.hidden)', note: '书架空态' },
  { key: 'settings-nav', state: 'empty', screen: 'settings-nav', widths: [390], expect: '#set-nav', note: '设置弹窗 · 分组列表（仅窄屏 ≤720px 是「列表→下钻」态）' },
  { key: 'settings-models', state: 'empty', screen: 'settings-models', expect: '#modal-settings:not(.hidden)', note: '设置 · 模型（剧情对话模型 / 模型库）' },
  { key: 'settings-subs', state: 'empty', screen: 'settings-subs', expect: '#modal-settings:not(.hidden)', note: '设置 · 辅助模型（画师子代理 / 书记员 / 起草模型）' },
  { key: 'settings-image', state: 'empty', screen: 'settings-image', expect: '#modal-settings:not(.hidden)', note: '设置 · 生图与画风' },
  { key: 'settings-tools', state: 'empty', screen: 'settings-tools', expect: '#modal-settings:not(.hidden)', note: '设置 · 工具与服务（生成过程 / 本地服务 / 邮件 / 定时主动 / 购物支付）' },
  { key: 'settings-data', state: 'empty', screen: 'settings-data', expect: '#modal-settings:not(.hidden)', note: '设置 · 数据（用户画像 / 本地存储）' },
  { key: 'settings-look', state: 'empty', screen: 'settings-look', expect: '#modal-settings:not(.hidden)', note: '设置 · 外观（界面）' },
 // 序号 10 的最终处置：原「设置 · 当前故事」随「当前故事」组迁出全局设置而退役，
  // 空位原地复用为「本对话设置 · 世界状态卡二级视图」（PLAN 序号 = 文件名前缀，不重排）。
  { key: 'story-world-edit', state: 'seeded', screen: 'story-world-edit', expect: '#prefs-world', note: '本对话设置 · 世界状态卡二级视图（面板内下钻：人物行卡 + sticky 保存栏）' },
  { key: 'modal-new', state: 'empty', screen: 'modal-new', expect: '#modal-new:not(.hidden)', note: '新故事弹窗（两张模式卡：剧情 / 聊天）' },
  { key: 'modal-wizard', state: 'empty', screen: 'modal-wizard', expect: '#modal-wizard:not(.hidden)', note: '开局设定向导（剧情模式）' },
  { key: 'modal-import-text', state: 'empty', screen: 'modal-import-text', expect: '#modal-import-text:not(.hidden)', note: '粘贴剧情文本导入弹窗' },
  { key: 'modal-confirm', state: 'empty', screen: 'modal-confirm', expect: '#modal-confirm:not(.hidden)', note: '确认弹窗（设置→数据→清空本地存档与设置 触发，无输入框）' },
  // —— seeded：页面内播种一局之后 ——
  { key: 'start', state: 'seeded', screen: 'start', expect: '#btn-continue:not(.hidden)', note: '首页（有「继续上次」，带最近故事名）' },
  { key: 'shelf', state: 'seeded', screen: 'shelf', expect: '#screen-shelf:not(.hidden)', note: '书架（有故事卡片）' },
  { key: 'game', state: 'seeded', screen: 'game', expect: '#screen-game:not(.hidden)', note: '阅读页：聊天记录 / 舞台占位图 / 缩略图条 / 选项托盘展开；鼠标悬停舞台以完整显示舞台按钮' },
  { key: 'hud-more', state: 'seeded', screen: 'hud-more', expect: '#hud-more-menu:not(.hidden)', note: '阅读页顶栏「⋯」更多菜单（存档点 / 分支 / 作画 / 本对话设置 / 全局设置）' },
  { key: 'branch', state: 'seeded', screen: 'branch', expect: '#branch-page:not(.hidden)', note: '分支页：SVG 分支树（含一次分叉）+ 右侧节点详情面板' },
  { key: 'painter', state: 'seeded', screen: 'painter', expect: '#modal-painter:not(.hidden)', note: '画师工作台（看 / 改这张图的提示词）' },
  { key: 'anchor', state: 'seeded', screen: 'anchor', expect: '#modal-anchor:not(.hidden)', note: '画风锚定：4 张候选试画（本地占位图）' },
  { key: 'card', state: 'seeded', screen: 'card', expect: '#modal-card:not(.hidden)', note: '角色卡编辑弹窗' },
  { key: 'story-prefs', state: 'seeded', screen: 'story-prefs', expect: '#story-prefs:not(.hidden)', note: '本对话设置面板（覆盖行 + 故事数据：推进模式/存档点/世界状态卡）' },
  { key: 'modal-confirm', state: 'seeded', screen: 'modal-confirm', expect: '#modal-confirm:not(.hidden)', note: '确认弹窗（打一个存档点，带名字输入框）' },
  { key: 'toast', state: 'seeded', screen: 'toast', expect: '#toast:not(.hidden)', note: '提示条（打完存档点的「已打存档点」）' },
  { key: 'modal-export', state: 'seeded', screen: 'modal-export', expect: '#modal-export:not(.hidden)', note: '导出弹窗（书架行「⋯」→ 导出）' },
  { key: 'modal-email', state: 'seeded', screen: 'modal-email', expect: '#modal-email:not(.hidden)', note: '写邮件弹窗（入口仅聊天模式：先在「本对话设置→推进模式」切到聊天）' },
  { key: 'modal-payment', state: 'seeded', screen: 'modal-payment', expect: '#modal-payment:not(.hidden)', note: '代下单弹窗（同上，聊天模式）' },
  { key: 'settings-schedule', state: 'seeded', screen: 'settings-schedule', expect: '#fs-schedule', note: '定时主动（「＋」→ 定时主动：设置·工具与服务，滚动到「定时主动」分区）' },
  { key: 'lightbox', state: 'seeded', screen: 'lightbox', expect: '#lightbox:not(.hidden)', note: '图片灯箱（聊天模式内联图气泡点开的大图）' },
 // —— 补拍：本对话设置面板的新交互 ——
  { key: 'story-savepoints', state: 'seeded', screen: 'story-savepoints', expect: '#sp-list', note: '本对话设置 · 存档点列表（n 个 + 摘要行）' },
  { key: 'story-world-empty', state: 'seeded', screen: 'story-world-empty', expect: '#prefs-world', note: '本对话设置 · 世界状态卡二级视图（新故事：空世界，表单全空）' },
];

/* 明确不截 / 只在某状态截的项与原因（进 manifest.skipped） */
const KNOWN_GAPS = [
  { item: 'modal-painter / modal-export / modal-card / lightbox / toast', state: 'empty', reason: '依赖故事数据（要有存档、图片或角色卡），empty 上游入口直接拦掉' },
  { item: 'modal-anchor（画风锚定）', state: 'empty', reason: '试画 4 张候选要生图适配器；empty 是未配置的普通模式，点了只会报「没配模型」' },
  { item: 'modal-email / modal-payment / 定时主动', state: 'empty', reason: '入口只在聊天模式出现，empty 无故事可切模式' },
  { item: 'settings-nav（设置分组列表）', state: 'seeded', reason: '与 empty 的设置弹窗同构，全局设置只在 empty 逐分组截；seeded 只补「本对话设置」与「定时主动」' },
  { item: '10 号序（原 settings-story）', state: 'empty', reason: '「当前故事」组归本对话设置（全局设置只放全局项），empty 里无故事可截；PLAN 序号原地复用为 seeded 的世界卡二级视图（story-world-edit），序号不重排' },
];

/* ================= 小工具 ================= */
const log = (...a) => console.log('[shoot]', ...a);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const pad2 = (n) => String(n).padStart(2, '0');

function parseArgs() {
  const out = { state: null, width: null, out: null, only: null };
  for (const a of process.argv.slice(2)) {
    const m = a.match(/^--([\w-]+)=(.+)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

async function openApp(page, query) {
 // 应用不再有全局 IR；种子 / 档位 / 断言用的测试面只在 ?ir-test=1 时挂载。
  const extra = query ? '&' + String(query).replace(/^[?&]/, '') : '';
  await page.goto(APP_URL + '?ir-test=1' + extra, { waitUntil: 'load' });
  // 启动完成的信号 = 弹窗外壳已安装（html[data-motion] 是静态属性，不再等 JS 写）。
  await page.waitForFunction(() => !!document.documentElement.dataset.motion, null, { timeout: 15000 });
  await page.waitForSelector('#modal-shell-host', { state: 'attached', timeout: 15000 });
  await page.waitForFunction(() => !!window.__IR_TEST__, null, { timeout: 15000 });
  await sleep(600);
  // 首次启动（还没接入过模型）会自动弹「接入向导」，它会挡住底下所有点击：
  // 空表单直接关掉不会问「丢弃」，万一弹了确认框就顺手确认。
  if (await page.locator('#modal-connect:not(.hidden)').count()) {
    await page.click('#btn-close-connect');
    await sleep(400);
    if (await page.locator('#modal-confirm:not(.hidden)').count()) {
      await page.click('#cf-ok');
      await sleep(300);
    }
  }
}

// 截图前的稳定化：藏掉瞬态 toast、失焦、鼠标挪到中性点（或舞台）、等动效收干净
async function settle(page, opts) {
  opts = opts || {};
  if (!opts.keepToast) {
    await page.evaluate(() => {
      const t = document.getElementById('toast');
      if (t) t.classList.add('hidden');
    });
  }
  await page.evaluate(() => {
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (_) {}
  });
  if (opts.hoverStage) {
    const box = await page.locator('#stage-wrap').boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await page.mouse.move(2, 2);
  }
  await sleep(opts.wait || 550);
}

// 打开顶栏「⋯」菜单（用 DOM click：菜单项随后用真实点击取）
async function openHudMenu(page) {
  await page.evaluate(() => { const b = document.getElementById('btn-hud-more'); if (b) b.click(); });
  await page.waitForSelector('#hud-more-menu:not(.hidden)', { timeout: 5000 });
  await sleep(200);
}

// 分支树节点：优先点节点里的实心圆（一定在 g 的点击热区里），失败再退到 g 本体
async function clickBranchNode(page, idx) {
  const dot = page.locator('#branch-svg g[data-id]').nth(idx).locator('circle.dot');
  try {
    await dot.click({ timeout: 3000 });
  } catch (_) {
    await page.locator('#branch-svg g[data-id]').nth(idx).click({ force: true });
  }
  await sleep(400);
}

/* ================= 主流程 ================= */
async function main() {
  const args = parseArgs();
  if (args.out) OUT = path.resolve(ROOT, args.out);
  if (args.only) ONLY = args.only;
  fs.mkdirSync(OUT, { recursive: true });
  // 增量安全：只删本轮要重拍的图（按 --state / --width 过滤），别的产物原样保留——
  // 中途被打断也不会把已拍好的图全丢掉。
  const inScope = (state, width) =>
    (!args.state || state === args.state) && (!args.width || String(width) === String(args.width));
  for (const f of fs.readdirSync(OUT)) {
    const m = f.match(/^\d+-(empty|seeded)-.+-(390|1280)\.png$/);
    if (m && inScope(m[1], +m[2])) fs.rmSync(path.join(OUT, f), { force: true });
  }

  // 与上一轮 manifest 合并：本轮范围内的记录用新结果替换，范围外的（含截图与 skipped）保留
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8')); } catch (_) {}
  const keepOutScope = (arr) => (prev && Array.isArray(arr))
    ? arr.filter(x => x && x.state && x.width && !inScope(x.state, x.width)) : [];

  const manifest = {
    project: 'infinite-reading',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    tool: 'acceptance/tools/shoot.mjs',
    entry: APP_URL,
    naming: '{序号}-{状态}-{屏幕}-{宽度}.png，状态 ∈ empty|seeded，序号 = PLAN 顺序',
    viewports: VIEWPORTS.map(v => ({ width: v.width, height: v.height, deviceScaleFactor: 1 })),
    states: {
      empty: '干净浏览器上下文（无 localStorage / IndexedDB 存档），普通模式打开 index.html',
      seeded: '干净上下文 + 页面内播种一局：4 个回合（含一次分叉）、两张图、两个存档点；画师 / 锚定 / 本地服务只在页面里注册测试桩，不发真实请求',
    },
    motion: null,
    notes: [
      '页面一律以 ?ir-test=1 打开，经 src/main.js 的验收钩子（window.__IR_TEST__）播种 / 锁档位；不带该参数时产物没有这个对象。',
      '截图前隐藏瞬态 toast、鼠标移到 (2,2) 中性点（阅读页特意悬停舞台以完整显示舞台按钮），避免半悬停态。',
      'modal-email / modal-payment / 定时主动的入口只在聊天(chat)模式出现：seeded 尾段用「本对话设置 → 推进模式」把播种故事切到聊天后再截，其余截图都保持剧情(choice)模式。',
      '全部截图只截 viewport（fullPage:false）。',
    ],
    shots: [],
    skipped: KNOWN_GAPS.slice(),
    console: [],
  };

  const browser = await launch();
  try {
    for (const vp of VIEWPORTS) {
      if (args.width && String(vp.width) !== String(args.width)) continue;
      for (const state of ['empty', 'seeded']) {
        if (args.state && state !== args.state) continue;
        await runPass(browser, state, vp, manifest);
      }
    }
  } finally {
    await browser.close();
  }

  // 合并范围外的旧记录（截图 / skipped / console），范围内的已被本轮新结果取代
  manifest.shots = keepOutScope(prev ? prev.shots : null).concat(manifest.shots);
  const newSkipped = manifest.skipped;
  manifest.skipped = keepOutScope(prev ? prev.skipped : null).concat(newSkipped)
    .filter((x, i, a) => a.findIndex(y => y.item === x.item && y.state === x.state && y.width === x.width) === i);
  manifest.console = keepOutScope(prev ? prev.console : null).concat(manifest.console);
  if (prev && prev.motion && !manifest.shots.some(s => inScope(s.state, s.width))) manifest.motion = prev.motion;

  manifest.shots.sort((a, b) => (a.seq - b.seq) || (a.width - b.width));
  manifest.summary = {
    shots: manifest.shots.length,
    byState: countBy(manifest.shots, s => s.state),
    byWidth: countBy(manifest.shots, s => String(s.width)),
    screens: Array.from(new Set(manifest.shots.map(s => s.state + '/' + s.screen))).length,
    consoleErrors: manifest.console.reduce((n, c) => n + c.errors.length, 0),
    skipped: manifest.skipped.length,
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  log('done →', path.join(OUT, 'manifest.json'));
  log('shots:', manifest.summary.shots, 'console errors:', manifest.summary.consoleErrors, 'skipped:', manifest.summary.skipped);
}

function countBy(arr, fn) {
  const out = {};
  for (const x of arr) { const k = fn(x); out[k] = (out[k] || 0) + 1; }
  return out;
}

async function runPass(browser, state, vp, manifest) {
  const passName = state + '-' + vp.width;
  log('== pass', passName, '==');
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  const errors = [];
  const failedRequests = [];
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const loc = m.location && m.location();
    const at = (loc && loc.url) ? loc.url.slice(0, 200) : '';
    // 本地服务没启动时，启动探测的 /health 会打一条 ERR_CONNECTION_REFUSED：
    // 那是 empty 状态的真实形态（不是页面错误），记进 failedRequests 就够了
    if (at.indexOf('127.0.0.1:4319') >= 0 && /ERR_CONNECTION_REFUSED|Failed to fetch/.test(m.text())) return;
    errors.push({ kind: 'console', text: m.text().slice(0, 300), at });
  });
  page.on('pageerror', e => errors.push({ kind: 'pageerror', text: String(e).slice(0, 300) }));
  page.on('requestfailed', r => {
    const f = r.failure && r.failure();
    const item = { url: r.url().slice(0, 200), error: (f && f.errorText) || '' };
    if (!failedRequests.some(x => x.url === item.url)) failedRequests.push(item);
  });

  // snap(key)：按 PLAN 元数据落一张图
  const snap = async (key, opts) => {
    opts = opts || {};
    const idx = PLAN.findIndex(p => p.key === key && p.state === state);
    if (idx < 0) throw new Error('PLAN 里没有 ' + state + '/' + key);
    const item = PLAN[idx];
    if (ONLY && item.key !== ONLY) return;   // --only：这一步不落图，流程照走
    if (item.widths && item.widths.indexOf(vp.width) < 0) {
      manifest.skipped.push({
        item: state + '/' + item.screen, state, width: vp.width,
        reason: '该形态只有窄屏有：' + (opts.reason || item.note),
      });
      return;
    }
    await settle(page, opts);
    let expectNote = '';
    if (item.expect) {
      const ok = await page.locator(item.expect).count();
      if (!ok) expectNote = ' ⚠️ 截图前未见到 ' + item.expect;
    }
    const file = `${pad2(idx + 1)}-${state}-${item.screen}-${vp.width}.png`;
    await page.screenshot({ path: path.join(OUT, file), fullPage: false });
    manifest.shots.push({
      seq: idx + 1, file, state, screen: item.screen,
      width: vp.width, height: vp.height,
      url: page.url(),
      note: (opts.note || item.note) + expectNote,
    });
    log('  shot', file);
  };

  try {
    if (state === 'empty') await runEmpty(page, snap, vp, manifest);
    else await runSeeded(page, snap, vp, manifest);
  } catch (e) {
    manifest.skipped.push({ item: state + '@' + vp.width + ' 整轮', state, width: vp.width, reason: '脚本中断：' + ((e && e.message) || e) });
    log('  PASS ERROR', String(e && e.stack || e));
  }

  const motion = await page.evaluate(() => (document.documentElement.dataset.motion || '')).catch(() => '?');
  const onLine = await page.evaluate(() => (typeof navigator !== 'undefined' ? navigator.onLine : null)).catch(() => null);
  manifest.console.push({ state, width: vp.width, dataMotion: motion, navigatorOnLine: onLine, errors, failedRequests });
  if (!manifest.motion) manifest.motion = {
    level: motion,
    how: "context(reducedMotion:'reduce')：系统「减少动态效果」静默例外（CSS @media 兜底 + JS 动画路径跳过）；html[data-motion] 静态为 rich",
  };
  await ctx.close();
}

/* ---------- empty：无存档 ---------- */
async function runEmpty(page, snap, vp, manifest) {
  await openApp(page, '');
  const stories = await page.evaluate(() => (window.__IR_TEST__ && __IR_TEST__.Store && __IR_TEST__.Store.listStories) ? __IR_TEST__.Store.listStories().length : -1);
  if (stories !== 0) manifest.skipped.push({ item: 'empty 存档清零校验', state: 'empty', width: vp.width, reason: '上下文里读到 ' + stories + ' 个故事（预期 0）' });

  await snap('start');
  await page.click('#btn-start-shelf');
  await page.waitForSelector('#screen-shelf:not(.hidden)');
  await sleep(400);
  await snap('shelf');

  // —— 设置弹窗逐分组 ——
  await page.click('#btn-shelf-settings');
  await page.waitForSelector('#modal-settings:not(.hidden)');
  await sleep(500);
  await snap('settings-nav');   // 只有窄屏会截
  const groups = [
    ['settings-models', 'g-models'], ['settings-subs', 'g-subs'], ['settings-image', 'g-image'],
    ['settings-tools', 'g-tools'], ['settings-data', 'g-data'], ['settings-look', 'g-look'],
 // g-story「当前故事」组已迁入本对话设置面板（#prefs-story），
    // 全局设置没有这个分组了；PLAN 里的 settings-story 条目保留不重排（序号 = 文件名前缀）。
  ];
  for (const [key, group] of groups) {
    if (await page.locator('#set-back:not(.hidden)').count()) await page.click('#set-back');
    await page.click(`.set-nav-item[data-group="${group}"]`);
    await sleep(400);
    await snap(key);
  }
  await page.click('#btn-close-settings');
  await sleep(300);

  // —— 新建弹窗 → 开局向导 ——
  await page.click('#btn-new-story');
  await page.waitForSelector('#modal-new:not(.hidden)');
  await sleep(400);
  await snap('modal-new');
  await page.click('#modal-new .mode-card[data-mode="choice"]');
  await page.waitForSelector('#modal-wizard:not(.hidden)');
  await sleep(400);
  await snap('modal-wizard');
  await page.click('#btn-close-wizard');
  await sleep(300);

  // —— 文本导入弹窗 ——
  await page.click('#btn-import-text');
  await page.waitForSelector('#modal-import-text:not(.hidden)');
  await sleep(400);
  await snap('modal-import-text');
  await page.click('#btn-close-import-text');
  await sleep(300);

  // —— 确认弹窗（危险操作） ——
  await page.click('#btn-shelf-settings');
  await page.waitForSelector('#modal-settings:not(.hidden)');
  await sleep(400);
  if (await page.locator('#set-back:not(.hidden)').count()) await page.click('#set-back');
  await page.click('.set-nav-item[data-group="g-data"]');
  await sleep(400);
  await page.click('#btn-clear-save');
  await page.waitForSelector('#modal-confirm:not(.hidden)');
  await sleep(400);
  await snap('modal-confirm');
  await page.click('#btn-close-confirm');
  await sleep(300);
  await page.click('#btn-close-settings');
  await sleep(200);
}

/* ---------- seeded 播种：页面内直接写入一局（含回合 / 分叉 / 两张图 / 存档点） ----------
 * 离线演示模式下线后，seeded 不再依赖任何内置剧本：用 __IR_TEST__.Store / __IR_TEST__.Tree / __IR_TEST__.Context
 * 的真实写入路径造一份存档（与 acceptance/tools/fixture.mjs 同口径），再进阅读页截图。
 * 画师 / 锚定 / 本地服务需要「有回包才能开界面」的地方，只在页面里注册测试用桩，
 * 不写回仓库源码、不发任何真实请求。 */
async function seedStory(page) {
  return page.evaluate(async () => {
    try {
      const { Store, Tree, Context, App, genId } = window.__IR_TEST__;
      const S = App.state;

      const makeThumb = i => {
        const c = document.createElement('canvas');
        c.width = 160; c.height = 100;
        const g = c.getContext('2d');
        const grad = g.createLinearGradient(0, 0, 160, 100);
        grad.addColorStop(0, '#1d2a44');
        grad.addColorStop(1, '#3c5a80');
        g.fillStyle = grad;
        g.fillRect(0, 0, 160, 100);
        g.fillStyle = ['#d9822b', '#c0392b'][i % 2];
        g.fillRect(24 + i * 14, 24, 56, 48);
        g.fillStyle = '#f5ecd7';
        g.fillRect(96, 58, 44, 14);
        return { thumb: c.toDataURL('image/jpeg', 0.75), png: c.toDataURL('image/png') };
      };

      const playTurn = (st, t, opening) => {
        const ts = Date.now();
        const mark = Tree.begin(st);
        const raw = String(t.text || '');
        const sent = opening ? t.text : '（' + (t.kind === 'say' ? '说' : '做') + '）' + raw;
        if (!opening) st.log.push({ type: 'player', text: raw, kind: t.kind || 'do', ts });
        const userMsg = { role: 'user', content: Context.playerContent(st.premise, sent, opening ? { includePremise: true } : undefined) };
        const rr = {
          narration: t.narration, choices: t.choices || [],
          scene_change: !!t.scene_change, scene_summary: t.scene_summary || '',
        };
        if (t.world) Context.mergeWorld(st.world, t.world);
        const asst = Context.assistantEntry(rr, t.reasoning || '');
        st.log.push(Context.narrationEntry(rr.narration, t.reasoning || '', ts));
        st.messages.push(userMsg, asst);
        st.turn += 1;
        st.lastSceneSummary = rr.scene_summary || st.lastSceneSummary;
        Context.compressStory(st, { summarize: Context.localSummarize });
        const node = Tree.commit(st, {
          action: opening
            ? { type: 'opening', text: t.text, kind: null, sent: t.text }
            : { type: 'player', text: raw, kind: t.kind || 'do', sent },
          userMsg, assistantMsg: asst, logMark: mark.logMark,
          meta: { model: 'acceptance-fixture' },
        });
        Tree.seal(st, node.id);
        return node;
      };

      const paint = async (st, node, i, alt) => {
        const ts = Date.now();
        const { thumb, png } = makeThumb(i);
        const blob = await fetch(png).then(r => r.blob());
        const scene = {
          id: genId('sc'), imageId: 'img:' + genId('sc'),
          prompt: 'cinematic still, night train car, amber light, watercolor',
          promptRaw: 'acceptance fixture prompt #' + i,
          alt: alt || ('车厢场景图 ' + (i + 1)),
          thumb, width: 160, height: 100, aspect: '16:10',
          model: 'acceptance-fixture-image', ts,
        };
        Store.putImage(scene.imageId, blob, { model: scene.model, size: '160x100', width: 160, height: 100, prompt: scene.prompt });
        const entry = {
          type: 'image', id: scene.id, prompt: scene.prompt, promptRaw: scene.promptRaw, alt: scene.alt,
          thumb: scene.thumb, imageId: scene.imageId, model: scene.model, size: '160x100',
          aspect: scene.aspect, width: 160, height: 100, ts,
        };
        Tree.pushLate(st, node.id, scene);
        Tree.pushLate(st, node.id, entry);
        st.lastBg = entry.id;
        return entry;
      };

      const st = Store.newStory({
        title: '末班电车',
        premise: '标题：末班电车\n世界：现代都市的深夜，开往郊外的末班电车。\n你的角色：一位刚下夜班的乘客。\nAI 扮演：旁白，以及车厢里的一切。\n风格：克制的悬疑。',
        mode: 'choice',
      });
      st.titleAuto = false;
      st.world.place = '末班电车·第三节车厢';
      st.world.time = '深夜';
      st.world.scene = '车厢里只剩零星乘客，窗外隧道灯忽明忽暗';
      st.world.characters = [{ name: '周叙', presence: '在场', personality: '话里有话、克制', speech: '简短、爱反问', note: '夜班乘务员' }];
      st.world.threads = ['广播报站比平时慢了半拍'];

      const nodes = [];
      nodes.push(playTurn(st, {
        text: '（故事开场。请描写第一幕，把玩家带进场景。）',
        narration: '车门合拢，顶灯闪了一下。整节车厢只剩三个人：你、一个抱着蒙布鸟笼的老人，和一个靠在门边打盹的乘务员。广播报出下一站，声音比平时慢了半拍。',
        choices: ['走到乘务员那边', '先看看那只鸟笼', '在靠窗的位置坐下'],
        scene_change: true,
        scene_summary: '深夜电车车厢，暖黄顶灯，窗外隧道灯一闪一闪',
        world: { place: '末班电车·第三节车厢', scene: '暖黄顶灯，窗外隧道灯一闪一闪' },
      }, true));
      nodes.push(playTurn(st, {
        text: '走到乘务员那边，敲了敲隔板。', kind: 'do',
        narration: '乘务员睁开眼，先看了一眼你身后，才把目光收回来。「到终点还有四站。」他说，「不过你要是赶时间，别在第三站下。」',
        choices: ['问他为什么不能在第三站下', '买一张到终点的票', '回到座位'],
        scene_summary: '乘务员隔板前，顶灯在两人之间投下一道影子',
        world: { threads: ['广播报站比平时慢了半拍', '乘务员的提醒：别在第三站下'] },
      }, false));
      nodes.push(playTurn(st, {
        text: '「为什么不能在第三站下？」', kind: 'say',
        narration: '他没有立刻回答，只是把票夹在指间转了一圈。「第三站没有站台。」窗外的隧道灯在这时灭了一瞬，车厢里只剩应急灯的冷光。',
        choices: ['盯着他手里的票', '去看车窗外的隧道'],
        scene_change: true,
        scene_summary: '车窗外的隧道，灯灭之后只剩应急灯的冷光',
        world: { place: '末班电车·第三节车厢（隧道中）', time: '深夜·隧道里' },
      }, false));

      // 分支：回到第 2 回合节点，另走一条（分支树上就有一处真分叉）
      Tree.switchTo(st, nodes[1].id);
      const forked = playTurn(st, {
        text: '没有追问，先去把那只鸟笼上的蒙布掀开一角。', kind: 'do',
        narration: '蒙布下面不是鸟。是一只旧收音机，红色旋钮被磨得发亮，沙沙地响着，像有人在很远的地方数数。',
        choices: ['把蒙布完全揭开', '回头叫乘务员'],
        scene_change: true,
        scene_summary: '座位上的鸟笼，蒙布下是一台红色旋钮的旧收音机',
        world: { scene: '鸟笼里的旧收音机，红色旋钮发亮' },
      }, false);

      // 两张图都挂在当前路径上（nodes[1] 是分叉点的共同祖先；分叉后 nodes[2] 会离开当前路径）
      await paint(st, nodes[1], 0);
      await paint(st, forked, 1, '鸟笼里的旧收音机特写');

      // 存档点：真实路径 App.addSavepoint
      S.story = st;
      App.addSavepoint('手动存档 · 车厢');
      App.addSavepoint('手动存档 · 月台');

      Store.saveStory(st);
      Store.setCurrentId(st.id);
      await Store.flush();

      // —— 测试用桩：画师 / 锚定回包 + 生图（只活在这个浏览器上下文里） ——
      const draw = prompt => {
        const c = document.createElement('canvas');
        c.width = 640; c.height = 400;
        const g = c.getContext('2d');
        const grad = g.createLinearGradient(0, 0, 640, 400);
        grad.addColorStop(0, '#22314f');
        grad.addColorStop(1, '#8a6a3f');
        g.fillStyle = grad; g.fillRect(0, 0, 640, 400);
        g.fillStyle = 'rgba(255,255,255,0.8)';
        g.font = '600 22px system-ui, sans-serif';
        g.fillText(String(prompt || '').slice(0, 48), 24, 368);
        return c.toDataURL('image/jpeg', 0.8);
      };
      __IR_TEST__.ImageProviders['acceptance-image'] = {
        label: '验收桩（canvas 占位图）',
        generate: async (cfg, prompt) => draw(prompt),
      };
      __IR_TEST__.ChatProviders['acceptance-chat'] = {
        label: '验收桩（固定 JSON）',
        chat: async (cfg, messages) => {
          const all = (messages || []).map(m => String(m.content || '')).join('\n');
          if (all.includes('[锚定任务]\nstyles')) {
            return JSON.stringify({
              styles: [1, 2, 3, 4].map(i => ({
                keywords: ['cinematic', 'watercolor', 'palette ' + i, 'light ' + i],
                prompt_en: 'cinematic still, night train car, variant ' + i,
                alt: '候选画风 ' + i,
              })),
            });
          }
          if (all.includes('[锚定任务]\ncard')) {
            return JSON.stringify({
              card: {
                styleKeywords: ['cinematic', 'watercolor'], medium: 'watercolor', palette: 'amber, deep blue',
                characters: [{ name: '周叙', appearanceEn: 'young conductor', outfit: 'uniform', features: 'calm eyes' }],
                negative: 'text, watermark', note: '暖黄灯光，冷蓝雨夜',
              },
              reply: '设定卡写好了。',
            });
          }
          return JSON.stringify({ prompt_en: 'cinematic still, night train car, amber light', alt: '夜车车厢' });
        },
      };
      S.settings.chat = Object.assign({}, S.settings.chat, { provider: 'acceptance-chat', baseUrl: '', apiKey: '', model: 'acceptance' });
      S.settings.image = Object.assign({}, S.settings.image, { provider: 'acceptance-image', baseUrl: '', apiKey: '', model: 'acceptance' });
      S.settings.painter = Object.assign({}, S.settings.painter, { provider: '', baseUrl: '', apiKey: '', model: '' });

      // —— 测试用桩：本地服务（邮件 / 定时主动 / 代下单的界面链路要「在线 + 有 token」） ——
      const sidecarCfg = {
        port: 4319,
        email: { enabled: true, provider: 'mock', allowlist: ['buddy@example.com'], dailyLimit: 3, from: 'acceptance@example.com', hasResendApiKey: false },
        schedule: { enabled: true, paused: false, quietHours: [{ start: '23:00', end: '08:00' }], dailyCap: 5, missedPolicy: 'SKIP' },
        payment: { enabled: true, provider: 'mock', currency: 'CNY', perTx: 10000, daily: 20000, monthly: 50000, autoApprove: 500, cooldownMin: 0, merchantAllowlist: [], merchantBlocklist: [], categoryAllowlist: [], categoryBlocklist: [], budgets: {} },
      };
      const SC = __IR_TEST__.Sidecar;
      Object.assign(SC, {
        isOnline: () => true,
        status: () => ({ state: 'online', online: true, port: 4319, hasToken: true, features: { email: true, schedule: true, payment: true }, version: 'acceptance', lastError: '', health: { ok: true } }),
        configure: () => ({ port: 4319, token: 'acceptance' }),
        config: () => ({ port: 4319, token: 'acceptance' }),
        getConfig: async () => ({ ok: true, config: sidecarCfg }),
        putConfig: async () => ({ ok: true, config: sidecarCfg }),
        listTriggers: async () => [],
        listPending: async () => [],
        emailDrafts: async () => [],
        emailAudit: async () => [],
        paymentLedger: async () => [],
        paymentMandates: async () => [],
        paymentProposals: async () => [],
        start: () => {},
        stop: () => {},
        on: () => () => {},
      });

      // 进阅读页并重绘（enterGame 内部会 ensure / project / render）
      S.story = st;
      App.enterGame(true);

      return {
        ok: true,
        turn: st.turn,
        nodes: Object.keys((st.tree && st.tree.nodes) || {}).length,
      };
    } catch (e) {
      return { ok: false, error: String((e && e.stack) || e) };
    }
  });
}

/* ---------- seeded：页面内播种一局（不调用任何模型） ---------- */
async function runSeeded(page, snap, vp, manifest) {
  // 本地服务不在跑：把启动探测的 /health 接住，避免把「连不上 127.0.0.1」记成页面错误
  await page.route('http://127.0.0.1:4319/**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, version: 'acceptance', features: { email: true, schedule: true, payment: true } }),
  }));
  await openApp(page, '');
  const seeded = await seedStory(page);
  if (!seeded.ok) {
    manifest.skipped.push({ item: 'seeded 播种', state: 'seeded', width: vp.width, reason: '页面内播种失败：' + seeded.error });
    return;
  }
  log('  seeded story ready, turn =', seeded.turn, 'nodes =', seeded.nodes);

  // —— 阅读页（聊天 / 舞台 / 缩略图条 / 选项托盘；图与分叉都在播种时写好） ——
  await page.evaluate(() => { const b = document.getElementById('btn-inspiration'); if (b) b.click(); });
  await page.waitForSelector('#choice-tray:not(.hidden)', { timeout: 5000 }).catch(() => {});
  await sleep(400);
  await snap('game', { hoverStage: true });

  // —— 顶栏「⋯」→ 分支页（SVG 树 + 右侧面板） ——
  await openHudMenu(page);
  await snap('hud-more');         // 「⋯」菜单展开态
  await page.click('#btn-branch');
  await page.waitForSelector('#branch-page:not(.hidden)');
  await sleep(500);
  await clickBranchNode(page, 1);
  await page.waitForSelector('#branch-panel:not(.hidden)', { timeout: 5000 }).catch(() => {});
  await sleep(400);
  await snap('branch');
  await page.click('#btn-branch-back');
  await page.waitForFunction(() => { const el = document.getElementById('branch-page'); return el && el.classList.contains('hidden'); }, null, { timeout: 8000 });
  await sleep(400);

  if (IMAGE_VIDEO_DISABLED) {
    manifest.skipped.push({ item: 'modal-painter / modal-anchor', state: 'seeded', width: vp.width,
      reason: '生图 / 生视频重构中：舞台入口 disabled（src/core/featureFlags.ts），画师工作台与画风锚定打不开' });
  } else {
    // —— 画师工作台 → 画风锚定 ——
    await page.evaluate(() => { const b = document.getElementById('btn-stage-painter'); if (b) b.click(); });
    await page.waitForSelector('#modal-painter:not(.hidden)', { timeout: 8000 });
    await sleep(500);
    await snap('painter');
    await page.click('#btn-pw-anchor');     // 关工作台、开锚定，自动试画 4 张候选
    await page.waitForSelector('#modal-anchor:not(.hidden)', { timeout: 8000 });
    await page.waitForFunction(
      () => !!(window.__IR_TEST__ && __IR_TEST__.App && __IR_TEST__.App.state.anchor)
        && !__IR_TEST__.App.state.anchor.busy
        && __IR_TEST__.App.state.anchor.candidates.filter(c => c && c.src).length > 0,
      null, { timeout: 90000 }
    ).catch(() => {});
    await sleep(500);
    await snap('anchor');
    await page.click('#btn-close-anchor');
    await sleep(300);
  }

 // —— 角色卡（本对话设置 · 故事数据 → 编辑角色卡；入口在面板里，不再走全局设置） ——
  // 种子里是剧情故事（剧情不显示角色卡区块）：先切到聊天、临时塞一张卡，截完切回剧情。
  await openHudMenu(page);
  await page.click('#btn-story-prefs');
  await page.waitForSelector('#story-prefs:not(.hidden)', { timeout: 8000 });
  await sleep(400);
  await page.selectOption('#s-story-mode', 'chat');
  await sleep(400);
  await page.evaluate(() => {
    const S = __IR_TEST__.App.state;
    S.story.characterCard = {
      name: '周叙', appearance: '瘦高个，制服第二颗扣子总是没扣；左手腕有块旧表。',
      personality: '话里有话、克制，从不把话说满', scene: '凌晨的末班电车，窗外隧道灯一闪一闪',
      opening: '「到终点还有四站。」他说，「不过你要是赶时间，别在第三站下。」',
      exampleDialogue: '「第三站没有站台。」', systemNote: '保持克制，不主动推进。',
      source: 'custom', updatedAt: Date.now(),
    };
    __IR_TEST__.App.renderStoryPanels();
  });
  await sleep(300);
  await page.click('#btn-edit-card');
  await page.waitForSelector('#modal-card:not(.hidden)', { timeout: 8000 }).catch(() => {});
  await sleep(500);
  await snap('card');
  await page.click('#btn-close-card');
  await sleep(300);
  await page.selectOption('#s-story-mode', 'choice');
  await sleep(400);
  // 卡留在存档里只是停用（剧情不常驻、区块也不显示），其余截图仍是剧情口径
  await page.click('#prefs-close');
  await sleep(300);

 // —— 本对话设置（滚到「故事数据」区：推进模式 / 存档点 / 世界状态卡） ——
  await openHudMenu(page);
  await page.click('#btn-story-prefs');
  await page.waitForSelector('#story-prefs:not(.hidden)', { timeout: 8000 });
  await page.evaluate(() => {
    const el = document.getElementById('prefs-story');
    if (el) el.scrollIntoView({ block: 'start' });
  });
  await sleep(400);
  await snap('story-prefs');

  // —— 世界状态卡二级视图（面板内下钻）：人物行卡 + sticky 保存栏 ——
  await page.click('#btn-world-edit');
  await sleep(450);
  await snap('story-world-edit');
  await page.click('#prefs-world-back');   // 返回一级：滚动位置还原（下面再验一次列表）
  await sleep(350);

  // —— 存档点列表（打两个点：摘要行「n 个存档点 · 退出自动存档」+ 列表） ——
  await page.evaluate(() => {
    const A = window.__IR_TEST__.App;
    const S = A.state;
    if (S.story && !(S.story.savepoints || []).length) {
      A.addSavepoint('手动存档 · 车厢');
      A.addSavepoint('手动存档 · 月台');
      A.renderSavepoints();
    }
    const el = document.getElementById('sp-panel');
    if (el) el.scrollIntoView({ block: 'start' });
  });
  await sleep(400);
  await snap('story-savepoints');

  // —— 确认弹窗（打存档点）+ 提示条 ——
  await page.click('#prefs-close');
  await sleep(300);
  await openHudMenu(page);
  await page.click('#btn-savepoint');
  await page.waitForSelector('#modal-confirm:not(.hidden)', { timeout: 8000 });
  await sleep(400);
  await snap('modal-confirm');
  await page.click('#cf-ok');
  await sleep(250);
  await snap('toast', { keepToast: true, wait: 250 });

  // —— 书架（有卡片） + 导出弹窗 ——
  // 顶栏「书架」现在打开阅读页左侧的对话抽屉；整页书架从抽屉底部的入口进
  await page.click('#btn-hud-shelf');
  await page.waitForSelector('#side-panel.open');
  await page.click('#btn-sidebar-shelf');
  await page.waitForSelector('#screen-shelf:not(.hidden)');
  await sleep(500);
  await snap('shelf');
  await page.locator('.shelf-row-more').first().click();
  await page.waitForTimeout(300);
  await page.locator('.row-menu .menu-item', { hasText: '导出' }).first().click();
  await page.waitForSelector('#modal-export:not(.hidden)', { timeout: 8000 });
  await sleep(400);
  await snap('modal-export');
  await page.click('#btn-close-export');
  await sleep(300);

  // —— 首页（有「继续上次」） ——
  await page.click('#btn-shelf-home');
  await page.waitForSelector('#screen-start:not(.hidden)');
  await sleep(500);
  await snap('start');
  await page.click('#btn-continue');
  await page.waitForSelector('#screen-game:not(.hidden)');
  await sleep(600);

  // —— 聊天模式才有的入口：写邮件 / 代下单 / 定时主动（本对话设置→推进模式 切到聊天） ——
  await openHudMenu(page);
  await page.click('#btn-story-prefs');
  await page.waitForSelector('#story-prefs:not(.hidden)', { timeout: 8000 });
  await page.selectOption('#s-story-mode', 'chat').catch(e => {
    manifest.skipped.push({ item: '切换推进模式到聊天', state: 'seeded', width: vp.width, reason: '#s-story-mode 选择失败：' + e.message });
  });
  await sleep(600);
  await page.click('#prefs-close');
  await sleep(400);

  // 「＋」更多功能（renderFeatureBar 只在打开菜单时刷新显隐，先用 DOM click 打开）
  const openFeatureMenu = async () => {
    await page.evaluate(() => { const b = document.getElementById('btn-more-actions'); if (b) b.click(); });
    await page.waitForSelector('#feature-menu:not(.hidden)', { timeout: 5000 });
    await sleep(250);
    await page.mouse.move(2, 2);
    await sleep(150);
  };

  if (SIDECAR_DISABLED) {
    // 停用期：「＋」菜单里的写邮件 / 代下单 / 定时主动都是 disabled，两个弹窗和那一跳都到不了。
    // 这三块字段现在住在设置「工具与服务」里，改成从设置页拍——入口 disabled 本身就是待拍的现状。
    manifest.skipped.push({ item: 'modal-email / modal-payment', state: 'seeded', width: vp.width,
      reason: '本地服务三件套停用：＋菜单入口 disabled（src/core/featureFlags.ts 的 SIDECAR_DISABLED）' });
    await page.click('#btn-hud-shelf');
    await page.waitForSelector('#side-panel.open', { timeout: 8000 }).catch(() => {});
    await page.click('#btn-sidebar-shelf');
    await page.waitForSelector('#screen-shelf:not(.hidden)');
    await page.click('#btn-shelf-settings');
    await page.waitForSelector('#modal-settings:not(.hidden)');
    await page.click('.set-nav-item[data-group="g-tools"]');
    await sleep(400);
    await page.evaluate(() => { const d = document.getElementById('fs-schedule'); if (d) d.open = true; });
    await sleep(300);
    await page.locator('#fs-schedule').scrollIntoViewIfNeeded().catch(() => {});
    await sleep(400);
    await snap('settings-schedule');
    await page.click('#btn-close-settings');
    await sleep(300);
  } else {
    await openFeatureMenu();
    await page.click('#btn-feat-email');
    await page.waitForSelector('#modal-email:not(.hidden)', { timeout: 8000 }).catch(() => {
      manifest.skipped.push({ item: 'modal-email', state: 'seeded', width: vp.width, reason: '点了「写邮件」弹窗没开（多半是模式切换没生效 / 侧车 mock 未就绪），看 console' });
    });
    await snap('modal-email');
    await page.click('#btn-close-email');
    await sleep(300);

    await openFeatureMenu();
    await page.click('#btn-feat-payment');
    await page.waitForSelector('#modal-payment:not(.hidden)', { timeout: 8000 }).catch(() => {
      manifest.skipped.push({ item: 'modal-payment', state: 'seeded', width: vp.width, reason: '点了「代下单」弹窗没开，看 console' });
    });
    await snap('modal-payment');
    await page.click('#btn-close-payment');
    await sleep(300);

    await openFeatureMenu();
    await page.click('#btn-feat-schedule');
    await page.waitForSelector('#modal-settings:not(.hidden)', { timeout: 8000 });
    await page.waitForSelector('#fs-schedule', { timeout: 8000 }).catch(() => {});
    await sleep(500);
    await snap('settings-schedule');
    await page.click('#btn-close-settings');
    await sleep(300);
  }

  // —— 图片灯箱（聊天模式：内联图气泡） ——
  // 气泡图是异步补进来的（晚到的图 pushLate 后重绘），点不到就记 skipped，不让整轮中断
  const bubbleImg = page.locator('#chat-scroll .bubble-image-inline img:visible').first();
  let lightboxOpened = false;
  if (await bubbleImg.count()) {
    try {
      // 气泡图挂在滚动容器里、外层还有托盘 / 菜单的点击热区：直接派发 click，绕开可操作性检查
      await bubbleImg.evaluate(el => el.click());
      await page.waitForSelector('#lightbox:not(.hidden)', { timeout: 5000 });
      lightboxOpened = true;
    } catch (_) { lightboxOpened = false; }
  }
  if (lightboxOpened) {
    await snap('lightbox');
    await page.evaluate(() => { const b = document.getElementById('lightbox'); if (b) b.click(); });
    await sleep(200);
  } else {
    manifest.skipped.push({
      item: 'lightbox', state: 'seeded', width: vp.width,
      reason: (await bubbleImg.count())
        ? '有内联图气泡但点不开灯箱（可能还在补图重绘）'
        : '聊天流里没有可点的内联图气泡（.bubble-image-inline img），灯箱入口没出现',
    });
  }

  // —— 世界状态卡二级视图 · 空世界（直接开一个新故事：世界卡是空表单，「保存世界卡」默认禁用） ——
  await page.evaluate(() => {
    const A = window.__IR_TEST__.App;
    A.closeStoryPrefs();
    A.createStoryImmediate();
  });
  await sleep(800);
  // 开新故事前如果弹了「先把这一幕存好」的确认框，先确认掉，否则挡住底下的点击
  if (await page.locator('#modal-confirm:not(.hidden)').count()) {
    await page.click('#cf-ok');
    await sleep(500);
  }
  await openHudMenu(page);
  await page.click('#btn-story-prefs');
  await page.waitForSelector('#story-prefs:not(.hidden)', { timeout: 8000 }).catch(() => {
    manifest.skipped.push({ item: 'story-world-empty', state: 'seeded', width: vp.width, reason: '新故事没开起来 / 面板没打开，看 console' });
  });
  await sleep(300);
  await page.click('#btn-world-edit').catch(() => {});
  await sleep(450);
  await snap('story-world-empty');
}

main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
