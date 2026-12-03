import { readFileSync } from "node:fs";
import { join } from "node:path";

const 小集合 = "aoeiu;/";
const 大集合 = "bpmfdtnlgkhjqxzcsrwyv";
const 键表 = `${小集合}${大集合},.`;
const 键盘 = ["qwertyuiop", "asdfghjkl;", "zxcvbnm,./"];

interface 数据 {
	version: 1;
	initials: string[];
	final_count: number;
	roots: Array<string | number | null>;
	entries: Array<[number, number, number, number, number | null, number]>;
}

function 索引(值: unknown, 长度: number): 值 is number {
	return typeof 值 === "number" && Number.isInteger(值) && 值 >= 0 && 值 < 长度;
}

function 键号(键: string) {
	return 键表.indexOf(键) + 1;
}

export function loadData(目录: string): 数据 {
	const data = JSON.parse(
		readFileSync(join(目录, "input.json"), "utf8"),
	) as 数据;
	if (
		data.version !== 1 ||
		!Array.isArray(data.initials) ||
		!data.initials.length ||
		!data.initials.every(
			(键) => typeof 键 === "string" && 键.length === 1 && 大集合.includes(键),
		) ||
		!Number.isSafeInteger(data.final_count) ||
		data.final_count < 1 ||
		!Array.isArray(data.roots) ||
		!data.roots.every(
			(根, i) =>
				根 === null ||
				索引(根, i) ||
				(typeof 根 === "string" && /^[12]$/.test(根)),
		) ||
		!Array.isArray(data.entries) ||
		!data.entries.length
	)
		throw Error("二拼输入结构无效");
	let 前频率 = Infinity;
	let 总频率 = 0;
	for (const 行 of data.entries) {
		if (!Array.isArray(行) || 行.length !== 6) throw Error("二拼条目格式无效");
		const [声母, 韵母, 声调, 首根, 末根, 频率] = 行;
		if (
			!索引(声母, data.initials.length) ||
			!索引(韵母, data.final_count) ||
			!索引(声调, 5) ||
			!索引(首根, data.roots.length) ||
			(末根 !== null && !索引(末根, data.roots.length)) ||
			!Number.isSafeInteger(频率) ||
			频率 < 0 ||
			频率 > 前频率
		)
			throw Error("二拼条目含非法索引或频率");
		前频率 = 频率;
		总频率 += 频率;
	}
	if (!Number.isSafeInteger(总频率) || 总频率 < 1)
		throw Error("二拼条目需要有效的总频率");
	return data;
}

// 沿用旧版音码与形码索引。简码分配和全码判重共用该索引。
function 码号(声: number, 韵: number, 首: number, 次: number, 末: number) {
	return 声 - 8 + (韵 - 1) * 21 + (首 + 次 * 7 + 末 * 49) * 630;
}

export function evaluateSolution(解路径: string, data: 数据) {
	try {
		const 解 = JSON.parse(readFileSync(解路径, "utf8"));
		const { finals: 韵母, tones: 声调, roots: 字根 } = 解 ?? {};
		if (
			!Array.isArray(韵母) ||
			韵母.length !== data.final_count ||
			!韵母.every((x) => 索引(x, 10)) ||
			!Array.isArray(声调) ||
			声调.length !== 5 ||
			!声调.every((x) => 索引(x, 3)) ||
			!Array.isArray(字根) ||
			字根.length !== data.roots.length
		)
			throw Error("二拼解的韵母、声调或字根数组无效");

		const 根码: Array<[number, number]> = [];
		for (const [i, 规则] of data.roots.entries()) {
			const 值: unknown = 字根[i];
			if (typeof 规则 === "number" || 规则 === null) {
				if (值 !== null) throw Error(`字根 ${i} 的关闭或归并关系是固定的`);
				根码.push(规则 === null ? [0, 0] : 根码[规则]);
			} else {
				if (
					typeof 值 !== "string" ||
					!值.length ||
					值.length > Number(规则) ||
					[...值].some((键) => !小集合.includes(键))
				)
					throw Error(`字根 ${i} 的键位无效`);
				根码.push([键号(值[0]), 值.length === 2 ? 键号(值[1]) : 0]);
			}
		}

		const 全码空间 = new Set<number>();
		let 选重数 = 0;
		let 选重频率 = 0;
		let 稳健重频 = 0;
		let 稳健总频 = 0;
		const 编码 = data.entries.map(
			([声母, 韵索引, 调索引, 首根, 末根, 频率], i) => {
				const 声 = 键号(data.initials[声母]);
				const 韵 = 键号(键盘[声调[调索引]][韵母[韵索引]]);
				const [首, 首次] = 根码[首根];
				const [末, 末次] = 末根 === null ? [0, 0] : 根码[末根];
				if (!首 || (末根 !== null && !末))
					throw Error(`条目 ${i} 使用了关闭的字根`);
				const 次 = 首次 || 末;
				const 尾 = 首次 ? 末 : 末次;
				const 编号 = 码号(声, 韵, 首, 次, 尾);
				const 稳健频 = Math.exp(-Math.min(i, 6000) / 2000);
				稳健总频 += 稳健频;
				if (全码空间.has(编号)) {
					选重数++;
					选重频率 += 频率;
					稳健重频 += 稳健频;
				}
				全码空间.add(编号);
				return { 声, 韵, 首, 全码长: 尾 ? 5 : 次 ? 4 : 3, 频率 };
			},
		);

		const 一简空间 = new Set<number>();
		let 总频率 = 0;
		let 总键数 = 0;
		for (const { 声, 韵, 首, 全码长, 频率 } of 编码) {
			let 码长 = 全码长;
			if (!一简空间.has(声)) {
				一简空间.add(声);
				码长 = 2; // 旧目标将一简也计作两键。
			} else {
				for (const [长度, 形] of [
					[2, 0],
					[3, 首],
				]) {
					const 编号 = 码号(声, 韵, 形, 0, 0);
					if (全码空间.has(编号)) continue;
					全码空间.add(编号);
					码长 = 长度;
					break;
				}
			}
			总键数 += 频率 * 码长;
			总频率 += 频率;
		}
		const 稳健选重率 = 稳健重频 / 稳健总频;
		const 简码码长 = 总键数 / 总频率;
		return {
			valid: true,
			objective: 稳健选重率 + 0.01 * 简码码长,
			metrics: {
				total_collisions: 选重数,
				collision_rate: 选重频率 / 总频率,
				robust_collision_rate: 稳健选重率,
				mean_code_length: 简码码长,
			},
		};
	} catch (错误) {
		return { valid: false, error: String(错误) };
	}
}
