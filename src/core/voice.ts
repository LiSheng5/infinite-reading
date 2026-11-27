/*
 * src/core/voice.ts —— 语音识别：把一段录音变成文字（OpenAI 兼容 /audio/transcriptions）
 *
 * 为什么单独一个文件：语音输入只是「录音 → 文字」这一段需要协议，其余（拿麦克风、录音、
 * 把文字塞进输入框、发出去）全是界面行为，属于 src/app/voice.js。协议部分留在这里，
 * 与 providers.ts 的对话 / 生图 / 生视频适配器同一层，界面层不拼 multipart。
 *
 * 三条口径：
 *   · **OpenAI 兼容优先**：Whisper 系接口（OpenAI / 硅基流动 / 阿里百炼 / 智谱 等）都认
 *     `POST {baseUrl}/audio/transcriptions` + `file` + `model` 这两个字段，返回值只有一个 `text`；
 *   · **失败要说人话**：不抛异常，统一返回 { ok, text, message }——界面层只需要把它贴进提示条，
 *     不需要认识 HTTP 状态码；
 *   · **不重试**：语音是一次性的输入，重试只会让人对着麦克风重复说话；失败了让他再说一遍更直接。
 */

  export interface VoiceCfg {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }

  export interface VoiceResult {
    ok: boolean;
    text: string;
    message: string;
  }

  // 语音转写通常几秒到十几秒；给 60 秒兜底，避免网络卡住时麦克风一直「正在识别」
  const TIMEOUT_MS = 60 * 1000;
  const MAX_DETAIL = 120;

  function trimBase(cfg: VoiceCfg | null | undefined): string {
    return String((cfg && cfg.baseUrl) || '').trim().replace(/\/+$/, '');
  }

  // 录音文件的后缀：MediaRecorder 在 Chrome / Edge 上是 webm，Safari 上是 mp4。
  // 服务商多按后缀猜容器，所以不能一律写 .webm。
  function extOf(mime: string): string {
    const m = String(mime || '').toLowerCase();
    if (m.indexOf('mp4') >= 0 || m.indexOf('aac') >= 0) return 'm4a';
    if (m.indexOf('ogg') >= 0) return 'ogg';
    if (m.indexOf('wav') >= 0) return 'wav';
    if (m.indexOf('mpeg') >= 0) return 'mp3';
    return 'webm';
  }

  function friendlyStatus(status: number, detail: string): string {
    const d = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, MAX_DETAIL);
    if (status === 401 || status === 403) return '密钥不被接受（HTTP ' + status + '）：检查语音识别那边的 API Key';
    if (status === 404) return '接口路径不对（HTTP 404）：地址一般填到 /v1 就够了，后面会自动接 /audio/transcriptions';
    if (status === 413) return '录音太大（HTTP 413）：说短一点，或换个支持大文件的识别服务';
    if (status === 429) return '被限流了（HTTP 429）：等几秒再说';
    if (status >= 500) return '服务端出错（HTTP ' + status + '）：稍后再试';
    return '识别失败（HTTP ' + status + '）' + (d ? '：' + d : '');
  }

  async function transcribe(cfg: VoiceCfg, blob: Blob, opts?: { lang?: string }): Promise<VoiceResult> {
    const base = trimBase(cfg);
    const model = String((cfg && cfg.model) || '').trim();
    if (!base) return { ok: false, text: '', message: '还没填语音识别接口地址（设置 → 语音输入）' };
    if (!model) return { ok: false, text: '', message: '还没填语音识别模型名（例如 whisper-1）' };
    if (!blob || !blob.size) return { ok: false, text: '', message: '这段录音是空的' };

    const url = base + '/audio/transcriptions';
    const fd = new FormData();
    fd.append('file', blob, 'voice.' + extOf(blob.type));
    fd.append('model', model);
    // language 只是提示（不是所有服务商都认）：给了能让中文识别更稳，给错了最多被忽略
    if (opts && opts.lang) fd.append('language', opts.lang);

    const headers: Record<string, string> = {};
    if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;

    const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, TIMEOUT_MS) : null;
    try {
      const res = await fetch(url, {
        method: 'POST', headers: headers, body: fd,
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()) || ''; } catch (_) { /* 读不到正文就只说状态码 */ }
        return { ok: false, text: '', message: friendlyStatus(res.status, detail) };
      }
      let data: any = null;
      // 回包不是 JSON（多数是地址填成了网页）：原因写进返回值，界面上那一句就是全部说明
      try { data = await res.json(); } catch (_) { return { ok: false, text: '', message: '接口返回的不是 JSON：确认地址填的是接口地址（不是网页）' }; }
      // OpenAI 风格：{ text }；个别服务商包一层 { data: { text } }
      const text = String((data && data.text) || (data && data.data && data.data.text) || '').trim();
      if (!text) return { ok: false, text: '', message: '识别结果是空的（可能没录到声音）' };
      return { ok: true, text: text, message: '' };
    } catch (e: any) {
      // 网络失败不抛给调用方：返回值里的 message 会被界面直接贴出来（用户可行动），
      // 同时 console.warn 留一份原因，方便归因是网络 / CORS 还是超时
      console.warn('[voice] 语音识别请求失败：', e);
      const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e.message || '')));
      if (aborted) return { ok: false, text: '', message: '识别超时（60 秒）：网络太慢或服务没响应' };
      return { ok: false, text: '', message: '连不上语音识别接口：' + ((e && e.message) ? String(e.message) : String(e)) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  export const Voice = { transcribe };
