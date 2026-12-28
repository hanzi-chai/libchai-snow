import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type 分数, 评分器 } from "./experiment.ts";
import {
	事务,
	入口,
	type 库,
	当前实验,
	type 成绩,
	打开,
	编号,
	谱系名,
	输出,
	问题目录,
} from "./store.ts";

const 谱系列 =
	"(SELECT json_group_array(DISTINCT lineage) FROM submissions WHERE solution=solutions.id) AS lineages";
type 含谱系的成绩 = 成绩 & { lineages: string };
export function 取解(db: 库, 实验号: number, id: number) {
	const row = db
		.prepare(`SELECT *,${谱系列} FROM solutions WHERE experiment=? AND id=?`)
		.get(实验号, id) as unknown as
		| (含谱系的成绩 & { body: string })
		| undefined;
	if (!row) throw Error(`本实验无解 #${id}`);
	return row;
}
function 规范(x: unknown): unknown {
	if (Array.isArray(x)) return x.map(规范);
	if (x && typeof x === "object")
		return Object.fromEntries(
			Object.entries(x)
				.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
				.map(([k, v]) => [k, 规范(v)]),
		);
	return x;
}
function 解析(r: 含谱系的成绩) {
	const { objectives, metrics } = JSON.parse(r.result) as 分数;
	return {
		id: r.id,
		created: r.created,
		source: r.source,
		lineages: JSON.parse(r.lineages) as (string | null)[],
		parents: JSON.parse(r.parents),
		note: r.note,
		loss: r.loss,
		objectives,
		metrics,
	};
}
type 记录 = ReturnType<typeof 解析>;
function 指标(r: 记录, key: string) {
	const v = key === "loss" ? r.loss : (r.objectives?.[key] ?? r.metrics?.[key]);
	if (typeof v !== "number" || !Number.isFinite(v))
		throw Error(`缺少数值指标 ${key}`);
	return v;
}
function 支配(a: 记录, b: 记录) {
	const keys = Object.keys(a.objectives ?? {});
	return (
		keys.every((k) => 指标(a, k) <= 指标(b, k)) &&
		keys.some((k) => 指标(a, k) < 指标(b, k))
	);
}
async function 加载距离(path: string, problem: string) {
	if (!path.trim()) throw Error("--distance 需要距离模块路径");
	const { default: distance } = await import(pathToFileURL(resolve(path)).href);
	if (typeof distance !== "function") throw Error("距离模块须默认导出函数");
	const context = { problem, input: join(problem, "output/input.json") };
	return (a: unknown, b: unknown) => {
		const d = distance(a, b, context);
		if (!Number.isFinite(d) || d < 0)
			throw Error("距离函数须同步返回有限非负数");
		return d as number;
	};
}

if (import.meta.main)
	入口(async () => {
		const {
			values: v,
			positionals: [操作, ...args],
		} = parseArgs({
			allowPositionals: true,
			options: {
				experiment: { type: "string" },
				source: { type: "string" },
				parents: { type: "string" },
				note: { type: "string" },
				lineage: { type: "string" },
				"per-lineage": { type: "boolean" },
				by: { type: "string" },
				limit: { type: "string" },
				pareto: { type: "boolean" },
				distance: { type: "string" },
				min: { type: "string" },
			},
		});
		const lineage = 谱系名(v.lineage);
		if (lineage && !["submit", "list", "best"].includes(操作))
			throw Error("--lineage 用于 submit、list 或 best");
		if (v["per-lineage"] && (操作 !== "list" || lineage))
			throw Error("--per-lineage 用于 list，不能与 --lineage 同用");
		const min = Number(v.min);
		if (
			v.min !== undefined ||
			(v.distance !== undefined && 操作 !== "compare")
		) {
			if (操作 !== "list" || !v.distance || !Number.isFinite(min) || min <= 0)
				throw Error("筛选距离请用 list --distance FILE --min 正数");
		}
		const db = 打开(),
			e = 当前实验(db, v.experiment);
		const 取 = (s: string) => 取解(db, e.id, 编号(s));
		if (操作 === "get") return 输出(JSON.parse(取(args[0]).body));
		if (操作 === "history") {
			const rows = db
				.prepare("SELECT * FROM submissions WHERE solution=? ORDER BY id")
				.all(取(args[0]).id);
			return 输出(
				rows.map((r) => ({ ...r, parents: JSON.parse(String(r.parents)) })),
			);
		}
		const 距离 =
			v.distance !== undefined
				? await 加载距离(v.distance, 问题目录(e))
				: undefined;
		if (操作 === "compare") {
			const a = 取(args[0]),
				b = 取(args[1]);
			const x = 距离 && JSON.parse(a.body);
			return 输出({
				a: 解析(a),
				b: 解析(b),
				delta: b.loss - a.loss,
				distance: 距离?.(x, a.id === b.id ? x : JSON.parse(b.body)),
			});
		}
		if (操作 === "submit") {
			const job =
				process.env.SNOW_JOB === undefined ? null : 编号(process.env.SNOW_JOB);
			const task =
				job === null
					? null
					: db
							.prepare("SELECT lineage FROM jobs WHERE experiment=? AND id=?")
							.get(e.id, job);
			if (job !== null && !task) throw Error(`本实验无任务 #${job}`);
			const group =
				lineage ?? task?.lineage ?? 谱系名(process.env.SNOW_LINEAGE);
			const score = await 评分器(e);
			const parents = JSON.stringify(
				(v.parents?.split(",") ?? []).map((x) => 取(x).id),
			);
			const note = v.note ?? "";
			const 查重 = db.prepare(
				"SELECT id FROM solutions WHERE experiment=? AND hash=?",
			);
			const 新解 = db.prepare(
				"INSERT INTO solutions(experiment,created,source,parents,note,loss,result,hash,body) VALUES(?,?,?,?,?,?,?,?,?)",
			);
			const 提交 = db.prepare(
				"INSERT INTO submissions(solution,job,lineage,created,source,parents,note) VALUES(?,?,?,?,?,?,?)",
			);
			for (const f of args.length ? args : ["-"]) {
				try {
					const x = JSON.parse(readFileSync(f === "-" ? 0 : f, "utf8"));
					const r = score(x);
					if (!r.valid || !r.objectives) throw Error(r.error ?? "无效解");
					const loss = r.objectives[e.metric] ?? r.metrics?.[e.metric];
					if (
						typeof loss !== "number" ||
						!Number.isFinite(loss) ||
						!Object.values(r.objectives).every(Number.isFinite)
					)
						throw Error(`目标值无效或缺失 ${e.metric}`);
					const body = JSON.stringify(规范(x)),
						hash = createHash("sha256").update(body).digest("hex");
					const source = v.source ?? process.env.SNOW_JOB ?? basename(f);
					const result = JSON.stringify(r);
					const { id, duplicate } = 事务(db, () => {
						const now = Date.now();
						if (e.deadline && now >= e.deadline)
							throw Error("已过实验截止时间");
						const row = 查重.get(e.id, hash);
						const id =
							row?.id ??
							新解.run(
								e.id,
								now,
								source,
								parents,
								note,
								loss,
								result,
								hash,
								body,
							).lastInsertRowid;
						提交.run(id, job, group, now, source, parents, note);
						return { id, duplicate: !!row };
					});
					输出({
						file: f,
						id,
						valid: true,
						loss,
						duplicate,
						job,
						lineage: group,
					});
				} catch (err) {
					输出({ file: f, valid: false, error: String(err) });
					process.exitCode = 1;
				}
			}
			return;
		}
		if (操作 !== "best" && 操作 !== "list")
			throw Error(
				"用法：solutions submit FILE... | list | best | get ID | history ID | compare ID ID",
			);
		const key = v.by ?? "loss",
			limit = 操作 === "best" ? 1 : 编号(v.limit ?? "20");
		const rows = db
			.prepare(
				`SELECT id,created,source,parents,note,loss,result,${谱系列} FROM solutions WHERE experiment=?
				 ${lineage ? "AND EXISTS (SELECT 1 FROM submissions WHERE solution=solutions.id AND lineage=?)" : ""}
				 ORDER BY loss,id LIMIT ?`,
			)
			.all(
				e.id,
				...(lineage ? [lineage] : []),
				v.by || v.pareto || 距离 || v["per-lineage"] ? -1 : limit,
			) as unknown as 含谱系的成绩[];
		const all = rows.map(解析);
		if (v.by && all.length) {
			指标(all[0], key);
			all.sort((a, b) => 指标(a, key) - 指标(b, key));
		}
		const 起点: 记录[] = [];
		for (const r of all) {
			if (v.pareto) {
				if (起点.some((a) => 支配(a, r))) continue;
				for (let i = 起点.length - 1; i >= 0; i--)
					if (支配(r, 起点[i])) 起点.splice(i, 1);
			}
			起点.push(r);
		}
		const 选中: 记录[] = [];
		const 已选谱系 = new Set<string | null>();
		const bodies: unknown[] = [];
		const 读取 = db.prepare(
			"SELECT body FROM solutions WHERE experiment=? AND id=?",
		);
		for (const r of 起点) {
			if (v["per-lineage"] && r.lineages.every((name) => 已选谱系.has(name)))
				continue;
			if (距离) {
				const body = JSON.parse(String(读取.get(e.id, r.id)?.body));
				if (bodies.some((a) => 距离(a, body) < min)) continue;
				bodies.push(body);
			}
			if (v["per-lineage"]) for (const name of r.lineages) 已选谱系.add(name);
			选中.push(r);
			if (选中.length >= limit) break;
		}
		if (操作 === "best") {
			if (!选中.length) throw Error("解库为空");
			输出(JSON.parse(取解(db, e.id, 选中[0].id).body));
		} else 输出(选中);
	});
