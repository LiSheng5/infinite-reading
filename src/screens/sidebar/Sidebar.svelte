<script>
 /* Sidebar.svelte —— 阅读页左侧的对话抽屉（搜索 + 置顶 + 时间分组）
  * 只渲染：视图模型与行为都在 src/app/sidebar.js，开合状态在 sidebar.svelte.js。
  * DOM 结构复用书架屏的 shelf-row* / shelf-hit* 类名，样式（css/shelf.css 末尾一节）
  * 与书架同源——置顶分组、当前行左边线、命中 <mark> 都跟书架长得一样。
  * 安全红线：缩略图走 Store.safeThumb + JSON.stringify 转义进 url()；高亮只用 <mark>
  * 元素 + 文本插值，绝不用 {@html}（用户 / 模型产出一律文本渲染）。 */
  import Icon from '../../ui/Icon.svelte';
  import { sidebar } from './sidebar.svelte.js';
  import { A as appApi } from '../../app/core.js';
  import { Nav } from '../../ui/navigation.js';

  function pickRow(it) {
    appApi.openFromSidebar(it.id);
  }

  function pickHit(h) {
    appApi.openFromSidebar(h.id, h.focusNid);
  }

  // 行 / 命中行键盘（与书架同语义）：Enter 打开；Shift+F10 / ContextMenu 菜单
  function rowKey(e, it) {
    if (e.key === 'Enter') { e.preventDefault(); pickRow(it); }
    else if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      e.preventDefault();
      appApi.openRowMenu(e.currentTarget, it);
    }
  }

  function hitKey(e, h) {
    if (e.key === 'Enter') { e.preventDefault(); pickHit(h); }
    else if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      e.preventDefault();
      appApi.openRowMenu(e.currentTarget, { id: h.id, title: h.rawTitle });
    }
  }

  function rowMenu(e, it) {
    e.stopPropagation();
    appApi.openRowMenu(e.currentTarget.closest('.shelf-row'), it);
  }

  // 点抽屉外面收起（抽屉是浮层，正文仍然可读可点）。点顶栏「书架」按钮不算外面——
  // 那条入口自己就是开关，交给它的 click 处理，否则会「关了又开」。
  function onPointerDown(e) {
    if (!sidebar.open) return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.side-panel') || t.closest('#btn-hud-shelf')) return;
    appApi.closeSidebar();
  }

  function isTyping(t) {
    if (!t) return false;
    const tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  }

  // Ctrl/Cmd+K：阅读页里随时叫出搜索（抽屉收着就先展开）；/ 只在抽屉开着时生效
  //（与书架同一套快捷键；输入框里打 / 不抢）
  function onKey(e) {
    const k = e.key;
    if ((e.ctrlKey || e.metaKey) && (k === 'k' || k === 'K')) {
      if (!Nav.screenVisible('read')) return;
      e.preventDefault();
      if (!sidebar.open) appApi.openSidebar();
      appApi.focusSidebarSearch();
      return;
    }
    if (!sidebar.open) return;
    if (k === '/' && !isTyping(e.target)) {
      e.preventDefault();
      appApi.focusSidebarSearch();
    }
  }
</script>

<svelte:window onpointerdown={onPointerDown} onkeydown={onKey} />

<div class="side-scrim" class:open={sidebar.open} onclick={() => appApi.closeSidebar()} aria-hidden="true"></div>

<aside id="side-panel" class="side-panel" class:open={sidebar.open} aria-label="对话列表"
       aria-hidden={!sidebar.open} inert={!sidebar.open}>
  <div class="side-head">
    <div class="side-search">
      <Icon name="search" class="side-search-ic" />
      <!-- aria-activedescendant 初值为空串与书架屏同结构（结果行出现后由 sidebar.js 填充） -->
      <!-- svelte-ignore a11y_incorrect_aria_attribute_type -->
      <input id="side-search" class="side-search-input" type="text" autocomplete="off" spellcheck="false"
             placeholder="搜索对话内容…" aria-label="搜索对话"
             role="combobox" aria-expanded={sidebar.query ? 'true' : 'false'}
             aria-controls="side-results" aria-activedescendant=""
             value={sidebar.query}
             oninput={(e) => appApi.setSidebarQuery(e.currentTarget.value)}
             onkeydown={appApi.sidebarKey} />
      {#if sidebar.query}
        <button class="ui-btn hud side-search-clear" type="button" title="清空搜索" aria-label="清空搜索"
                onclick={() => appApi.clearSidebarSearch(true)}><Icon name="x" /></button>
      {/if}
    </div>
    <button id="btn-side-new" class="ui-btn hud hud-icon" type="button" title="开一个新故事" aria-label="开一个新故事"
            onclick={() => appApi.newStoryFromGame()}><Icon name="plus" /></button>
  </div>

  <div class="side-body">
    {#if sidebar.query}
      {#if sidebar.building && !sidebar.hits.length}
        <p class="side-note">正在建索引…</p>
      {:else if !sidebar.hits.length}
        <p class="side-note">没有找到匹配「{sidebar.query.trim()}」的对话。</p>
      {:else}
        <div id="side-results" class="side-results" role="listbox" aria-label="搜索结果">
          {#key sidebar.resSeq}
            {#each sidebar.hits as h (h.id)}
              <div class="shelf-hit" id={'side-hit-' + h.id} role="option" aria-selected="false" tabindex="0"
                   onclick={() => pickHit(h)} onkeydown={(e) => hitKey(e, h)}>
                <div class="shelf-hit-title">{#each h.titleSegs as s}{#if s.mark}<mark>{s.t}</mark>{:else}{s.t}{/if}{/each}</div>
                <div class="shelf-hit-meta">{h.meta}</div>
                {#each h.snippets as segs}
                  <div class="shelf-hit-snippet">{#each segs as s}{#if s.mark}<mark>{s.t}</mark>{:else}{s.t}{/if}{/each}</div>
                {/each}
              </div>
            {/each}
          {/key}
        </div>
      {/if}
    {:else}
      <div id="side-list" class="side-list" role="listbox" aria-label="对话列表">
        {#key sidebar.seq}
          {#each sidebar.groups as g (g.key)}
            <div class="shelf-group-head">{g.label} · {g.count}</div>
            {#each g.items as it (it.id)}
              <div class="shelf-row" class:current={it.current} id={'side-row-' + it.id} data-story-id={it.id}
                   role="option" aria-selected={it.current ? 'true' : 'false'} tabindex="0"
                   onclick={() => pickRow(it)} onkeydown={(e) => rowKey(e, it)}>
                <div class="shelf-row-thumb" class:empty={!it.thumb}
                     style={it.thumb ? 'background-image: url(' + JSON.stringify(it.thumb) + ')' : null}>
                  {#if !it.thumb}<Icon name={it.icon} />{/if}
                </div>
                <div class="shelf-row-body">
                  <div class="shelf-row-title">{it.title}</div>
                  <div class="shelf-row-meta">{it.meta}</div>
                </div>
                <button class="shelf-row-more" type="button" title="更多操作" aria-label="更多操作"
                        onclick={(e) => rowMenu(e, it)}><Icon name="more" /></button>
              </div>
            {/each}
          {/each}
          {#if !sidebar.groups.length}
            <p class="side-note">还没有对话。</p>
          {/if}
        {/key}
      </div>
    {/if}
  </div>

  <footer class="side-foot">
    <button id="btn-sidebar-shelf" class="ui-btn ghost slim" type="button"
            onclick={() => { appApi.closeSidebar(); appApi.showShelf(); }}>
      <Icon name="book" class="ic-l" />完整书架
    </button>
    <button class="ui-btn ghost slim side-close" type="button" onclick={() => appApi.closeSidebar()}>收起</button>
  </footer>
</aside>
