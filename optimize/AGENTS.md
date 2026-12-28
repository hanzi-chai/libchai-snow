# 本地优化实验

在仓库根目录运行。输入准备见[仓库说明](../README.md)，各方案的 `PROBLEM.md` 定义约束与评分。工具提供冻结快照、后台队列和共享解库。求解器、启动方式、计算时长和 Agent 分工均由实验自行决定。下文命令是独立示例，编号、文件、程序和资源量按需替换。

## 实验与预算

```bash
bun run experiment list
bun run experiment create "$scheme" --input "$input" --metric "$metric" --time 7d
export SNOW_EXPERIMENT=1
bun run experiment show
bun run experiment check
```

- 每次 `create` 都创建新编号。已有实验可直接用 `SNOW_EXPERIMENT` 或 `--experiment ID` 选取，只有一个实验时可省略。输入、评分器、问题说明和所需数据表按路径和内容冻结。`show` 返回快照路径，`check` 校验并加载快照。提交和对照也会校验。保持快照和方案默认解不变。
- `--input` 可省略以使用方案默认输入。`--metric` 选取评分结果 `objectives` 或 `metrics` 中要最小化的数值字段，有默认目标时可省略。解库中的 `loss` 即该值。
- 实验时限从创建时算起，省略则不限时。任务时限从启动时算起，取两者中较早的截止时刻。实验截止后停止计算，拒收新任务与新解，仍可查询、取回和复算。时长接受正整数和 `s`、`m`、`h`、`d`，默认秒。时间戳均为 Unix 毫秒。
- 本地队列和等待命令独立于模型请求。若用户指定模型额度下限，由主 Agent 通过宿主提供的用量接口读取。例如在提供 `get_usage_limits` 的 Codex 会话中，周窗口的 `windowDurationMins` 为 10080，剩余百分比为 `100 - usedPercent`，`resetsAt` 使用 Unix 秒。账户额度由其他会话共享，跨重置需分窗口看待。缺失值表示未知。账户百分比无法直接换算为本任务的 token 数，本地命令也无法保证账户在某一百分比精确停止。
- 默认存储在 `output/optimize/`。同一资源池使用同一 `SNOW_HOME`，可指定绝对路径。备份时停止写入并复制整个目录，保留 SQLite 的 WAL 文件。旧库由新版 CLI 首次打开时自动迁移，已有解各保留一条原始提交记录，未知谱系留空。升级前先让旧调度器退出。

## 查看进展与等待

```bash
bun run experiment digest
bun run experiment digest --since 6h
bun run experiment wait --event error,idle --time 6h
bun run monitor
```

`digest` 默认覆盖整个实验，`--since` 限定最近一段时间。结果为单个 JSON。

- `previous` 和 `best` 是窗口开始前和当前的全局最佳解。`solutions` 是新增的唯一解数，`submissions` 包含重复提交。`jobs` 按当前状态统计窗口内存在的任务，`errors` 列出最近至多五个异常。
- `lineages` 列出窗口内有任务或提交的谱系，含期初成绩、当前最佳解、窗口内提交和去重后的解数。同一解可以由多条谱系分别找到。未标注的记录归入 `null` 组。
- `cpuHours` 和 `gpuHours` 按任务运行区间与窗口重叠的时长乘申报资源计算，表示预留线程时和 GPU 小时。`pending` 汇总排队和运行中任务尚未用完的申报时限，逐项受实验剩余时间限制，未扣除排队与并发冲突。`capacity` 为共享池上限，`remainingMs` 为实验剩余毫秒，无截止时为 `null`。

`wait` 在本地等待，返回一次带 `reason` 的窗口简报，省略谱系明细。默认关注开始等待后的全局新纪录（含首解，`best`）、新出现的失败、超时、内存或日志超限（`error`），以及本实验队列清空（`idle`，已空则立即返回）。`--event` 可选其中一项或逗号分隔的多项。到达等待时限返回 `time`，实验截止返回 `deadline`。结束等待不取消计算。没有时限且指定事件一直未发生时会持续等待。宿主会话结束后，重新唤起 Agent 需要宿主支持。

[只读监控页](http://127.0.0.1:4186/optimize)每三秒刷新，显示全局资源占用、选中实验的最佳走势、各谱系和任务。已运行 `bun run dev` 时也可访问 [开发服务器上的监控页](http://127.0.0.1:4185/optimize)。

## 任务、批次与接续

```bash
bun run jobs stats
bun run jobs configure --cpu 8 --memory 16G
bun run jobs submit --count 12 --parallel 3 --lineage 'start-{i}' --time 6h -- ./solver
bun run jobs submit --after 1,2 --lineage branch --cpu 2 --memory 4G --gpu --time 1d -- ./next
bun run jobs list
bun run jobs logs 1
bun run jobs cancel 3 4
bun run jobs resume
```

- `stats` 显示整个池的容量、空闲量、调度器和活跃任务，`list` 返回最近 100 个任务。池空闲时可修改上限。默认可用逻辑核数减一（至少一核）、物理内存的 75% 和一个 GPU 名额。每项默认 1 线程、2 GiB、30 分钟。内存单位为 MiB，可用后缀 `M`、`G`。
- `--count N` 一次登记 N 个独立任务，单项返回 `id`，多项返回按索引排列的 `ids`。`--parallel P` 仅限制本批同时运行的任务数。队列按提交顺序检查，跳过依赖未满足、批次已达上限或当前资源放不下的任务。分数、谱系和距离不影响调度。
- `--after` 接受同一实验已登记的任务编号，全部成功退出后才可启动。任一前驱失败、超时或取消，后继自动取消。任务依赖和解的父子关系分别记录。
- `--` 后的命令在提交目录直接启动，不经过 shell。标准输入关闭，标准输出和错误合并为 `job-编号.log`。调度器继承启动时的环境，无文件、网络或凭证沙箱。只运行可信程序，避免把凭证写入参数或日志。

| 任务环境变量 | 含义 |
| --- | --- |
| `SNOW_HOME`、`SNOW_EXPERIMENT`、`SNOW_JOB` | 存储根目录、实验号与任务号 |
| `SNOW_PROBLEM`、`SNOW_INPUT` | 冻结方案目录与输入文件的绝对路径 |
| `SNOW_INDEX`、`SNOW_LINEAGE` | 批内索引从 0 开始，单项为 0。`--lineage` 中的 `{i}` 展开为索引，未指定则无谱系变量 |
| `SNOW_WORK`、`SNOW_AFTER` | 本任务独立目录、逗号分隔的前驱任务号（默认空串） |
| `SNOW_THREADS`、`SNOW_MEMORY_MIB`、`SNOW_GPU` | 申报线程、内存 MiB、GPU 名额 0 或 1 |
| `SNOW_DEADLINE` | 任务最早截止时刻 |

批内命令相同，程序可用 `SNOW_INDEX` 选择种子或配置。产物目录在任务结束后保留。只有一个前驱时可从 `$SNOW_WORK/../$SNOW_AFTER/` 加载其检查点。检查点的内容、保存、恢复和提交由程序控制。需要后继自动启动时，前驱应在截止前保存并正常退出。

程序可按 `SNOW_THREADS` 设置内部并行度，调度器也会设置常用线程环境变量。CPU 与 GPU 按申报量排队，无绑核或设备隔离。约每半秒用 `ps` 采样进程组 CPU 和 RSS，可能漏掉短任务、重复计算共享内存或遗漏 GPU 内存。超时、取消、RSS 超限或日志超过 128 MiB 时发送 SIGTERM，约两秒后仍运行则发送 SIGKILL。主程序退出会清理同组子进程。权限不足时查看 `scheduler.log` 并核实残留进程。

提交自动启动后台调度器，队列清空后退出。macOS 上运行期间用 `caffeinate -i` 防止空闲睡眠。调度器异常中断后，`resume` 或提交新任务可唤醒队列。核实身份后清理残留任务，已中断的任务标为失败，若要从检查点继续可另行提交。

## 解库与结构多样性

```bash
bun run solutions submit a.json b.json --lineage branch --parents 1,2 --source solver --note 'seed=42'
bun run solutions history 3
bun run solutions list --per-lineage
bun run solutions list --lineage branch --by "$metric" --limit 10
bun run solutions list --pareto --distance ./metric.ts --min 0.1
bun run solutions compare 1 2 --distance ./metric.ts
bun run solutions get 1 > output/selected.json
bun run solutions best --lineage branch > output/best.json
```

- `submit` 接受多个文件或标准输入的一份 JSON，逐份评分。只收有效且目标有限的解。规范化 JSON 后按实验去重。每次有效提交均保留任务、谱系、来源、父解和备注。`history` 查询全部提交，列表展示首次提交信息和关联谱系。可用来源与备注记录求解器版本、种子、依赖或供体池，`--parents` 填本实验中实际使用的父解编号。
- 谱系是自定义标签，可跨任务复用。提交默认沿用任务的谱系，可显式覆盖。查询默认覆盖整个实验。`--lineage` 限定一组，`--per-lineage` 按排名取每组的首个合格解。多组共享的同一解只返回一次。标签不证明结构差异或独立起源。
- `list` 默认按 `loss` 升序列出前 20 份解。`--by` 可换数值指标，`--pareto` 按全部原始最小化目标保留非支配解。`get` 和 `best` 只输出原格式解 JSON。`compare` 的 `delta` 为后者减前者。
- 距离可选。传入可信的本地 JS 或 TS 模块，默认导出同步函数 `(a, b, { problem, input }) => number`。前两个参数是解析后的解，后两项是冻结方案目录和输入文件路径。函数应返回有限非负数，避免修改传入的对象。已选解的对象会复用，可缓存特征。`list` 按排名依次选取与每个已选解的距离都不小于 `--min` 正阈值的候选。旧的 `--distance N` 和 `compare.changed` 已移除，未指定模块时不计算距离。

## 可选求解器与对照

```bash
uv sync --project optimize --locked --python 3.13
bun run verify --solver ./fast-score --solutions ./candidates
bun run verify --time 1m --tolerance 1e-9 -- ./fast-score --verbose
```

`optimize/.venv/bin/python` 提供 OR-Tools、HiGHS、SCIP、Z3、NumPy、SciPy、Numba 等。Apple Silicon 另有 MLX。安装 Gurobi Python 包可给 `uv sync` 加 `--extra gurobi`，使用范围以本机许可为准。Metal 编译可用 `xcrun metal`。

`verify` 可传文件、目录或默认使用当前解库。每份解单独启动待测程序，标准输入传入解 JSON，从 `SNOW_INPUT` 读取冻结输入，标准输出只写评分 JSON。对照有效性、原始目标和工具支持的附加指标。支持逐条对照的方案可用 `--details`。默认每次限时 30 秒，数值绝对误差默认 1e-9，任一差异使命令退出码为 1。
