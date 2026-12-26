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
import {
	事务,
	type 任务,
	入口,
	实验目录,
	type 库,
	当前实验,
	打开,
	时长,
	目录,
	编号,
	资源上限,
	输出,
	问题目录,
} from "./store.ts";

const 脚本 = join(import.meta.dirname, "jobs.ts");
const 日志 = (id: number) => join(目录, `job-${id}.log`);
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
function 通知() {
	const fd = openSync(join(目录, "scheduler.log"), "a");
	try {
		const p = spawn(process.execPath, [脚本, "worker"], {
			detached: true,
			stdio: ["ignore", fd, fd],
		});
		p.unref();
	} finally {
		closeSync(fd);
	}
}
function 信号(pid: number, signal: NodeJS.Signals) {
	try {
		process.kill(-pid, signal);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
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
				信号(j.pid, "SIGKILL");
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
	function 启动(j: 任务) {
		const e = 当前实验(db, String(j.experiment));
		const work = join(实验目录(e.id), "workspaces", String(j.id));
		mkdirSync(work, { recursive: true });
		const [cmd, ...args]: string[] = JSON.parse(j.command);
		const n = String(j.cpu);
		const env = {
			...process.env,
			SNOW_HOME: 目录,
			SNOW_EXPERIMENT: String(e.id),
			SNOW_JOB: String(j.id),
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
		const fd = openSync(日志(j.id), "a");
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
				const why = db
					.prepare("SELECT reason FROM jobs WHERE id=?")
					.get(j.id)?.reason;
				结束(
					j.id,
					why ? String(why) : code === 0 ? "done" : "failed",
					why ? String(why) : (signal ?? (code === 0 ? null : `exit ${code}`)),
				);
				停止中.delete(j.id);
			});
		} finally {
			closeSync(fd);
		}
	}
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
				for (const j of jobs) {
					if (j.state === "queued" || !j.pid) continue;
					free.cpu -= j.cpu;
					free.memory -= j.memory;
					free.gpu -= j.gpu;
					const { rss, usage } = groups.get(j.pid) ?? { rss: 0, usage: 0 };
					db.prepare(
						"UPDATE jobs SET rss=?,peak=max(peak,?),usage=? WHERE id=?",
					).run(rss, rss, usage, j.id);
					const now = Date.now();
					const deadline =
						当前实验(db, String(j.experiment)).deadline ?? Infinity;
					let reason = j.reason;
					if (!reason) {
						if (退出) reason = "cancelled";
						else if (now >= Math.min(deadline, (j.started ?? now) + j.duration))
							reason = "timeout";
						else if (rss > j.memory) reason = "memory";
						else if (
							(statSync(日志(j.id), { throwIfNoEntry: false })?.size ?? 0) >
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
							信号(j.pid, "SIGTERM");
						} else if (now - (停止中.get(j.id) ?? now) > 2000)
							信号(j.pid, "SIGKILL");
					}
				}
				for (const j of jobs) {
					if (j.state !== "queued") continue;
					const deadline =
						当前实验(db, String(j.experiment)).deadline ?? Infinity;
					if (退出 || Date.now() >= deadline) {
						结束(j.id, 退出 ? "cancelled" : "timeout", "未启动");
						continue;
					}
					if (j.cpu > free.cpu || j.memory > free.memory || j.gpu > free.gpu)
						continue;
					try {
						启动(j);
						free.cpu -= j.cpu;
						free.memory -= j.memory;
						free.gpu -= j.gpu;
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
入口(async () => {
	const db = 打开();
	const [操作, ...args] = process.argv.slice(2);
	if (操作 === "worker") return 调度(db);
	if (操作 === "resume") {
		通知();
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

		return 输出(
			操作 === "list"
				? db.prepare("SELECT * FROM jobs ORDER BY id DESC LIMIT 100").all()
				: { capacity: 资源上限(db), free, online: 在线(db), active },
		);
	}
	if (操作 === "logs") {
		process.stdout.write(readFileSync(日志(编号(args[0]))));
		return;
	}
	if (操作 === "cancel") {
		const id = 编号(args[0]);
		const r = db
			.prepare(
				"UPDATE jobs SET reason='cancelled',state=CASE WHEN state='queued' THEN 'cancelled' ELSE 'stopping' END,finished=CASE WHEN state='queued' THEN ? END WHERE id=? AND state IN ('queued','running')",
			)
			.run(Date.now(), id);
		if (!r.changes) throw Error("未找到可取消的任务");
		通知();
		return 输出({ id });
	}
	const i = args.indexOf("--");
	if (操作 !== "submit" || i < 0 || !args[i + 1])
		throw Error(
			"用法：jobs submit [--cpu 2 --memory 2G --gpu --time 30m] -- COMMAND ... | stats | list | logs ID | cancel ID | resume",
		);
	const { values: v } = parseArgs({
		args: args.slice(0, i),
		options: {
			cpu: { type: "string" },
			gpu: { type: "boolean" },
			memory: { type: "string" },
			time: { type: "string" },
			experiment: { type: "string" },
		},
	});
	const e = 当前实验(db, v.experiment);
	if (e.deadline && Date.now() >= e.deadline) throw Error("实验已截止");
	const memory = 内存(v.memory ?? "2G"),
		cpu = 编号(v.cpu ?? "1"),
		gpu = Number(!!v.gpu);
	const cmd = args.slice(i + 1);
	const id = 事务(db, () => {
		const 容量 = 资源上限(db);
		if (cpu > 容量.cpu || memory > 容量.memory)
			throw Error(`超过容量 ${JSON.stringify(容量)}`);
		return Number(
			db
				.prepare(
					"INSERT INTO jobs(experiment,state,cpu,memory,gpu,duration,command,cwd,created) VALUES(?,'queued',?,?,?,?,?,?,?)",
				)
				.run(
					e.id,
					cpu,
					memory,
					gpu,
					时长(v.time ?? "30m"),
					JSON.stringify(cmd),
					process.cwd(),
					Date.now(),
				).lastInsertRowid,
		);
	});
	通知();
	输出({ id, command: basename(cmd[0]), log: 日志(id) });
});
