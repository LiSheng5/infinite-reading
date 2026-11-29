/*
 * src/core/deploy.ts —— 部署形态判断（纯逻辑，只读 location，零副作用）
 *
 * 只回答一件事：这个页面是在「本机」打开的，还是「远端静态托管」？
 *   · 本机：localhost / 127.0.0.1 / [::1]，以及 file://（双击单文件，没有 hostname）
 *   · 远端：GitHub Pages / Cloudflare Pages / 任何别人的域名
 *
 * 用途只有文案。依赖本机进程（sidecar）、本机端口（ComfyUI :8188）、
 * 本机中转（tools/video-proxy.mjs :4320）的能力，在远端页面上必然用不了——
 * 这时让用户去跑 `node sidecar/server.mjs` 是徒劳的，提示要换成「此环境不可用 + 怎么办」。
 *
 * 不做能力开关：某个入口出不出现，仍由界面结构与 `Sidecar.status()` 决定；
 * 这里只决定那段说明怎么写。所以远端看到的是「能看不能用」，不是「看不见」。
 *
 * Node 里没有 `location`（评测脚本会 require 这些模块）→ 一律按本机算，
 * 既有文案逐字不变（`eval/` 里断言的就是老文案）。
 */

  function hostnameOf() {
    if (typeof location === 'undefined' || !location) return '';
    return String(location.hostname || '');
  }

  /** 真 = 远端静态托管（Pages 之类）；false = 本机 / file:// / Node */
  function isRemote() {
    const h = hostnameOf().toLowerCase();
    if (!h) return false;                                  // file:// 与 Node
    return !(h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1');
  }

  export { isRemote };
