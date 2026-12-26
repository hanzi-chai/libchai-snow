# 飞花输入方案优化

为字根和声母安排键位，为未直取的部件字选择是否采用扩展拆分。满足三项预算后，通过无量纲标准化与 LogSumExp 聚合同时优化四项原始最小化目标。

| 目标 | 含义 | 理想值 $a_i$ | 可接受值 $r_i$ |
| --- | --- | ---: | ---: |
| `character_exponential_collision_rate` | 单字实际指数选重率 | 0.01 | 0.02 |
| `word_collision_rate` | 词重码率 | 0.03 | 0.04 |
| `balanced_average_code_length` | 均衡平均码长（一级简码计 1.5，其余计码长） | 2.15 | 2.25 |
| `mixed_equivalence` | 9:1 混合线性当量（0.9 × 单字线性当量 + 0.1 × 词线性当量） | 0.2 | 0.25 |

评分器采用 `lse` 聚合（温度 $\tau = 5$）：先将每项原始指标 $v_i$ 标准化为无量纲落后度 $s_i = (v_i - a_i) / (r_i - a_i)$（$a_i \to 0$，$r_i \to 1$），再最小化均值归一化的 LogSumExp 综合目标 `lse`：

$$L_\tau(s) = m + \frac{1}{\tau}\ln\left(\frac{1}{4}\sum_{i=1}^{4} e^{\tau (s_i - m)}\right), \qquad m = \max_i s_i$$

`score.ts` 的 `score(解, 数据)` 校验解并返回评分结果。有效解的 `objectives` 包含四项原始目标，`metrics.lse` 为综合损失。默认导出的函数使用 `feihua/output/input.json`。

在仓库根目录执行 `bun feihua/score.ts [--input input.json] [--details] [解文件...]`。不提供解文件或文件名为 `-` 时从标准输入读取一份 JSON。每个解按输入顺序输出一行 JSON，任一解无效时退出码为 1。`--details` 增加按 `chars` 和各自 `initials` 顺序展开的 `codes` 数组，每项为 `{full, short}`，没有简码时 `short` 为 `null`。另有按原始 `words` 顺序排列的词码数组 `word_codes`。陈当量只在网页报告计算。

## 输入与输出

读取冻结的 `feihua/output/input.json`，将 UTF-8 JSON 解写入 `feihua/output/solution.json`。同一输入可对应多份解。

### 输入与输出类型

ID 保留前导零，下标从 0 开始。解恰含三个对象，最后一项可为空对象。类型与 [score.ts](score.ts) 对应。

```ts
type ID = string;
type 字根 = {
  id: ID;
  domain: "small" | "complement" | "full";
  fixed_key?: string; optional?: boolean;
  weak?: boolean; small_memory_free?: boolean;
  initials?: string[]; finals?: string[]; shape_keys?: string[];
};
type 扩展拆分 =
  | (({ root: ID } | { initial: string }) & { rest: ID[]; preferred?: number[] })
  | { last_first: (number | null)[] };
type 来源 = { root: ID } | { component: ID; index: number };
type 飞花输入 = {
  roots: 字根[];
  same_stroke_roots: [ID, ID, ID];
  same_key_groups: ID[][];
  same_zone_groups: ID[][];
  memory_edges: [ID, ID][];
  components: { id: ID; splits: ID[][]; extended_splits?: 扩展拆分[] }[];
  extended_constraints: ID[][];
  chars: {
    char: string; initials: string[]; initial_counts?: number[]; frequency: number;
    root?: ID; whole?: ID; sources?: 来源[];
  }[];
  words: { word: string; initials: string[]; frequency: number }[];
};
type 解文件 = {
  initial_keys: Record<string, string>; // 全部 21 个声母 → 实际键
  assignments: Record<ID, string>;     // 启用的非固定字根 → 五种记忆方式之一
  extended_splits: Record<ID, number>; // 部件 ID → 该部件的扩展拆分下标
};
```

## 键位与字根

小集合为 `aoeiuv;/`，大集合为 `bpmfdtnlgkhjqxzcsryw`，补集合为大集合加 `,.`，全集为小集合与补集合共 30 键。

- 20 个非零声母与大集合的 20 个键一一对应：声母 `z`、`y` 与键位 `f`、`k` 一一对应，声母 `f`、`k` 与键位 `z`、`y` 一一对应（共 4 种对换方案），其余 16 个非零声母留在同名键。
- 零声母 `0` 任选大集合中的一键，与该键的非零声母共用。
- `roots` 中有 `fixed_key` 的根固定且不写入解。只有 `optional` 根可关闭，关闭时省略，启用时只可落小集合。
- `domain` 限制最终键。`small`、`complement`、`full` 分别限小集合、补集合、全集。
- 同笔根的 `domain` 为 `small`。`same_stroke_roots` 指定的三枚主根须各占 `v;/` 三键之一，互不重复。同组字根按 `same_key_groups` 跟随主根。
- 独立主根落在自身可用声母锚点的键上时，必须使用对应的声母音托。附形可继承该键。
- `weak` 根落补集合时只能用自身声母音托 `@s` 或作为一级附形 `^id`。预处理只标记可落补集合、恰好在一个字中作正根（`sources[0].root`）且同一强归并组内没有其他正根用字的根。
- 字根的 `initials` 和 `finals` 分别列出自身可用的声母和韵母，缺省为空。强归并不共享声母。
- `same_key_groups` 每组启用根须同键。`same_zone_groups` 每组在小集合内须同键，在补集合内也须同键。

## 硬预算

**总字根数 ≤ 400**。`roots` 中每个启用的 ID 计 1，含固定根和附形。视觉折叠组只计主根。

**小集合记忆成本 ≤ 40，补集合记忆成本 ≤ 30**。按最终键所属集合累加。评分器按 `assignments` 声明的方式计费，不自动选择更便宜的线索或分组。

| 写法 | 记忆方式 | 键位与条件 | 成本 |
| --- | --- | --- | --- |
| `@s` | 声母音托 | `initials` 含声母 `s`，跟随 `initial_keys[s]` | 0 |
| `~k` | 韵母音托 | `k` 在 `finals` 中 | 0.5 |
| `=k` | 形托 | `k` 在 `shape_keys` 中 | 小集合 0.25，补集合 0.5 |
| `k` | 无理记忆 | 实际单键，不使用线索 | 1 |
| `^id` | 一级附形 | 继承主根 `id` 的实际键，二者须有 `memory_edges` 无向边 | 0 |

前四种方式和固定根均为独立主根。每个主根可以带多个附形。附形只能引用已启用的主根，不能再带附形，也不继承声母锚点身份。所有键域、锚点及同键约束均按继承后的键检查。

小集合中 `small_memory_free` 为真的根必须独立，成本为 0，非固定根可直接写单键，也可带附形。

只有主根使用音托时才检查附形读音。多音字任一读音匹配即可。

- 声母音托 `@s` 下，若附形 ID 出现在 `chars[].root` 中，其自身的 `initials` 必须包含声母 `s`，仅键位相同不算匹配。
- 韵母音托 `~k` 要求附形的 `finals` 在非空时包含 `k`。此项也适用于仅限小集合的字根。

## 全码

对每个 `components` 部件，按顺序取 `splits` 中第一条所有根都已启用且落小集合的基本拆分。没有可行项则解无效。

每个 `chars` 字的每个 `initials` 声母独立成条，即使同键也分别计分。全码为声母键加 1–3 个形键，按下列顺序确定形键。

1. **直取**。若 `root` 落在补集合且避开自身全部声母键，只追加根键。主根或附形落在自身任一声母键时，按下面的拆分规则取码。
2. **部件字**。`whole` 指定部件，默认取基本拆分前三根的键，只有一根时叠写两次。扩展拆分可按正根与余根取码，或按末笔、首笔所在的根取两键。
3. **复合体字**。按 `sources` 顺序取键。`{root}` 取根键，`{component,index}` 取指定部件基本拆分中对应根的键。缺项跳过。

`words` 的四键词码使用词内 `initials` 的声母键 s 和单字全码第二键 b。二字取 `s₁b₁s₂b₂`，三字取 `s₁s₂s₃b₃`，更长取 `s₁s₂s₃s₄`。

### 扩展拆分

`input.json` 的 `components[].extended_splits[]` 允许以下两种取法。两者都只影响部件独立成字时的编码，采用时均计入统计指标 `extended_split_count`，不另加码长惩罚。

**正根取法**含 `root`、`initial` 二者之一，另含余根列表 `rest` 和可选的 `preferred`。先取正根键，再取 `rest` 前至多两根的键。

- `root` 引用 `roots` 中的字根 ID。该根须启用且落补集合，按其布局取键，重复引用只计一次。
- `initial` 表示借用成字部件或成字复合体的声母，直接取 `initial_keys[initial]`。借音不新增 `roots` 或 `assignments` 条目，不占字根数和记忆成本。

仅当正根未认同为已有字根且在 `minimal` 中成字时才借音。预处理按完整拼音累计单字词典频数，取最高频读音，同频取拼音升序第一项。正根只写该读音的声母，零声母写 `"0"`，不附字形 ID、汉字或拼音。声母换键时随 `initial_keys` 变化。

所有余根须启用且落小集合。同一正根取相同笔位时，余拆按基本拆分规则只取首条可行项。`preferred` 列出同一部件 `extended_splits` 中该取法更优先的下标（缺省为空）。只要其中任一项的 `rest` 全部启用且落小集合，就不能选当前项。

**末首取法**仅含 `last_first` 数组，与该部件的 `splits` 逐项对应。令 `i` 为当前布局下首条可行基本拆分的下标，`k = last_first[i]` 为其中覆盖末笔的根的下标（从 0 起）。首末同根或该条拆分未启用末首取法时，`k` 为 `null`，禁止选择此项，也不得跳到其他基本拆分。否则依次取 `splits[i][k]` 和 `splits[i][0]` 的键，后者为首笔所在根。两根均依基本拆分落小集合。

解的 `extended_splits` 只能为未直取部件字的 `whole` 指定下标。`extended_constraints` 列出唯一可选正根相同的部件组，组内符合此条件的部件须全用扩展拆分或全不用。已提供末首取法的部件不参与分组。预处理按原正根标识分组，求解器直接使用给定分组。同声母的不同正根可以独立选择，不能从 `initial` 或折叠后的 `root` 推断分组。

## 简码与评分

`chars` 按 `frequency` 降序排列。字序号 i 从 0 起。声母占比 p 由字内 `initial_counts` 归一化，全零均分，单声母取 1。以下分母对原字表求和。

| 用途 | 条目权重 |
| --- | --- |
| 码长 | F = p × 字频 / 总字频 |
| 指数选重 | E = p × exp(−i/2000) / Σ exp(−i/2000) |
| 单字线性当量 | p × exp(−i/500) |

**全码为两键的条目不得分配一级简码**。

**数字二至十每条的实际码长必须恰为 2。** 常规全码为两键时保留全码，超过两键时必须分配全码前两键作为二简。不得分配一简。若必需的二简被全码占用或与另一必需二简冲突，布局无效。此约束不改变全码和词码。

**在满足上述约束的前提下，简码只最小化 F 加权的均衡平均码长。** 每条正频条目至多分一个全码严格前缀，不能与任何全码或其他简码相同。一级简码计 1.5，其余计编码长度。可按首键独立做一次前缀树 DP，用至多三位记录祖先前缀的占用。评分器自动分配简码。

- **选重**。只有一、二简让出全码，按简码分组。三简和未分配简码的条目均按全码分组。每组扣除最大 E，累加剩余 E。词单独按四键词码分组，每组扣除最高词频，剩余词频总和除以总词频。
- **线性当量**。单字用简码优先，词用词码。按整串查询 `common/linear-equivalence.txt`（键串、当量两列），加权总当量除以加权总键数。一级简码计一键、当量 0。词用词频加权。混合线性当量为 0.9 × 单字线性当量 + 0.1 × 词线性当量。
