import {
	existsSync,
	lstatSync,
	readdirSync,
	realpathSync,
	renameSync,
} from "node:fs";
import { cpus, totalmem } from "node:os";
import { basename, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const 根 = resolve(import.meta.dirname, "..");
export const 目录 = join(根, "experiments");
export const 容量 = {
	cpu: Math.max(1, cpus().length - 1),
	memory: Math.floor((totalmem() * 0.75) / 2 ** 20),
	gpu: 1,
};
export interface 实验 {
	name: string;
	scheme: string;
	hash: string;
	metric: string;
	created: number;
	deadline: number | null;
	auditEvery: number | null;
}
export interface 任务 {
	id: number;
	lineage: string | null;
	direction: number | null;
	batch: number | null;
	idx: number | null;
	parallel: number | null;
	dependencies: string;
	state: string;
	cpu: number;
	memory: number;
	gpu: number;
	duration: number;
	command: string;
	cwd: string;
	created: number;
	started: number | null;
	finished: number | null;
	pid: number | null;
	identity: string | null;
	rss: number;
	peak: number;
	usage: number;
	reason: string | null;
}
export interface 成绩 {
	id: number;
	created: number;
	source: string;
	parents: string;
	note: string;
	loss: number;
	result: string;
}
// 文件夹是实验名称的唯一来源，数据库中不重复保存名称。
export function 实验名称(raw: string) {
	const name = raw.normalize();
	if (
		!/^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.-]*$/u.test(name) ||
		Buffer.byteLength(name) > 255
	)
		throw Error(
			"实验名须以字母、汉字或数字开头，可含点、短横线和下划线，最长 255 字节",
		);
	return name;
}
export function 实验目录(name: string) {
	return join(目录, 实验名称(name));
}
export function 问题目录(e: 实验) {
	return join(实验目录(e.name), "problem", e.scheme);
}

function 连接(path: string, name: string, readOnly: boolean) {
	// 关闭最后一个连接后 WAL 辅助文件可能已清理，首次读取仍需 SQLite 重建它们。
	const db = new DatabaseSync(path);
	db.exec("PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON");
	if (readOnly) db.exec("PRAGMA query_only=ON");
	return Object.assign(db, { 实验名: name });
}
export type 库 = ReturnType<typeof 连接>;

const 文件名 = "history.sqlite";
export function 打开(raw: string, 只读 = false) {
	const name = 实验名称(raw);
	const dir = 实验目录(name);
	const path = join(dir, 文件名);
	if (
		!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ||
		basename(realpathSync.native(dir)).normalize() !== name ||
		!lstatSync(path, { throwIfNoEntry: false })?.isFile()
	)
		throw Error(`未找到实验「${name}」`);
	return 连接(path, name, 只读);
}

export function 实验列表() {
	if (!existsSync(目录)) return [];
	const items: 实验[] = [];
	for (const entry of readdirSync(目录, { withFileTypes: true })) {
		if (!entry.isDirectory() || !existsSync(join(目录, entry.name, 文件名)))
			continue;
		try {
			const db = 打开(entry.name, true);
			try {
				items.push(当前实验(db));
			} finally {
				db.close();
			}
		} catch (error) {
			console.warn(`无法读取实验「${entry.name}」`, error);
		}
	}
	return items.sort(
		(a, b) => b.created - a.created || a.name.localeCompare(b.name),
	);
}

// 只在新建的空目录内初始化，写完并关闭后才发布数据库。
export function 建库(e: 实验) {
	const dir = 实验目录(e.name);
	const path = join(dir, ".creating.sqlite");
	const db = 连接(path, e.name, false);
	try {
		db.exec("PRAGMA journal_mode=WAL");
		事务(db, () => {
			db.exec(`
 CREATE TABLE experiment(
   id INTEGER PRIMARY KEY CHECK(id=1), scheme TEXT NOT NULL, hash TEXT NOT NULL,
   metric TEXT NOT NULL, created INTEGER NOT NULL, deadline INTEGER, auditEvery INTEGER
 );
 CREATE TABLE solutions(
   id INTEGER PRIMARY KEY, created INTEGER, source TEXT, parents TEXT, note TEXT,
   loss REAL, result TEXT, hash TEXT UNIQUE, body TEXT
 );
 CREATE INDEX ranking ON solutions(loss);
 CREATE TABLE directions(
   id INTEGER PRIMARY KEY, source TEXT NOT NULL, title TEXT NOT NULL, created INTEGER NOT NULL
 );
 CREATE TABLE direction_updates(
   id INTEGER PRIMARY KEY, direction INTEGER NOT NULL REFERENCES directions(id),
   state TEXT NOT NULL, note TEXT NOT NULL, created INTEGER NOT NULL
 );
 CREATE INDEX direction_history ON direction_updates(direction,id);
 CREATE TABLE jobs(
   id INTEGER PRIMARY KEY, state TEXT, cpu INTEGER, memory INTEGER, gpu INTEGER,
   duration INTEGER, command TEXT, cwd TEXT, created INTEGER, started INTEGER, finished INTEGER,
   pid INTEGER, identity TEXT, rss INTEGER DEFAULT 0, peak INTEGER DEFAULT 0,
   usage REAL DEFAULT 0, reason TEXT, lineage TEXT, batch INTEGER, idx INTEGER,
   parallel INTEGER, dependencies TEXT NOT NULL DEFAULT '[]', direction INTEGER REFERENCES directions(id)
 );
 CREATE INDEX job_states ON jobs(state);
 CREATE INDEX direction_jobs ON jobs(direction);
 CREATE TABLE scheduler(id INTEGER PRIMARY KEY,pid INTEGER,identity TEXT);
 CREATE TABLE capacity(id INTEGER PRIMARY KEY,cpu INTEGER,memory INTEGER,gpu INTEGER);
 CREATE TABLE submissions(
   id INTEGER PRIMARY KEY, solution INTEGER NOT NULL REFERENCES solutions(id),
   job INTEGER REFERENCES jobs(id), lineage TEXT, created INTEGER NOT NULL,
   source TEXT, parents TEXT, note TEXT
 );
 CREATE INDEX origins ON submissions(solution,lineage);
 CREATE INDEX job_submissions ON submissions(job);
 CREATE TABLE audits(
   id INTEGER PRIMARY KEY, reviewer TEXT NOT NULL, started INTEGER NOT NULL, finished INTEGER,
   cancelled INTEGER NOT NULL DEFAULT 0, note TEXT
 );
 CREATE UNIQUE INDEX current_audit ON audits((1)) WHERE finished IS NULL;
`);
			db.prepare(
				"INSERT INTO experiment(id,scheme,hash,metric,created,deadline,auditEvery) VALUES(1,?,?,?,?,?,?)",
			).run(e.scheme, e.hash, e.metric, e.created, e.deadline, e.auditEvery);
		});
	} finally {
		db.close();
	}
	renameSync(path, join(dir, 文件名));
}
export function 事务<T>(db: 库, 执行: () => T) {
	db.exec("BEGIN IMMEDIATE");
	try {
		const 结果 = 执行();
		db.exec("COMMIT");
		return 结果;
	} catch (e) {
		db.exec("ROLLBACK");
		throw e;
	}
}
export function 编号(s: string | undefined) {
	const n = Number(s);
	if (!Number.isSafeInteger(n) || n <= 0) throw Error("需要正整数编号");
	return n;
}
export function 谱系名(s: string | undefined) {
	if (s === undefined) return null;
	if (!s.trim()) throw Error("谱系名称不能为空");
	return s.trim();
}
export function 时长(s: string) {
	const m = /^(\d+)(s|m|h|d)?$/.exec(s);
	if (!m) throw Error("时间单位可用 s、m、h、d");
	const 单位: Record<string, number> = {
		s: 1000,
		m: 60000,
		h: 3600000,
		d: 86400000,
	};
	const 毫秒 = 编号(m[1]) * 单位[m[2] ?? "s"];
	if (!Number.isSafeInteger(毫秒)) throw Error("时长过大");
	return 毫秒;
}
export function 当前实验(db: 库): 实验 {
	const row = db
		.prepare(
			"SELECT scheme,hash,metric,created,deadline,auditEvery FROM experiment",
		)
		.get();
	if (!row) throw Error("实验元数据缺失");
	return { name: db.实验名, ...row } as 实验;
}
// 实验可由人提前截止。获得写锁后重新读取，避免评分或排队期间已被停止。
export function 进行中实验(db: 库, now = Date.now()) {
	const e = 当前实验(db);
	if (e.deadline !== null && now >= e.deadline) throw Error("实验已截止");
	return e;
}
export function 输出(x: unknown) {
	console.log(JSON.stringify(x));
}
export async function 入口(main: () => unknown) {
	try {
		await main();
	} catch (e) {
		console.error(e instanceof Error ? e.message : String(e));
		process.exitCode = 1;
	}
}

export function 资源上限(db: 库) {
	const row = db
		.prepare("SELECT cpu,memory,gpu FROM capacity WHERE id=1")
		.get();
	return row
		? { cpu: Number(row.cpu), memory: Number(row.memory), gpu: Number(row.gpu) }
		: 容量;
}
