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

const 输入路径: Record<string, string> = {
	feihua: "feihua/output",
	snow2: "output/snow2",
	snow4: "snow4/data",
	qingyun: "qingyun/data",
};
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
			},
		});
		const db = 打开();
		if (操作 === "list")
			return 输出(
				db.prepare("SELECT * FROM experiments ORDER BY id DESC").all(),
			);
		if (操作 === "show" || 操作 === "check") {
			const e = 当前实验(db, v.experiment);
			if (操作 === "check") await 评分器(e);
			return 输出({ ...e, path: 问题目录(e) });
		}
		if (操作 !== "create" || !Object.hasOwn(输入路径, 方案))
			throw Error(
				"用法：experiment create [feihua|snow2|snow4|qingyun] [--input FILE] [--time 12h] [--metric KEY] 或 list/show/check",
			);
		const metric =
			v.metric ??
			(
				{
					feihua: "lse",
					snow2: "total_collisions",
					snow4: "mean_pair_cost",
				} as Record<string, string>
			)[方案];
		if (!metric) throw Error("请用 --metric 指定最小化目标");
		const input = v.input ?? join(根, 输入路径[方案], "input.json");
		const files = new Map(
			文件表(方案).map((f) => [
				f,
				readFileSync(f.endsWith("input.json") ? input : join(根, f)),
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
