# 本地优化实验

在仓库根目录运行。输入准备见[仓库说明](../README.md)，各方案的 `PROBLEM.md` 定义约束与评分。工具提供冻结快照、研究记录、审计提醒、后台队列和实验内共享的解库。求解器、结构特征、对照设计、资源分配和 Agent 分工均由实验决定。研究组织和独立审计的提示词见 [PROMPT.md](PROMPT.md)。

## 实验与预算

单独运行 `bun run experiment` 列出所有实验。其他操作统一在 `bun run experiment NAME` 后写子命令。下文示例中的 `NAME` 替换为实验名，`SCHEME` 替换为方案目录名，编号、文件、程序和资源量按需替换。

```bash
bun run experiment
bun run experiment NAME create SCHEME --input "$input" --metric "$metric" --audit-every 2h
bun run experiment NAME show
bun run experiment NAME check
```

- 主 Agent 创建时自拟未使用的名称，推荐「方案名-日期-短标识」。以字母、汉字或数字开头，后续还可用组合标记、点、短横线和下划线。按 Unicode NFC 规范化后最多 255 个 UTF-8 字节，详见 [store.ts](store.ts) 的 `实验名称`。已有目录不会被覆盖。恢复和交接时沿用原名。
- 每个实验独占 `experiments/NAME/`，目录名就是实验名。库文件 `history.sqlite`、冻结快照 `problem/`、日志和任务工作区 `workspaces/` 均在该目录内。方向、审计、任务和解的编号仅在本实验内有效。备份时先停止写入，复制整个实验目录，保留 SQLite 的 WAL 文件。
- 创建时按路径和内容冻结输入、评分器、问题说明和所需数据表。`show` 返回快照路径，`check` 校验并加载快照。提交和对照也会校验。保持快照和方案默认解不变。
- `--input` 可省略以使用方案默认输入。`--metric` 选取评分结果 `objectives` 或 `metrics` 中要最小化的数值字段，有默认目标时可省略。解库中的 `loss` 即该值。
- 默认不设实验总时限。用户指定固定时长时给 `create` 加 `--time 7d` 等参数，从创建时算起。单个任务始终有时限，从启动时算起，取两者中较早的截止时刻。时长接受正整数和 `s`、`m`、`h`、`d`，默认秒。时间戳均为 Unix 毫秒。
- 本地队列和等待命令独立于模型请求。若用户指定模型额度下限，由主 Agent 通过宿主提供的用量接口读取。例如在提供 `get_usage_limits` 的 Codex 会话中，周窗口的 `windowDurationMins` 为 10080，剩余百分比为 `100 - usedPercent`，`resetsAt` 使用 Unix 秒。账户额度由其他会话共享，跨重置需分窗口看待。缺失值表示未知。账户百分比无法直接换算为本任务的 token 数，本地命令也无法保证账户在某一百分比精确停止。

## 结束实验

用户在会话中要求停止实验，主 Agent 收到后负责收尾。框架不读取聊天，主 Agent 没有处理消息前，本机队列仍会继续执行。监控页的研究方向不触发停机。

1. 运行期间及时提交候选。收到结束指令后停止派发新工作，通知子 Agent 收尾。如需保存已有结果，在截止前完成。要求立即停止时直接停机。
2. 主 Agent 执行 `bun run experiment NAME stop`，把本轮截止时间提前至当前时刻，同时取消排队任务，通知调度器终止运行中的任务。不会等现有任务自然结束。重复执行不会延长截止时间。返回的 `cancelled` 是本次新取消或要求终止的任务数，`stopping` 是尚待退出的总数。
3. 用 `bun run experiment NAME jobs stats` 确认 `active` 中已无本轮任务，补齐方向和审计记录，取回最佳解复核。手动和定时截止后均拒收新任务与新解，保留冻结文件、解库、日志及工作目录，仍可查询和复算。

## 查看进展与等待

```bash
bun run experiment NAME digest
bun run experiment NAME digest --since 6h
bun run experiment NAME wait --event error,idle --time 6h
```

`digest` 默认覆盖整个实验，`--since` 限定最近一段时间。结果为单个 JSON，`name` 表明实验名，全部统计仅限本实验。

- `previous` 和 `best` 是窗口开始前和当前的全局最佳解。`solutions` 是新增的唯一解数，`submissions` 包含重复提交。`jobs` 按当前状态统计窗口内存在的任务，`errors` 列出最近至多五个异常。
- `lineages` 列出窗口内有任务或提交的谱系，含期初成绩、当前最佳解、窗口内提交和去重后的解数。同一解可以由多条谱系分别找到。未标注的记录归入 `null` 组。
- `cpuHours` 和 `gpuHours` 按任务运行区间与窗口重叠的时长乘申报资源计算，表示预留线程时和 GPU 小时。`pending` 汇总排队和运行中任务尚未用完的申报时限，逐项受实验剩余时间限制，未扣除排队与并发冲突。`capacity` 为本实验资源上限，`remainingMs` 为实验剩余毫秒，无截止时为 `null`。

`wait` 在本地等待，返回一次带 `reason` 的窗口简报，省略谱系明细。默认关注开始等待后的全局新纪录（含首解，`best`）、新出现的失败、超时、内存或日志超限（`error`），以及本实验队列清空（`idle`，已空则立即返回）。`--event` 可选其中一项或逗号分隔的多项。到达等待时限返回 `time`，实验截止优先返回 `deadline`。结束等待不取消计算。

`--event` 只筛选计算事件。主 Agent 的等待还会因审计到期（`audit`）或有待评估方向（`direction`）提前返回，包括开始等待前已存在的待办。读取不会消除待办。先处理 `research.audit` 和 `research.proposals`，再继续等待，避免重复立即返回。`show`、`check` 和 `digest` 也返回这些字段，不受 `--since` 限制。只负责计算的子 Agent 或脚本可用 `wait --compute-only` 忽略两类唤醒。

主 Agent 忙于调度时也能收到提醒。实验运行期间有待办时，`jobs stats` 和 `jobs submit` 均附带一项 `reminder`，不展开提议和审计结论。收到提醒后用 `digest` 核对全部待办。审计员需要先独立判断时，由主 Agent 直接提供冻结路径，避免提前阅读简报中的 `research`。

用项目的 `monitor` 脚本启动[本机监控页](http://127.0.0.1:4186/optimize)，也可访问[开发服务器上的监控页](http://127.0.0.1:4185/optimize)。按名称选择实验后，页面每三秒刷新该实验的资源占用、最佳走势、研究方向、审计、谱系和任务。人只需在所选实验写一句建议，也可在会话中由主 Agent 代录。页面唯一的写操作是向未截止的实验添加人工提议，限本机同源请求。

## 研究方向

```bash
bun run experiment NAME research add "要验证的假设" --state active
bun run experiment NAME research add "用户在会话中提出的想法" --source human
bun run experiment NAME research list
bun run experiment NAME research update 2 --state paused --note "先等第一组对照结束"
bun run experiment NAME research update 1 --note "记录关键证据、作业号或材料路径"
bun run experiment NAME research show 1
```

- 每个方向属于一个实验。来源 `agent`（默认）、`human` 和 `audit` 共用一套记录。用一句话写清要研究什么，最多 2,000 字。标题和来源保留原文。新增默认为待评估 `proposed`，已经决定投入的可直接设为研究中 `active`。
- 主 Agent 对待评估项给出处置和理由。可转为研究中、暂停 `paused` 或结束 `closed`，也可重新开启。`update` 必须给出非空备注，省略状态则仅追加进展。状态只用于协作，暂停或结束不会取消作业。实验截止后仍可补记结论。
- `list` 返回审计状态和各方向的最新进展、关联任务数、预留线程时、GPU 小时与关联任务直接提交的最佳解。按整项任务归属，重复提交不重复计时。无方向任务仍计入实验总量。`show` 可回看一项方向的全部更新和任务号。方向记录研究意图，谱系标记演化支系，两者可独立使用。

## 独立审计

```bash
bun run experiment NAME research audit
bun run experiment NAME research audit --every 90m
bun run experiment NAME research audit-start "$reviewer"
bun run experiment NAME research audit-finish 1 --note "审计发现、依据和主 Agent 的处置"
bun run experiment NAME research audit-cancel 2 --note "审计员意外退出，另派人员"
```

- 新实验默认每 2 小时提醒一次。创建时用 `--audit-every 时长` 或 `--audit-every off` 指定。运行中用 `research audit --every 时长` 调整，`off` 关闭周期提醒。以创建时刻或最近一次完成时刻为基准，调整周期和读取状态不会重新计时。截止前不再到期时 `nextAt` 为 `null`。
- 主 Agent 通过宿主派出独立审计员后，用实际审计员标识登记 `audit-start`，保存返回的审计号。同一实验同时最多一项。进行中以开始时间加一个周期为跟进时刻，到时尚无结果就再次提醒。用 `audit-finish` 记录结论后进入下个周期。失联用 `audit-cancel` 留下原因，取消不算完成，原先到期的提醒会恢复。截止后仍可结束已有审计。`research audit` 可回看历史。
- 框架只记录、提醒，不调用模型，不暂停已排队的计算。主 Agent 启动、恢复或交接时先检查 `digest` 与 `research list`。宿主会话停止期间，自动唤起 Agent 需要宿主支持。

## 任务、批次与接续

```bash
bun run experiment NAME jobs stats
bun run experiment NAME jobs configure --cpu 8 --memory 16G
bun run experiment NAME jobs submit --direction 1 --count 12 --parallel 3 --lineage 'start-{i}' --time 6h -- ./solver
bun run experiment NAME jobs submit --after 1,2 --lineage branch --cpu 2 --memory 4G --gpu --time 1d -- ./next
bun run experiment NAME jobs list
bun run experiment NAME jobs logs 1
bun run experiment NAME jobs cancel 3 4
bun run experiment NAME jobs resume
```

- 每个实验独立调度。`stats` 显示本实验的容量、空闲量、调度器和活跃任务，`list` 返回本实验最近 100 个任务。空闲量未扣除其他实验的开销。同机并行时，由人或主 Agent 协调各实验的 CPU、内存上限和 GPU 使用时段，队列空闲时用 `configure` 调整本实验的 CPU 和内存上限。
- 每个实验默认可用逻辑核数减一（至少一核）、物理内存的 75% 和一个 GPU 名额。每项任务默认 1 线程、2 GiB、30 分钟。内存单位为 MiB，可用后缀 `M`、`G`。
- `--count N` 一次登记 N 个独立任务，单项返回 `id`，多项返回按索引排列的 `ids`。`--parallel P` 仅限制本批同时运行的任务数。队列按提交顺序检查，跳过依赖未满足、批次已达上限或当前资源放不下的任务。分数、谱系和距离不影响调度。
- `--after` 接受同一实验已登记的任务编号，全部成功退出后才可启动。任一前驱失败、超时或取消，后继自动取消。任务依赖和解的父子关系分别记录。
- `--direction ID` 可关联本实验的一个研究方向，整批任务共用。后继任务单独指定，未指定时不从前驱推断。
- `--` 后的命令在提交目录直接启动，不经过 shell。标准输入关闭，标准输出和错误合并为 `job-编号.log`。调度器继承启动时的环境，无文件、网络或凭证沙箱。只运行可信程序，避免把凭证写入参数或日志。

| 任务环境变量 | 含义 |
| --- | --- |
| `SNOW_EXPERIMENT`、`SNOW_EXPERIMENT_DIR`、`SNOW_JOB` | 实验名、实验目录绝对路径与任务号 |
| `SNOW_PROBLEM`、`SNOW_INPUT` | 冻结方案目录与输入文件的绝对路径 |
| `SNOW_INDEX`、`SNOW_LINEAGE` | 批内索引从 0 开始，单项为 0。`--lineage` 中的 `{i}` 展开为索引，未指定则无谱系变量 |
| `SNOW_DIRECTION` | 研究方向编号，未指定时无此变量 |
| `SNOW_WORK`、`SNOW_AFTER` | 本任务独立目录、逗号分隔的前驱任务号（默认空串） |
| `SNOW_THREADS`、`SNOW_MEMORY_MIB`、`SNOW_GPU` | 申报线程、内存 MiB、GPU 名额 0 或 1 |
| `SNOW_DEADLINE` | 启动时计算的任务截止时刻，人工结束可能提前终止任务 |

作业中调用实验工具也要显式传入名称。例如在作业脚本中运行 `bun run experiment "$SNOW_EXPERIMENT" solutions submit "$SNOW_WORK/candidate.json"`，提交会自动关联本实验的任务号和谱系。

批内命令相同，程序可用 `SNOW_INDEX` 选择种子或配置。产物目录在任务结束后保留。只有一个前驱时可从 `$SNOW_WORK/../$SNOW_AFTER/` 加载其检查点。检查点的内容、保存、恢复和提交由程序控制。需要后继自动启动时，前驱应在截止前保存并正常退出。

程序可按 `SNOW_THREADS` 设置内部并行度，调度器也会设置常用线程环境变量。CPU 与 GPU 按申报量排队，无绑核或设备隔离。约每半秒用 `ps` 采样进程组 CPU 和 RSS，可能漏掉短任务、重复计算共享内存或遗漏 GPU 内存。超时、取消、RSS 超限或日志超过 128 MiB 时发送 SIGTERM，约两秒后仍运行则发送 SIGKILL。主程序退出会清理同组子进程。权限不足时查看 `scheduler.log` 并核实残留进程。

提交自动启动后台调度器，队列清空后退出。macOS 上运行期间用 `caffeinate -i` 防止空闲睡眠。调度器异常中断后，`resume` 或提交新任务可唤醒队列。核实身份后清理残留任务，已中断的任务标为失败，若要从检查点继续可另行提交。

## 解库与结构多样性

```bash
bun run experiment NAME solutions submit a.json b.json --lineage branch --parents 1,2 --source solver --note 'seed=42'
bun run experiment NAME solutions history 3
bun run experiment NAME solutions origins 3 4
bun run experiment NAME solutions list --per-origin
bun run experiment NAME solutions list --per-lineage
bun run experiment NAME solutions list --lineage branch --by "$metric" --limit 10
bun run experiment NAME solutions list --pareto --distance ./metric.ts --min 0.1
bun run experiment NAME solutions compare 1 2 --distance ./metric.ts
bun run experiment NAME solutions get 1 > experiments/NAME/selected.json
bun run experiment NAME solutions best --lineage branch > experiments/NAME/best.json
```

- `submit` 接受多个文件或标准输入的一份 JSON，逐份评分。只收有效且目标有限的解。规范化 JSON 后按实验去重。每次有效提交均保留任务、谱系、来源、父解和备注。`history` 查询全部提交，列表展示首次提交信息和关联谱系。可用来源与备注记录求解器版本、种子、依赖或供体池，`--parents` 填本实验中实际使用的父解编号。
- 谱系是自定义标签，可跨任务复用。提交默认沿用任务的谱系，可显式覆盖。查询默认覆盖整个实验。`--lineage` 限定一组，`--per-lineage` 按排名取每组的首个合格解。多组共享的同一解只返回一次。标签不证明结构差异或独立起源。
- `origins [ID ...]` 返回每份解首次入库时沿所有父链回溯的无父祖先编号并集，省略编号则返回全实验。重复提交可能引用后代，仅保留在 `history`，不改写首次父链。`list --per-origin` 按相同祖先集合只选首份合格解，并附上 `origins`，可配合谱系和距离使用。多祖先集合代表混合支系，不能算作一次新冷启。无父记录也不能证明独立。真实内部父态、可选供体和实际继承的改动由求解器另行记录。
- `list` 默认按 `loss` 升序列出前 20 份解。`--by` 可换数值指标，`--pareto` 按全部原始最小化目标保留非支配解。`get` 和 `best` 只输出原格式解 JSON。`compare` 的 `delta` 为后者减前者。
- 距离可选。传入可信的本地 JS 或 TS 模块，默认导出同步函数 `(a, b, { problem, input }) => number`。前两个参数是解析后的解，后两项是冻结方案目录和输入文件路径。函数应返回有限非负数，避免修改传入的对象。已选解的对象会复用，可缓存特征。`list` 按排名依次选取与每个已选解的距离都不小于 `--min` 正阈值的候选。未指定模块时不计算距离。

## 可选求解器与对照

```bash
uv sync --project optimize --locked --python 3.13
bun run experiment NAME verify --solver ./fast-score --solutions ./candidates
bun run experiment NAME verify --time 1m --tolerance 1e-9 -- ./fast-score --verbose
```

`optimize/.venv/bin/python` 提供 OR-Tools、HiGHS、SCIP、Z3、NumPy、SciPy、Numba 等。Apple Silicon 另有 MLX。安装 Gurobi Python 包可给 `uv sync` 加 `--extra gurobi`，使用范围以本机许可为准。Metal 编译可用 `xcrun metal`。

`verify` 可传文件、目录或默认使用当前解库。每份解单独启动待测程序，标准输入传入解 JSON，从 `SNOW_INPUT` 读取冻结输入，标准输出只写评分 JSON。对照有效性、原始目标和工具支持的附加指标。支持逐条对照的方案可用 `--details`。默认每次限时 30 秒，数值绝对误差默认 1e-9，任一差异使命令退出码为 1。
