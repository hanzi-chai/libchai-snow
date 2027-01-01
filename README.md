# 汉字编码算法・冰雪拼音特化

本仓库维护冰雪系列中文输入方案的优化问题。各方案独立定义编码规则、冻结输入和评分方法。

| 方案 | 优化内容 | 文档 |
| --- | --- | --- |
| 冰雪飞花 | 联合调整声母布局、字根键位和部件拆分，综合优化单字选重率、词重码率、码长和当量。 | [设计与运行](feihua/AGENTS.md) · [问题说明](feihua/PROBLEM.md) |
| 冰雪二拼 | 用声母、带调韵母和连续笔画字根编码，减少 `minimal` 字集的全码选重数。 | [设计与运行](snow2/AGENTS.md) · [问题说明](snow2/PROBLEM.md) |
| 冰雪清韵 | 联合安排字根、声韵元素和补码，兼顾简繁选重、码长、手感和记忆难度。 | [问题说明](qingyun/PROBLEM.md) |
| 冰雪四拼手机键位 | 在 17,280 种手机布局中，按相邻键对的使用频数降低平均按键转移代价。 | [问题说明](snow4/PROBLEM.md) |

## 环境准备

本地工具用 Bun 运行 TypeScript。`package.json` 引用同级目录中的 `hanzi-chai`。首次运行飞花或二拼的预处理前，先准备共享字库和构建产物。以下命令从本仓库根目录开始执行。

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

## 飞花命令行

在仓库根目录运行。生成输入会下载北语字频表，生成字根图需要安装 Inkscape。

```bash
bun run feihua
# 按 feihua/PROBLEM.md 准备与本次输入匹配的 feihua/output/solution.json
bun run feihua:export
```

两条命令都使用 `feihua/index.ts`，导出命令会传入 `--export`。第一步将输入写入 `feihua/output/input.json`。第二步校验解、预算和当前配置，在同一目录生成字根映射 `config.yaml`、字根图 `root-chart.svg`、`root-chart.png`、`root-chart.pdf`、全码表 `code.txt` 和简码表 `short-code.txt`。可以用 `--solution` 和 `--input` 指定其他解和输入文件，或用 `--inkscape` 指定可执行文件。

各方案的 `PROBLEM.md` 约定输入、解文件和评分规则。比较不同解时使用同一份冻结输入和评分器。飞花的 `feihua/score.ts` 提供独立评分函数。

## 本地优化实验

由主 Agent 为每轮实验取名，替换命令中的 `NAME`。`bun run experiment NAME create feihua` 在 `experiments/NAME/` 创建独立的数据库、快照和任务目录。单独运行 `bun run experiment` 可列出所有实验，用 `bun run experiment NAME digest` 查看进展。默认不设总时限，在会话中说停后由主 Agent 执行 `bun run experiment NAME stop`。

`bun run monitor` 打开本地监控页，可按实验查看进展和审计状态，也可用一句话提议研究方向。提议交由主 Agent 评估，不会直接启动程序。命令行与实验管理见[优化实验指南](optimize/AGENTS.md)，组织多 Agent 实验可参考[提示词模板](optimize/PROMPT.md)。

## 本地方案编辑器

运行 `bun run dev` 启动 Vite，访问[飞花编辑器](http://localhost:4185/feihua)。可用 `bun run dev --port 4186 --open /feihua` 指定端口并打开浏览器。启动服务和保存修改都会重新生成输入。

- `web/index.tsx` 启动 React 和 React Router，统一引入 `web/index.css`。Vite 按 `web/<方案>/*.tsx` 自动生成路由，`web/components/<方案>-layout.tsx` 提供布局。增加方案目录后重启服务。
- `web/components/` 集中存放布局、子组件和共享界面工具。`vite.config.mts` 通过 `configureServer` 挂载 `web/feihua/index.ts` 的 `/api/feihua/` 接口，复用 `feihua/` 的输入生成、评分与导出逻辑。`bun run build` 将前端构建到 `output/web/`，编辑需要本地服务。
- `common/` 存放不可分单元、形托和归并登记。动态候选字根和扩展拆分的开关保存在 `feihua/extended-splits.yaml`。形托标注流程见[形托标注指引](common/SHAPE.md)。
- 在[求解结果](http://localhost:4185/feihua/report)选择本地解或读取默认解，可交互查看指标、拆分和编码。生成的文件保存在 `feihua/output/`。在[帕累托前沿](http://localhost:4185/feihua/report?view=frontier)可比较默认解及 `feihua/output/solutions/` 下的其他 JSON 解。
