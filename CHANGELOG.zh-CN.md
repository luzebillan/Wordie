# 更新日志

[English Changelog](./CHANGELOG.md)

本文档记录 Wordie 的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（Semantic Versioning）](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [3.8.2] - 2026-12-25

### 变更

- 重构 **设置 → About** 页面：顶部直接展示应用图标与当前版本号徽章，联动实时更新状态，补充运行环境信息（平台、Electron/Chromium/Node、数据库结构版本、本地嵌入模型）及一键复制环境信息按钮，并展示本地日志统计摘要。
- 重写本地诊断日志系统：改为按天分文件的 JSONL 格式（`wordie-YYYY-MM-DD.jsonl`，单文件超 2 MB 自动递增分片避免 Windows 文件占用重命名失败，保留 14 天 / 20 MB 上限）；启动写入单条含会话 `sid` 的环境头以消除每行重复字段；补全数据库/备份/图片/向量模型/降级 IPC/`unhandledRejection` 等真实事件与错误字段，保留脱敏文件名+行列号堆栈，并将常规快速语料查询降噪至 `debug`。

## [3.8.1] - 2026-12-25

### 新增

- Library 排序新增 **Used Most**，按使用次数（Uses）从高到低排序。

### 变更

- 复习页的 Useful Expressions 合并为「中文语境 → 空格显示英文 Cloze 填空 → 空格显示答案」三段流程，移除中间的语境语义 Hint，并适当缩小中英文字号、保持中文相对更大。

## [3.8.0] - 2026-12-23

### 新增

- 「设置 → Developer」新增复习间隔系数（**Interval Modifier**，`0.5–3.0×`，默认 `1.0`），用于缩放 Review 阶段卡片的 Hard / Good / Easy 复习间隔。

### 变更

- 复习页的 Useful Expressions 改为 ESIT 口译式三段翻转流程：沿用 Sketch Engine / AI 生成 1–2 句英文语境，卡片正面展示去词化、反直译的自然口语中文；第一次按空格显示基于当前语境生成的精简语义提示（8 词以内）；第二次按空格显示卡片背面（表达、释义、nuance、英文原语境）与 4 个评分按钮。旧版 `generate-revision-cloze` 自定义提示词覆写将自动忽略，改由 `generate-revision-exercise` 管理。

## [3.7.1] - 2026-12-21

### 变更

- 复习时后台逐张查询语料，正常返回后无需固定等待即可查询下一张。当前卡片可额外发起一次优先查询，AI 生成仍按设置并发执行。Sketch Engine 超时后不再立即重试，连续出现服务异常时暂停检索，冷却后只探测一次。
- 批量重试统一重新排队，跳过没有匹配语料的卡片。尚未看到的失败卡片会静默移到可复习卡片之后，仍可单独重试。

### 修复

- 复习页现在会显示 Sketch Engine 返回的 HTTP 状态码，仅在访问被拒绝时提示检查凭据。批量重试时，相同错误每批只提示一次，刷新队列也不会把正在重试的卡片误标为失败。

## [3.7.0] - 2026-12-20

### 变更

- Revision 当前填空题和后台预生成的 AI 请求超时均从 15 秒延长到 60 秒，遇到临时故障仍自动重试一次。
- Rewrite 和填空题会提示出错步骤，区分超时、网络、鉴权、额度不足、限流和响应格式错误。本地日志记录 IPC 和后台任务的耗时，不保存提示词或密钥。
- Revision 预生成数量可设为任意非负安全整数，点击 ∞ 可准备队列中全部剩余词条。并发数仍为 1–10。
- Sketch Engine 随机抽取最多 30 条候选语料。复习时通过本地指纹避开近期用过的语料和题目，重启及 Forgot、Hard 重练后仍有效。生成重复题目时会请求 AI 重写一次。
- 移除复习卡片上方的来源行，统一卡片上沿。Daily Words 图片显示在中文上方，Ready Version 英文译文与中文字号一致。AI 替代提示 3 秒后或翻到答案时消失。

### 修复

- 修复设置页和启动时加载更新器失败的问题，检查更新时读取偏好不再依赖提示词文件。

## [3.6.1] - 2026-12-18

### 修复

- Rewrite 纠错和润色的单次 AI 请求时限延长至 180 秒。超时提示会标明具体步骤，本地请求失败日志记录步骤、模型和耗时。

## [3.6.0] - 2026-12-17

### 新增

- 默认在本地保存启动、更新和错误诊断日志，可从「设置 → 关于」打开日志文件夹。最多保留 5 个文件，每个 2 MB。

### 修复

- 更新器初始化异常现在会返回带有失败阶段的更新错误，避免误报为 IPC 参数校验错误。

## [3.5.0] - 2026-12-17

### Changed

- 精简 Daily Words 和 Ready Versions 的中英文及图片字段标题。可选提示移至空输入框内，图片不再标注可选。
- 新建卡片恢复大号输入框与纵向分类选项。复习恢复宽卡片和四个大评分按钮，Glossary 和 Ready Versions 逐卡随机选择中英文出题方向。
- 复习默认逐张提前准备 5 道填空题。Sketch Engine 临时故障自动重试一次，失败卡片自动后移一次，跳过仍保留在本轮队列。纯 AI 兜底需在开发者设置中主动开启。

### Removed

- 移除 v2 数据库自动转换和升级界面。检测到旧版数据库时，Wordie 会在写入前提示并退出。v3 备份恢复功能保持不变。

## [3.4.0] - 2026-12-17

### Added

- 在「AI & Models」中可手动查询 New API 服务商返回的账户或密钥剩余额度，查询不会调用模型生成文本。
- 开发者设置新增填空题预生成数量（0～10，默认 3）和并发上限（1～10，默认 2）。预生成数量设为 0 时只生成当前题。

### Fixed

- 修复复习队列刷新时跳过已缓存题目、超出预生成范围继续调用模型的问题。

### Changed

- 开发者设置中的 Sketch Engine 语料条数上限改用带加减按钮的数字框，范围仍为 1～3 条。

### Removed

- 移除复习时填空题就绪的提示音。

## [3.3.0] - 2026-12-17

### Added

- Revision 默认启用 Sketch Engine，每次挖空默认参考 1 条语料，可在设置的 Developer 页调整为 1–3 条。语料不可用时会提示并继续用 AI 生成。AI & Models 可验证语料库访问权限并显示最近成功验证时间。
- 在设置的 About 页开启开发者模式后，可调整 Rewrite 候选上限（20–200，默认 100）、最低相似度和流水线诊断面板。最低相似度同样限制同义词、补位和备用检索。留空可保留原有召回效果。

### Changed

- Essentials 替代 Pure Listener，支持复制完整修正稿，点击高亮可定位时态、指称与冠词、搭配三类英文解释。旧的 Pure Listener 自定义提示词不再生效。AI Version 保留完整正文与复制功能，默认收起 Key Improvements。
- 新建卡片时优先显示完全匹配项，输入时仅查本地文字，生成后补充语义匹配。可点击预览或直接记录一次遇见。LLM 精筛默认关闭。
- 调整 New Cards 标签页顺序，恢复多行 Context。Useful Expressions 保留用户选择的 Style 和可选 Nuance。升级时从当前数据库和全文索引移除历史 Examples，导入旧备份时也会忽略该字段。
- Daily Words 支持纯图片或图文生成，可点选推荐并追加候选。Glossary 将已选标签用于生成，Ready Versions 保留用户选择的类型。
- 恢复侧栏导航顺序和今日首次作答正确率。已完成卡片按张去重，重启后保留当天待重背的卡片，凌晨 3 点自动换日。统计通过索引聚合，无需加载卡片正文。
- AI & Models 分开保存两组连接配置，验证 Sketch 时保留尚未保存的 AI Key。强调色在浅色和深色主题下均生效。Escape 固定关闭弹窗，快捷键提示跟随自定义绑定。
- 普通模式可复制提示词、确认恢复单项默认值。开发者模式可编辑提示词或确认恢复全部默认值。
- Rewrite 直接展示完整改写稿，可开启行内对比、复制纯文本或点击高亮预览卡片。在卡片预览里可手动增加遇见、使用和复习次数，生成与复制不会自动计数。
- 移除未生效的 Rewrite 除数设置。相似卡片检索可单独按百分比调整。常规偏好改为即时保存，更新选项移至 About。

## [3.2.0] - 2026-12-16

### Added

- 在 Practice → Rewrite 结果面板新增可折叠的 **Inspect Pipeline（流水线诊断）** 面板与一键 **Copy JSON** 导出功能（`PipelineInspector`）：完整追踪并展示每次 Rewrite 的四阶段漏斗明细（Pass A 模型耗时/Token 及保留或因跨纠错失配被丢弃的 `intents`、Useful Expressions 卡片总数与单 Query Top-5 命中、最终候选池的卡片得分与召回通道、Pass B 原始输出，以及后置校验器的词元比对判决），并内置 **Why Not Card X?（单卡反查探针，`probe-rewrite-card` IPC 通道）**，支持按表达、中文释义或 `#id` 即时反查Useful Expressions 卡片在本次检索中的排名、最近意图、同义词/词面重叠情况及落选阶段。
- 在 Library 顶部工具栏新增紧凑图标样式的**排序下拉框**，默认按最新创建在前（`Newest first`），支持切换 `Oldest first`、`Expression (A–Z)`、`Due soonest`。
- 新增主窗口大小、位置与最大化状态持久化（`userData/window-state.json`、`src/main/boundary/fs-archive/window-state.ts`）：启动时自动恢复上次窗口尺寸与状态，钳制最小宽高，并在外接显示器移除导致坐标越界时自动居中回退。

### Changed

- Rewrite 只从 Useful Expressions 中挑选候选卡片。主检索的候选上限从 30 提高到 100，备用检索仍为 20。没有此类卡片时，保留语法纠错并跳过词汇润色。
- 重构 Library 大词库（2000+ 张卡）的查询与渲染架构：新增 `query-library-cards` 分页查询 IPC 通道，将全部筛选条件、FTS/操作符检索、排序及 `GROUP BY state` 阶段统计下推至 SQLite 执行；`cards-repo.ts` 常规读卡查询不再读取 `embedding_blob`；在 Grid 与 Table 视图中引入虚拟滚动 + 触底无限加载（`useVirtualRows`）并对卡片/表格行做 `React.memo` 隔离；移除了无实际用途的 `Select Visible` 全选按钮。
- 全面升级 Practice → Rewrite 的候选词召回与润色策略（`rewrite-pass-a.txt`、`rewrite-pass-b.txt`、`src/domain/rewrite/trace.ts`）：Pass A 改为输出**去语境化的词典风格释义**（剥离草稿主题名词，避免实物名词淹没跨领域通用表达）；检索池改为**按 Intent 轮询保底（Round-Robin）**分配名额，并将同义词补充通道收紧为**单条同义词高词元覆盖率匹配**（消除 `harm → self-harm`、`effect → Base Effect` 等单词撞词噪声）；Pass B 在守住防字面撞词与事实保真红线的基础上，鼓励对平白表述进行地道习语与语域升级。

### Fixed

- 修复 Glossary 因大小写差异重复创建分类的问题。AI 推荐、保存卡片和手动新增分类时会沿用已有分类的拼写。若多个历史分类匹配且无法确定唯一结果，会提示前往「设置 → 分类」处理。
- 修复英文词元器（`src/text/lang/en.ts`）与后置校验器（`src/domain/rewrite/trace.ts`）缺陷：保留固有双写字母词干（如 `missing → miss`、`calling → call`、`passing → pass`），补全常用英语不规则动词词形还原表，并为纯停用词构成的短语卡（如 `back-to-back`、`come up with`）增加词面 Token 校验兜底，消除 `rw21cCardMismatch` 死锁。
- 修正窗口标题栏最大化后的「向下还原（Restore Down）」图标前后层方向颠倒的问题（`Titlebar.tsx`）：前景完整方框改回左下角、被遮挡的后景方框位于右上角，与 Windows 原生窗口控制栏一致。

## [3.1.3] - 2026-12-15

### Fixed

- 修复 Glossary AI 生成即便修改自定义 Prompt 仍不断新建 taxonomy 标签的问题（`card-service.ts`、`prompts/generate-glossary.txt`、`src/shared/contracts/prompts.ts`、`GlossaryForm.tsx`、`GlossaryTaxonomySelector.tsx`）：通过新增占位符 `{{existingTaxonomy}}` 向模型注入完整的 `Domain: fields` 现有分类树（同时保留 `{{existingDomains}}` 兼容旧自定义 Prompt）；放宽 `suggestedTags` 校验允许返回 `[]`；当用户已手动选中标签时点击 AI 生成不再覆盖或追加建议标签；并在已选标签区对尚未存在于词库分类中的新标签以 `New` 徽标高亮提示。
- 跨页面切换状态保留：在 `WorkspaceStateProvider` 中保留 Practice（Rewrite / Pure Listener / AI Version 的草稿、当前 Tab、返回结果、已应用词汇替换及进行中的 LLM 请求，并在侧栏显示草稿/运行状态圆点）、Library（筛选条件、Grid/Table 视图模式与滚动位置，切回时静默刷新最新卡片数据）以及 Revision（当前复习队列、会内重排卡片、撤销栈、翻面/正反面方向与 Cloze 预取状态；仅在队列已空或跨凌晨 3:00 逻辑日切回时自动重新拉取到期卡片）。
- 修复拖拽导入备份与 Daily Words 拖拽上传图片体验（`useFileDropZone`）：在设置 → 数据与备份（`ImportBackupSection`）中增加明确的虚线拖拽区并在拖入 `.wordie-backup.zip` 后直接弹出导入确认框；将 Daily Words 拖拽上传热区扩大至整个图片区域；通过深度计数 `dragEnter`/`dragLeave` 消除拖过子元素时的高亮闪烁；在 `ipc-client` 中捕获 `getPathForFile` 异常避免静默失败，并在窗口层（`App.tsx` 与 `main/index.ts` `will-navigate`）拦截未处理的文件拖拽以防误触发页面导航。

## [3.1.2] - 2026-12-14

### Fixed

- 修复 v2→v3 自动启动升级在遇到早期浮点数间隔（`interval` 为小数）时报错 `[FS_ARCHIVE_ERROR] Invalid previousState: interval: Expected integer, received float` 的问题：对 `cards` 与 `review_logs.previousState` 中的非负浮点 `interval`/计数四舍五入取整，将低于 `1.3` 的旧 `easeFactor` 钳制为 `1.3`，容忍 `previousState` 中缺失或为空的 `state`/`lapses`，并规范化非标准 `review_logs.rating` 值。

## [3.1.1] - 2026-12-14

### Fixed

- 全面加固正式版 Wordie v2.x（`v2.0.0`–`v2.3.2`）到 v3 的自动启动升级兼容性：`card_tags` 表不存在时从 `cards.label` 解析 Glossary 术语标签；兼容缺失 `settings`/`review_logs` 表的数据库以及可为空的日期、`style`、句法分类、`rating` 与 `previousState`；解析 `config.json` 中 JSON 字符串格式的 `customShortcuts`（含旧版 `E` 键冲突迁移）并过滤空串/越界配置项，避免升级后设置页与 AI 请求校验报错；容忍 v2 自由文本框卡片中的多余空行与换行（无法恢复的损坏卡片按 `malformed_v2_card` 单卡跳过而不中断整库升级）；预检 v2 缓存图片文件头魔数（自动修正扩展名错存为 `.png` 的真 JPG/WebP 图片，并将 AVIF/损坏图片降级进 `clearedImageRefs`）。

## [3.1.0] - 2026-12-14

### Added

- 启动时幂等注入 10 个默认术语 Domain / 55 个初始 Field 分类（通过 `db_meta` `taxonomy_seeded` 仅执行一次，保留用户后续自定义删改），并新增 `restore-default-taxonomy` IPC 通道与「设置 → Taxonomy → Restore Defaults」一键补齐默认分类按钮。
- 注册 Electron `local-asset://` 本地图片协议（`local-asset-protocol.ts`，严格校验文件名与文件头魔数），并在 Daily Words 新建表单、词卡预览弹窗及 Revision 复习页渲染实际图片缩略图。
- 新增 `list-ai-models` IPC 通道（调用 `GET {aiUrl}/models`），并将「设置 → API」中的 AI Model 输入框升级为可搜索下拉选择框（`AiModelCombobox`），支持自动/手动拉取模型列表、关键字过滤、键盘导航，以及在服务商不支持 `/models` 接口时保留手动输入兜底。
- 新增中文更新日志（`CHANGELOG.zh-CN.md`）。

### Changed

- 重构词库筛选栏（`AdvancedFilterBar`），彻底移除底部平铺的术语标签墙，固定为紧凑两行布局，并在卡片类型选择器右侧增加上下文子筛选：`All kinds` / `Glossary` 显示两级联动 **Domain → Field** 下拉框（默认隐藏 0 卡标签，无术语卡时不展示，支持直接按大类筛选），`Useful Expressions` 显示 **Style**、`Ready Versions` 显示 **Category**、`Daily Words` 显示 **With image** 筛选。
- 全面统一并优化 New Cards 制卡体验：重构 `GlossaryTaxonomySelector` 为两级「Category 下拉 + 当前领域 Field chips + 行内 `+ Field` 新增 + `Assigned` 已选区」并支持一键跳转「设置 → Taxonomy」；将 `RegisterStyle` 全链路收口为 `General` / `Formal` / `Informal`（启动时自动兼容转换旧 `Academic`/`Written`/`Spoken` 数据）并改用横向 Pill 单选按钮；Ready Versions 分类默认选中 `Noun Phrase` 并改用横向 Pill 单选；将 Daily Words 图片区上移至正面区域；4 类表单及新建弹窗的 AI 生成按钮统一命名为 **Back Side**，并恢复两段式 `Ctrl+Enter`（背面为空时触发生成，非空时保存）。
- 抽取公共 `useBackdropDismiss` Hook 统一弹窗遮罩关闭行为（仅当 `pointerdown` 与 `pointerup` 均落在遮罩层时才关闭，彻底避免拖选文本误触）：为设置弹窗（`SettingsModal`）开启点击外部关闭，并为新建词卡（`NewCardModal`）与词卡编辑弹窗（`CardEditForm`）按是否修改（`isDirty`）分流——未输入/未改动时支持点击外部关闭，有未保存改动时自动锁定防止误丢草稿。
- 将设置页、词库筛选栏、新建词卡及词卡编辑弹窗中的所有原生 `<select>` 下拉框统一替换为基于 Portal 定位的 `CustomSelect` 浮层组件（自动适配浅色/深色/Monochrome 主题、防容器裁切与键盘导航），并同步打磨 `AiModelCombobox` 使其视觉体系完全一致。
- 默认 OpenAI 兼容 AI API 地址（`aiUrl`）从 `https://bboluo.com/v1` 更改为 `https://bak.cabo.lol/v1`。
- 将右上角常驻的「检查更新」按钮与浮动更新横幅替换为按需出现的标题栏胶囊按钮（仅在检测到新版本时显示：`vX.X.X available` → 下载进度条 → `Restart & Update`）。
- 打包版本启动时自动静默检查更新（`src/main/index.ts`），并将手动检查更新与当前版本号展示移至「设置 → General → Startup & Updates」。
- 启用 Windows NSIS 一键静默更新安装并在完成后自动重启（`electron-builder.json`、`quitAndInstall(true, true)`）。
- 仓库维护流程从重写期分步简报（`S-xxx`）与文件锁清单切换为轻量维护模式（`AGENTS.md`、`CHANGELOG.md` 与精简 CI）。

### Fixed

- 修复离开 New Cards 页面或切换卡片类型 Tab 时未保存制卡草稿丢失的问题：在会话内通过 `NewCardDraftsProvider` 保留 4 种卡片草稿、当前选中 Tab 及进行中的 AI Assist / 图片上传状态，并在有未保存草稿的卡片类型 Tab 与侧边栏 New Cards 入口显示圆点提示。

## [3.0.0] - 2026-12-14

### Added

- 基于 Electron、React 19、TypeScript（`strict`）、SQLite（`better-sqlite3` + Kysely）和本地 ONNX 向量模型（`paraphrase-multilingual-MiniLM-L12-v2`、`q8`）完成 v3 桌面端重写。
- 统一 4 类词卡库（`Useful Expressions`、`Daily Words`、`Glossary`、`Ready Versions`），支持 FTS5 + 语义向量混合检索、自定义术语分类体系以及自包含 `.wordie-backup.zip` 备份/恢复。
- 标准 4 按钮 Anki SM-2 间隔重复复习（`Forgot`、`Hard`、`Good`、`Easy`）、会话内撤销、行内编辑（`Ctrl+E`）以及有界 LLM 完形填空预取。
- 双阶段 Practice Rewrite 改写流水线，包含结构化 LLM 校验、双通道候选检索、Pure Listener 与 AI Version 辅助视图。
- 启动时自动完成 v2→v3 数据库与图片资源迁移（保留本地 API Key 与 SRS 复习历史）。
- 跨平台 `electron-builder` 打包配置，内置离线 `q8` 模型与 GitHub Releases 自动发布工作流。
