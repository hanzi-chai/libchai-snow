import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

type 映射 = Record<string, string>;
type 数据 = { dynamic: string[]; fixed: 映射; chars: 映射 };

function 读表(目录: string): 数据 {
	const 行 = (名: string) =>
		readFileSync(join(目录, `${名}.txt`), "utf8")
			.split(/\r?\n/)
			.filter(Boolean);
	function 表(名: string, 列数: number) {
		const 表: 映射 = Object.create(null);
		for (const 行文 of 行(名)) {
			const 列 = 行文.split("\t");
			const [字, 值, 长度] = 列;
			if (
				列.length !== 列数 ||
				Object.hasOwn(表, 字) ||
				(列数 === 3 && Number(长度) !== [...值].length)
			)
				throw Error(`${名}行无效或重复：${行文}`);
			表[字] = 值;
		}
		return 表;
	}
	return {
		dynamic: 行("动态字根"),
		fixed: 表("固定字根", 2),
		chars: 表("拆分表", 3),
	};
}

function 是键(x: unknown) {
	return typeof x === "string" && /^[a-z]$/.test(x);
}

export function loadData(目录 = import.meta.dirname): 数据 {
	const 文件 = join(目录, "input.json");
	if (existsSync(文件)) return 读取输入(文件);
	if (existsSync(join(目录, "动态字根.txt"))) return 校验(读表(目录));
	return 读取输入(join(目录, "output/input.json"));
}

function 读取输入(文件: string): 数据 {
	return 校验(JSON.parse(readFileSync(文件, "utf8")));
}

function 校验(数据: 数据) {
	const { dynamic, fixed, chars } = 数据;
	const 字根 = new Set(dynamic);
	if (
		!Array.isArray(dynamic) ||
		!dynamic.length ||
		字根.size !== dynamic.length
	)
		throw Error("动态字根表无效或重复");
	for (const [根, 键] of Object.entries(fixed)) {
		if (字根.has(根) || !是键(键)) throw Error(`固定字根冲突或键位无效：${根}`);
		字根.add(根);
	}
	if (!Object.keys(chars).length) throw Error("拆分表为空");
	for (const [字, 序列] of Object.entries(chars)) {
		const 根 = [...序列];
		if (![2, 3].includes(根.length) || 根.some((r) => !字根.has(r)))
			throw Error(`拆分无效：${字}`);
	}
	return 数据;
}

export function score(解: unknown, { dynamic, fixed, chars }: 数据) {
	if (
		!解 ||
		typeof 解 !== "object" ||
		Array.isArray(解) ||
		Object.keys(解).length !== dynamic.length
	)
		return { valid: false, error: "解必须恰好包含全部动态字根" };
	const 动态 = 解 as 映射;
	for (const 根 of dynamic)
		if (!Object.hasOwn(动态, 根) || !是键(动态[根]))
			return { valid: false, error: `动态字根缺失或键位无效：${根}` };
	const 键位 = { ...动态, ...fixed };
	const 拆分 = Object.values(chars);
	const 编码 = new Set<string>();
	for (const 序列 of 拆分) 编码.add([...序列].map((根) => 键位[根]).join(""));
	return {
		valid: true,
		objectives: { total_collisions: 拆分.length - 编码.size },
	};
}

let 默认数据: 数据 | undefined;
export default function evaluate(解: unknown) {
	默认数据 ??= process.env.SNOW_INPUT
		? 读取输入(process.env.SNOW_INPUT)
		: loadData();
	return score(解, 默认数据);
}

if (import.meta.main) {
	try {
		const 结果 = evaluate(
			JSON.parse(readFileSync(process.argv[2] ?? 0, "utf8")),
		);
		console.log(JSON.stringify(结果));
		if (!结果.valid) process.exitCode = 1;
	} catch (错误) {
		console.log(JSON.stringify({ valid: false, error: String(错误) }));
		process.exitCode = 1;
	}
}
