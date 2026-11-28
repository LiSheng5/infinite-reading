/*
 * src/app/core.js —— 默认值与提示词 / 共享状态 / 动效基座 / 小工具 / 弹窗栈
 *
 * 这是应用层的内核模块。它建立注册表 A（共享状态 + 晚绑定函数表）并把 core 的
 * 真实导出转接进 A；其余 app 模块 `import { A } from './core.js'`，不再碰全局 IR。
 */
import { Store } from '../core/store.ts';
import { Prefs } from '../core/prefs.ts';
import { ModelCapabilities as Cap } from '../core/modelCapabilities.ts';   // 模型能力登记表
import { sleep, clone } from '../core/tree.ts';
import { createConfirmQueue } from '../core/confirmQueue.ts';
import { errorText, shortError, failureEntry } from '../core/errors.ts';
import { Context } from '../core/context.ts';   // 提示词共用片段（JSON_ONLY / WORLD_CARD_JSON）
import { applyPaused as syncPausedAttr } from '../ui/motion.js';
import { MODAL_IDS, modalStack, openModal, closeModal, dismissModal, closeTopModal } from '../ui/modalHost.js';

  const $ = s => document.querySelector(s);

  /* ================= 默认值与提示词 ================= */

  // 书记员提示词里的两段共用片段：定义在 src/core/context.ts（与画师 / 整理提示词同一份）。
  // JSON_ONLY 是「只输出一个 JSON 对象」那句收尾；WORLD_CARD_JSON 是世界状态卡的骨架。
  const { JSON_ONLY, WORLD_CARD_JSON } = Context;

  const STYLE_PRESETS = {
    anime: 'anime style, cel shading, soft glow, detailed background illustration, high quality',
    ink: 'chinese ink wash painting, minimal, elegant negative space, monochrome with subtle color',
    film: 'cinematic still, photorealistic, film grain, dramatic lighting, 35mm',
    pixel: 'pixel art, 16-bit retro game background, limited palette',
    custom: '',
  };

  const MODE_LABELS = { choice: '剧情', chat: '聊天' };   // 原「扮演」'rp' 已并入「聊天」
  // 做 / 说 / 导演：玩家回合的三种输入语义（旧存档缺 kind 时按「做」处理）
  const KIND_LABELS = { do: '做', say: '说', direct: '导演' };

  /* 两种模式「点进去」的开局页共用一套文案骨架：标题 = 「新故事 · 模式名」，下面一行说明。
   * 说明统一控制在 18 字内、只用白话（不写模型 / 格式 / 接口这类技术词），一句话讲清这里能干什么。
   * 剧情印在弹窗标题下，聊天印在空对话引导的第一行——两处读同一份，改文案只改这里。 */
  const MODE_ENTRY = {
    choice: { title: '新故事 · ' + MODE_LABELS.choice, desc: '先搭个舞台，故事从这里生长' },
    chat: { title: '新故事 · ' + MODE_LABELS.chat, desc: '有事直说，它替你去办' },
  };

  /* 跨文件共用的界面文案：同一句话只在这里写一次。
   * 收的是「同一句提示 / 标签在两个以上文件里各存一份」的重复——最常见的是 Svelte 模板写死
   * title / 占位符 / 折叠摘要、业务逻辑里再写一遍，改文案时容易只改一边。
   * 收整句、同一个 select 的全套档位名、跨屏共用的称呼；只在一个地方用的句子留在原处，
   * 别把这里变成第二个文案仓库。
   * 读法：app 模块 A.UI_COPY.x，Svelte 组件 appApi.UI_COPY.x；带变量的写成函数，调用方不再拼串。 */
  const IMMERSIVE_LABEL = '沉浸（画面铺满）';
  const UI_COPY = {
    /* ——— 输入区 ——— */

    // 麦克风的默认提示（voice.js 按录音状态改写 title，ReadScreen 里是初始值）
    voiceTitle: '语音输入：点一下开始说，说完再点一下发出去',

    // 输入框占位符（ReadScreen 的初始值 = round.js 聊天模式下改写成的值；
    // 剧情模式的另外三句只由 round.js 写，留原处）
    chatPlaceholder: '发消息……',

    /* ——— 舞台 ——— */

    /* videoTitle / videoNeedImage：按钮 title 与「没图」时的提示同源；
     * immersive / immersiveExit：layout.js 按当前布局改写舞台钮 title，ReadScreen 里是初始值；
     * painterWorkbench：舞台钮的 aria-label 与画师弹窗的标题是同一句。 */
    videoTitle: '把当前画面做成视频（MiniMax · 会按秒计费）',
    videoNeedImage: '还没有当前图：先画一张，或用「按剧情文生视频」',
    immersive: IMMERSIVE_LABEL,
    immersiveExit: '退出沉浸（Esc）',
    painterWorkbench: '画师工作台',

    /* ——— 弹窗 / 折叠块 ——— */

    // 画师工作台「按设定卡强制重画」（未锚定时的另一句只有 painter.js 用，留原处）
    painterForceTitle: '把视觉设定卡的画风与人物设定压进这张图重画',

    // 两个开局弹窗「更多设定（可选）」的空摘要（有内容时由脚本改写成「人物 2 · 已填风格」）
    wizardMoreSummary: '人物 · 风格 · 发展',
    cardMoreSummary: '外貌 · 性格 · 场景 · 其他',

    /* ——— 设置：本对话设置 与 全局设置 共用的档位名 ———
     * 同一个布局 / 字号 / 宽度 / 密度在两处设置里的措辞必须一样，所以名只写这一份。
     * 布局：全局没有沉浸档（沉浸是逐故事的阅读态）；immersive 与舞台按钮的 title 同一句。 */
    layout: {
      auto: '自动（宽屏双栏 / 窄屏堆叠）',
      split: '双栏（左文右图）',
      stack: '堆叠（图在上、文在下）',
      immersive: IMMERSIVE_LABEL,
    },
    choices: { tray: '收在「灵感」里', always: '始终内联在旁白下' },
    font: { sm: '小', md: '中', lg: '大' },
    width: { narrow: '窄', standard: '标准', wide: '宽' },   // 内容宽度（不是图片宽高）
    density: { compact: '紧凑', standard: '标准' },

    /* ——— 模型与连接 ———
     * 接入向导（connect.js）与设置里的「测试连接」（modelStatus.js）是同一套状态文案，
     * 只差读配置的地方，所以三个状态与两个兜底称呼同源。 */
    noModelChosen: '（还没选模型）',
    aggregatorFallback: '第三方聚合商',   // 真实名字来自 matchAggregator(url).via
    testBusy: '测试中…',
    testConnecting: (url) => '正在连接 ' + url + ' …',
    testFailed: (msg) => '测试失败：' + msg,

    /* ——— 本地服务：三块能力的称呼 ———
     * 设置里的块标题（fs-email / fs-schedule / fs-payment）、输入区「＋」菜单的项、
     * 「已开启：…」的状态行，都得是同一套叫法（菜单里的「写邮件 / 代下单」是动作，各写各的）。 */
    features: { email: '邮件', schedule: '定时主动', payment: '购物支付' },

    /* 画幅：画师工作台的比例、生图模型的「比例」、生视频的「画面比例」共用前三条；
     * 后三条只在生视频里（4:3 / 3:4 / 21:9 与「自定义」各写各的）。 */
    aspects: [['16:9', '16:9 横屏'], ['9:16', '9:16 竖屏'], ['1:1', '1:1 方形']],

    // 压缩降级的路径名：上下文面板按钮、完成 toast、留痕摘要三处都写它
    compactLocal: '本地摘要，质量较低',

    /* ——— 跨屏提示语 ——— */

    // 「还没进故事」的前置检查（书架菜单 / 画师 / 锚定画风 / 角色卡 / 设置 / 视频）：七处同一句
    needStory: '先打开一个故事吧',
    busySwitchBranch: '正在生成中，等这一步结束再切分支',
    ctxPlaceholder: '不知道就留空（回退按条数压缩）',
  };

  const DEFAULT_TOPIC = '雨夜便利店：凌晨三点的第八个货架，与一场没有说出口的告别。';

  // 书记员「没配置模型」的统一文案：turn.js 写留痕，settings.js 据此区分「未配置 / 失败」
  const SCRIBE_UNCONFIGURED = '未配置书记员模型';

  const CHAT_PREMISE = '对话模式：没有剧本，随性聊天。对话的走向由你们共同决定。你自带画图、记事、定时提醒、写邮件、下单这些能力，需要时主动用起来（邮件与下单会先让用户确认）。';
  // 带卡聊天：premise 与角色卡绑定（卡常驻系统提示词；开场白由卡写、直接进日志）
  function rpPremise(card) {
    const name = (card && card.name) || '角色';
    return '角色扮演：「' + name + '」。以第一人称与玩家对话，保持性格与说话方式一致。';
  }

  const SCRIBE_SYSTEM = [
    '你是这部视觉小说的「书记员」。读当前世界状态卡与最近剧情，重写整张卡：修正越写越偏的人物 / 时间 / 地点，补上尚未回收的伏笔，去掉已了结的。',
    JSON_ONLY,
    '{"world":' + WORLD_CARD_JSON + ',"profile":[{"text":"玩家信息","kind":"fact|preference|taboo"}],"diff":["相对上一版的事实变更，一行一条"]}',
    '规则：relationship 记「你们之间发生了什么」（阶段 / 纽带 / 备注），随剧情推进维护，没有变化就原样给出；若给了「[用户画像] 请提取」段落，再顺手判断玩家有没有值得长期记住的信息（fact 事实 / preference 偏好 / taboo 忌讳），每轮最多 3 条、同类只留最新的一条，没有就省略 profile；若写明「未开启」，不要输出 profile。',
    '不要凭空编造剧情里没有的信息；人物 note 字段不确定就省略，客户端不会覆盖用户手改的备注。',
  ].join('\n');

  // 书记员双职：一次调用同时「压缩旧回合 → 场景摘要」+「重写世界状态卡」
  const SCRIBE_COMPRESS_SYSTEM = [
    '你是这部视觉小说的「书记员」。一次任务做三件事：① 把给定的旧回合压成场景摘要；② 校对世界状态卡（修正越写越偏的人物 / 时间 / 地点，补上未回收的伏笔，去掉已了结的）；③ 若给了「[用户画像] 请提取」段落，顺手提取玩家值得长期记住的信息。',
    JSON_ONLY,
    '{"world":' + WORLD_CARD_JSON + ',"summaries":["【第N幕】地点｜时间｜在场｜发生｜伏笔：埋下/回收…"],"profile":[{"text":"玩家信息","kind":"fact|preference|taboo"}],"diff":["相对上一版的事实变更，一行一条"]}',
    '规则：summaries 按给定幕序逐幕一条，用固定槽位，伏笔显式标记「埋下 / 回收」；world 为整卡重写（未变化也原样给出），relationship 记「你们之间发生了什么」；profile 每轮最多 3 条、同类只留最新的一条，没写「请提取」就不要输出 profile；不要凭空编造剧情里没有的信息；人物 note 不确定就省略。',
  ].join('\n');

  // 滚动风格摘要：书记员顺手更新（真实模式）
  const SCRIBE_ROLLING_SYSTEM = [
    '你是这部视觉小说的「书记员」。根据刚出的这张图与现有摘要，更新「滚动风格摘要」（视觉设定卡未锚定时的自动画风锚）。',
    JSON_ONLY,
    '{"style":"风格倾向（英文关键词为主，逗号分隔）","scenes":"常见场景（中文短语，最多 3 条，用；分隔）","wardrobe":"人物服饰元素（中文，最多 3 条，用；分隔）"}',
    '规则：保留仍然有效的旧内容，合并新信息并去重；把不可靠的内容丢掉；没把握的字段沿用旧值，不要编造。',
  ].join('\n');

  const DRAFT_SYSTEM = [
    '你是视觉小说的策划。按给定的一句话主题，起草一份开局设定。',
    JSON_ONLY,
    '{"world":"世界观两三句","characters":[{"name":"角色名","personality":"性格","speech":"说话方式"}],"role":"玩家的角色，一两句","styleTone":"画面与文字的基调，一句中文（可含画风关键词）","development":"建议的初始发展，一句"}',
    'rules：角色 2~4 个；全部用中文；不要与主题无关的内容。',
  ].join('\n');

  const IMAGE_ASPECTS = {
    '16:9': [1280, 720],
    '9:16': [720, 1280],
    '1:1': [1024, 1024],
  };
  /* ---------- A.state：原「状态」节的共享可变状态 ---------- */
  const A = {};
  A.state = {
    settings: Store.loadSettings(),
    story: null,              // 进行中的故事
    busy: false,              // AI1 回合进行中
    currentChoices: [],       // 最新一轮的选项（choice 模式：默认收在「灵感」里）
    choicesTrayOpen: false,   // 选项托盘是否展开（每轮重置）
    live: null,               // 流式 / 打字机中的临时旁白 { text, reasoning }
    liveEl: null,
    liveReasonEl: null,       // 流式思考窗（固定小窗，自动跟随滚动）
    liveReasonCollapsed: false,   // 正文已开始 → 思考窗卷成一行
    liveReasonOpen: false,        // 用户点开看全量（照样自动跟随，不暂停）
    pendingInject: false,     // 注入记忆：已排定下一回合强制注入完整记忆（手动层）
    anchor: null,             // 画风锚定状态（{ onDone, batch, tried, candidates, pickedIdx, busy }）
    chatAbortCtrl: null,
    stopRequested: false,
    lastSaveWarnAt: 0,
    importJob: null,          // { result, busy, err, cancelled, abortCtrl }
    importModelMode: 'follow',    // follow | draft
    // 回合锚点：request_image 在 commit 之前提交、节点还没创建——任务提交时带上它；
    // 回合 commit 成功后补 nodeId，失败 / 主动停止置 dead；任务开跑前与写回前各核一次
    turnAnchor: { nodeId: null, dead: false },
    pw: null,                 // 画师工作台 { sceneId, prompt, promptRaw, alt, busy }
    immersiveTextHidden: false,
  };
  A.reg = function reg(map) {
    for (const k of Object.keys(map)) {
      if (Object.prototype.hasOwnProperty.call(A, k)) throw new Error('A.reg: 重复注册 ' + k);
      A[k] = map[k];
    }
    return A;
  };
  const S = A.state;

  function requestChatStop() {
    if (!S.busy || S.stopRequested) return;
    S.stopRequested = true;
    if (S.chatAbortCtrl) { try { S.chatAbortCtrl.abort(); } catch (_) {} }
    toast('正在停止……');
  }
  // 用户主动停止导致的请求失败：跳过「流式失败转非流式」「tools 400 降级」等自动重试
  function isStopError(e) {
    return S.stopRequested && (e && (e.name === 'AbortError' || /abort/i.test((e && e.message) || '')));
  }
  // busy 期间发送按钮变身「停止」：按钮保持可点，点击即中断当前回合
  // 顶栏忙碌进度线 #busy-line 跟着同一状态显隐
  // 输入卡的发送按钮只有图标（↑ / ■ 两个图标靠 .stop 切换显隐），所以这里只切 class 与
  // 无障碍标签；纯文字按钮（旧版 / 别处的 #btn-send）仍走 textContent 那条路。
  function setSendButtonsBusy(on) {
    const line = $('#busy-line');
    if (line) line.classList.toggle('hidden', !on);
    const btn = $('#btn-send');
    if (!btn) return;
    btn.disabled = false;
    btn.classList.toggle('stop', !!on);
    btn.setAttribute('aria-label', on ? '停止' : '发送');
    btn.title = on ? '停止这一回合' : '发送';
    if (btn.querySelector('.ic')) return;
    btn.textContent = on ? '停止' : '发送';
  }

  /* ================= 动效基座 ================= */

  const motionMQ = (typeof window !== 'undefined' && window.matchMedia)
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  // 运行时只有 rich 一档；系统「减少动态效果」是唯一静默例外（JS 动画路径直接跳过）
  function motionLevel() {
    return (motionMQ && motionMQ.matches) ? 'off' : 'rich';
  }

  // 页面不可见 → html[data-paused]（CSS 暂停一切循环动画）
  function applyPaused() {
    syncPausedAttr(document.documentElement, document);
  }

  // 动效令牌里的时长（毫秒）：JS 侧的 WAAPI 与 CSS 共用同一个真源
  function motionMs(name, fallbackMs) {
    try {
      const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
      return Number.isFinite(v) && v > 0 ? v : fallbackMs;
    } catch (_) { return fallbackMs; }
  }

  /* ================= 小工具 ================= */

  let toastTimer = null;
  // 同一时刻只保留一条提示（后来者替换前者）：文本写进 #toast-text，
  // 错误提示额外给一个关闭按钮；action 给一条可点动作（如压缩后的「撤销」），
  // 其余情况不吃鼠标事件（pointer-events: none）。
  function toast(msg, isErr, long, action) {
    const el = $('#toast');
    const text = $('#toast-text');
    if (text) text.textContent = msg;
    else el.textContent = msg;
    el.classList.toggle('error', !!isErr);
    const close = $('#toast-close');
    if (close) close.classList.toggle('hidden', !isErr);
    const act = $('#toast-action');
    const hasAct = !!(action && action.label && typeof action.onClick === 'function');
    if (act) {
      act.classList.toggle('hidden', !hasAct);
      if (hasAct) {
        act.textContent = action.label;
        act.onclick = () => { hideToast(); action.onClick(); };
      } else {
        act.onclick = null;
      }
    }
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, (action && action.ms) || (long ? 7000 : 3500));
  }
  function hideToast() {
    clearTimeout(toastTimer);
    const el = $('#toast');
    if (el) el.classList.add('hidden');
  }

  /* 自建 confirm / prompt（内嵌预览是沙箱 iframe，原生弹窗被静默忽略 →
     直接返回 false / null，表现为「点了没反应」，故不使用原生 confirm / prompt）。
     irConfirm(msg, { title, okText, input, value, placeholder, checkbox }) → Promise
       无输入：确定 resolve(true)，取消 / 关闭 resolve(null)
       有输入：确定 resolve(字符串)，取消 / 关闭 resolve(null)
       有 checkbox（勾选文案）：确定 resolve({ ok:true, checked })，取消 / 关闭 resolve(null)

     并发：弹窗只有一个，但可以被两条异步流程同时调用，所以按调用顺序排队（队列本体在
     src/core/confirmQueue.ts，可单测）：
       · 队头那条显示在弹窗里，后来的只入队，不覆盖正在显示的内容；
       · closeConfirm 只收队头：后面还有排队就**就地换成下一条**（弹窗不关、焦点留在里面），
         没有才真正关窗。Esc / 遮罩 / 叉号都走 closeConfirm，所以取消只作用于队头。 */
  const cfQueue = createConfirmQueue();
  function showConfirm(job) {
    const opts = job.opts;
    $('#cf-title').textContent = opts.title || '确认';
    $('#cf-message').textContent = job.message;
    const withInput = !!opts.input;
    $('#cf-input-wrap').classList.toggle('hidden', !withInput);
    const inp = $('#cf-input');
    inp.value = opts.value == null ? '' : String(opts.value);
    inp.placeholder = opts.placeholder || '';
    const withCheck = !!opts.checkbox && !withInput;
    const cw = $('#cf-check-wrap');
    if (cw) {
      cw.classList.toggle('hidden', !withCheck);
      const cb = $('#cf-check');
      if (cb) cb.checked = false;
      const ct = $('#cf-check-text');
      if (ct) ct.textContent = String(opts.checkbox || '');
    }
    $('#cf-ok').textContent = opts.okText || '确定';
    openModal('modal-confirm');
    setTimeout(() => {
      if (withInput) { inp.focus(); inp.select(); } else $('#cf-ok').focus();
    }, 0);
  }
  function irConfirm(message, opts) {
    return new Promise(resolve => {
      const pos = cfQueue.push({ message: message, opts: opts || {}, resolve: resolve });
      if (pos === 1) showConfirm(cfQueue.head());   // 已有队在等：不覆盖正在显示的那条
    });
  }
  function closeConfirm(value) {
    const job = cfQueue.shift();
    const next = cfQueue.head();
    if (next) showConfirm(next);          // 后面还有人问：换内容，不关窗
    else closeModal('modal-confirm');
    if (job) job.resolve(value);          // 只收队头（后面的条目轮到自己时才作答）
  }
  function confirmValue() {
    if (!$('#cf-input-wrap').classList.contains('hidden')) return $('#cf-input').value;
    const cw = $('#cf-check-wrap');
    if (cw && !cw.classList.contains('hidden')) {
      const cb = $('#cf-check');
      return { ok: true, checked: !!(cb && cb.checked) };
    }
    return true;
  }

  function netErrHint(e) {
    if (e instanceof TypeError) {
      return '网络请求失败：可能是 CORS 限制或地址不可达。建议用本地静态服务打开（如 `python tools/serve.py`，Windows 也可双击 `启动.bat`），并检查 Base URL / API Key。';
    }
    return '请求失败：' + errorText(e);
  }

  /* ---------- 失败处理策略（全应用唯一口径，说明见 ARCHITECTURE.md §2.2） ----------
   * ① 用户可行动的失败：toast 7 秒（错误样式 + 关闭钮），文案给原因与下一步；
   *    重试入口由发起动作的界面保留（发送 / 重新生成 / 确认按钮仍在原处），这里不弹新按钮。
   * ② 纯后台降级：不打扰用户，console.warn 留原因；需要故事内归因时由调用方在写回闸里
   *    用 failureEntry() 落一条 {type:'tool', error}。
   * ③ 清理 / 探测 / 解析兜底：允许吞，但 catch 里必须注释说明为什么忽略（eval/error-policy-test.js 守）。
   * 三种形态都不允许空 catch 把真实失败静默掉。 */
  function reportUserFailure(where, err, opts) {
    const o = opts || {};
    const text = errorText(err);
    console.warn('[' + where + '] ' + text);
    const msg = o.message || ((where + '失败：' + text) + (o.hint ? '（' + o.hint + '）' : ''));
    toast(msg, true, true);
    return text;
  }

  function reportBackgroundFailure(where, err, opts) {
    const o = opts || {};
    const text = errorText(err);
    console.warn('[' + where + '] ' + (o.note ? o.note + '：' : '') + text);
    return text;
  }

  /* 断网守卫：离线时【不发请求、也不排队】，直接告诉用户「这次点了不算」。
   * 不排队是刻意的：出图时机有「每轮 / 选择后」的自动触发，若排队等联网后补发，
   * 用户会在毫不知情的情况下被扣一笔额度。 */
  function offlineBlocked(what) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      toast('当前离线：' + what + '没有发出，也不计入任何队列。已存的故事照常能看，联网后再点一次即可。', true, true);
      return true;
    }
    return false;
  }

  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    return sameDay
      ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) + ' ' + d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  // 体积显示：1 MB 以下按 KB 显示 —— 否则「68 KB 的备份」会显示成 0.0 MB，看着像没内容
  function fmtMB(bytes) {
    const b = +bytes || 0;
    if (b < 1024) return b + ' B';
    if (b < 1048576) return Math.round(b / 1024) + ' KB';
    return (b / 1048576).toFixed(b >= 10485760 ? 0 : 1) + ' MB';
  }

  // 设置落盘的唯一出口
  function persistSettings() {
    Store.saveSettings(S.settings);
  }

  // 写入失败（多为本地存储超限）不再静默：提示用户导出备份（10 秒节流防刷屏）
  function warnSaveFailed() {
    if (Date.now() - S.lastSaveWarnAt < 10000) return;
    S.lastSaveWarnAt = Date.now();
    toast('存档写入失败（本地空间可能已满）：请「一键导出全部备份」，或删掉不用的故事 / 原图腾出空间', true, true);
  }

  function saveAll() {
    persistSettings();
    if (S.story) {
      const ok = Store.saveStory(S.story);
      Store.setCurrentId(S.story.id);
      if (!ok) warnSaveFailed();
    }
  }

  // 子模型（画师/书记员/起草）配置：留空即沿用剧情模型（含温度——子模型面板不提供温度控件）
  function resolveSub(name) {
    const sub = S.settings[name] || {};
    const c = S.settings.chat;
    return {
      provider: sub.provider || c.provider,
      baseUrl: sub.baseUrl || c.baseUrl,
      apiKey: sub.apiKey || c.apiKey,
      model: sub.model || c.model,
      temperature: Number.isFinite(+sub.temperature) ? +sub.temperature
        : (Number.isFinite(+c.temperature) ? +c.temperature : Prefs.DEFAULT_TEMPERATURE),
    };
  }

  // 生图配置：按「比例 + 宽高」折成 size（旧档遗留的 size 字面量优先，'__custom__' 直接用宽高）
  // override 供画师工作台传入本图的出图参数（比例 / 宽高）
  function imageCfg(override) {
    const im = Object.assign({}, S.settings.image, override || {});
    let w = +im.width || 1280, h = +im.height || 720, size = '';
    if (im.size && im.size !== '__custom__') {
      size = String(im.size);
      const m = size.match(/^(\d+)\s*[x×]\s*(\d+)$/);
      if (m) { w = +m[1]; h = +m[2]; }
    } else {
      if (im.size !== '__custom__' && IMAGE_ASPECTS[im.aspect]) { w = IMAGE_ASPECTS[im.aspect][0]; h = IMAGE_ASPECTS[im.aspect][1]; }
      size = w + 'x' + h;
    }
    return Object.assign({}, im, { size: size, width: w, height: h });
  }

  /* 图标：sprite 在 index.html 顶部（#ir-icons）。iconEl() 返回元素（不用 innerHTML 拼字符串，
   * name 只来自固定清单）。cls 例：'ic-l' = 图标在文字左边留一点空隙。 */
  function iconEl(name, cls) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', cls ? 'ic ' + cls : 'ic');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  function miniBtn(text, fn, cls) {
    const b = document.createElement('button');
    b.className = 'ui-btn mini' + (cls ? ' ' + cls : '');
    b.textContent = text;
    b.onclick = fn;
    return b;
  }

  /* 人物设定独立控件（可增删行）：替代「名字｜性格｜说话方式」一行一个的竖线文本框。
   * 本对话设置的世界卡编辑器用行卡形态：前两个字段各占一半、第三个起整行，右上角删除钮。
   * addBtn 是调用方传入的「+ 添加人物」钮；fields: [{ key, label?, placeholder? }]。
   * 返回 { set(list), get(), add(vals) }：get() 滤掉全空行、不造字段外的值。 */
  function charEditor(container, fields, addBtn) {
    fields = fields || [];
    function makeRow(vals) {
      const row = document.createElement('div');
      row.className = 'char-row card';
      fields.forEach((f, i) => {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.dataset.k = f.key;
        inp.placeholder = f.placeholder || f.label || f.key;
        inp.spellcheck = false;
        inp.value = vals && vals[f.key] != null ? String(vals[f.key]) : '';
        if (i >= 2) inp.className = 'char-wide';   // 性格 / 说话方式 / 备注整行
        row.appendChild(inp);
      });
      const del = miniBtn('', () => row.remove(), 'char-del');
      del.replaceChildren(iconEl('x'));
      del.title = '删除这一行'; del.setAttribute('aria-label', '删除这一行');
      row.appendChild(del);
      return row;
    }
    function rows() { return Array.prototype.slice.call(container.querySelectorAll('.char-row')); }
    const api = {
      set(list) {
        container.textContent = '';
        (Array.isArray(list) ? list : []).forEach(v => container.appendChild(makeRow(v)));
        if (!rows().length) container.appendChild(makeRow(null));   // 空表也给一行，看得见字段形状
      },
      get() {
        return rows().map(row => {
          const o = {};
          let any = false;
          Array.prototype.slice.call(row.querySelectorAll('input')).forEach(inp => {
            const v = inp.value.trim();
            if (v) any = true;
            o[inp.dataset.k] = v;
          });
          return any ? o : null;
        }).filter(Boolean);
      },
      add(vals) {
        const r = makeRow(vals);
        container.appendChild(r);
        return r;
      },
    };
    addBtn.onclick = () => {
      const r = api.add(null);
      const inp = r.querySelector('input');
      if (inp) inp.focus();
    };
    if (!rows().length) api.set([]);   // 挂载即见一行空行
    return api;
  }

  A.reg({
    $,
    Store,
    Cap,
    STYLE_PRESETS,
    MODE_LABELS,
    MODE_ENTRY,
    UI_COPY,
    KIND_LABELS,
    DEFAULT_TOPIC,
    CHAT_PREMISE,
    SCRIBE_UNCONFIGURED,
    rpPremise,
    SCRIBE_SYSTEM,
    SCRIBE_COMPRESS_SYSTEM,
    SCRIBE_ROLLING_SYSTEM,
    DRAFT_SYSTEM,
    IMAGE_ASPECTS,
    requestChatStop,
    isStopError,
    setSendButtonsBusy,
    motionLevel,
    applyPaused,
    motionMs,
    toast,
    hideToast,
    iconEl,
    irConfirm,
    closeConfirm,
    confirmValue,
    charEditor,
    // 弹窗栈的语义在 src/ui/modalHost.js；这里只转接（modalStack 与遮罩点击共享同一数组）
    MODAL_IDS,
    modalStack,
    openModal,
    closeModal,
    dismissModal,
    closeTopModal,
    netErrHint,
    reportUserFailure,
    reportBackgroundFailure,
    errorText,
    shortError,
    failureEntry,
    offlineBlocked,
    // sleep / clone 的实现唯一在 src/core/tree.ts（这里只转接）
    sleep,
    clone,
    fmtTime,
    fmtMB,
    persistSettings,
    warnSaveFailed,
    saveAll,
    resolveSub,
    imageCfg,
    miniBtn,
  });

  /* ---------- 高频入口的显式导出（IDE 跳转面；运行时真源仍是 A） ----------
   * 跨模块调用一律写 A.xxx()（晚绑定，避免 ESM 环），但编辑器对 A.xxx() 既不跳转也不能
   * 改名重构；高频入口（全仓 ≥10 个 app 模块从 core 命名 import）因此改走命名 import，
   * toast / saveAll 是真实函数，renderChat 的实现仍在 src/app/render.js（A.reg 登记）。
   * 为什么不能写成 `export { renderChat } from './render.js'`：本文件是所有 app 模块的静态
   * 依赖，反向 import 会成环 —— render.js 顶部的 `const { … } = A` 会在 A 初始化之前求值
   *（TDZ）。所以转接只在函数体内读 A，模块加载期不碰它。
   * 其余跨模块调用继续 A.xxx()；eval/app-structure-test.js 第 7 节守这条约定。
   * showScreen 不需要别名：它在 src/ui/navigation.js 本来就是真实命名导出。 */
  function renderChat() {
    return A.renderChat();
  }

  export { A, renderChat, saveAll, toast };
