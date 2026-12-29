import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { 任务命令, 停止实验 } from "./jobs.ts";
import { 等待, 简报 } from "./progress.ts";
import { 审计周期, 研究命令, 研究待办 } from "./research.ts";
import {
	入口,
	type 实验,
	实验列表,
	实验名称,
	实验目录,
	建库,
	当前实验,
	打开,
	时长,
	根,
	目录,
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
function 文件表(方案: string) {
	return [
		`${方案}/PROBLEM.md`,
		`${方案}/score.ts`,
		`${方案}/output/input.json`,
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
		文件表(e.scheme).map((f) => [f, readFileSync(join(dir, "..", f))]),
	);
	if (摘要(files) !== e.hash) throw Error("冻结文件校验失败");
	const { score, loadData } = await import(
		pathToFileURL(join(dir, "score.ts")).href
	);
	const data = loadData(join(dir, "output"));
	return (x: unknown, details = false): 分数 => score(x, data, details);
}
async function 创建(name: string, args: string[]) {
	const {
		values: v,
		positionals: [方案 = "feihua", ...extra],
	} = parseArgs({
		args,
		allowPositionals: true,
		options: {
			input: { type: "string" },
			metric: { type: "string" },
			time: { type: "string" },
			"audit-every": { type: "string" },
		},
	});
	if (extra.length || !Object.hasOwn(输入路径, 方案))
		throw Error(
			"用法：bun run experiment NAME create SCHEME [--input FILE] [--metric KEY] [--time 12h] [--audit-every 2h|off]",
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
	const auditEvery = 审计周期(v["audit-every"] ?? "2h");
	const time = v.time === undefined ? null : 时长(v.time);
	const input = await 读取输入(方案, v.input);
	const files = new Map(
		文件表(方案).map((f) => [
			f,
			f.endsWith("input.json") ? input : readFileSync(join(根, f)),
		]),
	);
	const dir = 实验目录(name);
	mkdirSync(目录, { recursive: true });
	// 目录创建成功才拥有清理权。并发同名创建的失败者不能影响先创建的实验。
	try {
		mkdirSync(dir);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "EEXIST")
			throw Error(`实验目录「${name}」已存在，请换一个名称`);
		throw err;
	}
	try {
		for (const [file, data] of files) {
			const path = join(dir, "problem", file);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, data, { mode: 0o444, flag: "wx" });
		}
		mkdirSync(join(dir, "workspaces"));
		const created = Date.now();
		建库({
			name,
			scheme: 方案,
			hash: 摘要(files),
			metric,
			created,
			deadline: time === null ? null : created + time,
			auditEvery,
		});
	} catch (err) {
		rmSync(dir, { recursive: true, force: true });
		throw err;
	}
}

const 用法 =
	"用法：bun run experiment NAME create SCHEME | show | check | stop | digest [--since 6h] | wait [--event best,error,idle] [--time 6h] [--compute-only] | research ... | jobs ... | solutions ... | verify ...。不带参数列出实验。";
if (import.meta.main)
	入口(async () => {
		const [raw, op, ...args] = process.argv.slice(2);
		if (raw === undefined) return 输出(实验列表());
		const name = 实验名称(raw);
		if (!op) throw Error(用法);
		if (op === "create") await 创建(name, args);
		const db = 打开(name);
		try {
			switch (op) {
				case "jobs":
					return await 任务命令(db, args);
				case "research":
					return 研究命令(db, args);
				case "solutions":
					return await (await import("./solutions.ts")).解命令(db, args);
				case "verify":
					return await (await import("./verify.ts")).对照命令(db, args);
			}
			const e = 当前实验(db);
			if (op === "wait") {
				const { values: v } = parseArgs({
					args,
					options: {
						event: { type: "string" },
						time: { type: "string" },
						"compute-only": { type: "boolean" },
					},
				});
				return 输出(
					await 等待(
						db,
						e,
						v.time === undefined ? undefined : 时长(v.time),
						v.event,
						v["compute-only"],
					),
				);
			}
			if (op === "digest") {
				const { values: v } = parseArgs({
					args,
					options: { since: { type: "string" } },
				});
				const since =
					v.since === undefined
						? e.created
						: Math.max(e.created, Date.now() - 时长(v.since));
				return 输出(简报(db, since));
			}
			if (op !== "create" && args.length) throw Error(用法);
			if (op === "stop") return 输出(停止实验(db));
			if (op !== "create" && op !== "show" && op !== "check") throw Error(用法);
			if (op === "check") await 评分器(e);
			输出({ ...e, path: 问题目录(e), research: 研究待办(db, e, Date.now()) });
		} finally {
			db.close();
		}
	});
