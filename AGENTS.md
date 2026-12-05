# AGENTS.md

**总是用中文回复。**

## 项目结构

本仓库维护冰雪系列中文输入方案的优化问题。本地工具用 Bun 运行 TypeScript。内部标识符优先使用中文，框架接口和 JSON 协议使用规定的英文字段。

- `feihua/` 存放飞花的 TypeScript 求解器、独立评分、输入预处理和展示工具。设计见 [DESIGN.md](feihua/DESIGN.md)，约束和评分协议见 [PROBLEM.md](feihua/PROBLEM.md)。
- `snow2/`、`qingyun/` 和 `snow4/` 分别维护独立的 `score.ts` 与 `PROBLEM.md`。修改约束、编码或目标时，同步更新问题说明。
- `scripts/prepare-evolve.ts` 将飞花、二拼、清韵或四拼的问题说明、独立评分器和冻结输入组装成 npm 安装的 `libchai-evolve` 能加载的问题目录。默认生成到 `output/evolve/`。

## 运行与检查

执行 `npm run check` 和 `npm run typecheck` 检查 TypeScript。使用 Bun 执行预处理、求解、评分和框架 CLI，命令见 [README.md](README.md)。

修改编码或评分器时，使用对应的冻结输入和解通过框架 CLI 复算。要改动飞花的编码或展示，先读飞花设计文档，并使用对应输入检查码表和指标。若缺少真实方案数据，说明验证使用的样例和缺失的数据。

本地安装的 `libchai-evolve` 框架评估候选时单独使用 `rustc` 编译候选文件。候选须使用标准库、单核串行执行，并实现在问题说明中约定的命令行与解文件协议。
