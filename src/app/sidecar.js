/*
 * src/app/sidecar.js —— 可选本地服务：连接状态、主动消息投递、下拉菜单
 */
import { Sidecar } from '../core/sidecar.ts';
import { Features } from '../core/features.ts';
import { isRemote } from '../core/deploy.ts';
import { SIDECAR_DISABLED, SIDECAR_SHORT } from '../core/featureFlags.ts';
import { A, toast } from './core.js';


  const S = A.state;
  const { $, errorText, reportBackgroundFailure } = A;


  /* ---- 侧车连接状态与主动消息投递 ---- */

  function sidecarReady() {
    return Sidecar.isOnline() && Sidecar.status().hasToken;
  }

  function sidecarOffHint() {
    // 停用位优先：重构期叫用户去启动 sidecar 是白跑一趟，说清「入口留着是为了看得见」。
    if (SIDECAR_DISABLED) {
      return SIDECAR_SHORT + '：邮件 / 定时主动 / 代下单都在重写，设置里的字段与这里的入口都还看得见，但都不生效。重构完成后放开。';
    }
    // 远端静态托管（Pages）没有本机进程：让他去跑 node 是徒劳的，换成「能看不能用 + 怎么办」。
    if (isRemote()) {
      return '此功能需要本机进程：当前页面是静态托管（GitHub Pages / Cloudflare Pages），没有本地服务可连——长什么样可以看（下面这些开关与说明都在），但用不了。想真用，把仓库跑到本地：双击 启动.bat，或 node sidecar/server.mjs 后把终端打印的 token 填到「设置 → 本地服务」。';
    }
    return '需要启动本地服务：在项目目录运行 node sidecar/server.mjs，再把终端打印的 token 填到「设置 → 本地服务」。';
  }

  function renderSidecarStatus() {
    const st = Sidecar.status();
    const el = $('#sidecar-state');
    if (el) {
      // 停用期不报「在线 / 未启动」——那会让用户以为还能配、还能用。
      // 上面 already 有一段完整说明（settingsForm 的 hint-sidecar-frozen），这里只留一句状态，不再复述。
      el.textContent = SIDECAR_DISABLED
        ? '状态：重构中，暂不可用'
        : (st.online
          ? (st.hasToken ? '本地服务在线' : '本地服务在线（还没填 token）')
          : ('未启动' + (st.lastError ? '：' + st.lastError : '')));
      el.className = 'sidecar-state ' + (SIDECAR_DISABLED ? 'off' : (st.online ? 'on' : 'off'));
    }
    // 三个功能分区：没连上 / 没 token 就整体灰显（安全项真源在侧车，读不到就别给假象）。
    // 停用期整块已经 disabled（SettingsScreen 的 fold-frozen），不再叠一层 feature-off 透明度。
    if (!SIDECAR_DISABLED) {
      const ready = !!(st.online && st.hasToken);
      for (const id of ['#fs-email', '#fs-schedule', '#fs-payment']) {
        const fs = $(id);
        if (fs) fs.classList.toggle('feature-off', !ready);
      }
    }
    renderFeatureBar();
  }

  // 邮件 / 定时主动 / 代下单只在「聊天」模式可用：剧情模式里既不能出现，
  // 也不能被触发（入口函数自己也再挡一次，不依赖界面是否渲染）。
  function featuresAllowed() {
    return !!(S.story && S.story.mode === 'chat');
  }

  // 局内功能入口：只有「聊天」模式才有「＋」菜单；本地服务没启动时菜单项灰显
  function renderFeatureBar() {
    const plus = $('#btn-more-actions');
    const menu = $('#feature-menu');
    const state = $('#feature-bar-state');
    if (!plus || !menu) return;
    const allowed = featuresAllowed();
    plus.classList.toggle('hidden', !allowed);
    if (!allowed) {
      menu.classList.add('hidden');
      plus.setAttribute('aria-expanded', 'false');
      return;
    }
    const st = Sidecar.status();
    const ready = !SIDECAR_DISABLED && !!(st.online && st.hasToken);
    for (const sel of ['#btn-feat-email', '#btn-feat-schedule', '#btn-feat-payment']) {
      const b = $(sel);
      if (!b || b.classList.contains('hidden')) continue;
      b.disabled = !ready;
      b.title = ready ? '' : sidecarOffHint();
    }
    if (state) {
      if (SIDECAR_DISABLED) state.textContent = '🧪 本地服务三件套重构中：入口保留，点了不会生效。';
      else if (!st.online) state.textContent = '本地服务未启动：写邮件 / 定时主动 / 代下单需要先启动本地服务。';
      else if (!st.hasToken) state.textContent = '本地服务在线，但还没填 token（设置 → 本地服务）。';
      else {
        const names = A.UI_COPY.features;   // 与设置里的块标题同一套称呼
        const on = ['email', 'schedule', 'payment'].filter(k => st.features && st.features[k]).map(k => names[k]);
        state.textContent = on.length ? ('已开启：' + on.join('、')) : '都还没在设置里开启。';
      }
    }
  }

  /* ---------- 下拉菜单（顶栏「⋯」/ 输入区「＋」） ---------- */
  function closeMenus(except) {
    for (const menu of document.querySelectorAll('.menu')) {
      if (menu === except) continue;
      menu.classList.add('hidden');
    }
    for (const btn of document.querySelectorAll('[aria-expanded="true"]')) {
      if (except && btn.getAttribute('aria-controls') === except.id) continue;
      btn.setAttribute('aria-expanded', 'false');
    }
  }

  function toggleMenu(btn, menu) {
    if (!btn || !menu) return;
    const willOpen = menu.classList.contains('hidden');
    closeMenus(willOpen ? menu : null);
    menu.classList.toggle('hidden', !willOpen);
    btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen && menu === $('#feature-menu')) renderFeatureBar();
  }

  function yuan(cents) { return (Math.floor(Number(cents) || 0) / 100).toFixed(2) + ' 元'; }

  function irDownloadText(filename, text) {
    try {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    } catch (e) { toast('导出失败：' + errorText(e), true); }
  }

  // 页面打开 / 重新上线时补跑：把侧车里排队的触达捞回来（页面关着时侧车只入队，不打扰）
  async function pullProactive() {
    if (!sidecarReady()) return;
    try {
      const list = await Sidecar.listPending();
      for (const p of list) {
        if (p.channel && S.story && p.channel !== S.story.id) continue;   // 指定了别的会话就跳过
        Features.accept({ fireId: p.id, prompt: p.prompt, name: p.name, reason: p.reason });
      }
    } catch (e) { reportBackgroundFailure('主动消息', e, { note: '拉取失败，等下一次上线再补' }); }
  }

  async function ackProactive(fireId) {
    if (!fireId) return;
    try { await Sidecar.ackPending(fireId); }
    catch (e) { reportBackgroundFailure('主动消息确认', e, { note: '确认失败，下次下发会重复提醒' }); }
  }

  function initFeatures() {
    Features.attach({
      // 什么时候能把主动消息送进回合流程：不忙、有故事、是聊天模式、且在线
      canDeliver: () => !S.busy && !!S.story && S.story.mode === 'chat'
        && (typeof navigator === 'undefined' || navigator.onLine !== false),
      deliver: async payload => {
        if (!payload || !payload.prompt) return;
        await A.sendPlayerAction(payload.prompt, false, {
          kind: 'agent',
          triggerName: payload.name || '',
          reason: payload.reason || '',
          fireId: payload.fireId || '',
        });
      },
    });
  }

  function initSidecar() {
    Sidecar.configure(S.settings.sidecar || {});
    Sidecar.on('state', () => {
      renderSidecarStatus();
      if (sidecarReady()) { pullProactive(); A.loadFeatureConfig(); }
    });
    Sidecar.on('fire', payload => Features.accept(payload));
    Sidecar.on('changed', () => A.renderTriggerList());
    Sidecar.start();
    renderSidecarStatus();
    pullProactive();
    if (sidecarReady()) A.loadFeatureConfig();
  }

  A.reg({ sidecarReady, sidecarOffHint, renderSidecarStatus, featuresAllowed, renderFeatureBar, closeMenus, toggleMenu, yuan, irDownloadText, ackProactive, initFeatures, initSidecar });

