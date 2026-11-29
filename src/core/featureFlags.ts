/*
 * src/core/featureFlags.ts —— 功能停用位（全局，与部署形态无关）
 *
 * 只有两个开关：生图 / 生视频整条链停用、本地服务三件套停用。
 * 停用期要做的事：设置里对应的块**看得见、灰掉、改不了**，
 * 入口（舞台的三个按钮 / 聊天的生图与邮件·定时·代下单工具）一并关闭并给出原因。
 *
 * 为什么单开一个模块：每个停用位都要在设置 / 入口 / 工具注入三处同时生效，
 * 判定散在各自文件里迟早漂。重构完把对应开关改回 false 即可，其余代码不用动
 * （文案与禁用状态都是读这个值算出来的）。
 *
 * 与 `src/core/deploy.ts` 的分工：那边判「这台机器能不能跑本机进程」（部署形态），
 * 这边判「这个功能现在开不开」（开发进度）。两件事互不替代。
 */

  const IMAGE_VIDEO_DISABLED = true;

  // 停用期给用户看的一句话（设置块顶部 / 工具未启用的原因 / 舞台按钮 title 共用）
  const IMAGE_VIDEO_NOTE = '🧪 生图与生视频正在重构，暂时停用：下面这些设置看得见、改不了，舞台与聊天的作画入口也一并关闭。重构完成后放开。';
  const IMAGE_VIDEO_SHORT = '生图与生视频重构中，暂不可用';

  /* 第二处停用位：本地服务三件套（邮件 / 定时主动 / 代下单）。
   * 与生图那处一起停，但原因不同：这三件都靠本机 `sidecar/server.mjs` 常驻进程，
   * 配置字段写着也没法验证，停用期一并灰掉，免得「填了却永远连不上」。
   * 生效点四处：设置里的 `fs-sidecar` + 三个功能块、`sidecarFeatureWhy()`（工具不注入）、
   * `renderSidecarStatus()`（状态行不谎报在线）。 */
  const SIDECAR_DISABLED = true;
  const SIDECAR_NOTE = '🧪 本地服务三件套（邮件 / 定时主动 / 代下单）正在重构，暂时停用：下面这些设置看得见、改不了，聊天里的对应工具也不再下发。重构完成后放开。';
  const SIDECAR_SHORT = '本地服务三件套重构中，暂不可用';

  export {
    IMAGE_VIDEO_DISABLED, IMAGE_VIDEO_NOTE, IMAGE_VIDEO_SHORT,
    SIDECAR_DISABLED, SIDECAR_NOTE, SIDECAR_SHORT,
  };
