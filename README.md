# 汉字编码算法・冰雪拼音特化

飞花用 Bun 运行 TypeScript 求解器 `feihua/solver.ts`，由 `feihua/score.ts` 独立评分。搜索从全码相同的字对定位可调整的字根或拆分，通过多轮退火改进解。A 区每个键必须有声母归并字根。默认目标使用原始全码的字频序加权选重率和均衡码长，均衡码长将一级简码计为 1.5。后处理导出全码表 `code.txt` 和简码表 `short-code.txt`。

```bash
# 1. 下载知乎字频并生成问题输入（output/feihua/input.json）
bun feihua/preprocess.ts

# 2. 限时搜索，输出 solution.json
bun feihua/solver.ts --input output/feihua/input.json --output output/feihua-optimization/solution.json --seconds 60

# 3. 独立客观校验与打分
bun feihua/score.ts output/feihua-optimization/solution.json --input output/feihua/input.json

# 4. 可选：生成小鱼数据、拆分取码报告和字根图到 output/feihua-current/（需要 Bun 和 Inkscape）
bun feihua/postprocess.ts --tree-data output/feihua/input.json --solution output/feihua-optimization/solution.json
```

运行 `bun feihua/edit-extra.ts` 可打开[本地字根编辑页](http://127.0.0.1:4185/#roots)。在「字根与决策空间」点「禁用」，或在「剔除备选」按「手动」筛选并点「恢复」，最后点「保存到 extra.yaml」。保存后会重新生成 `output/feihua/input.json` 和核查页。

预处理默认采用单元跳笔和同根数大根优先。对比两种拆分公理时，可隔离产物并仅优化不加权全码选重数。

```bash
for axiom in connected unit; do
  dir="output/feihua-axioms/$axiom"
  bun feihua/preprocess.ts --axiom "$axiom" --output-dir "$dir"
  bun feihua/solver.ts --unweighted --input "$dir/input.json" --output "$dir/seed-42.json" --seconds 60 --threads 1 --seed 42
done
```

求解器可用 `--init <solution.json>` 从已有可行解继续搜索。

用 `--tie-break random|large-first` 可独立指定同根数时的优先规则，交叉对比两种跳笔规则。

形似归并使用按原因划分的等价类，手写登记在 `feihua/merge.yaml` 上半部。运行历史最强候选改造的单核 Rust 求解器，可用以下命令仅优化全码选重数。

```bash
rustc --edition=2021 -O feihua/solver.rs -o output/feihua/solver
output/feihua/solver --data-dir output/feihua --threads 1 --time-budget 60 --seed 101 --output output/feihua/solution.json
```

## 冰雪二拼

二拼用字形库生成连续笔画候选，在 `minimal` 字集上优化全码选重数。取码规则、参数和产物见[设计说明](snow2/design.md)。

```bash
bun snow2/preprocess.ts
bun snow2/solver.ts
bun snow2/score.ts output/snow2/solution.json
bun snow2/postprocess.ts
```

## 用 libchai-evolve 演化求解器

在本仓库安装本地 npm 包。这里假定 `libchai-evolve` 和 `libchai-snow` 是同级目录。框架使用 Bun 调度，由 `rustc` 编译候选求解器。

```bash
npm install -D ../libchai-evolve

# 生成并冻结飞花输入
bun feihua/preprocess.ts
bun scripts/prepare-evolve.ts feihua output/feihua

# 由 Agent 根据问题说明和冻结数据自主设计、演化单文件 Rust 求解器
npx libchai-evolve run -p ./output/evolve/feihua --cores 4 --wall-budget 30m --agent codex

# 用同一份冻结数据独立复算解文件
npx libchai-evolve score ./output/evolve/feihua /path/to/solution.json
```

[冰雪二拼](snow2/PROBLEM.md)、[冰雪清韵](qingyun/PROBLEM.md)和[冰雪四拼手机键位](snow4/PROBLEM.md)使用同一个入口。按对应问题说明准备 `input.json`，再传入 `snow2`、`qingyun` 或 `snow4` 和输入目录。准备脚本会复制 `PROBLEM.md`、默认导出 `evaluate(solution)` 的 `score.ts`，以及冻结输入 `data/input.json`。默认目标是 `output/evolve/<方案>/`，也可以用第三个参数指定目录。
