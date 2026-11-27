/*
 * src/app/sidebar.js —— 阅读页侧边栏（对话列表 + 搜索 + 置顶）
 *
 * 为什么要有它：迁移前看对话历史只能点顶栏「书架」整屏跳走，回来还要重新进故事。
 * 这里把书架的那套列表搬成阅读页左侧的抽屉——同一份索引（Store.listStories）、
 * 同一套分组口径（src/core/listGroups.ts）、同一套全文搜索（Search.index）、
 * 同一套行菜单（shelf.js 的 openRowMenu），所以「书架里看到的」与「侧边栏里看到的」
 * 不会各算一套。
 *
 * 分工（与书架屏相同的架构约定）：
 *   · 本文件 = 打开 / 收起 / 视图模型 / 搜索 / 键盘导航（行为层）
 *   · src/screens/sidebar/sidebar.svelte.js = 状态桥（$state）
 *   · src/screens/sidebar/Sidebar.svelte = 只渲染（DOM 结构复用书架的 shelf-* 类名）
 *   · 样式在 css/shelf.css 末尾的「阅读页侧边栏」一节（与书架同一分片，视觉同源）
 *
 * 默认收起：开合状态只记在本次会话（不落设置），启动口径永远是「干净的阅读面」。
 */
import { Search } from '../core/search.ts';
import { Nav } from '../ui/navigation.js';
import { groupStories, relTime } from '../core/listGroups.ts';
import { sidebar } from '../screens/sidebar/sidebar.svelte.js';
import { A } from './core.js';


  const S = A.state;
  const { $, Store, MODE_LABELS, fmtTime } = A;

  const MODE_ICONS = { choice: 'book', chat: 'chat' };   // sprite 里的图标名
  const NARROW = '(max-width: 900px)';                  // 与 css 的主断点同一档（侧边栏在窄屏是带遮罩的抽屉）
  const SEARCH_DELAY = 120;                             // 输入防抖（与书架搜索同一档）
  const HIT_SNIPPETS = 2;                               // 命中片段最多几条

  let searchTimer = null;
  let activeIdx = -1;

  function isNarrow() {
    return typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia(NARROW).matches : false;
  }

  function rowTime(ts) {
    return relTime(ts, fmtTime);
  }

  /* ================= 视图模型 ================= */

  function sidebarModel(index) {
    const currentId = Store.getCurrentId();
    return groupStories(index, { expandEarlier: true }).map(g => ({
      key: g.key,
      label: g.label,
      count: g.count,
      items: g.items.map(it => ({
        id: it.id,
        current: it.id === currentId,
        pinned: it.pinned === true,
        mode: it.mode || 'choice',   // 行菜单的「分支」入口按模式露出（branchUiOn 读 mode）
        thumb: Store.safeThumb(it.thumb),
        icon: MODE_ICONS[it.mode] || MODE_ICONS.choice,
        title: it.title || '未命名故事',
        meta: '[' + (MODE_LABELS[it.mode] || '剧情') + '] · ' + rowTime(it.updatedAt),
      })),
    }));
  }

  function hitModel(hit, doc) {
    return {
      id: hit.id,
      rawTitle: doc.title,
      focusNid: (hit.hits && hit.hits[0] && hit.hits[0].nid) || null,
      titleSegs: Search.segmentsOf(doc.title || '未命名故事', hit.titleRanges),
      meta: '[' + (MODE_LABELS[doc.mode] || '剧情') + '] · ' + rowTime(doc.updatedAt),
      snippets: (hit.hits || []).slice(0, HIT_SNIPPETS).map(h => Search.segmentsOf(h.snippet, h.ranges)),
    };
  }

  // 列表重推：书架那边的任何变化（改名 / 删除 / 置顶 / 自动标题）都会经 renderShelf 叫到这里。
  // 抽屉没开就不算——打开时会重新算一次，不在后台维护视图。
  function renderSidebar() {
    if (!sidebar.open) return;
    sidebar.seq += 1;
    sidebar.groups = sidebarModel(Store.listStories());
    if (sidebar.query.trim()) runSidebarSearch();
  }

  /* ================= 搜索 ================= */

  function clearHits() {
    activeIdx = -1;
    sidebar.building = false;
    sidebar.hits = [];
    sidebar.resSeq += 1;
  }

  function runSidebarSearch() {
    const q = sidebar.query.trim();
    if (!q) { clearHits(); return; }
    // 全文索引与书架共用：没建好时先挂起（大书架分批建，建好回调）
    sidebar.building = true;
    A.ensureSearchIndex(() => {
      // 索引建好时用户可能已经改了词 / 清空了：只认当前这次查询
      if (!sidebar.open || sidebar.query.trim() !== q) return;
      const docs = Search.index.docs();
      const byId = new Map();
      for (const d of docs) byId.set(d.id, d);
      const models = [];
      for (const hit of Search.query(docs, q)) {
        const doc = byId.get(hit.id);
        if (doc) models.push(hitModel(hit, doc));
      }
      sidebar.building = false;
      activeIdx = -1;
      sidebar.resSeq += 1;
      sidebar.hits = models;
    });
  }

  // 输入框（受控）：改词即防抖查询；清空立即回列表
  function setSidebarQuery(value) {
    sidebar.query = String(value == null ? '' : value);
    activeIdx = -1;
    clearTimeout(searchTimer);
    if (!sidebar.query.trim()) { clearHits(); return; }
    sidebar.building = true;
    searchTimer = setTimeout(runSidebarSearch, SEARCH_DELAY);
  }

  function clearSidebarSearch(focus) {
    clearTimeout(searchTimer);
    setSidebarQuery('');
    if (focus) focusSidebarSearch();
  }

  function focusSidebarSearch() {
    // 刚由收起变打开时面板还带着 inert（Svelte 下一帧才摘掉），聚焦要等这一帧
    requestAnimationFrame(() => {
      const input = $('#side-search');
      if (!input) return;
      input.focus();
      input.select();
    });
  }

  // 搜索框内 ↑ ↓ 在命中行之间移动（aria-activedescendant，与书架同一套）
  function moveActive(delta) {
    const box = $('#side-results');
    if (!box) return;
    const rows = Array.from(box.querySelectorAll('.shelf-hit'));
    if (!rows.length) return;
    activeIdx = Math.max(0, Math.min(rows.length - 1, activeIdx + delta));
    rows.forEach((r, i) => {
      const on = i === activeIdx;
      r.classList.toggle('active', on);
      r.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const input = $('#side-search');
    if (input) input.setAttribute('aria-activedescendant', rows[activeIdx].id);
    if (rows[activeIdx].scrollIntoView) rows[activeIdx].scrollIntoView({ block: 'nearest' });
  }

  function sidebarKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(-1); }
    else if (e.key === 'Enter') {
      const box = $('#side-results');
      const rows = box ? Array.from(box.querySelectorAll('.shelf-hit')) : [];
      if (activeIdx >= 0 && rows[activeIdx]) { e.preventDefault(); rows[activeIdx].click(); }
    } else if (e.key === 'Escape' && sidebar.query) {
      // 有搜索词时先清词（不关抽屉）；空词交给全局 Esc 关抽屉
      e.preventDefault();
      e.stopPropagation();
      clearSidebarSearch(true);
    }
  }

  /* ================= 开合 ================= */

  // 左上「书架」按钮的展开态（aria + 常亮底色），按钮本身在 index.html（静态外壳）
  function syncToggle() {
    const btn = $('#btn-hud-shelf');
    if (!btn) return;
    btn.setAttribute('aria-expanded', sidebar.open ? 'true' : 'false');
    btn.classList.toggle('is-on', sidebar.open);
  }

  function openSidebar() {
    if (!S.story) return false;   // 只在阅读页有意义
    if (A.closeMenus) A.closeMenus();   // 顶栏「⋯」菜单别和抽屉叠在一起
    sidebar.open = true;
    clearSidebarSearch(false);    // 每次打开都是干净的列表
    renderSidebar();
    syncToggle();
    return true;
  }

  function closeSidebar() {
    if (!sidebar.open) return false;
    // 收起时焦点还在抽屉里（按 Esc / 点遮罩）：先记下来，收完还给顶栏那颗按钮——
    // 抽屉一关就是 inert，焦点留在里面等于键盘用户「掉线」
    const active = document.activeElement;
    const inside = !!(active && active.closest && active.closest('#side-panel'));
    // 只在阅读页还可见时还原焦点：离开阅读页（回首页 / 进书架）时那个按钮已经不可见
    const here = Nav.screenVisible('read');
    sidebar.open = false;
    syncToggle();
    if (inside && here) {
      const btn = $('#btn-hud-shelf');
      if (btn) btn.focus();
    }
    return true;
  }

  function toggleSidebar() {
    if (sidebar.open) { closeSidebar(); return; }
    openSidebar();
  }

  // 从侧边栏点开一个对话：窄屏抽屉挡着正文，点完自动收起；宽屏保持打开。
  // 点的就是当前这篇：不重载（重载会丢掉未落盘的现场、把滚动位置弹回顶部），只当「收起抽屉」。
  function openFromSidebar(id, focusNid) {
    if (S.story && S.story.id === id) {
      if (isNarrow()) closeSidebar();
      return;
    }
    A.openStory(id, focusNid ? { focusNodeId: focusNid } : undefined);
    if (isNarrow()) closeSidebar();
  }

  A.reg({
    renderSidebar,
    openSidebar,
    closeSidebar,
    toggleSidebar,
    openFromSidebar,
    setSidebarQuery,
    clearSidebarSearch,
    focusSidebarSearch,
    sidebarKey,
  });
