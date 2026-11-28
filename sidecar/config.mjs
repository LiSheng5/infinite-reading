/*
 * 无限阅读 · 本地旁路服务（sidecar）· 配置层
 *
 * 为什么单独一层：白名单 / 额度 / 每日上限 / 免打扰时段 / token 这类**安全项**
 * 只存在这里（sidecar/data/config.json），是整个应用里它们唯一的真源。
 * 前端设置页只是它的「编辑界面」（经 HTTP API 读写），前端本地不保存这些值，
 * 模型更没有任何写入通道（见 ARCHITECTURE.md / CONTRIBUTING.md）。
 * 这与 SillyTavern（config.yaml + secrets.json）、Open WebUI（环境变量 + Admin Panel）、
 * LibreChat（.env > librechat.yaml > 面板）三家做法一致：安全项真源在服务端。
 *
 * 零依赖：只用 node:fs / node:path / node:crypto。
 * 保守默认：三功能全关、额度 0、白名单空 —— 用户手动开启并填好额度才可能生效。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { num } from './util.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/* 测试 / 多实例场景可用环境变量把数据目录与端口挪开，默认仍是 sidecar/data + 4319 */
function envPort() {
  const n = Math.floor(Number(process.env.IR_SIDECAR_PORT));
  return (Number.isFinite(n) && n > 0 && n < 65536) ? n : 0;
}

export const DATA_DIR = process.env.IR_SIDECAR_DATA_DIR
  ? path.resolve(process.env.IR_SIDECAR_DATA_DIR)
  : path.join(HERE, 'data');
export const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
export const DB_PATH = path.join(DATA_DIR, 'ir-sidecar.db');
export const LOCK_PATH = path.join(DATA_DIR, '.lock');
export const DEFAULT_PORT = envPort() || 4319;

// 归一化用的枚举口径：只在本模块内被 enumOf 引用，没有外部消费方，不导出
const MISSED_POLICIES = ['SKIP', 'RUN_ONCE', 'RUN_ALL'];
const EMAIL_PROVIDERS = ['mock', 'resend'];
const PAYMENT_PROVIDERS = ['mock', 'manual-order'];

/* ---------------- 归一化小工具（把任何脏输入夹回安全范围） ---------------- */

function strArray(v, max) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const it of v.slice(0, max || 500)) {
    const s = String(it == null ? '' : it).trim();
    if (s) out.push(s.slice(0, 200));
  }
  return out;
}
function hhmm(v) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : null;
}
function quietHours(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const it of v.slice(0, 24)) {
    const start = hhmm(it && it.start);
    const end = hhmm(it && it.end);
    if (start && end) out.push({ start, end });
  }
  return out;
}
function enumOf(v, allowed, fallback) {
  return allowed.indexOf(String(v)) >= 0 ? String(v) : fallback;
}
function boolOf(v, fallback) {
  if (v === undefined || v === null) return fallback;
  return !!v;
}

/* ---------------- 字段表 ----------------
 * 一处声明、三个方向消费：默认值（def）、归一化（coerce）、给前端的只读视图（pub）。
 * 此前同一份字段清单在「读配置 / 写配置 / 只读视图」里各列一遍，加一个字段得记得改三处，
 * 漏掉一处就静默丢值或静默不脱敏。分区只允许 email / schedule / payment（与 applyEditablePatch 同口径）。 */
const FIELDS = [
  // 邮件通知：默认关、provider 走枚举、白名单空、额度 0
  { path: 'email.enabled', kind: 'bool', def: false },
  { path: 'email.provider', kind: 'enum', def: 'mock', allowed: EMAIL_PROVIDERS },
  { path: 'email.allowlist', kind: 'strArray' },
  { path: 'email.dailyLimit', kind: 'num' },
  { path: 'email.from', kind: 'text', max: 200 },
  { path: 'email.resendApiKey', kind: 'secret', max: 400, pub: 'hasResendApiKey' },
  // 定时：默认关且暂停（没开就是暂停），免打扰时段空，每日上限 0
  { path: 'schedule.enabled', kind: 'bool', def: false },
  { path: 'schedule.paused', kind: 'bool', def: true },
  { path: 'schedule.quietHours', kind: 'quietHours' },
  { path: 'schedule.dailyCap', kind: 'num' },
  { path: 'schedule.missedPolicy', kind: 'enum', def: 'SKIP', allowed: MISSED_POLICIES },
  // 支付：默认关、额度全 0 —— 额度 0 即不生效，必须用户手动填过才可能放行
  { path: 'payment.enabled', kind: 'bool', def: false },
  { path: 'payment.provider', kind: 'enum', def: 'mock', allowed: PAYMENT_PROVIDERS },
  { path: 'payment.currency', kind: 'currency' },
  { path: 'payment.perTx', kind: 'num' },
  { path: 'payment.daily', kind: 'num' },
  { path: 'payment.monthly', kind: 'num' },
  { path: 'payment.autoApprove', kind: 'num' },
  { path: 'payment.cooldownMin', kind: 'num' },
  { path: 'payment.merchantAllowlist', kind: 'strArray' },
  { path: 'payment.merchantBlocklist', kind: 'strArray' },
  { path: 'payment.categoryAllowlist', kind: 'strArray' },
  { path: 'payment.categoryBlocklist', kind: 'strArray' },
  { path: 'payment.budgets', kind: 'budgets' },
];

/* 每种字段类型的三个动作：给默认值（def）/ 把脏输入夹回安全范围（coerce）/ 给前端的形态（pub）。
 * pub 多数原样给（数字 / 布尔 / 枚举 / 短文本都不怕外泄），数组与表给副本，密钥只给布尔。 */
const SAME = v => v;

const KINDS = {
  bool:       { def: f => !!f.def, coerce: (v, f) => boolOf(v, !!f.def), pub: SAME },
  num:        { def: () => 0, coerce: v => num(v), pub: SAME },
  text:       { def: () => '', coerce: (v, f) => String(v || '').trim().slice(0, f.max || 200), pub: SAME },
  secret:     { def: () => '', coerce: (v, f) => String(v || '').trim().slice(0, f.max || 400), pub: v => !!v },
  enum:       { def: f => f.def, coerce: (v, f) => enumOf(v, f.allowed, f.def), pub: SAME },
  strArray:   { def: () => [], coerce: v => strArray(v), pub: v => v.slice() },
  quietHours: { def: () => [], coerce: v => quietHours(v), pub: v => v.map(h => ({ start: h.start, end: h.end })) },
  currency:   { def: () => 'CNY', coerce: v => (String(v || 'CNY').trim().slice(0, 8).toUpperCase() || 'CNY'), pub: SAME },
  budgets:    { def: () => ({}), coerce: v => budgetMap(v), pub: v => Object.assign({}, v) },
};

/* 按字段表摊成 { 分区: { 字段: 值 } }：pick 决定取值，keyOf 只在只读视图里改键名（密钥换布尔） */
function byFields(pick, keyOf) {
  const out = {};
  for (const f of FIELDS) {
    const dot = f.path.indexOf('.');
    const group = f.path.slice(0, dot);
    const key = f.path.slice(dot + 1);
    const name = keyOf ? keyOf(f, key) : key;
    (out[group] || (out[group] = {}))[name] = pick(f, group, key);
  }
  return out;
}

/* 取原始输入里的某个分区（非对象 / 数组一律当空，全部落到默认值） */
function groupOf(raw, name) {
  const v = raw[name];
  return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
}

function budgetMap(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const k of Object.keys(v).slice(0, 50)) out[String(k).slice(0, 64)] = num(v[k]);
  return out;
}

/* ---------------- 默认配置 ---------------- */

export function defaultConfig(port) {
  return Object.assign({
    token: crypto.randomBytes(32).toString('hex'),
    port: num(port) || envPort() || DEFAULT_PORT,
  }, byFields(f => KINDS[f.kind].def(f)));
}

/* ---------------- token 口径 ----------------
 * 旧实现要求 token 匹配 `^[0-9a-f]{32,}$`，不匹配就换成新随机值并落盘、且不打日志：
 * 用户手改成自己的口令后，应用里存着的旧 token 永久 401，看起来像「服务坏了」。
 * 现在「非空即用」：只有缺失 / 空串才生成新值（生成时打一条日志提醒前端要重填）；
 * 长度上限只为避免把整篇文本塞进请求头，不改变可用性。 */
const TOKEN_MAX = 256;
let tokenWarned = false;

function warnToken(msg) {
  if (tokenWarned) return;   // 同一进程只提醒一次：配置读取是高频路径
  tokenWarned = true;
  try { console.warn('[sidecar] ' + msg); } catch (_) { /* 无 console 的环境忽略 */ }
}

function resolveToken(v, fallback) {
  if (typeof v === 'string') {
    const s = v.trim();
    if (s && s.length <= TOKEN_MAX) return s;
    if (s) {
      warnToken('config.token 超过 ' + TOKEN_MAX + ' 字符，已截断使用（建议改短）。');
      return s.slice(0, TOKEN_MAX);
    }
  } else if (v !== undefined && v !== null) {
    warnToken('config.token 不是字符串（' + typeof v + '），已生成新 token；应用里需要重新填写。');
    return fallback;
  }
  // 缺失 / 空串：这里才生成新值（调用方给的 fallback 已经是随机值）
  warnToken('config.token 缺失或为空，已生成新 token；应用「设置 → 本地服务」里需要重新填写。');
  return fallback;
}

/* 把任意输入夹成一份合法配置；base 只用于补 token / port 这类不可缺省项 */
export function sanitizeConfig(raw, base) {
  const def = base || defaultConfig();
  raw = (raw && typeof raw === 'object') ? raw : {};
  return Object.assign({
    token: resolveToken(raw.token, def.token),
    port: num(raw.port) || def.port,
  }, byFields((f, group, key) => KINDS[f.kind].coerce(groupOf(raw, group)[key], f)));
}

/* ---------------- 文件读写（原子写 + 权限 600） ---------------- */

export function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

/*
 * Windows 上 mode:0o600 基本无效（只影响只读位），文件权限实际取决于 ACL：
 * 这里 best-effort 用 icacls 把 config.json（含 token；启用邮件后还有密钥）收紧为「仅当前用户可读写」。
 * 失败不拦写盘（无 icacls / 权限不足时保持原样），POSIX 走 0o600。
 */
function tightenWindowsAcl(file) {
  if (process.platform !== 'win32') return;
  try {
    const user = os.userInfo().username;
    if (!user) return;
    spawnSync('icacls', [file, '/inheritance:r', '/grant:r', user + ':(F)'],
      { stdio: 'ignore', windowsHide: true });
  } catch (_) { /* best effort：收紧失败不阻断配置写入 */ }
}

function writeConfigFile(cfg) {
  ensureDataDir();
  const tmp = CONFIG_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, CONFIG_PATH);
  tightenWindowsAcl(CONFIG_PATH);
  return rememberConfig(cfg);   // 写盘即刷缓存：saveConfig 后的读不必再回盘
}

/* ---------------- 读配置（mtime 缓存） ----------------
 * 此前每个 HTTP 请求都 loadConfig() = 读盘 + 双向 JSON 比较 + 可能回写——高频请求下是无谓 IO。
 * 现按 (mtimeMs, size) 缓存：文件没动过直接用缓存；用户手改文件（mtime 变）或 saveConfig 写盘
 * （writeConfigFile 同步刷新缓存）后自动失效重读——「手改无需重启」的语义不变。 */
let cfgCache = null;   // { mtimeMs, size, cfg }

function statConfig() {
  try { return fs.statSync(CONFIG_PATH); } catch (_) { return null; }
}

function cacheFresh(st) {
  return !!(cfgCache && st && st.mtimeMs === cfgCache.mtimeMs && st.size === cfgCache.size);
}

function rememberConfig(cfg) {
  const st = statConfig();
  cfgCache = { mtimeMs: st ? st.mtimeMs : -1, size: st ? st.size : -1, cfg: cfg };
  return cfg;
}

export function loadConfig() {
  ensureDataDir();
  const st = statConfig();
  if (cacheFresh(st)) return cfgCache.cfg;
  if (!st) return writeConfigFile(defaultConfig());
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (_) {
    // 配置损坏：先备份现场（不覆盖证据），再用保守默认重建
    try { fs.copyFileSync(CONFIG_PATH, CONFIG_PATH + '.broken.' + Date.now()); } catch (_) {}
    return writeConfigFile(defaultConfig());
  }
  const cfg = sanitizeConfig(raw);
  // 归一化落盘（幂等）：用户手改出的脏字段会被夹回安全值
  if (JSON.stringify(raw) !== JSON.stringify(cfg)) return writeConfigFile(cfg);
  return rememberConfig(cfg);
}

function mergeDeep(base, patch) {
  const out = Object.assign({}, base);
  for (const k of Object.keys(patch || {})) {
    const pv = patch[k];
    const bv = base ? base[k] : undefined;
    if (pv && typeof pv === 'object' && !Array.isArray(pv)
      && bv && typeof bv === 'object' && !Array.isArray(bv)) {
      out[k] = Object.assign({}, bv, pv);
    } else {
      out[k] = pv;
    }
  }
  return out;
}

/* 整体保存（内部用：会保留 token / port） */
export function saveConfig(patch) {
  const cur = loadConfig();
  const next = sanitizeConfig(mergeDeep(cur, patch), cur);
  writeConfigFile(next);
  return next;
}

/*
 * 前端可改的部分：只有三个功能分区。
 * token 与 port 不可经 API 修改（token 只能改文件 / --show-token 查看；port 只能改文件）。
 */
export function applyEditablePatch(patch) {
  const p = (patch && typeof patch === 'object') ? patch : {};
  const safe = {};
  for (const k of ['email', 'schedule', 'payment']) {
    if (p[k] && typeof p[k] === 'object' && !Array.isArray(p[k])) safe[k] = p[k];
  }
  return saveConfig(safe);
}

/* 给前端的只读视图：字段与顺序都按字段表走，绝不返回 token；邮件密钥只回布尔 */
export function publicConfig(cfg) {
  const c = cfg || loadConfig();
  return Object.assign({ port: c.port }, byFields(
    (f, group, key) => KINDS[f.kind].pub(c[group][key]),
    (f, key) => f.pub || key,
  ));
}
