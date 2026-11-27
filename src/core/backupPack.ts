/*
 * src/core/backupPack.ts —— 全量备份的打包 / 解析纯逻辑（自 src/app/backup.js 抽出）
 *
 * 只搬数据变换，不碰界面（按钮态 / toast / 弹窗留在 src/app/backup.js，那里经 BackupPack 调用本模块）。
 * settings / 用户画像 / 故事列表由调用方传参；版本戳读 src/core/version.ts 的 APP_VERSION（构建期注入，
 * tools/sync-version.mjs 只负责同步 package.json 与 README 的版本号）。
 *
 * 依赖：tree（clone）/ store / zip 都是静态 import——模块图是 DAG，不存在循环。
 */
import { clone, Tree } from './tree.ts';
import { Store } from './store.ts';
import { Zip } from './zip.ts';
import { APP_VERSION } from './version.ts';

/* 「带原图备份」= 一个 zip 里放两样东西：
 *   ir-backup.json      与普通备份完全同款（schema 2 只多一份 images 清单）
 *   images/0001.png …   原图按二进制原样存放
 * 为什么不把原图 base64 塞进 JSON：大图转 base64 体积涨约 1/3，还会在内存里堆成巨型字符串；
 * zip 装的是原始字节，体积最省，导出 / 导入都不容易把内存打爆。代价是 .zip 不能直接肉眼查看。 */
const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg',
};

// 带 apiKey 的模型配置（含语音识别）：导出剥 Key、导入补回本机 Key 都按这份清单走。
// 新增一组带 Key 的配置就补进这里——漏一组 = 备份包里躺着一把明文 Key。
const KEY_ROLES = ['chat', 'painter', 'scribe', 'draft', 'image', 'video', 'voice'];

// 导出包：默认剥掉 API Key（备份文件常被放进网盘，带 Key 等于把钱包一起备份）
// 模型库 profiles[] 同样走这把刀（默认不带 Key 的语义不变，只是覆盖新增的 profiles）
// sidecar.token 是本机服务的连接凭据，不随备份走——它与 API Key 不同，
// 换设备还原没有意义，分享备份却等于把本机服务的钥匙一起发出去，因此无条件剥掉（含「带上 API Key」模式）。
function buildBackupPack(settings: any, userProfile: any[], stories: any[], stripKeys: boolean) {
  const s = clone(settings);
  if (s.sidecar && typeof s.sidecar === 'object') s.sidecar.token = '';
  if (stripKeys) {
    KEY_ROLES.forEach(k => { if (s[k]) s[k].apiKey = ''; });
    if (Array.isArray(s.profiles)) s.profiles.forEach((p: any) => { if (p) p.apiKey = ''; });
  }
  return {
    format: 'ir-backup', schema: 1, app: '无限阅读 v' + APP_VERSION,   // 构建注入
    exportedAt: Date.now(),
    settings: s,
    userProfile: userProfile,
    stories: stories,
  };
}

/* 原图读取的并发上限。
 * 读原图是异步 I/O（IndexedDB），串行等于把 N 次往返排成一队；4 路并发在这类「多读一写」的
 * 导出里提速明显，又不会把连接 / 内存打满（每路只持有一张图的 Blob，字节仍随 Zip.build 逐张过）。
 * 顺序不受影响：mapLimit 的返回值按入参下标归位，manifest 编号与串行时逐字一致。 */
const ZIP_IMAGE_CONCURRENCY = 4;

// 带并发上限的 map：结果顺序 = 入参顺序（不因完成先后乱序）。
// 某一路抛错时整批按失败返回（其余在途读取自行收尾，不做强制取消）；调用方（doBackupAll）
// 只会 toast「打包失败：原因」，按钮随即还原，产不出半份清单文件。
async function mapLimit(list: any[], limit: number, fn: (item: any, index: number) => Promise<any>) {
  const out: any[] = new Array(list.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= list.length) return;
      out[i] = await fn(list[i], i);
    }
  };
  const n = Math.max(1, Math.min(limit, list.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

async function buildBackupZip(pack: any, onProgress?: (done: number, total: number, bytes: number) => void) {
  // 只打包「还有故事引用着」的原图：孤儿图（引用已被删）本来就要靠「清理孤儿原图」清掉，不进备份。
  // 视频本体不进备份（体积），只留封面——封面在 scene / log 的 thumb 里随 json 走。
  const ids: any[] = Array.from(Store.knownImageIds()).filter((id: any) => !/^vid:/.test(String(id)));
  const total = ids.length;
  let done = 0;
  let bytes = 0;
  // 并发读取，进度按完成先后报（done / bytes 都只增不减）；空图 / 视频占位照旧不进清单
  const loaded = await mapLimit(ids, ZIP_IMAGE_CONCURRENCY, async (id: any) => {
    const blob = await Store.getImage(id);
    done++;
    if (blob && blob.size) bytes += blob.size;
    if (onProgress) onProgress(done, total, bytes);
    return { id: id, blob: blob };
  });
  const files: any[] = [];
  const manifest: any[] = [];
  for (const item of loaded) {
    const blob = item.blob;
    if (!blob || !blob.size) continue;
    const path = 'images/' + String(manifest.length + 1).padStart(4, '0') + '.' + (IMAGE_EXT[blob.type] || 'bin');
    files.push({ name: path, data: blob });
    manifest.push({ id: item.id, path: path, type: blob.type || 'application/octet-stream', size: blob.size });
  }
  const body = Object.assign({}, pack, { schema: 2, images: manifest });
  files.unshift({ name: 'ir-backup.json', data: JSON.stringify(body, null, 1) });
  return { blob: await Zip.build(files), count: manifest.length, bytes: bytes };
}

/* 导入备份时的凭证合并。
 * 备份默认不带 API Key（见 buildBackupPack），导入时不能因此把本机现有的 Key 冲成空；
 * 而 settings.sidecar.token 是**本机**侧车的连接凭据：包里的值属于导出那台机器，
 * 照收只会让连接 401，所以一律沿用本机现有值（本机没配就留空，由用户自己填）。 */
function restoreSecrets(prevSettings: any, incoming: any) {
  const prev = (prevSettings && typeof prevSettings === 'object') ? prevSettings : {};
  const next = incoming;
  if (!next || typeof next !== 'object') return next;
  KEY_ROLES.forEach(k => {
    if (next[k] && !next[k].apiKey && prev[k] && prev[k].apiKey) next[k].apiKey = prev[k].apiKey;
  });
  if (next.sidecar && typeof next.sidecar === 'object') {
    next.sidecar.token = (prev.sidecar && prev.sidecar.token) || '';
  }
  return next;
}

// 备份正文的数据校验：过滤有效 story / 图片清单，算出 zip 里缺失的图片数（纯数据，不碰界面）
function parseBackup(obj: any, zipEntries: Map<string, any> | null) {
  const stories = (Array.isArray(obj.stories) ? obj.stories : []).filter((s: any) => s && s.id);
  // 带原图的备份：清单在正文里，图片本体在同包的 images/*（见 buildBackupZip）
  const manifest = Array.isArray(obj.images) ? obj.images.filter((x: any) => x && x.id && x.path) : [];
  const pending = zipEntries ? manifest.filter((x: any) => zipEntries.has(x.path)) : [];
  const missing = manifest.length - pending.length;
  return { stories: stories, manifest: manifest, pending: pending, missing: missing };
}

// 从一个 zip 里找备份正文：优先根目录，也接受「被塞进一层文件夹」的情况
function pickBackupJson(entries: Map<string, any>) {
  if (entries.has('ir-backup.json')) return entries.get('ir-backup.json');
  let best: any = null;
  for (const [name, blob] of entries) {
    if (!/(^|\/)ir-backup\.json$/i.test(name)) continue;
    if (!best || name.length < best.name.length) best = { name: name, blob: blob };
  }
  return best ? best.blob : null;
}

/* .irstory.json 完整档案 → story（自 src/app/backup.js 的 applyImport 数据段抽出，
 * 函数体与迁移前逐字一致；界面侧（showShelf / 换键异步段）留在 src/app/backup.js）。
 * 产物：newStory 形状 + 包字段回填 + scenes 重建 + prefs 清洗 + tree 透传并 ensure。 */
function storyFromPack(obj: any) {
  const st = Store.newStory({
    title: (obj.title || '导入的故事') + '（导入）',
    premise: obj.premise || '',
    // 旧包里的 'rp'（原「扮演」）读成 'chat'；其余字段（含 characterCard）原样回填
    mode: Store.normalizeMode(obj.mode || 'choice'),
    styleTone: obj.styleTone || '',
    world: obj.world || {},
    styleCard: obj.styleCard || null,
    rollingStyle: obj.rollingStyle || null,
    characterCard: obj.characterCard || null,
    userProfile: obj.userProfile || [],
    painterThread: obj.painterThread || [],
  });
  st.log = Array.isArray(obj.log) ? obj.log : [];
  st.messages = Array.isArray(obj.messages) ? obj.messages : [];
  st.summaries = Array.isArray(obj.summaries) ? obj.summaries : [];
  st.turn = obj.turn || 0;
  st.lastSceneSummary = obj.lastSceneSummary || '';
  st.scenes = (obj.images || []).map((im: any, i: number) => ({
    id: im.id || ('sc-imp' + i), alt: im.alt || '', prompt: im.prompt || '', promptRaw: im.promptRaw || '',
    aspect: im.aspect || '', width: im.width || 0, height: im.height || 0,
    // 视频条目：只随包带封面（videoOmitted），本体没导出——导入后显示「视频未随备份导出」
    kind: im.kind || undefined, videoOmitted: im.videoOmitted || undefined,
    mode: im.mode || undefined, duration: im.duration || undefined,
    // 导入档案不可信：thumb 白名单只放行 data:/blob:，坏数据不进存储
    thumb: Store.safeThumb(im.thumb), src: im.src || null, ts: Date.now(),
  }));
  st.lastBg = st.scenes.length ? st.scenes[st.scenes.length - 1].id : null;
  // 本对话偏好随包导入（只有 profileId + 显示用标签；凭证在导出侧已剥）。
  // 本机没有该 profile 时 resolveChatCfg 自动回退默认，本对话设置面板会提示。
  if (obj.prefs && typeof obj.prefs === 'object') st.prefs = Store.sanitizePrefsSafe(obj.prefs);
  st.tree = obj.tree ? clone(obj.tree) : null;   // full 包带的分支树
  Tree.ensure(st);                               // 导入后建 / 校验树（无树旧包 → 线性链）
  return st;
}

const BackupPack = {
  buildBackupPack,
  buildBackupZip,
  parseBackup,
  pickBackupJson,
  storyFromPack,
  restoreSecrets,
};

export { BackupPack };
