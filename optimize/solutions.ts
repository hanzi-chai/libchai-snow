import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { type 分数, 评分器 } from "./experiment.ts";
import {
	入口,
	type 库,
	当前实验,
	type 成绩,
	打开,
	编号,
	输出,
} from "./store.ts";

export function 取解(db: 库, 实验号: number, id: number) {
	const row = db
		.prepare("SELECT * FROM solutions WHERE experiment=? AND id=?")
		.get(实验号, id) as unknown as (成绩 & { body: string }) | undefined;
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
function 解析(r: 成绩) {
	const { objectives, metrics } = JSON.parse(r.result) as 分数;
	return {
		id: r.id,
		created: r.created,
		source: r.source,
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
function 差异(a: string, b: string) {
	const x = JSON.parse(a),
		y = JSON.parse(b);
	return Object.fromEntries(
		Object.keys(x).map((k) => {
			const ids = new Set([
				...Object.keys(x[k] ?? {}),
				...Object.keys(y[k] ?? {}),
			]);
			return [
				k,
				[...ids].filter(
					(id) => JSON.stringify(x[k]?.[id]) !== JSON.stringify(y[k]?.[id]),
				).length,
			];
		}),
	);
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
				by: { type: "string" },
				limit: { type: "string" },
				pareto: { type: "boolean" },
				distance: { type: "string" },
			},
		});
		const db = 打开(),
			e = 当前实验(db, v.experiment);
		const 取 = (s: string) => 取解(db, e.id, 编号(s));
		if (操作 === "get") return 输出(JSON.parse(取(args[0]).body));
		if (操作 === "compare") {
			const a = 取(args[0]),
				b = 取(args[1]);
			return 输出({
				a: 解析(a),
				b: 解析(b),
				delta: b.loss - a.loss,
				changed: 差异(a.body, b.body),
			});
		}
		if (操作 === "submit") {
			const score = await 评分器(e);
			const parents = (v.parents?.split(",") ?? []).map((x) => 取(x).id);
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
					const now = Date.now();
					if (e.deadline && now >= e.deadline) throw Error("已过实验截止时间");
					const row = db
						.prepare(
							"INSERT INTO solutions(experiment,created,source,parents,note,loss,result,hash,body) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(experiment,hash) DO NOTHING",
						)
						.run(
							e.id,
							now,
							source,
							JSON.stringify(parents),
							v.note ?? "",
							loss,
							JSON.stringify(r),
							hash,
							body,
						);
					const id = db
						.prepare("SELECT id FROM solutions WHERE experiment=? AND hash=?")
						.get(e.id, hash)?.id;
					输出({ file: f, id, valid: true, loss, duplicate: !row.changes });
				} catch (err) {
					输出({ file: f, valid: false, error: String(err) });
					process.exitCode = 1;
				}
			}
			return;
		}
		if (操作 !== "best" && 操作 !== "list")
			throw Error(
				"用法：solutions submit FILE... | list | best | get ID | compare ID ID",
			);
		const key = v.by ?? "loss",
			limit = 操作 === "best" ? 1 : 编号(v.limit ?? "20");
		const rows = db
			.prepare(
				"SELECT id,created,source,parents,note,loss,result FROM solutions WHERE experiment=? ORDER BY loss,id LIMIT ?",
			)
			.all(
				e.id,
				v.by || v.pareto || v.distance ? -1 : limit,
			) as unknown as 成绩[];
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
		const distance = v.distance ? 编号(v.distance) : 0;
		const bodies: string[] = [];
		for (const r of 起点) {
			if (distance) {
				const body = 取解(db, e.id, r.id).body;
				if (
					bodies.some(
						(a) =>
							Object.values(差异(a, body)).reduce((s, n) => s + n, 0) <
							distance,
					)
				)
					continue;
				bodies.push(body);
			}
			选中.push(r);
			if (选中.length >= limit) break;
		}
		if (操作 === "best") {
			if (!选中.length) throw Error("解库为空");
			输出(JSON.parse(取解(db, e.id, 选中[0].id).body));
		} else 输出(选中);
	});
