import {
	mkdirSync,
	readFileSync,
	renameSync,
	rmdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
	type 基本部件数据,
	type 字形,
	是部件,
	格式化字形ID,
	type 部件,
	默认数据目录,
} from "hanzi-chai";
import { load } from "js-yaml";

const 登记文件 = new URL("./extra.yaml", import.meta.url);
const 登记头 = "# 飞花额外字根。笔画按飞花分析所用的部件笔序从 1 起算。\n";
const 自定义起点 = 0xf0000;
const 组容量 = 0x200;
const 组起点 = (笔数: number) => 自定义起点 + (笔数 - 2) * 组容量;

export function 读取额外字根(
	取字形: (id: number) => 字形 | undefined,
	笔形签名: (件: 部件, 笔画: number[]) => string,
) {
	const 原文 = readFileSync(登记文件, "utf8");
	const 条目 = load(原文) ?? {};
	if (typeof 条目 !== "object" || Array.isArray(条目))
		throw Error("extra.yaml 须以五位字形 ID 为键登记字根");
	const 原字库: { id: number }[] = JSON.parse(
		readFileSync(join(默认数据目录, "glyphs.json"), "utf8"),
	);
	const 正式字形 = new Set(原字库.map(({ id }) => id));
	const 字形表 = new Map<number, 基本部件数据>();
	const 签名表 = new Map<string, number>();
	const 下个序号 = new Map<number, number>();
	const 新增行: string[] = [];

	function 登记(id: number, 件: 部件, 索引: number[], 签名: string) {
		字形表.set(id, {
			id,
			type: "component",
			operator: undefined,
			references: undefined,
			strokes: 索引.map((i) => 件.矢量图形[i]),
		});
		签名表.set(签名, id);
	}
	for (const [名称, 条] of Object.entries(条目) as [string, unknown][]) {
		if (!/^f[0-9a-f]{4}$/.test(名称))
			throw Error(`extra.yaml 编号无效：${名称}`);
		const id = Number.parseInt(名称, 16);
		if (正式字形.has(id) || 取字形(id))
			throw Error(`extra.yaml 编号已被字库使用：${名称}`);
		if (
			!条 ||
			typeof 条 !== "object" ||
			!("部件" in 条) ||
			typeof 条.部件 !== "string" ||
			!/^[0-9a-f]{5}$/.test(条.部件) ||
			!("笔画" in 条) ||
			!Array.isArray(条.笔画) ||
			条.笔画.length < 2
		)
			throw Error(`extra.yaml 字根登记无效：${名称}`);
		const 宿主 = Number.parseInt(条.部件, 16);
		const 件 = 正式字形.has(宿主) ? 取字形(宿主) : undefined;
		if (!件 || !是部件(件))
			throw Error(
				`extra.yaml ${名称} 的宿主须是共享字库中供飞花分析的部件：${条.部件}`,
			);
		const 笔画: unknown[] = 条.笔画;
		const 索引 = 笔画.map((笔, i) => {
			const 前 = i === 0 ? 0 : 笔画[i - 1];
			if (
				typeof 笔 !== "number" ||
				!Number.isInteger(笔) ||
				笔 < 1 ||
				笔 > 件.笔画数() ||
				typeof 前 !== "number" ||
				笔 <= 前
			)
				throw Error(`extra.yaml ${名称} 的笔画须在宿主笔序内严格递增`);
			return 笔 - 1;
		});
		const 笔数 = 索引.length;
		const 序号 = id - 组起点(笔数);
		if (序号 < 0 || 序号 >= 组容量)
			throw Error(`extra.yaml 编号笔数不符：${名称}`);
		const 签名 = 笔形签名(件, 索引);
		const 已有 = 签名表.get(签名);
		if (已有 !== undefined)
			throw Error(
				`extra.yaml 同一笔形登记了两个编号：${格式化字形ID(已有)}、${名称}`,
			);
		登记(id, 件, 索引, 签名);
		下个序号.set(笔数, Math.max(下个序号.get(笔数) ?? 0, 序号 + 1));
	}

	function 分配(件: 部件, 索引: number[], 签名: string) {
		const 笔数 = 索引.length;
		const 起点 = 组起点(笔数);
		for (let 序号 = 下个序号.get(笔数) ?? 0; 序号 < 组容量; 序号++) {
			const id = 起点 + 序号;
			if (id > 0xfffff) break;
			if (正式字形.has(id) || 取字形(id)) continue;
			下个序号.set(笔数, 序号 + 1);
			登记(id, 件, 索引, 签名);
			const 笔画 = 索引.map((i) => i + 1).join(", ");
			新增行.push(
				`"${格式化字形ID(id)}": { 部件: "${格式化字形ID(件.id)}", 笔画: [${笔画}] }`,
			);
			return id;
		}
		throw Error(`extra.yaml ${笔数} 笔字根的编号用尽`);
	}

	function 保存() {
		if (!新增行.length) return;
		const 锁 = new URL("./extra.yaml.lock", import.meta.url);
		const 临时 = new URL(`./extra.yaml.${process.pid}.tmp`, import.meta.url);
		mkdirSync(锁);
		try {
			if (readFileSync(登记文件, "utf8") !== 原文)
				throw Error("extra.yaml 在预处理期间已更新，请重跑预处理");
			const 表头 = Object.keys(条目).length ? `${原文.trimEnd()}\n` : 登记头;
			writeFileSync(临时, `${表头}${新增行.join("\n")}\n`, { flag: "wx" });
			renameSync(临时, 登记文件);
			console.log(`extra.yaml 新登记 ${新增行.length} 个字根`);
		} finally {
			rmSync(临时, { force: true });
			rmdirSync(锁);
		}
	}
	return { 正式字形, 字形表, 签名表, 分配, 保存 };
}
