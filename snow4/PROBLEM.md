# 冰雪四拼手机键位布局

旧版程序枚举手机布局的键组排列。这里延续这 17,280 种布局，并以加权平均键对代价定义评分。输入提供已经完成四拼取码的元素序列的相邻键对频数，以及手机上的按键转移代价。

## 决策空间

- 固定元素 `b p m d t n` 保持原键位。
- 四个三键组 `gkh jqx zcs wyv` 整组置换到 `GKH JQX ZCS WYV`。组内相对位置固定。
- 三个单键元素 `r l f` 置换到 `R L F`。
- 五个元音元素 `a e i o u` 置换到 `A E I O U`。

`solution.json` 由三个数组组成，分别为长 4 的 `triples`、长 3 的 `singles` 和长 5 的 `vowels`。数组按上述源元素顺序给出目标组或目标位置的从 0 开始的索引，每组内部各索引恰用一次。例如恒等布局为 `{"triples":[0,1,2,3],"singles":[0,1,2],"vowels":[0,1,2,3,4]}`。

## 冻结数据与目标

`data/input.json` 的 `version` 为 1。`pairs` 为 `[两个源元素构成的字符串, 正频数]` 数组。`costs` 为有向目标键对到有限非负代价的映射，目标键集合为 `bpmdtnGKHJQXZCSWYVRLFAEIOU`，须给出所有有序组合，包括同键连按。

令 `M` 为布局，目标 `objectives.mean_pair_cost` 为以下加权均值，越小越好。 `Σ 频数(xy) × costs[M(x)M(y)] / Σ 频数(xy)`。评分器独立检查排列并重算代价，读音、元素序列和成本表均由冻结输入提供。

求解器接受框架统一的 `--problem-dir`、`--time-budget`、`--seed`、`--threads 1`、`--output` 及可选的 `--init`、`--meta`。从问题目录读取 `data/input.json`，在给定墙钟预算内写出解 JSON。
