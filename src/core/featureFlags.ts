/*
 * src/core/featureFlags.ts —— 功能停用位（全局，与部署形态无关）
 *
 * 两个开关：生图 / 生视频整条链、本地服务三件套（邮件 / 定时主动 / 代下单）。
 *
 * 停用期怎么表现（两件事，各自关门）：
 *   配置面 —— 设置侧边栏把「生图与画风」「工具与服务」两个分组锁住（`aria-disabled` + 气泡），
 *             点不进去，所以里面**不再逐块加 disabled**：进不去的组没必要再管字段。
 *   执行面 —— 舞台三个按钮、顶栏两项、对话「＋」三项禁用，工具不注入；
 *             这些不受设置锁影响，必须各自判断（设置锁管不住点了会不会跑）。
 *
 * 为什么单开一个模块：执行面有五处（舞台 / 顶栏 / ＋菜单 / 工具注入 / 侧车状态），
 * 判定散在各自文件里迟早漂。重构完把对应开关改回 false 即可：分组自动解锁、入口自动恢复，
 * 其余代码不用动（文案与禁用状态都是读这个值算出来的）。
 *
 * 与 `src/core/deploy.ts` 的分工：那边判「这台机器能不能跑本机进程」（部署形态），
 * 这边判「这个功能现在开不开」（开发进度）。两件事互不替代。
 */

  const IMAGE_VIDEO_DISABLED = true;

  // 停用期给执行面用的一句话（舞台按钮 title / 工具未启用的原因 / ＋菜单 title）
  const IMAGE_VIDEO_SHORT = '生图与生视频重构中，暂不可用';

  const SIDECAR_DISABLED = true;
  const SIDECAR_SHORT = '本地服务三件套重构中，暂不可用';

  // 设置侧边栏锁定项的气泡文案（两个分组共用；也用作点进去时的 toast）
  const LOCKED_TIP = '测试中，后续开放';

  export {
    IMAGE_VIDEO_DISABLED, IMAGE_VIDEO_SHORT,
    SIDECAR_DISABLED, SIDECAR_SHORT,
    LOCKED_TIP,
  };
