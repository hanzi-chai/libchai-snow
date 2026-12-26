# 本地优化实验

在仓库根目录运行。命令使用 Bun 和 SQLite，网页使用现有的 Vite。求解算法、程序语言和 Agent 的分工均由使用者决定。先按[仓库说明](../README.md)准备所需方案的输入，飞花的协议见 [PROBLEM.md](../feihua/PROBLEM.md)。

## 创建实验

```bash
bun run experiment create feihua --time 12h
bun run experiment list
export SNOW_EXPERIMENT=1  # 换成刚才返回的 id
bun run experiment check
bun run monitor
```

只有一轮实验时可以省略编号。多轮并行时，各终端分别设 `SNOW_EXPERIMENT`，或向接受实验编号的命令传入 `--experiment ID`。没有初始解时可以直接提交求解任务。所有命令的结构化结果都写到标准输出。命令行示例中的文件、程序和编号需要在本地存在。

## 准备求解器

```bash
uv sync --project optimize --locked --python 3.13
# 同时安装可选的 Gurobi Python 包
uv sync --project optimize --locked --python 3.13 --extra gurobi
optimize/.venv/bin/python -c 'import ortools, highspy, pyscipopt, z3, numpy, scipy, numba'
```

使用 `optimize/.venv/bin/python` 即可复用此环境。OR-Tools 提供 CP-SAT，HiGHS 和 SCIP 分别通过 highspy 和 PySCIPOpt 使用。Apple Silicon 上另有 MLX。Gurobi 的可用规模取决于本机许可证，密钥留在本机许可配置中，不要写入命令参数、任务日志或仓库。编译 Metal 源文件可用 `xcrun metal`，缺少工具链时运行 `xcodebuild -downloadComponent MetalToolchain`。求解器环境独立于 TypeScript 评分器。

## 冻结与复现

`experiment create [方案]` 默认飞花，可选 `snow2`、`snow4` 或 `qingyun`。用 `--input FILE` 指定非默认输入。飞花默认以 `lse` 排名，二拼为 `total_collisions`，四拼为 `mean_pair_cost`。清韵需要显式指定 `--metric`。排名字段取自评分结果的数值目标或指标，按升序比较。

- `create` 复制输入、问题说明、评分器和所需的表，按路径和内容计算 SHA-256。新实验使用新编号，即使问题摘要相同也分开记录。
- `show` 给出快照路径与元数据，`check` 校验内容并加载快照。提交和对照都复查摘要，工作区编辑不影响已创建的实验。
- 实验 `--time` 从创建时计时，不传则不限时。截止后停止队列，拒收新解，仍可查询、导出和复算。任务时限从启动时计时，取任务和实验两个截止时间中较早的一个。
- 默认存储在 `output/optimize/`，含 `history.sqlite`、日志和各编号目录。解的 JSON 原文按键排序后存入数据库。备份时先停止写入，再复制整个目录，保留 SQLite 的 WAL 文件。共享同一资源池的进程应使用同一目录。可用 `SNOW_HOME` 指定绝对路径。
- 运行参数与工作目录记录在任务表。若要复现实验，请将求解器源码版本、随机种子、依赖版本随解记录。工具不会保存求解器二进制文件或复制整个开发环境。

## 调度任意本地程序

```bash
bun run jobs stats
bun run jobs configure --cpu 12 --memory 24G
bun run jobs submit --cpu 4 --memory 6G --time 30m -- ./solver --seed 42
bun run jobs submit --cpu 2 --memory 4G --gpu --time 1h -- optimize/.venv/bin/python search.py
bun run jobs list
bun run jobs logs 1
bun run jobs cancel 1
bun run jobs resume
```

空闲时可修改资源上限。默认预留一个逻辑核给系统，调度内存为物理内存的 75%，同时运行一个申报 GPU 的任务。单任务默认 1 线程、2 GiB、30 分钟。时间单位为整数秒、`s`、`m`、`h`，内存单位为 MiB 或后缀 `M`、`G`。任务按提交顺序检查，资源放不下时允许后续较小的任务先运行。

`--` 后是可执行程序及参数，直接启动，不经过 shell。任务以提交工作目录运行，标准输入关闭，标准输出和错误合并写入日志。请只运行可信程序。调度器没有文件、网络或凭证沙箱，任务继承启动调度器时的环境。每个程序另有以下环境变量。

| 变量 | 用途 |
| --- | --- |
| `SNOW_EXPERIMENT`、`SNOW_JOB` | 实验与任务编号 |
| `SNOW_PROBLEM`、`SNOW_INPUT` | 方案快照目录与输入文件的绝对路径 |
| `SNOW_WORK` | 本任务独立产物目录，可放检查点 |
| `SNOW_THREADS`、`SNOW_MEMORY_MIB`、`SNOW_GPU` | 线程数、内存 MiB、GPU 申报值 0 或 1 |
| `SNOW_DEADLINE` | 最早截止时刻，Unix 毫秒 |

程序应根据 `SNOW_THREADS` 设置求解器自身的线程参数。调度器也会设置 OpenMP、常用 BLAS、Rayon 和 Numba 的线程环境变量。CPU 和 GPU 按申报量排队，不绑核、不强制隔离设备。约每半秒用 `ps` 统计进程组的 CPU 和 RSS，短任务可能在首次采样前完成。RSS 汇总可能重复计入共享页，也不能覆盖全部 GPU 内存。

超时、取消、RSS 超过申报值、日志超过 128 MiB 时向进程组发送 SIGTERM，约两秒后仍运行则发送 SIGKILL。采样间隔和退出宽限期意味着进程可能稍晚退出。请保持子进程在原进程组，主程序结束会清理同组子进程。主动保存进度并提前提交，避免在截止时才开始评分。

首次提交自动启动后台调度器，队列清空后退出。macOS 上运行期间用 `caffeinate -i` 防止空闲睡眠。调度器异常中断后用 `resume` 或提交新任务唤醒，重新核对进程身份，清理残留任务并继续排队任务。中断的计算需用检查点另行提交，日志位于 `scheduler.log` 和 `job-编号.log`。

## 共享解库

```bash
bun run solutions submit a.json b.json --parents 1,2 --source lns --note 'seed=42'
bun run solutions list --by word_collision_rate --limit 10
bun run solutions list --pareto --distance 10
bun run solutions compare 1 2
bun run solutions get 1 > output/selected.json
bun run solutions best > output/best.json
```

`submit` 也接受标准输入的一份 JSON。只接受快照评分器判定有效、目标值有限的解。按规范化 JSON 去重，重复提交返回原编号。父解必须属于同一轮实验。默认来源为任务编号或文件名。提交和取回均保留飞花原始三字段格式，元数据只存在解库中。以下命令可以在任务中执行。

```bash
bun run solutions submit "$SNOW_WORK/candidate.json"
```

`list` 默认列出前 20 份解。`--pareto` 按所有原始最小化目标筛选非支配解。`--distance N` 按当前排名贪心筛选，要求与每个已选解至少相差 N 个决定。飞花按声母、字根安排和扩展拆分各自增删或改变的条目数求和，记忆方式不同也计入，不能直接等同于码表差异。`compare` 的差值为后者减前者。`get` 和 `best` 只输出解 JSON，不覆盖方案默认解。

## 对照评分

```bash
bun run verify --solver ./fast-score --solutions ./candidates
bun run verify --details -- bun feihua/score.ts --details
```

不指定文件或目录时按实验解库逐份对照。每份解启动一次待测程序，通过标准输入传入解 JSON。程序从 `SNOW_INPUT` 读取输入，标准输出只写一个评分 JSON，诊断输出写到标准错误。可用 `--` 传递程序参数。第二条命令用工作区实现与冻结版本对照，工作区输入变更时请另传 `--input` 指定快照输入。

对比 `valid`、原始目标、飞花的三项预算和 `metrics.lse`。预算值须完全相同，其他数值可用 `--tolerance` 指定绝对误差，默认 1e-9。`--details` 会设置 `SNOW_DETAILS=1` 并按飞花协议对照 `codes` 和 `word_codes`，按字、声母或词定位。每份解报告第一处差异，任一差异使整个命令退出码为 1。每次调用默认限时 30 秒，用 `--time` 调节。

## 监控

`bun run monitor` 独立启动 [监控页](http://127.0.0.1:4186/optimize)，无需初始化飞花编辑器。使用 `bun run dev` 时也可访问 [同一页面](http://127.0.0.1:4185/optimize)。每三秒刷新，顶部按整个队列统计，任务和成绩按所选实验显示。页面只读，任务控制仍通过本地命令执行。

## 启动自主实验

命令行工具只管理计算与记录，不会自动发起模型请求。要让 Agent 接管，可在仓库根目录开启一个新会话，给出下面的任务。

> 请使用 optimize/README.md 的工具，为飞花创建一轮 12 小时的优化实验。核对冻结快照，从零构造可行解。你可以自主创建和调度多个子 Agent，选择算法、编写求解器，安排本地 CPU、GPU 及已有求解器。所有任务共用一个实验编号和截止时间，通过 jobs 提交计算，定期用 solutions 提交有效解。目标是最小化冻结评分器的 metrics.lse。保留多个不同结构的候选，根据实测结果调整研究方向。不得改动冻结问题、评分器和默认解。请持续工作到截止前，预留时间提交并独立复核冠军，最后报告实验编号、优化过程、各项指标和可复现的运行命令。

如果已经用命令创建了实验，在任务中给出编号并要求复用，不要重新计时。会话中断后，可以用同一实验编号和 `jobs stats`、`solutions list` 恢复上下文。队列与 Agent 会话的生命周期相互独立。
