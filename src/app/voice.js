/*
 * src/app/voice.js —— 语音输入（麦克风按钮 #btn-voice）：点一下开始说，说完再点一下发出去
 *
 * 两条识别路线，按「有没有配语音识别接口」自动选，不用用户选：
 *   1. 设置 →「语音输入」填了接口地址（OpenAI 兼容 /audio/transcriptions）→ 本地录音
 *      （MediaRecorder）录一段，停下来整段上传转写（src/core/voice.ts）。识别质量稳定，
 *      中文标点也更像话，代价是要配一次接口；
 *   2. 没填 → 用浏览器自带识别（Chrome / Edge 的 SpeechRecognition）：边听边出字，
 *      零配置，但走的是浏览器厂商的识别服务，国内网络经常连不上。
 * 两条都没有（比如 Firefox / 关掉了识别）→ 直接说清楚缺什么，并把改法指到设置那一块。
 *
 * 交互：说话时正文框里就能看到字（浏览器路线逐字出；接口路线先显示「正在听」，
 * 停下才出全文），结束后自动发送——「点一下就能发语音」说的就是这一步。
 * 出错一律停干净：麦克风轨道释放、计时清掉、按钮复原，不留下「一直亮着」的状态。
 */
import { Voice } from '../core/voice.ts';
import { A, toast } from './core.js';

  const S = A.state;

  const MAX_RECORD_MS = 60 * 1000;   // 接口路线最长录 60 秒：再长就该分段说，也免得请求超时
  const LANG = 'zh-CN';

  // 一次只允许一段录音：phase = idle | rec | busy（busy = 正在转写，按钮先别抢）
  let phase = 'idle';
  let rec = null;          // MediaRecorder
  let stream = null;       // 麦克风轨道（必须手动停，否则浏览器标签页上的红点不灭）
  let chunks = [];
  let sr = null;           // SpeechRecognition
  let timer = 0;           // 录音计时（同时用于更新秒数）
  let tick = 0;            // 每秒刷新一次状态文字
  let startedAt = 0;
  let lastErr = '';
  let typed = '';          // 这一路语音写进输入框的文字（取消时只清自己写的，不动用户原有草稿）

  function voiceCfg() {
    const v = (S.settings && S.settings.voice) || {};
    return { baseUrl: v.baseUrl || '', apiKey: v.apiKey || '', model: v.model || '' };
  }

  // 配了地址 + 模型名 = 走接口；否则退浏览器识别
  function endpointReady() {
    const c = voiceCfg();
    return !!(String(c.baseUrl).trim() && String(c.model).trim());
  }

  function browserSR() {
    if (typeof window === 'undefined') return null;
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  /* ---------------- 状态显示 ---------------- */

  function setUI(on, text) {
    const card = document.getElementById('composer-card');
    const btn = document.getElementById('btn-voice');
    const strip = document.getElementById('voice-status');
    const txt = document.getElementById('voice-status-text');
    const busy = on && phase === 'busy';
    if (card) {
      card.classList.toggle('is-recording', on && !busy);
      card.classList.toggle('is-digesting', busy);
    }
    if (btn) {
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.title = on
        ? (busy ? '正在把语音变成文字……' : '再点一下：结束并发送')
        : A.UI_COPY.voiceTitle;   // 与 ReadScreen 的初始 title 同一句（core.js 文案表）
    }
    if (strip) strip.classList.toggle('hidden', !on);
    if (txt) txt.textContent = text || '';
  }

  function seconds() {
    return Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  }

  function startTimer(prefix) {
    startedAt = Date.now();
    setUI(true, prefix + ' 0″');
    clearInterval(tick);
    tick = setInterval(() => {
      if (phase !== 'rec') return;
      setUI(true, prefix + ' ' + seconds() + '″ · 再点一下发出去');
    }, 500);
    clearTimeout(timer);
    timer = setTimeout(() => { if (phase === 'rec') stopVoice(true); }, MAX_RECORD_MS);
  }

  function clearTimers() {
    clearInterval(tick);
    clearTimeout(timer);
    tick = 0;
    timer = 0;
  }

  function releaseMic() {
    if (stream) {
      stream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
      stream = null;
    }
  }

  function micErrorText(e) {
    const name = (e && e.name) || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') return '麦克风权限被拒绝了：在地址栏左边的图标里允许麦克风';
    if (name === 'NotFoundError' || name === 'OverconstrainedError') return '没找到麦克风设备';
    if (name === 'NotReadableError') return '麦克风被别的程序占着（会议 / 录音软件），关掉再用';
    return (e && e.message) ? e.message : String(e);
  }

  /* ---------------- 对外：一个按钮两种状态 ---------------- */

  function toggleVoice() {
    if (phase === 'rec') { stopVoice(true); return; }
    if (phase === 'busy') { toast('上一段还在识别，稍等一下'); return; }
    if (S.busy) { toast('正在生成中，等这一步结束再说话'); return; }
    if (!S.story) { toast('先打开一个对话'); return; }
    startVoice();
  }

  async function startVoice() {
    if (endpointReady()) return startRecording();
    const SR = browserSR();
    if (SR) return startBrowserRecognition(SR);
    toast('还没有可用的语音识别：去设置 →「语音输入」填一个接口地址（OpenAI 兼容 /audio/transcriptions），或换 Chrome / Edge 用浏览器自带识别', true, true);
  }

  // 取消（Esc / 切故事）：什么都不发，麦克风立刻释放
  function cancelVoice(silent) {
    if (phase !== 'rec') return false;
    phase = 'idle';                 // 先落状态：后面 onend / onstop 的回调据此直接返回
    if (sr) { try { sr.abort(); } catch (_) {} sr = null; }
    if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch (_) {} }
    rec = null;
    chunks = [];
    releaseMic();
    clearTimers();
    setUI(false, '');
    const inp = document.getElementById('player-input');
    if (inp && typed && inp.value === typed) inp.value = '';
    typed = '';
    if (!silent) toast('已取消这段语音');
    return true;
  }

  /* ---------------- 路线一：录音 + 接口转写 ---------------- */

  async function startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('这个环境打不开麦克风：用 https 或 localhost 打开页面再试', true);
      return;
    }
    if (typeof window.MediaRecorder === 'undefined') {
      toast('这个浏览器不支持录音（MediaRecorder）：换 Chrome / Edge，或在设置里改用浏览器识别', true);
      return;
    }
    let s;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      toast('拿不到麦克风：' + micErrorText(e), true, true);
      return;
    }
    stream = s;
    chunks = [];
    try {
      rec = new MediaRecorder(s);
    } catch (e) {
      releaseMic();
      toast('录音起不来：' + ((e && e.message) || String(e)), true);
      return;
    }
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => { onRecordStop(); };
    try { rec.start(); }
    catch (e) {
      releaseMic();
      rec = null;
      toast('录音起不来：' + ((e && e.message) || String(e)), true);
      return;
    }
    phase = 'rec';
    startTimer('正在听……');
  }

  function stopVoice(send) {
    if (phase !== 'rec') return false;
    if (send === false) return cancelVoice();
    clearTimers();
    if (sr) {
      // 浏览器路线：stop() 会走 onend，那里收尾并发送
      try { sr.stop(); } catch (_) { finishBrowser(); }
      return true;
    }
    if (rec && rec.state !== 'inactive') {
      phase = 'busy';
      setUI(true, '正在把语音变成文字……');
      try { rec.stop(); } catch (_) { onRecordStop(); }
      return true;
    }
    phase = 'idle';
    setUI(false, '');
    return true;
  }

  async function onRecordStop() {
    if (phase !== 'busy') { releaseMic(); chunks = []; rec = null; return; }   // 取消过来的：不上传
    const type = (rec && rec.mimeType) || (chunks[0] && chunks[0].type) || 'audio/webm';
    const blob = new Blob(chunks, { type: type });
    rec = null;
    chunks = [];
    releaseMic();
    if (!blob.size) {
      phase = 'idle';
      setUI(false, '');
      toast('没录到声音：检查一下麦克风', true);
      return;
    }
    const r = await Voice.transcribe(voiceCfg(), blob, { lang: LANG });
    phase = 'idle';
    setUI(false, '');
    if (!r.ok) { toast('语音识别没成：' + r.message, true, true); return; }
    deliver(r.text);
  }

  /* ---------------- 路线二：浏览器自带识别 ---------------- */

  function startBrowserRecognition(SR) {
    let inst;
    try { inst = new SR(); }
    catch (e) { toast('浏览器识别起不来：' + ((e && e.message) || String(e)), true); return; }
    sr = inst;
    lastErr = '';
    let finalText = '';
    inst.lang = LANG;
    inst.interimResults = true;   // 边说边出字：让人知道「听见了」
    inst.continuous = false;
    inst.maxAlternatives = 1;
    const inp = document.getElementById('player-input');

    inst.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const piece = (r && r[0] && r[0].transcript) || '';
        if (r && r.isFinal) finalText += piece;
        else interim += piece;
      }
      const shown = (finalText + interim).trim();
      if (inp) inp.value = shown;
      typed = shown;
      if (shown) setUI(true, '正在听…… 说完再点一下麦克风');
    };
    inst.onerror = (e) => {
      const code = (e && e.error) || '';
      lastErr = code;
      if (code === 'no-speech') return;            // 没听到声音：onend 会给一句人话
      if (code === 'aborted') return;              // 自己停的，不算错
      if (code === 'not-allowed' || code === 'service-not-allowed') toast('麦克风权限被拒绝了：在地址栏左边的图标里允许麦克风', true, true);
      else if (code === 'network') toast('浏览器识别连不上服务（国内网络常见）：去设置 →「语音输入」填一个接口地址更稳', true, true);
      else toast('浏览器识别出错：' + code, true);
    };
    inst.onend = () => {
      sr = null;
      clearTimers();
      if (phase !== 'rec') return;   // 已经 cancelVoice 过
      phase = 'idle';
      setUI(false, '');
      finishBrowser(finalText, inp);
    };
    try { inst.start(); }
    catch (e) {
      sr = null;
      toast('浏览器识别起不来：' + ((e && e.message) || String(e)), true, true);
      return;
    }
    phase = 'rec';
    startTimer('正在听……');
  }

  // 浏览器路线的收尾：有字就发，没字就说清楚为什么
  function finishBrowser(finalText, inp) {
    const text = String(finalText || (inp && inp.value) || '').trim();
    if (!text) {
      if (lastErr === 'no-speech') toast('没听到声音：靠近一点，或检查麦克风', true);
      else if (!lastErr) toast('没听清：再说一遍试试', true);
      return;
    }
    deliver(text);
  }

  /* ---------------- 落地：写进输入框 → 自动发出去 ---------------- */

  function deliver(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    const inp = document.getElementById('player-input');
    // 输入框里原本就有草稿（不是这段语音边听边写进去的那些字）→ 接在后面，别把人打字的内容冲掉
    const cur = inp ? String(inp.value || '').trim() : '';
    const draft = (cur && cur !== typed) ? cur : '';
    if (inp) inp.value = draft ? (draft + ' ' + clean) : clean;
    typed = inp ? inp.value : clean;
    // 发送统一走 composer 的 submitInput（附件 / 忙碌判定 / 清空输入框都在那里）
    if (!A.submitInput()) {
      toast('语音已经写进输入框：检查一下再发', false, true);
      if (inp) inp.focus();
    }
  }

  /* ---------------- 绑定 ---------------- */

  let bound = false;
  function bindVoice() {
    if (bound) return;
    bound = true;
    const btn = A.$('#btn-voice');
    if (btn) btn.onclick = (e) => { e.stopPropagation(); toggleVoice(); };
  }

  A.reg({ bindVoice, toggleVoice, cancelVoice });
