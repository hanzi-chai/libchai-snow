# 冰雪飞花（feihua）— 音形汉字输入方案联合优化问题

## 1. 数学问题定义

本问题为 30 键四码音形汉字输入方案的联合离散优化问题。全部 30 个按键组成有序字母表 $\Sigma$（1-based 编号 `1..30`）：

- **小集合 $B$**（编号 `1..8`）：`a o e i u v ; /`（共 8 键，用于基本字根）
- **补集合 $\bar{B}$**（编号 `9..30`）：`b p m f d t n l g k h j q x z c s r y w , .`（共 22 键，用于声母及扩展字根）

输入文件 `input.json` 给出一组字根 $R = \{0, \dots, |R|-1\}$、一组部件 $C = \{0, \dots, |C|-1\}$（及其全局扁平化的候选集合 $H = \{0, \dots, |H|-1\}$）、跨部件局部拆分一致性约束，以及一组汉字条目 $W$。

### 1.1 决策变量

一个完整解由以下决策数组组成：

1. **字根安排 `assignments[r]`**（长度 $|R|$）：为每个字根 $r \in R$ 从其离散决策空间 `roots[r].space` 中选择一个下标 $a_r \in [0, |\text{space}_r|)$。空间中的每个选项属于以下四类之一：
   - `null`（关闭）：仅允许出现在动态备选字根的第 0 项，解析键位为 $0$（未启用）；
   - 单字符字符串 $k \in \Sigma$（直接落键）：占用对应区（$B$ 或 $\bar{B}$）的 1 个组名额；
   - 非负整数 $t \in R$（归并）：继承目标字根 $t$ 沿归并链解析后的键位，不占组名额；
   - 二元数组 `[anchor_name, k]`（声母锚点）：固定落于补集合键 $k \in \bar{B}$，不占补集合例外组名额。
2. **部件拆分 `splits[c]`**（长度 $|C|$）：为每个部件 $c \in C$ 从其按根数升序排列的合法拆分列表 `components[c].splits` 中选择一个拆分下标 $s_c$。
3. **候选选根 `selected_roots[h]`**（长度 $|H|$）：为全局第 $h$ 个候选指定其实际选中的字根索引 $u_h \in R$，若该候选当前无可用 $B$ 区字根则取哨兵值 `4294967295`（`0xffffffff`）。
4. **整字重复 `repeats[c]`**（长度 $|C|$）：为每个部件 $c \in C$ 指定单根部件字的形码重复次数 $m_c \in \{1, 2, 3\}$（仅当部件 $c$ 作为整字且其所选拆分仅有 1 个根时生效：1 次为 2 码、2 次为 3 码、3 次为 4 码；不影响该部件作为复合体子部件时的取码）。
5. **简码长度 `short_lengths`**：按 `chars` 顺序展开每个字的 `initials`，同字重复的声母只保留首次出现的项。每个位置对应一个「字—声母」组合，填 `0` 表示只用全码，填 `1`、`2` 或 `3` 表示取对应长度的全码前缀。与同字固定声母合并的零声母仍保留数组位置，该位置必须填 `0`。

### 1.2 硬约束

所有硬约束均由官方评分器 [score.ts](./score.ts) 独立严格核验，违反任一项即判为无效解：

1. **归并链键域约束**：按拓扑序 `merge_order`（目标恒先于源根）依次解析每个字根的最终键位 $\phi(r) \in \{0, 1, \dots, 30\}$。除选择 `null`（$\phi(r) = 0$）外，所有字根解析出的最终键位必须非零，且满足 `roots[r].domain`：
   - `"small"`：$\phi(r) \in B$
   - `"complement"`：$\phi(r) \in \bar{B}$
   - `"full"`：$\phi(r) \in \Sigma$
2. **同笔三组双射约束**：若 `same_stroke_roots` 非空（三个字根索引 $[r_2, r_3, r_4]$），它们解析后的键位集合必须恰好等于 $\{\text{v}, \text{;}, \text{/}\}$（即键号 $\{6, 7, 8\}$ 的一一对应）。
3. **候选选根一致性**：对每个全局候选 $h \in H$（候选字根列表为 $U_h$）：
   - 若存在 $r \in U_h$ 满足 $\phi(r) \in B$，则 `selected_roots[h]` 必须满足 $u_h \in U_h$ 且 $\phi(u_h) \in B$；
   - 否则 `selected_roots[h]` 必须等于 `4294967295`。
4. **最少根拆分约束**：对每个部件 $c \in C$，设其所有候选均满足 $u_h \neq 4294967295$ 的拆分为「当前可行拆分」。所选拆分 `splits[c]` 必须可行，且其包含的字根数必须等于部件 $c$ 当前所有可行拆分中的**最小根数**。
5. **跨部件局部拆分一致性**：`local_constraints` 给出一组等价类，每个等价类包含多个互斥组，组内元素为部件拆分的全局编号（按部件顺序累计偏移）。对每个等价类，不同部件当前选中的全局拆分编号不得落在该等价类的不同组中（同一部件自身不互斥）。
6. **固定预算上限约束（不可覆写）**：
   - **B 区组数** `b_groups` $\le 50$：除 `zero_initial` 外，所有直接落键安排落于 $B$ 的字根数；
   - **B 区根数** `b_roots` $\le 150$：全部字根中最终解析键位 $\phi(r) \in B$ 的字根总数（含笔画与归并成员）；
   - **补集合例外组数** `complement_groups` $\le 30$：除 `zero_initial` 外，所有直接落键安排落于 $\bar{B}$ 的字根数。
7. **简码无冲突**：简码须严格短于对应的全码。每个简码字符串都必须避开全部有效全码（包括也有简码的条目的全码）以及全部其他简码。编码字符串完全相同才算冲突。

### 1.3 编码规则与优化目标

- **部件形码**：对每个部件 $c$，取其所选拆分的前至多 3 个候选所选字根的最终键位 $(k_{c,0}, k_{c,1}, k_{c,2})$，不足 3 位补 $0$。
- **单字全码**：对 `chars` 中的每个字条目，遍历其 `initials` 中的每个声母 $s$：
  - 若 $s = \text{"0"}$（零声母），取首码 $k_{\text{init}} = \phi(\text{zero\_initial})$；若该键位已出现在同字的其他固定声母中，则跳过该读音（不产生编码）；否则首码为 $k_{\text{init}}$；
  - 若 $s \neq \text{"0"}$，首码为 $s$ 对应的键号；
  - 形码部分 $(c_0, c_1, c_2)$：
    - 若为整字（存在 `whole: c`），取部件 $c$ 的形码 $(k_{c,0}, k_{c,1}, k_{c,2})$；若 $k_{c,1} = 0$（单根部件字），按 `repeats[c]` 将 $k_{c,0}$ 重复至 2 码或 3 码（`repeats = 2` 时 $c_1 = c_0$；`repeats = 3` 时 $c_1 = c_2 = c_0$）；
    - 若为复合体（存在 `sources`），依次对 `sources` 中的每项取码：`["root", r]` 取 $\phi(r)$，`["component", c, off]` 取 $k_{c,\text{off}}$，不足 3 位补 $0$。
  - 将有效首码与非零形码拼接为 2–4 码全码字符串 $w$。

- **选重**：原始全码相同的有效条目按字频降序排列，同频按 `chars` 中的先后顺序排列。每组首项免选，其余每项计一次选重。简码只影响实际输入码的长度，有简码时取简码长度。
- **权重**：字频序按同样的顺序从 1 开始。字 $i$ 的原始字频序权重为 $w_i = \exp(-i/1500)$，原始字频记作 $f_i$，该字的有效声母数记作 $m_i$。设 $W = \sum_i w_i$、$F = \sum_i f_i$，两种权重先按全部字归一化，再平分至该字去重后的有效声母条目。

| 指标 | JSON 字段 | 计算方式 |
| --- | --- | --- |
| 字频序加权选重率 | `rank_weighted_collision_rate` | 对全码选重条目求和 $\sum w_i/(W m_i)$ |
| 字频加权选重率 | `frequency_weighted_collision_rate` | 对全码选重条目求和 $\sum f_i/(F m_i)$ |
| 不加权选重数 | `total_collisions` | 原始全码每组条目数减 1，再求和 |
| 平均码长 | `average_code_length` | 对全部有效条目的实际输入码长度按 $f_i/(F m_i)$ 加权求和。长度只计编码键 |

两种选重率均以 0 到 1 的比例输出。`unique_codes` 统计不同的原始全码。独立评分器最小化 $J = \text{字频序加权选重率} + 0.006 \times \text{平均码长}$。平均码长 2.5 是调参目标。

---

## 2. 输入与输出格式

### 2.1 输入文件（`input.json`，UTF-8，版本 6）

由 `bun feihua/prepare.ts` 生成于 `output/feihua/input.json`，全英文字段，仅保留求解与评分所需数据：

```json
{
	"version": 6,
	"merge_order": [2340, 0, 1, "..."],
	"zero_initial": 2340,
	"same_stroke_roots": [12, 34, 56],
	"local_constraints": [[[0, 1], [2]]],
	"roots": [
		{
			"name": "字形-00258",
			"domain": "full",
			"space": ["a", "b", 5, ["声-b", "b"]]
		},
		{
			"name": "字形-f0000",
			"domain": "small",
			"space": [null, "a", "o", 12]
		}
	],
	"components": [
		{
			"candidates": [[5], [0], [1]],
			"splits": [[0], [1, 2]]
		}
	],
	"chars": [
		{ "initials": ["b"], "frequency": 100, "whole": 0 },
		{ "initials": ["b", "0"], "frequency": 200, "sources": [["root", 7], ["component", 1, 0]] }
	]
}
```

| 字段                | 类型                               | 说明                                                                                                                                  |
| ------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `version`           | `6`                                | 输入格式版本号                                                                                                                        |
| `merge_order`       | `number[]`                         | 覆盖全部 `roots` 的拓扑序（归并目标恒在源根之前）                                                                                     |
| `zero_initial`      | `number \| null`                   | 零声母决策在 `roots` 中的索引                                                                                                         |
| `same_stroke_roots` | `[number, number, number] \| null` | 同笔主根在 `roots` 中的索引                                                                                                           |
| `local_constraints` | `number[][][]`                     | 跨部件局部一致性等价类（元素为全局拆分编号）                                                                                          |
| `roots`             | `Root[]`                           | 字根列表；`domain` 为 `"small" \| "complement" \| "full"`；`space` 元素为 `null` / 单键字符 / 归并目标索引 / `[锚点名, 单键]`         |
| `components`        | `Component[]`                      | 部件列表；`candidates` 为各候选的字根索引数组；`splits` 为按根数升序的合法拆分（本部件候选下标）                                      |
| `chars`             | `Char[]`                           | 汉字列表；`initials` 为声母单键列表（`"0"` 表示零声母）；`frequency` 为字频；`whole` 为部件索引，`sources` 为 `["root", r]` 或 `["component", c, offset]` |

字频使用 `hanzi-chai` 原始词典中同一单字的频数之和。各字频数需为非负有限数，字频总和须为有限正数。版本 5 输入仍可读取，各字按等频处理。

### 2.2 输出解文件（`solution.json`，UTF-8）

```json
{
	"assignments": [0, 0, "..."],
	"splits": [0, 1, "..."],
	"selected_roots": [5, 0, 4294967295, "..."],
	"repeats": [1, 2, "..."],
	"short_lengths": [1, 0, 2]
}
```

- `assignments`：长度等于 `roots.length`。
- `splits`、`repeats`：长度等于 `components.length`。
- `selected_roots`：长度等于全部部件 `candidates` 长度之和（按部件顺序拼接），无可用根处填 `4294967295`。
- `short_lengths`：长度等于每字去重的声明声母数之和，含在实际键位上合并的零声母。省略时所有条目均用全码。

---

## 3. 评分与运行命令

- **独立客观评分（权威裁判，固定硬上限不接受覆盖参数）**：

  ```bash
  bun feihua/score.ts <solution.json> --input output/feihua/input.json
  ```

  输出 JSON（`valid`、`objective` 及 `metrics`），有效解退出码为 `0`，无效解退出码为 `1`。

- **本地 TypeScript 求解器**：

  ```bash
  bun feihua/solver.ts --input output/feihua/input.json --output output/feihua-optimization/solution.json --seconds 60 --seed 42
  ```

  可用 `--length-weight` 试验搜索用码长系数。独立评分始终使用固定系数 0.006。
