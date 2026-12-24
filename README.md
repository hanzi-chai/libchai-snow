# 汉字编码算法・冰雪拼音特化

本仓库维护冰雪系列中文输入方案的优化问题。各方案独立定义编码规则、冻结输入和评分方法。

| 方案 | 优化内容 | 文档 |
| --- | --- | --- |
| 冰雪飞花 | 联合调整声母布局、字根键位和部件拆分，最小化编码效率指标和混合重码率。 | [设计与运行](feihua/AGENTS.md) · [问题说明](feihua/PROBLEM.md) |
| 冰雪二拼 | 用声母、带调韵母和连续笔画字根编码，减少 `minimal` 字集的全码选重数。 | [设计与运行](snow2/AGENTS.md) · [问题说明](snow2/PROBLEM.md) |
| 冰雪清韵 | 联合安排字根、声韵元素和补码，兼顾简繁选重、码长、手感和记忆难度。 | [问题说明](qingyun/PROBLEM.md) |
| 冰雪四拼手机键位 | 在 17,280 种手机布局中，按相邻键对的使用频数降低平均按键转移代价。 | [问题说明](snow4/PROBLEM.md) |

## 环境准备

本地工具用 Bun 运行 TypeScript。`package.json` 引用同级目录中的 `hanzi-chai` 和 `libchai-evolve`。首次运行飞花或二拼的预处理前，先准备共享字库和构建产物。以下命令从本仓库根目录开始执行。

```bash
cd ../hanzi-chai
bun install --frozen-lockfile
bun run fetch:data
curl -fsSL https://assets.chaifen.app/gf0014.txt -o data/gf0014.txt
bun run build

cd ../libchai-snow
bun install
# 飞花评分所需的线性当量表
curl -fsSL https://assets.chaifen.app/linear-equivalence.txt -o common/linear-equivalence.txt
npm run check
npm run typecheck
```

## 本地方案编辑器

运行 `bun run dev` 打开 [飞花](http://localhost:4185/feihua)。用 `bun run dev --port 4186 --no-open` 可指定端口并关闭自动打开浏览器。只需生成输入时运行 `bun run feihua --cli`。

- `common/` 存放不可分单元 `units.yaml`、字根形托 `shape.yaml`、形似归并 `merge.yaml` 和部首表 `gf0011.yaml`。读写逻辑见 `common/rules.ts`。形托和归并的编辑会修改共享文件，动态候选字根和扩展拆分的开关保存在 `feihua/extended-splits.yaml`。
- 根目录的 `index.tsx` 启动 React 和 React Router，`common/ui.tsx` 提供字形图、搜索、筛选、列表和弹窗。Vite 从每个方案的 `index.tsx` 发现首页，用 `components/layout.tsx` 包裹方案目录下的各个 `*.tsx` 页面。例如 `feihua/components.tsx` 对应 `/feihua/components`。新增方案目录后重启服务。
- `common/editor.ts` 在同一端口提供开发页面和 `/api/<方案>/` 接口。当前由飞花预处理器提供数据和保存操作。`bun run build` 只构建前端到 `output/web/`，编辑需要本地服务。打开 [报告与后处理](http://localhost:4185/feihua/report)，可选择本地解或读取 `feihua/output/solution.json`，生成报告并下载码表与图表。离线 HTML 和在线报告共用 React 组件。在[求解结果 → 帕累托前沿](http://localhost:4185/feihua/report?view=frontier)可用最近一轮的冻结输入扩展全部前沿布局，对比简码分配并下载码表。
- 形托标注指引和任务工具位于 `common/SHAPE.md`、`common/shape-task.ts`、`common/shape-codex.ts`。飞花的运行示例见 [生成形托候选](feihua/AGENTS.md#生成形托候选)。

## 用 libchai-evolve 准备问题目录

各方案的 `PROBLEM.md` 约定输入、解文件和评分协议。`score.ts` 独立校验解并计算目标值。演化期间保持输入不变，比较不同解时使用同一份冻结输入和评分器。

- 飞花直接使用 `feihua/`，运行命令见[飞花演化示例](feihua/AGENTS.md#用-libchai-evolve-演化求解器)。
- 二拼、清韵和四拼按各自的问题说明准备 `input.json`，再运行 `bun common/prepare-evolve.ts <方案> <输入目录> [目标目录]`。方案名取 `snow2`、`qingyun` 或 `snow4`。脚本校验输入后，将 `PROBLEM.md`、`score.ts` 和 `data/input.json` 写入目标目录，默认位置为 `output/evolve/<方案>/`。

本仓库的单文件候选协议使用 Bun 调度、Cargo 缓存 `serde_json` 和支持派生宏的 `serde`，再由 `rustc` 编译候选。请使用提供 `libchai-evolve` 类型和命令行入口的兼容版本。省略 `--targets` 时，框架同时最小化评分器 `objectives` 中的全部指标。
