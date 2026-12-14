# AGENTS.md

**总是用中文回复。**

## 项目结构

本仓库维护冰雪系列中文输入方案的优化问题。本地工具用 Bun 运行 TypeScript。内部标识符优先使用中文，框架接口和 JSON 协议使用规定的英文字段。

- `feihua/` 存放飞花的 TypeScript 求解器、独立评分、输入预处理和展示工具。设计见 [DESIGN.md](feihua/DESIGN.md)，约束和评分协议见 [PROBLEM.md](feihua/PROBLEM.md)。
- `snow2/`、`qingyun/` 和 `snow4/` 分别维护独立的 `score.ts` 与 `PROBLEM.md`。修改约束、编码或目标时，同步更新问题说明。
- 飞花的输入、解和导出文件平铺在 `feihua/output/`。`libchai-evolve` 可直接加载 `feihua/`，通过 `--problem-dir` 传入问题目录，求解器按方案说明读取 `output/input.json`。
- `scripts/prepare-evolve.ts` 将二拼、清韵或四拼组装为框架问题目录，默认生成到 `output/evolve/`。

## 字形微调

「微调字形」指通过共享字库 API 更新远程数据库。先核对线上字形及其引用关系，用拟议改动验证笔形和受影响的拆分候选。写入后逐条回读，再用同步后的共享数据生成飞花输入和报告。方案专用的认同规则在方案代码中维护。远程写入流程见 [共享字库维护指导](../hanzi-chai/api/AGENTS.md)。

## 笔顺排序

本仓库的「笔顺字典序」按 `hanzi-chai/src/classifier.ts` 中 `默认分类器` 声明笔画名称的先后逐笔比较。例如同属第 4 类的点、平点、捺、平捺也各有顺位。「笔画数－笔顺字典序」先按笔画数升序，再按上述顺位比较原笔名序列。字形笔顺完全相同时按字形 ID 升序。实现时复用 `scripts/glyphs.ts` 的 `比较笔画顺序`。

## 运行与检查

执行 `npm run check` 和 `npm run typecheck` 检查 TypeScript。使用 Bun 执行预处理、求解、评分和框架 CLI，命令见 [README.md](README.md)。

修改编码或评分器时，使用对应的冻结输入和解通过框架 CLI 复算。要改动飞花的编码或展示，先读飞花设计文档，并使用对应输入检查码表和指标。若缺少真实方案数据，说明验证使用的样例和缺失的数据。

本地安装的 `libchai-evolve` 框架评估候选时用 Cargo 缓存 JSON 依赖，再用 `rustc` 编译候选文件。单文件候选可使用标准库、`serde_json` 和带派生宏的 `serde`，须单核串行执行，并实现在问题说明中约定的命令行与解文件协议。
