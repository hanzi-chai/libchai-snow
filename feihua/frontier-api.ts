import { execFile } from "node:child_process";
import {
	createReadStream,
	existsSync,
	globSync,
	readFileSync,
	statSync,
} from "node:fs";
import type { ServerResponse } from "node:http";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { type 分配点, type 扩展结果, 默认最大权重 } from "./expand-frontier";

const 演化目录 = resolve(import.meta.dirname, "../output/evolve");
function 最新运行() {
	const 池 = globSync("*/results/feihua/*/solutions/pool.json", {
		cwd: 演化目录,
	})
		.map((path) => ({ path, time: statSync(join(演化目录, path)).mtimeMs }))
		.sort((a, b) => b.time - a.time)[0];
	if (!池) return;
	const [批次, , , 名称] = 池.path.split("/");
	const 文件 = join(演化目录, 池.path);
	const 运行 = dirname(dirname(文件));
	const 输入 = join(演化目录, 批次, "libchai-snow/feihua/output/input.json");
	const 目录 = join(运行, "expanded-frontier");
	const 前沿 = join(目录, "frontier.json");
	return {
		批次,
		名称,
		运行,
		输入,
		目录,
		前沿,
		文件,
		版本: `${池.path}@${池.time}`,
		时间: 池.time,
	};
}

export type 图点 = 分配点 & { 布局: string; codes?: string };
export type 前沿数据 = {
	批次: string;
	名称: string;
	版本: string;
	运行中: boolean;
	原始: 图点[];
	扩展: 图点[];
	分配: Record<string, 分配点[]>;
	复算数: number;
};
function 读取记录(轮: NonNullable<ReturnType<typeof 最新运行>>) {
	const { 文件, 输入, 前沿 } = 轮;
	const 池: { frontier: (分配点 & { filePath: string })[] } = JSON.parse(
		readFileSync(文件, "utf8"),
	);
	const 原始: 图点[] = 池.frontier.map(({ filePath, objectives, metrics }) => ({
		布局: basename(filePath),
		objectives,
		metrics,
		weight: 0,
		interval: [0, 0],
		rho: null,
	}));
	const 结果: 扩展结果 | undefined =
		existsSync(前沿) && statSync(前沿).mtimeMs >= 轮.时间
			? JSON.parse(readFileSync(前沿, "utf8"))
			: undefined;
	const 可用 =
		结果?.samples &&
		结果.rhos.length === 1 &&
		结果.rhos[0] === 3 &&
		结果.maxLambda === 默认最大权重 &&
		结果.input === 输入 &&
		结果.layouts === 原始.length;
	return { 原始, 结果: 可用 ? 结果 : undefined };
}

export type 前沿选择 = Pick<图点, "布局" | "weight"> & { 版本: string };

export function 读取前沿点({ 版本, 布局, weight }: 前沿选择) {
	const 轮 = 最新运行();
	if (!轮 || 轮.版本 !== 版本)
		throw Error("求解记录已更新，请刷新后重新选点。");
	const { 原始, 结果 } = 读取记录(轮);
	const 原解 = 原始.find((p) => p.布局 === 布局);
	if (!原解) throw Error("所选布局不在本轮前沿上。");
	const 点 =
		weight === 0 ? 原解 : 结果?.samples[布局]?.find((p) => p.weight === weight);
	if (!点) throw Error("所选分配已失效，请刷新后重新选点。");
	return { 输入: 轮.输入, 路径: join(dirname(轮.文件), 原解.布局), 点 };
}

let 运行中 = false;
export async function 前沿接口(
	响应: ServerResponse,
	路径: string,
	版本?: string,
) {
	const 轮 = 最新运行();
	if (!轮) return 响应.writeHead(204).end();
	const { 批次, 名称, 目录, 输入 } = 轮;
	if (版本 !== undefined) {
		if (运行中) return 响应.writeHead(409).end("正在扩展，请稍后刷新。");
		if (版本 !== 轮.版本)
			return 响应.writeHead(409).end("求解记录已更新，请刷新后重试。");
		if (!existsSync(输入)) throw Error("缺少本轮冻结输入，无法扩展。");
		运行中 = true;
		try {
			await promisify(execFile)(process.execPath, [
				join(import.meta.dirname, "expand-frontier.ts"),
				轮.运行,
				"--input",
				输入,
				"--rhos",
				"3",
			]);
		} finally {
			运行中 = false;
		}
		if (最新运行()?.版本 !== 版本)
			throw Error("求解记录已更新，请刷新后重试。");
	}
	const { 原始, 结果 } = 读取记录(轮);
	if (路径 !== "/frontier") {
		const 名 = 路径.slice("/frontier/".length);
		if (
			!结果 ||
			!(
				名 === "frontier.json" ||
				(/^codes-\d+\.tsv$/.test(名) &&
					结果.frontier.some((x) => x.codes === 名))
			) ||
			!existsSync(join(目录, 名))
		)
			return 响应.writeHead(404).end();
		响应.writeHead(200, {
			"Content-Type": "application/octet-stream",
			"Content-Disposition": `attachment; filename="${名}"`,
		});
		return createReadStream(join(目录, 名)).pipe(响应);
	}
	const 数据: 前沿数据 = {
		批次,
		名称,
		版本: 轮.版本,
		运行中,
		原始,
		扩展: 结果
			? 结果.frontier.map(
					({ source, weight, interval, rho, objectives, metrics, codes }) => ({
						布局: basename(source),
						weight,
						interval,
						rho,
						objectives,
						metrics,
						codes,
					}),
				)
			: [],
		分配: 结果?.samples ?? {},
		复算数: 结果?.evaluated ?? 0,
	};
	return 响应
		.writeHead(200, { "Content-Type": "application/json" })
		.end(JSON.stringify(数据));
}
