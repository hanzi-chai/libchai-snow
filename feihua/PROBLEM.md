# 冰雪飞花输入方案优化问题

给定汉字、词频与各部件候选拆分，联合优化声母布局、字根安排与部件拆分。每字先按声母取 1 键，再按字形取 1–3 键。

**先满足全部硬约束，再同时最小化两项目标：**

| 目标字段 | 含义 |
| --- | --- |
| `balanced_average_code_length` | 均衡平均码长 $L$：按字频加权，一级简码计 1.5 键 |
| `mixed_collision_rate` | 混合重码率 $C + 0.1W$：$C$ 为单字指数重码率，$W$ 为词重码率（均为小数，不再除以 1.1） |

## 1. 接口与解格式

框架调用单文件 Rust 求解器（可用标准库、`serde`、`serde_json`），按 `--threads 1` 在 `--time-budget` 秒内完成：

```text
solver --problem-dir DIR --time-budget SECONDS --seed SEED --threads 1
       --output SOLUTION --meta META [--init INITIAL_SOLUTION]
```

- 读取 `DIR/output/input.json`（冻结输入，含全部字根、候选、归并资格与拆分优先级，无需读取 YAML 或重建字形）。
- 将 UTF-8 JSON 解写入 `--output`（`--init` 热启动格式相同），运行统计写入 `--meta`。
- [score.ts](./score.ts) 读取同目录 `output/input.json` 独立校验并评分。

**解须恰好包含以下 5 个顶层字段**（输入中 `roots`/`components` 为数组，解中 `initial_keys`/`components` 键集合须完整，`assignments` 与 `key_name_roots` 为稀疏对象）：

| 解字段 | 内容 |
| --- | --- |
| `initial_keys` | 全部 25 个声母名 → 一个大集合键（含零声母 `"0"`），须覆盖大集合全部 20 键 |
| `assignments` | 稀疏对象：已启用的非固定单键字根 ID → 安排字符串（单字符如 `"a"` 为直接落键，`"@声母"` 如 `"@zh"`/`"@0"` 为声母锚点；排除 `fixed_key` 单笔，关闭的可选根须省略） |
| `key_name_roots` | 稀疏对象：实际设键名的大集合键 → 合格字根 ID（允许 `{}`） |
| `components` | 每个部件 ID → `{split, extended_split?}`（均为 0 基下标） |
| `lambda` | 非负有限 JSON 数字，控制简码分配对重码的权重 |

**输入对象与编号**：预处理已完成视觉折叠（`fold` 组附形已替换为主要根，并在主根的 `weight` 中记录折合根数），输出为紧凑 JSON。`roots` 定可布局字根及 5 个 `fixed_key` 单笔，`same_key_groups`/`same_zone_groups`/`hyperedges` 定同键约束与视觉超边，`components` 定部件拆分与扩展拆分，`chars` 已按 `frequency` 降序排好并用 `whole`（部件字）或 `sources`（复合体）定结构、用可选 `root` 标可直取字根。ID 为保留前导零的字符串，数组下标从 0 起。

## 2. 声母布局与字根安排

### 2.1 键集与声母

| 键集 | 按键 | 用途 |
| --- | --- | --- |
| 小集合（8 键） | `a o e i u v ; /` | 基本拆分字根 |
| 大集合（20 键） | `b p m f d t n l g k h j q x z c s r y w` | 声母、键名、扩展字根 |
| 补集合（22 键） | 全集合去掉小集合（即大集合加 `,` `.`） | 全部扩展字根键 |
| 全集合（30 键） | 小集合与补集合之和 | 全部可用按键 |

记 $K(s)$ 为 `initial_keys[s]`，$R(r)$ 为字根 $r$ 的最终键（关闭时为空）。声母共 25 个（大集合 20 字母 + `zh ch sh yu 0`）：每个声母任选一个大集合键，且必须覆盖大集合全部 20 键（允许 ≥ 3 声母同键）；同名键匹配数不影响得分。

### 2.2 字根安排

`roots` 每项为 `{id, domain, optional?, fixed_key?, weight?, anchors?, key_name_initial?}`：
- 含 `fixed_key` 的基础笔画（`"1"`–`"5"`）固定落该键，不得出现在 `assignments` 中；
- 其余字根的合法直接落键池由 `domain` 决定：`small` 限小集合、`same_stroke` 限 `v;/`（同笔三组及其强归并连通成员）、`complement` 限补集合、`full` 限全集合（30 键）；
- `weight` 为该视觉主根折合的原始字根数（缺省为 `1`），仅用于 `small_roots` 计数；
- `anchors` 列出可用声母锚点名（如 `["zh", "0"]`）；`key_name_initial`（若存在）标明该根有资格作为键名字根及其对应的唯一声母。

| `assignments[r]` 示例 | 规则 |
| --- | --- |
| （省略键 `r`） | 关闭（仅当 `optional: true` 时允许省略；必选根必填） |
| `"a"` | 直接落键（单字符，须在自身键池内），按第 2.3 节计入所在集合组数 |
| `"@zh"` / `"@0"` | 跟随声母锚点 $K(s)$（`@` 后声母名须在 `anchors` 中），补集合内不占例外组数且可作为同键锚点 |

各字根安排彼此独立，每个启用根的最终键须满足自身 `domain`。

**声母锚点禁位**：若某根 `anchors` 中存在声母 $s$（含 `"0"`），禁止直接落在该声母的当前键 $K(s)$ 上（须改用 `"@s"`）。

### 2.3 同键约束、组数计算与预算上限

- 若 `same_stroke_roots` 非空，其三个同笔符号字根最终键须一一占用 `v`、`;`、`/`。
- `same_key_groups`（非字源强归并）：每组中所有已启用成员须彼此同键；
- `same_zone_groups`（字源强归并）：每组中落在小集合的已启用成员须彼此同键，落在补集合的已启用成员须彼此同键（允许分处小集合与补集合）。

**小集合组数（`small_groups`）与补集合例外组数（`complement_groups`）统一按键内视觉超图最小带连通折扣覆盖（$\alpha = 0.5$）精确计算**（预处理已将 `fold` 附形合并至主根，输入 `roots` 中每个字根本身即独立视觉点，合法视觉超边集 $\mathcal{E}$ 直接由 `hyperedges` 给出）：

对任意键 $k$，记零成本锚点根集合为 $M_k$、需计费根集合为 $V_k$：
- 对小集合中的键 $k$：$M_k = \emptyset$，$V_k = \{r \in \text{roots} \mid R(r) = k\}$；
- 对补集合中的键 $k$：$M_k = \{r \in \text{roots} \mid R(r) = k,\; \text{assignments}[r] = \text{"@}s\text{"}\}$，$V_k = \{r \in \text{roots} \mid R(r) = k,\; \text{assignments}[r] = k\}$（其中 `,` `.` 无声母锚点，$M_k = \emptyset$）。

令该键可用超边集为
$$\mathcal{E}_k = \{e \in \mathcal{E} \mid |e \cap V_k| \ge 2 \;\lor\; (|e \cap V_k| \ge 1 \land e \cap M_k \neq \emptyset)\}$$
单键组数定义为（以 0.5 为步长）：
$$g(V_k, M_k) = \min_{\mathcal{S} \subseteq \mathcal{E}_k} \frac{c_{\text{free}}(\mathcal{S}) + |\mathcal{S}| + 2\cdot |V_k \setminus \bigcup \mathcal{S}|}{2}$$
其中 $c_{\text{free}}(\mathcal{S})$ 为将 $\mathcal{S}$ 中共享 $V_k$ 顶点的超边连通后、**不含任何触锚超边**（$e \cap M_k \neq \emptyset$）的连通分量数（仅经 $M_k$ 顶点相交但不共享 $V_k$ 顶点的两条触锚超边各为已锚定分量，均不计入 $c_{\text{free}}$）。
- **示例（小集合，$M_k = \emptyset$）**：根 $\{X, Y, Z\}$ 仅具超边 $\{X, Y\}$ 与 $\{X, Z\}$ 时，选 $\mathcal{S} = \{\{X, Y\}, \{X, Z\}\}$ 得 $c_{\text{free}} = 1, |\mathcal{S}| = 2$，计 **1.5 组**；孤立根计 **1 组**。
- **示例（补集合）**：直落根 $X$ 与同键声母锚点根 $Y \in M_k$ 共享一条超边 $e$ 时，选 $\mathcal{S} = \{e\}$ 得 $c_{\text{free}} = 0, |\mathcal{S}| = 1$，计 **0.5 组**；若两直落根 $\{X_1, X_2\}$ 共享该触锚超边 $e$ 则共计 **0.5 组**；若仅彼此共享超边而不触锚，则 $c_{\text{free}} = 1, |\mathcal{S}| = 1$，共计 **1 组**；若不与同键任何锚点或直落根共享超边，则计 **1 组**。

| 硬上限 | 计数口径（含未在编码中用到的启用根） |
| --- | --- |
| `small_groups` ≤ 50 | 小集合 8 键组数之和 $\sum_{k \in \text{小集合}} g(V_k, \emptyset)$（允许 0.5 步长） |
| `small_roots` ≤ 150 | 最终键在小集合的全部启用根权重之和 $\sum_{R(r) \in \text{小集合}} (\text{weight}(r) \text{ 缺省 } 1)$（含基础笔画与折叠成员） |
| `complement_groups` ≤ 30 | 补集合 22 键组数之和 $\sum_{k \in \text{补集合}} g(V_k, M_k)$（允许 0.5 步长） |

## 3. 整字直取（两码）

按 `chars[].root` 匹配可直取字根 ID（部件字、复合体字均适用），优先于 `whole` / `sources`，仅影响单字成字编码。

### 3.1 键名字根（可选）

若 `key_name_roots[k] = r`，对应字全码为 $kk$，须同时满足：

1. $r$ 具 `key_name_initial` 声母 $s_0$，且 $K(s_0) = k$；
2. $R(r) = k$，且 `assignments[r]` 为声母锚点形式 `"@..."`。

### 3.2 无理字根（强制）

最终键在补集合且 `assignments[r]` 为**直接落键单字符**（非 `"@..."`）的所有启用根称为无理字根。其成字（`chars[].root === r`）的每个读音全码为「声母键 + 根键」，且根键必须避开该字所有读音的声母键。

## 4. 部件决策

拆分候选、优先级与剪枝结果已冻结在输入中。每个部件的 `splits` 为基本拆分数组，每条拆分为字根 ID 数组（`string[]`）；当且仅当该拆分全部字根均落在小集合时可行。基本拆分用于子部件取码，扩展拆分用于普通部件字成字。

### 4.1 必填字段：`split`

1. 遍历 `splits`，所有字根均落在小集合的项为可行项；取可行项中 `split_priorities` 最小的全部项（无可行项则无效）。
2. 若最优项为两根拆分且 `enclosed_split` 指向的拆分也可行，将其一并列入最优集合（如「田」的「日丨」与「口十」并列；单根可行时仍优先单根）。
3. 任选一个最优项，将其 0 基下标写入 `split`。
4. 校验 `local_constraints`：每项含若干互斥组，元素形如 `{component, split}`；不同部件所选拆分落入同一约束的不同组即冲突（未列出者不限，同部件不自冲突）。

### 4.2 可选字段：`extended_split`

收集所有**未直取且含 `whole`** 的字的 `whole` 部件 ID。集合外部件及沿用基本拆分的部件**必须省略** `extended_split`；仅当未直取整字部件选用输入 `extended_splits` 中的某条非基本拆法时，写入其 0 基下标。

`extended_splits` 每条为以下两种之一：
- 扩展字根首根 `{"root": r, "rest": [...]}`：首根 `r` 须启用且落在补集合，取键 $R(r)$；
- 成字读音首根 `{"initial": s, "requires_disabled"?: r_opt, "rest": [...]}`：静态取键 $K(s)$，若含 `requires_disabled` 则对应可选根 `r_opt` 须关闭（未出现在 `assignments` 中）；
- 两种情形均要求 `rest` 为字根 ID 数组且各项均落在小集合（无需再比基本拆分优先级）。

最后校验 `extended_constraints` 中的每组部件 ID 数组：组内属于未直取整字部件的成员，要么全部省略 `extended_split`（沿用基本拆分），要么全部选用某条 `extended_split`（如「子、孑、孓」同取「了」）。

### 4.3 部件决策示例

```json
{ "split": 0 }
{ "split": 1, "extended_split": 0 }
```

## 5. 全码与词码生成

### 5.1 单字全码（2–4 键）

每条 `chars` 的 `initials` 映射为声母键，**同字同首键合并为一条**（共享全码与简码）。首键后按下表顺序追加形码：

| 类别 | 追加形码 |
| --- | --- |
| 键名或无理字根成字 | 根键（见第 3 节） |
| 含 `whole` 的普通部件字 | 填 `extended_split` 时取该扩展拆法首根与余根前至多 3 键；省略时取基本拆分前至多 3 键，仅 1 根时叠写两次（如「口」→ `kaa`） |
| 含 `sources` 的复合体字 | 逐项取键，缺失跳过、后续前补：`{root: r}` 取 $R(r)$；`{component: c, index: j}` 取部件 $c$ **基本拆分**第 $j$ 根（0 基，不受该部件单独成字取法影响） |

### 5.2 四键词码

`words` 每项为 `{word, initials, frequency}`。记 $s_i$ 为第 $i$ 字**词中**声母键（即使不在单字 `initials` 中也照用），$b_i$ 为该字**单字全码**第 2 键（与读音和简码无关）：

- **2 字**：$s_1 b_1 s_2 b_2$
- **3 字**：$s_1 s_2 s_3 b_3$
- **4 字及以上**：$s_1 s_2 s_3 s_4$

## 6. 简码分配与评分

### 6.1 条目权重

`chars` 已按 `frequency` 降序排好（同频保持输入顺序，含零频字），排名 $i$ 即数组下标（从 0 起），频序权重 $w_i = \exp(-i / 2000)$。单声母字省略 `initial_counts`（等价于 `[1]`）；多声母字将 `initial_counts` 归一化（全零时均分），同首键 $k$ 的占比相加得 $p_{ik}$：

- 字频权重：$F_{ik} = p_{ik} f_i / \sum_j f_j$（用于平均码长、字频重码率）
- 指数权重：$E_{ik} = p_{ik} w_i / \sum_j w_j$（用于单字指数重码率 $C$）

### 6.2 简码规则与目标计算

仅 $F_{ik} > 0$ 的条目可获配至多一个 1–3 键简码，须为自身全码严格前缀，且不得等于任何全码或其他简码（零频及已获简码条目仍保留全码占位）。

| 简码级别 | 计入 $L$ 的码长 | 单字重码分组依据 |
| --- | --- | --- |
| 一级 | 1.5 | 一级简码 |
| 二级 | 2 | 二级简码 |
| 三级 | 3 | 全码 |
| 无 | 全码长度 | 全码 |

- **均衡平均码长 $L$**：$\sum (\text{表列码长} \times F_{ik})$。
- **单字指数重码率 $C$**：按表列分组，每组留一个最大 $E_{ik}$ 为首选，累加其余 $E_{ik}$。
- **词重码率 $W$**：所有词按四键词码分组（单字不参与），每组留词频最高者为首选，非首选词频和除以总词频。

### 6.3 简码动态规划（`lambda`）

固定全码后，评分器按首键分别做前缀树 DP，最小化 $L + \lambda C$（`lambda = 0` 时仅追求短码；$W$ 与简码无关）。精确复现 [score.ts](./score.ts) 的 `计算首键最优简码` 须遵循：

1. 同全码组内按 $E_{ik}$ 降序、$F_{ik}$ 降序、原始 `chars` 下标升序处理（`lambda === 0` 时交换前两项优先级）。
2. 简码收益为节省的均衡键数乘以 $F_{ik}$ 加上 $\lambda$ 乘以消重收益。仅一、二级简码将条目移出全码组：移出当前首选时消重收益为递补首选的 $E_{ik}$（无递补为 0），移出非首选时为自身 $E_{ik}$。
3. 子树按最小原始 `chars` 下标升序合并；联合收益相同时，依次优先简码条目 $E_{ik}$ 之和较大者、原始下标之和较小者、先遍历方案。

## 7. 验证与等价变换

```bash
bun feihua/score.ts [feihua/output/solution.json]
```

有效解返回 `valid: true`、`objectives` 与 `metrics`（退出码 0）；无效解返回 `valid: false` 与 `error`（退出码 1；仅超预算时仍输出完整 `metrics`）。除三项预算外，`metrics` 还含：

| 字段 | 含义 |
| --- | --- |
| `actual_collisions` / `full_code_collisions` | 按 6.2 节分组 / 纯全码分组，累加每组条目数减一（含零权重） |
| `character_exponential_collision_rate` / `word_collision_rate` | $C$ / $W$ |
| `character_collision_rate` | 按 6.2 节分组，改用 $F_{ik}$ 选首选的非首选字频权重和 |
| `average_code_length` | 一级简码改计 2 键的平均码长 |

**联动更新要点**：
- 换声母键 → 核对大集合覆盖、裸键禁位、键名、无理根、同字合并与词码（`assignments` 中的 `"@s"` 无需改动）；
- 改字根安排 → 重算同键约束、三项预算、拆分优先级与直取资格；
- 改直取或拆分 → 核对 `extended_split` 合法性与 `extended_constraints` / `local_constraints`。

**大集合等价置换**：对大集合做整体置换并同步更新 `initial_keys`、直接落键单字符与 `key_name_roots` 的键，目标与预算完全不变。

## 8. 类型定义

以下 TypeScript 类型给出 `output/input.json` 与 `solution.json` 的结构定义（跨字段引用、集合覆盖、同键与预算等语义约束见第 2–6 节）：

```ts
// output/input.json
interface FeihuaInput {
  roots: Root[];
  same_stroke_roots: [string, string, string] | null; // 须一对一占 v ; /
  same_key_groups: string[][];      // 非字源强归并：已启用成员跨区同键
  same_zone_groups: string[][];     // 字源强归并：同区已启用成员同键
  hyperedges: string[][];           // 模型 3 视觉超边（已折叠去重）
  components: Component[];
  local_constraints: LocalConstraintItem[][][];
  extended_constraints: string[][]; // 唯一潜在扩展首根相同的部件分组
  chars: CharEntry[];               // 已按 frequency 降序排列
  words: WordEntry[];
}

interface LocalConstraintItem {
  component: string;
  split: number;
}

interface WordEntry {
  word: string;
  initials: string[];
  frequency: number;
}

interface Root {
  id: string;                       // 五位十六进制字形 ID 或单笔 "1"–"5"
  domain: "small" | "same_stroke" | "complement" | "full";
  optional?: boolean;
  fixed_key?: string;               // 仅基础单笔有
  weight?: number;                  // fold 折合原始根数（缺省为 1）
  anchors?: string[];               // 可用声母锚点（如 "zh"、"0"）
  key_name_initial?: string;        // 可作键名字根时的唯一声母
}

type ExtendedSplit =
  | { root: string; rest: string[] }
  | { initial: string; requires_disabled?: string; rest: string[] };

interface Component {
  id: string;
  splits: string[][];
  split_priorities: number[];
  enclosed_split?: number;
  extended_splits?: ExtendedSplit[];
}

type Source = { root: string } | { component: string; index: number };

interface CharEntry {
  char: string;
  initials: string[];
  initial_counts?: number[];        // 仅多声母提供；单声母省略
  frequency: number;
  whole?: string;                   // 部件字（与 sources 二选一）
  sources?: Source[];               // 复合体字（与 whole 二选一）
  root?: string;                    // 可触发整字直取的字根 ID
}

// solution.json
interface FeihuaSolution {
  lambda: number;                   // 非负有限数
  initial_keys: Record<string, string>; // 全部 25 个声母（含 "0"）→ 大集合键
  key_name_roots: Record<string, string>; // 稀疏：大集合键 → 合格字根 ID
  assignments: Record<string, string>; // 稀疏：字根 ID → 单字符直落键或 "@声母"（关闭可选根省略）
  components: Record<
    string,
    {
      split: number;
      extended_split?: number;
    }
  >;
}
```
