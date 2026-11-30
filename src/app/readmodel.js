/*
 * src/app/readmodel.js —— 阅读页视图模型（ReadScreen 状态桥的弹药）
 *
 * render.js 的 renderChat / renderThumbs 取这里的纯数据模型推给组件
 *（src/screens/read：ReadScreen.svelte / ChatBubble.svelte 按 kind 分派各分支）；
 * 拆分口径复用同一套 helper（imageSceneById / sceneSrc / safeImgSrc / KIND_LABELS /
 * Tree.siblings …），不另起一套。
 * 用户 / 模型产出的文字只以字符串进模型（组件文本插值渲染，等价 textContent）；
 * 条目附原条目引用（entry），点击动作（选场景 / 灯箱 / 工作台 / 提案确认拒绝）原样走 App。
 * 每个条目模型带稳定 key：按 log 条目对象身份发号（project 按引用共享 → 同一条目
 * 跨 renderChat / 切分支共享前缀拿到同一个号），ReadScreen 的 each 据此做 keyed 更新——
 * 旧气泡与内联图不销毁、不重新解码、入场动画不重放。
 */
import { Tree } from '../core/tree.ts';
import { Prefs } from '../core/prefs.ts';
import { Proposals } from '../core/proposals.ts';
import { describeContextUsageCached, usageMemoKey } from '../core/ctxusage.ts';
import { A } from './core.js';


  const S = A.state;

  /* ================= 单条条目：e.type → 模型（ChatBubble.svelte 按 kind 分派） ================= */

  // 通用文本气泡（player / choice / narration 及未知类型）：标签 + 正文 + 分支导航
  // （思考链不在气泡里：它随同段的工具注记一起进 processModel 的三级折叠）
  function textModel(e, index) {
    const tag = (e.type === 'player' || e.type === 'choice')
      ? (e.type === 'choice' ? '选择' : (A.KIND_LABELS[e.kind] || A.KIND_LABELS.do))
      : '';
    // 分支导航：凡是有兄弟的旁白都显示 ‹ n/m ›；「↻ 重试」仍只在最后一条
    const sibs = (e.type === 'narration' && e.nid && S.story && S.story.tree)
      ? Tree.siblings(S.story, e.nid) : [];
    const showRetry = e.type === 'narration' && index === A.lastNarrationIndex() && !S.busy && !!A.lastActionEntry();
    const nav = (e.type === 'narration' && !S.busy && sibs.length > 1)
      ? { index: sibs.indexOf(e.nid) + 1, count: sibs.length } : null;
    return {
      kind: 'text',
      cls: 'bubble ' + (e.type === 'player' ? 'bubble-player'
        : e.type === 'choice' ? 'bubble-choice' : 'bubble-narration'),
      nid: e.nid || '',
      kindTag: tag,
      text: e.text || '',
      // 附件：log 里只存「叫什么、是图还是文件」（图片本体 / 文件正文不进存档），气泡里按名字列一行
      attachments: (Array.isArray(e.attachments) ? e.attachments : [])
        .filter(a => a && a.name)
        .map(a => ({ kind: a.kind === 'image' ? 'image' : 'file', name: String(a.name) })),
      showRetry: showRetry,
      nav: nav,
      usage: e.type === 'narration' ? usageLabel(e.usage) : null,
    };
  }

  // 每回合 token 用量：一行安静的小字；没有 usage（服务商没上报 / 旧档）就是 null，什么也不画
  function usageLabel(u) {
    if (!u || !(u.prompt >= 0) || !(u.completion >= 0)) return null;
    const fmt = (n) => Number(n).toLocaleString('en-US');
    const parts = ['输入 ' + fmt(u.prompt), '输出 ' + fmt(u.completion)];
    const detail = [];
    if (u.cached) detail.push('其中缓存命中 ' + fmt(u.cached));
    if (u.reasoning) detail.push('输出里思考 ' + fmt(u.reasoning));
    return {
      text: parts.join(' · ') + ' tokens',
      title: '本回合共 ' + fmt(u.total) + ' tokens' + (detail.length ? '（' + detail.join('，') + '）' : '')
        + '；含工具反馈后的重发',
    };
  }

  function showReasoning() {
    return Prefs.effective(S.settings, S.story, 'showReasoning');
  }

  /* ================= 过程折叠：一条回复的思考链 + 工具 / 系统注记 =================
   * 日志是扁平的（player → tool / tool → narration → tool），呈现层按「一回合」收束成一条：
   * 遍历时把 tool / system 注记攒起来，遇到 narration 时连同它的 reasoning 一起出一个
   * process 条目，位置就在正文上方；这段正文之后才落的事后留痕（书记员校对、作画失败）
   * 也并回同一块 —— 否则它们会各自变成一条孤零零的「已完成」。
   * 玩家输入 / 画面 / 提案这类条目一出现就收束：没有正文可挂的那段过程单独成块，一条不吞。
   * 条目内容与原始 log 同序，只是收进三级折叠：已完成 → 思考链 / 工具调用 → 明细。
   * 明细只到 summary 这一层：存档里 tool 只有 tool / summary / ts（没有入参和返回值），
   * 完整失败原因在 error 字段，走 title 显示。 */
  const TOOL_NAMES = {
    request_image: '作画', update_memory: '记忆', recall_memory: '记忆召回',
    schedule_once: '定时', email_propose: '邮件', payment_propose: '下单',
    scribe: '书记员', compress: '压缩', heuristic: '自动回忆',
    limit: '工具上限', video: '出视频', image: '作画', proposal: '提案', task: '后台任务',
  };

  function toolItem(t) {
    return {
      // 未登记的名字原样显示（新增工具不必先来改这张表，界面也不会露出空白行）
      name: TOOL_NAMES[t.tool] || String(t.tool || '工具'),
      summary: String(t.summary || t.text || '').trim(),
      time: A.fmtTime(t.ts),
      detail: t.error || '',
    };
  }

  function processModel(anchor, tools, reasoning) {
    return {
      kind: 'process',
      key: processKey(anchor),
      nid: (anchor && anchor.nid) || '',
      reasoning: reasoning,
      tools: tools.map(toolItem),
    };
  }

  // 过程条目的 key：单独发号，不能复用 narration 的 key（同一对象会撞号，each 会报警）。
  // 锚点优先 narration —— 它随条目一起进出窗口，key 的稳定性与旁白气泡同源。
  const processKeys = new WeakMap();
  let processKeySeq = 0;
  function processKey(anchor) {
    if (!anchor || typeof anchor !== 'object') return 'p' + (++processKeySeq);
    let k = processKeys.get(anchor);
    if (k === undefined) { k = 'p' + (++processKeySeq); processKeys.set(anchor, k); }
    return k;
  }

  // 场景标记行（剧情模式）/ 内联图（chat，无舞台）两条分支
  function imageModel(e) {
    const inline = !!(S.story && S.story.mode === 'chat');
    const sc = A.imageSceneById(e.id);
    return {
      kind: 'image',
      variant: inline ? 'inline' : 'row',
      entry: e,
      // 内联图走安全白名单（data: / blob: / https:）；场景行原样
      src: inline ? A.safeImgSrc(A.sceneSrc(sc, e)) : (A.sceneSrc(sc, e) || ''),
      alt: e.alt || (inline ? '插图' : '场景缩略图'),
      cap: (e.alt || (inline ? '（一幅插图）' : '（一幅场景插图）'))
        + (e.supersededBy ? ' · 已被重画版替代' : ''),
    };
  }

  // 视频：聊天流里 56px 封面 + alt + ▶，点一下在舞台选中（同图片行）
  function videoModel(e) {
    return {
      kind: 'video',
      entry: e,
      cover: e.thumb || e.poster || '',
      alt: e.alt || '场景视频封面',
      cap: (e.alt || '场景视频') + (e.duration ? ' · ' + e.duration + 's' : '')
        + (e.videoOmitted ? ' · 视频未随备份导出' : ''),
      hasRemote: !e.videoId && !!e.remoteUrl,
    };
  }

  // 模型主动联系（调度触发）：样式同玩家气泡，另加一行轻量标注「谁 / 何时 / 为何找你」
  function agentModel(e) {
    return {
      kind: 'agent',
      text: e.text || '',
      note: 'AI 主动找你'
        + (e.trigger ? '（' + e.trigger + '）' : '')
        + (e.reason ? ' · ' + e.reason : '')
        + (e.ts ? ' · ' + A.fmtTime(e.ts) : ''),
    };
  }

  // 提案卡（✉ 邮件 / 🛒 下单）：参数原值进模型（组件文本插值渲染），
  // 状态 / 剩余分钟由 features 的 proposalStatusLabel 统一给出；状态收敛同点位
  //（Proposals.reconcile：旧档迁移 / 中断的 executing / TTL 过期，只改内存，saveAll 落盘）
  function proposalModel(e) {
    const p = e && e.proposal;
    const now = Date.now();
    if (!p) return { kind: 'proposal', empty: true };
    Proposals.reconcile(p, now);
    const rows = [];
    const row = (k, v) => { rows.push({ k: k, v: String(v == null ? '' : v) }); };
    if (p.kind === 'email') {
      row('收件人', p.args.to);
      row('主题', p.args.subject);
      row('正文', p.args.body);
    } else {
      row('金额', A.yuan(p.args.amountCents));
      row('商户', p.args.merchant || '（未填）');
      row('品类', p.args.category || '（未填）');
      row('商品', (p.args.items || []).map(i => i && i.name).filter(Boolean).join('、') || '（未填）');
    }
    if (p.args.reason) row('理由', p.args.reason);
    const ST = Proposals.STATUS;
    const live = Proposals.isActionable(p, now);     // pending / awaiting_confirm 且没过 TTL
    let statusText = A.proposalStatusLabel(p, now);
    if ((p.status === ST.PENDING || p.status === ST.AWAITING) && now < p.expiresAt) {
      const mins = Math.max(1, Math.ceil((p.expiresAt - now) / 60000));
      statusText += ' · 有效剩 ' + mins + ' 分钟';
    }
    return {
      kind: 'proposal',
      empty: false,
      entry: e,
      icon: p.kind === 'email' ? 'mail' : 'cart',
      title: (p.kind === 'email' ? '邮件提案' : '下单提案') + '（要你确认才执行）',
      rows: rows,
      statusText: statusText,
      actionable: p.status === ST.PENDING && live && !S.busy,
      // 二次确认被中断（关弹窗 / 刷新）：卡片给「继续确认」，不必等 TTL 过完
      second: p.status === ST.AWAITING && live && !S.busy,
      // 发信失败后 sidecar 草稿没清掉：给一个「清理草稿」入口（自动清理成功时不会出现）
      cleanup: p.status === ST.FAILED && !!(p.result && p.result.draftId && p.result.draftDiscarded === false) && !S.busy,
    };
  }

  const ENTRY_MODELS = {
    proposal: proposalModel,
    image: imageModel,
    video: videoModel,
    agent: agentModel,
  };

  // 条目 key：WeakMap 按 log 条目对象身份发递增号。
  // 树上同一对象被 project 原样共享（node.entries ↔ story.log 引用共享，不 clone），
  // 所以同一逻辑条目跨 renderChat / 切分支都拿到同一个 key；条目随分支切换 / 窗口滑出
  // 离开 log 后组件按 key 销毁，新条目拿新号。key 是原始 number（$state 代理不包装基本类型），
  // 不落进存档（WeakMap 不可枚举、模型本身也不序列化）。
  const entryKeys = new WeakMap();
  let entryKeySeq = 0;
  function entryKey(e) {
    if (!e || typeof e !== 'object') return 'x' + (++entryKeySeq);   // 坏档兜底：当次唯一即可
    let k = entryKeys.get(e);
    if (k === undefined) { k = ++entryKeySeq; entryKeys.set(e, k); }
    return k;
  }

  function entryModel(e, index) {
    const build = ENTRY_MODELS[e && e.type];
    const m = build ? build(e) : textModel(e, index);
    m.key = entryKey(e);
    return m;
  }

  /* ================= 聊天空对话引导（新对话「能做什么」） =================
   * 还没有任何消息时显示一块引导；发出第一条消息后永久消失（只依赖 log.length === 0，不存状态）。
   * chips 的「启用」复用工具注入判定（round.js 的 toolInjection）：启用 ⇔ 对应工具这回合会被注入，
   * 判定不写第二套；未启用项仍显示（「未启用 ›」），why 是给用户看的未启用原因。
   * 示例句是通用模板，不涉及任何模型名或厂商名。 */
  const AGENT_CHIPS = [
    { id: 'draw',   label: '帮我画一张…',   prompt: '帮我画一张……',      tool: 'request_image',   category: 'image',    fixGroup: 'g-image', word: '画图' },
    { id: 'memo',   label: '记一件事…',    prompt: '记一下……',          tool: 'update_memory',   category: 'memory',   fixGroup: 'g-tools', word: '记事' },
    { id: 'remind', label: '明天提醒我…',   prompt: '明天早上提醒我……',    tool: 'schedule_once',   category: 'schedule', fixGroup: 'g-tools', word: '定时' },
    { id: 'email',  label: '写封邮件…',    prompt: '帮我起草一封邮件……',   tool: 'email_propose',   category: 'email',    fixGroup: 'g-tools', word: '写邮件' },
    { id: 'order',  label: '帮我买点东西…',  prompt: '帮我买一点……',       tool: 'payment_propose', category: 'payment',  fixGroup: 'g-tools', word: '下单' },
  ];
  const AGENT_CONFIRM_LABEL = { email: '发邮件', order: '下单' };

  // 引导文案：「能帮你……」只列判定为可用的能力（诚实），全部未启用时改成一句指路；
  // 「先让你确认」的机制说明只在对应的提案能力可用时出现。
  function agentIntroText(chips) {
    const defs = {};
    AGENT_CHIPS.forEach(d => { defs[d.id] = d; });
    const on = chips.filter(c => c.enabled);
    if (!on.length) return ['这些能力都还没启用：点下面的「未启用」去打开。'];
    const words = on.map(c => defs[c.id].word);
    const list = words.length > 1
      ? (words.slice(0, -1).join('、') + '和' + words[words.length - 1])
      : words[0];
    const lines = ['能帮你' + list + '。'];
    const proposals = on.filter(c => AGENT_CONFIRM_LABEL[c.id]);
    if (proposals.length >= 2) lines.push('邮件与下单都会先让你确认。');
    else if (proposals.length === 1) lines.push(AGENT_CONFIRM_LABEL[proposals[0].id] + '前会让你确认。');
    return lines;
  }

  /* ================= 上下文用量指示器（只读；估算与实发同源） =================
   * 入口是输入区的圆环，点开是明细面板；数据在 app 层算好随 chat 模型推给组件
   * （read.svelte.js 的 chat.usage）：tokens / 阈值都来自 src/core/ctxusage.ts
   * （estimateTokensOf(assembleAI1) 与 compressThreshold），不另写一套估算。
   * 零副作用：只走 buildAssembleOpts 的 dry 路径——不写回合字段、不消费 🧠 一次性开关、
   * 不触发会改 story 的预算压缩。
   * 流式（S.busy / S.live）期间不重算，保持上一次的值，回合结束（postTurn → renderChat）
   * 才更新；key（故事 / head / 条数 / 窗口 / 工具画像签名）没变就复用上次的模型。
   * 百分比只有一处：抬头与圆环的「占窗口」。图例报绝对 token（各层各占多少），
   * 不再给每行百分比——「占已用」会让各行加起来 100%、和抬头的小数字打架，
   * 「占窗口」在 1M 这类大窗口下每层又只剩 0.0x%，两种都给不出可读的数。 */

  const fmtK = (n) => {
    const v = Math.round(+n || 0);
    if (v < 1000) return String(v);
    return (Math.round(v / 100) / 10) + 'k';   // 一位小数（12.3k），整数不带 .0（128k）
  };
  const fmtNum = (n) => Number(Math.round(+n || 0)).toLocaleString('en-US');

  /* 面板里的「已使用 / 窗口」用大写 K / M（171.2K、128K、1M）：和圆环中心的百分比一样
   * 一眼能对上是哪个量级。不足 1000 直接给原数——「0.9K」比 900 更难读。
   * 整数不带 .0（128K 而不是 128.0K），与参考面板的写法一致。 */
  const fmtSize = (n) => {
    const v = Math.round(+n || 0);
    if (v < 1000) return String(v);
    if (v >= 1000000) return Math.round(v / 100000) / 10 + 'M';
    const k = Math.round(v / 100) / 10;
    return (Number.isInteger(k) ? String(k) : k.toFixed(1)) + 'K';
  };
  /* 百分比：一位小数、整数不带 .0（17.1% / 4%）；入参是「占比」不是百分数 */
  const fmtPct = (r) => {
    const v = Math.round((+r || 0) * 1000) / 10;
    return (Number.isInteger(v) ? String(v) : v.toFixed(1)) + '%';
  };
  /* 用量百分比专用：**不到 0.1% 一律写「≈0%」**。一位小数会把 0.05% 四舍五入成 0.1%
   * （涨了一倍），而 1M 窗口下刚开局就是这个量级——写 0.1% 等于骗人，写 0.0% 又像是没算。
   * 「≈0%」正好：确实很小，但也确实不是零。 */
  const fmtPctUsage = (r) => ((+r || 0) * 100 < 0.1 ? '≈0%' : fmtPct(r));

  let lastUsageView = null;

  function usageView() {
    const story = S.story;
    if (!story) { lastUsageView = null; return null; }
    if ((S.busy || S.live) && lastUsageView) return lastUsageView;
    let key = '';
    let u;
    try {
      const built = A.buildAssembleOpts('', { dry: true });   // playerAction 空串 = 下一轮基线
      key = usageMemoKey(story, A.treeHeadNodeId(), built.asmOpts);
      if (lastUsageView && lastUsageView.memoKey === key) return lastUsageView;
      // toolDefs = 本轮真下发的工具 schema（关工具时为空，估算里就不加那 500~720）
      u = describeContextUsageCached(key, story,
        Object.assign({}, built.asmOpts, { toolDefs: built.toolsOn ? built.tools : null }));
    } catch (e) {
      // 算不出来：界面显示「—」，原因走 reportBackgroundFailure 留 console（不弹 toast、不空 catch）
      if (lastUsageView && lastUsageView.error && lastUsageView.memoKey === key) return lastUsageView;
      A.reportBackgroundFailure('上下文用量估算', e);
      lastUsageView = {
        memoKey: key, error: true, pctText: '—', pctLabel: '—', usedLine: '',
        valuetext: '上下文用量估算暂不可用，原因见浏览器控制台',
      };
      return lastUsageView;
    }
    const known = u.window > 0;
    const pct = known ? Math.round(u.ratio * 100) : 0;
    // 读屏与提示文案的百分比说法：和面板同一个口径（不到 0.1% 就说「不到 0.1%」）
    const pctSay = (u.ratio * 100 < 0.1) ? '不到 0.1%' : ('约 ' + pct + '%');
    /* 图例每行的数字：**占窗口的百分比**（和抬头同一个分母，三行相加 ≈ 抬头，不会出现第二个 100%）。
     * 精度跟着数量级走：≥10% 整数、≥1% 一位、≥0.1% 两位、更小三位——1M 窗口下 243 token 是 0.024%，
     * 只给一位会显示 0.0%，看着像没算。容量未知时百分比没有意义，写「—」（不拿 token 充数）。 */
    const fmtShare = (n) => {
      if (!known) return '—';
      const p = (n / u.window) * 100;
      if (p >= 10) return Math.round(p) + '%';
      if (p >= 1) return (Math.round(p * 10) / 10) + '%';
      if (p >= 0.1) return (Math.round(p * 100) / 100) + '%';
      if (p >= 0.001) return (Math.round(p * 1000) / 1000) + '%';
      return p > 0 ? '<0.001%' : '0%';
    };
    const view = {
      memoKey: key,
      error: false,
      level: u.level,
      windowKnown: known,
      tokens: u.tokens,
      // 面板抬头：大字百分比 + 「已使用 534 / 1M」；容量未知时只报估算 token
      pctText: known ? fmtPctUsage(u.ratio) : '—',
      // 圆环中心：只有 34px。不到 0.1% 写「≈0%」，10% 以下补一位小数，再往上取整
      pctLabel: known ? (u.ratio * 100 < 10 ? fmtPctUsage(u.ratio) : Math.round(u.ratio * 100) + '%') : '—',
      // 圆环要不要压小半号字号：只有「≈0%」和「100%」这两种四字符（按字符数判不出来，≈0% 也是 3 个码点）
      pctLabelTight: known && (u.ratio * 100 < 0.1 || u.ratio * 100 >= 99.95),
      usedLine: known
        ? ('已使用 ' + fmtSize(u.tokens) + ' / ' + fmtSize(u.window))
        : ('估算 ' + fmtSize(u.tokens) + ' token'),
      barPct: known ? Math.min(100, Math.max(0, u.ratio * 100)) : 0,
      tickPct: known ? (u.threshold / u.window) * 100 : 0,
      valuetext: !known
        ? ('上下文容量未知，约 ' + fmtK(u.tokens) + ' token')
        : u.level === 'over'
          ? ('上下文' + pctSay + '，已到自动压缩线，发送前会自动压缩较早的对话')
          : ('上下文' + pctSay + '，距自动压缩还有约 ' + fmtK(Math.max(0, u.threshold - u.tokens))),
      detail: known
        ? ('自动压缩线 ' + fmtSize(u.threshold) + '（窗口的 ' + fmtPct(u.threshold / u.window)
          + '），超过时发送前会先压缩较早的对话。')
        : ('当前模型的上下文容量未知（可在设置里手填），这里只报估算 token，不画占比。'),
      note: '按「下一轮请求」估算，不含你还没输入的那一句，与实际发送略有偏差。',
      lastUsage: u.lastUsage
        ? ('上一轮服务商实报 ' + fmtNum(u.lastUsage.total) + ' token（输入 ' + fmtNum(u.lastUsage.prompt)
          + ' · 输出 ' + fmtNum(u.lastUsage.completion) + '）')
        : '',
      /* 分段条：与图例同一个来源（各层 token / 窗口），宽度之和就是 barPct；
       * 各层 token 由 core 按前缀差分摊分，之和恒等于 tokens。
       * 为 0 的层已经被 core 过滤掉了（没有占用的类别不出现），这里不再判一次。 */
      segments: known
        ? (u.layers || []).map(l => ({
          key: l.key,
          width: u.window > 0 ? Math.min(100, l.tokens / u.window * 100) : 0,
        }))
        : [],
      /* 图例每一行报**占窗口的百分比**（和抬头同一个分母，所以三行相加 ≈ 抬头那个数，
       * 不会再冒出第二个 100%）。精度跟着数量级走：1M 窗口下 243 token 是 0.024%，
       * 固定一位小数会显示 0.0%（看着像没算），所以小数值给到三位。
       * 容量未知时百分比没有意义，直接写「—」（不拿 token 充数）。
       * share 只用来画每行那截细条（相对已用的比例，恒定加满），不当数字显示。
       *
       * 分组（3 行封顶，不再按 core 的 6 层平铺）：
       *   系统与工具 = system + tools（tools 缩进成「其中工具说明」子项，含 schema 那 500~720）
       *   常驻设定   = persistent
       *   对话消息   = history + user + summary（summary 缩进成「其中前情摘要」子项，压缩过才有；
       *                它排在历史消息之前，但语义上就是「被摘要顶掉的旧对话」，算在这一组里）
       * 子项用「其中」开头表示是被包含的子集，所以顶层各行之和仍等于上面的大字总量。
       * 没有占用的组不出现（core 已把 0 层滤掉）；子项只在对应层存在时出现。 */
      layers: (() => {
        const byKey = {};
        for (const l of (u.layers || [])) byKey[l.key] = l;
        const tk = (k) => (byKey[k] ? byKey[k].tokens : 0);
        const share = (n) => (u.tokens > 0 ? Math.min(100, n / u.tokens * 100) : 0);
        const row = (key, label, n, sub) => ({
          key: key,
          label: label,
          value: fmtShare(n),
          share: share(n),
          sub: sub ? { key: sub.key, label: sub.label, value: fmtShare(sub.tokens), share: share(sub.tokens) } : null,
        });
        const out = [];
        const core = tk('system') + tk('tools');
        if (core > 0) {
          out.push(row('system', '系统与工具', core,
            tk('tools') > 0 ? { key: 'tools', label: '其中工具说明', tokens: tk('tools') } : null));
        }
        if (tk('persistent') > 0) out.push(row('persistent', '常驻设定', tk('persistent')));
        const dialogue = tk('history') + tk('user') + tk('summary');
        if (dialogue > 0) {
          const rowD = row('history', '对话消息', dialogue,
            tk('summary') > 0 ? { key: 'summary', label: '其中前情摘要', tokens: tk('summary') } : null);
          // 有消息没进请求时明说：这一行报的 token 只覆盖真正发出去的条数
          const h = u.history || { sent: 0, total: 0 };
          if (h.total > h.sent) rowD.note = '请求内 ' + h.sent + ' 条，另有 ' + (h.total - h.sent) + ' 条未发送';
          out.push(rowD);
        }
        return out;
      })(),
    };
    lastUsageView = view;
    return view;
  }

  // 手动压缩按钮（用量面板底部）：可用性 / 原因 / 路径都取 compact.js 的 compactStatus
  // （与压缩执行同一套前置判定），界面层不再判一遍；执行中按钮显示「压缩中…」。
  function compactView() {
    const st = A.compactStatus();
    return {
      running: !!st.running,
      disabled: !st.ok,
      reason: st.reason || '',
      scribe: st.path === 'scribe',
    };
  }

  /* ================= renderChat 整模型 ================= */

  function readChatModel() {
    const m = {
      entries: [],
      openingHint: false,
      agentIntro: false,
      agentIntroDesc: '',
      agentChips: [],
      agentIntroText: [],
      live: false,
      liveReason: false,
      choices: [],
      tray: [],
      trayOpen: false,
      inspiration: false,
      inspirationCount: '',
      usage: null,      // 上下文用量指示器（usageView；无故事 = 不显示）
      compact: null,    // 气泡底部的手动压缩按钮（compactView；随 usage 一起出现）
    };
    const story = S.story;
    if (!story) return m;
    m.usage = usageView();
    m.compact = compactView();
    const log = story.log || [];
    // 过程注记先攒后收束（口径见 processModel 上方）：bucket 保序，anchor 定 key，
    // open 指向「本回合刚出的那块」——它后面的留痕并进去，不再另起一块
    let bucket = [];
    let anchor = null;
    let open = null;
    function flushLoose() {
      if (!bucket.length) return;
      const block = processModel(anchor, bucket, '');
      bucket = [];
      anchor = null;
      m.entries.push(block);
      open = null;   // 没有正文可挂的过程块到此为止，后面的留痕另起
    }
    function flushWithNarration(e) {
      const think = showReasoning() ? String(e.reasoning || '').trim() : '';
      const block = processModel(e, bucket, think);
      bucket = [];
      anchor = null;
      m.entries.push(block);
      open = block;   // 空块先占位：紧接着的事后留痕要并进来，收尾再删空的
    }
    log.forEach((e, i) => {
      if (e && (e.type === 'tool' || e.type === 'system')) {
        if (open) { open.tools.push(toolItem(e)); return; }
        if (!anchor) anchor = e;
        bucket.push(e);
        return;
      }
      if (e && e.type === 'narration') {
        anchor = e;              // 旁白在场时以它为锚：key 跟正文一起稳定
        flushWithNarration(e);
        m.entries.push(entryModel(e, i));
        return;
      }
      flushLoose();
      open = null;
      m.entries.push(entryModel(e, i));
    });
    flushLoose();
    // 既没有思考链（关掉时）也没有工具留痕的占位块不画出来——不留空折叠条
    m.entries = m.entries.filter(x => x.kind !== 'process' || x.reasoning || x.tools.length);

    // 剧情模式空档：不自动跑开场，显示「开始第一幕」按钮
    m.openingHint = !S.busy && !S.live && story.mode === 'choice' && !log.length;

    // 聊天空对话（无卡且无历史）：还没发过消息时给「能做什么」引导（发出第一条消息后 log 非空，自然消失）
    // 有卡时开场白已在进场时写进日志，这里不再出引导
    m.agentIntro = !S.busy && !S.live && story.mode === 'chat' && !story.characterCard && !log.length;
    if (m.agentIntro) {
      // 首行是模式说明（与剧情的开局页同一份文案表）：
      // 这一屏没有弹窗标题，「新建的这次对话是什么模式」由顶栏的模式名担着，说明印在引导块第一行。
      m.agentIntroDesc = A.MODE_ENTRY.chat.desc;
      const inj = A.toolInjection();
      const names = inj.tools.map(t => t.function.name);
      m.agentChips = AGENT_CHIPS.map(c => {
        const enabled = names.indexOf(c.tool) >= 0;
        return {
          id: c.id,
          label: c.label,
          prompt: c.prompt,
          enabled: enabled,
          why: enabled ? '' : (inj.why[c.category] || '还没启用'),
          fixGroup: c.fixGroup,
        };
      });
      m.agentIntroText = agentIntroText(m.agentChips);
    }

    // 流式 / 打字机中的临时旁白（renderChat 的 S.live 分支）：
    // 组件只渲染两个空壳（reason-live + bubble-live），interior 由 render.js 的 fillLiveDom 填
    m.live = !!S.live;
    m.liveReason = !!(S.live && showReasoning() && String(S.live.reasoning || '').trim());

    // 选项：always 内联在旁白下；默认收在「灵感」托盘
    const canShow = !S.busy && !S.live && story.mode === 'choice'
      && Array.isArray(S.currentChoices) && S.currentChoices.length > 0;
    const inline = Prefs.effective(S.settings, story, 'choices') === 'always';
    if (canShow && inline) m.choices = S.currentChoices.slice();
    if (canShow && !inline) {
      m.inspiration = true;
      m.inspirationCount = String(S.currentChoices.length);
      m.trayOpen = !!S.choicesTrayOpen;
      if (m.trayOpen) m.tray = S.currentChoices.slice();
    }
    return m;
  }

  /* ================= renderThumbs 整模型（缩略条只读，点击即选场景） ================= */

  function readThumbsModel() {
    const story = S.story;
    const scenes = (story && story.scenes) || [];
    const items = [];
    for (const sc of scenes) {
      // 缩略条优先用小图（快）；小图缺失但原图在 IndexedDB 里时，等它异步取回来再重推一次
      // 视频场景用封面（thumb）；▶ 角标画在 .thumb-wrap 上（img 的 ::after 不渲染）
      const src = sc.kind === 'video' ? (sc.thumb || sc.poster || '') : (sc.thumb || A.sceneSrc(sc));
      if (!src) continue;
      items.push({
        id: sc.id,
        src: src,
        alt: sc.alt || '场景缩略图',
        title: sc.alt || '',
        active: story.lastBg === sc.id,
        isVideo: sc.kind === 'video',
      });
    }
    return { empty: !scenes.length, items: items };
  }

  A.reg({ readChatModel, readThumbsModel });

