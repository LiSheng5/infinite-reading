/*
 * src/app/main.js —— 组合根：事件绑定 + 启动（唯一的界面入口）
 *
 * 结构：
 *  开始页（应用入口）→ 新故事（选模式 → 剧情走向导 / 对话直接开聊）
 *  → 阅读页（对话记录 : 画面双栏）→ AI1 回合（上下文走 Context，与评测同源）
 *  → 画师子代理 + 生图→ 书记员 / 压缩→ 存档点 / 导出导入
 * 存档：统一走 Store（schema v3）；缩略图随存档，原图以 Blob 存 IndexedDB。
 */
import { Sidecar } from '../core/sidecar.ts';
import { IMAGE_VIDEO_DISABLED, IMAGE_VIDEO_SHORT } from '../core/featureFlags.ts';
import { Nav } from '../ui/navigation.js';
import { installShell } from '../ui/modalHost.js';
import { esc as storyPanelEsc } from '../screens/storyPrefs/panel.svelte.js';
import { A, renderChat, saveAll, toast } from './core.js';

  const S = A.state;
  const { $, Store, Cap, requestChatStop, applyPaused, hideToast, irConfirm, closeConfirm, confirmValue, MODAL_IDS, modalStack, openModal, closeModal, dismissModal, closeTopModal, offlineBlocked, persistSettings, errorText, warnSaveFailed } = A;

  /* ================= 事件绑定 ================= */

  function bind() {
    // 首页 / 书架的顶部按钮由各自组件自带 handler（src/screens/home、src/screens/shelf）；
    // 搜索框与清空钮由 src/app/shelf.js 的 initShelf 按 id 绑定。
    $('#btn-close-new').onclick = () => closeModal('modal-new');
    document.querySelectorAll('#modal-new .mode-card').forEach(b => {
      b.onclick = () => { closeModal('modal-new'); A.startFromStart(b.dataset.mode); };
    });
    A.initShelf();   // 搜索框与清空钮（src/app/shelf.js）
    $('#file-import').onchange = e => { A.handleImportFile(e.target.files && e.target.files[0]); e.target.value = ''; };

    // —— 剧情文本导入 ——
    $('#btn-close-import-text').onclick = A.closeImportText;
    $('#btn-it-cancel').onclick = A.closeImportText;
    $('#btn-it-run').onclick = A.runImportText;
    $('#it-text').addEventListener('input', A.importPlanHint);
    $('#it-model-mode').addEventListener('change', e => {
      S.importModelMode = e.target.value === 'draft' ? 'draft' : 'follow';
      A.importPlanHint();
    });
    $('#btn-it-back').onclick = () => {
      if (S.importJob && S.importJob.busy) return;
      $('#it-step-confirm').classList.add('hidden');
      $('#it-step-run').classList.add('hidden');
      $('#it-step-paste').classList.remove('hidden');
      A.importPlanHint();
    };
    $('#btn-it-start').onclick = A.startFromImport;

    // 拖进窗口即可导入（书架与开始页都支持）
    // 屏幕容器统一从 Nav 取（「有哪几块屏」只在 src/ui/navigation.js 登记一次）
    [Nav.screenEl('shelf'), Nav.screenEl('home')].forEach(scr => {
      scr.addEventListener('dragover', e => { e.preventDefault(); scr.classList.add('dragover'); });
      scr.addEventListener('dragleave', () => scr.classList.remove('dragover'));
      scr.addEventListener('drop', e => {
        e.preventDefault();
        scr.classList.remove('dragover');
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        A.handleImportFile(f);
      });
    });

    // —— 阅读页 HUD ——
    // 左上「←」退出故事回首页；书架（= 左侧对话抽屉）与模式留在顶栏，其余收进「⋯」。
    // 「书架」不再整屏跳走：开着抽屉就能切对话，整页书架从抽屉底部进。
    $('#btn-back-home').onclick = A.showStart;
    $('#btn-hud-shelf').onclick = A.toggleSidebar;
    $('#btn-hud-new').onclick = () => { A.closeMenus(); A.newStoryFromGame(); };
    $('#btn-settings').onclick = () => { A.closeMenus(); A.openSettings(); };
    $('#btn-savepoint').onclick = async () => {
      A.closeMenus();
      if (!S.story) return;
      const name = await irConfirm('给这个存档点起个名字', {
        title: '存档点', input: true, okText: '保存',
        value: '第 ' + (S.story.turn || 0) + ' 回合 · ' + new Date().toLocaleTimeString('zh-CN'),
      });
      if (name == null) return;
      A.addSavepoint(String(name).trim() || undefined);
      toast('已打存档点');
    };
    const manualGenerate = () => {
      A.closeMenus();
      if (!S.story) { toast(A.UI_COPY.needStory); return; }
      if (S.busy) { toast('回复生成中，这一幕写完再作画'); return; }   // 回复生成中不入队
      if (offlineBlocked('这次作画')) return;   // 离线：不排进队列，也不花额度
      const key = 'manual:' + A.treeHeadNodeId();   // 同一幕不重复入队
      if (A.paintQ.has(key)) { toast('这一幕已在作画队列里'); return; }
      // 场景描述读当前 head 的 lastSceneSummary（投影后即 story.lastSceneSummary）
      A.enqueueImage(S.story.lastSceneSummary, A.treeHeadNodeId(), key);
      toast('已加入作画队列');
    };
    $('#btn-manual-gen').onclick = manualGenerate;
    $('#btn-stage-gen').onclick = e => { if (e) e.stopPropagation(); manualGenerate(); };
    // 生视频（MiniMax）：🎬 点开小菜单（以当前图生成 / 按剧情文生）；独立异步队列，不堵出图
    const openVideoMenu = e => {
      if (e) e.stopPropagation();
      const item = $('#btn-video-i2v');
      if (item) {
        const sc = A.currentScene();
        const noImg = !sc || A.isVideoScene(sc);
        item.disabled = noImg;
        item.title = noImg ? A.UI_COPY.videoNeedImage : '以当前画面为首帧做图生视频';
      }
      A.toggleMenu($('#btn-stage-video'), $('#video-menu'));
    };
    $('#btn-stage-video').onclick = openVideoMenu;
    $('#btn-video-i2v').onclick = () => { A.closeMenus(); A.videoFromCurrentImage(); };
    $('#btn-video-t2v').onclick = () => { A.closeMenus(); A.videoFromPlot(); };
    $('#btn-manual-video').onclick = () => { if (S.story) A.generateVideo(); };
    // 生图 / 生视频重构期（src/core/featureFlags.ts）：顶栏「⋯」里的两个入口一起禁用。
    // 这段 DOM 写在 index.html（静态壳），不是 Svelte 渲染的，所以只能在这里按 id 关。
    if (IMAGE_VIDEO_DISABLED) {
      for (const id of ['#btn-manual-gen', '#btn-manual-video']) {
        const el = $(id);
        if (el) { el.disabled = true; el.title = IMAGE_VIDEO_SHORT; }
      }
    }
    $('#btn-video-cancel').onclick = () => A.cancelActiveVideo();
    $('#btn-toggle-image').onclick = A.toggleStagePanel;
    $('#btn-stage-painter').onclick = e => { if (e) e.stopPropagation(); A.openWorkbench(null); };
    $('#btn-immersive').onclick = e => {
      if (e) e.stopPropagation();
      if (!S.story) return;
      if (A.isImmersive()) A.exitImmersive(); else A.enterImmersive();
    };
    $('#btn-immersive-exit').onclick = e => { if (e) e.stopPropagation(); A.exitImmersive(); };

    // 顶栏「⋯」/ 输入区「＋」：打开前先刷新菜单项状态
    $('#btn-hud-more').onclick = e => {
      e.stopPropagation();
      // 「分支」只在剧情模式露出（与书架行菜单 / 搜索兜底共用 A.branchUiOn）
      const branchItem = $('#btn-branch');
      if (branchItem) branchItem.classList.toggle('hidden', !A.branchUiOn(S.story));
      A.toggleMenu($('#btn-hud-more'), $('#hud-more-menu'));
    };
    $('#btn-more-actions').onclick = e => { e.stopPropagation(); A.toggleMenu($('#btn-more-actions'), $('#feature-menu')); };
    document.addEventListener('click', e => {
      if (e.target.closest && e.target.closest('.menu-item')) { A.closeMenus(); return; }
      if (e.target.closest && e.target.closest('.menu, .hud-more, .menu-wrap')) return;
      A.closeMenus();
    });

    // 舞台点击：沉浸态显示 / 隐藏文字；堆叠态收起 / 展开成细条
    $('#stage-wrap').addEventListener('click', e => {
      if (e.target.closest && e.target.closest('button')) return;
      const layout = A.effectiveLayout();
      if (layout === 'immersive') {
        S.immersiveTextHidden = !S.immersiveTextHidden;
        $('#screen-game').classList.toggle('text-hidden', S.immersiveTextHidden);
      } else if (layout === 'stack') {
        $('#screen-game').classList.toggle('stage-strip');
      }
    });

    // —— 输入 ——
    const doSend = (opts) => {
      // busy 期间只有点「停止」按钮才中断；Enter / 输入不触发（玩家可能只是提前打字）
      if (S.busy) { if (opts && opts.allowStop) requestChatStop(); return; }
      // 正文 + 待发送附件统一走 composer（语音识别完也是同一条路）：空内容不发、发完即清
      A.submitInput();
    };
    $('#btn-send').onclick = () => doSend({ allowStop: true });
    $('#player-input').addEventListener('keydown', e => { if (e.key === 'Enter') doSend(); });

    // 做 / 说 / 导演：状态按故事记住
    document.querySelectorAll('#kind-switch .seg-btn').forEach(b => {
      b.onclick = () => {
        if (!S.story) return;
        const k = b.dataset.kind;
        S.story.ui.kind = (k === 'say' || k === 'direct') ? k : 'do';
        A.syncKindSwitch();
        saveAll();
        $('#player-input').focus();
      };
    });

    // 💡 灵感：展开 / 收起这一轮的选项
    $('#btn-inspiration').onclick = () => {
      if (!S.currentChoices.length || S.busy || S.live) return;
      S.choicesTrayOpen = !S.choicesTrayOpen;
      renderChat();
      if (S.choicesTrayOpen) {
        const tray = $('#choice-tray');
        if (tray) tray.scrollLeft = 0;
      }
    };

    // 虚拟键盘：visualViewport 变矮（弹出键盘）时，堆叠态自动把图收成细条
    const vv = window.visualViewport;
    const onViewportChange = () => {
      const game = $('#screen-game');
      if (!game) return;
      const shrunk = !!vv && vv.height < Math.max(300, window.innerHeight * 0.72);
      game.classList.toggle('kb-open', shrunk);
    };
    if (vv) {
      vv.addEventListener('resize', onViewportChange);
      vv.addEventListener('scroll', onViewportChange);
    }
    $('#player-input').addEventListener('focus', () => setTimeout(onViewportChange, 260));
    $('#player-input').addEventListener('blur', () => setTimeout(onViewportChange, 260));

    A.bindComposer();   // 输入卡：附件菜单 / 模型胶囊 / 发送（src/app/composer.js）
    A.bindVoice();      // 输入卡：麦克风（src/app/voice.js）
    A.bindSplitter();

    // —— 本对话设置面板 / 模型库 / 全局设置分组导航 ——
    A.bindPrefsUI();
    A.initSettingsNav();

    // —— 分支页（顶栏「⋯」→「分支」/ 书架行菜单 / 历史位置提示条） ——
    A.initBranch();

    // —— 向导 ——
    // #btn-close-wizard / #btn-wz-cancel 已由 WizardModal.svelte 挂 closeModal('modal-wizard')：
    // 这里不再用 classList.add('hidden') 关窗——那样绕开弹窗栈，栈里留一条已隐藏的记录，
    // Esc 会先「关掉」它，用户感觉 Esc 失灵一次；aria-hidden / 焦点还原也一并落空。同一个按钮
    // 两处赋值还会互相覆盖（Svelte 的事件监听比 onclick 属性先挂上，赋值会顶掉它）。
    $('#btn-wz-draft').onclick = A.draftWizard;
    $('#btn-wz-start').onclick = A.startFromWizard;

    // —— 导出 / 设置 ——
    // #btn-close-export 同理（ExportModal.svelte 里已是 closeModal('modal-export')）
    $('#btn-do-export').onclick = A.doExport;
    // —— 画师工作台 ——
    $('#btn-close-painter').onclick = A.closeWorkbench;
    $('#btn-pw-close').onclick = A.closeWorkbench;
    $('#modal-painter').addEventListener('click', e => {
      if (e.target === $('#modal-painter')) A.closeWorkbench();
    });
    $('#btn-pw-redraw').onclick = A.redrawFromWorkbench;
    $('#btn-pw-force').onclick = A.forceRedrawByCard;
    $('#btn-pw-send').onclick = A.painterThreadSend;
    $('#btn-pw-video').onclick = A.pwVideoGenerate;   // 工作台「视频」区
    $('#pw-input').addEventListener('keydown', e => { if (e.key === 'Enter') A.painterThreadSend(); });
    $('#btn-pw-reset').onclick = () => {
      if (!S.pw) return;
      const sc = A.imageSceneById(S.pw.sceneId);
      const raw = (sc && sc.promptRaw) || S.pw.promptRaw || '';
      if (!raw) { toast('没有存下画师原稿'); return; }
      S.pw.prompt = A.composePrompt(raw, A.styleSuffixText());
      $('#pw-prompt').value = S.pw.prompt;
      toast('已回到画师原稿');
    };
    $('#pw-aspect').onchange = A.pwShowWh;
    $('#pw-width').oninput = A.pwShowWh;
    $('#pw-height').oninput = A.pwShowWh;

    // —— 画风锚定 ——
    $('#btn-close-anchor').onclick = A.closeAnchor;
    $('#btn-anchor-more').onclick = A.runAnchorBatch;
    $('#btn-anchor-skip').onclick = A.closeAnchor;
    $('#btn-anchor-use').onclick = A.anchorDraftCard;
    $('#btn-anchor-back').onclick = () => {
      if (!S.anchor || S.anchor.busy) return;
      $('#anchor-step-card').classList.add('hidden');
      $('#anchor-step-pick').classList.remove('hidden');
      $('#btn-anchor-use').disabled = S.anchor.pickedIdx < 0;
    };
    $('#btn-anchor-lock').onclick = A.anchorLock;
    $('#btn-anchor-chat').onclick = A.anchorCardChat;
    $('#ac-chat').addEventListener('keydown', e => { if (e.key === 'Enter') A.anchorCardChat(); });
    $('#btn-anchor-rerun').onclick = () => { closeModal('modal-settings'); A.openAnchor({}); };
    $('#btn-pw-anchor').onclick = () => { A.closeWorkbench(); A.openAnchor({}); };

    // X / 点遮罩 / Esc 三条关闭路径统一走 A.closeSettings：与打开时的表单快照比对，
    // 有未保存修改先问「放弃未保存的修改？」（Esc 走 dismissModal → 同一个函数，见 modalHost.js）
    $('#btn-close-settings').onclick = () => A.closeSettings();
    $('#modal-settings').addEventListener('click', e => {
      if (e.target === $('#modal-settings')) A.closeSettings();
    });
    $('#btn-add-savepoint').onclick = () => {
      if (!S.story) return;
      A.addSavepoint();
      toast('已打存档点');
    };
    $('#btn-clear-notools').onclick = () => {
      S.settings.noTools = [];
      saveAll();
      A.renderNoToolsHint();
      toast('已清空「不接受工具」的模型记录，下次会重新尝试下发工具');
    };
    $('#s-image-aspect').onchange = A.applyAspectToFields;
    $('#s-image-provider').onchange = A.applyImageProviderHint;
    $('#btn-save-card-note').onclick = A.saveCardNote;
    $('#s-story-mode').onchange = A.onModeChange;
    $('#btn-save-world').onclick = A.saveWorldFromForm;
    $('#btn-inject-memory').onclick = A.toggleInjectMemory;

    // —— 角色卡（对话设置的添加 / 编辑 / 移除；移除在 cards.js 里二次确认）——
    $('#btn-add-card').onclick = () => { if (!S.story) { toast(A.UI_COPY.needStory); return; } A.openCardEditor({ mode: 'new' }); };
    $('#btn-edit-card').onclick = () => { if (!S.story) { toast(A.UI_COPY.needStory); return; } A.openCardEditor({ mode: 'edit' }); };
    $('#btn-remove-card').onclick = () => A.removeCardFromStory();
    $('#btn-close-card').onclick = () => A.closeCardEditor(true);
    $('#btn-rc-cancel').onclick = () => A.closeCardEditor(true);
    $('#btn-rc-save').onclick = A.saveCardFromEditor;
    $('#btn-rc-import').onclick = A.pickCardFile;
    $('#file-card').onchange = e => {
      A.importCardFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    };
    $('#modal-card').addEventListener('click', e => {
      if (e.target === $('#modal-card')) A.closeCardEditor(true);
    });

    // —— 用户画像 ——
    $('#btn-profile-all').onclick = () => {
      ['#s-profile-choice', '#s-profile-chat'].forEach(s => { $(s).checked = true; });
    };
    $('#btn-profile-none').onclick = () => {
      ['#s-profile-choice', '#s-profile-chat'].forEach(s => { $(s).checked = false; });
    };
    $('#btn-profile-clear').onclick = A.clearProfile;
    // —— 测试连接（只探测，不保存、不出图） ——
    Object.keys(A.TEST_TARGETS).forEach(key => {
      const btn = $('#btn-test-' + key);
      if (btn) btn.onclick = () => A.testConnection(key, btn);
    });
    $('#btn-save-settings').onclick = () => {
      A.applyFormToSettings();
      closeModal('modal-settings');
      A.refreshModelChip();   // 模型库 / 默认模型可能刚改过：输入卡上的名字跟着走
      toast('设置已保存');
      if (A.sidecarReady()) A.saveFeatureConfig();    // 安全项真源在侧车：单独同步一次
    };

    // —— 接入向导 / 聚合模式徽章 ——
    const openConnect = $('#btn-open-connect');
    if (openConnect) openConnect.onclick = () => A.openConnectWizard();
    const connDirect = $('#btn-conn-direct');
    if (connDirect) connDirect.onclick = () => A.switchConnDirect();
    A.bindConnectWizard();   // 向导内部按钮（三选一 / 上下一步 / 拉模型列表 / 测试连接）

    // —— 可选本地服务：探测 / 功能入口 / 安排与台账 ——
    const probeBtn = $('#btn-sidecar-probe');
    if (probeBtn) probeBtn.onclick = () => {
      const SC = Sidecar;
      if (!SC) return;
      S.settings.sidecar = {
        port: Number(($('#s-sidecar-port') || {}).value) || Sidecar.DEFAULT_PORT,
        token: (($('#s-sidecar-token') || {}).value || '').trim(),
      };
      persistSettings();
      SC.configure(S.settings.sidecar);
      SC.probe().then(ok => {
        A.renderSidecarStatus();
        if (ok) { toast('本地服务在线'); A.loadFeatureConfig(); }
        else toast('还是连不上：确认已经运行 node sidecar/server.mjs，且端口、token 与配置一致', true, true);
      });
    };
    const triggerBtn = $('#btn-trigger-refresh');
    if (triggerBtn) triggerBtn.onclick = () => A.renderTriggerList();
    const payBtn = $('#btn-pay-refresh');
    if (payBtn) payBtn.onclick = () => A.renderPayLedger();

    const featEmail = $('#btn-feat-email');
    if (featEmail) featEmail.onclick = A.openEmailModal;
    const featPay = $('#btn-feat-payment');
    if (featPay) featPay.onclick = A.openPaymentModal;
    const featSched = $('#btn-feat-schedule');
    if (featSched) featSched.onclick = () => {
      if (!A.featuresAllowed()) { toast('剧情模式里没有定时主动：切到对话模式再用', true); return; }
      openModal('modal-settings');
      A.initSettingsNav();
      if (A.sidecarReady()) A.loadFeatureConfig();
      // 定时主动在「工具与服务」组里，且是折叠块：先切分组、展开目标块，再滚过去
      //（不展开就滚会落在一个收起的块上，看起来像没跳）
      A.gotoSettingsBlock('g-tools', '#fs-schedule');
    };
    const closeEmail = $('#btn-close-email');
    if (closeEmail) closeEmail.onclick = () => closeModal('modal-email');
    const closePay = $('#btn-close-payment');
    if (closePay) closePay.onclick = () => closeModal('modal-payment');
    const emSend = $('#btn-em-send');
    if (emSend) emSend.onclick = A.doEmailSend;
    const pmSubmit = $('#btn-pm-submit');
    if (pmSubmit) pmSubmit.onclick = A.doPaymentSubmit;
    $('#btn-backup-all').onclick = () => {
      A.doBackupAll().catch(e => toast('导出备份失败：' + errorText(e), true, true));
    };
    // 清理孤儿原图：只删「没有任何故事引用」的 Blob，剧情 / 缩略图 / 提示词都不动
    $('#btn-clean-images').onclick = async () => {
      const keys = await Store.listImageKeys();
      const keep = Store.knownImageIds();
      const orphans = keys.filter(k => !keep.has(k));
      if (!orphans.length) { toast('没有可清理的原图（现存 ' + keys.length + ' 张，都有故事引用）'); return; }
      if (!await irConfirm('清理 ' + orphans.length + ' 张没有故事引用的原图？剧情、缩略图、提示词都不受影响。', { title: '清理孤儿原图', okText: '清理' })) return;
      orphans.forEach(k => Store.releaseImage(k));
      await Store.flush();
      A.renderStoragePanel();
      toast('已清理 ' + orphans.length + ' 张孤儿原图', false, true);
    };
    $('#btn-clear-save').onclick = async () => {
      if (!await irConfirm('清空本地存档与全部设置？此操作不可恢复。', { title: '危险操作', okText: '清空' })) return;
      Store.clearAll();
      S.settings = Store.defaultSettings();
      S.story = null;
      A.syncSettingsToForm();
      A.showStart();
      toast('已清空');
    };
    // Base URL 手改 → 行内聚合提示随地址即时亮 / 灭（徽章仍按保存后的口径）
    $('#s-chat-base').addEventListener('input', () => A.renderConnBadge());
    // 模型名变化 → 按参考表刷新上下文窗口提示（表里只有窗口这一个数字）
    $('#s-chat-model').addEventListener('change', () => {
      const v = $('#s-chat-model').value.trim();
      const cap = Cap.find(v);
      S.settings.chat.model = v;
      if (cap && +cap.contextWindow > 0) S.settings.chat.contextWindow = 0; // 交回参考表自动值
      A.renderCapabilityFields();
    });
    // 自建确认弹窗（irConfirm）：确定 / 取消 / 关闭 / 回车
    $('#cf-ok').onclick = () => closeConfirm(confirmValue());
    $('#cf-cancel').onclick = () => closeConfirm(null);
    $('#btn-close-confirm').onclick = () => closeConfirm(null);
    $('#modal-confirm').addEventListener('click', e => { if (e.target === $('#modal-confirm')) closeConfirm(null); });
    $('#cf-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); closeConfirm(confirmValue()); }
    });

    // 图片灯箱：点遮罩 / 点图都关（Esc 见下面的全局按键）
    const lightbox = $('#lightbox');
    if (lightbox) lightbox.onclick = () => A.closeLightbox();

    // Esc：只关最上层弹窗（确认弹窗要走 closeConfirm 才能收掉 Promise）；
    // 没有弹窗时才退出沉浸态。
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (A.cancelVoice && A.cancelVoice()) return;   // 正在说的那段语音：先掐掉，不发出
      if (A.closeModelSheet && A.closeModelSheet()) return;   // 模型抽屉（它不在弹窗栈里）
      if (A.closeLightbox()) return;   // 灯箱最先关（点遮罩也能关）
      if (closeTopModal()) return;
      const openMenu = document.querySelector('.menu:not(.hidden)');
      if (openMenu) { A.closeMenus(); return; }
      // 本对话设置面板：Esc 先退世界卡二级视图、再关面板
      if (storyPanelEsc()) return;
      // 阅读页侧边栏（浮层）：弹窗 / 菜单都收完了才轮到它，最后才是退出沉浸
      if (A.closeSidebar && A.closeSidebar()) return;
      A.exitImmersive();
    });

    // 点弹窗遮罩关闭：只处理最上层，避免误关底下那层
    MODAL_IDS.forEach(id => {
      const el = document.getElementById(id);
      if (!el || id === 'modal-confirm') return;
      el.addEventListener('click', ev => {
        if (ev.target !== el) return;
        if (modalStack[modalStack.length - 1] !== id) return;
        // 功能类弹窗（尤其设置 / 邮件 / 支付）里填了一半的内容，误点遮罩不该丢；
        // 接入向导不在其列：它有自己的关闭确认（填过内容先弹一次 modal-confirm）
        if (id === 'modal-settings' || id === 'modal-email' || id === 'modal-payment' || id === 'modal-wizard') return;
        dismissModal(id);
      });
    });

    // 提示条关闭按钮（只有错误提示才显示）
    const toastClose = $('#toast-close');
    if (toastClose) toastClose.onclick = hideToast;

    // 断网 / 恢复：只是提示，绝不排队、不补发（离线是「这次点了不算」）
    window.addEventListener('offline', () => toast('已断网：对话与作画暂时用不了，已存的故事照常能看。联网后重新点一次即可（离线期间不会排队、不会事后偷偷扣额度）。', true, true));
    window.addEventListener('online', () => toast('网络回来了：可以继续对话、继续作画。', false, true));

    // 退出即自动存档；页面不可见时暂停循环动画（html[data-paused]）
    window.addEventListener('beforeunload', () => { if (S.story) saveAll(); });
    document.addEventListener('visibilitychange', () => {
      applyPaused();
      if (document.hidden && S.story) saveAll();
    });
  }

  /* ================= 启动 ================= */

  function init() {
    // 后台落盘失败（最常见：本地空间满）不再静默：10 秒节流提示一次导出备份
    Store.setPersistErrorHandler(warnSaveFailed);
    // 原图是 Blob、异步取的：取到后把画面与缩略图重画一遍
    Store.setImageReadyHandler(() => { A.renderStage(); A.renderThumbs(); });

    S.settings = Store.loadSettings();
    A.watchStageVisibility();           // Ken Burns 离屏暂停
    installShell();                     // 12 个弹窗搬进唯一的壳层（幂等）
    bind();
    A.syncSettingsToForm();
    A.initFeatures();                   // 主动消息编排：去重 + 排队（投递走 sendPlayerAction）
    A.initSidecar();                    // 探测本地服务；离线则三功能保持禁用
    A.showStart();                      // 入口 = 开始页
    A.renderShelf();
    A.initStorageGuard().then(A.renderStoragePanel);   // 申请持久化 + 刷新存储面板
    A.remindBackupIfNeeded();                        // 7 天没备份就提醒一次
    A.maybeOpenConnectWizard();                      // 首次启动（还没接入过）自动弹接入向导
  }

  // 先进 boot（装载 IndexedDB / 把 localStorage 旧数据迁过来），再进界面。
  // boot 失败会自己退回 localStorage 模式：功能一样，只是容量仍是约 5MB —— 数据不会丢。
  (async () => {
    let info = null;
    try {
      info = await Store.boot();
    } catch (e) {
      console.warn('存储初始化失败：', e);
    }
    init();
    if (info && info.blocked) {
      // 「另一个标签页占着库」不是坏了：给出可操作的下一步，别让用户以为存储出问题
      toast('另一个标签页正在使用本地库（可能正在升级），这次先用原来的存储方式：关掉其它标签页后刷新，就能换回 IndexedDB；数据没丢。', true, true);
    } else if (info && info.error) {
      toast('本地存储升级未完成（IndexedDB 用不了），已退回原来的存储方式：数据没丢，但容量仍是约 5MB。', true, true);
    }
  })();
