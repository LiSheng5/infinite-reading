/*
 * src/app/composer.js —— 输入卡（发消息这一条）的应用层：发送 / 附件 / 模型胶囊 / 模型抽屉
 *
 * 输入卡在版式上收成一张圆角卡（正文 + 一排工具），行为仍按 id 绑定，与其余静态区一致：
 *   #player-input  正文（行为零改动：Enter 发送、做说的占位符仍由 syncKindSwitch 写）
 *   #btn-voice     语音输入 → src/app/voice.js（录音 / 识别 / 自动发送）
 *   #btn-pick-model 模型胶囊 → 底部抽屉（本文件）；显示当前生效模型名（resolveChatCfg 的唯一口径）
 *   #btn-attach     附件菜单（图片 / 文件）→ 本文件
 *   #btn-send       发送 / 忙碌时变「停止」（setSendButtonsBusy 只切 class，图标由 CSS 换）
 *
 * 三条口径：
 *   1. **附件只活在内存**：进内存即登记、发出去即清空、切故事也清空；存档 / 导出 / 分享里
 *      只留「附件叫什么名字」（log 条目的 attachments 只记 {kind,name}），图片本体与文件正文
 *      一律不进存档——存档保持纯文本，容量与迁移都不受影响；
 *   2. **图片给模型看**：发送时随这一句作为多模态内容下发（Context.attachToLastUser），
 *      需要支持看图的模型；不支持时服务商会在这一回合直接报错，正文重发即可；
 *   3. **模型选择只影响本对话**：写入 story.prefs.profileId（不透明引用 id）+ profileLabel
 *      （显示用），与「本对话设置」里的模型下拉是同一个字段，两条路不会打架。
 */
import { Prefs } from '../core/prefs.ts';
import { setAttachments, setSheetOpen } from '../screens/read/read.svelte.js';
import { A, saveAll, toast } from './core.js';

  const S = A.state;

  /* ================= 待发送附件 ================= */

  // 一次最多带几个：图片多了既贵又容易超服务商的单请求体积上限
  const MAX_ITEMS = 3;
  const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
  const MAX_FILE_BYTES = 2 * 1024 * 1024;
  const MAX_TEXT_CHARS = 40000;      // 读进正文的字数上限：再多就不像「附一段参考」，该走剧情文本导入
  const MAX_IMAGE_EDGE = 1280;       // 长边：够模型看清字，又不至于把请求撑到几十 MB
  const IMAGE_RE = /^image\/(png|jpeg|jpg|webp|gif|bmp)$/i;
  const TEXT_EXT_RE = /\.(txt|md|markdown|json|csv|tsv|log|yml|yaml|xml|html?)$/i;

  let tray = [];        // [{ id, kind:'image'|'file', name, dataUrl, text, thumb }]
  let seq = 0;
  let sheetOpen = false;   // 抽屉是否开着（Esc / 点遮罩要知道「这次按键有没有被吃掉」）

  function composerAttachments() {
    return tray.slice();
  }

  // 推给组件（附件条由 ReadScreen 渲染；这里只给数据，不拼 DOM）
  function pushTray() {
    setAttachments(tray.map(a => ({ id: a.id, kind: a.kind, name: a.name, thumb: a.thumb || '' })));
    const card = document.getElementById('composer-card');
    if (card) card.classList.toggle('has-attach', tray.length > 0);
  }

  function clearAttachments() {
    if (!tray.length) return;
    tray = [];
    pushTray();
  }

  function removeAttachment(id) {
    const next = tray.filter(a => a.id !== id);
    if (next.length === tray.length) return;
    tray = next;
    pushTray();
  }

  /* ================= 发送 ================= */

  // 读正文 + 附件 → 交给回合。返回是否真的发出去了（语音识别完也走这里）。
  // busy 期间不抢发送：按钮那时是「停止」，由 src/app/main.js 的 doSend 判。
  function submitInput() {
    if (S.busy || !S.story) return false;
    const inp = document.getElementById('player-input');
    if (!inp) return false;
    const text = String(inp.value || '').trim();
    const atts = tray.slice();
    if (!text && !atts.length) return false;
    // 只发附件也要有一句话：模型需要知道「这是他刚发来的东西，不是旁白」
    const payload = text || (atts.some(a => a.kind === 'image') ? '（看看这张图）' : '（看看这个文件）');
    inp.value = '';
    clearAttachments();
    A.sendPlayerAction(payload, false, atts.length ? {
      attachments: atts.map(a => ({ kind: a.kind, name: a.name, dataUrl: a.dataUrl || '', text: a.text || '' })),
    } : undefined);
    return true;
  }

  /* ================= 附件：读文件 ================= */

  // 读成 data URL：读不出来就返回空串（调用方给一句人话并跳过这个文件，不抛异常）
  function readAsDataUrl(file) {
    return new Promise(resolve => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => resolve('');
      fr.readAsDataURL(file);
    });
  }

  // 长边缩到 MAX_IMAGE_EDGE：手机原图动辄 4~8MB，直传既慢又常被服务商拒
  function shrinkImage(dataUrl) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const edge = Math.max(img.width || 0, img.height || 0);
        const scale = edge > MAX_IMAGE_EDGE ? MAX_IMAGE_EDGE / edge : 1;
        if (scale >= 1) { resolve(dataUrl); return; }
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.width * scale));
        cv.height = Math.max(1, Math.round(img.height * scale));
        const ctx = cv.getContext('2d');
        if (!ctx) { resolve(dataUrl); return; }
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        try { resolve(cv.toDataURL('image/jpeg', 0.85)); }
        catch (_) { resolve(dataUrl); }   // 跨域 / 编码失败：原样发，能发就行
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  function humanSize(n) {
    const v = +n || 0;
    if (v >= 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + 'MB';
    if (v >= 1024) return Math.round(v / 1024) + 'KB';
    return v + 'B';
  }

  // kind：'image' | 'file'（菜单两项各挑一种；扩展名不符就当场说明，不静默吞掉）
  async function addFiles(files, kind) {
    if (!S.story) { toast('先打开一个对话'); return; }
    const list = Array.from(files || []);
    if (!list.length) return;
    let added = 0;
    for (const f of list) {
      if (tray.length >= MAX_ITEMS) { toast('一次最多带 ' + MAX_ITEMS + ' 个附件，先发出去再带下一批'); break; }
      if (!f) continue;
      try {
        if (kind === 'image') {
          if (!IMAGE_RE.test(f.type || '')) { toast('「' + f.name + '」不是常见图片格式（png / jpg / webp / gif）', true); continue; }
          if (f.size > MAX_IMAGE_BYTES) { toast('「' + f.name + '」有 ' + humanSize(f.size) + '，超过 ' + humanSize(MAX_IMAGE_BYTES) + '，先压一下再发', true); continue; }
          const raw = await readAsDataUrl(f);
          if (!raw) { toast('「' + f.name + '」读不出来：文件可能损坏或没有读取权限', true); continue; }
          const dataUrl = await shrinkImage(raw);
          tray.push({ id: 'at' + (++seq), kind: 'image', name: f.name || '图片', dataUrl: dataUrl, thumb: dataUrl, text: '' });
          added++;
        } else {
          if (!TEXT_EXT_RE.test(f.name || '') && !/^text\//i.test(f.type || '')) {
            toast('「' + f.name + '」不是文本文件：这一版只读 txt / md / json / csv 这类能变成文字的文件', true);
            continue;
          }
          if (f.size > MAX_FILE_BYTES) { toast('「' + f.name + '」有 ' + humanSize(f.size) + '，超过 ' + humanSize(MAX_FILE_BYTES) + '，先截一段再发', true); continue; }
          let text = await f.text();      // 浏览器原生读文本（解码失败会抛，由下面的 catch 说明原因）
          if (text.length > MAX_TEXT_CHARS) {
            text = text.slice(0, MAX_TEXT_CHARS);
            toast('文件太长，只带了前 ' + MAX_TEXT_CHARS + ' 个字', false, true);
          }
          if (!text.trim()) { toast('「' + f.name + '」是空的', true); continue; }
          tray.push({ id: 'at' + (++seq), kind: 'file', name: f.name || '文件', dataUrl: '', thumb: '', text: text });
          added++;
        }
      } catch (e) {
        toast('「' + (f.name || '文件') + '」读不出来：' + ((e && e.message) || String(e)), true);
      }
    }
    if (added) {
      pushTray();
      toast('已带上 ' + added + ' 个附件：发出去之后就不再保留（存档里只留文件名）', false, true);
    }
  }

  // 隐藏的文件选择框：点菜单项时才建，选完即清空（同一个 input 可以反复选同一个文件）
  let imgInput = null;
  let fileInput = null;

  function ensureInput(kind) {
    const make = (accept) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = accept;
      input.style.display = 'none';
      input.addEventListener('change', () => {
        // 先把 FileList 抄成数组再清空：input.files 是活的，value = '' 会把它一起清掉
        const files = Array.from(input.files || []);
        input.value = '';
        addFiles(files, kind);
      });
      document.body.appendChild(input);
      return input;
    };
    if (kind === 'image') { if (!imgInput) imgInput = make('image/*'); return imgInput; }
    if (!fileInput) fileInput = make('.txt,.md,.markdown,.json,.csv,.tsv,.log,.yml,.yaml,.xml,.html,text/*');
    return fileInput;
  }

  /* ================= 模型胶囊 + 底部抽屉 ================= */

  // 胶囊上写的名字：一律走 resolveChatCfg（本对话 profile → 模型库 → 默认主模型），
  // 与真正发请求用的是同一个配置，界面上不会出现「显示 A、实际用 B」。
  function refreshModelChip() {
    const nameEl = document.getElementById('model-chip-name');
    const chip = document.getElementById('btn-pick-model');
    const resolved = Prefs.resolveChatCfg(S.settings, S.story);
    const model = resolved.cfg.model || '';
    if (nameEl) nameEl.textContent = model || '还没填模型';
    if (chip) {
      chip.title = model
        ? '当前模型：' + model + '（' + (resolved.cfg.name || '默认主模型') + '）· 点一下换'
        : '还没填模型：点一下选，或去设置里填一个';
      chip.classList.toggle('is-missing', !model);
    }
  }

  function badgeOf(p) {
    const s = String((p && (p.name || p.model || p.provider)) || '?').trim();
    return s ? s.slice(0, 1).toUpperCase() : '?';
  }

  // 抽屉内容：默认主模型 + 模型库；当前对话的 profileId 找不到时补一行说明而不是消失
  function modelSheetView() {
    const chat = S.settings.chat || {};
    const items = [{ id: 'default', name: '默认主模型', sub: chat.model || '还没填模型名', badge: '默' }];
    (S.settings.profiles || []).forEach(p => {
      items.push({ id: p.id, name: p.name || '（未命名）', sub: p.model || '（没填模型名）', badge: badgeOf(p) });
    });
    const cur = (S.story && S.story.prefs && S.story.prefs.profileId) || '';
    const info = Prefs.effectiveInfo(S.settings, S.story, 'profileId');
    let note = '切换只影响这个对话，从下一条消息起生效。';
    if (info.missing && cur) {
      items.push({ id: cur, name: '（原对话用的模型已不在本机）', sub: '实际按默认主模型走', badge: '?' });
      note = '原对话用的模型在本机找不到了，现在实际用的是默认主模型：选一个替身，或去设置里把它加回来。';
    } else if (items.length === 1) {
      note = '模型库里还没有别的模型：去设置里加一条，就能在这里一键切换。';
    }
    return { current: cur || 'default', items: items, note: note };
  }

  function openModelSheet() {
    if (!S.story || sheetOpen) return;
    sheetOpen = true;
    setSheetOpen(true);
  }

  // Esc / 点遮罩 / 选完都走这里；返回是否真的关掉（main.js 的全局按键据此决定要不要继续处理）
  function closeModelSheet() {
    if (!sheetOpen) return false;
    sheetOpen = false;
    setSheetOpen(false);
    return true;
  }

  // 选中一个模型：只写 prefs 的两个字段（引用 id + 显示用标签），随后存档 + 刷新胶囊
  function pickStoryModel(id) {
    const st = S.story;
    if (!st) return;
    st.prefs = st.prefs || {};
    const next = (!id || id === 'default') ? '' : String(id);
    const prev = st.prefs.profileId || '';
    if (next) {
      st.prefs.profileId = next;
      st.prefs.profileLabel = Prefs.profileLabel(S.settings, next);
    } else {
      delete st.prefs.profileId;
      delete st.prefs.profileLabel;
    }
    closeModelSheet();
    saveAll();
    refreshModelChip();
    if (A.renderStoryPrefs) A.renderStoryPrefs();   // 本对话设置面板开着时同步那一行
    if (prev !== next) {
      const cfg = Prefs.resolveChatCfg(S.settings, st).cfg;
      toast('已切换到 ' + (cfg.model || cfg.name || '默认主模型') + '，从下一条消息起生效');
    }
  }

  // 抽屉右上角的齿轮：关抽屉 → 打开全局设置 → 跳到「模型」组里的模型库块
  function openModelLibrary() {
    closeModelSheet();
    A.openSettings();
    A.initSettingsNav();
    A.gotoSettingsBlock('g-models', '#fs-profiles');
  }

  /* ================= 绑定 ================= */

  let bound = false;
  function bindComposer() {
    if (bound) return;
    bound = true;
    const $ = A.$;
    const attachBtn = $('#btn-attach');
    const attachMenu = $('#attach-menu');
    if (attachBtn && attachMenu) {
      attachBtn.onclick = (e) => { e.stopPropagation(); A.toggleMenu(attachBtn, attachMenu); };
    }
    const imgBtn = $('#btn-attach-image');
    if (imgBtn) imgBtn.onclick = () => { A.closeMenus(); ensureInput('image').click(); };
    const fileBtn = $('#btn-attach-file');
    if (fileBtn) fileBtn.onclick = () => { A.closeMenus(); ensureInput('file').click(); };
    const pickBtn = $('#btn-pick-model');
    if (pickBtn) pickBtn.onclick = (e) => { e.stopPropagation(); openModelSheet(); };

    // 粘一张截图进来就当图发（输入框本身不接图片，粘进去只会变成空白，所以拦下来收成附件）
    const inp = $('#player-input');
    if (inp) {
      inp.addEventListener('paste', (e) => {
        const all = (e.clipboardData && e.clipboardData.files) || [];
        const imgs = Array.from(all).filter(f => /^image\//i.test(f.type || ''));
        if (!imgs.length) return;
        e.preventDefault();
        addFiles(imgs, 'image');
      });
    }
    // 把文件拖到卡上 = 附件（图片走图片那条，其余当文本文件读）
    const card = $('#composer-card');
    if (card) {
      card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drop'); });
      card.addEventListener('dragleave', () => card.classList.remove('drop'));
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        card.classList.remove('drop');
        const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
        if (!files.length) return;
        const imgs = files.filter(f => /^image\//i.test(f.type || ''));
        const others = files.filter(f => !/^image\//i.test(f.type || ''));
        if (imgs.length) addFiles(imgs, 'image');
        if (others.length) addFiles(others, 'file');
      });
    }
    // 发出去就清空：切故事 / 换分支时残留的附件不该跟着走
    refreshModelChip();
  }

  A.reg({
    bindComposer, submitInput, composerAttachments, removeAttachment, clearAttachments,
    refreshModelChip, modelSheetView, openModelSheet, closeModelSheet, pickStoryModel, openModelLibrary,
  });
