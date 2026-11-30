<script>
 /* ChatBubble.svelte —— 对话流一条消息（src/app/readmodel.js 的视图模型同构）
   * 按 entry.kind 分派：process / text / image / video / agent / proposal；
   * DOM 与迁移前各子渲染器（textBubble / toolNoteBubble / imageRowBubble / inlineImageBubble /
   * videoBubble / agentBubble / proposalBubble）逐节点同结构——类名、title、aria 全保留。
   * 安全红线：用户 / 模型产出一律文本插值（≡ textContent），绝不 {@html}。
   * 过程块（process）三级折叠的开合是组件本地状态：条目按 key 常驻（不再随 renderChat 整条重建）——
   * 开合跨 renderChat 保留，只在条目离开 log（切分支 / 窗口滑出 / 换故事）随组件销毁才复位。
   * 点击动作直连应用层注册表（src/app/core.js 的 A）。
   *
   * ⚠ 模板必须紧凑书写（兄弟节点间零空白）：.bubble 是 white-space: pre-wrap（css/read.css），
   *   Svelte 在 {#if} 锚点两侧留下的 " " 空白文本节点会被渲染成空行 / 行首空格，
   *   把文字整体推歪（换行点漂移）。注释不渲染，可作行内分隔。 */
  import Icon from '../../ui/Icon.svelte';
  import { A as appApi } from '../../app/core.js';
  import { onActivate } from '../../ui/a11y.js';

  let { entry: e } = $props();

  // 过程块的三级开合：一级「已完成」→ 二级「思考链 / 工具调用」→ 明细，全部默认收起
  let procOpen = $state(false);
  let thinkOpen = $state(false);
  let toolsOpen = $state(false);

  // 点图 / 点文字 = 在右侧舞台选中这张（同旧 selectScene / selectVideo）
  function selectScene() {
    const a = appApi;
    if (!a.state.story) return;
    a.state.story.lastBg = e.entry.id;
    a.saveAll();
    a.renderStage();
    a.renderThumbs();
  }
  function openWorkbench() { appApi.openWorkbench(e.entry.id); }
  function openLightbox() { appApi.openLightbox(e.entry); }
  function openRemote() {
    try { window.open(e.entry.remoteUrl, '_blank', 'noopener'); } catch (_) {}
  }
  function retry() { appApi.retryLast(); }
  function switchSib(dir) { appApi.switchSiblingFromBubble(e.nid, dir); }
  // 确认入口只有一个：待二次确认（e.second）也走它 —— 应用层再弹一次带额度的确认，不重新下单
  function confirmProposal() { appApi.confirmProposal(e.entry); }
  // 拒绝 / 清理残留草稿共用同一个入口
  function denyProposal() { appApi.denyProposal(e.entry); }
</script>

{#if e.kind === 'process'}
<!-- 过程折叠：一段回复的思考链与工具 / 系统注记。一级「已完成」→ 二级「思考链 / 工具调用」→ 明细，
     全部默认收起；明细只有存档里那点摘要，完整失败原因在 title 里 -->
<div class="reason-block process-block" class:open={procOpen}><button type="button" class="reason-toggle" aria-expanded={procOpen} onclick={() => (procOpen = !procOpen)}><span class="reason-caret"><Icon name="chev" /></span><span class="reason-label">已完成</span></button><div class="reason-panel">{#if e.reasoning}<div class="reason-block process-sub" class:open={thinkOpen}><button type="button" class="reason-toggle" aria-expanded={thinkOpen} onclick={() => (thinkOpen = !thinkOpen)}><span class="reason-caret"><Icon name="chev" /></span><span class="reason-label">思考链</span></button><div class="reason-panel"><div class="reason-text">{e.reasoning}</div></div></div>{/if}{#if e.tools.length}<div class="reason-block process-sub" class:open={toolsOpen}><button type="button" class="reason-toggle" aria-expanded={toolsOpen} onclick={() => (toolsOpen = !toolsOpen)}><span class="reason-caret"><Icon name="chev" /></span><span class="reason-label">工具调用<span class="process-count">{e.tools.length}</span></span></button><div class="reason-panel">{#each e.tools as t}<div class="process-tool" title={t.detail || null}><span class="process-tool-name">{t.name}</span><span class="process-tool-sum">{t.summary}</span>{#if t.time}<span class="process-tool-time">{t.time}</span>{/if}</div>{/each}</div></div>{/if}</div></div>
{:else if e.kind === 'text'}
<!-- 文本气泡：kind-tag → 正文 → 工具行（思考链在同段的过程块里，不在气泡内） -->
<div class={e.cls} data-nid={e.nid || null}>{#if e.kindTag}<span class="kind-tag">{e.kindTag}</span>{/if}<span class="bubble-text">{e.text}</span>{#if e.attachments && e.attachments.length}<span class="bubble-attach">{#each e.attachments as a}<span class="bubble-attach-chip"><Icon name={a.kind === 'image' ? 'image' : 'file'} />{a.name}</span>{/each}</span>{/if}{#if e.showRetry || e.nav}<div class="bubble-tools">{#if e.showRetry}<button class="ui-btn mini" title="换一种不同的发展（旧版留在分支里，可用上一条 / 下一条分支切回）" onclick={retry}>↻ 重试</button>{/if}{#if e.nav}<span class="version-nav"><button class="ui-btn mini" title="上一条分支" aria-label="上一条分支" onclick={() => switchSib(-1)}><Icon name="chev-l" /></button><span class="version-label">{e.nav.index}/{e.nav.count}</span><button class="ui-btn mini" title="下一条分支" aria-label="下一条分支" onclick={() => switchSib(1)}><Icon name="chev" /></button></span>{/if}</div>{/if}{#if e.usage}<div class="bubble-usage" title={e.usage.title}>{e.usage.text}</div>{/if}</div>
{:else if e.kind === 'image' && e.variant === 'row'}
<!-- 场景标记行：56px 缩略图 + alt（点击 = 舞台选中）；「工作台」悬停才出现 -->
<div class="bubble bubble-image">{#if e.src}<img src={e.src} alt={e.alt} title="在右侧舞台看这张" role="button" tabindex="0" onclick={selectScene} onkeydown={onActivate(selectScene)} />{/if}<div class="img-alt-row"><span class="img-alt" title="点击在右侧舞台查看" onclick={selectScene}>{e.cap}</span><button class="ui-btn mini" type="button" title="看 / 改完整 prompt、跟画师说着改、按此重画" onclick={openWorkbench}>工作台</button></div></div>
{:else if e.kind === 'image'}
<!-- chat 内联图：图直接排在对话流里，点开是灯箱 -->
<div class="bubble bubble-image bubble-image-inline">{#if e.src}<img src={e.src} alt={e.alt} loading="lazy" role="button" tabindex="0" onclick={openLightbox} onkeydown={onActivate(openLightbox)} />{/if}<div class="img-alt" onclick={openLightbox}>{e.cap}</div></div>
{:else if e.kind === 'video'}
<!-- 视频：封面 + alt + ▶，点一下在舞台选中；无 videoId 只有外链时给降级入口 -->
<div class="bubble bubble-image">{#if e.cover}<img src={e.cover} alt={e.alt} title="在右侧舞台播放这段视频" role="button" tabindex="0" onclick={selectScene} onkeydown={onActivate(selectScene)} />{/if}<div class="img-alt-row"><span class="img-alt" title="点击在右侧舞台播放" onclick={selectScene}><Icon name="play" class="ic-l" />{e.cap}</span>{#if e.hasRemote}<button class="ui-btn mini" type="button" title="浏览器无法转存，链接限时有效" onclick={openRemote}>新标签页打开</button>{/if}</div></div>
{:else if e.kind === 'agent'}
<!-- 模型主动联系：样式同玩家气泡 + 「谁 / 何时 / 为何找你」标注 -->
<div class="bubble bubble-player bubble-agent"><div class="agent-note"><Icon name="spark" class="ic-l" />{e.note}</div><div>{e.text}</div></div>
{:else if e.kind === 'proposal'}
{#if e.empty}<div class="bubble proposal-card">（提案数据缺失）</div>{:else}<!-- 提案卡：参数原值文本插值，未确认不可执行 --><div class="bubble proposal-card"><div class="proposal-title"><Icon name={e.icon} class="ic-l" />{e.title}</div><div class="proposal-args">{#each e.rows as r}<div class="proposal-row"><span class="proposal-key">{r.k}</span><span class="proposal-val">{r.v}</span></div>{/each}</div><div class="proposal-foot"><span class="proposal-status">{e.statusText}</span>{#if e.actionable || e.second}<button class="ui-btn mini proposal-ok" type="button" title={e.second ? '上一次二次确认没走完：再确认一次才会真正扣款' : '确认后才会真正执行（一封邮件 / 一笔扣款）'} onclick={confirmProposal}>{e.second ? '继续确认' : '确认'}</button><button class="ui-btn mini" type="button" onclick={denyProposal}>拒绝</button>{:else if e.cleanup}<button class="ui-btn mini" type="button" title="这封草稿没发出去，还留在本地服务里；点一下丢弃它" onclick={denyProposal}>清理草稿</button>{/if}</div></div>{/if}
{/if}
