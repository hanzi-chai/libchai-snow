# 汉字编码算法・冰雪拼音特化

飞花用 Bun 运行 TypeScript 求解器 `feihua/solver.ts`，由 `feihua/score.ts` 独立评分。搜索从全码相同的字对定位可调整的字根或拆分，通过多轮退火改进解。A 区 20 个键各指定一个成字键名字根（可连同按字源归并的同源字根构成键名字根组），对应成字全码为叠键。无理字根成字直取声母加根键，其余部件字从冻结候选中选择扩展拆分，可沿用基本拆分，也可先取任意位置的扩展根或未定义为必要根或可选根的 minimal 成字部件（按最常用音定键），再按余笔顺序取基本根。整字取 B 区单根时，全码固定为 `ABB`，可分配二级简码 `AB`。优化目标为均衡平均码长（一级简码计 1.5 键，常规平均码长记在 `metrics.average_code_length` 中，一级简码计 2 键）与选重数。选重只用一、二级简码避重。例如两个四码全码相同，给其中一个分配三级简码能缩短码长，该组仍计一次选重。后处理导出全码表 `code.txt` 和简码表 `short-code.txt`。

```bash
# 1. 下载知乎字频并生成问题输入（output/feihua/input.json）
bun feihua/preprocess.ts

# 2. 限时搜索，输出 solution.json
bun feihua/solver.ts --input output/feihua/input.json --output output/feihua-optimization/solution.json --seconds 60

# 3. 独立客观校验与打分
bun feihua/score.ts output/feihua-optimization/solution.json --input output/feihua/input.json

# 4. 可选：生成小鱼数据、拆分取码报告和字根图到 output/feihua-current/（需要 Bun 和 Inkscape）
GDK_BACKEND=none bun feihua/postprocess.ts --tree-data output/feihua/input.json --solution output/feihua-optimization/solution.json
```

运行 `bun feihua/edit-extra.ts` 可打开[本地字根编辑页](http://127.0.0.1:4185/#roots)。在「字根与决策空间」点「禁用」，或在「剔除备选」按「手动」筛选并点「恢复」，最后点「保存到 extra.yaml」。保存后会重新生成 `output/feihua/input.json` 和核查页。

预处理默认采用单元跳笔和同根数大根优先。对比两种拆分公理时，可隔离产物并优先降低选重数。

```bash
for axiom in connected unit; do
  dir="output/feihua-axioms/$axiom"
  bun feihua/preprocess.ts --axiom "$axiom" --output-dir "$dir"
  bun feihua/solver.ts --unweighted --input "$dir/input.json" --output "$dir/seed-42.json" --seconds 60 --threads 1 --seed 42
done
```

求解器可用 `--init <solution.json>` 从已有可行解继续搜索。

用 `--tie-break random|large-first` 可独立指定同根数时的优先规则，交叉对比两种跳笔规则。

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

# 生成并冻结飞花输入
bun feihua/preprocess.ts
bun scripts/prepare-evolve.ts feihua output/feihua

# 同时降低均衡平均码长与选重数
npx libchai-evolve run -p ./output/evolve/feihua \
  --targets balanced_average_code_length=2.2,total_collisions=100 \
  --cores 12 --eval-concurrency 12 --wall-budget 1h --agent codex_astra

# 用同一份冻结数据独立复算解文件
npx libchai-evolve score ./output/evolve/feihua /path/to/solution.json \
  --targets balanced_average_code_length=2.2,total_collisions=100
```

`2.2` 和 `100` 是供 Agent 判断取舍的软参考值。每个种子的解单独验算。若一个解在两项上都不差且至少一项更好，它就支配另一个解。运行目录的 `solutions/pool.json` 保存已发现的各个非支配向量、对应解文件以及 Agent 推荐的解和理由。

省略 `--targets` 时，框架同时最小化评分器 `objectives` 中的全部指标。二拼和四拼也使用相同格式，各有一个目标。

[冰雪二拼](snow2/PROBLEM.md)、[冰雪清韵](qingyun/PROBLEM.md)和[冰雪四拼手机键位](snow4/PROBLEM.md)使用同一个入口。按对应问题说明准备 `input.json`，再传入 `snow2`、`qingyun` 或 `snow4` 和输入目录。准备脚本会复制 `PROBLEM.md`、默认导出 `evaluate(solution)` 的 `score.ts`，以及冻结输入 `data/input.json`。默认目标是 `output/evolve/<方案>/`，也可以用第三个参数指定目录。
