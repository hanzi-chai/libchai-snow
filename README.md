# 汉字编码算法・冰雪拼音特化

飞花用 Bun 运行 TypeScript 求解器 `feihua/solver.ts`，由 `feihua/score.ts` 独立评分。搜索从全码相同的字对定位可调整的字根或拆分，通过多轮退火改进解。A 区每键可指定零个或一个成字键名字根（可连同按字源归并的同源字根构成键名字根组），对应成字全码为叠键。未指定键名的键在 `key_name_roots` 中填 `null`，仍须有声母。无理字根成字直取声母加根键，其余部件字从冻结候选中选择扩展拆分，可沿用基本拆分，也可先取扩展根或按最常用音定键的 minimal 成字部件。必要根不能作读音首根，可选根仅在当前解未启用时可作读音首根。扩展首根须包含部件的首笔或末笔，并保持单元完整。余笔按原笔序重新编号后依照 `unit` 公理取基本根。整字取 B 区单根时，全码固定为 `ABB`，评测可自动分配二级简码 `AB`。评测根据解中的全局参数 `lambda` 自动分配简码，最小化均衡平均码长加上 λ 倍单字指数重码率（一级简码计 1.5 键，重码率取小数）。优化目标为均衡平均码长（常规平均码长记在 `metrics.average_code_length` 中，一级简码计 2 键）与混合重码率 `mixed_collision_rate`。混合值为单字频序加权重码率加上 0.1 倍词频加权重码率，单字权重按 `exp(-i/2000)` 分配。`metrics.character_collision_rate` 按原始字频加权，`metrics.character_exponential_collision_rate` 按上述指数权重加权，两项分别确定组内首选。实际选重数保留在 `metrics.actual_collisions`，不设简码的全码选重数记在 `metrics.full_code_collisions`。单字选重只用一、二级简码避重。例如两个四码全码相同，给其中一个分配三级简码能缩短码长，该组仍计一次选重。后处理导出全码表 `code.txt` 和简码表 `short-code.txt`。

单字频数来自[邢红兵《25亿字语料汉字字频表》](https://faculty.blcu.edu.cn/xinghb/zh_CN/article/167473/content/1437.htm)，取附件的 `token` 列。来源页注明仅供研究使用。

```bash
# 1. 生成 feihua/output/input.json
bun run feihua --cli

# 2. 限时搜索，生成同目录的 solution.json
bun feihua/solver.ts --seconds 60

# 3. 独立复算
bun feihua/score.ts

# 4. 在同一目录生成小鱼数据、拆分取码报告和字根图
GDK_BACKEND=none bun feihua/postprocess.ts
```

飞花各阶段默认共用 `feihua/output/`。切换声母模式、拆分公理或并列规则会替换 `input.json`，需按新输入重新求解。生成报告只读取输入和解，重复运行会替换同名报告。

单字、词和字根音托分别保留 `z/zh`、`c/ch`、`s/sh`、`y/yu`。只有 `yu yuan yue yun` 取 `yu`。预处理默认 `--initial-mode fixed`，沿用原有键位，零声母自由布局。`free` 允许 25 个声母自由重组到 A 区 20 键。

两种模式的解都在 `initial_keys` 中写出 25 个声母的键位，包括 `initial_keys["0"]`。热启动、声母整理和后处理均要求当前格式的解。

自由模式下 TypeScript 求解器每个冷启动线程独立抽取分组，热启动沿用给定解的非零声母布局。用 `--lambda 3` 指定简码重码权重，冷启动默认 3，热启动默认沿用解中值。声母决策和自动最优简码规则见[飞花问题说明](feihua/PROBLEM.md)。

### 飞花预处理与编辑

| 命令 | 用途 |
| --- | --- |
| `bun run feihua` | 生成输入，启动本地服务并打开[字根与决策空间](http://127.0.0.1:4185/#roots) |
| `bun run feihua --cli` | 生成输入后退出，适合批处理 |
| `bun run feihua --no-open --port 4190` | 在指定端口启动服务，不自动打开浏览器 |

两种模式都写入 `feihua/output/input.json`。每次启动时并行下载北语字频表和加载字库。服务在内存中复用字频、字形分析和拆分候选，直接提供核查页。「字形配置与效果」在首次打开时生成，之后复用。按 Ctrl+C 停止服务。

在「管理归并组」或字根卡片的「归并组…」中增删改记录。支持搜索记录号（`#83`）、字形 ID（`00105`）、汉字（`十`）、笔顺前缀（`12` 或 `横竖`）和笔画数（`2画`）。增删后按记录顺序重新编号，归并记录变化后需按新输入重新求解。

创建归并组、完成编辑、确认删除、禁用或恢复字根后，服务自动校验，更新 `feihua/merge.yaml` 或 `feihua/extra.yaml` 并重写输入，页面随之刷新。

预处理默认采用单元跳笔公理。基本拆分先取根数最少的，再优先选无跳笔的，最后按大根优先比较。保留框内成根的并列规则。例如，使用连通公理并优先降低混合重码率时可运行

```bash
bun run feihua --cli --axiom connected
bun feihua/solver.ts --collision-first --seconds 60 --threads 1 --seed 42
```

求解器可用 `--init <solution.json>` 从已有可行解继续搜索。

用 `--tie-break continuous-first|large-first|random` 可独立指定同根数时的优先规则。`continuous-first` 先比较有无跳笔，再比较字根大小，是 `unit` 的默认值。`large-first` 沿用原来的大根优先。`random` 只比较根数，是 `connected` 的默认值。

形似归并在 `feihua/merge.yaml` 中逐条登记。预处理用记录在列表中的下标生成 `id`，从 0 开始。每条记录独立定义可归并的集合。普通归并的所有成员和代表须直接列在同一条记录中，主根不能借强归并附形参加其他记录。解中用数字 `class` 指定记录 ID。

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

# 正式演化允许 25 个声母自由分组，覆盖全部 20 键
bun run feihua --cli --initial-mode free

# agents.json 中注册 astra63，模型设为 gpt-6.3-astra
npx libchai-evolve run -p ./feihua \
  --targets balanced_average_code_length=2.2,mixed_collision_rate=0.0174732 \
  --cores 12 --eval-concurrency 12 --wall-budget 2h --zero-baseline \
  --agents-config /path/to/agents.json --agent astra63 \
  --islands 4 --island-agents astra63,astra63,astra63,astra63 \
  --meta-agent astra63 --synthesis-agent astra63

# 演化结束后统一置换 A 区，保留原始解
bun feihua/postprocess.ts --normalize --run /path/to/run

# 用同一份冻结数据独立复算解文件
npx libchai-evolve score ./feihua feihua/output/normalized.json \
  --targets balanced_average_code_length=2.2,mixed_collision_rate=0.0174732
```

飞花直接用 `feihua/` 作为框架问题目录。框架通过 `--problem-dir` 将问题目录传给求解器。飞花求解器和评分器各自从问题目录读取 `output/input.json`。演化期间保持输入不变。

自由模式下，每个键可以不设键名，也可以从归并到该键任一声母的合格字根中选一个键名。演化时不限制单字母声母的位置。`postprocess.ts --normalize` 为冠军解和每个非支配解分别最大化单字母与同名键的匹配数，并核对置换前后评分。`layout.json` 和 `frontier.json` 记录声母分组、置换和匹配上限。冠军整理结果写入 `normalized.json`，前沿解写入 `frontier-sol_编号.json`。单独整理本地解时运行 `bun feihua/postprocess.ts --normalize`，以整理后的解导出报告时加 `--solution feihua/output/normalized.json`。

示例沿用均衡码长软参考值 `2.2` 和旧口径下的混合重码率软参考值 `0.0174732`。切换字频或指数权重后，比较不同解时须在同一份输入和评分器下复算。每个种子的解单独验算。若一个解在两项上都不差且至少一项更好，它就支配另一个解。运行目录的 `solutions/pool.json` 保存已发现的各个非支配向量、对应解文件以及 Agent 推荐的解和理由。

省略 `--targets` 时，框架同时最小化评分器 `objectives` 中的全部指标。二拼和四拼也使用相同格式，各有一个目标。

[冰雪二拼](snow2/PROBLEM.md)、[冰雪清韵](qingyun/PROBLEM.md)和[冰雪四拼手机键位](snow4/PROBLEM.md)使用 `scripts/prepare-evolve.ts`。按对应问题说明准备 `input.json`，再传入 `snow2`、`qingyun` 或 `snow4` 和输入目录。准备脚本会复制 `PROBLEM.md`、默认导出 `evaluate(solution)` 的 `score.ts`，以及冻结输入 `data/input.json`。默认目标是 `output/evolve/<方案>/`，也可以用第三个参数指定目录。
