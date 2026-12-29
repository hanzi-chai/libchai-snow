import type { IncomingMessage, ServerResponse } from "node:http";
import { basename } from "node:path";
import { 谱系统计 } from "../../optimize/progress.ts";
import { 提议, 研究概况 } from "../../optimize/research.ts";
import {
	type 任务,
	实验列表,
	容量,
	当前实验,
	type 成绩,
	打开,
	资源上限,
} from "../../optimize/store.ts";

function 读取(name: string | null) {
	const experiments = 实验列表();
	const selected = name
		? experiments.find((x) => x.name === name)
		: experiments[0];
	if (name && !selected) return null;
	if (!selected) return { experiments, capacity: 容量 };
	const db = 打开(selected.name, true);
	try {
		// 让同一次刷新的曲线、任务和统计共用一个只读快照，关闭连接时释放。
		db.exec("BEGIN");
		const e = 当前实验(db);
		const now = Date.now();
		const jobs = db
			.prepare(
				"SELECT * FROM jobs ORDER BY state IN ('running','stopping') DESC,state='queued' DESC,id DESC LIMIT 100",
			)
			.all() as unknown as 任务[];
		const usage = db
			.prepare(
				"SELECT coalesce(sum(cpu),0) AS cpu,coalesce(sum(memory),0) AS memory,coalesce(sum(gpu),0) AS gpu,coalesce(sum(rss),0) AS rss FROM jobs WHERE state IN ('running','stopping')",
			)
			.get() as unknown as typeof 容量 & { rss: number };
		const best = db
			.prepare(
				"SELECT id,source,loss,created,note,result FROM solutions ORDER BY loss,id LIMIT 20",
			)
			.all() as unknown as 成绩[];
		const curve = db
			.prepare(
				"SELECT id,created,loss FROM (SELECT id,created,loss,min(loss) OVER (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev FROM solutions) WHERE prev IS NULL OR loss<prev ORDER BY id",
			)
			.all() as unknown as Pick<成绩, "id" | "created" | "loss">[];
		const counts = db
			.prepare(
				"SELECT (SELECT count(*) FROM solutions) AS solutions, (SELECT count(*) FROM jobs) AS jobs",
			)
			.get();
		return {
			experiments,
			e,
			now,
			capacity: 资源上限(db),
			usage,
			count: Number(counts?.solutions),
			curve,
			jobCount: Number(counts?.jobs),
			research: 研究概况(db, e, now),
			lineages: 谱系统计(db, e.created, now),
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
					lineage,
					direction,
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
					lineage: lineage ?? null,
					direction: direction ?? null,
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
export type 监控 = NonNullable<ReturnType<typeof 读取>>;
export async function 监控接口(req: IncomingMessage, res: ServerResponse) {
	const 回复 = (status: number, data: unknown) =>
		res
			.writeHead(status, {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
			})
			.end(JSON.stringify(data));
	try {
		const url = new URL(req.url ?? "/", "http://localhost");
		if (req.method === "GET") {
			const data = 读取(url.searchParams.get("name"));
			return data ? 回复(200, data) : 回复(404, { error: "实验不存在" });
		}
		if (req.method !== "POST" || url.pathname !== "/directions")
			return 回复(405, { error: "不支持此操作" });
		// 唯一写入口。只收本机同源页面的提议，禁止携带状态、命令或调度参数。
		const { host, origin } = req.headers;
		if (
			!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
				req.socket.remoteAddress ?? "",
			) ||
			!host ||
			!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
			origin !== `http://${host}` ||
			req.headers["content-type"] !== "application/json"
		)
			return 回复(403, { error: "请从本机监控页提交" });
		req.setEncoding("utf8");
		let text = "";
		for await (const chunk of req) {
			text += chunk;
			if (text.length > 16384) return 回复(413, { error: "请求过长" });
		}
		let data: { experiment: string; title: string };
		try {
			data = JSON.parse(text);
		} catch {
			return 回复(400, { error: "请求格式错误" });
		}
		if (
			!data ||
			typeof data.experiment !== "string" ||
			!data.experiment.trim() ||
			typeof data.title !== "string" ||
			Object.keys(data).length !== 2
		)
			return 回复(400, { error: "请指定实验名称和提议内容" });
		if (!实验列表().some((x) => x.name === data.experiment))
			return 回复(404, { error: "实验不存在" });
		const db = 打开(data.experiment);
		try {
			return 回复(201, 提议(db, data.title, "human"));
		} catch (err) {
			return 回复(400, {
				error: err instanceof Error ? err.message : "无法记录提议",
			});
		} finally {
			db.close();
		}
	} catch {
		return 回复(503, { error: "暂时无法读取实验库" });
	}
}
