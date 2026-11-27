/* src/screens/sidebar/sidebar.svelte.js —— 阅读页侧边栏的状态桥（Svelte 5 runes）
 *
 * src/app/sidebar.js 的 renderSidebar / runSidebarSearch 把视图模型推进来，
 * Sidebar.svelte 只负责按书架那套 DOM 结构渲染：
 *   open       抽屉开合（默认收起；只在本次会话里记，不落盘——「默认收起」是启动口径）
 *   seq/groups 分组行列表：每次 renderSidebar 推数据 seq +1，{#key} 整体重建——
 *              与书架同一套「整表重建」语义（行菜单随行销毁、错峰入场重放）
 *   resSeq/hits 搜索结果：每次替换 resSeq +1，整体重建
 *   query      搜索词（输入框的受控值，清空按钮 / Esc 都改这里）
 */
export const sidebar = $state({
  open: false,
  seq: 0,
  groups: [],   // [{ key, label, count, items: [rowModel] }]
  resSeq: 0,
  hits: [],     // [{ id, titleSegs, meta, snippets: [segs] }]
  query: '',
  building: false,   // 全文索引还在建（大书架时先给一行提示，不显示「没找到」）
});
