/*
 * acceptance/tools/harness.mjs —— 验收脚本的共用取样（不是门禁：npm test 跑不到这里）
 *
 * 只放每次都要写、而且写错过会静默出错的两件事：
 *   ROOT      仓库根（acceptance/tools 的上两级）——别在各脚本里再推一遍 '..'；
 *   launch()  headless 浏览器的唯一入口（默认系统 Chrome，可退回 playwright 自带 Chromium）。
 * 与 eval/_harness.js 同一个角色，只是这边是 ESM 且要开浏览器，所以不复用 CJS 那份。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/* 起 headless 浏览器：默认本机 Chrome；launch({ bundled: true }) 用 playwright 自带 Chromium
 * （本机没装 Chrome 时的回退路径，见 mode-entry-shoot.mjs 的 catch） */
export function launch(opts) {
  const o = opts || {};
  const args = { headless: true };
  if (!o.bundled) args.channel = 'chrome';
  return chromium.launch(args);
}
