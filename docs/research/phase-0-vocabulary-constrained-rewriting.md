# Personalized Vocabulary-Constrained Rewriting for Second Language Learners

**面向二语学习者的个性化词库约束文本改写 · Phase 0 文献综述与研究设计**

| 项目 | 记录 |
|---|---|
| 研究对象 | Wordie Practice → Rewrite，英语写作，私人 Useful Expressions 词库 |
| 文献检索截止 | 2026-12-17，首版 |
| 工程参照 | v3.4.0，`3c28e65`。历史评测与用户早期 Inspector 记录分别处理 |
| 范围 | 33 篇原始研究，含 30 篇查阅正文相关章节、3 篇仅核对期刊摘要。另核对项目文档、公开样本和评分代码 |
| 阶段状态 | Phase 0 完成。下文的基准、实验和产品方向均为提案，尚未运行新的模型实验，未变更产品契约 |

[核心问题](#question) · [方法](#method) · [Wordie 证据](#case) · [写作辅助](#writing) · [检索](#retrieval) · [生成](#generation) · [质量评价](#evaluation) · [学习迁移](#learning) · [实验设计](#experiments) · [检索记录](#log)

<a id="question"></a>

## 1. 项目要回答什么

> 写作者已经有了要表达的意思，也积累了一批想学会的表达。哪些表达能自然用在这篇草稿里？允许重组句子后，还能自然地多用多少个表达？如何证明作者的意思没有被改掉？

**首要建议是先做两组对照。** 第一组把人已确认可用的卡片及其落点直接交给改写器，测它能否写好。第二组保持改写器不变，让系统自己从词库找卡和落点。两组的差距衡量“发现机会”还有多大改善空间。再固定同一批机会，比较局部调整和整句重构。这样才知道下一个工程周期该花在检索、生成还是校验上。

### 1.1 五个影响技术路线的判断

| 判断 | 依据与边界 | 对下一步的影响 |
|---|---|---|
| 检索应同时回答“用哪张卡”和“用在哪里” | PiC 中，正确抽出短语和找到正确位置的表现相差很大 [R4](https://aclanthology.org/2023.eacl-main.1.pdf#page=8)。IdioLink 也发现主题相似会干扰含义匹配 [D1](https://aclanthology.org/2026.emnlp-main.1912.pdf#page=8) | 对同一卡片保留多个可能落点，单独量化位置损失 |
| 先定位有价值，提前锁死短片段有风险 | PIE 和 Auto-IDEA 的定位、目标表达使用、流畅度并不同步 [W4](https://aclanthology.org/2021.mwe-1.5.pdf#page=8)、[W5](https://aclanthology.org/2026.acl-long.555.pdf#page=9) | 将定位当作改写提示，允许在相邻句组内重构 |
| 扩大候选池和预生成替代表达都要做对照 | 检索扩展有正反证据 [D2](https://arxiv.org/pdf/1904.08375#page=4)、[D3](https://aclanthology.org/2024.findings-eacl.134.pdf)。排序对顺序可能敏感 [R5](https://aclanthology.org/2024.naacl-long.129.pdf#page=5)、[R6](https://aclanthology.org/2026.acl-short.68.pdf#page=5)、[G3](https://aclanthology.org/2024.emnlp-main.850.pdf) | 保持候选预算一致并打乱顺序，另测全库分批审阅 |
| 一处可以有多个好答案，一篇只能选择其中一部分 | 不同人会给出不同替代建议 [W2](https://aclanthology.org/2023.findings-acl.712.pdf#page=4)、[W3](https://aclanthology.org/2021.naacl-main.345.pdf#page=4)。Wordie 还存在落点冲突 | 机会按命题分组，同组备选不累加进必达目标 |
| 好改稿与学会表达要分别验收 | 同稿修订、受控回忆和新题独立产出所需证据不同 [L1–L6] | 先评成稿，再开展延迟、无辅助的新题写作试验 |

### 1.2 任务的边界

输入是原稿、可追溯的纠错稿和当次词库快照。每张卡要区分表达形式、目标义项和合适的用法。输出是完整改稿及其来源映射。研究阶段把一次**机会**记录为「原文命题及位置、卡片义项、能成立的示例改写」。只说两者相关，尚不足以确认机会。

- **L1 直接替换**，如 `dismiss their concerns` → `brush off their concerns`。仍需核对态度和语体。
- **L2 局部句法调整**，如 `The delays seriously harmed morale.` → `The delays took a heavy toll on morale.`。允许改变动词配价、介词、修饰和词形。
- **L3 句子或相邻句组重构**，如 `The response was inadequate. There was a great deal of room for improvement.` → `The response left much to be desired.`。允许重组主语、合并分句，但要检查信息、强调和指代是否保留。

以上均为本报告构造的说明例，未用作模型结果。项目目标是至少具备 L2，允许 L3。在事实、情态、立场、语义强度和自然度合格的成稿中，优先选择恰当引入不同词库表达更多的版本。原本已正确使用的同义项不计新增。重复使用一张卡不重复得分。若只能靠生造新事实来容纳卡片，就应保留原句。

**潜在研究贡献**在于联合考察开放草稿中的位置发现、私人词库中的可选表达、跨句一致性和后续独立使用。所查工作的覆盖范围有交叠，本轮没有发现同时满足这些条件并给出完整实证的工作。不能据此宣称学术首创。

<a id="method"></a>

## 2. 如何查阅和筛选

这是一份按研究问题组织的范围综述。采用结构化检索、沿引文补查、按任务比较和直接核对原文的方式。没有预注册、双人独立筛选或覆盖所有数据库的导出记录，不主张穷尽全部文献，也不合并异质任务的效应量。

| 研究问题 | 纳入的文献组 | 核查重点 |
|---|---|---|
| 能否主动找到改写位置并选择私人词表中的表达？ | W1–W8，共 8 篇 | 是否预先给位置、允许多少回答、是否处理多词表达、候选是否来自限定词表 |
| 如何跨过主题相似和字面错配？ | D1–D3、R1–R6，共 9 篇 | 查询方向、粒度、负例、候选范围、排序和代价 |
| 能否兼顾词汇控制与句法自由？ | G1–G6，共 6 篇 | 必用或可选、可否添加内容、改写范围、评价对象 |
| 如何发现丢义、增义和不自然？ | E1–E4，共 4 篇 | 人评单位、指标相关性、错误分类、评审偏差 |
| 当次建议能否转化为主动词汇？ | L1–L6，共 6 篇 | 学习者、干预、任务提示、时间间隔、独立迁移 |

**检索途径。** 以英文检索公开网页、ACL Anthology 论文及会议记录、arXiv 论文与全文检索结果，并回查期刊出版页。重点检索 2023–2026 年，向前追溯任务定义、反向词典、词汇学习等原始工作。最早纳入 1998 年研究。检索式与结果口径见[附录](#log)。同一工作的预印本、会议页和 PDF 合并，优先采用正式出版版本。D2 按预印本列出。

**纳入标准。** 原始数据、基准、方法实验或学习者研究须能回答上表至少一个问题。优先选择英语真实语境、明确任务定义、可核查实验和能推翻简单假设的证据。保留与目标相邻的翻译、中文成语、信息检索和文本简化研究，并在正文说明外推条件。排除产品宣传、仅有二手解读、无法确认来源的数值、重复版本，以及只做翻译或词义分类且无法提供可迁移方法的工作。

**阅读口径。** 每条研究记录核对任务、数据、干预或方法、结果与适用限制。编号指向各节末的原文及表号或章节。只读摘要的条目标为“摘要”，用于定位问题。正文中区分作者报告、项目观察和待验证推论。语言模型参与文献检索与整理，未向外部模型提交个人词库或原稿进行新评测。研究可能偏向英文、公开可索引资料和 ACL 系列论文，对未公开系统、教育数据库付费全文及非英语论文覆盖有限。

<a id="case"></a>

## 3. Wordie 已有证据能说明什么

### 3.1 三份记录要分开读

| 记录 | 输入、词库及结果 | 能断言的事 | 尚不能断言的事 |
|---|---|---|---|
| 早期 [S-102c 实验](../spike/S-102c-results.md) | 50 个公开样本的参考纠错稿、1,066 张混合卡。P2 命中 25/31，P3 与全库 P4 都为 26/31。空气污染例文四组均 0/2 | 这篇例文即使提供全库也没有命中标注。P4 全组无校验拒绝，不能用“全被校验拦了”解释 | P3、P4 命中总数相同不代表命中了同一批位置，也不证明当前模型或分批审阅的上限 |
| 项目所有者提供的早期 Inspector 单次记录 | 12/12 意图保留。2,186 张混合卡中 UE 610 张，最终 30 张。用户报告九项参考均未入池。Pass B 为 0 条原始编辑，校验接受 0 条 | 这次没有编辑可供校验。即使卡片适合，未进候选池也无法被合法采用 | 没有完整逐卡分数、模型重复实验或历史库快照，无法把每次漏召回归因于同一环节。九项参考也不等于九项必须替换 |
| 当前 [v3.4.0 规格](../SPEC.md) 及 [ADR-0011](../adr/0011-rewrite-useful-expressions.md)、[ADR-0012](../adr/0012-rewrite-retrieval-limits.md) | 仅 Useful Expressions。主路径默认上限 100，可设 20–200，可选最低相似度。无有效意图时才走上限 20 的滑窗路径 | 入选资格、容量、拒绝原因已变化。早期记录中的 `far-reaching implications` 标为 Ready Version，现行范围不含该卡 | 不能把早期 0 次替换或 610 张卡当作当前版本的新测量 |

[公开样本](../../eval/rewrite-visible.json) 实际包含 50 篇、31 个目标位置，其中 **13 个**标为 Useful Expressions。按原混合卡目标直接评现行系统，即使 13 个全部命中，旧口径召回率也只有 13/31 ≈ 41.9%，低于 [ADR-0006](../adr/0006-rewrite-test-set-design.md) 的 50% 门槛。这是分母与资格范围不一致的算术后果，前提是沿用同一旧库与卡片映射。历史集仍适合作回归诊断，旧门槛不应被悄悄放宽。

**还有一个更隐蔽的问题。** [旧评分实现](../../test/harness/rewrite-eval-runner.ts#L81) 通过卡片 ID、位置交叠或片段包含关系识别命中，另查词元和编辑区间。它不能判断新增的因果、态度和语气。没有返回编辑时，精确率的空分母按 1 处理，仍有独立召回门槛。[历史实验表](../spike/S-102c-results.md) 中单篇 `0 / 1` 的含义是召回为零、精确率按空集约定记一。新报告应把零输出时的精确率标为“无可评编辑”，同时报告机会数和零输出率。

### 3.2 以 brush off 为例，逐层追踪

1. **发现。** 用户记录提取了 `neglect`，并生成 `ignore / disregard / overlook`。`12/12 kept` 表示生成出的片段能在纠错稿中找到，未衡量尚未被发现的位置。
2. **召回。** 目标卡释义含 `ignore`。当前[同义词通道](../../src/domain/rewrite/trace.ts#L204)比较同义表达与卡片表达的实词词元，不能直接利用该释义命中。向量通道仍可能利用释义。这给出可隔离的实验变量，不能据此断言加上该匹配一定会入选。
3. **配对。** 同一实现把“任一位置命中同义词”记为布尔值，却把最高向量分的位置作为唯一 [suggestedFor](../../src/main/services/rewrite-service.ts#L198)。两处可能不同。即便卡进池，也应检查模型看到的定位是否正确。
4. **改写。** `brush off` 暗示把事情轻轻带过。`neglect` 也可能只表示疏忽。若作者指“我们不能再对这些影响不以为然”，可以试写 `We can no longer brush off the effects of … on air quality.`。若作者只批评监测不足，这个改法可能加重主观态度。标注时保留条件。
5. **校验。** [检索](../../src/domain/rewrite/trace.ts#L187)和[末端校验](../../src/domain/rewrite/validate.ts#L67)都可能因原片段与卡片有一个实词词元重合而排除。以 `the right to boast → bragging rights` 为例，`right/rights` 共享词元，完整表达却是新增的。反向条件也偏宽，替换结果出现卡片的一个实词不代表完整使用了该表达。两个方向应分开测 [W6](https://aclanthology.org/W18-0905.pdf#page=7)。

### 3.3 如何使用这九条参考

下表是供标注者讨论的语言判断，未作为金标准。用卡片的表达和义项关联快照。例如旧集 `brush off` 是 #483，用户记录为 #977，同一数字 ID 也可能在不同库指向不同卡。

| 候选 | 首轮处理 | 需要保留的语义区别 |
|---|---|---|
| brush off | 优先试写 | 疏忽与主动轻视 |
| across the board | 条件试写 | 指所有人、各个地区还是各类对象，是否丢失 `might` |
| come to the fore / tangible | 同一位置的竞争方案 | 问题凸显、影响可感和能见度变化是不同解释。原句含糊时先保留歧义 |
| reverberate | 需上下文支持 | 广泛影响是否确实包含持续传导的意味 |
| far-reaching implications | 资格对照 | 该快照中属于 RV，且潜在后果和已发生的影响有别 |
| endemic | 语义强度反例 | 空间普遍不蕴含长期固有 |
| wreck havoc | 词库质量反例 | 先复核卡面与惯用形式 `wreak havoc`，再检查是否夸大破坏 |
| what be at stake for | 结构与语义反例 | 需明确潜在得失，且卡面是待实例化的句式。泛指有风险并未指明何物有失去的危险 |

**评测污染提示。** 当前 [Pass A](../../prompts/rewrite-pass-a.txt) 已用空气污染中的 `neglect` 举例，[Pass B](../../prompts/rewrite-pass-b.txt) 也直接给出 `affecting everyone` 等替换示例。此文适合演示、排错和回归，不可再作为未见文章证明泛化。旧集的正例构造还刻意限制实词重叠，天然测不到许多部分重叠的合理替换。

<a id="writing"></a>

## 4. 从固定词表到自由写作中的表达选择

### 4.1 指定词表有多大帮助

Saberi 等 [W1](https://aclanthology.org/2020.coling-main.196.pdf#page=3) 从学术词表取候选，用上下文模型排序。在候选规模固定为 20 的比较中，正式程度过滤令精确率从 20.91% 增至 34.22%，召回率从 17.94% 降至 15.52%。正式程度有助于该任务的筛选，同时付出了漏选的代价。Wordie 卡片可能属于日常口语、演讲或学术写作。值得验证的是语体与本篇文章是否协调，不能把“更正式”作为统一的质量定义。

Par4Sim [W7](https://aclanthology.org/C18-1028/) 把用户在简化任务中如何选择候选反馈给排序器。在第 9 轮同一测试批上，仅用第 1 轮训练数据和累积前 8 轮数据的 nDCG@10 分别为 63.48 与 75.70（论文的百分制）。这是多人、跨轮次的简化排序实验，无法证明单个用户有足够历史数据做偏好学习。对 Wordie，更早应记录用户是觉得语义不对、语体不合，还是想保留自己的写法。三种弃用不宜都作为负样本。

### 4.2 如果没有人告诉模型要改哪个词

Smart Word Suggestions [W2](https://aclanthology.org/2023.findings-acl.712.pdf#page=4) 直接让系统发现可改善位置，并对替换建议评分。人工集在 1,000 句中有 7,027 个目标和 16,031 条建议，多词短语只占目标的 3.8%、建议的 3.3%。真实作文与分开计分值得继承，但短语和整句需要增补。对已指定位置，Swords [W3](https://aclanthology.org/2021.naacl-main.345.pdf#page=4) 合并人类提出的候选和词典备选，再请评审判断自己在该语境中是否愿意使用。主动想出来和看到后认可，能得到不同的可接受集合。

这两种标注相结合，可以减少只照顾某个系统的风险。先让评审看原稿独立找位置，之后再展示匿名混合的「位置、卡片、完整改句」供判断。无法判断的例子保留为未决。由系统额外发现且经确认的好改法应计入精确率，单独报告相对冻结机会集的新增发现。

### 4.3 由普通英语找习语，方向决定了难度

PIE [W4](https://aclanthology.org/2021.mwe-1.5.pdf#page=8) 收录 823 个表达、862 个义项、5,170 对句子。作者训练分类器判断句子与候选是否匹配，再用序列标注定位要删的部分，最后生成句子。普通句找习语的检索准确率为 0.27，反向给习语找义项为 0.96。两向候选空间不同，不能把差值解释为单一因果效应。每方向抽 100 句做人评，管线在普通句转习语的目标使用得分比 BART 高，流畅度却是 5.1 对 5.9（六分制）。若只统计用了几张卡，会错过这项代价。

Lai 与 Nissim [W8](https://aclanthology.org/2022.coling-1.519.pdf#page=6) 在多种修辞形式间生成，使用分类器评估目标形式是否明显。在普通句转习语的表 4 中，PT-to-FT 相比 BART-Single 的目标形式分更高（0.769 对 0.711），BLEU 却更低（0.765 对 0.791）。两种指标都无法独立判断是否恰当地使用了**指定卡片的指定义项**。该研究复用了 PIE 来源的句对，不能把两篇看作独立样本上的重复验证。

### 4.4 定位、重构和用卡核验

Auto-IDEA [W5](https://aclanthology.org/2026.acl-long.555.pdf#page=9) 先生成定位与改写训练标注，再微调模型。主实验是中文成语，英语扩展实验使用 EPIE。表 5 中 Qwen3-8B 的定位 F1 从 0.5883 升至 0.8374，BLEU-4 也上升。Llama3-8B 的定位 F1 按原表从 0.6154 升至 0.8801，BLEU-4 却从 0.6004 降至 0.5312。表中部分 F1 不能直接由同排汇总精确率和召回率的调和平均复算，本文沿用作者数值，不推定聚合方式。训练时提供定位标注，与推理时多调用一轮模型是不同干预，不能据此决定调用次数。

Flor 与 Beigman Klebanov [W6](https://aclanthology.org/W18-0905.pdf#page=7) 在英语学习者作文中识别已有习语。允许中间插入最多四词时，检出的习语实例从 1,000 增至 1,302，同时引入大量误检。这支持把“可能使用了表达”的宽松形式检测与“实际使用了该义项”的语境核验分开。验收集需并列测试变形、代词插入、同词不同义、部分重叠和原本已用。

#### 写作辅助与习语生成来源

以下均查阅正文相关部分。W7 另据出版页核对题录和摘要。

- [W1] Saberi 等（COLING 2020），[Automatic Assistance for Academic Word Usage](https://aclanthology.org/2020.coling-main.196.pdf#page=3)，表 2。
- [W2] Wang 等（Findings of ACL 2023），[Smart Word Suggestions for Writing Assistance](https://aclanthology.org/2023.findings-acl.712.pdf#page=4)，§3、表 1、表 3。
- [W3] Lee、Donahue 与 Jia（NAACL 2021），[Swords: A Benchmark for Lexical Substitution with Improved Data Coverage and Quality](https://aclanthology.org/2021.naacl-main.345.pdf#page=4)，候选生成与判断协议。
- [W4] Zhou、Gong 与 Bhat（MWE 2021），[PIE: A Parallel Idiomatic Expression Corpus for Idiomatic Sentence Generation and Paraphrasing](https://aclanthology.org/2021.mwe-1.5.pdf#page=8)，表 2、表 6 及模型能力分析。
- [W5] Gao 等（ACL 2026），[LLM-SLM Collaborative Framework of Idiomatic Expression Generation](https://aclanthology.org/2026.acl-long.555.pdf#page=9)，§5.5、表 5、局限。
- [W6] Flor 与 Beigman Klebanov（Figurative Language Processing 2018），[Catching Idiomatic Expressions in EFL Essays](https://aclanthology.org/W18-0905.pdf#page=7)，间隔匹配实验。
- [W7] Yimam 与 Biemann（COLING 2018），[Par4Sim – Adaptive Paraphrasing for Text Simplification](https://aclanthology.org/C18-1028/)，[表 2](https://aclanthology.org/anthology-files/pdf/C/C18/C18-1028.pdf#page=8)。
- [W8] Lai 与 Nissim（COLING 2022），[Multi-Figurative Language Generation](https://aclanthology.org/2022.coling-1.519.pdf#page=6)，表 2–4。

<a id="retrieval"></a>

## 5. 哪种检索能找到可用的表达

### 5.1 既要看到语境，又要聚焦目标

IdioLink [D1](https://aclanthology.org/2026.emnlp-main.1912.pdf#page=8) 从 107 个可能具有字面和习语用法的表达出发，构造 2,140 条查询和 10,700 篇文档。材料经合成、人工核查和修订，按表达划分训练、验证、测试集（22/10/75）。查询中已标出关注片段，检索器需要在未给出目标边界的文档中找出等义内容。Wordie 通常从普通写法出发，连哪些位置应关注也待发现。两者方向和候选侧信息不同。

该研究比较两种表示。整句表示对全句取向量。上下文化片段表示先让编码器读完整语境，再仅聚合目标范围内的 token。它与“先截断为一个词再编码”不同。作者还测试了显式引导关注目标片段的查询指令。

| 原论文表 2，零样本 R-Precision，百分制 | 整句 | 仅改为上下文化片段 | 片段加指令 |
|---|---:|---:|---:|
| MiniLM-L6-v2 | 18.34 | 40.88 | 42.40 |
| E5-base-v2 | 20.00 | 30.20 | 35.40 |
| Qwen3-Embedding-0.6B | 15.70 | 28.40 | 31.70 |
| BGE-multilingual-gemma2 | 37.50 | 12.70 | 28.50 |

R-Precision 在相关文档数 R 对应的截断点计算精确率。这里 R 按题型为 40 或 60，与 Wordie 的 Hit@K 不同。论文对 24 个模型报告，片段和指令共同使用时，相对无指令整句表示的平均提升为 21.99 个 R-Precision 百分点。表中最后一行呈相反趋势。论文 MiniLM 与 [Wordie 采用的多语言 MiniLM-L12](../adr/0007-retrieval-and-embedding-strategy.md) 也不同。

**实验含义。** 在相同卡片表示下逐一比较整句、孤立片段、当前抽象释义、全文编码后的片段聚合。固定目标位置先测表示，再换成系统自主定位。若现有推理接口只返回池化结果，应记录这个条件无法直接测试，不能把截断输入冒充上下文向量。是否加检索指令要单独试验。

### 5.2 是否值得为卡片预生成普通写法

Doc2query [D2](https://arxiv.org/pdf/1904.08375#page=4) 学习预测哪些查询可能命中文档，在建索引前扩展文档。MS MARCO 开发集上，BM25 的 Recall@1000 从 85.3 升到 89.3。它给出的机制是把使用者可能输入的语言预先放到候选侧。Weller 等 [D3](https://aclanthology.org/2024.findings-eacl.134.pdf) 跨 11 种扩展方法、12 个数据集、24 个检索模型比较，发现扩展收益常随原系统表现变强而下降，强检索器还可能退步。两个结果并不矛盾。前者在特定词项检索条件下弥补词汇差距，后者说明新增文本也会带来干扰。

Wordie 可以先用现成释义建立极低成本基线，再为每个义项建立可独立关闭的普通英语写法和典型搭配两列。例句、释义和替代表达分别召回，保留命中来源。与拼接成一段的方案比较时，应报告额外索引大小、预计算成本、重建范围和歧义误召。特别检查 `ignore` 是否帮助找到 `brush off`，以及是否错误推高 `neglect to mention` 的匹配。

#### 语义检索与扩展来源

- [D1] Hashiloni 等（EMNLP 2026），[IdioLink: Retrieving Meaning Beyond Words Across Idiomatic and Literal Expressions](https://aclanthology.org/2026.emnlp-main.1912.pdf#page=8)，正文 §3–6、表 2。
- [D2] Nogueira 等（2019，arXiv 预印本），[Document Expansion by Query Prediction](https://arxiv.org/pdf/1904.08375#page=4)，正文表 1、MS MARCO 召回分析。
- [D3] Weller 等（Findings of EACL 2024），[When do Generative Query and Document Expansions Fail? A Comprehensive Study Across Methods, Retrievers, and Datasets](https://aclanthology.org/2024.findings-eacl.134.pdf)，正文图 1、表 1–3、§5 和结论。

### 5.3 从释义找回表达，再检验它适合哪一句

建议以「卡片义项、原文位置」这一对信息为检索单位。同一张卡片可能适合多处，同一处也可以有几个互斥的合理选项。若只记录卡片是否在全文候选池中，就看不到「卡找对了，句子指错了」这一类错误。以下研究分别提供了释义找词、定位和排序的证据。

#### 反向词典能帮忙到哪一步

Hill 等 [R1](https://aclanthology.org/Q16-1002.pdf#page=5) 把描述映射到词向量空间，测试时区分训练中见过的 500 条释义、排除目标词全部训练释义后的 500 条释义，以及 200 条由母语者写作并经他人验证的概念描述。最后一组经过筛查，保证读者仅凭描述就有机会猜中目标。真实草稿的作者未必在暗示某个确定的词。借鉴这一划分，可对同一批卡片分别提供词典释义、独立撰写的通俗释义和未经改造的学习者原句，观察哪一步开始丢失目标。

GEAR [R2](https://aclanthology.org/2025.coling-main.549.pdf#page=7) 先让模型根据释义生成若干可能的词，再取这些词的向量均值，按余弦相似度在给定词表内排序。在 3D-EX 的跨词典平均结果中，用相同的基础提示 bp1，直接生成的首位精确率为 24.58%，引入 Instructor 编码与词表检索后为 36.41%（表 4）。这个比较同时改变了候选空间和排序方法，无法单独归功于向量平均。

对 Wordie，可以把已生成的 `ignore / disregard / overlook` 当成可复用线索。分别试验查卡片释义中的字词、用候选词向量均值查表达，以及逐词检索后合并。固定这三个词与卡池，观察 `brush off` 在哪个步骤进入前 K。第一种能利用释义中的 `ignore`，最后一种能保留少数候选指向的义项。还要加入如 `neglect to mention`（忘记提及）这样的反例，检查系统会不会把疏漏误写成刻意轻视。这些是待测方案，GEAR 的结果没有验证英语短语在句中的可替换性。

#### 从已知位置推荐，走向主动发现位置

Liu 等 [R3](https://aclanthology.org/P19-1552.pdf#page=3) 从微博和百度新闻中取得包含 956 个中文成语的语境，测试时移除原成语，先从上下文生成字符序列，再映射到标准成语。原成语在推荐中出现的比例分别为 41.2% 和 44.8%。这是在已知有合适答案的材料上复原原成语，既漏计其他合理答案，也测不到系统在没有机会时能否克制。Wordie 应保留此类删词复原测试用于诊断，并单列自由草稿、可接受多个答案的片段及无可用卡片的段落。

PiC [R4](https://aclanthology.org/2023.eacl-main.1.pdf#page=8) 的消歧实验把包含同一短语不同义项的两段文字拼接起来。八个在单段任务上训练的模型在消歧集上平均有 94.01% 能抽出匹配的字符串，要求同时定位到正确位置后，只有 55.39%（表 6c）。在另一项排序实验中，加入上下文使 BERT 的首位准确率从 29.80% 升至 47.44%，PhraseBERT 却从 36.62% 降至 33.00%（表 5）。因此应对每种编码方法单独测量上下文的作用。可在同一草稿中放入 `brush off the dust` 和 `dismiss the warning`，目标卡的义项限定为「不予理会」。分别检查系统是否找到第二处，以及第一处的字面形式是否导致第二处被误排除。

还可把 PiC 的问题方向反过来用于词库筛查。先给定卡片的一个义项，在整篇草稿中定位可能表达该义项的句组，再与从草稿片段出发检索词库的结果对照。两种方向若都使用相同向量及余弦相似度，交换矩阵的行列并不会产生新分数。新增召回只能来自不同的名额分配、文本表示或判断方法。应先在同一分数矩阵、相同总候选数下比较按片段取前几名、按卡片取最高分位置两种策略。再单独增加模型逐卡阅读上下文的实验，区分扩大覆盖范围和改善语义判断带来的收益。

#### 重排时控制候选顺序

Tang 等 [R5](https://aclanthology.org/2024.naacl-long.129.pdf#page=5) 将候选打乱多次，汇总模型给出的排序。用 SPLADE++ 召回 20 段、GPT-4 整批排序时，TREC DL20 的 nDCG@10 从 71.97 升至 78.52（表 4，第 14 行）。Lv 等 [R6](https://aclanthology.org/2026.acl-short.68.pdf#page=5) 通过保留查询、清空候选内容估计模型对编号的偏好，再校准生成概率。其 Qwen3-8B 在五个域外集合上的平均 nDCG@10 从 0.4061 升至 0.4177，但 Qwen2.5-7B 在 DL19、DL20 上均有下降。后一方法还依赖候选编号序列的概率，只有最终文本的接口无法直接照搬。

两篇研究都评估段落排序。对 Wordie，先用固定的候选集合做低成本诊断，让目标卡轮流处于开头、中间和末尾，另设同一顺序重复调用的对照。卡片编号、释义、模型和原文均不变。若换序带来的采纳波动显著超过重复调用，再比较多次排列汇总与逐对判定，并报告总调用量。若卡片从未进入候选集，重排无从补救。

#### 检索记录与原始证据

经网页检索定位 ACL Anthology，以下六篇均查阅原论文正文的方法和实验。代表性原始检索式包括 `site:aclanthology.org reverse dictionaries tip of tongue 2025 language model retrieval anagrams word concepts`、`"idiom recommendation" given description context retrieval definitions Chinese idioms English definitions idiom ranking NLP`、`site:aclanthology.org phrase retrieval contextualized phrase embedding PiC phrase similarity`、`site:aclanthology.org LLM reranking zero shot ranking listwise reorder rankGPT lost middle positional bias`。

- [R1] Hill 等（2016，TACL），[Learning to Understand Phrases by Embedding the Dictionary](https://aclanthology.org/Q16-1002.pdf#page=5)，§3.3、表 1。
- [R2] Almeman 与 Espinosa-Anke（2025，COLING），[GEAR: A Simple Generate, Embed, Average and Rank Approach for Unsupervised Reverse Dictionary](https://aclanthology.org/2025.coling-main.549.pdf#page=7)，§3、表 4。
- [R3] Liu、Pang 与 Liu（2019，ACL），[Neural-based Chinese Idiom Recommendation for Enhancing Elegance in Essay Writing](https://aclanthology.org/P19-1552.pdf#page=3)，§3.5、§4、表 1–2。
- [R4] Pham 等（2023，EACL），[PiC: A Phrase-in-Context Dataset for Phrase Understanding and Semantic Search](https://aclanthology.org/2023.eacl-main.1.pdf#page=8)，§5.3–5.5、表 5–6。
- [R5] Tang 等（2024，NAACL），[Found in the Middle: Permutation Self-Consistency Improves Listwise Ranking in Large Language Models](https://aclanthology.org/2024.naacl-long.129.pdf#page=5)，§3.2、表 4。
- [R6] Lv 等（2026，ACL），[Learning from Emptiness: De-biasing Listwise Rerankers with Content-Agnostic Probability Calibration](https://aclanthology.org/2026.acl-short.68.pdf#page=5)，§3.2–3.3、表 1。

<a id="generation"></a>

## 6. 如何让模型用好已经找出的表达

### 6.1 可选词汇约束与句法重构

Wordie 面对两次选择。先判断某张卡在原文中有没有自然的用法，再判断多个可行改写放进同一篇文章是否仍然合适。两张卡可能争用一句话，同一张卡也可能有两个落点。**单独成立的机会数，可能高于一篇好改稿能同时采用的数量。** 因而不能把每张入围卡都写成必须出现的指令。

#### 哪些约束应该强制执行

Hu 等 [G1](https://aclanthology.org/N19-1090.pdf) 的解码器可以要求某个短语出现，或禁止某个短语出现。其单语改写实验把语义相似度和不合语法、无意义的输出分开评判。这种控制适合目标措辞已经确定、可以介入解码过程的场景。它只能解决字符串层面的要求，无法判断某张卡是否符合作者原意。

Xu 与 Carpuat [G2](https://aclanthology.org/2021.tacl-1.19.pdf) 允许翻译模型移动、删除和插入词元，既能顺应词汇偏好，也能放弃它。在英译德 Wiktionary 测试中，给 EDITOR 正确的术语时，软约束与硬约束的术语使用率分别是 96.8% 和 99.8%，BLEU 都是 29.3。这个例子说明覆盖率与整体翻译指标可以分离。作者已按源文和参考译文筛选术语，研究没有检验系统从大量无关表达中挑卡的能力。

建议将“保持事实和情态、标注的卡片确实被使用”列为成稿验收条件，将“尽量使用这组卡片”作为可撤回的偏好。若 `everyone might be at risk` 改为 `everyone is in danger`，即使成功引入某张卡，也要因不确定性消失而退回。若两个方案同样忠实自然，再比较各自引入了多少种表达。

#### 何时值得分批或先做计划

Li 等 [G3](https://aclanthology.org/2024.emnlp-main.850.pdf) 在 3、5、7、10、15、20 个指定关键词下，各抽取 100 组并反复打乱顺序。不同模型会偏向不同位置。论文的分解方法是追踪必用词中的遗漏项，继续造句后合并。Wordie 若照搬这种补齐策略，会把合理弃用也当成错误。可借鉴的是**顺序对照**。固定草稿、卡片集合和模型，让已知适用卡依次出现在开头、中间和末尾，比较模型发现机会和最终使用的频率。另设同样卡片总量的分批组，记录输入输出量与耗时。原实验不能直接决定每批应放多少张卡。

SRS-Stories [G4](https://aclanthology.org/2025.emnlp-industry.44.pdf) 更接近个性化学习。作者模拟词汇水平，从更高一级随机抽取 10 个词，每种策略在每个级别上取 200 篇故事的平均值。英语 B1 条件下，采用同一基础改写策略，直接提示与先规划情节再写作的目标词覆盖率为 95.40% 和 96.35%，每词平均出现 1.92 和 2.68 次。先写例句再创作仅为 1.42 次。覆盖与重复暴露反映不同现象。这些是生成文本的计数，无法推断学习增益。故事可以围绕词汇虚构事件，Wordie 只能围绕已有事实安排表达。可比较直接改写与先列出“原命题、候选卡、改写句式”再成文，观察规划对新增事实的影响。

#### L3 如何验证句法重构的价值

Zhang 等 [G5](https://aclanthology.org/2023.emnlp-main.604.pdf) 训练检索器预测某个句法模板最终能产生多好的改写，并对模板做多样化搜索。其人评从 QQP-Pos 取 50 句，每种方法每句生成 5 个版本。三名标注者按质量、多样性评分，同时要求结果在组内唯一。按此定义，基线 SISCP-R、QSTR 和增加多样化搜索的 QSTR 接受率依次为 43.07%、53.47%、70.67%。这个指标奖励差异，不能直接充当学习者采纳率。更值得借鉴的是用**实际写出来的句子**判断卡片是否可用。

Elgaar 与 Amiri [G6](https://aclanthology.org/2025.findings-emnlp.1137.pdf) 将英语改写的 40 项语言属性与语义一致性分别建模。其推理阶段尝试修正属性偏差，同时检查语义。作者在新目标条件下报告属性误差相对最强基线下降 34%，该数字只衡量属性控制，并未证明每处事实都保留。Wordie 可以对同一组人工确认的机会，分别限制为局部调整和允许整句重构，盲评原意与自然度，再统计 L3 独有的合格使用机会。两组采用相同候选与生成预算，并保留原句作为可选答案。这样能独立估计放宽句法限制带来的收益。

#### 本节查阅记录

通过网页检索定位 ACL Anthology 原文，使用的检索式包括 `site:aclanthology.org "lexically constrained" "paraphrase generation" lexical constraints vocabulary positive phrase inclusion`、`site:aclanthology.org "soft lexical constraints" keyword constrained generation optional constraints paraphrasing`、`site:aclanthology.org "lexical constraints" sentence rewriting 2025 2026 controlled generation keywords language learners insertion`、`site:aclanthology.org syntactically controlled paraphrasing semantic preservation 2025 LLM structure paraphrase generation exemplar syntax`、`site:aclanthology.org syntactically controlled paraphrase generation template syntax diverse paraphrases control paraphrasing semantic fidelity 2024 quality syntax`。以下六篇均查阅论文正文的相关方法与实验段落。

- [G1] J. Edward Hu 等，NAACL-HLT 2019，[Improved Lexically Constrained Decoding for Translation and Monolingual Rewriting](https://aclanthology.org/N19-1090.pdf)，§§2–4、表 2。
- [G2] Weijia Xu、Marine Carpuat，TACL 2021，[EDITOR: An Edit-Based Transformer with Repositioning for Neural Machine Translation with Soft Lexical Constraints](https://aclanthology.org/2021.tacl-1.19.pdf)，§4.4、表 6。
- [G3] Bingxuan Li 等，EMNLP 2024，[Control Large Language Models via Divide and Conquer](https://aclanthology.org/2024.emnlp-main.850.pdf)，§§3.1、5.1、图 4。
- [G4] Wiktor Kamzela、Mateusz Lango、Ondřej Dušek，EMNLP Industry 2025，[SRS-Stories: Vocabulary-constrained multilingual story generation for language learning](https://aclanthology.org/2025.emnlp-industry.44.pdf)，§§2.2、3、4.1、表 1。
- [G5] Xue Zhang 等，EMNLP 2023，[A Quality-based Syntactic Template Retriever for Syntactically-Controlled Paraphrase Generation](https://aclanthology.org/2023.emnlp-main.604.pdf)，§6.2、表 4。
- [G6] Mohamed Elgaar、Hadi Amiri，Findings of EMNLP 2025，[Linguistically-Controlled Paraphrase Generation](https://aclanthology.org/2025.findings-emnlp.1137.pdf)，算法 1、§5.1。

<a id="evaluation"></a>

## 7. 如何证明意思没变，读起来也自然

### 7.1 与参考文本相像能证明多少

Shen 等 [E1](https://aclanthology.org/2022.emnlp-main.208.pdf#page=3) 比较 Twitter-Para 与 BQ-Para 中自动指标和人评的相关性。表 1 的 BLEU-4 与人评的 Spearman 相关分别为 −0.104、0.144，同一表里 BERTScore(B) 为 0.468、0.322。部分直接比较原句和生成句的指标优于使用参考改写的版本。两组数据不覆盖私人词库，也没有为 Wordie 校准阈值。对 L3 而言，一个自然改写可以与参考措辞相距很远，对一个情态词的误改却能保留几乎所有字面内容。自动相似度适合作为抽样和排错线索。

Agrawal 与 Carpuat [E2](https://aclanthology.org/2024.tacl-1.24.pdf#page=10) 用阅读理解题检验简化后读者是否仍能回答原文问题。九个自动系统的文本中，被标为无法回答的问题占比约 14%–65%（图 5）。人写的版本同样可能丢失信息。这个比例不能解释为改写句子的错误率。对 Wordie 的启发是让评审者分别依据两个版本回答同一问题，而非只打一个“相似”分。

### 7.2 双向核对命题

M²Preserve [E3](https://aclanthology.org/2026.inlg-long.6.pdf#page=8) 在段落层面把完整性与忠实度拆开，报告 8,773 个经人工标注的关键事实实例。其表 4 中，模型评审团识别事实错误的 F1 为 0.45，识别不当删除为 0.50。具体模型、标签和数据都会影响数值，不能把另一次 LLM 调用当作保意证明。文本简化有时允许删节或解释，Wordie 应事先约定更严格的保留条件。

| 核对方向 | 原文内容 | 回答应保持什么 | 会触发复核的改法 |
|---|---|---|---|
| 原文 → 成稿，查遗漏 | `everyone might be at risk` | 是否仍然涵盖所有人，是否仍有不确定性 | `Some people might be at risk.` 缩小范围 |
| 成稿 → 原文，查增义 | `everyone might be at risk` | 是否已断言危险存在 | `Everyone is in danger.` 把可能变为断言 |
| 成稿 → 原文，查时间 | `has been everywhere` | 原文是否说长期固有 | `has become endemic` 增加持续性解释 |
| 跨句核对 | 本地污染不重，不代表能免受影响 | 否定作用域、指代对象和推论是否保持 | 写成“本地污染不重，所以没有危险” |
| 作者意图未定 | `gets clearer and clearer` | 哪个解释由上下文支持 | 擅自定为能见度改善或问题凸显 |

对每次改写做两次独立阅读。先隐藏卡片与高亮，只看成稿，判断搭配、语法、语体、衔接和是否刻意堆词。再显示原稿与纠错稿，核对命题和对应义项。记录改变第一次出现在哪个版本，避免把纠错阶段造成的偏移归给词汇改写。含糊处可标“需作者澄清”，禁止用自动猜测充当事实。

### 7.3 评审本身也需校准

Shi 等 [E4](https://aclanthology.org/2025.ijcnlp-long.18.pdf#page=7) 在超过 15 万个评审实例中研究位置偏差，发现候选质量差距与位置偏差有关。其任务与本项目不同，不能假定同样的翻转率。先抽一批包含自然替换、轻微丢义、明显增义和无改写的材料，请两名评审独立标注并处理分歧。再把同一版本对调顺序交给自动评审。报告换序翻转率、同序重测不一致率，以及相对人工标签的漏报和误报。仅有一名评审时，报告单评局限，不填多人一致率。

#### 质量评价来源

- [E1] Shen 等（EMNLP 2022），[On the Evaluation Metrics for Paraphrase Generation](https://aclanthology.org/2022.emnlp-main.208.pdf#page=3)，正文表 1–3。
- [E2] Agrawal 与 Carpuat（TACL 2024），[Do Text Simplification Systems Preserve Meaning? A Human Evaluation via Reading Comprehension](https://aclanthology.org/2024.tacl-1.24.pdf#page=10)，正文图 1、图 5、表 2–3。
- [E3] Barayan 等（INLG 2026），[M²Preserve: A Multidimensional Framework for Evaluating Meaning Preservation in Text Simplification](https://aclanthology.org/2026.inlg-long.6.pdf#page=8)，正文关键事实标注协议、表 3–4。
- [E4] Shi 等（IJCNLP-AACL 2025），[Judging the Judges: A Systematic Study of Position Bias in LLM-as-a-Judge](https://aclanthology.org/2025.ijcnlp-long.18.pdf#page=7)，正文 §2–3、表 1–2。

<a id="learning"></a>

## 8. 从一次好改写到下一篇独立写作

### 8.1 学习者何时算会用这个表达？

假设 Rewrite 把 `neglect` 改成了 `brush off`。审稿人可以判断这处改写是否贴切。学习者读懂差异、隔周凭提示补出动词、一个月后在新文章中主动写出 `brush off repeated warnings`，各自需要不同的证据。**一篇改得很好的文章，只能直接证明这一次改写的质量。**

#### 从改好这一稿到独立写好下一稿

Laufer 比较接受了六年和七年英语教学的两组学习者。被动词汇与受控产出测试都显示优势，自由写作中的词频分布指标却没有相应改善。该设计比较不同组，不能据此断定同一个人多学一年也不会进步。词频分布也无法识别由常用词组成的地道短语。[L1](https://doi.org/10.1093/applin/19.2.255)

Kang 让 60 名韩国英语学习者写议论文。与独立自改相比，对照范文后修订的组在词汇、内容和组织上改善更明显，接受性和产出性词汇量能预测反馈效果。这里考察的是同稿修订，未提供延迟新题写作证据。Wordie 可以据此试验原文与改写对照的教学价值，并记录用户原本是否会用目标表达。[L2](https://doi.org/10.1111/ijal.12480)

#### 词块的测试方式会改变结论

Li 与 Boers 让 56 名中高级英语学习者练习 32 个动词与名词搭配，其中 53 人以普通话为母语或母语之一。先看完整搭配再做首字母填空的项目，一周后无首字母提示填空平均正确率为 70.54%，直接做选择题再看反馈的项目为 61.16%。两端同时改变了预习和作答方式，不能把全部差异归因于填空。两者仍有给定句子可依赖。[L3](https://doi.org/10.1111/modl.70007)

Breslaw 与 Laufer 比较 75 名以色列大学生对 60 个英语搭配的学习，61 人完成全部测试。末次练习两周后，母语与英语结构不对应的项目均分为 2.33/30，结构相近而搭配用词不同的项目为 9.00/30。两类项目分别用短语补全和翻译来考查，题型与语言背景限制了外推。研究中的跨语言结构差异与 Wordie 的英语句内重组是不同变量。可检验的推论是，遇到改变论元或句法框架的改写，单独提示“谁对什么做了什么”是否有助于下一次产出。[L4](https://academic.oup.com/applij/advance-article/doi/10.1093/applin/amag077/8872616)

#### AI 反馈的两种结果可以同时成立

Xie 等对 226 名中国英语专业学生做了 12 周准实验，比较 AI、教师和无反馈三种条件。AI 组作文的词汇多样性、密度和高级程度有持续改善，四周后仍观察到高级词汇指标的提升。聚合分数无法说明哪些具体建议进入了学生的主动词汇。[L5](https://doi.org/10.1111/ijal.70151)

Sasaki 与 Takeuchi 追踪日本同一所大学的 5 名英语专业女生，核对访谈、ChatGPT 记录和毕业论文后续章节的二稿。从注意到建议到后来应用，间隔约两周至四个月。学生会重复使用少数词语，主动尝试多种建议的报告很少。小样本、回顾性自述及章节间机会变化，使这项研究适合解释困难，难以估计普遍转化率。[L6](https://ajelt.ojhhk.com/EN/10.65961/AJELT-2026-4-005)

前者问整篇文章的词汇有何变化，后者问某条建议以后有没有被独立使用。用其中一个结果代替另一个，会把教学效果和行文风格混在一起。

以 `brush off` 为例，可让学习者给校报写一段评论。题目材料只叙述校方已收到多次安全警告，负责人认为担忧毫无根据，拒绝讨论，后来又发生了事故。若学习者写出 `The school brushed off repeated warnings`，可以记为一次独立使用。若写出 `The school dismissed the warnings`，说明相应含义得到了表达，目标卡片未被使用。若全文只讨论事故赔偿，不能从目标表达缺席推出学习者已经遗忘。若把题意换成“警告信因投递错误从未送达”，再使用 `brush off` 就凭空增加了主观轻视的态度。这样的一对任务还能检验学习者有没有学会在不合适的地方克制使用。

#### 可预注册的迁移试验（研究建议）

1. **先定基线。** 用既有无辅助原稿和前测标记已能独立使用的表达。按义项、学习经历及结构难度配对，把近义可互换的卡片放在同一组，随机分配到“只看改写对照”或“看完再遮住目标表达，尝试重写后获得反馈”。保持总接触时间相近，记录期间的其他复习。
2. **分别测回忆与迁移。** 可选第 7 天和第 28 天，先写无词表、无提示、无 AI 的新题，再做有语境的回忆题。为减少第一次测验对下一次的练习效应，可将项目分配到不同测验日。间隔是试验参数，尚无最优值结论。
3. **先判机会，再判使用。** 盲审者根据预设题意及隐去候选措辞的内容摘要判断是否有自然使用机会，再检查原稿中的词义、搭配和语体。按“表达义项 × 新任务”去重，分别报告有机会时恰当独立使用的比例、全部分配项目中的使用比例及无机会数。允许自然的近义替代，另记误用。单用户试验只描述此人和这批材料，不能据此估计群体效应。

#### 学习研究来源与核查范围

检索采用公开网页搜索，回查期刊出版页与论文正文。实际检索式包括 `Laufer 1998 development of passive and active vocabulary same or different free active controlled English learners 6 months`、`learning L2 collocations retrieval practice delayed posttest production Boers collocations copying fill-in vocabulary feedback`、`L2 writing target words transfer delayed intervention essays writing feedback new text collocations target vocabulary controlled free productive use 2024 2025`、`L2 writing new compositions transfer vocabulary writing feedback ChatGPT lexical uptake 2025 delayed posttest target words productive vocabulary`、`"writing" vocabulary AI feedback no transfer to writing without assistance L2 writing revision independent transfer new text delayed study 2025 ChatGPT revision`。只据摘要核查的条目用于判断研究方向，不据此估算效应量。

- [L1] Laufer, B. (1998). [The Development of Passive and Active Vocabulary in a Second Language: Same or Different?](https://doi.org/10.1093/applin/19.2.255) *Applied Linguistics*, 19(2), 255–271。摘要。
- [L2] Kang, E. Y. (2024). [Model-based feedback for L2 writing revision: The role of vocabulary size and language aptitude](https://doi.org/10.1111/ijal.12480). *International Journal of Applied Linguistics*, 34(1), 103–116。摘要。
- [L3] Li, A. M. & Boers, F. (2025). [Formats and implementations of exercises for collocation learning: Learning outcomes and students’ beliefs](https://doi.org/10.1111/modl.70007). *The Modern Language Journal*。正文，Participants、Materials、表 1 及讨论。
- [L4] Breslaw, R. & Laufer, B. (2026). [Acquiring productive collocation knowledge via retrieval activities: the effects of teaching method and incongruence type](https://academic.oup.com/applij/advance-article/doi/10.1093/applin/amag077/8872616). *Applied Linguistics*, amag077。正文，前后测程序、Data analysis、表 4a 和表 5。
- [L5] Xie, L., Li, H., Yuan, Z., Fang, Z. & Qiao, S. (2026). [Developing Lexical Richness: A Longitudinal Learner Corpus Analysis of L2 Writing Development Under AI and Teacher Written Corrective Feedback Conditions](https://doi.org/10.1111/ijal.70151). *International Journal of Applied Linguistics*。摘要。
- [L6] Sasaki, A. & Takeuchi, O. (2026). [“Noticed but not used”: The gap between AI feedback and its delayed application in L2 academic writing](https://ajelt.ojhhk.com/EN/10.65961/AJELT-2026-4-005). *Asian Journal of English Language Teaching*, 35(4), 80–100。正文，RQ2 的操作定义、表 4 及局限。

<a id="experiments"></a>

## 9. 下一阶段如何建立可用的基准

以下是供讨论的研究方案，未执行数据采集、联网模型调用或训练。选项、样本量和阈值都没有写入产品规范。

### 9.1 材料要使系统有机会失败

| 材料层 | 选择原则 | 能回答的问题 |
|---|---|---|
| 自然草稿，主评测 | 先抽取完整草稿，之后才看词库。覆盖不同长度、主题、语体、纠错难度，保留无可用表达的文章 | 每次真实使用能得到多少自然改写 |
| 受控最小对，诊断 | 改变一个条件，例如 `dismiss the warning` 与 `forget to mention the warning`，或同文出现两种 `brush off` 义项 | 错在主题、义项、情态、位置还是词形 |
| 已知答案的正例，回归 | 沿用有授权的旧集子集，保留历史标注及其版本。另构造部分重叠、可分短语及 L3 例子 | 已经会的能力是否退化 |
| 外部基准，补充 | PIE 测普通句到习语，PiC 测定位，IdioLink 测跨表述检索。使用前核对各自许可、切分和方向 | 有无跨数据的机制证据，明确不能代替真实写作 |

建议先取约 20–30 篇有权使用的自然草稿进行标注试点，估计每篇机会数、配对差值波动和评审工作量。这是可操作的试点规模，不能据此保证显著性。正式样本量由试点波动和预先商定的最小有用改善决定。试点、开发集和未见评估集分离，同篇改写、同源句和近重复主题材料不跨组。另做目标表达族未见的压力测试。新盲测独立建立，不读取或复用旧项目的隐藏集。

**防止答案泄漏。** 固定原稿、人工纠错版本、词库快照、提示词、模型版本和采样参数。清点提示词内示例、示例文章及卡片的派生字段，禁止从测试文章生成入库别名。记录快照内卡片 ID、义项及内容版本，跨库匹配先核查表达和释义。私有原文、卡片、日志和凭据不写入公开报告。联网实验前明确可外发范围和预算。

### 9.2 标注协议

1. 两名评审先独立读原稿，标出不可变命题和疑点，给出保守纠错稿。记录歧义，不为方便改写而重写原意。
2. 先看草稿自由提出可用表达，再查词库并合并多个方法的候选。隐藏来源和排序，混入同主题不同义、强度不当和完全无关的卡。抽取一部分草稿做独立全库复查，估计候选合并仍漏了多少机会。
3. 对每张可能适用的卡写出完整改句。按“自然可用 / 依赖未确定解释 / 不可用”判定，保留理由。只有自然可用进入主集合，条件项单列，不能因未使用未决项而扣分。
4. 给可用项标出最低改写级别和改动范围。把实现同一意图的替代方案放入同一组，再标注组间冲突。单独可行的卡片合用后仍需复核语体与流畅度。
5. 冻结主评测版本和评审规则。保留各自判断、分歧及裁决。对新系统发现的未列好答案做匿名复审，报告新增数，下一版统一纳入并重算所有方法，避免只给最后加入的系统放宽答案。

| 建议记录字段 | 示例或用途 |
|---|---|
| 文稿、词库与义项版本 | `draft_id`、`bank_snapshot`、`card_id`、`sense_id` |
| 原文证据 | 句子编号或字符区间、相邻句、命题、不能改变的限定词 |
| 机会与冲突 | `opportunity_id`、同组备选、不可共存的机会、最低 L1/L2/L3 |
| 判断与见证 | 可用性、完整改写句、歧义、拒绝原因、独立评审与裁决 |
| 模型过程 | 检索通道、原始排名和落点、送入模型的顺序、提议、审校与最终采用 |
| 成稿核验 | 实际命中的卡片形式、义项、增义或丢义、搭配、语体、全文判定 |

### 9.3 分母、零结果与比较单位

**主要终点建议成对报告。** 每百原文词合格新增表达数衡量收益，含严重语义漂移的成稿比例衡量风险。还要单独报告全文自然度、误用率和任务失败率。原文长度按冻结的同一分词规则计算。每篇中一张卡的同一义项只计一次。对于未通过全文忠实与自然度验收的结果，交付收益计零，另列局部合格数供诊断。不能用增加数量来抵消语义错误。

| 指标 | 分子和分母 | 解释 |
|---|---|---|
| 卡片命中率@K | 前 K 张不同卡中含任一认可卡的机会组数 / 已确认机会组数 | 测有无看见目标卡，不要求指对句子 |
| 配对命中率@K | 送出的前 K 个「卡片义项、位置」对中含任一认可配对的机会组数 / 已确认机会组数 | 位置按命题及覆盖范围判，容许 L3 扩展。K 的单位与上行不同，另在同一输出列表上复算忽略位置的命中率以量化错位 |
| 已发现机会转化率 | 正确配对后最终实现的机会组数 / 已正确配对的机会组数 | 分列因竞争舍弃、模型没写、写错和校验误拒。通过其他落点临时发现的改写另计 |
| 最终用卡精确率 | 经盲评自然、忠实且用对义项的新增使用次数 / 全部声称的新增使用次数 | 零输出记缺测，同时公布次数。另抽检未标注的实际用卡 |
| 有机会却零产出 | 有确认机会但无合格新增的草稿数 / 有确认机会的草稿数 | 区分无候选、未生成、被拒和最终不合格 |
| 无机会误改率 | 在复核为无机会的草稿上硬塞词库表达的篇数 / 经复核无机会的篇数 | 合理保留原文值得肯定，模型故障另记 |
| 全文风险 | 出现新增事实、关键遗漏、情态或立场偏移的篇数 / 有成稿的篇数 | 同时给出每类计数和所有请求中的失败比例 |
| 资源 | 各阶段耗时、调用次数、输入输出 tokens、索引成本 | 端到端记录中位数和高分位，区分首次构建和日常使用 |

**计分例。** 一篇假设的 100 词草稿有两处独立机会，第一处可用 A 或 B，第二处可用 C。模型找到 A、B、C，但把 C 指到错误位置。按同一份三条列表，忽略位置的命中为 2/2，配对命中为 1/2。最终只自然使用了 A，则每百词合格新增为 1，最终精确率为 1/1，已发现机会转化率为 1/1。不能因为 B 未同时使用再罚一次。若两个独立位置必须合并成一句才能改写，按预标记的冲突集核对全文，另报各方法得到的最佳已验证组合，避免把它称为理论上限。

按原稿做配对比较。主表同时给出绝对计数、逐篇平均和合并计数，分层报告 L2 与 L3。若做区间估计，以草稿为重采样单位，同篇的多个位置和多次运行不作为独立样本。对单个用户的结论限定在该用户的写作分布内。若合格数为零、无适用机会或接口报错，各有不同状态。不要把失败吞进“无匹配”。

## 10. 可证伪的路线比较

先冻结共同的纠错稿来测后半段，再用原始草稿重跑端到端。保持模型、上下文、卡片内容、生成预算和评审规则可比。凡是必须增加调用的方案，同时给出同预算比较和质量优先的无等额预算比较。

| 顺序 | 保持不变 | 只改变什么 | 什么观察会改变我们的决定 |
|---|---|---|---|
| A 发现损失 | 改写器、纠错稿、候选数量、干扰卡难度 | 普通检索 → 人工补入正确卡 → 同时给正确位置。不泄漏参考改句 | 补卡有效则优先召回，给位置才有效则优先配对。两者都无效时检查生成和证据质量 |
| B 句法自由度 | 已确认卡片及落点、同一预算 | L2 局部调整与允许 L3 重组 | 增量只在放宽保意标准时出现，则不能据此上线 L3 |
| C 检索表示 | 固定的已知位置、卡片和 K | 依次比较词项检索、当前释义向量、上下文化片段、普通英语扩展。分别关闭每个新增通道 | 只增加主题邻居、或只能改善合成样本的方案不升为默认 |
| D 双向发现 | 同一分数矩阵和配对总数 | 按原文位置分配名额、按卡找最佳位置、两者合并 | 若收益只来自更多名额，应归因于预算 |
| E 全库审阅 | 同一词库和草稿、统一后续改写器 | 一次全库、分批全库、检索后审阅。每组重复原顺序并做顺序置换 | 若分批优势小于换序或重测波动，暂缓复杂并行方案。全库组只是一种比较基线 |
| F 审校与规则 | 同一批真实模型输出 | 回放现有规则、短语变体与义项检查、附加独立语义审校 | 按人评统计拦下的错误和误删的好建议。若好建议损失大且风险未降，撤回该项 |
| G 学习迁移 | 经确认的改写和相近接触时间 | 仅看对照与主动回忆再反馈 | 若只改善填空而未改善无辅助写作，只能报告受控回忆收益 |

**阶段交付。** Phase 1 先定标注手册、独立评审样例、可重放的公开开发集格式和私有盲测隔离方式。Phase 2 研究候选与位置，Phase 3 在已确认机会下比较生成，Phase 4 才组合端到端方案。G 需要单独的纵向学习设计。到工程阶段再根据证据决定是否引入新索引、模型、调用和 UI。Phase 0 不为任何一种架构背书。

**仍待实证的关键问题。** 真实草稿中每百词到底有多少不冲突的自然机会？哪些卡片必须改变句法才能落地？更大的词库是增加可用机会，还是主要增加干扰？这些问题不能从现有 13 个 UE 目标、一次 Inspector 记录或外部论文直接推出。

<a id="log"></a>

## 附录 · 检索记录与复核方式

**主检索批次。** 下列 16 条检索式使用网页搜索，每式单独提交。表中条数为本次返回文本中可解析出标题和链接的结果块数，合计 275 条，按完全相同 URL 字符串去重后为 267 条。包含相同论文不同 PDF 页码、作者页和整卷目录，不等于独立论文数，也不是全部网络命中数。另做 arXiv 全文补查、原文定位、引文追溯及 R、G、L 三组专题检索。各专题检索词分别附在第 5、6、8 节。各来源会交叉命中，未将 267 作为筛选分母。最终按作品去重后为 33 篇，编号即纳入清单。

| 序号 | 原始检索式 | 条数 | 重点核查 |
|---|---|---:|---|
| A1 | `site:aclanthology.org "writing assistance" "lexical" substitution academic word list Smart Word Suggestions phrases writing improvement` | 18 | W1、W2 |
| A2 | `"idiomatic sentence generation" idiom polishing idiomatization English NLP idiom recommendation plain language generation corpus` | 20 | W4 |
| A3 | `site:aclanthology.org lexical substitution benchmark contextual lexical substitution multiple annotators human evaluation SemEval SWORDS` | 18 | W3 |
| A4 | `site:aclanthology.org "IdioLink" idiomatic expression retrieval nonliteral embedding lexical overlap phrase matching 2026` | 3 | D1 |
| A5 | `"personalized vocabulary" constrained rewriting learner essay language learner vocabulary lexical substitution recommendation vocabulary writing assistance NLP active vocabulary language learning` | 19 | 查找完整任务的近邻 |
| B1 | `"Document Expansion by Query Prediction" Nogueira doc2query document expansion retrieval original` | 21 | D2 |
| B2 | `site:aclanthology.org "When do Generative Query and Document Expansions Fail" retrieval document expansion` | 16 | D3 |
| B3 | `site:aclanthology.org 2026 "locate-then-polish" idiomatic expression generation English idioms Auto-IDEA NLP` | 14 | W5 |
| B4 | `site:aclanthology.org idiom recommendation essay writing automatic idioms paraphrasing neural recommendation elegance essay English writing` | 18 | W6、R3 |
| B5 | `site:aclanthology.org "preserve meaning" "reading comprehension" text simplification paraphrase meaning evaluation` | 18 | E2 |
| B6 | `site:aclanthology.org evaluation metrics paraphrase generation human judgments meaning diversity parascore lexical overlap bidirectional entailment` | 18 | E1 |
| C1 | `site:aclanthology.org 2026 meaning preservation evaluation text rewriting semantic equivalence M2Preserve simplification LLM` | 18 | E3 |
| C2 | `site:aclanthology.org LLM as a judge position bias pairwise evaluation text generation ratings large language models self preference fairness` | 18 | E4 |
| C3 | `site:aclanthology.org end to end lexical substitution evaluation writing assistance 2025 2026 paraphrasing word suggestions LLM multiword system vocabulary enrichment` | 18 | 补查近年写作辅助 |
| C4 | `"Par4Sim" adaptive paraphrasing ranking user preference participants personalized simplification ACL` | 19 | W7 |
| C5 | `"multi-figurative language generation" retrieval idiom literal sentence figurative language generation sentence idiom quantitative evaluation` | 19 | W8 |

arXiv 全文补查使用 `idiom generation sentences English vocabulary rewriting idiom recommendation lexical substitution vocabulary list personalized paraphrase writing assistance` 和 `retrieval idiom semantic expression constrained paraphrasing text by rewriting personalized vocabulary second language learners`，沿线索回到 W7、W8 的正式论文。检索摘要或自动化概述只用于发现论文。比如单向将成语解释成普通话的工作不直接回答普通英语如何主动用卡，除非能提供独立可检验的对照，否则未纳入。不同日期检索排序可能变化，复核数值时优先使用各编号给出的论文、章节和表号。

**更新约定。** 后续版本记录增删论文的理由和受影响的研究假设。若引入新模型或重做标注，保留旧结果对应的词库、模型和计分版本。阶段 0 的外部论文数据、早期工程结果和下一阶段的新实验必须分表报告。
