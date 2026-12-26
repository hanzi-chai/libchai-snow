import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, join } from "node:path";
import {
	type 任务,
	type 实验,
	容量,
	type 成绩,
	打开,
	目录,
	资源上限,
} from "../../optimize/store.ts";

function 读取(id: number) {
	const empty = { experiments: [] as 实验[], capacity: 容量 };
	if (!existsSync(join(目录, "history.sqlite"))) return empty;
	const db = 打开(true);
	try {
		const experiments = db
			.prepare("SELECT * FROM experiments ORDER BY id DESC")
			.all() as unknown as 实验[];
		const e = experiments.find((x) => x.id === id) ?? experiments[0];
		if (!e) return empty;
		const jobs = db
			.prepare(
				"SELECT * FROM jobs WHERE experiment=? ORDER BY state IN ('running','stopping','queued') DESC,id DESC LIMIT 100",
			)
			.all(e.id) as unknown as 任务[];
		const usage = db
			.prepare(
				"SELECT coalesce(sum(cpu),0) AS cpu,coalesce(sum(memory),0) AS memory,coalesce(sum(gpu),0) AS gpu,coalesce(sum(rss),0) AS rss FROM jobs WHERE state IN ('running','stopping')",
			)
			.get() as unknown as typeof 容量 & { rss: number };
		const best = db
			.prepare(
				"SELECT id,source,loss,created,note,result FROM solutions WHERE experiment=? ORDER BY loss,id LIMIT 20",
			)
			.all(e.id) as unknown as 成绩[];
		const curve = db
			.prepare(
				"SELECT id,created,loss FROM (SELECT id,created,loss,min(loss) OVER (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev FROM solutions WHERE experiment=?) WHERE prev IS NULL OR loss<prev ORDER BY id",
			)
			.all(e.id) as unknown as Pick<成绩, "id" | "created" | "loss">[];
		const count = Number(
			db
				.prepare("SELECT count(*) AS n FROM solutions WHERE experiment=?")
				.get(e.id)?.n,
		);
		return {
			experiments,
			e,
			capacity: 资源上限(db),
			usage,
			count,
			curve,
			best: best.map(({ id, source, loss, created, note, result }) => ({
				id,
				source,
				loss,
				created,
				note,
				objectives: JSON.parse(result).objectives as Record<string, number>,
			})),
			jobs: jobs.map(
				({
					id,
					state,
					command,
					cpu,
					memory,
					peak,
					usage,
					rss,
					gpu,
					created,
					started,
					finished,
				}) => ({
					id,
					state,
					command: basename(JSON.parse(command)[0]),
					cpu,
					memory,
					peak,
					usage,
					rss,
					gpu,
					created,
					started,
					finished,
				}),
			),
		};
	} finally {
		db.close();
	}
}
export type 监控 = ReturnType<typeof 读取>;
export function 监控接口(req: IncomingMessage, res: ServerResponse) {
	if (req.method !== "GET") return res.writeHead(405).end();
	const url = new URL(req.url ?? "/", "http://localhost");
	try {
		const data = 读取(Number(url.searchParams.get("id")));
		res
			.writeHead(200, {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
			})
			.end(JSON.stringify(data));
	} catch {
		res.writeHead(503).end();
	}
}
