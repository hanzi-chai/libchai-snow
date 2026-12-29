import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type 分数, 评分器 } from "./experiment.ts";
import { 实验目录, type 库, 当前实验, 时长, 输出, 问题目录 } from "./store.ts";

export async function 对照命令(db: 库, args: string[]) {
	const i = args.indexOf("--");
	const { values: v, positionals } = parseArgs({
		args: i < 0 ? args : args.slice(0, i),
		allowPositionals: true,
		options: {
			solver: { type: "string" },
			solutions: { type: "string" },
			details: { type: "boolean" },
			tolerance: { type: "string" },
			time: { type: "string" },
		},
	});
	const cmd = i < 0 ? [v.solver] : args.slice(i + 1);
	if (!cmd[0])
		throw Error("用法：verify [文件或目录...] [--details] -- COMMAND ...");
	const tol = Number(v.tolerance ?? "1e-9");
	if (!Number.isFinite(tol) || tol < 0) throw Error("误差须为非负数");
	const e = 当前实验(db),
		dir = 问题目录(e),
		input = join(dir, "output/input.json");
	const score = await 评分器(e);
	const details = !!v.details;
	if (details && e.scheme !== "feihua") throw Error("逐条编码对照只适用于飞花");
	const data = details ? JSON.parse(readFileSync(input, "utf8")) : undefined;
	const labels: string[] =
		data?.chars.flatMap((c: { char: string; initials: string[] }) =>
			c.initials.map((a) => `${c.char}·${a}`),
		) ?? [];
	const files = [...positionals, ...(v.solutions ? [v.solutions] : [])].flatMap(
		(f) =>
			statSync(f).isDirectory()
				? readdirSync(f)
						.filter((n) => n.endsWith(".json"))
						.sort()
						.map((n) => join(f, n))
				: [f],
	);
	const samples = files.length
		? files.map((f) => ({ name: f, read: () => readFileSync(f, "utf8") }))
		: db
				.prepare("SELECT id FROM solutions ORDER BY id")
				.all()
				.map(({ id }) => ({
					name: `#${id}`,
					read: () =>
						String(
							db.prepare("SELECT body FROM solutions WHERE id=?").get(id)?.body,
						),
				}));
	if (!samples.length) throw Error("未找到对照解");
	const timeout = 时长(v.time ?? "30s");
	const env = { ...process.env };
	if (env.SNOW_EXPERIMENT !== e.name) {
		delete env.SNOW_JOB;
		delete env.SNOW_LINEAGE;
		delete env.SNOW_DIRECTION;
		delete env.SNOW_WORK;
		delete env.SNOW_AFTER;
		delete env.SNOW_INDEX;
	}
	let failed = 0;
	for (const { name, read } of samples) {
		try {
			const body = read(),
				a = score(JSON.parse(body), details);
			const p = spawnSync(cmd[0], cmd.slice(1) as string[], {
				input: body,
				encoding: "utf8",
				maxBuffer: 16 * 2 ** 20,
				timeout,
				killSignal: "SIGKILL",
				env: {
					...env,
					SNOW_EXPERIMENT: e.name,
					SNOW_EXPERIMENT_DIR: 实验目录(e.name),
					SNOW_INPUT: input,
					SNOW_PROBLEM: dir,
					SNOW_DETAILS: details ? "1" : "0",
				},
			});
			if (p.error) throw p.error;
			if (p.status !== 0 && (p.status !== 1 || !p.stdout))
				throw Error(p.stderr || `退出码 ${p.status}`);
			const b: 分数 = JSON.parse(p.stdout);
			const mismatch = (key: string, want: unknown, got: unknown) => {
				throw Error(
					`${key} 预期 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`,
				);
			};
			if (a.valid !== b.valid) mismatch("valid", a.valid, b.valid);
			if (a.valid || a.metrics) {
				if (details) {
					if (a.codes?.length !== b.codes?.length)
						mismatch("codes.length", a.codes?.length, b.codes?.length);
					for (const [j, x] of (a.codes ?? []).entries()) {
						const y = b.codes?.[j];
						if (x.full !== y?.full || x.short !== y.short)
							mismatch(`codes[${j}] ${labels[j]}`, x, y);
					}
					if (a.word_codes?.length !== b.word_codes?.length)
						mismatch(
							"word_codes.length",
							a.word_codes?.length,
							b.word_codes?.length,
						);
					for (const [j, x] of (a.word_codes ?? []).entries())
						if (x !== b.word_codes?.[j])
							mismatch(
								`word_codes[${j}] ${data.words[j].word}`,
								x,
								b.word_codes?.[j],
							);
				}
				for (const [k, x] of Object.entries(a.objectives ?? {})) {
					const y = b.objectives?.[k];
					if (
						typeof y !== "number" ||
						!Number.isFinite(y) ||
						Math.abs(x - y) > tol
					)
						mismatch(k, x, y);
				}
				for (const k of [
					"small_memory_cost",
					"complement_memory_cost",
					"total_roots",
					"lse",
				]) {
					const x = a.metrics?.[k],
						y = b.metrics?.[k];
					if (
						typeof x === "number" &&
						(typeof y !== "number" ||
							!Number.isFinite(y) ||
							Math.abs(x - y) > (k === "lse" ? tol : 0))
					)
						mismatch(k, x, y);
				}
			}
		} catch (err) {
			failed++;
			输出({ name, error: String(err) });
		}
	}
	输出({ total: samples.length, failed });
	if (failed) process.exitCode = 1;
}
