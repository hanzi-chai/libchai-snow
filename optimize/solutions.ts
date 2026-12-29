import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type 分数, 评分器 } from "./experiment.ts";
import {
	事务,
	type 库,
	当前实验,
	type 成绩,
	编号,
	谱系名,
	输出,
	进行中实验,
	问题目录,
} from "./store.ts";

const 谱系列 =
	"(SELECT json_group_array(DISTINCT lineage) FROM submissions WHERE solution=solutions.id) AS lineages";
type 含谱系的成绩 = 成绩 & { lineages: string };
function 取解(db: 库, id: number) {
	const row = db
		.prepare(`SELECT *,${谱系列} FROM solutions WHERE id=?`)
		.get(id) as unknown as (含谱系的成绩 & { body: string }) | undefined;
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
// 首次入库只能引用已有解，按编号升序即可得到每个父解的完整起源。
// 重复提交可能引用后代，不能把 submissions 的边并入首次父链。
function 起源表(db: 库) {
	const 表 = new Map<number, number[]>();
	const 查询 = db.prepare("SELECT id,parents FROM solutions ORDER BY id");
	for (const row of 查询.iterate()) {
		const id = Number(row.id);
		const parents: number[] = JSON.parse(String(row.parents));
		if (!Array.isArray(parents)) throw Error(`解 #${id} 的父解记录无效`);
		const 上游 = parents.map((p) => {
			const roots = 表.get(p);
			if (!roots) throw Error(`解 #${id} 的父解 #${p} 不在本实验的先前记录中`);
			return roots;
		});
		表.set(
			id,
			上游.length > 1
				? [...new Set(上游.flat())].sort((a, b) => a - b)
				: (上游[0] ?? [id]),
		);
	}
	return 表;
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

export async function 解命令(db: 库, args: string[]) {
	const {
		values: v,
		positionals: [操作, ...参数],
	} = parseArgs({
		args,
		allowPositionals: true,
		options: {
			source: { type: "string" },
			parents: { type: "string" },
			note: { type: "string" },
			lineage: { type: "string" },
			"per-lineage": { type: "boolean" },
			"per-origin": { type: "boolean" },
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
	if (v["per-origin"] && 操作 !== "list") throw Error("--per-origin 用于 list");
	const min = Number(v.min);
	if (v.min !== undefined || (v.distance !== undefined && 操作 !== "compare")) {
		if (操作 !== "list" || !v.distance || !Number.isFinite(min) || min <= 0)
			throw Error("筛选距离请用 list --distance FILE --min 正数");
	}
	const e = 当前实验(db);
	const 取 = (s: string) => 取解(db, 编号(s));
	if (操作 === "get") return 输出(JSON.parse(取(参数[0]).body));
	if (操作 === "origins") {
		const 表 = 起源表(db);
		const ids = 参数.length ? 参数.map(编号) : [...表.keys()];
		return 输出(
			ids.map((id) => {
				const origins = 表.get(id);
				if (!origins) throw Error(`本实验无解 #${id}`);
				return { id, origins };
			}),
		);
	}
	if (操作 === "history") {
		const rows = db
			.prepare("SELECT * FROM submissions WHERE solution=? ORDER BY id")
			.all(取(参数[0]).id);
		return 输出(
			rows.map((r) => ({ ...r, parents: JSON.parse(String(r.parents)) })),
		);
	}
	const 距离 =
		v.distance !== undefined
			? await 加载距离(v.distance, 问题目录(e))
			: undefined;
	if (操作 === "compare") {
		const a = 取(参数[0]),
			b = 取(参数[1]);
		const x = 距离 && JSON.parse(a.body);
		return 输出({
			a: 解析(a),
			b: 解析(b),
			delta: b.loss - a.loss,
			distance: 距离?.(x, a.id === b.id ? x : JSON.parse(b.body)),
		});
	}
	if (操作 === "submit") {
		const 同实验 = process.env.SNOW_EXPERIMENT === e.name;
		const 任务号 = 同实验 ? process.env.SNOW_JOB : undefined;
		const job = 任务号 === undefined ? null : 编号(任务号);
		const task =
			job === null
				? null
				: db.prepare("SELECT lineage FROM jobs WHERE id=?").get(job);
		if (job !== null && !task) throw Error(`本实验无任务 #${job}`);
		const group =
			lineage ??
			task?.lineage ??
			谱系名(同实验 ? process.env.SNOW_LINEAGE : undefined);
		const score = await 评分器(e);
		const parents = JSON.stringify(
			(v.parents?.split(",") ?? []).map((x) => 取(x).id),
		);
		const note = v.note ?? "";
		const 查重 = db.prepare("SELECT id FROM solutions WHERE hash=?");
		const 新解 = db.prepare(
			"INSERT INTO solutions(created,source,parents,note,loss,result,hash,body) VALUES(?,?,?,?,?,?,?,?)",
		);
		const 提交 = db.prepare(
			"INSERT INTO submissions(solution,job,lineage,created,source,parents,note) VALUES(?,?,?,?,?,?,?)",
		);
		for (const f of 参数.length ? 参数 : ["-"]) {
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
				const source = v.source ?? 任务号 ?? basename(f);
				const result = JSON.stringify(r);
				const { id, duplicate } = 事务(db, () => {
					const now = Date.now();
					进行中实验(db, now);
					const row = 查重.get(hash);
					const id =
						row?.id ??
						新解.run(now, source, parents, note, loss, result, hash, body)
							.lastInsertRowid;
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
			"用法：solutions submit FILE... | list [--per-origin] | best | get ID | history ID | origins [ID ...] | compare ID ID",
		);
	const key = v.by ?? "loss",
		limit = 操作 === "best" ? 1 : 编号(v.limit ?? "20");
	const rows = db
		.prepare(
			`SELECT id,created,source,parents,note,loss,result,${谱系列} FROM solutions
				 ${lineage ? "WHERE EXISTS (SELECT 1 FROM submissions WHERE solution=solutions.id AND lineage=?)" : ""}
				 ORDER BY loss,id LIMIT ?`,
		)
		.all(
			...(lineage ? [lineage] : []),
			v.by || v.pareto || 距离 || v["per-lineage"] || v["per-origin"]
				? -1
				: limit,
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
	const 选中: (记录 & { origins?: number[] })[] = [];
	const 起源 = v["per-origin"] ? 起源表(db) : undefined;
	const 已选起源 = new Set<string>();
	const 已选谱系 = new Set<string | null>();
	const bodies: unknown[] = [];
	const 读取 = db.prepare("SELECT body FROM solutions WHERE id=?");
	for (const r of 起点) {
		if (v["per-lineage"] && r.lineages.every((name) => 已选谱系.has(name)))
			continue;
		const origins = 起源?.get(r.id);
		const 组合 = origins?.join(",");
		if (组合 && 已选起源.has(组合)) continue;
		if (距离) {
			const body = JSON.parse(String(读取.get(r.id)?.body));
			if (bodies.some((a) => 距离(a, body) < min)) continue;
			bodies.push(body);
		}
		if (v["per-lineage"]) for (const name of r.lineages) 已选谱系.add(name);
		if (组合) 已选起源.add(组合);
		选中.push({ ...r, origins });
		if (选中.length >= limit) break;
	}
	if (操作 === "best") {
		if (!选中.length) throw Error("解库为空");
		输出(JSON.parse(取解(db, 选中[0].id).body));
	} else 输出(选中);
}
