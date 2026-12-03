# 汉字编码算法・冰雪拼音特化

飞花用 Bun 运行 TypeScript 求解器 `feihua/solver.ts`，由 `feihua/score.ts` 独立评分。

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

## 用 libchai-evolve 运行二拼、清韵和四拼

- [冰雪二拼](snow2/PROBLEM.md)
- [冰雪清韵](qingyun/PROBLEM.md)
- [冰雪四拼手机键位](snow4/PROBLEM.md)

按对应问题说明冻结 `input.json`。以下以二拼为例，另两个方案使用 `qingyun` 或 `snow4` 替换 `snow2`。

```bash
# 数据目录内包含 input.json，脚本将生成完整的框架问题目录
bun scripts/prepare-evolve.ts snow2 /path/to/snow2-data

# 由框架从零生成和验证单文件 Rust 求解器
bun ../libchai-evolve/src/cli.ts run -p ./output/evolve/snow2 --cores 4 --wall-budget 30m --agent codex

# 用同一冻结输入独立评分
bun ../libchai-evolve/src/cli.ts score ./output/evolve/snow2 /path/to/solution.json
```

准备脚本的第三个参数可指定生成目录。例如传入 `../libchai-evolve/problems/snow2` 后，可在框架中直接通过问题名 `snow2` 运行。三个方案目录各维护一份问题说明和一份独立评分器。
