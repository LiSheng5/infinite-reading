/*
 * eval/prefs-test.js —— 设置分层纯逻辑测试（Node、不联网）
 * 覆盖：effective / resolveChatCfg / visibleFor / sanitizePrefs / 导出剥凭证 /
 *       migrateStory 透传清洗 / migrateSettings 补 profiles / 压缩阈值随有效配置走 /
 *       prefs 与 ui 键表（清洗 · 全局默认 · 本对话覆盖 · 合并同源，[10] 段）/
 *       温度缺省值单一真源（DEFAULT_TEMPERATURE，[11] 段）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./_harness.js');

const core = f => require(path.join(__dirname, '..', 'src', 'core', f + '.ts'));

const P = core('prefs').Prefs;
const C = core('context').Context;
const Store = core('store').Store;

const { ok } = H;
function eq(a, b, msg) {
  const same = JSON.stringify(a) === JSON.stringify(b);
  ok(same, msg + (same ? '' : '（实际 ' + JSON.stringify(a) + ' ≠ 期望 ' + JSON.stringify(b) + '）'));
}

const FAKE_KEY = 'sk-FAKE-SECRET-0000-DO-NOT-LEAK';

function baseSettings() {
  return Store.migrateSettings({
    chat: { baseUrl: 'https://api.default.example/v1', apiKey: 'sk-default', model: 'default-model', temperature: 0.9, contextWindow: 10000 },
    profiles: [
      { id: 'p1', name: '甲', provider: 'openai-compatible', baseUrl: 'https://api.one.example/v1', apiKey: 'sk-one', model: 'model-one', temperature: 0.5, contextWindow: 20000 },
      { id: 'p2', name: '乙', provider: 'openai-compatible', baseUrl: 'https://api.two.example/v1', apiKey: 'sk-two', model: 'model-two', temperature: 0.3, contextWindow: 40000 },
    ],
  });
}

console.log('[1] effective：覆盖 / 跟随 / 各键独立');
{
  const s = baseSettings();
  // 缺省跟随全局（trigger（出图时机）已下线，effective 不再有该键）
  eq(P.effective(s, { prefs: {} }, 'choices'), 'tray', '无 prefs 时 choices 跟随全局');
  eq(P.effective(s, { prefs: {} }, 'showReasoning'), true, '无 prefs 时 showReasoning 跟随全局');
  eq(P.effective(s, { prefs: {} }, 'ui.fontScale'), 'md', '无 prefs 时字号跟随全局默认');
  // story.prefs 覆盖全局
  const story = { prefs: { choices: 'always', showReasoning: false, ui: { fontScale: 'lg', layout: 'split' }, tools: { email: false } } };
  eq(P.effective(s, story, 'choices'), 'always', 'prefs.choices 覆盖全局');
  eq(P.effective(s, story, 'showReasoning'), false, 'prefs.showReasoning 覆盖全局');
  eq(P.effective(s, story, 'ui.fontScale'), 'lg', 'prefs.ui.fontScale 覆盖全局');
  // 各键独立：一个键的覆盖不影响别的键
  eq(P.effective(s, story, 'ui.density'), 'standard', 'ui.density 不受 ui.fontScale 覆盖影响');
  eq(P.effective(s, story, 'ui.splitRatio'), 0.5, 'ui.splitRatio 未覆盖 → 跟随全局');
  const tools = P.effective(s, story, 'tools');
  eq(tools.email, false, 'prefs.tools.email 覆盖');
  eq(tools.payment, false, 'prefs.tools.payment 未覆盖 → 全局默认关（测试中）');
  eq(tools.schedule, false, 'prefs.tools.schedule 未覆盖 → 全局默认关（测试中）');
  eq(tools.image, false, 'prefs.tools.image 未覆盖 → 全局默认关（测试中）');
  eq(tools.memory, true, 'prefs.tools.memory 未覆盖 → 默认开（基础记忆召回）');
  eq(P.effective(s, { prefs: { tools: { email: true } } }, 'tools').email, true,
    '无卡显式打开：邮件跟随开关（true = 跟随全局可用性）');
  // 有卡（characterCard）且本对话未显式设置：邮件 / 下单有效值为关；显式打开才开
  const cardStory = { characterCard: { name: 'A' }, prefs: {} };
  eq(P.effective(s, cardStory, 'tools').email, false, '有卡未显式设置：邮件有效值为关');
  eq(P.effective(s, cardStory, 'tools').payment, false, '有卡未显式设置：下单有效值为关');
  eq(P.effective(s, cardStory, 'tools').memory, true, '有卡：记忆不受影响');
  const cardStoryOn = { characterCard: { name: 'A' }, prefs: { tools: { email: true, payment: true } } };
  eq(P.effective(s, cardStoryOn, 'tools').email, true, '有卡但显式打开：邮件放行');
  eq(P.effective(s, cardStoryOn, 'tools').payment, true, '有卡但显式打开：下单放行');
  // profileId
  eq(P.effective(s, { prefs: { profileId: 'p1' } }, 'profileId'), 'p1', 'profileId 命中模型库');
  eq(P.effective(s, { prefs: {} }, 'profileId'), 'default', '未设置 profileId → default');
  eq(P.effective(s, { prefs: { profileId: 'nope' } }, 'profileId'), 'default', 'profileId 找不到 → 回退 default');
  const missingInfo = P.effectiveInfo(s, { prefs: { profileId: 'nope' } }, 'profileId');
  ok(missingInfo.missing === true, 'profileId 找不到时 effectiveInfo.missing = true');
  ok(P.effectiveInfo(s, { prefs: { profileId: 'p1' } }, 'profileId').missing === false, 'profileId 命中时 missing = false');
}

console.log('[2] resolveChatCfg：命中 / 缺失 / 未设置');
{
  const s = baseSettings();
  const hit = P.resolveChatCfg(s, { prefs: { profileId: 'p2' } });
  ok(hit.source === 'story' && hit.missing === false, '命中 profile → source=story, missing=false');
  eq(hit.cfg.model, 'model-two', '命中 profile → 用 profile 的 model');
  eq(hit.cfg.baseUrl, 'https://api.two.example/v1', '命中 profile → 用 profile 的 baseUrl');
  eq(hit.cfg.contextWindow, 40000, '命中 profile → 用 profile 的 contextWindow');

  const lost = P.resolveChatCfg(s, { prefs: { profileId: 'gone' } });
  ok(lost.source === 'default' && lost.missing === true, 'profileId 不存在 → 回退默认且 missing=true');
  eq(lost.cfg.model, 'default-model', '回退到默认主模型');

  const unset = P.resolveChatCfg(s, {});
  ok(unset.source === 'default' && unset.missing === false, '未设置 → 默认，missing=false');
  eq(unset.cfg.model, 'default-model', '未设置 → settings.chat');

  // 空 baseUrl / 空 model 的 profile 沿用默认（留空沿用）
  const s2 = Store.migrateSettings({
    chat: { baseUrl: 'https://api.default.example/v1', apiKey: 'sk-default', model: 'default-model' },
    profiles: [{ id: 'p9', name: '丙', model: '' }],
  });
  const partial = P.resolveChatCfg(s2, { prefs: { profileId: 'p9' } });
  eq(partial.cfg.model, 'default-model', 'profile.model 留空 → 沿用默认 model');
  eq(partial.cfg.baseUrl, 'https://api.default.example/v1', 'profile.baseUrl 留空 → 沿用默认 baseUrl');
  eq(partial.source, 'story', '仍是本对话来源');
}

console.log('[3] visibleFor：两种模式的可见控件集合');
{
  const choice = P.visibleFor('choice');
  const chat = P.visibleFor('chat');
  ok(choice.has('model') && choice.has('choices') && choice.has('layout') && choice.has('showReasoning'),
    '剧情：模型 / 选项显示 / 布局 / 思考过程');
  ok(choice.has('style') && choice.has('mode'), '剧情：画风入口 + 推进模式');
  ok(!choice.has('trigger'), '剧情：不含出图时机（下线）');
  ok(!choice.has('tools') && !choice.has('schedule'), '剧情：不含工具开关 / 定时主动开关');
  ok(chat.has('model') && chat.has('tools') && chat.has('layout') && chat.has('showReasoning'), '聊天：模型 / 工具开关 / 布局 / 思考过程');
  ok(!chat.has('trigger') && !chat.has('choices'), '聊天：不含出图时机 / 选项显示');
  ok(chat.has('tools') && !chat.has('characterCard'),
    '聊天（有卡 / 无卡同一集合）：工具开关在，角色卡入口在故事数据区、不在可见控件集');
  ok(P.visibleFor('rp').has('tools') && !P.visibleFor('rp').has('characterCard'),
    '旧 rp 值归一为 chat 集合（读档归一后不会再出现）');
  ok(P.visibleFor('unknown') instanceof Set, '未知模式回落剧情集合且不抛错');
}

console.log('[4] sanitizePrefs：丢未知键 / 剥凭证 / profileId 校验');
{
  const dirty = {
    profileId: 'p1',
    profileLabel: '甲 · model-one',
    trigger: 'manual',
    unknownTop: 'x',
    apiKey: FAKE_KEY,
    key: FAKE_KEY,
    token: FAKE_KEY,
    baseUrl: 'https://evil.example',
    tools: { email: false, token: FAKE_KEY, hacker: true, apiKey: FAKE_KEY },
    ui: { layout: 'split', splitRatio: 0.9, evil: { baseUrl: 'https://evil.example', key: FAKE_KEY }, fontScale: 'huge' },
  };
  const clean = P.sanitizePrefs(dirty);
  ok(!('unknownTop' in clean), '丢弃未知顶层键');
  ok(!('apiKey' in clean) && !('key' in clean) && !('token' in clean) && !('baseUrl' in clean), '剥掉顶层凭证形字段');
  eq(clean.profileId, 'p1', 'profileId 保留');
  eq(clean.profileLabel, '甲 · model-one', 'profileLabel 保留（仅显示）');
  eq(clean.tools, { email: false }, 'tools 只留白名单布尔键，token/apiKey 剥掉');
  ok(!('evil' in clean.ui), 'ui 深层未知键丢弃（连同其中的 baseUrl / key）');
  ok(!('fontScale' in clean.ui) || clean.ui.fontScale !== 'huge', 'ui.fontScale 非法值丢弃');
  eq(clean.ui.splitRatio, 0.72, 'ui.splitRatio 夹到 0.72');
  // trigger（出图时机）随 PREF_RULES 下线——旧包里的 trigger 按未知键丢弃、不报错
  ok(!('trigger' in clean), 'trigger 不在白名单 → 被丢弃（旧包导入不报错）');
  const badId = P.sanitizePrefs({ profileId: 123 });
  ok(!('profileId' in badId), 'profileId 非字符串被丢弃');
  const arrId = P.sanitizePrefs({ profileId: ['p1'] });
  ok(!('profileId' in arrId), 'profileId 数组被丢弃');
  ok(JSON.stringify(P.sanitizePrefs(null)) === '{}', 'sanitizePrefs(null) → {} 不抛错');
  ok(JSON.stringify(P.sanitizePrefs('str')) === '{}', 'sanitizePrefs(字符串) → {} 不抛错');
  // 任意嵌套层级的凭证都要剥
  const deep = P.sanitizePrefs({ ui: { layout: 'split' }, tools: { image: true }, profileId: 'p1' });
  ok(!JSON.stringify(deep).includes(FAKE_KEY), '清洗结果不含假密钥串');
}

console.log('[5] 导出：整个 JSON 不含 apiKey / baseUrl 键名与假密钥串');
{
  const s = baseSettings();
  const st = Store.newStory({ id: 'story-export', title: '导出测试', mode: 'choice' });
  st.prefs = {
    profileId: 'p1',
    profileLabel: P.profileLabel(s, 'p1'),
    apiKey: FAKE_KEY,
    tools: { token: FAKE_KEY },
    ui: { layout: 'split', nested: { baseUrl: 'https://evil.example', key: FAKE_KEY } },
  };
  st.world = Object.assign(st.world, { apiKey: FAKE_KEY, place: '测试地点' });
  st.log = [{ type: 'system', text: 'hello', baseUrl: 'https://evil.example', apiKey: FAKE_KEY }];
  const pack = Store.buildStoryPack(st, 'full', [{ id: 'im1', alt: 'a', prompt: 'p' }], s);
  const text = JSON.stringify(pack);
  ok(!/"apiKey"\s*:/.test(text), '导出 JSON 无 apiKey 键名');
  ok(!/"baseUrl"\s*:/.test(text), '导出 JSON 无 baseUrl 键名');
  ok(!/"key"\s*:/.test(text), '导出 JSON 无 key 键名');
  ok(!/"token"\s*:/.test(text), '导出 JSON 无 token 键名');
  ok(text.indexOf(FAKE_KEY) < 0, '导出 JSON 不含假密钥串');
  ok(!!pack.prefs && pack.prefs.profileId === 'p1', '导出保留 prefs.profileId（不透明 id）');
  ok(!!pack.prefs && typeof pack.prefs.profileLabel === 'string' && pack.prefs.profileLabel.indexOf('model-one') >= 0,
    '导出附 prefs.profileLabel（名称 · 模型名）');
  eq(pack.world.place, '测试地点', '正常字段不受剥凭证影响');
  const brief = Store.buildStoryPack(st, 'brief', [], s);
  ok(!/"apiKey"\s*:/.test(JSON.stringify(brief)), 'brief 包同样无凭证键名');
}

console.log('[6] migrateStory：无 prefs 不报错；恶意 prefs 被清洗');
{
  const old = Store.newStory({ id: 'old', title: '旧档', mode: 'choice' });
  delete old.prefs;
  let threw = false;
  let migrated = null;
  try { migrated = Store.migrateStory(old); } catch (_) { threw = true; }
  ok(!threw && migrated, '旧故事（无 prefs）→ 不抛错');
  ok(!migrated.prefs || Object.keys(migrated.prefs).length === 0, '旧故事不凭空长出 prefs');

  const evil = Store.newStory({ id: 'evil', title: '恶意', mode: 'chat' });
  evil.prefs = {
    profileId: 'p1', apiKey: FAKE_KEY, baseUrl: 'https://evil.example',
    tools: { payment: false, token: FAKE_KEY, apiKey: FAKE_KEY },
    ui: { layout: 'stack', deep: { key: FAKE_KEY, baseUrl: 'https://evil.example' } },
    junk: 1,
  };
  const m2 = Store.migrateStory(evil);
  ok(!('apiKey' in (m2.prefs || {})) && !('baseUrl' in (m2.prefs || {})), 'migrateStory 后 prefs 无凭证键');
  ok(!JSON.stringify(m2.prefs).includes(FAKE_KEY), 'migrateStory 后 prefs 不含假密钥串');
  ok(!(m2.prefs || {}).junk, 'migrateStory 丢弃未知键');
  eq((m2.prefs || {}).profileId, 'p1', 'profileId 透传');
  eq((m2.prefs || {}).tools, { payment: false }, 'tools 清洗后透传');
  eq((m2.prefs || {}).ui, { layout: 'stack' }, 'ui 清洗后透传');

  // 落盘序列化同样带清洗（serializeStory）
  const ser = JSON.stringify(Store.serializeStory(evil));
  ok(!/"apiKey"\s*:/.test(ser) && ser.indexOf(FAKE_KEY) < 0, 'serializeStory 落盘也不含凭证');
}

console.log('[7] migrateSettings：幂等补 profiles；已有数据原样保留');
{
  const raw = {
    chat: { baseUrl: 'https://a.example/v1', apiKey: 'sk-a', model: 'm-a' },
    profiles: [{ id: 'p1', name: '甲', baseUrl: 'https://b.example/v1', apiKey: 'sk-b', model: 'm-b', temperature: 0.2 }],
  };
  const one = Store.migrateSettings(raw);
  ok(Array.isArray(one.profiles), 'profiles 是数组');
  eq(one.profiles.length, 1, '已有 profile 保留');
  eq(one.profiles[0].apiKey, 'sk-b', 'profile 的 apiKey 原样保留（全局设置允许存密钥）');
  eq(one.profiles[0].model, 'm-b', 'profile 的 model 原样保留');
  eq(one.profiles[0].temperature, 0.2, 'profile 的 temperature 原样保留');
  const again = Store.migrateSettings(one);
  eq(again.profiles, one.profiles, '二次迁移幂等');
  const empty = Store.migrateSettings({});
  eq(empty.profiles, [], '缺省补 profiles: []');
  eq(empty.ui.fontScale, 'md', '缺省补 ui.fontScale');
  eq(empty.ui.width, 'standard', '缺省补 ui.width');
  eq(empty.ui.density, 'standard', '缺省补 ui.density');
  // 非数组 / 坏数据不炸
  eq(Store.migrateSettings({ profiles: 'bad' }).profiles, [], 'profiles 非数组 → []');
  const withBad = Store.migrateSettings({ profiles: [{ id: 'ok', model: 'm' }, null, { name: '无 id' }] });
  ok(withBad.profiles.every(p => p && typeof p.id === 'string' && p.id), '坏 profile 条目被修成有 id 或丢弃');
}

console.log('[8] 压缩阈值：不同 profile 的 contextWindow → 不同 70% 阈值');
{
  ok(typeof C.compressThreshold === 'function', 'context.ts 导出纯函数 compressThreshold');
  const s = baseSettings();
  const c1 = P.resolveChatCfg(s, { prefs: { profileId: 'p1' } }).cfg;
  const c2 = P.resolveChatCfg(s, { prefs: { profileId: 'p2' } }).cfg;
  const t1 = C.compressThreshold(c1.contextWindow);
  const t2 = C.compressThreshold(c2.contextWindow);
  eq(t1, Math.floor(20000 * 0.7), 'profile p1 阈值 = floor(20000×0.7)');
  eq(t2, Math.floor(40000 * 0.7), 'profile p2 阈值 = floor(40000×0.7)');
  ok(t1 !== t2, '同样消息量下两个 profile 的 70% 阈值不同');
  eq(C.compressThreshold(0), 0, 'contextWindow=0 → 阈值 0（未知，回退条数）');
  eq(C.compressThreshold(1000), 700, 'compressThreshold(1000) = 700');
}

console.log('[9] 生视频三参数唯一源 = 面板控件（双数据源）');
{
  const s = Store.migrateSettings({
    video: { duration: 8, resolution: '1080P', ratio: '9:16', extraParams: 'duration=10, resolution=2K, watermark=false' },
  });
  eq(s.video.duration, 10, 'extraParams 同名键折回控件字段（值不丢）：duration=10');
  eq(s.video.resolution, '768P', '非法分辨率夹回默认 768P（2K 不在档位表）');
  eq(s.video.ratio, '9:16', '控件 ratio 保留');
  eq(String(s.video.extraParams).indexOf('duration') < 0, true, 'duration 键已从 extraParams 移除');
  eq(String(s.video.extraParams).indexOf('watermark=false') >= 0, true, '其它 extraParams 键原样保留');
  const s2 = Store.migrateSettings(s);
  eq(s2.video.duration, 10, '幂等：二次迁移不再改值');
  eq(s2.video.extraParams, s.video.extraParams, '幂等：extraParams 不再变化');
}

console.log('[10] prefs / ui 键表是唯一真源（清洗 · 全局默认 · 覆盖 · 合并同源）');
{
  // 六个布局键：合法值透传
  const ui = { layout: 'stack', splitRatio: 0.4, imageCollapsed: true, fontScale: 'lg', width: 'wide', density: 'compact' };
  eq(P.sanitizePrefs({ ui: ui }).ui, ui, 'sanitizePrefs 六个布局键全通');
  // 非法值逐个丢弃：判定统一在表里的 take，不再各写一条 if
  const bad = P.sanitizePrefs({ ui: { layout: 'x', splitRatio: 0, imageCollapsed: 'yes', fontScale: 'xl', width: 'huge', density: 'dense' } });
  ok(!bad.ui, '六个布局键的非法值全部丢弃（收窄后为空 → ui 不落地）');
  // 全局默认来自表里的 fallback
  const s = Store.migrateSettings({});
  eq(P.effective(s, { prefs: {} }, 'ui'),
    { layout: 'auto', splitRatio: 0.5, imageCollapsed: false, fontScale: 'md', width: 'standard', density: 'standard' },
    '无覆盖时六个键的默认值来自键表');
  // 本对话覆盖 + 合并
  eq(P.effective(s, { prefs: { ui: ui } }, 'ui'), ui, '本对话覆盖合并后与写入值一致');
  eq(P.effective(s, { prefs: { ui: { splitRatio: 0.95 } } }, 'ui.splitRatio'), 0.72,
    '单键覆盖与清洗同口径（极端比例同样夹到 0.72）');
  // 静态：判定点读同一张表，没有第二份清单
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'prefs.ts'), 'utf8');
  ok(/const UI_RULES = \{/.test(src) && /const UI_KEYS = Object\.keys\(UI_RULES\)/.test(src),
    'prefs.ts 有 UI_RULES 表与由它派生的 UI_KEYS');
  ok(src.indexOf("case 'ui.") < 0, '不再有第二份 ui.* 的 switch 清单（键只写在表里）');
  ok((src.match(/UI_RULES\[/g) || []).length >= 3, 'sanitizeUi / globalValue / storyOverride 都从表里取（≥3 处）');
  ok(/const PREF_RULES = \{/.test(src) && (src.match(/PREF_RULES\[/g) || []).length >= 1,
    'sanitizePrefs 由 PREF_RULES 驱动（顶层键也只有一份）');
}

console.log('[11] 温度的缺省值只有一个真源（Prefs.DEFAULT_TEMPERATURE）');
{
  eq(P.DEFAULT_TEMPERATURE, 0.9, 'Prefs.DEFAULT_TEMPERATURE = 0.9');
  // 行为：没填温度时，chatShape 回落的正是这个常量
  const s = Store.migrateSettings({ chat: { baseUrl: 'https://a.example/v1', model: 'm-a' } });
  eq(P.resolveChatCfg(s, { prefs: {} }).cfg.temperature, P.DEFAULT_TEMPERATURE,
    '缺省温度 = DEFAULT_TEMPERATURE（不再各处各写一遍）');

  // 静态：五个消费点都引用常量，源码里不再出现第二个 0.9
  const strip = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const read = p => strip(fs.readFileSync(path.join(__dirname, '..', p), 'utf8'));
  const JPEG = "toDataURL('image/jpeg', 0.9)";   // 唯一允许的 0.9：入参图片的 JPEG 质量，与温度无关
  for (const p of ['src/core/providers.ts', 'src/app/core.js', 'src/app/prefsui.js', 'src/app/settings.js']) {
    const code = read(p);
    ok(code.includes('DEFAULT_TEMPERATURE'), p + ' 的温度缺省引用 Prefs.DEFAULT_TEMPERATURE');
    ok(!/\b0\.9\b/.test(code.split(JPEG).join('')), p + ' 没有第二处 0.9 温度字面量');
  }
  ok((read('src/core/prefs.ts').match(/\b0\.9\b/g) || []).length === 1,
    'prefs.ts 里 0.9 只出现一次（DEFAULT_TEMPERATURE 的定义处）');
}

if (H.failed) {
  console.error('prefs-test：' + H.failed + ' 项失败');
  process.exit(1);
}
console.log('✅ prefs-test 全部通过');
