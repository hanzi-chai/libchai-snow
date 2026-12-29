import { parseArgs } from "node:util";
import {
	事务,
	type 实验,
	type 库,
	当前实验,
	时长,
	编号,
	输出,
	进行中实验,
} from "./store.ts";

type 来源 = "agent" | "human" | "audit";
type 阶段 = "proposed" | "active" | "paused" | "closed";
interface 方向 {
	id: number;
	title: string;
	source: 来源;
	created: number;
	state: 阶段;
	updated: number;
	note: string;
}

function 正文(s: string | undefined, 名称: string) {
	const text = s?.trim();
	if (!text) throw Error(`${名称}不能为空`);
	return text;
}
function 检查阶段(s: string): 阶段 {
	if (s === "proposed" || s === "active" || s === "paused" || s === "closed")
		return s;
	throw Error("--state 可用 proposed、active、paused、closed");
}

// 方向只记录研究意图。每次处置单独保留，既不执行提议也不改变队列。
export function 提议(
	db: 库,
	title: string,
	source: string = "agent",
	state: 阶段 = "proposed",
) {
	const text = 正文(title, "研究方向");
	if (text.length > 2000) throw Error("研究方向不能超过 2000 字");
	if (source !== "agent" && source !== "human" && source !== "audit")
		throw Error("--source 可用 agent、human、audit");
	if (state !== "proposed" && state !== "active")
		throw Error("新方向只能待评估或研究中");
	return 事务(db, () => {
		const now = Date.now();
		进行中实验(db, now);
		const id = Number(
			db
				.prepare("INSERT INTO directions(source,title,created) VALUES(?,?,?)")
				.run(source, text, now).lastInsertRowid,
		);
		db.prepare(
			"INSERT INTO direction_updates(direction,state,note,created) VALUES(?,?,?,?)",
		).run(id, state, "", now);
		return { id, source, title: text, state };
	});
}

const 最新方向 = `
	SELECT d.id,d.title,d.source,d.created,u.state,u.note,u.created AS updated
	FROM directions d JOIN direction_updates u ON u.id=(
		SELECT max(id) FROM direction_updates WHERE direction=d.id
	)`;

export function 查方向(db: 库, id: number) {
	const r = db.prepare(`${最新方向} WHERE d.id=?`).get(id);
	if (!r) throw Error(`本实验无研究方向 #${id}`);
	return r as unknown as 方向;
}

// 作业和提交分开统计，避免多次提交重复计入同一段预留时间。
function 方向统计(db: 库, now: number) {
	const rows = db
		.prepare(`${最新方向} ORDER BY (u.state='proposed') DESC,
		(u.state='active') DESC, u.id DESC`)
		.all() as unknown as 方向[];
	const work = db
		.prepare(`
		SELECT direction,count(*) AS jobs, count(*) FILTER(WHERE state IN ('running','stopping')) AS running,
			total(cpu*ms)/3600000 AS cpuHours,total(gpu*ms)/3600000 AS gpuHours
		FROM (SELECT direction,state,cpu,gpu,max(0,coalesce(finished,?)-coalesce(started,finished,?)) AS ms
			FROM jobs WHERE direction IS NOT NULL)
		GROUP BY direction`)
		.all(now, now);
	const usage = new Map(work.map((r) => [Number(r.direction), r]));
	const results = db
		.prepare(`
		WITH ranked AS (
			SELECT j.direction,s.id,s.loss,
				row_number() OVER (PARTITION BY j.direction ORDER BY s.loss,s.id) AS rank
			FROM jobs j JOIN submissions t ON t.job=j.id
			JOIN solutions s ON s.id=t.solution
			WHERE j.direction IS NOT NULL
		)
		SELECT direction,id,loss FROM ranked WHERE rank=1`)
		.all();
	const best = new Map(
		results.map((r) => [
			Number(r.direction),
			{ id: Number(r.id), loss: Number(r.loss) },
		]),
	);
	return rows.map((r) => {
		const u = usage.get(r.id);
		return {
			...r,
			jobs: Number(u?.jobs ?? 0),
			running: Number(u?.running ?? 0),
			cpuHours: Number(u?.cpuHours ?? 0),
			gpuHours: Number(u?.gpuHours ?? 0),
			best: best.get(r.id) ?? null,
		};
	});
}

export function 审计周期(s: string) {
	return s === "off" ? null : 时长(s);
}

interface 审计员 {
	id: number;
	reviewer: string;
	started: number;
}
type 结论 = 审计员 & { finished: number; note: string };

// 到期提醒由持久记录推导，不依赖调度进程存活，也不会被读操作清除。
export function 审计状态(db: 库, e: 实验, now: number) {
	const everyMs = e.auditEvery;
	const active =
		(db
			.prepare("SELECT id,reviewer,started FROM audits WHERE finished IS NULL")
			.get() as unknown as 审计员 | undefined) ?? null;
	const last =
		(db
			.prepare(
				"SELECT id,reviewer,started,finished,note FROM audits WHERE finished IS NOT NULL AND cancelled=0 ORDER BY id DESC LIMIT 1",
			)
			.get() as unknown as 结论 | undefined) ?? null;
	const next =
		everyMs === null
			? null
			: (active?.started ?? last?.finished ?? e.created) + everyMs;
	const deadline = e.deadline ?? Infinity;
	const nextAt =
		next !== null && next < deadline && now < deadline ? next : null;
	return {
		everyMs,
		nextAt,
		due: nextAt !== null && now >= nextAt,
		active,
		last,
	};
}

export function 研究概况(db: 库, e: 实验, now: number) {
	return {
		audit: 审计状态(db, e, now),
		directions: 方向统计(db, now),
	};
}

// 即使建议在等待开始前已提交，也一直保留至明确处置。
export function 研究待办(db: 库, e: 实验, now: number) {
	const audit = 审计状态(db, e, now);
	const proposals = db
		.prepare(`${最新方向} WHERE u.state='proposed' ORDER BY d.id`)
		.all();
	const command = `bun run experiment ${e.name} research`;
	const action = audit.due
		? audit.active
			? "主 Agent 请核对独立审计是否失联，收回结论或记录取消原因并重新派出。"
			: `主 Agent 请派出新的独立审计员，并用 ${command} audit-start 登记。`
		: proposals.length
			? `主 Agent 请评估待处理的研究方向，用 ${command} update 记录处置和理由。`
			: undefined;
	return { action, audit, proposals };
}

function 审计历史(db: 库, e: 实验) {
	const history = db.prepare("SELECT * FROM audits ORDER BY id DESC").all();
	return { ...审计状态(db, e, Date.now()), history };
}

export function 研究命令(db: 库, args: string[]) {
	const {
		values: v,
		positionals: [op, arg, ...extra],
	} = parseArgs({
		args,
		allowPositionals: true,
		options: {
			source: { type: "string" },
			state: { type: "string" },
			note: { type: "string" },
			every: { type: "string" },
		},
	});
	if (extra.length || ((op === "audit" || op === "list") && arg !== undefined))
		throw Error("参数过多，含空格的文本请用引号包裹");
	if (v.source !== undefined && op !== "add")
		throw Error("--source 仅用于 add");
	if (v.state !== undefined && op !== "add" && op !== "update")
		throw Error("--state 仅用于 add、update");
	if (
		v.note !== undefined &&
		!["update", "audit-finish", "audit-cancel"].includes(op)
	)
		throw Error("--note 用于 update、audit-finish 或 audit-cancel");
	if (v.every !== undefined && op !== "audit")
		throw Error("--every 仅用于 audit");
	const e = 当前实验(db);
	const state = v.state === undefined ? undefined : 检查阶段(v.state);
	if (op === "add")
		return 输出(提议(db, 正文(arg, "研究方向"), v.source, state));
	if (op === "list") return 输出(研究概况(db, e, Date.now()));
	if (op === "show") {
		const d = 查方向(db, 编号(arg));
		const history = db
			.prepare(
				"SELECT state,note,created FROM direction_updates WHERE direction=? ORDER BY id",
			)
			.all(d.id);
		const jobs = db
			.prepare("SELECT id FROM jobs WHERE direction=? ORDER BY id")
			.all(d.id)
			.map((r) => r.id);
		return 输出({ ...d, history, jobs });
	}
	if (op === "update") {
		const note = 正文(v.note, "--note 进展或处置理由");
		return 输出(
			事务(db, () => {
				const d = 查方向(db, 编号(arg));
				db.prepare(
					"INSERT INTO direction_updates(direction,state,note,created) VALUES(?,?,?,?)",
				).run(d.id, state ?? d.state, note, Date.now());
				return 查方向(db, d.id);
			}),
		);
	}
	if (op === "audit") {
		if (v.every !== undefined) {
			const every = 审计周期(v.every);
			事务(db, () => {
				进行中实验(db);
				db.prepare("UPDATE experiment SET auditEvery=?").run(every);
			});
			e.auditEvery = every;
		}
		return 输出(审计历史(db, e));
	}
	if (op === "audit-start") {
		const reviewer = 正文(arg, "独立审计员标识");
		return 输出(
			事务(db, () => {
				const now = Date.now();
				进行中实验(db, now);
				if (审计状态(db, e, now).active) throw Error("已有进行中的独立审计");
				const id = db
					.prepare("INSERT INTO audits(reviewer,started) VALUES(?,?)")
					.run(reviewer, now).lastInsertRowid;
				return { id, reviewer, started: now };
			}),
		);
	}
	if (op === "audit-finish" || op === "audit-cancel") {
		const id = 编号(arg),
			cancelled = op === "audit-cancel";
		const note = 正文(
			v.note,
			cancelled ? "--note 取消原因" : "--note 审计结论和处置",
		);
		const updated = db
			.prepare(
				"UPDATE audits SET finished=?,cancelled=?,note=? WHERE id=? AND finished IS NULL",
			)
			.run(Date.now(), Number(cancelled), note, id);
		if (!updated.changes) throw Error(`本实验没有进行中的审计 #${id}`);
		return 输出(审计状态(db, e, Date.now()));
	}
	throw Error(
		`用法：bun run experiment ${e.name} research add TITLE [--source agent|human|audit] [--state proposed|active] | list | show ID | update ID [--state STATE] --note TEXT | audit [--every 2h|off] | audit-start REVIEWER | audit-finish ID --note TEXT | audit-cancel ID --note TEXT`,
	);
}
