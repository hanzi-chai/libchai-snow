import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { 等待, 简报 } from "./progress.ts";
import {
	事务,
	入口,
	type 实验,
	实验目录,
	当前实验,
	打开,
	时长,
	根,
	输出,
	问题目录,
} from "./store.ts";

// 无预生成输入的方案由评分器直接读取原表并生成可冻结的 JSON。
const 输入路径: Record<string, string | null> = {
	example: null,
	feihua: "feihua/output",
	snow2: "output/snow2",
	snow4: "snow4/data",
	qingyun: "qingyun/data",
};
async function 读取输入(方案: string, 文件?: string) {
	if (文件 !== undefined) return readFileSync(文件);
	const 目录 = 输入路径[方案];
	if (目录 !== null) return readFileSync(join(根, 目录, "input.json"));
	const { loadData } = await import(
		pathToFileURL(join(根, 方案, "score.ts")).href
	);
	return Buffer.from(JSON.stringify(loadData()));
}
function 文件表(方案: string, 快照?: string) {
	return [
		`${方案}/PROBLEM.md`,
		`${方案}/score.ts`,
		`${方案}/output/input.json`,
		// 旧快照按创建时的文件顺序校验摘要。
		...(方案 === "feihua" && 快照 && existsSync(join(快照, "distribution.txt"))
			? ["feihua/distribution.txt"]
			: []),
		...(方案 === "feihua" ? ["common/linear-equivalence.txt"] : []),
	];
}
function 摘要(内容: Map<string, Buffer>) {
	const h = createHash("sha256");
	for (const [名, b] of 内容) h.update(`${名}\0${b.length}\0`).update(b);
	return h.digest("hex");
}
export interface 分数 {
	valid: boolean;
	error?: string;
	objectives?: Record<string, number>;
	metrics?: Record<string, number | Record<string, number>>;
	codes?: { full: string; short: string | null }[];
	word_codes?: string[];
}
export async function 评分器(e: 实验) {
	const dir = 问题目录(e);
	const files = new Map(
		文件表(e.scheme, dir).map((f) => [f, readFileSync(join(dir, "..", f))]),
	);
	if (摘要(files) !== e.hash) throw Error("冻结文件校验失败");
	const { score, loadData } = await import(
		pathToFileURL(join(dir, "score.ts")).href
	);
	const data = loadData(join(dir, "output"));
	return (x: unknown, details = false): 分数 => score(x, data, details);
}
if (import.meta.main)
	入口(async () => {
		const {
			values: v,
			positionals: [操作, 方案 = "feihua"],
		} = parseArgs({
			allowPositionals: true,
			options: {
				experiment: { type: "string" },
				input: { type: "string" },
				time: { type: "string" },
				metric: { type: "string" },
				since: { type: "string" },
				event: { type: "string" },
			},
		});
		if (v.since !== undefined && 操作 !== "digest")
			throw Error("--since 用于 experiment digest");
		if (v.event !== undefined && 操作 !== "wait")
			throw Error("--event 用于 experiment wait");
		const db = 打开();
		if (操作 === "list")
			return 输出(
				db.prepare("SELECT * FROM experiments ORDER BY id DESC").all(),
			);
		if (操作 === "digest" || 操作 === "wait") {
			const e = 当前实验(db, v.experiment);
			if (操作 === "wait")
				return 输出(
					await 等待(
						db,
						e,
						v.time === undefined ? undefined : 时长(v.time),
						v.event,
					),
				);
			const since =
				v.since === undefined
					? e.created
					: Math.max(e.created, Date.now() - 时长(v.since));
			return 输出(简报(db, e, since));
		}
		if (操作 === "show" || 操作 === "check") {
			const e = 当前实验(db, v.experiment);
			if (操作 === "check") await 评分器(e);
			return 输出({ ...e, path: 问题目录(e) });
		}
		if (操作 !== "create" || !Object.hasOwn(输入路径, 方案))
			throw Error(
				"用法：experiment create [方案] [--input FILE] [--time 12h] [--metric KEY] | list | show | check | digest [--since 6h] | wait [--event best,error,idle] [--time 6h]",
			);
		const metric =
			v.metric ??
			(
				{
					example: "total_collisions",
					feihua: "lse",
					snow2: "total_collisions",
					snow4: "mean_pair_cost",
				} as Record<string, string>
			)[方案];
		if (!metric) throw Error("请用 --metric 指定最小化目标");
		const input = await 读取输入(方案, v.input);
		const files = new Map(
			文件表(方案).map((f) => [
				f,
				f.endsWith("input.json") ? input : readFileSync(join(根, f)),
			]),
		);
		const created = Date.now(),
			deadline = v.time ? created + 时长(v.time) : null;
		const hash = 摘要(files);
		const e = 事务(db, () => {
			const id = Number(
				db
					.prepare(
						"INSERT INTO experiments(scheme,hash,metric,created,deadline) VALUES(?,?,?,?,?)",
					)
					.run(方案, hash, metric, created, deadline).lastInsertRowid,
			);
			const dir = 实验目录(id);
			mkdirSync(dir);
			try {
				for (const [name, data] of files) {
					const path = join(dir, "problem", name);
					mkdirSync(dirname(path), { recursive: true });
					writeFileSync(path, data, { mode: 0o444, flag: "wx" });
				}
				mkdirSync(join(dir, "workspaces"));
				return 当前实验(db, String(id));
			} catch (err) {
				rmSync(dir, { recursive: true });
				throw err;
			}
		});
		输出({ ...e, path: 问题目录(e) });
	});
