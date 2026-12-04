# 汉字编码算法・冰雪拼音特化

飞花用 Bun 运行 TypeScript 求解器 `feihua/solver.ts`，由 `feihua/score.ts` 独立评分。求解器优化原始全码的字频序加权选重率，并分配 1–3 键简码以降低平均码长。后处理导出全码表 `code.txt` 和简码表 `short-code.txt`。

```bash
# 1. 生成问题输入（output/feihua/input.json）
bun feihua/prepare.ts

# 2. 限时搜索，输出 solution.json
bun feihua/solver.ts --input output/feihua/input.json --output output/feihua-optimization/solution.json --seconds 60

# 3. 独立客观校验与打分
bun feihua/score.ts output/feihua-optimization/solution.json --input output/feihua/input.json

# 4. 可选：生成小鱼数据、拆分取码报告和字根图到 output/feihua-current/（需要 Bun 和 Inkscape）
bun feihua/postprocess.ts --tree-data output/feihua/input.json --solution output/feihua-optimization/solution.json
```

## 冰雪二拼

二拼用字形库生成连续笔画候选，在 `minimal` 字集上优化全码选重数。取码规则、参数和产物见[设计说明](snow2/design.md)。

```bash
bun snow2/preprocess.ts
bun snow2/solver.ts
bun snow2/score.ts output/snow2/solution.json
bun snow2/postprocess.ts
```

## 用 libchai-evolve 运行飞花、二拼、清韵和四拼

- [冰雪飞花](feihua/PROBLEM.md)
- [冰雪二拼](snow2/PROBLEM.md)
- [冰雪清韵](qingyun/PROBLEM.md)
- [冰雪四拼手机键位](snow4/PROBLEM.md)

按对应问题说明冻结 `input.json`。以下以二拼为例，其余方案使用 `feihua`、`qingyun` 或 `snow4` 替换 `snow2` 及其数据目录。

```bash
# 接续上面的二拼预处理，生成完整的框架问题目录
bun scripts/prepare-evolve.ts snow2 output/snow2

# 由框架从零生成和验证单文件 Rust 求解器
bun ../libchai-evolve/src/cli.ts run -p ./output/evolve/snow2 --cores 4 --wall-budget 30m --agent codex

# 用同一冻结输入独立评分
bun ../libchai-evolve/src/cli.ts score ./output/evolve/snow2 /path/to/solution.json
```

准备脚本的第三个参数可指定生成目录。例如传入 `../libchai-evolve/problems/snow2` 后，可在框架中直接通过问题名 `snow2` 运行。每个方案目录维护一份问题说明和一份独立评分器。
