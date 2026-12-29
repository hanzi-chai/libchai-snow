# AGENTS.md

**总是用中文回复。**

## 项目结构

本仓库维护冰雪系列中文输入方案的优化问题。本地工具用 Bun 运行 TypeScript。内部标识符优先使用中文，JSON 协议使用规定的英文字段。

- `common/` 维护共享的单元、形托、归并和 GF 0011 部首表，以及字形与数据工具。
- `optimize/` 提供各方案共用的本地优化工具。冻结实验、研究方向、独立审计提醒、任务调度和解库见[优化实验指南](optimize/AGENTS.md)。多 Agent 实验的组织方式见[提示词模板](optimize/PROMPT.md)。
- `experiments/` 存放各轮本地实验。主 Agent 自拟实验名，每个同名子目录独立保存冻结快照、数据库、任务、日志和研究材料。实验命令统一使用 `bun run experiment NAME 子命令`，不带参数时列出所有实验。
- `example/` 是最小化三码选重数的示例，键位约束、解格式和评分见 [问题说明](example/PROBLEM.md)。
- `web/` 存放 TSX 页面与组件、入口 `index.html` 和统一样式。飞花的编辑、核查、前沿和报告服务集中在 `web/feihua/index.ts`，由 Vite 的 `configureServer` 挂载。页面只从该文件导入类型。`bun run dev` 启动本地编辑器。`web/index.tsx` 启动 SPA 并引入统一样式 `web/index.css`。`web/feihua/index.tsx` 对应 `/feihua`，各页的布局、子组件和共享界面工具统一放在 `web/components/`。
- 飞花的核心代码只保留 `feihua/index.ts`（预处理、字根表与码表导出）和 `feihua/score.ts`（独立评分）。命令行和网页复用这两个模块。设计与运行见 [AGENTS.md](feihua/AGENTS.md)，约束和评分规则见 [PROBLEM.md](feihua/PROBLEM.md)。
- `snow2/`、`qingyun/` 和 `snow4/` 分别维护独立的 `score.ts` 与 `PROBLEM.md`。二拼的设计与运行见 [AGENTS.md](snow2/AGENTS.md)。修改约束、编码或目标时，同步更新问题说明。
- 飞花的输入、默认解和导出文件位于 `feihua/output/`。用 `bun run feihua` 生成输入，用 `bun run feihua:export` 从解生成字根表和码表。

## 文档维护

仅调整字形、字根、拆分、归并等数据时，不改动方案的文档。设计原理和维护流程写入对应目录的 AGENTS.md，求解器需要的输入输出协议、约束和评分规则写入 PROBLEM.md。

除非用户明确要求，不在这两份文档中摘录具体用字、字形 ID、映射实例或本次变更清单，也不抄录代码或配置中已有的完整名单。需要定位数据时，注明源文件和字段名。只有穷举本身定义规则时才列出全部取值。单次核验的样例、统计和对比结果放在会话回复或生成的报告中。

结束任务前检查这两份文档的改动。若某段内容会随个别数据增删而失效，而规则本身未变，就删去该段或改为引用数据来源。

## 笔顺排序

「按笔顺排序」的含义为：先按笔画数升序，再按横、竖、撇、点、折（`12345`）的完整类别序列比较字典序。仅当类别序列完全相同时，才按 `hanzi-chai/src/classifier.ts` 中 `默认分类器` 声明笔画名称的先后逐笔比较，最后按字形 ID 升序。例如「提横」的 `11` 排在「横竖」的 `12` 前面，同为 `11` 时「横横」排在「提横」前面。实现时复用 `common/glyphs.ts` 的 `比较笔画顺序`。

## 运行与检查

执行 `npm run check` 和 `npm run typecheck` 检查 TypeScript。使用 Bun 执行预处理和导出。网页改动还需运行 `bun run build`。共用环境准备见 [README.md](README.md)，飞花和二拼的运行命令见各自的 `AGENTS.md`。

修改编码或评分器时，使用对应的冻结输入和解调用方案的 `score.ts` 复算。要改动飞花的编码或展示，先读[飞花设计说明](feihua/AGENTS.md)，并使用对应输入检查码表和指标。若缺少真实方案数据，说明验证使用的样例和缺失的数据。
