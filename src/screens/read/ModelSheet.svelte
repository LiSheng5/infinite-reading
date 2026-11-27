<script>
 /* ModelSheet.svelte —— 输入卡底部的「选择模型」抽屉（点模型胶囊打开）
  *
  * 列表 = 默认主模型（settings.chat）+ 模型库（settings.profiles）；当前对话用哪一个由
  * story.prefs.profileId 决定——存档里只存这个不透明引用 id，绝不带 apiKey / baseUrl（导出 / 分享安全）。
  *
  * 数据现取现算：每次打开 appApi.modelSheetView() 读一遍，不缓存——设置里刚加的模型立刻可选。
  * 切换只影响这一个对话，从下一条消息起生效（与「本对话设置」里的模型下拉同一个写入路径）。
  * 点遮罩 / 点 ✕ / Esc（src/app/main.js 的全局按键先问 closeModelSheet）都能关。 */
  import Icon from '../../ui/Icon.svelte';
  import { A as appApi } from '../../app/core.js';

  let { onclose } = $props();

  // 打开那一刻的列表快照（打开期间不会变；改完设置重开会重新取）
  const view = appApi.modelSheetView();

  let panel = $state(null);
  $effect(() => { if (panel) panel.focus(); });

  function pick(id) { appApi.pickStoryModel(id); }
  function manage() { appApi.openModelLibrary(); }
</script>

<!-- 遮罩：点空白关（键盘路径由 src/app/main.js 的 Esc 先收抽屉）。
     这里只拦点击、不进键盘 Tab 序列，所以显式忽略「静态元素挂了交互」这条告警。 -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="sheet-mask" role="presentation" onclick={onclose}>
  <div id="model-sheet" class="model-sheet" role="dialog" aria-modal="true" aria-label="选择模型"
       tabindex="-1" bind:this={panel} onclick={(e) => e.stopPropagation()}>
    <div class="sheet-grab" aria-hidden="true"></div>
    <div class="sheet-head">
      <h2 class="sheet-title">选择模型</h2>
      <div class="sheet-head-tools">
        <button type="button" class="cbtn" title="管理模型库（全局设置）" aria-label="管理模型库" onclick={manage}><Icon name="gear" /></button>
        <button type="button" class="cbtn" title="关闭" aria-label="关闭" onclick={onclose}><Icon name="x" /></button>
      </div>
    </div>
    <div class="sheet-list" role="listbox" aria-label="可选模型">
      {#each view.items as m (m.id)}
        <button type="button" class="model-row" class:is-current={m.id === view.current}
                role="option" aria-selected={m.id === view.current ? 'true' : 'false'}
                onclick={() => pick(m.id)}>
          <span class="model-badge" aria-hidden="true">{m.badge}</span>
          <span class="model-text">
            <span class="model-row-name" title={m.name}>{m.name}</span>
            {#if m.sub}<span class="model-row-sub" title={m.sub}>{m.sub}</span>{/if}
          </span>
          {#if m.id === view.current}<Icon name="check" class="model-check" />{/if}
        </button>
      {/each}
    </div>
    <p class="sheet-note">{view.note}</p>
  </div>
</div>
