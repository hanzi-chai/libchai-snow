# 汉字编码算法・冰雪拼音特化

飞花用 Bun 运行 TypeScript 求解器 `feihua/solver.ts`，由 `feihua/score.ts` 独立评分。搜索从全码相同的字对定位可调整的字根或拆分，通过多轮退火改进解。A 区 20 个键各指定一个成字键名字根（可连同按字源归并的同源字根构成键名字根组），对应成字全码为叠键。无理字根成字直取声母加根键，其余部件字从冻结候选中选择扩展拆分，可沿用基本拆分，也可先取扩展根或按最常用音定键的 minimal 成字部件。必要根不能作读音首根，可选根仅在当前解未启用时可作读音首根。扩展首根须包含部件的首笔或末笔，并保持单元完整。余笔按原笔序重新编号后依照 `unit` 公理取基本根。整字取 B 区单根时，全码固定为 `ABB`，可分配二级简码 `AB`。优化目标为均衡平均码长（一级简码计 1.5 键，常规平均码长记在 `metrics.average_code_length` 中，一级简码计 2 键）与混合重码率 `mixed_collision_rate`。混合值为单字频序加权重码率加上 0.1 倍词频加权重码率，单字权重按 `exp(-i/2000)` 分配。`metrics.character_collision_rate` 按原始字频加权，`metrics.character_exponential_collision_rate` 按上述指数权重加权，两项分别确定组内首选。原选重数保留在 `metrics.total_collisions`。单字选重只用一、二级简码避重。例如两个四码全码相同，给其中一个分配三级简码能缩短码长，该组仍计一次选重。后处理导出全码表 `code.txt` 和简码表 `short-code.txt`。

单字频数来自[邢红兵《25亿字语料汉字字频表》](https://faculty.blcu.edu.cn/xinghb/zh_CN/article/167473/content/1437.htm)，取附件的 `token` 列。来源页注明仅供研究使用。

```bash
# 1. 下载北语字频并冻结默认词库与问题输入（output/feihua/input.json）
bun feihua/preprocess.ts

# 2. 限时搜索，输出 solution.json
bun feihua/solver.ts --input output/feihua/input.json --output output/feihua-optimization/solution.json --seconds 60

# 3. 独立客观校验与打分
bun feihua/score.ts output/feihua-optimization/solution.json --input output/feihua/input.json

# 4. 可选：生成小鱼数据、拆分取码报告和字根图到 output/feihua-current/（需要 Bun 和 Inkscape）
GDK_BACKEND=none bun feihua/postprocess.ts --tree-data output/feihua/input.json --solution output/feihua-optimization/solution.json
```

单字、词和字根音托分别保留 `z/zh`、`c/ch`、`s/sh`、`y/yu`。只有 `yu yuan yue yun` 取 `yu`。预处理默认 `--initial-mode fixed`，沿用原有键位，零声母自由布局。`free` 允许 25 个声母自由重组到 A 区 20 键。两种输入和解可以分别保存。

```bash
for mode in fixed free; do
  dir="output/feihua-initials/$mode"
  bun feihua/preprocess.ts --initial-mode "$mode" --output-dir "$dir"
  bun feihua/solver.ts --input "$dir/input.json" --output "$dir/solution.json" --seconds 60 --seed 42
  bun feihua/score.ts "$dir/solution.json" --input "$dir/input.json"
  GDK_BACKEND=none bun feihua/postprocess.ts --tree-data "$dir/input.json" --solution "$dir/solution.json" --output-dir "$dir/report"
done
```

两种模式的解都在 `initial_keys` 中写出 25 个声母的键位，包括 `initial_keys["0"]`。热启动、置换和后处理可直接读取旧解，输出统一使用新格式。

自由模式下 TypeScript 求解器每个冷启动线程独立抽取分组，热启动沿用给定解的非零声母布局。声母决策和简码格式见[飞花问题说明](feihua/PROBLEM.md)。

运行 `bun feihua/edit-extra.ts` 可打开[本地字根编辑页](http://127.0.0.1:4185/#roots)。在「字根与决策空间」可直接禁用动态额外字根，或将「手动禁用」筛选为「已禁用」后点「恢复」，最后点「保存到 extra.yaml」。保存后会重新生成 `output/feihua/input.json` 和核查页。

预处理默认采用单元跳笔公理。基本拆分先取根数最少的，再优先选无跳笔的，最后按大根优先比较。保留框内成根的并列规则。对比两种拆分公理时，可隔离产物并优先降低混合重码率。

```bash
for axiom in connected unit; do
  dir="output/feihua-axioms/$axiom"
  bun feihua/preprocess.ts --axiom "$axiom" --output-dir "$dir"
  bun feihua/solver.ts --collision-first --input "$dir/input.json" --output "$dir/seed-42.json" --seconds 60 --threads 1 --seed 42
done
```

旧输入缺少 `words` 时，先重新预处理并组装框架问题目录。求解器可用 `--init <solution.json>` 从已有可行解继续搜索。

用 `--tie-break continuous-first|large-first|random` 可独立指定同根数时的优先规则。`continuous-first` 先比较有无跳笔，再比较字根大小，是 `unit` 的默认值。`large-first` 沿用原来的大根优先。`random` 只比较根数，是 `connected` 的默认值。

形似归并使用按原因划分的等价类，手写登记在 `feihua/merge.yaml` 上半部。

## 冰雪二拼

二拼用字形库生成连续笔画候选，在 `minimal` 字集上优化全码选重数。取码规则、参数和产物见[设计说明](snow2/design.md)。

```bash
bun snow2/preprocess.ts
bun snow2/solver.ts
bun snow2/score.ts output/snow2/solution.json
bun snow2/postprocess.ts
```

## 用 libchai-evolve 演化求解器

在本仓库安装本地 npm 包。这里假定 `libchai-evolve` 和 `libchai-snow` 是同级目录。框架使用 Bun 调度，用 Cargo 缓存 `serde_json` 与支持派生宏的 `serde`，由 `rustc` 编译单文件候选。

```bash
npm install -D ../libchai-evolve

# 正式演化允许 25 个声母自由分组，覆盖全部 20 键
bun feihua/preprocess.ts --initial-mode free --output-dir output/feihua-free
bun scripts/prepare-evolve.ts feihua output/feihua-free

# agents.json 中注册 astra63，模型设为 gpt-6.3-astra
npx libchai-evolve run -p ./output/evolve/feihua \
  --targets balanced_average_code_length=2.2,mixed_collision_rate=0.0174732 \
  --cores 12 --eval-concurrency 12 --wall-budget 2h --zero-baseline \
  --agents-config /path/to/agents.json --agent astra63 \
  --islands 4 --island-agents astra63,astra63,astra63,astra63 \
  --meta-agent astra63 --synthesis-agent astra63

# 演化结束后统一置换 A 区，保留原始解
bun feihua/normalize.ts --input output/evolve/feihua/data/input.json \
  --run /path/to/run --output-dir output/feihua-normalized

# 用同一份冻结数据独立复算解文件
npx libchai-evolve score ./output/evolve/feihua output/feihua-normalized/solution.json \
  --targets balanced_average_code_length=2.2,mixed_collision_rate=0.0174732
```

自由模式下，每个键都可以从归并到该键任一声母的合格字根中选键名。演化时不限制单字母声母的位置。`normalize.ts` 为冠军解和每个非支配解分别最大化单字母与同名键的匹配数，并核对置换前后评分。`layout.json` 和 `frontier.json` 记录声母分组、置换和匹配上限。单独整理一个解时，将 `--run /path/to/run` 换成 `--solution /path/to/solution.json`。

示例沿用均衡码长软参考值 `2.2` 和旧口径下的混合重码率软参考值 `0.0174732`。切换字频或指数权重后，比较新旧解时须在同一份输入和评分器下复算。每个种子的解单独验算。若一个解在两项上都不差且至少一项更好，它就支配另一个解。运行目录的 `solutions/pool.json` 保存已发现的各个非支配向量、对应解文件以及 Agent 推荐的解和理由。

省略 `--targets` 时，框架同时最小化评分器 `objectives` 中的全部指标。二拼和四拼也使用相同格式，各有一个目标。

[冰雪二拼](snow2/PROBLEM.md)、[冰雪清韵](qingyun/PROBLEM.md)和[冰雪四拼手机键位](snow4/PROBLEM.md)使用同一个入口。按对应问题说明准备 `input.json`，再传入 `snow2`、`qingyun` 或 `snow4` 和输入目录。准备脚本会复制 `PROBLEM.md`、默认导出 `evaluate(solution)` 的 `score.ts`，以及冻结输入 `data/input.json`。默认目标是 `output/evolve/<方案>/`，也可以用第三个参数指定目录。
