/*
 * 无限阅读 · 对话列表的分组与时间文案（纯逻辑，Node 可测）
 *
 * 书架页（src/app/shelf.js）与阅读页侧边栏（src/app/sidebar.js）读同一份目录索引
 * （Store.listStories），分组口径必须只有一处，否则「侧边栏说今天、书架说昨天」这种
 * 偏差会随刷新时间悄悄出现。本模块只做纯计算：不碰 DOM、不读时钟以外的全局状态。
 *
 *   timeBucket(ts)                 时间分档（今天 / 昨天 / 过去 7 天 / 更早）与「距现在多久」
 *   relTime(ts, fmt)               行上的相对时间文案（刚刚 / N 分钟前 / 昨天 / 具体时间）
 *   groupStories(index, opts)      索引 → 分组（置顶在最前，其余按时间分档）
 *
 * 置顶口径：pinned 的条目只出现在「置顶」分组里，不再进时间分组（两处都显示会让同一条
 * 对话出现两次）。置顶组内按 pinnedAt 新 → 旧排；缺 pinnedAt 的旧索引条目用 updatedAt 兜底。
 */

export interface ListEntry {
  id: string;
  title?: string;
  updatedAt?: number;
  pinned?: boolean;
  pinnedAt?: number;
  [k: string]: unknown;
}

export interface StoryGroup<T> {
  key: string;
  label: string;
  /** 该分组的总条数（截断前） */
  count: number;
  /** 本次要渲染的条目 */
  items: T[];
  capped: boolean;
  moreCount: number;
  /** items[0] 在整张列表里的行号（错峰淡入用） */
  offset: number;
}

const DAY = 86400000;

/** 分组表：顺序即渲染顺序（置顶另算，永远在最前） */
export const GROUP_LABELS: Array<{ key: string; label: string }> = [
  { key: 'today', label: '今天' },
  { key: 'yesterday', label: '昨天' },
  { key: 'week', label: '过去 7 天' },
  { key: 'older', label: '更早' },
];

/* 时间分档的唯一口径：行上的「刚刚 / N 分钟前 / N 小时前 / 昨天 / N 天前 / 具体时间」与
 * 分组键「今天 / 昨天 / 过去 7 天 / 更早」都从这一次计算里取，不再各算一遍今天零点。 */
export function timeBucket(ts: number): { key: string; diff: number; startOfToday: number } {
  // 时钟回拨 / 未来时间戳会给出负差值（显示「-3 分钟前」）：负值与非法值一律归「刚刚」
  let diff = Date.now() - (+ts || 0);
  if (!Number.isFinite(diff) || diff < 0) diff = 0;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = +ts || 0;
  const key = t >= startOfToday ? 'today'
    : t >= startOfToday - DAY ? 'yesterday'
      : t >= startOfToday - 7 * DAY ? 'week' : 'older';
  return { key, diff, startOfToday };
}

/** 相对时间文案；fmt 是「更早」档的具体时间格式化（界面层传 A.fmtTime，纯逻辑不引 UI） */
export function relTime(ts: number, fmt?: (t: number) => string): string {
  if (!ts) return '';
  const bucket = timeBucket(ts);
  if (bucket.diff < 60000) return '刚刚';
  if (bucket.diff < 3600000) return Math.floor(bucket.diff / 60000) + ' 分钟前';
  if (bucket.key === 'today') return Math.floor(bucket.diff / 3600000) + ' 小时前';
  if (bucket.key === 'yesterday') return '昨天';
  if (bucket.key === 'week') return Math.floor((bucket.startOfToday - ts) / DAY) + ' 天前';
  return fmt ? fmt(ts) : '';
}

/**
 * 索引 → 分组：置顶组在最前，其余按「今天 / 昨天 / 过去 7 天 / 更早」分档。
 * @param index  Store.listStories()（updatedAt 新 → 旧）
 * @param opts.expandEarlier 「更早」是否已展开
 * @param opts.cap 「更早」默认最多渲染多少条（列表很长时才截断）
 */
export function groupStories(index: ListEntry[], opts?: { expandEarlier?: boolean; cap?: number }): Array<StoryGroup<ListEntry>> {
  const list = (index || []).filter(it => it && it.id);
  const expandEarlier = !!(opts && opts.expandEarlier);
  const cap = (opts && opts.cap) || 100;
  const pinned: ListEntry[] = [];
  const buckets: Record<string, ListEntry[]> = { today: [], yesterday: [], week: [], older: [] };
  for (const it of list) {
    if (it.pinned) pinned.push(it);
    else buckets[timeBucket(+it.updatedAt || 0).key].push(it);
  }
  pinned.sort((a, b) => ((+b.pinnedAt || +b.updatedAt || 0) - (+a.pinnedAt || +a.updatedAt || 0)));

  const groups: Array<StoryGroup<ListEntry>> = [];
  let offset = 0;
  if (pinned.length) {
    groups.push({ key: 'pinned', label: '置顶', count: pinned.length, items: pinned, capped: false, moreCount: 0, offset });
    offset += pinned.length;
  }
  for (const g of GROUP_LABELS) {
    const items = buckets[g.key];
    if (!items.length) continue;
    // 只在「更早」档截断：它可能有几百条；今天 / 昨天再多也是真实数量
    const capped = (g.key === 'older' && list.length > 300 && !expandEarlier && items.length > cap);
    const shown = capped ? items.slice(0, cap) : items;
    groups.push({
      key: g.key, label: g.label, count: items.length, items: shown,
      capped, moreCount: items.length - shown.length, offset,
    });
    offset += shown.length;
  }
  return groups;
}
