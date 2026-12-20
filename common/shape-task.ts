import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { 生成笔画路径, 默认分类器 } from "hanzi-chai";
import { 准备飞花, 输出目录, 键域 } from "../feihua/preprocess.ts";
import type { 飞花输入 } from "../feihua/score.ts";
import { 比较笔画顺序 } from "./glyphs.ts";
import { 批注, 斜线段 } from "./shape-codex.ts";

function 读取形托答复(正文: string) {
	const 答复 = new Map<string, [string, string]>();
	for (const 行 of 正文.trimEnd().split(/\r?\n/)) {
		const [id, 键, 理由, ...多余] = 行.split("\t");
		if (答复.has(id) || 多余.length || !理由?.trim() || !键)
			throw Error(`答复格式错误：${行}`);
		答复.set(id, [键, 理由]);
	}
	return 答复;
}

const { values } = parseArgs({
	options: {
		"required-small": { type: "boolean" },
		small: { type: "boolean" },
		remaining: { type: "boolean" },
		"batch-size": { type: "string" },
		count: { type: "string" },
		out: { type: "string" },
		review: { type: "boolean" },
		codex: { type: "boolean" },
		jobs: { type: "string" },
		ids: { type: "string" },
	},
});
const 目录 = resolve(
	values.out ?? join(输出目录, "shape", values.remaining ? "remaining" : ""),
);
const 读 = (名: string) => readFileSync(join(目录, 名), "utf8");
const 写 = (名: string, 正文: string) => writeFileSync(join(目录, 名), 正文);
type 任务 = {
	id: string;
	候选键: string;
	落键: string;
	笔顺: string;
	路径: string[];
};
function 图形(项: 任务) {
	return `<svg viewBox="-5 -5 110 110" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">${项.路径.map((d) => `<path d="${d}"/>`).join("")}</svg>`;
}
function 生成() {
	const 输入: 飞花输入 = JSON.parse(
		readFileSync(join(输出目录, "input.json"), "utf8"),
	);
	const 结果 = 准备飞花(
		new Map(输入.chars.map((c) => [c.char, c.frequency])),
		false,
	);
	if (!isDeepStrictEqual(输入, 结果.输入))
		throw Error("请先运行 bun run feihua --cli 更新冻结输入");
	const 旧答复 = join(输出目录, "shape", "answers.tsv");
	const 已看 =
		values.remaining && existsSync(旧答复)
			? 读取形托答复(readFileSync(旧答复, "utf8"))
			: new Map();
	const 全部 = 输入.roots
		.flatMap((根) => {
			if (根.domain === "same_stroke") return [];
			const 小 = 根.domain === "small";
			if (values.remaining && (小 || 已看.has(根.id))) return [];
			if ((values.small || values["required-small"]) && !小) return [];
			if (values["required-small"] && 根.optional) return [];
			if (根.fixed_key || 根.shape_keys?.length) return [];
			const 笔画 = 结果.取字根笔画(Number.parseInt(根.id, 16));
			return [
				{
					id: 根.id,
					候选键: 小 ? 键域.小集合 : 键域.全集合,
					落键:
						根.domain === "complement"
							? 键域.补集合
							: 小
								? 键域.小集合
								: 键域.全集合,
					笔画名称: 笔画.map((p) => p.feature),
					路径: 生成笔画路径(笔画),
				},
			];
		})
		.sort(比较笔画顺序);
	if (values.remaining && !全部.length) {
		console.log("全集合、补集合没有未标注的字根");
		return;
	}
	const 数 = Number(values.count ?? 全部.length);
	if (!Number.isSafeInteger(数) || 数 < 1 || 数 > 全部.length)
		throw Error(`数量应在 1 至 ${全部.length} 之间`);
	// 复跑先保留仍合格的旧样本，再从余下的笔顺序列等距补足。
	const 旧号 = new Set<string>();
	if (existsSync(join(目录, "tasks.json"))) {
		const 原任务: 任务[] = JSON.parse(读("tasks.json"));
		for (const 项 of 原任务) 旧号.add(项.id);
	}
	const 保留 = 全部.filter((r) => 旧号.has(r.id)).slice(0, 数);
	const 余下 = 全部.filter((r) => !旧号.has(r.id));
	const 补数 = 数 - 保留.length;
	const 补入 = Array.from(
		{ length: 补数 },
		(_, i) => 余下[Math.floor((i * 余下.length) / 补数)],
	);
	const 列表: 任务[] = [...保留, ...补入]
		.sort(比较笔画顺序)
		.map(({ id, 候选键, 落键, 笔画名称, 路径 }) => {
			return {
				id,
				候选键,
				落键,
				笔顺: 笔画名称.map((n) => 默认分类器[n]).join(""),
				路径,
			};
		});
	mkdirSync(目录, { recursive: true });
	写("tasks.json", JSON.stringify(列表, null, 2));
	const 单根目录 = join(目录, "roots");
	mkdirSync(单根目录, { recursive: true });
	const 导出: string[] = [];
	for (const 项 of 列表) {
		const 图 = 图形(项)
			.replace(
				"<svg ",
				'<svg xmlns="http://www.w3.org/2000/svg" width="330" height="330" color="#172827" ',
			)
			.replace(
				"><path",
				'><rect x="-5" y="-5" width="110" height="110" fill="white" stroke="none"/><path',
			);
		写(`roots/${项.id}.svg`, 图);
		导出.push(
			`file-open:${项.id}.svg;export-filename:${项.id}.png;export-do;file-close`,
		);
		写(
			`roots/${项.id}.json`,
			JSON.stringify({
				id: 项.id,
				候选键: 项.候选键,
				路径: 项.路径,
				斜线段: 斜线段(项.路径),
			}),
		);
	}
	execFileSync("inkscape", ["--shell"], {
		cwd: 单根目录,
		input: `${导出.join("\n")}\nquit\n`,
		maxBuffer: 16 * 1024 * 1024,
		env: { ...process.env, GDK_BACKEND: "none" },
	});
	for (const { id } of 列表)
		if (!existsSync(join(单根目录, `${id}.png`)))
			throw Error(`未生成 ${id}.png`);
	写(
		"TASK.md",
		`共 ${数} 项。运行 bun common/shape-task.ts --codex --out "${目录}"。每组只用 gpt-6.2-sol 的独立临时会话，按图像顺序传入对应单根 JSON，不给总表、旧答案或历史对话。不得使用本机模型。\n`,
	);
	console.log(目录, 数);
}

function 核查() {
	const 列表: 任务[] = JSON.parse(读("tasks.json"));
	const 输入: 飞花输入 = JSON.parse(
		readFileSync(join(输出目录, "input.json"), "utf8"),
	);
	const 根表 = new Map(输入.roots.map((r) => [r.id, r]));
	const 答复 = 读取形托答复(读("answers.tsv"));
	if (答复.size !== 列表.length) throw Error("答复数量与任务不一致");
	let 命中 = 0;
	for (const 项 of 列表) {
		const 根 = 根表.get(项.id);
		if (!根) throw Error(`字根 ${项.id} 已移出决策空间，请重新生成任务`);
		const 答 = 答复.get(项.id);
		if (!答) throw Error(`缺少 ${项.id}`);
		const [键] = 答;
		if (键.includes("/") && !斜线段(项.路径).length)
			throw Error(`斜线不符合原图条件：${项.id}`);
		if (
			!键 ||
			(键 !== "-" &&
				[...项.候选键].filter((k) => 键.includes(k)).join("") !== 键)
		)
			throw Error(`键越界、重复或顺序错误：${项.id}`);
		if (键 !== "-") 命中++;
	}
	console.log("已核查", 列表.length, "有候选", 命中);
}
if ((values.ids || values.jobs || values["batch-size"]) && !values.codex)
	throw Error("--ids、--jobs、--batch-size 仅用于 --codex");
if (
	values.codex &&
	(values.review ||
		values.remaining ||
		values.small ||
		values["required-small"] ||
		values.count)
)
	throw Error("请先独立生成任务，再用 --codex 标注");
if (values.codex) {
	const 任务: 任务[] = JSON.parse(读("tasks.json"));
	const ids = values.ids?.split(",");
	const 列表 = ids
		? ids.map((id) => {
				const 项 = 任务.find((x) => x.id === id);
				if (!项) throw Error(id);
				return 项;
			})
		: 任务;
	const 结果 = await 批注(
		目录,
		列表,
		Number(values.jobs ?? 4),
		Number(values["batch-size"] ?? 1),
	);
	if (!ids) {
		写("answers.tsv", 结果);
		核查();
	}
} else if (values.review) 核查();
else 生成();
