import { mkdirSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const 根 = resolve(import.meta.dirname, "..");
export const 目录 = resolve(
	process.env.SNOW_HOME ?? join(根, "output/optimize"),
);
export const 容量 = {
	cpu: Math.max(1, cpus().length - 1),
	memory: Math.floor((totalmem() * 0.75) / 2 ** 20),
	gpu: 1,
};
export interface 实验 {
	id: number;
	scheme: string;
	hash: string;
	metric: string;
	created: number;
	deadline: number | null;
}
export interface 任务 {
	id: number;
	experiment: number;
	lineage: string | null;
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
	experiment: number;
	created: number;
	source: string;
	parents: string;
	note: string;
	loss: number;
	result: string;
}
export function 库版本(db: DatabaseSync) {
	return Number(db.prepare("PRAGMA user_version").get()?.user_version);
}
function 启用预写日志(db: DatabaseSync) {
	// 多个进程同时创建数据库时，切换日志模式可能跳过 busy_timeout 直接返回 SQLITE_BUSY。
	const deadline = Date.now() + 5000;
	for (;;) {
		try {
			db.exec("PRAGMA journal_mode=WAL");
			return;
		} catch (e) {
			if ((e as { errcode?: number }).errcode !== 5 || Date.now() >= deadline)
				throw e;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
		}
	}
}
export function 打开(只读 = false): DatabaseSync {
	if (!只读) mkdirSync(目录, { recursive: true });
	const db = new DatabaseSync(join(目录, "history.sqlite"), { readOnly: 只读 });
	db.exec("PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON");
	if (!只读 && 库版本(db) < 1) {
		启用预写日志(db);
		事务(db, () => {
			if (库版本(db) >= 1) return;
			db.exec(`
 CREATE TABLE IF NOT EXISTS experiments(id INTEGER PRIMARY KEY,scheme TEXT,hash TEXT,metric TEXT,created INTEGER,deadline INTEGER);
 CREATE TABLE IF NOT EXISTS solutions(id INTEGER PRIMARY KEY,experiment INTEGER REFERENCES experiments(id),created INTEGER,source TEXT,parents TEXT,note TEXT,loss REAL,result TEXT,hash TEXT,body TEXT, UNIQUE(experiment,hash));
 CREATE INDEX IF NOT EXISTS ranking ON solutions(experiment,loss);
 CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY,experiment INTEGER REFERENCES experiments(id),state TEXT,cpu INTEGER,memory INTEGER,gpu INTEGER,duration INTEGER,command TEXT,cwd TEXT,created INTEGER,started INTEGER,finished INTEGER,pid INTEGER,identity TEXT,rss INTEGER DEFAULT 0,peak INTEGER DEFAULT 0,usage REAL DEFAULT 0,reason TEXT);
 CREATE TABLE IF NOT EXISTS scheduler(id INTEGER PRIMARY KEY,pid INTEGER,identity TEXT);
 CREATE TABLE IF NOT EXISTS capacity(id INTEGER PRIMARY KEY,cpu INTEGER,memory INTEGER,gpu INTEGER);

 ALTER TABLE jobs ADD COLUMN lineage TEXT;
 ALTER TABLE jobs ADD COLUMN batch INTEGER;
 ALTER TABLE jobs ADD COLUMN idx INTEGER;
 ALTER TABLE jobs ADD COLUMN parallel INTEGER;
 ALTER TABLE jobs ADD COLUMN dependencies TEXT NOT NULL DEFAULT '[]';
 CREATE INDEX job_states ON jobs(experiment,state);
 CREATE TABLE submissions(
   id INTEGER PRIMARY KEY, solution INTEGER NOT NULL REFERENCES solutions(id),
   job INTEGER REFERENCES jobs(id), lineage TEXT, created INTEGER NOT NULL,
   source TEXT, parents TEXT, note TEXT
 );
 CREATE INDEX origins ON submissions(solution,lineage);
 INSERT INTO submissions(solution,created,source,parents,note)
   SELECT id,created,source,parents,note FROM solutions ORDER BY id;
 PRAGMA user_version=1;
 `);
		});
	}
	return db;
}
export type 库 = ReturnType<typeof 打开>;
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
export function 当前实验(db: 库, id = process.env.SNOW_EXPERIMENT) {
	const records = (id
		? db.prepare("SELECT * FROM experiments WHERE id=?").all(编号(id))
		: db
				.prepare("SELECT * FROM experiments LIMIT 2")
				.all()) as unknown as 实验[];
	if (records.length !== 1)
		throw Error(
			"请先创建实验，多个实验时用 --experiment ID 或 SNOW_EXPERIMENT 指定",
		);
	return records[0];
}
export function 实验目录(id: number) {
	return join(目录, String(id));
}
export function 问题目录(e: 实验) {
	return join(实验目录(e.id), "problem", e.scheme);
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
