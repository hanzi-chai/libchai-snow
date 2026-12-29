import { execFileSync, spawn } from "node:child_process";
import {
	closeSync,
	mkdirSync,
	openSync,
	readFileSync,
	statSync,
} from "node:fs";
import { cpus, totalmem } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { 查方向, 研究待办 } from "./research.ts";
import {
	事务,
	type 任务,
	type 实验,
	实验目录,
	type 库,
	当前实验,
	时长,
	编号,
	谱系名,
	资源上限,
	输出,
	进行中实验,
	问题目录,
} from "./store.ts";

const 脚本 = join(import.meta.dirname, "experiment.ts");
const 日志 = (db: 库, id: number) => join(实验目录(db.实验名), `job-${id}.log`);
const 查询 = (db: 库) =>
	db
		.prepare(
			"SELECT * FROM jobs WHERE state IN ('running','queued','stopping') ORDER BY id",
		)
		.all() as unknown as 任务[];
// 重启后先核对启动时间，避免误伤已复用的 PID。
function 身份(pid: number) {
	try {
		return (
			execFileSync("/bin/ps", ["-p", String(pid), "-o", "lstart="], {
				encoding: "utf8",
				env: { ...process.env, LC_ALL: "C" },
			}).trim() || null
		);
	} catch {
		return null;
	}
}
function 在线(db: 库) {
	const r = db.prepare("SELECT * FROM scheduler WHERE id=1").get();
	return !!r?.identity && 身份(Number(r.pid)) === r.identity;
}
function 内存(s: string) {
	const m = /^(\d+)(G|M)?$/i.exec(s);
	if (!m) throw Error("内存单位 M 或 G");
	return 编号(m[1]) * (m[2]?.toUpperCase() === "G" ? 1024 : 1);
}
function 编号列表(s: string) {
	return [...new Set(s.split(",").map(编号))];
}
function 通知(db: 库) {
	if (在线(db)) return;
	const fd = openSync(join(实验目录(db.实验名), "scheduler.log"), "a");
	try {
		const p = spawn(process.execPath, [脚本, db.实验名, "jobs", "worker"], {
			detached: true,
			stdio: ["ignore", fd, fd],
		});
		p.unref();
	} finally {
		closeSync(fd);
	}
}
function 信号(pid: number, signal: NodeJS.Signals, identity?: string | null) {
	try {
		process.kill(-pid, signal);
	} catch (e) {
		const code = (e as NodeJS.ErrnoException).code;
		if (code === "ESRCH") return;
		if (code !== "EPERM") throw e;
		// 进程组可能已消失或包含无权清理的进程。只向仍能核实身份的主进程重试。
		console.warn(`无法向进程组 ${pid} 发送 ${signal}：${e}`);
		if (!identity || 身份(pid) !== identity) return;
		try {
			process.kill(pid, signal);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ESRCH") console.warn(err);
		}
	}
}
function 采样() {
	const groups = new Map<number, { rss: number; usage: number }>();
	const ps = execFileSync("/bin/ps", ["-axo", "pgid=,%cpu=,rss="], {
		encoding: "utf8",
		maxBuffer: 8 * 1024 * 1024,
	});
	for (const line of ps.trim().split("\n")) {
		const [id, cpu, rss] = line.trim().split(/\s+/).map(Number);
		const g = groups.get(id) ?? { rss: 0, usage: 0 };
		g.rss += rss / 1024;
		g.usage += cpu;
		groups.set(id, g);
	}
	return groups;
}

async function 调度(db: 库) {
	// 只允许一个调度进程，提交与空队列退出都在同一数据库写锁下判断。
	const 获得 = 事务(db, () => {
		if (在线(db)) return false;
		const identity = 身份(process.pid);
		if (!identity) throw Error("无法查询调度器进程");
		db.prepare("INSERT OR REPLACE INTO scheduler VALUES(1,?,?)").run(
			process.pid,
			identity,
		);
		return true;
	});
	if (!获得) return;
	let 退出 = false;
	const 结束 = (id: number, state: string, reason: string | null) => {
		db.prepare(
			"UPDATE jobs SET state=?,reason=?,finished=?,rss=0,usage=0 WHERE id=?",
		).run(state, reason, Date.now(), id);
	};
	for (const j of 查询(db))
		if (j.state !== "queued") {
			if (j.pid && j.identity && 身份(j.pid) === j.identity)
				信号(j.pid, "SIGKILL", j.identity);
			结束(j.id, "failed", "上次调度中断");
		}
	const 保持唤醒 =
		process.platform === "darwin"
			? spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], {
					stdio: "ignore",
				})
			: null;
	const 停止中 = new Map<number, number>();
	for (const s of ["SIGINT", "SIGTERM"] as const)
		process.on(s, () => {
			退出 = true;
		});
	function 启动(j: 任务, e: 实验) {
		const work = join(实验目录(e.name), "workspaces", String(j.id));
		mkdirSync(work, { recursive: true });
		const [cmd, ...args]: string[] = JSON.parse(j.command);
		const n = String(j.cpu);
		const env = {
			...process.env,
			SNOW_EXPERIMENT_DIR: 实验目录(e.name),
			SNOW_EXPERIMENT: e.name,
			SNOW_JOB: String(j.id),
			SNOW_INDEX: String(j.idx ?? 0),
			SNOW_LINEAGE: j.lineage ?? undefined,
			SNOW_DIRECTION: j.direction == null ? undefined : String(j.direction),
			SNOW_AFTER: JSON.parse(j.dependencies).join(","),
			SNOW_WORK: work,
			SNOW_PROBLEM: 问题目录(e),
			SNOW_INPUT: join(问题目录(e), "output/input.json"),
			SNOW_THREADS: n,
			SNOW_GPU: String(j.gpu),
			SNOW_MEMORY_MIB: String(j.memory),
			SNOW_DEADLINE: String(
				Math.min(e.deadline ?? Infinity, Date.now() + j.duration),
			),
			OMP_NUM_THREADS: n,
			OPENBLAS_NUM_THREADS: n,
			MKL_NUM_THREADS: n,
			VECLIB_MAXIMUM_THREADS: n,
			RAYON_NUM_THREADS: n,
			NUMBA_NUM_THREADS: n,
		};
		const fd = openSync(日志(db, j.id), "a");
		try {
			const p = spawn(cmd, args, {
				cwd: j.cwd,
				env,
				detached: true,
				stdio: ["ignore", fd, fd],
			});
			p.once("error", (err) => 结束(j.id, "failed", err.message));
			if (!p.pid) return;
			const pid = p.pid;
			db.prepare(
				"UPDATE jobs SET state='running',pid=?,identity=?,started=? WHERE id=?",
			).run(pid, 身份(pid), Date.now(), j.id);
			p.once("exit", (code, signal) => {
				信号(pid, "SIGKILL");
				事务(db, () => {
					const why = db
						.prepare("SELECT reason FROM jobs WHERE id=?")
						.get(j.id)?.reason;
					结束(
						j.id,
						why ? String(why) : code === 0 ? "done" : "failed",
						why
							? String(why)
							: (signal ?? (code === 0 ? null : `exit ${code}`)),
					);
				});
				停止中.delete(j.id);
			});
		} finally {
			closeSync(fd);
		}
	}
	// 同一批通常有相同的前驱。每轮调度对每组依赖只查一次，失败优先于等待。
	const 前驱 = db.prepare(`
		SELECT id, state IN ('queued','running','stopping') AS waiting
		FROM jobs WHERE id IN (SELECT value FROM json_each(?)) AND state != 'done'
		ORDER BY waiting LIMIT 1`);
	try {
		for (;;) {
			const groups = 采样();
			const 空 = 事务(db, () => {
				const jobs = 查询(db);
				if (!jobs.length) {
					db.prepare("DELETE FROM scheduler WHERE pid=?").run(process.pid);
					return true;
				}
				const free = { ...资源上限(db) };
				const e = 当前实验(db);
				const 并发 = new Map<number, number>();
				const 占用 = (j: 任务) => {
					free.cpu -= j.cpu;
					free.memory -= j.memory;
					free.gpu -= j.gpu;
					if (j.batch) 并发.set(j.batch, (并发.get(j.batch) ?? 0) + 1);
				};
				for (const j of jobs) {
					if (j.state === "queued" || !j.pid) continue;
					占用(j);
					const { rss, usage } = groups.get(j.pid) ?? { rss: 0, usage: 0 };
					db.prepare(
						"UPDATE jobs SET rss=?,peak=max(peak,?),usage=? WHERE id=?",
					).run(rss, rss, usage, j.id);
					const now = Date.now();
					const deadline = e.deadline ?? Infinity;
					let reason = j.reason;
					if (!reason) {
						if (退出) reason = "cancelled";
						else if (now >= Math.min(deadline, (j.started ?? now) + j.duration))
							reason = "timeout";
						else if (rss > j.memory) reason = "memory";
						else if (
							(statSync(日志(db, j.id), { throwIfNoEntry: false })?.size ?? 0) >
							128 * 2 ** 20
						)
							reason = "log-limit";
					}
					if (reason) {
						if (!停止中.has(j.id)) {
							db.prepare(
								"UPDATE jobs SET state='stopping',reason=? WHERE id=?",
							).run(reason, j.id);
							停止中.set(j.id, now);
							信号(j.pid, "SIGTERM", j.identity);
						} else if (now - (停止中.get(j.id) ?? now) > 2000)
							信号(j.pid, "SIGKILL", j.identity);
					}
				}
				const 依赖 = new Map<string, ReturnType<typeof 前驱.get>>();
				for (const j of jobs) {
					if (j.state !== "queued") continue;
					if (退出 || Date.now() >= (e.deadline ?? Infinity)) {
						结束(j.id, 退出 ? "cancelled" : "timeout", "未启动");
						continue;
					}
					if (j.dependencies !== "[]") {
						if (!依赖.has(j.dependencies))
							依赖.set(j.dependencies, 前驱.get(j.dependencies));
						const 未完成 = 依赖.get(j.dependencies);
						if (未完成) {
							if (!未完成.waiting)
								结束(j.id, "cancelled", `前驱任务 ${未完成.id} 未成功`);
							continue;
						}
					}
					if (j.batch && j.parallel && (并发.get(j.batch) ?? 0) >= j.parallel)
						continue;
					if (j.cpu > free.cpu || j.memory > free.memory || j.gpu > free.gpu)
						continue;
					try {
						启动(j, e);
						占用(j);
					} catch (e) {
						结束(j.id, "failed", String(e));
					}
				}
				return false;
			});
			if (空) break;
			await new Promise((r) => setTimeout(r, 500));
		}
	} finally {
		保持唤醒?.kill();
		db.prepare("DELETE FROM scheduler WHERE pid=?").run(process.pid);
	}
}
// 任务状态也供独立探索者查询，只提示主控待办，不展开提议和审计结论。
function 提醒(db: 库, e: 实验, now: number) {
	const { action, audit, proposals } = 研究待办(db, e, now);
	if (action)
		return {
			name: e.name,
			auditDue: audit.due,
			proposals: proposals.length,
			action,
		};
}

const 取消任务 = `
	UPDATE jobs SET reason='cancelled',
		state=CASE WHEN state='queued' THEN 'cancelled' ELSE 'stopping' END,
		finished=CASE WHEN state='queued' THEN ? END
	WHERE state IN ('queued','running')`;

// 手动截止与提交、调度共用写锁。截止后队列不能被其他 Agent 再次填入。
export function 停止实验(db: 库) {
	const result = 事务(db, () => {
		const e = 当前实验(db);
		const now = Date.now();
		const deadline = Math.min(e.deadline ?? Infinity, now);
		if (deadline !== e.deadline)
			db.prepare("UPDATE experiment SET deadline=?").run(deadline);
		const cancelled = Number(db.prepare(取消任务).run(now).changes);
		const stopping = Number(
			db.prepare("SELECT count(*) AS n FROM jobs WHERE state='stopping'").get()
				?.n,
		);
		return { name: e.name, deadline, cancelled, stopping };
	});
	if (result.stopping) 通知(db);
	return result;
}

export async function 任务命令(db: 库, [操作, ...args]: string[]) {
	if (["worker", "resume", "stats", "list"].includes(操作) && args.length)
		throw Error("参数过多");
	if (操作 === "worker") return 调度(db);
	if (操作 === "resume") {
		通知(db);
		return;
	}
	if (操作 === "configure") {
		const { values: v } = parseArgs({
			args,
			options: { cpu: { type: "string" }, memory: { type: "string" } },
		});
		return 输出(
			事务(db, () => {
				if (查询(db).length) throw Error("队列空闲时才能修改资源上限");
				const c = 资源上限(db);
				const cpu = v.cpu ? 编号(v.cpu) : c.cpu,
					memory = v.memory ? 内存(v.memory) : c.memory;
				if (cpu > cpus().length || memory > totalmem() / 2 ** 20)
					throw Error("超过本机资源");
				db.prepare("INSERT OR REPLACE INTO capacity VALUES(1,?,?,1)").run(
					cpu,
					memory,
				);
				return 资源上限(db);
			}),
		);
	}
	if (操作 === "list" || 操作 === "stats") {
		const active = 查询(db);
		const free = { ...资源上限(db) };
		for (const j of active)
			if (j.state !== "queued") {
				free.cpu -= j.cpu;
				free.gpu -= j.gpu;
				free.memory -= j.memory;
			}

		if (操作 === "list")
			return 输出(
				db.prepare("SELECT * FROM jobs ORDER BY id DESC LIMIT 100").all(),
			);
		const now = Date.now();
		const e = 当前实验(db);
		const reminder =
			e.deadline === null || now < e.deadline ? 提醒(db, e, now) : undefined;
		return 输出({
			capacity: 资源上限(db),
			free,
			online: 在线(db),
			reminder,
			active,
		});
	}
	if (操作 === "logs") {
		if (args.length !== 1) throw Error("请指定一个任务编号");
		process.stdout.write(readFileSync(日志(db, 编号(args[0]))));
		return;
	}
	if (操作 === "cancel") {
		const 目标 = 编号列表(args.join(","));
		const 取消 = db.prepare(`${取消任务} AND id=?`);
		const ids = 事务(db, () =>
			目标.filter((id) => 取消.run(Date.now(), id).changes),
		);
		if (!ids.length) throw Error("未找到可取消的任务");
		通知(db);
		return 输出(目标.length === 1 ? { id: ids[0] } : { ids });
	}
	const i = args.indexOf("--");
	if (操作 !== "submit" || i < 0 || !args[i + 1])
		throw Error(
			"用法：jobs submit [--cpu 2 --memory 2G --gpu --time 30m] [--count N --parallel P --direction ID --lineage NAME --after ID,ID] -- COMMAND ... | stats | list | logs ID | cancel ID... | resume",
		);
	const { values: v } = parseArgs({
		args: args.slice(0, i),
		options: {
			cpu: { type: "string" },
			gpu: { type: "boolean" },
			memory: { type: "string" },
			time: { type: "string" },
			count: { type: "string" },
			parallel: { type: "string" },
			lineage: { type: "string" },
			direction: { type: "string" },
			after: { type: "string" },
		},
	});
	const memory = 内存(v.memory ?? "2G"),
		cpu = 编号(v.cpu ?? "1"),
		gpu = Number(!!v.gpu);
	const duration = 时长(v.time ?? "30m");
	const count = 编号(v.count ?? "1");
	const parallel = v.parallel === undefined ? null : 编号(v.parallel);
	const lineage = 谱系名(v.lineage);
	const direction = v.direction === undefined ? null : 编号(v.direction);
	const after = v.after === undefined ? [] : 编号列表(v.after);
	const dependencies = JSON.stringify(after);
	const cmd = args.slice(i + 1);
	const command = JSON.stringify(cmd);
	const cwd = process.cwd();
	const { ids, reminder } = 事务(db, () => {
		const created = Date.now();
		const e = 进行中实验(db, created);
		if (direction !== null) 查方向(db, direction);
		const 容量 = 资源上限(db);
		if (cpu > 容量.cpu || memory > 容量.memory)
			throw Error(`超过容量 ${JSON.stringify(容量)}`);
		// 只能依赖本实验已存在的任务，禁止自引用及环。
		const 前驱 = db.prepare("SELECT 1 FROM jobs WHERE id=?");
		for (const id of after)
			if (!前驱.get(id)) throw Error(`本实验中不存在前驱任务 ${id}`);
		const 提交 = db.prepare(
			`INSERT INTO jobs(state,cpu,memory,gpu,duration,command,cwd,created,lineage,batch,idx,parallel,dependencies,direction)
			VALUES('queued',?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		);
		const ids: number[] = [];
		for (let idx = 0; idx < count; idx++) {
			const name = lineage?.replaceAll("{i}", String(idx)) ?? null;
			const result = 提交.run(
				cpu,
				memory,
				gpu,
				duration,
				command,
				cwd,
				created,
				name,
				ids[0] ?? null,
				idx,
				parallel,
				dependencies,
				direction,
			);
			ids.push(Number(result.lastInsertRowid));
		}
		if (count > 1)
			db.prepare("UPDATE jobs SET batch=id WHERE id=?").run(ids[0]);
		return { ids, reminder: 提醒(db, e, created) };
	});
	通知(db);
	输出({
		...(count === 1 ? { id: ids[0], log: 日志(db, ids[0]) } : { ids }),
		command: basename(cmd[0]),
		reminder,
	});
}
