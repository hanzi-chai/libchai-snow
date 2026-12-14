# 冰雪清韵

在条件安排和主根分布约束下，联合优化字根、声韵元素与补码。评分沿用旧优化器的简繁选重、码长、手感和记忆难度目标，统计面向优化模式的简码分配。

## 冻结数据

`data/input.json` 是 UTF-8 JSON，索引均从 0 开始。`version` 取 1。

| 字段 | 内容 |
| --- | --- |
| `elements` | 按引用依赖排序的元素，每项为 `{name, kind, options}`，类别 `kind` 取 `initial`、`final` 或 `root` |
| `blocks` | 字块的有序候选。每候选包含 1–4 个字根索引，第一项优先级最高 |
| `entries` | `{char, blocks, simplified, traditional, standard}`。每字有 1–4 个字块，简繁频数为非负数，未入字集填 `null`，`standard` 表示属于通规字集 |
| `syllables` | `[声母元素索引, 韵母元素索引, 频数]` |
| `short_codes` | 一简覆盖，字到两键简码的映射 |
| `root_overrides` | 强制保留原两码的根字 |
| `reserved_codes` | 固定占用的两码，包括固定快符 |
| `equivalence` | 2–4 键连续子串到当量的映射，未列出的子串代价为 0 |
| `distribution` | 键到 `[理想频率比例, 低于惩罚, 高于惩罚]` 的映射 |

每个安排选项为 `{value, when?, cost?}`，其中 `when` 是 `[元素索引, 是否相等, 比较安排值]` 的列表，全部条件需同时成立，`cost` 是旧决策空间的记忆难度。安排值及其取键如下。

| 安排值 | 取键 |
| --- | --- |
| `null` | 关闭字根 |
| `["key", 键]` | 直接落键 |
| `["first", 大键]` | 第一主根，大键后反手取 `e/i` |
| `["second", 大键]` | 第二主根，大键后反手取 `a/o` |
| `["merge", 元素索引]` | 继承目标两键 |
| `["root_final", 字根索引, 韵母索引]` | 取字根首键、韵母首键 |
| `["initial_final", 声母索引, 韵母索引]` | 取声母首键、韵母首键 |

大集合的顺序为 `bpmfdtnlgkhjqxzcsrvwy`，小集合为 `_eioua;/,.`，其中 `_` 表示空格。左手大键为 `qwrtsdfgzxcvb`，第一主根在左手大键上取 `i`，第二主根取 `o`。剩余大键上分别取 `e`、`a`。

旧数据中，元素及条件安排来自 `data/rules.yaml` 和 `project-qingyun/config.yaml`（含主根生成后的选择空间），拆分来自 `data/dynamic_analysis.yaml`。简体字集为 GB2312，繁体字集为国字常用及有对应台标的陆标，频数使用 `data/ftzp.txt`、`data/t2tw.txt` 和固定拆分的简体频数。条目应按简繁归一化频率的均值降序冻结，同频先繁体成员、再简体成员，其余保留源顺序。简繁各自的频序按各自的原始频数降序，同频保留冻结顺序。音节、简码覆盖和手感表分别源自 `data/pinyin.txt`、`data/override.yaml` 与键位分布／组合当量资产。旧键位分布的百分数除以 100 写入输入。

## 解与约束

`solution.json` 为 `{"assignments":[...],"supplement":"m"}`。`assignments` 与元素表等长，每项是所选安排在对应 `options` 中的下标。每项须满足其条件，选用的引用目标必须启用，声韵元素必须启用。第一主根恰为六个，21 个大键各有一个第二主根。补码可取大集合中除 `qzpyb` 外的键。

每个字块选择第一个所含根均启用的候选，没有可用项即为无效解。依次拼接字块的根序列，多于四根时保留前三和末根。一至三根时末根取两键，四根时各取一键。旧四格编码中不存在的末根第二键仍占计重码和码长的末位，但无实体按键，也不贡献组合当量。

根字先按简体频序争用两码，覆盖字先占用。通规简体根字在前千名或规定的非主动出简两码中，且两码空闲时保留两码，否则前置一个补码。其他未覆盖根字前置两个补码。相同计重码在简体、繁体和通打三种顺序下分别判重，第一条免选。通打组大小为 `n` 时贡献 `max(0,n-1)^2` 到平方选重。

简码覆盖及七个单键特简先应用到简码。前三千简体字按首键进入三码队列或前两键进入四码队列，每队保留最多 12 条。按当量递增分配首键下的可用两键简码，每次取当前收益最高的队首，三码队收益为队首字频，四码队收益为前两条字频。同收益优先三码队，其次按第二键在大集合中的顺序。剩余四码队首取对应前两键加 `_`。

## 优化目标

评分器在 `objectives` 中分别返回以下十二项，默认逐项最小化。`--targets` 可以选择本轮关心的维度和参考值。

| 指标 | JSON 字段 |
| --- | --- |
| 简体稳健选重率 | `simplified_robust_collision_rate` |
| 简体稳健组合当量 | `robust_equivalence` |
| 简体键位分布偏差 | `key_distribution_penalty` |
| 简体简码码长 | `mean_code_length` |
| 繁体稳健选重率 | `traditional_robust_collision_rate` |
| 简繁通打选重率 | `combined_collision_rate` |
| 通打平方选重数 | `combined_squared_collisions` |
| 音码组合当量 | `pinyin_equivalence` |
| 字根难度 | `root_difficulty` |
| 韵母难度 | `final_difficulty` |
| 各大键的声韵字根组数与均值的平方差之和 | `root_distribution_penalty` |
| 7 减去双拼码频熵 | `pinyin_entropy_deficit` |

简体、繁体的稳健频率分别为 `exp(-min(频序,6000)/1500)`、`exp(-min(频序,6000)/1000)`。简体码长、分布和当量只使用前三千条，码长按整个简体字集的总频率归一化。稳健当量为稳健频率加权的当量总和除以相应组合数，组合数为每码长度减一。音码按两键聚合音节频率后计算归一化的熵及当量。

求解器接受框架统一的 `--problem-dir`、`--time-budget`、`--seed`、`--threads 1`、`--output` 及可选的 `--init`、`--meta`。从问题目录读取 `data/input.json`，在给定墙钟预算内写出解 JSON。
