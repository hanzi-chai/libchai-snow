import { 研究待办 } from "./research.ts";
import { type 实验, type 库, 当前实验, 资源上限 } from "./store.ts";

interface 谱系 {
	lineage: string | null;
	jobs: number;
	cpuHours: number;
	gpuHours: number;
	submissions: number;
	solutions: number;
	previousLoss: number | null;
	best: { id: number; loss: number } | null;
}

// 任务按实际运行区间折算申报资源。提交按提交时间归组，同一解可归属多个谱系。
export function 谱系统计(db: 库, since: number, now: number) {
	const groups = new Map<string | null, 谱系>();
	function 取(lineage: string | null) {
		let g = groups.get(lineage);
		if (!g) {
			g = {
				lineage,
				jobs: 0,
				cpuHours: 0,
				gpuHours: 0,
				submissions: 0,
				solutions: 0,
				previousLoss: null,
				best: null,
			};
			groups.set(lineage, g);
		}
		return g;
	}
	const jobs = db
		.prepare(`
		WITH work AS (
			SELECT lineage, cpu, gpu,
				max(0, min(coalesce(finished, ?), ?) - max(coalesce(started, ?), ?)) AS ms
			FROM jobs WHERE created<=? AND (finished IS NULL OR finished>=?)
		)
		SELECT lineage, count(*) AS jobs, sum(cpu*ms)/3600000.0 AS cpuHours,
			sum(gpu*ms)/3600000.0 AS gpuHours FROM work GROUP BY lineage`)
		.all(now, now, now, since, now, since);
	for (const r of jobs) Object.assign(取(r.lineage as string | null), r);
	const results = db
		.prepare(`
		WITH ranked AS (
			SELECT s.id, s.loss, t.lineage, t.created,
				row_number() OVER (PARTITION BY t.lineage ORDER BY s.loss, s.id) AS rank
			FROM solutions s JOIN submissions t ON t.solution=s.id
			WHERE t.created<=?
		)
		SELECT lineage, count(*) FILTER (WHERE created>=?) AS submissions,
			count(DISTINCT id) FILTER (WHERE created>=?) AS solutions,
			min(loss) FILTER (WHERE created<?) AS previousLoss,
			min(id) FILTER (WHERE rank=1) AS id, min(loss) AS loss FROM ranked GROUP BY lineage`)
		.all(now, since, since, since);
	for (const r of results) {
		const name = r.lineage as string | null;
		if (!r.submissions && !groups.has(name)) continue;
		const g = 取(name);
		g.submissions = Number(r.submissions);
		g.solutions = Number(r.solutions);
		g.previousLoss = r.previousLoss as number | null;
		g.best = { id: Number(r.id), loss: Number(r.loss) };
	}
	return [...groups.values()];
}

const 异常 = "state IN ('failed','timeout','memory','log-limit')";
export function 简报(db: 库, since: number, reason?: string) {
	db.exec("BEGIN");
	try {
		const e = 当前实验(db);
		const now = Date.now();
		const remainingMs =
			e.deadline === null ? null : Math.max(0, e.deadline - now);
		const groups = 谱系统计(db, since, now);
		const jobs = db
			.prepare(`
			SELECT state, count(*) AS n FROM jobs WHERE created<=?
			AND (finished IS NULL OR finished>=?) GROUP BY state`)
			.all(now, since);
		const errors = db
			.prepare(`
			SELECT id, state, reason FROM jobs WHERE ${异常}
			AND finished BETWEEN ? AND ? ORDER BY finished DESC,id DESC LIMIT 5`)
			.all(since, now);
		const best = db.prepare(`
			SELECT id, loss, created FROM solutions WHERE created<?
			ORDER BY loss,id LIMIT 1`);
		const solutions = db
			.prepare(
				"SELECT count(*) AS n FROM solutions WHERE created BETWEEN ? AND ?",
			)
			.get(since, now)?.n;
		// 只累计已申报且未用完的时限，不预测依赖、排队和提前退出。
		const pending = db
			.prepare(`
			WITH tasks AS (
				SELECT cpu, gpu, max(0,min(duration-(?-coalesce(started,?)),?)) AS ms
				FROM jobs WHERE state IN ('running','queued')
			)
			SELECT total(cpu*ms)/3600000 AS cpuHours, total(gpu*ms)/3600000 AS gpuHours FROM tasks`)
			.get(now, now, remainingMs ?? Number.MAX_SAFE_INTEGER);
		return {
			name: e.name,
			reason: reason && remainingMs === 0 ? "deadline" : reason,
			since,
			now,
			deadline: e.deadline,
			remainingMs,
			research: 研究待办(db, e, now),
			capacity: 资源上限(db),
			pending,
			metric: e.metric,
			previous: best.get(since) ?? null,
			best: best.get(now + 1) ?? null,
			solutions,
			submissions: groups.reduce((n, g) => n + g.submissions, 0),
			jobs: Object.fromEntries(jobs.map((r) => [r.state, r.n])),
			cpuHours: groups.reduce((n, g) => n + g.cpuHours, 0),
			gpuHours: groups.reduce((n, g) => n + g.gpuHours, 0),
			errors,
			lineages: reason ? undefined : groups,
		};
	} finally {
		db.exec("COMMIT");
	}
}

// 轮询只读一个实验的状态，不占写锁。分数和累计异常数可捕捉两次检查之间的短任务。
export async function 等待(
	db: 库,
	e: 实验,
	time?: number,
	event = "best,error,idle",
	computeOnly = false,
) {
	const events = new Set(event.split(","));
	for (const name of events)
		if (!["best", "error", "idle"].includes(name))
			throw Error("--event 可用 best、error、idle，多个用逗号分隔");
	const read = db.prepare(`
		SELECT (SELECT min(loss) FROM solutions) AS best,
			(SELECT count(*) FROM jobs WHERE ${异常}) AS errors,
			EXISTS(SELECT 1 FROM jobs WHERE state IN ('queued','running','stopping')) AS active`);
	const 获取 = () =>
		read.get() as {
			best: number | null;
			errors: number;
			active: number;
		};
	const since = Date.now();
	const end = Math.min(e.deadline ?? Infinity, since + (time ?? Infinity));
	const start = 获取();
	for (let current = start; ; current = 获取()) {
		// 人工收尾会提前截止，已经在等待的子任务也要及时返回。
		const latest = 当前实验(db);
		const now = Date.now();
		if (latest.deadline !== null && now >= latest.deadline)
			return 简报(db, since, "deadline");
		// --event 只过滤计算事件。不能因自定义事件、错过提交时间或重新启动而漏掉主控待办。
		if (!computeOnly) {
			const { audit, proposals } = 研究待办(db, latest, now);
			if (audit.due) return 简报(db, since, "audit");
			if (proposals.length) return 简报(db, since, "direction");
		}
		if (events.has("error") && current.errors > start.errors)
			return 简报(db, since, "error");
		if (
			events.has("best") &&
			(current.best ?? Infinity) < (start.best ?? Infinity)
		)
			return 简报(db, since, "best");
		if (events.has("idle") && !current.active) return 简报(db, since, "idle");
		if (now >= end) return 简报(db, since, "time");
		await new Promise((resolve) =>
			setTimeout(resolve, Math.min(1000, end - now)),
		);
	}
}
