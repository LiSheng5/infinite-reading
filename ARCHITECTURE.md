# 架构说明

一句话：**一个纯本地运行的单页应用**——Vite 构建、Svelte 5 渲染界面、核心逻辑用 ES module（关键模块带 TypeScript 类型），全部逻辑跑在浏览器里，数据存在 `IndexedDB`。构建产物有两份：`dist/site/`（多文件，GitHub Pages / Docker 用）与 `dist/single/index.html`（单文件，`file://` 双击可开）。

---

## 1. 三条硬约束

改动代码前请先接受这三条，它们决定了很多取舍：

1. **纯本地运行**：运行时不得发起任何远程请求（字体、CDN、统计一律没有）；对话 / 生图 / 生视频只发往用户自己配置的接口。`dist/single/index.html` 必须零外链、双击可开。
2. **零运行时第三方依赖**：构建期依赖（Vite / Svelte / TypeScript）不进入产物；浏览器侧只用原生 API 与 `fetch`。
3. **前端核心无后端依赖**：前端本身不需要任何服务器——没有服务端存储，所有状态都在 `IndexedDB`，所以「换 origin 就换数据」。邮件 / 定时主动 / 受限购物支付这三项能力由一个**可选的本地旁路服务（sidecar，`sidecar/`）**提供；**缺它则这三项功能关闭**并在界面上明示，其余功能完全不受影响（见 §11）。

## 2. 模块与入口

源码只有一个入口：`index.html` 末尾的 `<script type="module" src="src/main.js">`。`src/main.js` 的 import 顺序就是依赖顺序：

```
src/app/core.js（应用层内核：注册表 A / 共享状态 / 小工具）
  → 其余 src/app/*.js（只声明函数，不执行 DOM 操作）
  → src/screens/*（8 个挂载点：首页 / 设置 / 本对话设置 / 书架 / 阅读页 / 阅读页侧边栏 / 分支页 / 弹窗）
  → src/app/main.js（组合根：安装弹窗外壳 + 绑定事件 + boot）
  → src/pwa.js（Service Worker 注册，file:// 自动跳过）
```

核心逻辑（`src/core/*.ts`）是正经 ES module：**各自 export 真实 API，模块之间静态 import**（依赖图是 DAG，没有加载顺序坑）。界面层（`src/app/*.js`）不再碰任何全局命名空间：`src/app/core.js` 建一个模块内的注册表 `A`（`A.state` 共享状态 + `A.reg` 晚绑定函数表），其余模块 `import { A } from './core.js'`，跨模块调用仍是 `A.xxx()`（晚绑定、避免环）；只有少数高频入口例外——`core.js` 额外把它们做成命名导出（`toast` / `saveAll` 是真实定义，`renderChat` 是一层转接），调用方写 `import { A, renderChat, toast } from './core.js'`，让 IDE 至少能 Ctrl+Click（约定与门槛见 §2.1 第 2 条）。

| 文件 | 职责 | 代表导出 |
|---|---|---|
| `src/core/providers.ts` | 适配器层，唯一碰网络的地方 | `ChatProviders['openai-compatible'].chat()`、`ImageProviders['openai-images'] / ['minimax-image'] / ['comfyui'].generate()`、`VideoProviders['minimax-video'].submit/poll/generate` |
| `src/core/context.ts` | 上下文组装 + 压缩 + 回包解析，运行时与评测**同源**共用 | `assembleAI1`、`assemblePainter`、`compressStory`、`planCompression`、`mergeWorld`、`matchEntityTerms`、`tolerantJSONParse`、`normalizeAIReply` |
| `src/core/ctxusage.ts` | 上下文用量指示器的纯逻辑层（**只读零副作用**）：与压缩判定同源估算，`opts.trace` 的层区间做前缀差分摊出分层明细，各层之和恒等于整体估算 | `describeContextUsage`、`usageMemoKey`、`describeContextUsageCached` |
| `src/core/tree.ts` | 分支树数据层（**纯逻辑**，Node 可 `require`）：回合树是唯一真源，`log / messages / scenes / world / …` 是「根 → head」路径的投影；重试 = 新增兄弟、‹ n/m › 切换；任意节点继续 / 分叉。另承载 `genId / clone / sleep / plainReply` 四个根级纯工具 | `Tree.ensure` / `begin` / `commit` / `seal`、`Tree.project`、`switchSibling` / `switchTo`、`latestLeaf` / `forkBefore` / `canResume`、`pushLate`、`imageIdsOf` |
| `src/core/treeLayout.ts` | 分支页画布几何（**纯逻辑**）：泳道分配（贪心 + 区间打包）、折叠长单链、标签截断、`pathEdgeD`；确定性输出，分四段纯函数（各自可单测） | `TreeLayout.compute`、`buildKids` / `assignRows` / `packLanes`（分层三段）、`pointsToD` |
| `src/core/storage.ts` | IndexedDB 适配器（**唯一碰 IndexedDB 的地方**）：开库 + 增删改查，`available=false` 时上层自然退回 localStorage | `Storage.available`、`get` / `put` / `del` / `keys` / `entries`、`estimate` |
| `src/core/store.ts` | 存档层（**唯一出口**）：内存优先 + 异步落盘，API 全同步；旧档迁移 | `Store.boot` / `flush`、`newStory`、`loadStory` / `saveStory`、`listStories`、`serializeStory`、`migrateStory`、`loadSettings` / `saveSettings`、`putImage` / `imageURL` / `releaseImage` |
| `src/core/schema.ts` | 档案形状的类型真源 + 运行时校验（`eval/schema-test.js` 固定） | `Schema.checkStory`、`Schema.checkStoryPack`、`Schema.checkBackupPack`、`Schema.checkTree` |
| `src/core/prefs.ts` | 本对话偏好（设置分层，**纯逻辑**）：`story.prefs` 清洗、「本对话覆盖 → 全局默认」解析、主模型配置解析、导出剥凭证 | `sanitizePrefs`、`effective` / `effectiveInfo`、`resolveChatCfg`、`visibleFor`、`exportPrefs`、`stripSecrets` |
| `src/core/modelCapabilities.ts` | 上下文窗口参考表（默认**全空**，不预置厂商数据；厂商形参不进表） | `find`、`contextWindowOf`、`summarize`、`formatWindow` |
| `src/core/deploy.ts` | 部署形态判断（只读 `location`，**只用于文案**）：本机 / `file://` 为本地，其余域名视为纯静态托管 | `isRemote` |
| `src/core/featureFlags.ts` | 功能停用位（与部署形态无关）：两处重构期停用的唯一开关 + 共用文案（分组锁气泡、执行面原因） | `IMAGE_VIDEO_DISABLED/SHORT`、`SIDECAR_DISABLED/SHORT`、`LOCKED_TIP` |
| `src/core/roleCard.ts` | SillyTavern V2/V3 PNG 角色卡解析 | `parsePNG`、`normalize`、`worldCharacter`、`sourceLabel` |
| `src/core/zip.ts` | 极简 ZIP 读写（**零依赖、手写**）：带原图备份打包 / 解包 | `build`、`read`、`crc32` |
| `src/core/sidecar.ts`（测试中） | 可选本地服务的客户端：`/health` 探测与离线降级、token、`api()`、SSE 退避重连（重连与复探共用一条退避链，计时器只有 `probeTimer` 一个、`stop()` 必清，见 `eval/sidecar-client-test.js`） | `probe`、`api`、`on`、`status`、`configure` |
| `src/core/features.ts`（测试中） | 主动触达的去重与排队（投递回调由 `src/app/sidecar.js` 的 `initFeatures` 注册）；`clear()` 撤回待送时连去重记忆一起清——撤掉的触达还能再收，不会被同一份 `seen` 永久挡住 | `attach`、`accept`、`drain`、`clear` |
| `src/core/paintQueue.ts` | 作画串行队列（**纯逻辑**）：时机 / 工具 / 手动 / 重画共用一条 FIFO，画师构思也在队列里；带兜底超时与取消（`run(signal)` / `timeoutMs`），任务体挂死也不会堵死队列 | 模块只导出 `PaintQueue = { create }`；`enqueue / has / size / cancel` 是 `create()` 返回的实例方法 |
| `src/core/proposals.ts`（测试中） | 提案（**纯逻辑**）：模型发起的邮件 / 下单**只能产生提案**，执行由用户点「确认」触发；状态机（pending / awaiting_confirm / executing / 四个终态）以 `p.status` 为唯一真源 | `create`、`reconcile`、`isActionable`、`confirm`、`approveSecond`、`deny` |
| `src/core/confirmQueue.ts` | 通用确认弹窗的排队（**纯逻辑**）：多条异步流程同时 `irConfirm` 时按调用顺序排队、只有队头显示在弹窗里（旧实现单槽 resolve 会让前一个 await 永久挂起）；显示与关窗在 `src/app/core.js` | `createConfirmQueue` |
| `src/core/errors.ts` | 失败处理策略的纯逻辑端（**纯逻辑**）：原因归一 / 截短 / tool 留痕拼装；DOM 与 toast 出口在 `src/app/core.js` | `errorText`、`shortError`、`failureEntry` |
| `src/core/writeBack.ts` | 异步写回契约（**纯逻辑**）：发起时快照目标、写回前过闸——断言式 / 闸门式 / 归位式三种形态，换档或关档后的回包不串写到新档 | `WriteBack.isSameStory` / `assertStory` / `writeBackIfSameStory` / `writeBackIfSameJob` / `writeBackToStory` |
| `src/core/motion.ts` | 动效声明的纯逻辑端：rich 单档政策 `TIERS`、`ANIMATIONS` 逐动画与 `TRANSITIONS` 逐过渡的单值声明表（系统「减少动态效果」是 JS 侧的静默例外，不属档位） | `TIERS` `ANIMATIONS` `TRANSITIONS` |
| `src/core/titles.ts` | 自动标题（**纯逻辑**）：触发判定、给小模型的 prompt、输出清洗、本地兜底 | `needsTitle`、`buildPrompt`、`sanitize`、`fallback`、`applyTitle` |
| `src/core/search.ts` | 全文搜索（**纯逻辑**）：标题 + 全部分支节点的子串检索，片段带 `ranges`（**输出零 HTML**）；`segmentsOf` 把 ranges 拆成 `<mark>` 段，书架与侧边栏共用 | `buildDoc`、`query`、`segmentsOf`、`createIndex`、`notifySave`、`drop` |
| `src/core/listGroups.ts` | 对话列表的分组与时间文案（**纯逻辑**）：置顶组在最前、其余按今天 / 昨天 / 过去 7 天 / 更早分档；书架页与阅读页侧边栏共用同一份口径 | `groupStories`、`timeBucket`、`relTime`、`GROUP_LABELS` |
| `src/core/importText.ts` / `backupPack.ts` | 剧情文本导入解析 / 备份打包与还原的纯数据段（界面留在 `src/app/`） | `ImportText.*`、`BackupPack.*` |
| `src/core/version.ts` | 版本号唯一读口（`__IR_VERSION__` 构建注入，Node 下降级 `dev`） | `APP_VERSION` |
| `src/ui/*.svelte` + `src/ui/*.js` | 基础组件库（图标 / 按钮 / 字段 / 弹窗卡片 …）与 DOM 端动效、切屏、弹窗栈、视图过渡内核 | `Icon`、`Button`、`ModalCard`、`Nav.showScreen`、`openModal`、`runTransition` |
| `src/screens/{home,settings,storyPrefs,shelf,read,sidebar,branch,modal}` | 7 屏 + 阅读页侧边栏的 Svelte 组件 + 各自的状态模块（`$state`）；每个目录的 `index.js` 只声明「容器 → 组件」，挂载三步（取容器 / `replaceChildren` / `data-impl="svelte"` + `mount`）共用 `src/screens/_mount.js` 的 `mountScreen` 一份；容器的 `hidden` 开关仍归界面层 | `HomeScreen.svelte`、`SettingsScreen.svelte`、`ReadScreen.svelte`、`mountScreen` |
| `src/app/*.js`（26 个 + 组合根 `src/app/main.js`） | 界面行为层：事件绑定、回合编排、渲染推进、弹窗流程（见 §2.1） | `A.reg({...})` 注册，调用方 `A.xxx()` |
| `src/main.js` / `sw.js` / `src/pwa.js` | 唯一入口 / Service Worker（构建期注入预缓存清单与缓存版本）/ PWA 注册 | `installShell()`、`install` / `fetch` |
| `eval/*.js` / `tools/*.mjs` | 离线评测与构建 / 验收脚本（不改产品代码） | `eval/run.js`、`tools/sync-version.mjs` |
| `sidecar/`（Node 进程，测试中） | 可选本地服务：调度器 / 邮件 / 支付网关；只绑 `127.0.0.1`，除 `/health` 与 SSE ticket 外都要 Bearer token | `server.mjs`、`scheduler.mjs`、`cron.mjs`、`email.mjs`、`payment.mjs`、`payment-policy.mjs` |

**两张产物**（`vite.config.mjs`）：

- `dist/site/`：多文件，资产带内容 hash；`sw.js` 的预缓存清单与缓存名在构建期注入，index.html 的 meta 版本戳（`__IR_VERSION__` 占位）也在构建期替换；`theme-color` 与 manifest 的 `theme_color` / `background_color` 同属占位（`__IR_THEME_COLOR__`），构建期从 `css/tokens.css` 的 `--bg` 展开（manifest 不收 `var()`，只能取值展开；dev 由同一份口径的中间件提供）。GitHub Pages / Docker 用它。
- `dist/single/index.html`：单文件，JS / CSS / 图片全部内联（`vite-plugin-singlefile`），图标另以 data URL 内联、manifest 链接在构建收尾时摘掉（file:// 无 PWA 诉求），产物目录只剩这一个 HTML，`file://` 双击可开。

同一个插件的 `transformIndexHtml` 还负责首页无 JS 兜底的字符画：`index.html` 里只留 `<!--IR_HOME_ART-->` 占位，字符画由唯一真源 `src/screens/home/art.js` 拼成 `<pre class="inf">` 注入（组件与兜底不各写一份；占位没被替换，构建收尾就报错）。`eval/ui-state-test.js` 盯着「字符画只在 art.js 里出现一次」。

**存储的两条硬约束**（改动时必须守住）：

- **内存优先**：`Store.boot()` 之后所有读走内存、写是「改内存 + 后台异步落盘」，因此 `Store.*` 全是**同步签名**，`src/app/*` 不用改 async。等落盘用 `Store.flush()`（导出 / 卸载前）。
- **无 IndexedDB 也要能跑**：Node 评测（`eval/run.js`）没有 `indexedDB`，`Storage.available` 就是 `false`，`store.ts` 自动退回 localStorage / 进程内内存。任何新的存储代码都要保留这条退路。

### 2.1 `src/app/*`：界面行为层与 `A` 注册表

0.7.1 起把原 `js/app.js`（0.12.1 的单文件主逻辑）按功能节拆成 21 个模块（当时是经典脚本 IIFE）；阶段 6 起改为 **ES module + 模块内注册表**，行为、DOM、文案不变。此后又陆续补了 `connect` / `modelStatus` / `modelLists` / `readmodel` 等模块，**当前是 26 个模块 + 组合根 `main.js`**：

| 文件 | 职责（源「节」） | 代表函数 |
|---|---|---|
| `src/app/core.js` | 默认值与提示词；共享状态 `A.state`；请求中断；小工具；弹窗栈转发；高频入口的命名导出面 | `toast`、`irConfirm`、`openModal` / `closeModal`、`requestChatStop`、`persistSettings`、`saveAll`、`renderChat`（命名导出） |
| `src/app/models.js` | 模型能力 | `chatContextWindow`、`renderCapabilityFields`、`thumb` |
| `src/app/modelLists.js` | `GET /models` 回填与模型名拼写提示 | `fetchModelList`、`refreshModelDatalists`、`noteModelList`、`checkModelSpelling` |
| `src/app/modelStatus.js` | 测试连接（只读探测）、失焦自动测、设置页「模型」概览（状态点只有通过 / 失败 / 未测三种，warn 也画绿点） | `testConnection`、`autoTestSweep`、`renderModelOverview`、`describeRole` |
| `src/app/library.js` | 原图（Blob）；存档点；开始页与开局入口；导入 / 导出 | `showShelf`、`startFromStart`、`doExport`、`storeOriginal` |
| `src/app/shelf.js` | 书架页：会话列表 + 搜索 + 自动标题 + 行菜单 + 置顶 | `renderShelf`、`openStory`、`maybeAutoTitle`、`initShelf`、`openRowMenu`、`togglePin` |
| `src/app/sidebar.js` | 阅读页侧边栏（对话抽屉）：开合、列表视图模型、搜索、键盘导航；与书架共用索引 / 分组 / 搜索 / 行菜单 | `toggleSidebar`、`openSidebar` / `closeSidebar`、`renderSidebar`、`openFromSidebar` |
| `src/app/backup.js` | 本地存储与备份（数据安全） | `initStorageGuard`、`doBackupAll`、`handleImportFile`、`importZipFile` |
| `src/app/importer.js` | 剧情文本导入 | `openImportText`、`runImportText`、`startFromImport` |
| `src/app/cards.js` | 角色卡；用户画像（数据与导入） | `openCardEditor`、`importCardFile`、`applyProfileEntries` |
| `src/app/wizard.js` | 开局向导 | `openWizard`、`draftWizard`、`startFromWizard` |
| `src/app/connect.js` | 主对话模型接入向导（`#modal-connect`，首次启动自动弹） | `openConnectWizard`、`bindConnectWizard`、`maybeOpenConnectWizard` |
| `src/app/turn.js` | AI1 剧情回合；书记员任务；工具护栏；重试与分支 | `streamAI1`、`parseAIReply`、`postTurn`、`retryLast`、`switchSiblingFromBubble` |
| `src/app/round.js` | 回合编排：`callAI1` / 玩家行动 / 开场 / 工具执行 / 旁白收尾 | `callAI1`、`sendPlayerAction`、`runOpening`、`finishNarration`、`pushLog` |
| `src/app/compact.js` | 手动压缩（回合之外）：前置检查、书记员双职或本地兜底、`resyncHead` 写回、toast 撤销 | `compactNow`、`compactUndo` |
| `src/app/sidecar.js` | 本地服务连接状态、主动消息投递、下拉菜单 | `sidecarReady`、`initSidecar`、`pullProactive`、`toggleMenu` |
| `src/app/features.js` | 调度工具；安全项读写；主动联系 / 邮件 / 购物支付；提案卡 | `runScheduleTool`、`runProposalTool`、`confirmProposal`、`openEmailModal` |
| `src/app/painter.js` | 画师子代理 + 生图 + 作画队列；画师工作台；视频动态提示词 | `submitToolPaint`、`enqueueImage`、`painterVideoPrompt`、`openWorkbench`、`redrawFromWorkbench`、`forceRedrawByCard`（后两个是同一实现 `redraw({ byCard })` 的薄入口） |
| `src/app/video.js` | 生视频（MiniMax V2）：独立的串行排队（不占作画队列）、付费确认、提交 → 轮询 → 下载 / 降级 → 存 IndexedDB → 写回 story | `generateVideo`、`videoFromCurrentImage`、`videoFromPlot`、`resumePendingVideos`、`stopVideoWaiting`、`videoSrc` |
| `src/app/styleanchor.js` | 画风锚定 | `openAnchor`、`runAnchorBatch`、`anchorLock` |
| `src/app/render.js` | 对话记录视图模型推进、画面面板、进入 / 离开故事、灯箱 | `renderChat`、`renderStage`、`enterGame`、`closeLightbox` |
| `src/app/readmodel.js` | 阅读页视图模型（对话流 / 缩略条 / 选项托盘的推送数据） | `readChatModel`、`readThumbsModel` |
| `src/app/composer.js` | 输入卡：发送（正文 + 待发送附件）、附件读入（图片缩边 / 文本读入）、模型胶囊与底部模型抽屉 | `bindComposer`、`submitInput`、`modelSheetView`、`pickStoryModel`、`refreshModelChip` |
| `src/app/voice.js` | 语音输入：录音 / 浏览器识别两条路线、转写后自动发送、取消与状态条 | `bindVoice`、`toggleVoice`、`cancelVoice` |
| `src/app/layout.js` | 布局状态：`#screen-game` 的 `data-layout`、字号 / 宽度 / 密度三档、舞台收起与沉浸模式 | `effectiveLayout`、`applyLayout`、`bindSplitter` |
| `src/app/settings.js` | 设置表单读回、故事记忆面板、注入记忆、用户画像面板 | `syncSettingsToForm`、`applyFormToSettings`、`renderStoryPanels`、`saveWorldFromForm` |
| `src/app/prefsui.js` | 设置分层界面：分组导航（桌面左导航 / 窄屏下钻）、模型库管理、本对话设置面板 | `initSettingsNav`、`renderModelProfiles`、`renderStoryPrefs`、`openStoryPrefs` |
| `src/app/branch.js` | 分支页：整页分支树（SVG 渲染 / 平移缩放 / 键盘树导航）、节点面板三操作 | `initBranch`、`openBranch`、`afterSwitch`、`updateHistoryBar`、`branchUiOn` |
| `src/app/main.js`（保留） | 组合根：安装弹窗外壳、事件绑定、启动 | `bind`、`init` |

**三条约定**：

1. **共享可变状态集中在 `A.state`**：模块顶部 `const S = A.state;`，之后用 `S.story`、`S.busy`。只在一个模块内用的变量保持模块私有。局部变量遮蔽共享名（形参、`const story = …`）的地方保持原样不改写。
2. **跨模块调用一律走注册表、晚绑定**：文件末尾 `A.reg({ fnA, fnB })`（重名直接抛错），调用方写 `A.fnA(...)`，**不要在模块顶部解构别的模块的函数**（避免 ESM 环上的 TDZ）。唯一例外：`core.js` 不依赖任何 app 模块，其他模块（含 `src/app/main.js`）可在顶部 `const { $, irConfirm, … } = A;` 解构 **core 的导出**——白名单 = `core.js` 的 `A.reg` 键，由 `eval/app-structure-test.js` 门禁强制。跨模块的回调引用写作 `() => A.fn()` / `e => A.fn(e)`。
   高频入口例外（IDE 跳转面）：`toast` / `saveAll` / `renderChat` 三个调用点最多的入口改成**命名 import**，调用方不再写 `A.toast` / `A.saveAll` / `A.renderChat`，也不再把它们放回 `= A` 解构。`toast` / `saveAll` 在 `core.js` 有真实定义；`renderChat` 的实现仍在 `src/app/render.js`（`A.reg` 登记），`core.js` 只做一层函数内转接——**不能**写成 `export { renderChat } from './render.js'`，反向 import 会成环，`render.js` 顶部的 `= A` 解构会在 `A` 初始化前触发 TDZ。`showScreen` 不在例外里：它在 `src/ui/navigation.js` 本来就是真实命名导出（`Nav.showScreen`）。新增条目的门槛是「全仓 ≥10 个 app 模块命名 import」，由 `eval/app-structure-test.js` 第 7 节守。
3. **状态桥 / 界面模块直连**：屏幕的 `$state` 模块（如 `src/screens/read/read.svelte.js`）导出 `setChat / setThumbs` 这类推模型函数，app 模块直接 `import`；`src/ui/navigation.js` 导出 `Nav`，`modalHost.js` 导出弹窗栈函数。**不再有 `window.IR` 桥**（阶段 6 已删）。验收脚本另有一个只在 URL 带 `?ir-test=1` 时才挂载的 `window.__IR_TEST__` 观测面（`src/main.js` 末尾），应用代码零引用。

**如何新增一个 app 模块**：① 在 `src/app/` 建文件（ES module，不要 IIFE），顶部 `import { A } from './core.js';` 与 `const S = A.state;`（要用 core 工具再加一行解构；高频入口 `toast` / `saveAll` / `renderChat` 走命名 import，见上条）；② 业务函数写完后在文件末尾 `A.reg({ … })` 导出**被别的模块调用**的函数（模块私有函数不注册）；③ 在 `src/main.js` 的 app 段落里 import（`core.js` 之后、`src/app/main.js` 之前）；④ 跑 `node eval/app-structure-test.js` 与 `node tools/check-free-calls.mjs`（行数 ≤ 800、`A.reg` 键全局唯一、`A.xxx` 引用闭合、高频入口导出面、import 绑定识别、无未解析裸调用）。

### 2.2 失败处理策略（全应用唯一口径）

失败按「用户能不能行动」分三类，**上报出口是两个函数 + 一条禁令**（见下表）。另有一类不属于失败上报的第三类：**输入校验的前置拦截**——「还没填 Key」「先画一张」「只在剧情模式可用」这类在动手之前就挡回去的提示，`video.js` / `features.js` / `styleanchor.js` / `settings.js` / `shelf.js` 等处直接 `toast(msg, true, true)`，不写 `console.warn`、也不走 `report*`。

| 形态 | 判据 | 出口 | 典型场景 |
|---|---|---|---|
| 用户可行动的失败 | 用户刚点的动作没完成，界面上就有重试入口（发送 / 重新生成 / 确认按钮仍在） | `A.reportUserFailure(where, err, opts)`：`toast(msg, true, true)`（7 秒）+ `console.warn`；`opts.message` 可覆盖文案，`opts.hint` 追加下一步 | 手动「重新生成标题」模型请求失败（已用本地规则兜底，再点一次即重试）；画师工作台发话失败（输入框与发送按钮已还原） |
| 纯后台降级 | 用户没在等这个结果，流程由本地规则继续（世界卡 / 摘要 / 画师构思 / 视频转存 / 主动消息） | `A.reportBackgroundFailure(where, err, opts)`：只 `console.warn('[where] 说明：原因')`；会影响故事状态时，在 `WriteBack` 闸内用 `A.failureEntry(tool, err, { summary })` 落一条 `{type:'tool', error}` 留痕 | 书记员校对 / 压缩失败（退回本地规则）、画师构思失败（按场景描述出图）、视频转存失败（改用在线链接） |
| 清理 / 探测 / 解析兜底 | `abort()` / `focus()` / `revokeObjectURL` / 暂停动画 / 坏 JSON 这类幂等操作，失败没有后果 | 可以吞，但 catch 里必须写清「为什么可以忽略」（行内或行尾注释） | `try { ctrl.abort() } catch (_) { /* 已结束的请求再 abort 会抛：清理幂等 */ }` |

**禁令**：真实失败（网络 / 模型 / 存储 / 侧车）绝不允许空 catch 静默掉。`eval/error-policy-test.js` 静态扫描 `src/`：try 里出现 `ChatProviders` / `ImageProviders` / `Sidecar` / `Store` / `Storage` / `fetch` / `adapter.chat|generate|poll` 等真实失败源的 catch，必须命中上报出口（`report*` / `toast` / `console.warn` / 抛回 / `failureEntry` / `persistFail` / `markFailed`）或带说明注释；扫描面与反向自检（构造一个静默吞掉 Sidecar 失败的片段必须报警）都在同一门禁里。

实现落点：纯逻辑（`errorText` / `shortError` / `failureEntry`）在 `src/core/errors.ts`（无 DOM 依赖，Node 可直接 require）；两个出口在 `src/app/core.js` 并进 `A.reg`，其余 app 模块从 `A` 解构。`ARCHITECTURE.md` 本节 + `CONTRIBUTING.md` §四「失败处理」是约定真源；界面时序类验收（toast 样式、重试入口、console 前缀）不进自动化测试，只做手动检查；清单与记录随本机工作副本维护、不入库。

## 3. 一回合的完整调用链

```
玩家输入 / 点选项
  └─ src/app/main.js  doSend → src/app/round.js  sendPlayerAction(action, isChoice)
       ├─ pushLog({type:'player'|'choice'})
       ├─ callAI1(action)
       │    ├─ Context.matchEntityTerms(...)         ← 记下本轮实体词（启发式留痕）
       │    ├─ Context.assembleAI1(story, action, opts)  ← 拼系统提示词 + 记忆 + 历史 + tools
       │    ├─ streamAI1 → ChatProviders[...].chat(cfg, messages, hooks)   ← 唯一的对话网络出口（带空闲 / 总超时与中断）
       │    ├─ parseAIReply → Context.normalizeAIReply(Context.tolerantJSONParse(text))
       │    └─ 若有 tool_calls → handleToolCalls → applyToolCall
       │         ├─ update_memory  → mergeWorld / 写 userProfile / 落一条 {type:'tool'} 留痕
       │         ├─ recall_*       → 重发一次（召回内容并入本轮 user 前缀注入）
       │         └─ request_image（仅对话 chat，剧情模式无此工具）
       │              ├─ chat：submitToolPaint → paintQueue.enqueue（**立刻返回**，不等图）
       │              │    └─ 后台任务：runPaintTask（直出 prompt，跳过画师）→ runPaint
       │              └─ choice（旧历史诱导模型调了）：按「该工具不可用」回传重发，
       │                 不入队、不报错、不弹 toast
       ├─ 归档：story.messages.push(user + assistant)、pushNarrationEntry、absorbReply
       ├─ renderChat
       ├─ Tree.commit → turnAnchor.nodeId = node.id；失败 / 停止分支 → turnAnchor.dead = true
       └─ await postTurn()   ← runSmartCompress（70% 阈值压缩）+ runScribe（书记员校准世界卡）
          ※ 回合结束不再自动出图（maybeEnqueueImage / 开局出图分支已删除）——
            图只来自用户点 🎨（enqueueImage → runPaintTask → painterCompose → runPaint）或工作台重画

后台作画（队列里的 runPaintTask）：
  构思（画师 / 模型直出）→ 组 prompt → ImageProviders[...].generate(cfg, prompt)   ← 唯一的生图网络出口
    → 写入 scenes[] / 缩略图 → 舞台换图（模糊底色 + 完整图 + 缩略条）
    → 落位：anchor.nodeId 有值走节点校验 / pushLate；为空写 story.log / scenes 由 commit 切片收进节点
```

要点：

- **对话与生图彻底分离**：两个 `Base URL` / `Key` / 模型名各自独立（设置面板里是两组配置）。
- **剧情模式的作画只能由用户触发（v0.11.0）**：时机出图（`settings.trigger` 的每轮 / 选择后）与开局自动出图已删除，「出图时机」设置整体下线（`settings.trigger` / `story.prefs.trigger` 停止读写，旧值原样留在存档里）；剧情模型也不再下发 `request_image`（工具清单与工具说明里都没有它，模型若照旧历史调了按「该工具不可用」回传）。唯一入口 = 🎨（`#btn-stage-gen` / `#btn-manual-gen`）与画师工作台重画；舞台无图时显示引导「点 🎨 为当前场景画一张」。
- **出图不卡回合**（v0.5.1）：`request_image`（对话直出变体）提交进**同一条作画队列**（`PaintQueue`，严格串行、画师构思也在队列里）就立刻返回；图稍后落回「它所属的回合」——回合锚点 `turnAnchor` 在提交时随任务走，`commit` 成功补 `nodeId`、失败 / 停止置 `dead`（开跑前与写回前各核一次）。
- **画师是子代理，隔离上下文、用完即弃**：它不是独立会话，而是由 `assemblePainter` 拼出的一次性请求，产物是 `prompt_en / subject / alt`，可被用户改写。**scene 模式的输入只有固定几块**：`PAINTER_SYSTEM` + `[画风锚]`（设定卡优先）+ `[最近两张图]` + `[基底 prompt]`（上一次出图的**完整** prompt，差分基底：风格词原样保留、只改剧情变化的部分；第一次作画时整块省略）+ `[最近剧情]`（最近 `PAINTER_RECENT_TURNS = 3` 回合的「玩家行动 + 旁白」，玩家行动带（做）/（说）/（导演）标记、每条截断 200 字）+ `[画面参考]` / `[画风要求]`；**不得出现**更早对话、世界卡全文、摘要栈、剧情规则提示词、用户画像（`eval/painter-context-test.js` 固定）。**对话的工具出图不经画师**：模型自己写 `prompt` 直出；工作台对话（chat 模式）保持 `recall_recent_plot` 不动。
- **「停止」只管对话回合**（v0.5.1）：`chatAbortCtrl` 只有对话回合的请求写它；`painterCompose` / 生图不再挂上来，后台作画不被停止中断（超时沿用适配器自己的）。
- **出图任务带 `storyId`**：写入前核对，避免切故事后把图贴到别的档上。
- **临时例外**：对话的「手动作画」按钮本期仍走「画师优先、不可用则场景描述兜底」——工具被关 / 模型不吃 tools 时它是唯一出图入口，而 chat 的 `lastSceneSummary` 只是旁白截断、不适合当提示词。等对话模式改版（画布去掉、工具为主）时整体处理。

## 4. 数据模型

### 4.1 存储与键位（全部在 `src/core/store.ts` 中定义）

**主库是 IndexedDB**（`ir-db`，适配器 `src/core/storage.ts`），三个 object store：

| store | 内容 | 键 |
|---|---|---|
| `kv` | 小数据：设置 / 索引 / 当前故事 / 画像 | 见下表 |
| `stories` | 单个故事的完整档案（原图除外） | story id |
| `images` | 原图 Blob（`{ blob, meta, at }`） | imageId（`img:<sceneId>`） |

`kv` 里的键名沿用 localStorage 时代的 `ir:` 前缀：

| 键 | 内容 |
|---|---|
| `ir:settings` | 模型配置、界面开关等（出图时机 `trigger` 已下线，v0.11.0） |
| `ir:story-index` | 书架索引：`{ id, title, updatedAt, thumb, mode, turn, titleAuto, snippet, profileId, pinned, pinnedAt }`（`snippet` 每次 `saveStory` 重算；`profileId` 供模型库统计「几个对话在用这个模型」，只存引用 id；`pinned / pinnedAt` 是置顶，`Store.setPinned` 只改这两列、**不动 updatedAt**；旧索引条目由 `Store.ensureIndexComplete` 幂等补齐） |
| `ir:current` | 上次打开的故事 id |
| `ir:user-profile` | 跨故事的玩家画像条目 |

`localStorage` 只在 IndexedDB 用不了时作为本次会话的回退后端（容量仍约 5MB）；**不再做 localStorage → IndexedDB 的一次性搬运，也不再读取 `infinite-reading-v1:*` 旧键**——旧版本存档与旧版导出文件一律不再兼容（见 §4.2 兼容边界）。

### 4.2 story schema（`Store.newStory`；`SCHEMA` = 3，分支树起）

顶层字段：`schema, id, title, titleAuto, titleGen, premise, mode(choice|chat), createdAt, updatedAt, log[], world{}, styleCard, rollingStyle{}, styleTone, characterCard, userProfile[], painterThread[], messages[], summaries[], savepoints[], ui{}, prefs{}, turn, scenes[], pendingVideos[], lastBg, lastSceneSummary, tree{}`。`mode` 只有 `'choice'`（剧情）与 `'chat'`（对话，可选角色卡）；旧档案里的 `'rp'`（原「扮演」）在读取时归一为 `'chat'`，新导出一律写 `'chat'`。

- `titleAuto` / `titleGen`：`titleAuto` 为真时标题可被自动任务覆盖（新建的对话为真，初始标题「新对话」；剧情新故事与旧存档为假）；任何手动改名 / 手动重新生成标题都会把 `titleAuto` 收成假。`titleGen` 记自动已生成次数（0 / 1 / 2），触发点是 `turn >= 1`（第一次）与 `turn >= 6`（第二次）**配 `titleGen` 判重**——用 `<`/`>=` 而不是 `===`：重试 / 切分支 / 导入会让 turn 跳号，钉死 1 和 6 会让恰好跳过的对话永远停在「新对话」；两种补跑各最多一次，失败不计次。

- `world`（世界状态卡）：`place, time, characters[], threads[], relationship{stage,bonds,notes}, scene, updatedAt, scribeAt`。
- `ui`（随故事记住的界面状态）：只写 `kind`（`do|say|direct`，输入框左侧的做 / 说 / 导演）。旧档里遗留的 `split / showImage / immersive` 读档时由 `Object.assign(defaultUi(), raw.ui)` 原样带过、不读取也不删除（新档不再写）；布局已统一到 `settings.ui`（`layout / splitRatio / imageCollapsed / choices`）。
- `prefs`（本对话偏好，全部可选、缺省 = 跟随全局）：`profileId`（**只存引用 id，绝不存 apiKey / baseUrl**）+ `profileLabel`（显示用「名称 · 模型名」）、`choices`、`showReasoning`、`tools{image,memory,schedule,email,payment}`、`ui{layout,splitRatio,imageCollapsed,fontScale,width,density}`。`migrateStory` 透传并经 `Prefs.sanitizePrefs` 清洗（丢未知键、剥凭证形字段）；`serializeStory` 落盘同样清洗。`trigger`（出图时机）v0.11.0 起已不在白名单里：旧档 / 旧包里残留的值按未知键丢弃、不报错，也不回写。
- `tree`（分支树，schema 3 起）：回合树是**唯一真源**（`root / head / nodes / states`），`log / messages / scenes / world / summaries / …` 全是「根 → head」路径的投影（`Tree.project`）。重试 = 在同一父节点下新增兄弟节点；有兄弟的回合用 ‹ n/m › 切换。无 tree 的旧档由 `Tree.ensure` 幂等迁移成线性链（只按现存 messages / log 成对生成节点，不丢当前内容）。
- **兼容边界**：只接受 `schema = 3` 的 story 存档；更低的旧存档（v0.12.0 之前）与旧导出包在导入 / 读取时明确提示「存档版本过旧，不再支持」，**不半加载**（旧字段转换步骤已删除，见 `Store.storyTooOld` / `storyPackTooOld`）。
- 写盘前经 `serializeStory` 裁剪：`log` 只保留末 `Tree.LOG_WINDOW`（120）条、图片的 `src` 置空（缩略图另存）、`scenes` 只保留末 `Tree.SCENE_WINDOW`（12）张、`savepoints` 只保留末 `Tree.SAVEPOINT_KEEP`（5）个；**裁剪不作用在 `tree` 上**（树里按节点存着全量条目 / 场景元数据）。裁剪窗口的唯一口径在 `src/core/tree.ts` 顶部常量（store 与书架导出一律引用导出值），**不要在别处写字面量**。落盘快照**深拷贝**、`migrateStory` 入口同样先深拷贝——「已保存」内存快照不会被现场就地修改带脏，异步 put 也不会写进未 save 的现场。
- `pendingVideos[]`（生视频，v0.12.0）：已提交、未出结果的异步任务（`taskId` 等）；切档 / 刷新后由 `src/app/video.js` 据此**续轮询同一任务**（不重复提交），完成 / 取消 / 过期后从数组移除。
- 当前形状由 `migrateStory` / `migrateSettings` 归一（`migrateStory` 深拷贝后原样保留 `tree`，不校验），**改动结构必须同步升级 `SCHEMA` 与归一函数**。两个函数是**声明式步骤表**（`STORY_STEPS` / `SETTINGS_STEPS`）：每步 `{ since, what, when, apply }` 各自标出所属版本、幂等判据与动作，主函数只剩 `runSteps` 执行器；顺序即版本顺序（后一步读到前一步的 `out`），新增归一往表尾加一条即可，不需要重读已有步骤。表里只做当前形状的组装 / 清洗 / 补默认值，旧版本字段转换已删除。

### 4.3 对外交换格式

| 文件 | 生成 | 结构 |
|---|---|---|
| `.irstory.json` | `buildExportPack` / `doExport` | `{format:'ir-story', schema:2, kind:'full'\|'premise', title, premise, mode, styleTone, world, styleCard, rollingStyle, characterCard, images[], …}` |
| `.irbackup.json` | `buildBackupPack` / `doBackupAll` | `{format:'ir-backup', schema:1, app, exportedAt, settings, userProfile, stories[]}`，默认剥掉 API Key |
| `.irbackup.zip` | `buildBackupZip` / `doBackupAll`（勾选「带上原图」） | 同一个包里两样东西：`ir-backup.json`（同上，`schema:2` 多一份 `images:[{id, path, type, size}]` 清单）+ `images/0001.png…`（原图按二进制原样存放，**不转 base64**）。原图 4 路并发读取，但清单顺序恒按 `ids`（`mapLimit` 按下标归位），文件名编号与串行时逐字一致 |

导入统一走 `handleImportFile` → `applyImport`，按 `format` 分派：备份整体还原、`kind:'premise'` 进开局向导、其余建新档续玩。`.zip` 由 `handleImportFile` 先判扩展名 → `importZipFile` 解包取 `ir-backup.json`，再走同一条 `applyBackupImport(obj, entries)`，原图按清单写回 IndexedDB。**过旧文件明确拒绝**：`.irstory` 的包格式 `schema < 2` 直接提示「存档版本过旧，不再支持」；备份里的 story `schema < 3` 跳过并在还原结果里说明（`.irbackup` 的 `schema:1` 是当前编号，不套用这个门槛）。

### 4.4 设置分层与模型库（v0.9.0）

**两层设置**：

- **全局设置**（`settings`，跨所有对话）：`chat`（默认主模型）、`profiles[]`（模型库，每条 `{id, name, provider, baseUrl, apiKey, model, temperature, contextWindow, extraParams}`，形状沿用 `chat`；`chat` 本身视作 id `'default'`，不进数组）、`painter / scribe / draft`（子代理，本期仍全局）、`image`、`video`（生视频：`duration / resolution / ratio` 以设置面板控件为唯一来源，`extraParams` 只补其它键）、`stylePreset / styleCustom`（视觉设定卡之前的兜底画风与自定义画风）、`userProfile`、`ui`（`layout / splitRatio / imageCollapsed / choices` + `fontScale / width / density` 默认）、`showReasoning`、`toolsEnabled / noTools`、`voice`（语音识别：`baseUrl / apiKey / model`，留空 = 浏览器自带识别）、`sidecar`、备份时间戳。（`trigger`（出图时机）v0.11.0 起下线：`defaultSettings` 不再写它，`migrateSettings` 也不再迁移旧值（旧键随之丢弃）；`story.prefs` 不再收 `trigger`，`sanitizePrefs` 按未知键丢弃、导入旧包不报错。`chat.thinking`（思考档位）v0.13.0 起同样下线：`defaultSettings` 不再写它，旧档里的值原样带过、不读不删，厂商形参写进 `extraParams`。）
- **本对话设置**（`story.prefs`）：见 §4.2。解析顺序一律 `.effective(settings, story, key)`（本对话覆盖 → 全局默认）；`profileId` 找不到对应 profile 时回退默认并在面板提示「原对话使用的模型 X 在本机不存在」。

**主模型请求配置**：所有发给主模型的请求（回合 / 重试 / 主动消息 / 工具重发）走 `.resolveChatCfg(settings, story)` → `{cfg, source, missing}`，**不再直接读 `settings.chat`**；依赖模型的派生量跟着有效配置走：`chatContextWindow()`（70% 压缩阈值 `Context.compressThreshold`）、`extraParams`、`noTools`（按 `baseUrl + model` 记忆，天然随配置走）。子代理（画师 / 书记员 / 起草）仍走 `resolveSub`（回落 `settings.chat`，本期不变）。回合提交在节点 `meta.model` 记模型名字符串（无密钥 / URL）。

**工具集**：下发 = 全局可用性（`toolsEnabled` / `noTools` / 侧车 feature）∩ `.effective(settings, story, 'tools')`（按 `.toolCategory` 把工具名映射到 `image / memory / schedule / email / payment` 五个开关，缺省跟随全局）。

**安全红线（密钥）**：模型库与 `settings.*` 里的 apiKey 只存在本地全局设置；故事存档 / 导出包 / 分享包**绝不出现** `apiKey / key / token / baseUrl` 字段——`buildStoryPack`（`src/core/store.ts`）整包过 `.stripSecrets`，`prefs` 只带 `profileId + profileLabel`。整库备份 `.irbackup.json` **含 `settings`**（含 profiles）；默认剥掉全部 apiKey（勾「备份里也带上 API Key」才保留），行为不变、只是剥除范围覆盖新增的 `profiles[]`。侧车的 `settings.sidecar.token` 例外地**无条件置空**（含「带上 Key」模式）：它是本机连接凭据，换设备还原无意义、分享出去却等于交出本机服务钥匙。导入时也**不采信包里的 token**——一律沿用本机现有值（本机没配就是空），旧包里的值属于导出那台机器，照收只会让连接 401。

### 4.5 分支语义第二期与分支页（v0.10.0）

**继续即分叉**：`commit` 的 parent 恒为**当前 `head`**——`switchTo` 回到历史位置（head 落在非叶子节点）后发送，新节点就追加到该节点 `children` 末尾并更新 `parent.active`，天然产生一条新分支（`eval/tree-test.js` 用例 19.1 固定）。提示条只看 `head.children.length > 0`（主动消息 / `pushLate` 不会改变它）。

**三个新 API**（`src/core/tree.ts`）：

- `latestLeaf(story, nodeId)`：沿 `active` 下探到叶子（内部 `descend` 的公开版）；「切到这条分支的最新处」「回到最新」都用它。
- `forkBefore(story, nodeId)`：`switchTo(node.parent)`（站在这一回合发生之前），返回 `{ok, action:{type,text,kind,sent}}` 供输入框预填（`setComposerText(text, kind)`，不触发发送）；根节点与开局节点（`action.type === 'opening'`）返回 `{ok:false, reason}`。
- `canResume(story, nodeId)`（纯函数）：节点 `sid === null`（旧档迁移来的早期回合，状态未知）→ `false`。`project` 对 `sid === null` 保持当前状态不动，所以**所有会落到这类节点的继续 / 分叉入口都要拦**（面板按钮置灰，落点含「改我说的」的 parent）。

**分支页（`src/app/branch.js` + `src/core/treeLayout.ts`）**：整页覆盖层，git-graph 式布局（主干 = 当前路径固定 lane 0，支线贪心 + 区间打包到右侧泳道、子树结束可复用）；折叠 ≥8 个纯单链节点成「··· N 回合」超级节点（视图态 `expanded`，不进存档）；节点面板三操作 = 回到这里并从此继续 / 改我说的，从这之前分叉 / 切到最新处。**打开分支页只读 `story.tree`**（不 `ensure` 写盘、不改 `active`），只有面板操作经 `Tree.*` 改树；忙碌（`busy` 或未 `sealed` 的 head）时切换类操作全部拒绝。键盘：`↑↓←→` 树导航（`role="tree"` / `treeitem` + `aria-activedescendant`）、`Enter` 开面板、`Esc` 关面板 / 返回。搜索命中不在当前路径 → 剧情模式直接开分支页选中该节点（**不**自动 `switchTo`）；对话没有分支入口（HUD 行菜单 / 搜索兜底统一由 `A.branchUiOn(story)` 判定，仅 `mode === 'choice'` 为真），只提示「该结果在其他版本里」。

**布局算法分四段**：`buildKids`（children 表：防环 / 剔除自引用 / 补 parent 指针）→ `assignRows`（BFS 行号 + 唯一父指针 + `tracePath` 出的 root→head 路径）→ `packLanes`（泳道：主干 lane 0，支线按子树行区间贪心打包，`rangeMemo` / `forkQueue` 只在这一段内）→ `foldChains` + `geometryOf`（折叠与几何）。`layerTree` 只剩十来行装配：`buildKids` / `assignRows`（含 `tracePath`）/ `packLanes` 三段在 `eval/treelayout-test.js` 第 10 节各有纯函数单测（同一入参 → 同一出参、不改入参）；`foldChains` / `geometryOf` 不单独导出，折叠与几何经 `compute` 在第 1–5 节对账。改布局先跑该门禁，失败点能直接定位到段。

**动效预算**（走令牌）：rich = 边按深度描边生长（封顶 ~600ms）+ 节点弹簧弹出（WAAPI，只动 `transform` / `opacity`，新节点「长出来」）+ **流光只挂 `pathEdgeD` 合成的一条 path** + head 呼吸 + 选中脉冲（循环动画恰好 3 条）；`data-paused` 全局暂停循环；>400 节点视口裁剪（只建可见行附近的 SVG 元素）。

### 4.6 输入卡：语音 / 附件 / 模型切换

输入区（`#composer-card`，`src/screens/read/ReadScreen.svelte` 出结构、`css/read.css` 出样式）收成一张圆角卡：正文 `#player-input` 在上，工具行在下（麦克风 / 做说导演 / 模型胶囊 / 附件 / 发送）。行为按 id 绑定，与其余静态区同一套约定。

- **语音**（`src/app/voice.js` + `src/core/voice.ts`）：点一下开始、再点一下结束并**自动发送**。配了「语音输入」接口（OpenAI 兼容 `/audio/transcriptions`）就走 `MediaRecorder` 录音 → 整段上传转写；没配就退浏览器自带识别（Chrome / Edge 的 `SpeechRecognition`，边走边出字）。两条都没有时给出可操作的改法。识别结果先写进 `#player-input`、再走 `A.submitInput()`，与手动发送是同一条路（附件 / 忙碌判定 / 清空输入框都在那里）。
- **附件**（`src/app/composer.js`）：一次最多三个，图片长边缩到 1280 的 JPEG，文本文件读前 40000 字。**只活在内存**：发送时经 `meta.attachments` 进回合，`Context.attachToLastUser` 把它们贴到「最后一条 user 消息」上——有图就变成多模态数组（`text` + `image_url`），只有文件就把正文拼在文字后面。存档 / 导出 / 分享里**只留文件名**（`log` 条目的 `attachments` 只记 `{kind,name}`），图片本体与文件正文一律不落盘；换故事时未发送的附件与说到一半的语音都会被清掉。
- **模型切换**：模型胶囊显示的名字与真正发请求用的是同一个口径（`Prefs.resolveChatCfg`），点开是底部抽屉（`ModelSheet.svelte`，不在弹窗栈里，Esc / 点遮罩 / 选中都关）。选中只写 `story.prefs.profileId` + `profileLabel`（不透明引用 + 显示用标签，不含 Key / 地址），与本对话设置面板里的模型下拉是同一个字段；抽屉右上角的齿轮直接跳到全局设置的「模型库」块。
- 语音识别的接口与模型存在 `settings.voice`（`{baseUrl, apiKey, model}`，留空 = 浏览器识别），在「辅助模型 → 语音输入」里配；迁移由 `SETTINGS_STEPS` 末尾那一步补默认空串。

## 5. 关键不变量（改动时别碰坏）

| 不变量 | 位置 | 为什么 |
|---|---|---|
| **不把 `tool_calls` 写进历史** | `src/core/context.ts`：`slimReply`（定义与导出）、`assistantEntry`（条目形状的唯一口径）；消费方 `src/app/turn.js` 的 `assistantMessage`（转接 `Context.assistantEntry`） | assistant 消息带 `tool_calls` 却没有配对 `tool` 结果会触发 400；工具调用只留一条 `{type:'tool'}` 日志 |
| **`reasoning` 不进请求体** | `src/core/context.ts`：`assembleAI1` 只取 `role/content` | 思考链只用于显示 |
| **`usage` 只存不发** | 旁白条目可带 `usage { prompt, completion, total, cached?, reasoning? }`（`src/core/providers.ts` 的 `normalizeUsage`；一回合多次请求由 `mergeUsage` 相加，`turn.js` 的 `pushNarrationEntry` 写入）。服务商没上报就没有这个字段；不进请求体、不参与上下文预算，只用于气泡底部的用量小字。流式请求默认带 `stream_options.include_usage`，服务商 400 点名它时去掉重发一次 | 用量显示是附加信息，缺失不影响回合；旧档与 0.13.0 导出格式不受影响（新增可选字段） |
| **压缩阈值 70%，保留窗口按 token 自适应** | `src/core/context.ts`：`COMPRESS_RATIO`、`fitWindow`、`planCompression` | 已知容量时组装窗口只按 token 动态（最多吃窗口一半，**不设条数上限**——旧的 40 条魔数会在 41~80 条区间留下「既不发送、也没进摘要」的空窗），未知退回 8 条；压缩触发线就是发送窗口（装不下就压，压完留 35% 窗口），所以没有静默丢弃；超预算但无可压时降级保留窗口自救；组装前先查预算、超了就地先压再组 |
| **每轮工具调用上限 2 次** | `src/core/context.ts`：`MAX_TOOL_CALLS_PER_TURN` | 防止模型反复调工具烧钱；超限调用留痕并告知模型，不静默丢弃 |
| **工具结果按语义分流** | `src/app/round.js`：`invokeAI1`（`callAI1` 只是一层转接） | `recall_*` 调了就注入重发（模型要的信息）；`request_image`（对话）已异步化——写了正文就不重发，仅 `noProse` 时把「已排队生图」提示注入；剧情模式的 `request_image`（旧历史诱导）按「该工具不可用」回传重发，不入队；`update_memory` / 调度工具 / 提案工具（`email_propose` / `payment_propose`，事后动作）仅无正文时重发；重发永不再带工具 |
| **剧情作画只能点按钮**（v0.11.0） | `src/app/round.js`（删 `maybeEnqueueImage` 与开局出图）、`src/core/context.ts`：`toolsForMode('choice')` 无 `request_image` | 回合结束 / 开局不再自动出图，`S.turnPaintedByTool` 已随去重需求一起删除；省掉没要求时的画师构思 + 生图开销 |
| **画师上下文隔离规则** | `src/core/context.ts`：`assemblePainter`（scene）/ `recentTurnLines`、`PAINTER_RECENT_TURNS` / `PAINTER_RECENT_LINE_CHARS` | 画师每次调用只看固定几块（画风锚 / 最近两张图 / 基底 prompt / 最近 3 回合剧情 / 画面参考）；更早对话、世界卡、摘要栈、剧情规则、画像一律不进（`eval/painter-context-test.js` 固定） |
| **画风稳定靠「差分 prompt」** | `src/core/context.ts`：`lastImagePrompt`、`PAINTER_SYSTEM`（差分规则）；`src/core/providers.ts`：`clipPromptText` | 生图是纯文生图（不传图），风格只能靠文字锚：把上一次出图的完整 prompt 作为基底、只重写变化部分；超长 prompt 截断时保留尾部画风词（不许被 1500 字上限切掉） |
| **视觉设定卡有两套视图** | `src/core/context.ts`：`styleCardText`（画师）/ `styleCardTextForText` + `textAnchorText`（AI1） | 卡里的英文人物外观、媒介、色板、负面提示词都是**生图参数**，灌给旁白模型就会漏进思考链与正文（「画师的提示词混进来了」）；召回与 🧠 注入一律走文本侧视图（画风关键词 + 中文备注，并注明不要复述）。`eval/style-card-text-test.js` 固定 |
| **参考图是唯一「真传图」的口子** | `src/app/library.js`：`refImageDataUrl`；`src/app/painter.js`：`runPaint`；`src/core/providers.ts`：`minimax-image.supportsReference` + `subject_reference` | 仅当 `settings.image.refMode === 'prev'` 且适配器声明 `supportsReference` 时才把上一张图（长边 ≤1024 JPEG）塞进 `subject_reference`；拿不到图**不拦**这次作画（退化成本文生图），第一次作画自然跳过 |
| **作画只有一条串行队列，构思也在里面** | `src/core/paintQueue.ts`、`src/app/painter.js`：`paintQ` / `runPaintTask` | 手动 / 工具 / 重画严格 FIFO；画师构思不与队列外的活并发（`painterThread` 只有用户显式对话才写）；「构思 → 出图」集中在 `runPaintTask` 一处 |
| **队列不许被一次挂死请求堵死** | `src/core/paintQueue.ts`（`timeoutMs` / `cancel` / `run(signal)`）、`src/core/providers.ts`（`fetchWithTimeout`：对话 / 生图 / 生视频共用的「超时 + 可中断」请求口，`src/core/sidecar.ts` 另有一份精简版） | 生图 3 分钟、视频提交 60 秒、视频轮询 30 秒、视频下载 5 分钟各有上限；队列再给整段任务兜底（作画 20 分钟 / 视频 25 分钟），到点先 abort 再放行下一个——`has(key)` 不会永真，`finally` 里一定删 key |
| **回合锚点 `turnAnchor`** | `S.turnAnchor`（`A.state`）；`src/app/round.js` / `src/app/turn.js` 的 commit / catch、`src/app/painter.js` 的 `runPaint` 写回前核对 | 工具出图在 commit 之前提交：`dead` 必须在**所有**失败 / 停止分支置位，漏一处就有图落进不存在的节点；`nodeId` 为空时写 `story.log`，由 `commit` 的 `logMark` 切片（含 `scenesFor` 对 `scenes` 的收集）收进节点 |
| **「停止」只中断对话回合** | `S.chatAbortCtrl`（`A.state`）只有 `src/app/turn.js` 的 `streamAI1` 写入 | 后台作画与「停止」脱钩：不中断在途作画，也不抢走对话的 abort；在途结果写回前再核 `dead` |
| **`tools` 降级**：显式 400 拒绝的模型记入「黑名单」 | `src/app/turn.js`：`isToolsRejection`、`rememberNoTools`、`noToolsFor` | 试错降级，不做预探测 |
| **画像三条纪律**：存储不设上限 / 注入有预算 / 常驻仅一行摘要 | `src/core/context.ts`：`profileBlock`、`PROFILE_TOP_N`、`PROFILE_MAX_CHARS` | 画像不能吃光预算 |
| **不预置模型名与厂商参数** | `src/core/modelCapabilities.ts`（只登记上下文窗口，表默认空）、`src/core/store.ts` 默认 provider | 参数随厂商变动，宁可留空让用户填；厂商独有的形参（思考档位 / 质量 / 画风…）没有通用协议，一律写「自定义请求参数」（`extraParams`，最后并入请求体），适配器不按表换算 |
| **换档保护** | `src/app/painter.js` / `src/app/turn.js`：生图 / 书记员结果写回前核对 `storyId`；`src/app/video.js` 的轮询循环同样每次核对 | 切换故事时不污染新档，也不再等旧任务（视频任务转入 `pendingVideos` 待恢复，见下一行） |
| **视频不进作画队列** | `src/app/video.js`：`videoQ = .create()`（第二个实例）、`#video-status` 独立胶囊 | 视频 1~3 分钟且 run() 内整段轮询，绝不能堵出图；提交成功立刻写 `story.pendingVideos[]`，切档 / 刷新只停本地等待，回到该故事用 `poll` 续同一 `task_id`（不重复提交）；下载被拦走 `remoteUrl` 限时降级 |
| **AI 文本一律按纯文本渲染** | `src/screens/read/*.svelte`（Svelte 文本插值，主对话流 / 气泡 / 面板预览）+ `src/app/render.js`（流式临时 DOM 的 `fillLiveDom` / `reasonLiveInto`，`textContent` 回填） | 模型输出与导入内容不可信，禁止拼 `innerHTML` / `{@html}`；缩略图另过 `safeThumb` 白名单 |
| **树是唯一真源，其余字段是投影** | `src/core/tree.ts`：`project` / `stateOf`；`src/app/*` 只读投影 | 切分支 = 换 head + 重新投影，既有读取点一行不改；条目与消息**按引用共享**（就地修改落树上），**State 才 clone**（`world` 会被 `mergeWorld` 原地改写，绝不存引用） |
| **`seal` 必须在 `postTurn` 之后** | `src/app/round.js`：`sendPlayerAction` / `runOpening`、`src/app/turn.js`：`retryLast` | 书记员 / 压缩会改 `world / summaries / messages` 并往 log 追加 tool 条目，先 seal 存的是「半结算」状态。seal 再切 entries 的起点来自 `commit` 记进 `node.meta.logFrom` 的 `logMark`（`eval/tree-test.js` 19.7 / 19.8 固定）：log 被 120 条窗口裁过之后 `indexOf(entries[0])` 会返回 -1，尾巴就静默丢了；对不上时按末条倒推，全都找不到才保留原 entries 并 `console.warn` |
| **全树图集必须含非当前分支** | `src/core/tree.ts`：`imageIdsOf`（树遍历**唯一实现**）；`src/core/store.ts`：`imageIdsOf`（扫 log / scenes 后委托树遍历）、`knownImageIds` | 漏掉 `tree.nodes[*]` 的 scenes / entries 图引用就会**静默删掉别的分支的图**（清理孤儿 / 删除 / 备份共用一条口径；树遍历只留一份实现，两处漂移过就是删档级事故） |
| **晚到条目 / 画面带 `nodeId` 校验** | `src/app/painter.js`：`runPaint` 写回（`nodeId` 来自任务或 `turnAnchor`）、`src/core/tree.ts`：`pushLate` | 节点不存在 → 丢弃；已 sealed 且不在当前路径 → 只写节点，不得泄漏进当前 log（retry / 切分支时在途任务落回原节点，正是靠这条） |
| **模型发起的有副作用动作一律走提案** | `src/core/proposals.ts`：`STATUS` / `reconcile` / `confirm` / `approveSecond` / `deny`；`src/app/features.js`：`runProposalTool`、`confirmProposal`、`denyProposal` | **前端永不在没有用户点击时调用 `emailSend` / `paymentPurchase` / `paymentApprove` / `paymentCharge` / `paymentMarkPaid`**（提案路径只用 `emailDraft`→`emailSendDraft`；`paymentPurchase` 只出现在用户点「确认」之后，返回 `needsApproval` 时必须再弹一次带额度的确认，不得自动批准）。确认幂等（`confirm` 同步抢占状态）、提案有 TTL、只在所属节点处于当前分支路径上时可操作。状态机以 `p.status` 为唯一真源（0.13.0 收口）：`pending → executing → done`，sidecar 要求二次确认时转 `awaiting_confirm`（与 pending 共用同一份 TTL，卡片给「继续确认」，`confirm` 对它可重入、绝不自动批准），关窗即拒绝并清理 intent；读档时不在在途集合里的 `executing` 一律由 `reconcile` 收敛为 `failed`（上次执行随页面关闭中断，结果未知、不自动重试）；发信失败保留 `draftId` 并尽力丢弃残留草稿，清不掉时卡片给「清理草稿」。判定与收敛入口：`isActionable`（app 用它决定卡片能否操作）、`isWaitingSecond`（判断是否在等第二次确认，目前只有 `eval/proposals-test.js` 用）、`reconcile`（收敛） |
| **动画只动合成层属性** | `css/motion.css` 的 `@keyframes`（全仓唯一定义点）与 transition；`eval/tokens-test.js` 有可执行检查 | `@keyframes` 只允许 `transform / opacity / filter / stroke-dashoffset / stroke-dasharray`，自定义属性一律不做动画（`@property` 注册的也一样）；transition 不得动画 `width / height / top / left / margin / box-shadow` 等触发重排的属性。阴影只做静态值；`will-change` 只在动画进行时临时加、结束移除 |
| **颜色只从令牌来** | `css/tokens.css` 的 `:root`（唯一改色的地方，阶段 3 起独立成文件）；`tools/contrast-check.mjs`、`eval/tokens-test.js` | 组件规则里不写 `#hex / rgb()`；改色先跑 `node tools/contrast-check.mjs`（WCAG 对比度）与 `node eval/tokens-test.js`（令牌回归）。暗色主题将来加 `[data-theme="dark"]` 一套令牌即可，不在组件层写死 |
| **自动标题写回护栏** | `src/core/titles.ts`：`applyTitle(story, id, title, opts)`（`opts.force` = 手动重新生成，跳过 `titleAuto` 检查、由调用方先收掉它）；触发在 `src/app/round.js` / `src/app/turn.js` 的 `seal` 之后、编排在 `src/app/shelf.js`：`maybeAutoTitle` | 写回前核 `story.id` 一致且 `titleAuto` 仍为真（用户期间改过名就丢弃结果）；任务异步、不占 `busy`、不阻塞下一次发送；每个故事同时只允许一个标题任务；模型走 `resolveSub('scribe')`，书记员未启用 / 无 key / 无模型 → 直接本地兜底**不发网络请求**；失败静默不计次 |
| **搜索输出零 HTML、高亮只走 ranges** | `src/core/search.ts`：`query`（片段 + ranges）；`src/screens/shelf/ShelfScreen.svelte`（`<mark>` + 文本插值） | 查询结果只有纯文本与 `[start,end]` 下标；UI 高亮不得拼 `innerHTML`（对抗内容如 `<script>` 原样保留为文本）。搜索文档遍历**全部分支节点**；内存索引不持久化，首次聚焦搜索框惰性构建（分批 ~5 个故事让出主线程），`saveStory` 防抖 ~800ms 增量重建该 id，`deleteStory` 同步移除 |
| **助手回复只有一种纯文本口径** | `src/core/tree.ts`：`plainReply(raw, { trim })`；消费方 `src/core/titles.ts`（buildPrompt）、`src/core/treeLayout.ts`（`replyText`，标签与分支页面板预览共用）、`src/core/search.ts`（`buildDoc`）、`src/core/store.ts`（`storySnippet`） | 剧情模式的 `{"narration":"…"}` 与 chat 的纯文本在同一处拍平：坏 JSON / 无旁白字段一律当纯文本，中文键「旁白」兼容旧档；`trim` 只在标题提示词显式开启，摘要 / 标签按自己的用途再裁。全仓「`JSON.parse` + 取旁白」只允许 `tree.ts` 本体与两处特例（书记员压缩输入另要 `scene_change`、`context.ts` 零 import），`eval/reply-text-test.js` 有可执行检查 |
| **书架只读索引** | `src/core/store.ts`：索引条目 `{ id, title, updatedAt, thumb, mode, turn, titleAuto, snippet, profileId, pinned, pinnedAt }`、`ensureIndexComplete`、`setPinned`；`src/app/shelf.js`：`renderShelf` | `renderShelf` 不再对每个故事 `loadStory`；`snippet` 每次 `saveStory` 重算（切兄弟 / 重试会变，不缓存）；旧索引条目由 `ensureIndexComplete` 按需补齐并整体回写一次（幂等）；空标题只显示兜底文案、**不回写存档** |
| **故事与导出里绝不带密钥** | `src/core/prefs.ts`：`sanitizePrefs` / `stripSecrets` / `exportPrefs`；`src/core/store.ts`：`migrateStory` / `serializeStory` / `buildStoryPack` | 故事会被导出 / 分享 / 备份：`story.prefs` 只存 `profileId`（不透明引用）与 `profileLabel`（显示用）；导出包整包剥 `apiKey / key / token / baseUrl`（任意嵌套层级），`eval/prefs-test.js` 有可执行断言 |
| **主模型配置走 `resolveChatCfg`** | `src/core/prefs.ts`：`resolveChatCfg`；`src/app/models.js`：`chatCfg` / `chatContextWindow`；`src/app/round.js`：`buildAssembleOpts`（组装选项的唯一口径） | 每对话可选自己的模型（profile），派生量（压缩阈值 / extraParams / noTools 键）必须跟着**有效**配置走；`profileId` 找不到 → 回退默认并提示，绝不硬失败 |
| **工具集 = 全局可用性 ∩ `prefs.tools`** | `src/app/round.js`：`toolInjection()`（`Context.toolsForMode(...)` 之后内联 `.filter(t => !why[Prefs.toolCategory(t.function.name)])`，与界面 chip 共用同一判定）；`src/core/prefs.ts`：`toolCategory` | 对话里可单独关掉「下单 / 邮件 / …」，默认跟随全局；其它对话不受影响 |
| **手改派生数据后 `resyncState`** | `src/core/tree.ts`：`resyncState`；`src/app/settings.js`：`saveWorldFromForm` | 树是真源、`project` 会用 head 的内联状态覆盖 `world / summaries / …`——手改世界卡后必须把 head 的状态换成当前值，否则下次进故事 / 切分支会把编辑回滚掉 |
| **回合之外压缩后 `resyncHead`** | `src/core/tree.ts`：`resyncHead`（`resyncState` + 按当前 `messages` 重算窗口） | 手动压缩改的是 `messages / summaries`，而 head 已 `sealed`：只同步 State 不重算 `msgFloor / msgSnap`，切分支或重进故事会按旧窗口展开，把已压进摘要的消息重新塞回请求、与摘要重叠（`eval/tree-test.js` 用例 20 固定切兄弟往返与存档重进） |
| **打开分支页只读树** | `src/app/branch.js`：`openBranch` | 分支页渲染**不得** `ensure` 写盘 / 改 `active` / `project`——只有面板操作经 `Tree.switchTo` / `forkBefore` 改树 |
| **`canResume` 拦住 `sid === null` 的落点** | `src/core/tree.ts`：`canResume`；`src/app/branch.js`：`renderPanel` / `opResume` / `opFork` | `project` 对 `sid === null` 保持当前状态——落到这种节点世界卡 / 摘要是错的；「改我说的」的落点是 **parent**，同样要过 `canResume` |
| **分支页流光只挂一条 path** | `src/app/branch.js`：`render`（`pathEdgeD`）；`css/branch.css`：`.branch-flow` | 循环动画预算 ≤ 3（流光 / head 呼吸 / 选中脉冲），每条边单独加动画会炸掉预算 |

### 5.1 样式文件结构

`css/style.css` 只是入口：文件头写着设计原则、断点标尺与按钮词汇，正文只有 `@import`。规则按屏幕分在 9 个分片里，**import 顺序 = 层叠顺序**：`base`（复位 / 链接 / 按钮基座 / 动效挂点）→ `home` → `shelf` → `read` → `overlays`（弹窗 / 画师 / 锚定 / Toast）→ `responsive`（跨屏断点兜底）→ `settings`（含设置页）→ `branch` → `icons`。各屏自己的 `@media` 写在各自分片里（就地可读），跨屏兜底集中在 `responsive.css`；断点只用标尺上的 480 / 640 / 720 / 721 / 900 与 `hover: none`。

**不用 `@layer` 管顺序**：层序会压过特异性，等于静默改写两千多行里的优先级（例如 `.ui-btn:where(.hud)` 与 `.hud-text` 这种同特异性互补类会立刻翻盘）；Svelte 的组件样式又是未分层的，屏幕样式一旦进层，组件里的 `button` 规则会反过来压过全局修饰类。`@import` 顺序保证的只是「同特异性下谁后谁赢」——正是拆分前那套规则。

**按钮只有一套词汇**：`.ui-btn` 是唯一基座（扁平细边 / `--radius` 圆角 / 过渡走 `--m-t-*`），`primary / ghost / danger / slim / hud / mini / icon-only` 都是修饰类；历史类名 `btn / hud-btn / mini-btn / icon-btn` 已全量迁移。尺寸类修饰写成 `.ui-btn:where(.hud)`（`:where()` 不贡献特异性，保持迁移前的 0,1,0），「某片区域里的普通按钮」写成 `.ui-btn:where(:not(.hud, .mini, .icon-only))`。`Button.svelte` / `IconButton.svelte` 只保留结构（图标与文字一行居中、40px 触屏下限），不再写第二份配色。护栏：`eval/css-structure-test.js`（入口只有 `@import`、分片清单与目录一一对应、断点标尺、按钮词汇、组件不写视觉属性、三层加载顺序）+ `eval/tokens-test.js`（逐分片扫令牌与动效）。

### 5.2 设计令牌与动效等级

**颜色**：全站只从 `css/tokens.css` 的 `:root` 令牌取色（阶段 3 起独立成文件）——白做底（`--bg #FFFFFF`）、蓝做强调（`--accent #2563EB`）、黑做文字和主按钮（`--ink` / `--on-ink`）。主按钮是黑底白字，蓝色只做强调（链接、选中态、分支线、进度线、焦点环）；`--line-strong` 是输入框 / 按钮描边（≥3:1）。**页面之外的颜色也归令牌**：地址栏 `theme-color` 与 manifest 的 `theme_color` / `background_color` 在源码里是 `__IR_THEME_COLOR__` 占位，构建期由 `vite.config.mjs` 从 `--bg` 展开——各写一份白底值，换主题时必然漏一处。护栏：`node tools/contrast-check.mjs`（WCAG 对比度表）+ `node eval/tokens-test.js`（:root 之外无颜色字面量、index.html / manifest 的颜色占位、@keyframes 属性白名单、动效令牌存在性）。暗色主题**只预留结构**：将来加 `[data-theme="dark"]` 一整套令牌即可，组件规则里没有任何字面色。

**动效令牌**（同样在 `:root`，调手感只改这里）：`--dur-fast/base/slow`、`--ease-out/spring/inout`、`--loop-busy/kb/ambient/flow`（循环周期：忙碌线 / Ken Burns / 环境光 / 分支页流光）与 `--dur-flash/none`。**表单字号** `--fs-field: 14px` / `--fs-field-mono: 12px`（等宽提示词编辑器）：`input / select / textarea` 只读它们，≤720px 由 `css/responsive.css` 在 `:root` 上一起抬到 16px（iOS Safari 聚焦小于 16px 的输入框会自动放大页面；把 16px 直接写在控件选择器上是 0,0,1 特异性，会被 `#player-input` / `.shelf-search-input` / `label input` / 组件里的 `input.svelte-*` 整条盖掉），`eval/css-structure-test.js` 对账「表单控件的 font-size 一律 `var(--fs-field)` / `var(--fs-field-mono)`」。**主圆角** `--radius: 8px`（卡片 / 按钮 / 输入框 / 舞台与灯箱大图；阶段 3 补上定义：0.12.1 漏定义，实际渲染成了方角）。圆角不是全站一个值——例外按用途登记在 `css/style.css` 的「圆角标尺」里：胶囊（状态 / 模式标签、计数徽标、作画提示、进度线）用 `999px`，面板内次级卡片与大图预览用 `10px`，缩略图与行内小件用 `6px`，行内 `code` 用 `4px`，`<mark>` 与视频角标用 `3px`，窄屏底部抽屉用 `14px 14px 0 0` / `var(--radius) var(--radius) 0 0`，贴边用 `0`；`eval/css-structure-test.js` 对账「分片里的每个圆角取值都在标尺上」，新数值先登记再写。

**动效（统一 motion 模块）**：运行时只有 rich 一档（完整动效）。语义真源 `src/core/motion.ts`（`TIERS` / `LOOP_BUDGET` / `ANIMATIONS` 逐动画单值声明 / `TRANSITIONS` 逐过渡动作单值声明），CSS 端 `css/motion.css`（`@keyframes` 唯一定义点 + 收口变量 `--m-*` + 动画名表 `--an-*` + `::view-transition-*` 时长收口 + 暂停规则），DOM 端 `src/ui/motion.js`（`applyPaused` / `suspendLoops` 子树挂起 / `holdLoops` 过渡期冻结）。`<html>` 静态写 `data-motion="rich"`（不再有首帧内联脚本，也不再写 localStorage 镜像）。

**系统「减少动态效果」是唯一静默例外**：它不是档位、不出现在任何 UI，只由 JS 动画路径在 `matchMedia('(prefers-reduced-motion: reduce)')` 为真时跳过（`src/app/core.js` 的 `motionLevel()` 实时读成 `'off'`）；CSS 侧由 `css/motion.css` 末尾的 `@media (prefers-reduced-motion: reduce)` 无条件兜底（动画 / 过渡压到 `--dur-none`、循环压成 1 次）。每个动画的行为在 `ANIMATIONS` 显式声明（`none / fade / shift / full / loop`），`eval/tokens-test.js` 对账 `@keyframes`、`--an-*` 名表与声明表三者一致。

| 档 | 行为 |
|---|---|
| rich | 全部动效（唯一档） |

循环预算：同屏同时运行的循环动画 ≤ 3 组（一组 = 同名 keyframes 的错相多实例），由设计固定、`acceptance/tools/motion-probe.mjs` 实测校验（不再有运行时登记队列：`registerLoop` 随自查页一起删除）；页面不可见 `html[data-paused]` 全局暂停；分支页打开时暂停底下阅读页的循环（`data-branch` + `suspendLoops` 双保险）。

**过渡（View Transitions）**：五个动作共用唯一入口 `src/ui/viewTransition.js` 的 `runTransition(name, mutate, opts)`（`opts = { root?, scope? }`，`scope` 是降级淡入的范围）——浏览器支持 `document.startViewTransition` 且没带 `?vt=0` 时开原生过渡，快照动画的时长 / 缓动只在 `css/motion.css` 的 `::view-transition-*` 里收口（`--m-dur-vt-*`）；浏览器不支持 / `?vt=0` / 调用抛错时降级为「对 `scope` 整块淡入」（时长 ≤ rich 档透明度上限），要求同步隐藏的路径（如关弹窗）即时收。kind / ms 的真源是 `Motion.TRANSITIONS`，不变式由 `eval/motion-test.js` 校验（时长 ≤ rich `TIERS` 上限）。

| 动作 | 声明 | rich | 接线 |
|---|---|---|---|
| 切屏 | `screen` | 淡入 + 8px 短位移 ≈220ms | `src/ui/navigation.js`：`showScreen` |
| 舞台换画 | `stageArt` | 共享元素 `stage-art` ≈220ms | `navigation.js`：`stageArt` |
| 分支切换 | `sibling` | 方向性短位移 ≈220ms | `src/app/turn.js`（旧 WAAPI 位移留作降级） |
| 分支页开合 | `branchPage` | 淡入 + 位移 ≈220ms | `navigation.js`：`branchPage` |
| 弹窗开合 | `modal` | 缩放 / 位移 + 背景渐隐 ≈220ms | `src/ui/modalHost.js`：`openModal` / `closeModal` |

`view-transition-name` 只在过渡期挂、收尾立即撤；同一时刻必须唯一：舞台用固定的 `stage-art`（一次只给一张图）、弹窗用 `id` / `id-card` 两层、弹窗过渡期间根节点临时 `view-transition-name: none`（否则根快照会曝光固定层与弹窗内部滚动）。连续触发先 `skipTransition()` 收掉上一段，避免快照残留。

**过渡期的循环**（`holdLoops`）：视图过渡的快照会盖住 live DOM，但循环并没有停——220ms 后撤快照那一下，Ken Burns / 环境光 / 流光 / 呼吸会从「快照里的相位」跳到「已推进的相位」。所以 `runTransition` 在 VT 的 update 回调里（新快照拍摄之前）把**正在跑的真实 DOM 循环**用 WAAPI `pause()` 住（跳过 `::view-transition-*` 自己的动画；本来因 `data-paused` / `data-loops-paused` 停着的不碰），`finished`（含被 `skipTransition` 顶掉）计数式 `play()` 回来。`?vt=0` / 不支持 VT 时没有快照，不冻结也不干预。验收：循环冻结没有自动化门禁——`acceptance/tools/motion-probe.mjs` 只实测同屏循环组数与动画上限，冻结本身（过渡前后相位是否连续、有无跳帧）只能目视。

**本期动效**（都只动 `transform` / `opacity`，图片 blur-up 的 `filter` 是唯一例外）：切兄弟滑动（WAAPI，先切数据 + 重渲染再播入场，可打断；阶段 5 起主路径改走 `runTransition`，旧 WAAPI 位移留作降级）、流式文字逐段淡入（增量包 `span.delta`，存活 span ≤ 200，流结束合并成单个文本节点）、顶栏忙碌进度线 `#busy-line`、图片 blur-up / 舞台交叉淡入 / Ken Burns（离屏与 `data-paused` 暂停）、环境光（仅 rich，`--ambient-glow`）、按钮 / 弹窗 / toast 手感。阶段 5 的五个过渡动作（切屏 / 舞台换画 / 切兄弟 / 分支页开合 / 弹窗开合）统一走 `runTransition`，声明与降级见下节。

**分支页动效**：边按深度描边生长（`stroke-dashoffset`，总时长封顶 ~600ms）+ 节点弹簧弹出（新节点单独「长出来」）+ 当前路径流光（**只挂 `pathEdgeD` 合成的一条 path**）+ head 呼吸环 + 选中 / 悬停脉冲环；系统「减少动态效果」时 JS 跳过这些特效。

**暂停与预算**：`visibilitychange` 写 `html[data-paused]`，CSS 暂停一切循环动画；同屏循环动画 ≤ 3 个（阅读页：`#busy-line` + Ken Burns + 环境光；分支页：流光 + head 呼吸 + 选中脉冲，且流光只有 1 条 path）；`will-change` 只在动画进行时临时加、结束移除。

## 6. 上下文策略速览

`Context.assembleAI1` 由这几层自上而下拼成（从贵到便宜）；实现上每层一个 `appendXxx(parts, ctx)`（常驻 / 画像 / 摘要 / 工具 / 历史 / 单次注入），主函数只保留顺序，选项的键由 `AssembleOpts` 定死（拼错由 `tsc` 报错）：

1. **模式系统提示词** `systemForMode`：两套人格与输出契约——剧情（中文键 `旁白 / 选项 / 场景切换`）与对话。对话按 `{hasCard, tools}` 三段拼装：核心助手段（通用助手定位）+ 工具段（只写本轮实际下发的类目，没下发就不提）+ 角色段（仅 `story.characterCard` 存在时拼上「角色卡里的人」+ 2~6 句体量锚定，没有卡就是普通助手，不存在降级提示词）。原「扮演」`mode: 'rp'` 已并入 `'chat'`：读档 / 导入 / 索引在读取时归一，角色卡与历史不动。
2. **风格基调 + 故事设定常驻**：`[风格基调]`（≤120 字）与 `[故事设定（常驻）]`（≤400 字摘要）——地基信息不随摘要合并流失。
3. **世界状态卡**：整卡默认**不常驻**（`includeWorld` 才拼），靠 `recall_world_state` 按需召回；`[当前情势] 地点｜时间｜在场｜伏笔` 那一行已移除——剧情模式每轮 JSON 自报里本就带这些字段（历史消息里还在），再单列一行等于把同一份状态说第二遍，世界卡为空时还只剩三条「（未知）」。
4. **前情摘要栈** `summaries[]`（`trimSummaries` 限长）：**没有摘要就整块不注入**，不留空 system 块、不留「（无）」占位。
5. **启发式注入** `matchEntityTerms` + `heuristicBlock`：玩家话里出现世界卡实体词时，按条数上限带回对应条目；无实体词则零成本不注入。
6. **按需召回**：召回类工具只有 `recall_world_state` / `recall_style_card` 两个（此外还有 `update_memory` 与对话的 `request_image`），客户端以「单次重发」实现（`RECALL_TOOL_SCOPE` 同时决定注入哪一块）。画师工作台对话另有一个 `recall_recent_plot`（取最近 10 条原文）：工具**定义**是 `RECALL_RECENT_PLOT_TOOL`，由 `src/app/painter.js` 挂到 `cfg.tools`；`assemblePainter` 只在 `opts.mode === 'chat'` 分支读 `opts.tools`，据此决定要不要拼「[可用工具]」那一行提示。
7. **最近消息窗口**：已知容量时按 token 动态装（最多吃窗口一半，不设条数上限），未知退回 8 条；装不下的部分由 `compressStory` 压进摘要栈——触发条件就是「这次请求装不下」（再加 70% 预算线兜底），压完保留 35% 窗口，给后续剧情留出增长空间（组装前先查预算、超了先压再组）。

召回结果、工具回传、启发式与强制注入统一**并入本轮 user 消息前缀**（不插中段 system 块，规避兼容层吞中段 system）。

对话有卡（`story.characterCard`）时只额外常驻**角色卡**（`characterCardText`）；关系块（`relationshipBlock`：阶段 / 纽带 / 备注）**不再常驻**——对话模式的上下文里不出现世界卡的任何派生，需要时由模型自己调 `recall_world_state`，或用户点「🧠 注入完整记忆」（`forceInjectBlock` 仍带关系块，那是显式要求）。无卡的对话与剧情模式同样不常驻，避免涨预算。

**用量指示器**（对话输入区常驻）：入口是一枚 34px 的**圆环**（弧长 = 占窗口比例，中心是百分比；10% 以下补一位小数，**不到 0.1% 一律写「≈0%」**——一位小数会把 0.05% 进位成 0.1%，1M 窗口下刚开局正好是这个量级，写 0.1% 等于骗人），点按 / 键盘聚焦展开**明细面板**（非模态，Esc 或点外面关）。只读，与压缩判定同源——`src/core/ctxusage.ts` 用 `estimateRequestTokens(assembleAI1(story, '', opts), toolDefs)` 估算「下一轮请求」的 token（messages + 工具 schema：`body.tools` 那段 JSON 不经过 messages，3~4 个工具就占 500~720 token，只在真下发工具时计入）、用 `compressThreshold(window)` 取自动压缩线（不另写一套估算、不硬编码比例），组装选项走 `src/app/round.js` 的 `buildAssembleOpts` dry 口径（不写回合字段、不消费 🧠 一次性开关、不触发会改 story 的压缩）。估算失败界面显示「—」，原因走 `reportBackgroundFailure` 留 console。

面板里**只有一个百分比**：抬头大字与圆环都是「占窗口」，回答「还剩多少到压缩线」；分段条也按窗口画，底槽剩下的就是余量。图例每一行报**占窗口的百分比**（与抬头同分母，三行相加≈抬头，不出现第二个 100%；精度按数量级自适应，1M 下小值给到三位小数，不会变成 0.0%）。core 仍按 6 层摊分（系统 / 常驻 / 摘要 / 工具 / 历史 / 本轮输入），**分组只发生在展示层**（`readmodel.js`）：图例 3 行封顶——系统与工具（system+tools）、常驻设定、对话消息（history+user+summary）；工具说明与前情摘要缩进成「其中…」子项，只在对应层存在时出现（没装工具就没有工具子行，没压过就没有摘要子行）。子项是被包含的子集，所以顶层各行之和仍等于抬头总量，分段条也照旧按 6 层各自上色。**真有消息没进请求**（条数超出这次能带的量）时，「对话消息」下面补一行「请求内 N 条，另有 M 条未发送」——面板不能自称带上了全部历史。`assembleAI1` 的可选 `opts.trace` 只记录每层占 `messages` 的下标区间，不传时返回值、顺序与性能不变；各层 token 由 `estimateTokensOf` 的**前缀差分**摊分（`C(to) − C(from)`），相邻层首尾相接，因此各层之和恒等于整体估算，估算仍只有一套。分层色只在 `css/tokens.css` 的 `--ctx-*` 定义（复用既有色值，不引入新色相）。

**手动压缩与树**（回合之外，head 已 `sealed`）：压缩成功后必须 `Tree.resyncHead(story)` 再 `saveAll()`——它在 `resyncState` 之外，还按当前 `messages` 重算 head 的 `msgFloor / msgSnap`；否则切分支 / 重进故事会按旧窗口展开，把已压进摘要的消息重新塞回请求。`resyncHead` 只改 head，head 不是叶子时禁止手动压缩（后代各自持有自己的 State 与窗口）。留痕条目走 `Tree.pushLate`，不走 `story.log.push`。

## 7. 评测如何做

`eval/run.js` 只 `require` 纯逻辑模块（`src/core/context.ts` / `store.ts` / `roleCard.ts`），不加载 `src/app/main.js` 与 `src/app/*`，因此**不发任何网络请求**：

- 重放 `eval/mock-story.js` 的 32 回合剧本，与运行时同样地调用 `assembleAI1` / `compressStory`；
- 在第 10 / 20 / 30 回合插入「追问回合」，检查组装出的 prompt 是否命中 5 类探针（角色名 / 时间设定 / 伏笔原话 / 地点细节 / 玩家自己说过的事）；
- `checkHeuristic` 校验启发式注入的命中与「零注入」；`checkCardProfile` 校验角色卡解析（自造 PNG）与画像预算 / 合并 / 本地提取；
- `eval/chat-mode-test.js` 守「扮演并入对话」之后的行为契约：旧值 `rp` 读档归一为 `chat` 且卡与历史完整、对话没有做 / 说 / 导演（旧存档里的内层标记在组装时剥掉）、有卡默认不下发邮件与下单（本对话显式打开才下发）、侧车离线时定时 / 邮件 / 下单三类都不下发；
- 输出总分并与 v0.1 基线（60.0%）对比；低于基线或校验未全中时返回非 0 退出码（CI 据此拦截回归）。

改记忆、压缩、召回相关代码前请先跑 `node eval/run.js`。

注释口径另有门禁：`eval/comments-test.js` 拦「仓库外的编号」（任务书章节号 / 审查条目号 / 屏号 / 阶段号 / 轮次号）与删编号留下的断句残留。规则只有一条——注释写**为什么**，要引用就引仓内文件（本文件 `§4.2` 这类），别让编号成为唯一解释。

失败处理口径另有门禁：`eval/error-policy-test.js` 扫 `src/` 里 try 调用了网络 / 模型 / 存储的 catch，必须有上报出口或说明性注释，并用反向自检守住「扫描器还能失败」；纯逻辑单测 `errorText` / `shortError` / `failureEntry`。口径见 §2.2。

## 8. PWA 与离线缓存（`sw.js`）

PWA 是「装个帽子」，不是「换条路」：`src/pwa.js` 在 https / `localhost` 下注册 `sw.js`，`file://` 直接跳过，**业务代码一行都不用改**。

| 请求类型 | 策略 | 为什么 |
|---|---|---|
| 导航（打开页面） | 网络优先 → 断网回退预缓存的 `index.html` | 网络优先保证「改了立刻生效」，绝不被缓存卡住 |
| 同源静态资源（CSS / JS / 图标 / manifest） | 缓存优先 + 后台静默更新（SWR） | 秒开；内容 hash 文件名本身就是失效开关 |
| 跨域（对话 / 生图 API、字体 CDN） | 不拦截、不缓存 | **API Key 与剧情文本绝不进缓存** |
| 非 GET | 不拦截 | 上传/导入走原路 |

预缓存清单**在构建期生成**（`vite.config.mjs` 的 `irShell` 按 `dist/site` 磁盘真实文件名注入 `PRECACHE`）：接入 Vite 后产物名带内容 hash，运行时用正则从 `index.html` 解析资源的旧做法已经失效（踩过的坑）。`CACHE` 名（`ir-v<版本>`）同样在构建期由 `VERSION` 注入：版本一变就换缓存、`activate` 时清掉旧的，等价于「跟着发布节奏清缓存」。清理**带前缀过滤**（`startsWith('ir-v')`）：站点常挂在 `LiSheng5.github.io/infinite-reading/` 这类共享域名下，同源还有别人的项目，一次激活不能把它们的缓存一起删掉（`eval/platform-test.js` 有可执行检查）。**改前端资源后如果本地看到旧文件，先怀疑 Service Worker**（DevTools → Application → Service Workers → Unregister）。

## 9. 想扩展的话

- **接新的模型服务**：在 `src/core/providers.ts` 的 `ChatProviders` / `ImageProviders` 上注册一个 key，保持签名 `chat(cfg, messages, hooks)` / `generate(cfg, prompt)`；再在设置面板的 provider 选项里加上它。不需要改 `src/app/*` 的业务逻辑。异步任务型服务在适配器内部包掉轮询（`['comfyui']` 就是这么做的：提交 → 轮询 → 取图，对上仍是同步 `generate` → dataURL）。
- **ComfyUI 本地生图（`['comfyui']`）**：参数真源是用户贴的 **API 格式 workflow JSON**（`settings.image.workflow`）——模型 / 步数 / CFG 全在 workflow 里，适配器每次只注入正向提示词、随机 seed、宽高（折 8 的倍数）；负向提示词保留 workflow 原文。节点定位默认自动（采样器 `positive`/`negative` 链接 + 空潜空间节点），`settings.image.nodes`（如 `positive=6, randomSeed=off`）可覆盖。CORS 走 ComfyUI 自带的 `--enable-cors-header "*"` 启动参数（新版还有 origin 校验中间件，Host/Origin 不匹配会 403，同一个参数放行），不需要本地转发。取消只停本地等待、不打 `/interrupt`（ComfyUI 是共享服务）。总超时 10 分钟（低于作画队列的 20 分钟兜底）。
- **视频**：`['minimax-video']`（MiniMax V2）的约定是把**异步任务**拆成分步接口——`submit(cfg, {prompt, image?, mode}) -> {taskId}`、`poll(cfg, taskId) -> {status, url?, error?}`（`queued|running|succeeded|failed|cancelled|expired`）、`generate(cfg, req, hooks)`（= submit + 每 10 秒 poll；`hooks.onTaskId / onStatus / signal`；总超时常量 `VIDEO_TOTAL_TIMEOUT_MS` 默认 15 分钟）。旧约定 `generate(cfg, {prompt, image}) -> {url}` 已不成立：`generate` 恒返回 `{ url, taskId, params }`（`params` 是本次生效的时长 / 分辨率 / 比例，取自设置面板 + `extraParams`）。恢复轮询用 `poll` 续同一 `task_id`（`src/app/video.js`），不在适配器里做。「测试连接」只走只读列任务探测，绝不提交生成任务。新增渠道（可灵 / Vidu 等）只需实现这几个方法并注册 key。浏览器直连被 CORS 拦（2026-10-22 实测 MiniMax 不带 `Access-Control-Allow-*`）时，用 `tools/video-proxy.mjs`（零依赖本地转发：只监听 `127.0.0.1`、转发目标钉死 MiniMax 两个域名〔绝对 URI / 协议相对 URI 一律拒〕、回包只补本机来源的 CORS 头；**不改 sidecar**），把设置里的 Base URL 填 `http://127.0.0.1:4320` 即可；下载 mp4 仍走应用内 remoteUrl 降级，不过代理。启动参数支持「只给上游 URL」（`node tools/video-proxy.mjs https://api.minimaxi.com`），端口 / 上游不合法与端口被占用都给可读报错、不裸崩；转发带上游空闲超时（5 分钟）与断开清理——客户端先断即掐掉在途请求、上游断流回 5xx 而不是崩进程，门禁 `eval/video-proxy-test.js` 用桩上游对账。
- **主题**：`css/tokens.css` 的 `:root` 就是主题入口（颜色 / 时长 / 缓动全走令牌）。当前是白底蓝强调浅色主题；暗色只要再写一套 `[data-theme="dark"]` 的令牌覆盖即可，组件规则里没有字面色。
- **格式与内容**：`.irstory.json` / 角色卡的解析入口集中在 `src/core/store.ts` 与 `src/core/roleCard.ts`，新增字段请同步 `migrateStory` 与 `src/core/schema.ts`。

## 10. 已知边界

- **主库是 IndexedDB**（`src/core/storage.ts` + `src/core/store.ts`），容量由浏览器按磁盘空间分配，不再受 localStorage 约 5MB 限制；但这仍是**本机这个浏览器**的额度，且**不是无限大**——浏览器、设备剩余空间与存储策略都会影响它。旧版数据留在 localStorage 里作为回退快照，不再写入。
- `file://` / `http://localhost` / 未来桌面壳的 origin 各不相同，数据天然隔离，只能靠导入导出搬运（**IndexedDB 也按 origin 隔离**）。
- 浏览器直连第三方 API 会被 CORS 拦，无法在纯前端层面解决。
- **两处重构期停用**（开关都在 `src/core/featureFlags.ts`，与部署形态无关；改回 `false` 即恢复）。

  **判定的分界**：**配置面**（设置侧边栏的分组）与**执行面**（舞台 / 顶栏 / ＋菜单 / 工具注入）必须各自关门——分组锁住只表示配不了，管不住「点了会不会跑」。所以每个停用位都有两套落点。

  **共同的分组锁机制**（两处共用，只写一次）：`settingsForm.js` 的 GROUPS 上给分组加 `locked: <开关>`；`SettingsScreen.svelte` 把它渲染成 `aria-disabled="true"` + `title="测试中，后续开放"` + 一颗 `.nav-tag`「测试中」小标——**不用原生 `disabled`**，Chrome 下 disabled 的按钮不派发鼠标事件，`title` 气泡就弹不出来。点击由 `prefsui.js` 的 `openSettingsGroup()` 里 `groupLocked()` 拦下并 `toast(LOCKED_TIP)`，判定只读 DOM 上的 `aria-disabled`，不另存一份名单。

  **A. 生图 / 生视频：整条链停用**（`IMAGE_VIDEO_DISABLED`）。
  ① 配置面：`g-image`（生图与画风）整组锁——组里全是这条链的东西，锁掉不误伤；
  ② 舞台三个按钮（`#btn-stage-painter` / `#btn-stage-gen` / `#btn-stage-video`，Svelte 里 `disabled={IMAGE_VIDEO_DISABLED}`，`title` 换成 `IMAGE_VIDEO_SHORT`）与顶栏 `index.html` 的 `#btn-manual-gen` / `#btn-manual-video`（静态壳，在 `main.js` 里按 id 关）；
  ③ `round.js` 的 `imageModelReady()` 直接返回 false，`request_image` 不注入，chip 上写「重构中，暂不可用」。
  重构完成后这两个分组仍应保留「🧪 测试中」标题（厂商的接口形状 / 参数名 / 计费变动频繁，不承诺向后兼容）。

  **B. 本地服务三件套（邮件 / 定时主动 / 代下单）：停用**（`SIDECAR_DISABLED`）。
  ① 配置面：`g-tools`（工具与服务）整组锁——**注意这组里还有「生成过程」**（展示思考链 / 下发工具开关 / 降级记录），它跟重构无关，锁整组等于一并挡住。这是权衡后的选择（停用期自用、图省事），不是疏忽；将来若要放开「生成过程」，把它挪出 `g-tools` 再锁。
  ② `features.js` 的 `sidecarFeatureWhy()` 首行返回 `SIDECAR_SHORT`：工具注入（`round.js` 的 `toolInjection`）与对话 chip 的原因都从这一处派生；
  ③ `sidecar.js` 的 `renderFeatureBar()`：`＋` 菜单三个入口 `disabled`、`title` 走 `sidecarOffHint()`（停用期返回「重构中」那句，不叫用户去启动一个没有意义的进程），菜单状态行写「重构中，点了不会生效」；
  ④ `renderSidecarStatus()` 停用期不报「在线 / 未启动」（那会让人以为还能配），改报「状态：重构中，暂不可用」——分组虽已锁，这行仍要正确，因为它也出现在其它读状态的地方。

  **停用期不做的事**：组内不再逐块 `disabled`、不再套 `fold-frozen`、不再有 `data-frozen` 状态标签。理由就是上面那条分界——组进不去，管字段是白费；要恢复时改一个常量，分组自动解锁，不需要把结构改回来。
- **纯静态托管没有本地进程**：GitHub Pages / Cloudflare Pages 上，本地服务三件套、ComfyUI 本地生图、`tools/video-proxy.mjs` CORS 中转（均标注 🧪 测试中）分别依赖本机 Node 进程、本机 `:8188`、本地转发端口，因此不可用。**入口照常渲染、点了明示原因**，这是刻意的：让人看得见能力形态，而不是藏起来。
  文案分支在 `src/core/deploy.ts` 的 `isRemote()`（`hostname` 为 `localhost` / `127.0.0.1` / `[::1]` 或 `file://` 算本机）：`sidecarOffHint()` 远端返回「此环境不可用 + 怎么办」；`providers.ts` 的 `relayAdvice / relayParen / relayFail` 三条 CORS 中转文案同样分支。本机 / `file://` 里文案**逐字保持原样**。
  **注意**：停用期（上一条 A / B）的判断**优先于**这套分支，所以现在这条多数时候走不到：
  - `sidecarOffHint()` 首行判 `SIDECAR_DISABLED` 就返回「重构中」，`isRemote()` 那句在停用期是死代码；
  - 生图 / 生视频原先有两个远端提示节点（`hint-image-env` / `hint-video-env`）和 Base URL 预设的「需本地运行」后缀，随分组锁一起撤掉了，别再按旧写法找它们；
  - 只剩 `providers.ts` 的 `relayAdvice / relayParen / relayFail`（CORS 中转文案）仍会命中——但它属生图 / 生视频链，停用期也触发不到。
  两处恢复（开关改回 `false`）后，这套分支立刻重新生效，不需要改代码。
- API Key 明文存 IndexedDB（详见 [`CONTRIBUTING.md`](CONTRIBUTING.md) 的「安全说明」）。

## 11. 可选本地服务（sidecar）

> 🧪 **状态：测试中（实验性）**。本节描述的能力与接口仍在验证阶段，改动不承诺向后兼容。**只想了解主线（浏览器内的剧情 / 对话 / 生图 / 存储与备份）可以整节跳过**——它的结论不影响 §1–§10。
>
> 前端侧对应的「测试中」开关共四类：生图（`image`）、定时（`schedule`）、邮件（`email`）、下单（`payment`），默认值全为关（`src/core/prefs.ts` 的 `effective(..., 'tools')`），只有在本对话设置里显式打开才注入模型。其中生图不依赖侧车，其余三类依赖侧车在线。相关代码：`src/core/sidecar.ts`、`src/core/features.ts`、`src/core/proposals.ts`、`src/app/sidecar.js` + 整个 `sidecar/` 目录。

**定位**：不是「应用必须有后端」。前端核心照旧纯前端；`sidecar/` 是一个**可选**的本地伴侣进程，只有三项能力靠它：

| 能力 | 为什么必须在侧车 |
|---|---|
| 邮件 | 浏览器无法开 SMTP；收件人白名单与每日上限需要**后端硬校验** |
| 定时主动 | 浏览器定时器只在页面打开时跑；要「重启不丢 + 常驻触发」必须有进程 |
| 购物支付 | 策略必须在**模型改不到的代码层**强制执行 |

> 📄 **纯静态部署（GitHub Pages / Cloudflare Pages）上本节不可用**：没有本地进程可连。入口仍在，会提示「需要启动本地服务」——可以看清功能形态，想真用就本地跑起来（见 §10 已知边界同一条）。

**启动与连接**：

```bash
node sidecar/server.mjs            # 首次启动会打印 token
node sidecar/server.mjs --show-token
```

- 只绑 `127.0.0.1`（局域网不可达），端口默认 `4319`（可用 `IR_SIDECAR_PORT` / `IR_SIDECAR_DATA_DIR` 环境变量覆盖，单测就是这么隔离的）。
- 除 `/health` 外所有接口都要 `Authorization: Bearer <token>`（SSE 例外：先 `POST /api/events/ticket` 换一次性 ticket 再连 `/api/events?ticket=…`，因为 `EventSource` 带不了请求头）；`/health` 只回能力布尔位，前端靠它决定「在线 / 离线」。
- **请求来源两道闸在鉴权之前**：`Host` 只接受 `127.0.0.1 / localhost / [::1]`（否则 403 `BAD_HOST`）——DNS rebinding 的攻击页在浏览器侧与本机同源，连 CORS 都不触发，Host 头是唯一识别点；`Origin` 只接受本机页面（别的站点 403 `ORIGIN_NOT_ALLOWED`），`file://` 的字面量 `null` 不再无条件放行：它与任意站点的沙箱 iframe 在浏览器侧完全一致（实测两边都是 `Origin: null` + `Sec-Fetch-Site: cross-site`），所以改成「带 token / SSE ticket 才回显 CORS，`/health` 与预检例外」。`eval/sidecar-smoke.js` 有反向用例（伪造 Host / 外部 Origin / 无凭据的 null 来源）。
- 前端探测失败即降级：三个功能显示「需要启动本地服务」并禁用（设置里三个分区整体灰显），其余功能不受影响。
- **单进程**：启动时用锁文件 + 端口占用双重检测，重复启动会被拒绝（避免定时触发被跑两遍）。

**存储与真源**：侧车用 `node:sqlite`（`sidecar/data/ir-sidecar.db`）持久化触发器、触发记录、邮件审计与草稿、支付台账与授权范围。**安全项（额度 / 白名单 / 每日上限 / 免打扰时段 / token）的唯一真源是 `sidecar/data/config.json`**，前端设置页只是它的编辑界面（经 `GET/PUT /api/config`），前端本地不保存这些值，模型也没有任何写入通道——这与 SillyTavern（`config.yaml` + `secrets.json`）、Open WebUI（环境变量 + Admin Panel）、LibreChat（`.env` > `yaml` > 面板）三家一致。长期授权范围（mandate）按「月」签发与续签：额度 = 设置里的每月上限、有效期 = 本月（`period_start` / `period_end`），签了窗口的授权过期 / 未开始由策略层直接拒绝（`MANDATE_EXPIRED`）、已用额度只按窗口内统计，前端在下一次购买前确认续签一份新的；没签窗口的旧档保持终身累计口径（`eval/payment-test.js` 对账）。

**工具通道的取舍（v0.6.0 起）**：调度保留 5 个模型工具（`schedule_once` / `schedule_heartbeat` / `schedule_cron` / `list_triggers` / `cancel_trigger`），**只在 `chat`（对话）模式且侧车在线、对应 feature 开启且有 token 时下发**，且模型新建的触发器一律是 `pending_confirm`，需用户在界面上点确认才生效；模型对**已生效的同名触发器**做实质修改（prompt / 规格 / 频道 / 启用位）**直接拒绝**（`TRIGGER_LOCKED`，库里那行一个字段都不动；不改「先覆盖再退回待确认」，否则批准过的 prompt 在用户确认前就已经没了），内容完全没变则保留 `active`、也不推迟 `next_at`。**`source` 不是请求体字段**：`upsertTrigger(input, opts)` 只认进程内 `opts.asUser`，HTTP 路由拿不到「用户在场」的证据、一律按模型处理——否则请求体里写 `source:'user'` 就等于自带一把绕过确认闸门的钥匙（`eval/sidecar-smoke.js` 有 HTTP 级反向用例）。邮件与支付也做成了模型工具（`email_propose` / `payment_propose`），但**只是提案制**：模型发起的一律停在提案卡上，执行必须由用户点「确认」触发（`src/core/proposals.ts` 状态机 + 侧车双层把关）；工具**只在 `chat` 模式 + 侧车在线 + 对应 feature 开启且有 token 时下发**（choice 即便能力齐备也不给；有卡对话在用户未显式打开时也不给，见 `src/core/prefs.ts` 的解析层默认）。用户显式发起的手写邮件 / 下单表单仍是「界面按钮 → 确认弹窗 → 执行」的老路径。因此 `MAX_TOOL_CALLS_PER_TURN` 仍是 2。

**页面关闭时**：侧车到点只把触发**写入待处理队列**（不打扰、不猜）；前端下次打开时按 `SKIP / RUN_ONCE / RUN_ALL` 补跑，补跑时走的是与真实用户消息完全相同的回合链路（合成一条入站消息 → `sendPlayerAction`）。「页面开着」则由 SSE 实时推送 `trigger.fire`。这一处做成了可替换的策略点（见 `scheduler.mjs` 的 `missedPolicy`）。

**测试**：`eval/scheduler-test.js`（虚拟时钟）、`eval/email-test.js`、`eval/payment-test.js`（策略边界）、`eval/sidecar-client-test.js`（客户端的探活 / 退避重连与计时器收口）、`eval/sidecar-smoke.js`（真启子进程走 HTTP）、`eval/frontend-smoke.js`（假 fetch 验离线降级与工具门控），全部接入 `npm test`。
