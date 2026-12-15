# 汉字编码算法・冰雪拼音特化

本仓库维护冰雪系列中文输入方案的优化问题。各方案独立定义编码规则、冻结输入和评分方法。

| 方案 | 优化内容 | 文档 |
| --- | --- | --- |
| 冰雪飞花 | 联合调整声母布局、字根键位和部件拆分，降低均衡平均码长与混合重码率。 | [设计与运行](feihua/AGENTS.md) · [问题说明](feihua/PROBLEM.md) |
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
npm run check
npm run typecheck
```

## 用 libchai-evolve 准备问题目录

各方案的 `PROBLEM.md` 约定输入、解文件和评分协议。`score.ts` 独立校验解并计算目标值。演化期间保持输入不变，比较不同解时使用同一份冻结输入和评分器。

- 飞花直接使用 `feihua/`，运行命令见[飞花演化示例](feihua/AGENTS.md#用-libchai-evolve-演化求解器)。
- 二拼、清韵和四拼按各自的问题说明准备 `input.json`，再运行 `bun common/prepare-evolve.ts <方案> <输入目录> [目标目录]`。方案名取 `snow2`、`qingyun` 或 `snow4`。脚本校验输入后，将 `PROBLEM.md`、`score.ts` 和 `data/input.json` 写入目标目录，默认位置为 `output/evolve/<方案>/`。

本仓库的单文件候选协议使用 Bun 调度、Cargo 缓存 `serde_json` 和支持派生宏的 `serde`，再由 `rustc` 编译候选。请使用提供 `libchai-evolve` 类型和命令行入口的兼容版本。省略 `--targets` 时，框架同时最小化评分器 `objectives` 中的全部指标。
