import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
	createReadStream,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseEnv, promisify } from "node:util";
import {
	合并分类器,
	合并拼写运算,
	type 基本字形数据,
	type 基本部件数据,
	type 字库,
	type 字形,
	字形库,
	应用拼写运算,
	type 数据配置,
	是部件,
	校验字库整数,
	格式化字形ID,
	type 模式,
	生成笔画路径,
	type 矢量图形数据,
	type 笔画名称,
	规划新增字形ID,
	部件,
	默认分类器,
	默认数据目录,
} from "hanzi-chai";
import { dump } from "js-yaml";
import {
	定位笔画,
	比较笔画顺序,
	确保存在,
	type 笔画节点 as 节点,
	转义XML,
} from "../../common/glyphs.ts";
import {
	修改归并记录,
	修改形托记录,
	type 单元,
	归并原因,
	归并文件,
	形托文件,
} from "../../common/rules.ts";
import {
	type 余部拆分,
	保存产物,
	保存输入,
	共享字形,
	共享数据,
	type 冻结分部,
	准备导出,
	准备飞花,
	创建缓存,
	初始化飞花,
	判定余部拆分,
	判定正根位置,
	剪枝拆分,
	取码结构,
	合法拆分,
	同笔键,
	固定键域字根,
	type 字输入,
	type 导出数据,
	type 扩展正根,
	扩展规则文件,
	按展开笔画取部件,
	type 根,
	根名,
	正根规则,
	独立正根,
	生成码表和字根表,
	生成码表行,
	穷举候选,
	笔名键,
	笔形签名,
	type 读取扩展规则,
	读取配置,
	转换SVG,
	输出目录,
	type 部件输入,
	type 配置原文,
	键域,
	飞花退化笔名,
} from "../../feihua/index.ts";
import {
	type FeihuaData,
	loadData,
	score,
	准备编码,
	取声母比例,
	均衡一级简码码长,
	按首键分组,
	汇总评分,
	type 简码规则,
	统计词,
	计算指标,
	计算最优简码,
	计算首键最优简码,
	让全码,
	键表,
	type 飞花输入,
} from "../../feihua/score.ts";

// 开发服务接口和配置写回
export type 后处理请求 =
	| { 前沿: 前沿选择; 解?: never; 名称?: never }
	| { 解?: unknown; 名称?: string; 前沿?: never };

const 导出文件 = {
	"config.yaml": "方案配置",
	"code.txt": "码表",
	"short-code.txt": "简码",
	"splits.json": "拆分",
	"分析.json": "指标 JSON",
	"feihua-beta.json": "小鱼数据",
	"root-chart.svg": "字根图 SVG",
	"root-chart.png": "字根图 PNG",
	"root-chart.pdf": "字根图 PDF",
	"component-splits.pdf": "拆分 PDF",
	"report.json": "报告数据",
};
export async function 创建飞花接口() {
	const 初始化 = await 初始化飞花();
	let 缓存 = 初始化.缓存;
	function 生成(原文: 配置原文, 预演缓存 = 缓存) {
		return 准备飞花(初始化.字频, {
			缓存: 预演缓存,
			原文,
		});
	}
	let 当前 = 读取配置();
	function 重建(原文: 配置原文, 更新 = { ...原文 }) {
		const 结果 = 组装核查数据(生成(更新), 更新);
		保存修改(结果.输入, 原文, 更新);
		当前 = 更新;
		return 结果;
	}
	let 结果 = 重建(当前);
	let 收录中 = false;

	const 后处理 = 创建后处理接口(输出目录);

	return async (请求: IncomingMessage, 响应: ServerResponse) => {
		const 路径 = 请求.url?.split("?")[0] ?? "";
		const { host, origin } = 请求.headers;
		响应.setHeader("Cache-Control", "no-store");
		if (
			!host ||
			!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
			(请求.method === "POST" &&
				(origin !== `http://${host}` ||
					请求.headers["content-type"] !== "application/json"))
		)
			return 响应.writeHead(403).end();
		try {
			if (
				请求.method === "GET" &&
				(路径 === "/data" || 路径 === "/config" || 路径 === "/fusion")
			) {
				const 原文 = 读取配置();
				if (!isDeepStrictEqual(原文, 当前)) 结果 = 重建(原文);
				const 数据 =
					路径 === "/fusion"
						? { 版本: 配置版本(当前), 候选: 结果.融合候选列表() }
						: 路径 === "/config"
							? 结果.配置数据()
							: 结果.核查数据;
				return 响应
					.writeHead(200, { "Content-Type": "application/json" })
					.end(JSON.stringify(数据));
			}
			if (
				请求.method === "GET" &&
				(路径 === "/frontier" || 路径.startsWith("/frontier/"))
			)
				return await 前沿接口(响应, 路径);
			if (请求.method === "GET" && 路径.startsWith("/exports/"))
				return 后处理.下载(路径.slice(9), 响应);
			if (
				请求.method !== "POST" ||
				(路径 !== "/save" && 路径 !== "/postprocess" && 路径 !== "/frontier")
			)
				return 响应.writeHead(404).end();
			let 正文 = "";
			请求.setEncoding("utf8");
			for await (const 块 of 请求) {
				正文 += 块;
				if (正文.length > (路径 === "/postprocess" ? 2_000_000 : 65536))
					return 响应.writeHead(413).end();
			}
			const 操作 = JSON.parse(正文);
			if (路径 === "/frontier")
				return await 前沿接口(响应, 路径, 操作.版本 ?? "");
			const { 版本, id, 禁用, 归并, 形托, 添加, 取法 } = 操作;
			if (后处理.运行中)
				return 响应.writeHead(409).end("正在生成报告，请稍后重试。");
			if (收录中) return 响应.writeHead(409).end("正在收录字根，请稍后重试。");
			if (版本 !== 配置版本(当前) || !isDeepStrictEqual(读取配置(), 当前))
				return 响应.writeHead(409).end("配置已变更，请刷新核查页后重试。");
			if (路径 === "/postprocess") {
				await 后处理.生成(操作);
				return 响应.writeHead(204).end();
			}
			const 更新 = { ...当前 };
			let 序号 = id;
			if (typeof 添加 === "string") {
				const 项 = 结果.未收录表.get(添加);
				if (!项) throw Error("无效或已收录的字根候选");
				const 笔画 = 项.笔画.map((i) => 项.件.矢量图形[i]);
				收录中 = true;
				try {
					let 预演编号: number | undefined;
					let 预演缓存: ReturnType<typeof 创建缓存> | undefined;
					const 部件数据 = await 收录字根(
						笔画,
						(形) =>
							笔形签名(
								new 部件(形),
								形.strokes.map((_, i) => i),
							) === 添加,
						(形) => {
							if (共享字形.has(形.id))
								throw Error("本地已存在该编号，请检查字库及方案覆盖。");
							预演编号 = 形.id;
							预演缓存 = 创建缓存([...共享数据, 形]);
							const 预演 = 生成(当前, 预演缓存);
							if (!预演.认同.has(添加)) throw Error("候选未能匹配新部件");
							if (!isDeepStrictEqual(读取配置(), 更新))
								throw Error("配置已变更，请刷新重试。");
						},
					);
					序号 = 格式化字形ID(部件数据.id);
					共享数据.push(部件数据);
					共享字形.set(部件数据.id, 部件数据);
					缓存 = 预演编号 === 部件数据.id && 预演缓存 ? 预演缓存 : 创建缓存();
					try {
						结果 = 重建(读取配置());
					} catch (错误) {
						throw Error(
							`字根 ${序号} 已同步，报告重建失败，请重启服务：${错误}`,
						);
					}
					return 响应
						.writeHead(200, { "Content-Type": "application/json" })
						.end(JSON.stringify(序号));
				} finally {
					收录中 = false;
				}
			} else if (操作.候选根 !== undefined) {
				const { 候选根 } = 操作;
				const 项 = 结果.核查数据.字根.find(
					(根) => 根.名称 === `字形-${候选根}`,
				);
				if (
					typeof 候选根 !== "string" ||
					!项?.备选 ||
					typeof 禁用 !== "boolean" ||
					!!项.禁用 === 禁用
				)
					throw Error("只能禁用或恢复动态候选字根");
				const 禁用候选 = new Set(结果.扩展规则.禁用候选);
				if (禁用) 禁用候选.add(候选根);
				else 禁用候选.delete(候选根);
				更新.扩展规则 = 序列化扩展规则({ ...结果.扩展规则, 禁用候选 });
				序号 = 候选根;
			} else if (操作.末首 !== undefined) {
				const { 末首, 启用 } = 操作;
				const 项 = 结果.可用末首.get(末首)?.规则;
				if (
					!项 ||
					typeof 启用 !== "boolean" ||
					结果.扩展规则.启用末首.has(末首) === 启用
				)
					throw Error("无效的末首取法或启用状态");
				const 列表 = new Map(结果.扩展规则.启用末首);
				if (启用) 列表.set(末首, 项);
				else 列表.delete(末首);
				更新.扩展规则 = 序列化扩展规则({ ...结果.扩展规则, 启用末首: 列表 });
				序号 = 项.id;
			} else if (取法 !== undefined) {
				const 项 = 结果.核查取法.get(取法);
				if (!项 || typeof 禁用 !== "boolean" || 项.禁用 === 禁用)
					throw Error("无效的正根取法或禁用状态");
				const 列表 = new Map(结果.扩展规则.禁用取法);
				序号 = 格式化字形ID(项.id);
				if (禁用) 列表.set(取法, 正根规则(序号, 项.正根, 项.笔画));
				else 列表.delete(取法);
				更新.扩展规则 = 序列化扩展规则({ ...结果.扩展规则, 禁用取法: 列表 });
			} else if (形托 !== undefined) {
				const 修改 = 修改形托记录(结果.形托表, id, 形托, 结果.编辑笔顺);
				更新.形托 = 修改.形托;
				序号 = 修改.id;
			} else {
				const 修改 = 修改归并记录(结果.归并组, id, 归并, 结果.编辑笔顺);
				更新.归并 = 修改.归并;
				序号 = 修改.序号;
			}
			结果 = 重建(当前, 更新);
			响应
				.writeHead(200, { "Content-Type": "application/json" })
				.end(JSON.stringify(序号));
		} catch (错误) {
			响应
				.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" })
				.end(错误 instanceof Error ? 错误.message : String(错误));
		}
	};
}
function 序列化扩展规则({
	禁用候选,
	禁用取法,
	启用末首,
}: ReturnType<typeof 读取扩展规则>) {
	const 排序 = <T>(表: ReadonlyMap<string, T>) =>
		[...表.keys()].sort().map((k) => 表.get(k));
	return dump(
		{
			...(禁用候选.size && { disabled_roots: [...禁用候选].sort() }),
			disabled_heads: 排序(禁用取法),
			enabled_last_first: 排序(启用末首),
		},
		{ lineWidth: -1, flowLevel: 2, quotingType: '"', noRefs: true },
	);
}
function 保存修改(输入: 飞花输入, 原文: 配置原文, 更新: 配置原文) {
	const 变更 = (
		[
			["归并", 归并文件],
			["形托", 形托文件],
			["扩展规则", 扩展规则文件],
		] as const
	).filter(([键]) => 更新[键] !== 原文[键]);
	const 替换 = (文件: URL, 内容: string) => {
		const 暂存 = new URL(`${文件.href}.${process.pid}.tmp`);
		try {
			writeFileSync(暂存, 内容, { flag: "wx" });
			renameSync(暂存, 文件);
		} finally {
			rmSync(暂存, { force: true });
		}
	};
	保存输入(输入, 原文, (发布) => {
		let 已写 = 0;
		try {
			for (const [键, 文件] of 变更) {
				替换(文件, 更新[键]);
				已写++;
			}
			发布();
		} catch (错误) {
			for (const [键, 文件] of 变更.slice(0, 已写)) 替换(文件, 原文[键]);
			throw 错误;
		}
	});
}
function 创建后处理接口(目录: string) {
	let 运行中 = false;
	return {
		get 运行中() {
			return 运行中;
		},
		下载(名: string, 响应: ServerResponse) {
			const 文件 = decodeURIComponent(名);
			if (文件 === "report.json" && !existsSync(join(目录, 文件)))
				return 响应.writeHead(204).end();
			if (!Object.hasOwn(导出文件, 文件) || !existsSync(join(目录, 文件)))
				return 响应.writeHead(404).end();
			响应.writeHead(200, {
				"Content-Type":
					文件 === "report.json"
						? "application/json"
						: "application/octet-stream",
				"Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(文件)}`,
			});
			createReadStream(join(目录, 文件)).pipe(响应);
		},
		async 生成({ 解, 名称, 前沿 }: 后处理请求) {
			const 参数 = [import.meta.filename, "report"];
			if (!前沿 && 解 === undefined && !existsSync(join(目录, "solution.json")))
				throw Error("未找到 feihua/output/solution.json，请选择解文件。");
			运行中 = true;
			try {
				await new Promise<void>((成功, 失败) => {
					const 子进程 = execFile("bun", 参数, (错误, _输出, 诊断) =>
						错误 ? 失败(Error(诊断.trim() || 错误.message)) : 成功(),
					);
					子进程.stdin?.end(
						JSON.stringify(
							前沿 ? { 前沿 } : { 解, 名称: basename(名称 || "本地解.json") },
						),
					);
				});
			} finally {
				运行中 = false;
			}
		},
	};
}

// 共享字库收录和配置对照
const 接口 = "https://api.chaifen.app/glyphs";
const 环境文件 = new URL("../../../hanzi-chai/.env", import.meta.url);

async function 请求<T>(
	路径: string,
	正文?: { type: "component"; strokes: 矢量图形数据 },
) {
	const headers: Record<string, string> = { "X-Glyph-ID-Version": "1" };
	if (正文) {
		const token =
			process.env.JWT ||
			(existsSync(环境文件) && parseEnv(readFileSync(环境文件, "utf8")).JWT);
		if (!token)
			throw Error(
				"未配置共享字库 JWT，请在本地服务环境或 hanzi-chai/.env 中配置。",
			);
		headers.Authorization = `Bearer ${token}`;
		headers["Content-Type"] = "application/json";
	}
	const 响应 = await fetch(接口 + 路径, {
		method: 正文 ? "POST" : "GET",
		headers,
		redirect: "error",
		body: JSON.stringify(正文),
		signal: AbortSignal.timeout(60000),
	});
	if (!响应.ok) throw Error(`共享字库请求失败（HTTP ${响应.status}）`);
	if (!路径 && !正文 && 响应.headers.get("X-Snapshot-Pending") === "1") {
		await 响应.body?.cancel();
		throw Error("共享字库快照正在更新，请稍后重试。");
	}
	const 数据 = (await 响应.json()) as T & { err?: string; msg?: string };
	if (数据?.err) throw Error(`共享字库请求失败：${数据.msg ?? 数据.err}`);
	return 数据 as T;
}

// 只合入本次回读的部件，保留本地字库中的其他记录。
function 同步部件(形: 基本部件数据) {
	const 运行文件 = join(默认数据目录, "glyphs.json");
	const 源文件 = fileURLToPath(
		new URL("../../../hanzi-chai/data/glyphs.json", import.meta.url),
	);
	for (const 文件 of new Set([源文件, 运行文件])) {
		if (文件 !== 运行文件 && !existsSync(文件)) continue;
		const 原文 = readFileSync(文件, "utf8");
		const 字库: 基本字形数据[] = JSON.parse(原文);
		const 已有 = 字库.find((x) => x.id === 形.id);
		if (已有) {
			if (!isDeepStrictEqual(已有, 形))
				throw Error("本地字形编号冲突，请重新同步字库。");
			continue;
		}
		字库.push(形);
		字库.sort((a, b) => a.id - b.id);
		const 临时 = `${文件}.${process.pid}.tmp`;
		try {
			writeFileSync(临时, JSON.stringify(字库), { flag: "wx" });
			if (readFileSync(文件, "utf8") !== 原文)
				throw Error("同步期间本地字库发生变化，请重试。");
			renameSync(临时, 文件);
		} finally {
			rmSync(临时, { force: true });
		}
	}
}

async function 收录字根(
	笔画: 矢量图形数据,
	匹配: (形: 基本部件数据) => boolean,
	预演: (形: 基本部件数据) => void,
) {
	const 正文 = { type: "component" as const, strokes: 笔画 };
	const 错误 = 校验字库整数(正文);
	if (错误) throw Error(错误);
	const 快照 = await 请求<基本字形数据[]>("");
	if (!Array.isArray(快照) || !快照.length) throw Error("共享字库快照无效");
	// 重试时复用已经写入的同形部件，避免因响应丢失或本地同步失败重复创建。
	const 已有 = 快照.find(
		(形): 形 is 基本部件数据 =>
			形.type === "component" && 形.strokes.length === 笔画.length && 匹配(形),
	);
	const 计划 = 已有 ?? {
		id: 规划新增字形ID(快照, [正文])[0].id,
		...正文,
		operator: undefined,
		references: undefined,
	};
	if (!匹配(计划)) throw Error("独立部件与候选笔形不一致");
	预演(计划);
	const id = 已有?.id ?? (await 请求<number>("", 正文));
	if (!Number.isSafeInteger(id) || id <= 0)
		throw Error("共享字库未返回有效编号，请核对后重试。");
	const 编号 = 格式化字形ID(id);
	try {
		const 回读 = await 请求<基本部件数据>(`/${编号}`);
		if (
			回读.id !== id ||
			回读.type !== "component" ||
			!isDeepStrictEqual(回读.strokes, 计划.strokes) ||
			!匹配(回读)
		)
			throw Error("回读笔形不一致");
		同步部件(回读);
		return 回读;
	} catch (异常) {
		throw Error(
			`共享字库已有 ${编号}，核对或同步失败：${异常 instanceof Error ? 异常.message : 异常}`,
		);
	}
}
const 码 = 格式化字形ID;

function 收集模式字形(模式: 模式, 集合: Set<number>) {
	if (typeof 模式 === "number") 集合.add(模式);
	else if ("references" in 模式)
		for (const 子 of 模式.references) 收集模式字形(子, 集合);
	else for (const id of 模式.id_set ?? []) 集合.add(id);
}

function 限定字形(字形表: Map<number, 基本字形数据>, 目标: Iterable<number>) {
	const 所需 = new Set<number>();
	const 查找 = (id: number) => {
		const 形 = 字形表.get(id);
		if (!形 || 所需.has(id)) return;
		所需.add(id);
		for (const 引用 of 形.references ?? []) 查找(引用.id);
	};
	for (const id of 目标) 查找(id);
	return [...字形表.values()].filter(({ id }) => 所需.has(id));
}

function 模式文本(形: 模式): string {
	if (typeof 形 === "number") return 码(形);
	if ("references" in 形) {
		const { operator } = 形;
		const 结构 =
			typeof operator === "string" ? operator : `运算符 ${operator.variable}`;
		return `${结构}(${形.references.map(模式文本).join("、")})`;
	}
	return `$${形.variable}${形.id_set ? ` [${形.id_set.map(码).join("、")}]` : ""}`;
}

type 对照项 = { id: string; 标题: string; 图: ReturnType<typeof 字形图>[] };
type 条目 = { 标题: string; 说明: string; 对照?: 对照项[] };
function 字形图(阶段: string, 形?: 字形, 结构 = "") {
	if (!形) return { 阶段 };
	const 色序: number[] = [];
	for (const [i, 子] of 定位笔画(形).子项.entries())
		for (const 笔 of 子.笔画) 色序[笔] = i;
	return {
		阶段,
		结构,
		笔顺: 形.标准笔顺,
		路径: 生成笔画路径(形.图形盒子.获取笔画列表()),
		色序,
	};
}
function 分区(字段: string, 标题: string, 条目: 条目[], 说明 = "") {
	return { 字段, 标题, 条目, 说明 };
}
export type 配置数据 = ReturnType<typeof 生成配置数据>;
function 生成配置数据(
	共享字形: Map<number, 基本字形数据>,
	数据: 数据配置,
	选用字库: 字库,
	取分析字形: (id: number) => 字形,
	字列表: readonly { 字: string; 字形: number }[],
) {
	const 覆盖配置 = 数据.glyphs ?? [];
	const 运算配置 = 数据.glyph_algebra ?? [];
	const 融合配置 = Array.isArray(数据.fusion) ? 数据.fusion : [];
	const 覆盖 = new Map([
		...共享字形,
		...覆盖配置.map((形) => [形.id, 形] as const),
	]);
	const 名称表 = new Map<number, Set<string>>();
	for (const { 字, 字形 } of 字列表) {
		const 名称 = 名称表.get(字形) ?? new Set();
		名称.add(字);
		名称表.set(字形, 名称);
	}
	const 标题 = (id: number) => {
		const 字 = [...(名称表.get(id) ?? [])].join("、");
		const 名 = 字 || 覆盖.get(id)?.name;
		return [名, 码(id)].filter(Boolean).join(" / ");
	};

	// 操作前后使用同一套字形运算。范围包含方案字集、覆盖和融合目标及其依赖。
	const 目标 = new Set([
		...名称表.keys(),
		...覆盖配置.map(({ id }) => id),
		...融合配置,
	]);
	for (const { from, to } of 运算配置) {
		收集模式字形(from, 目标);
		收集模式字形(to, 目标);
	}
	const 覆盖前 = new 字形库(
		限定字形(
			共享字形,
			覆盖配置.map(({ id }) => id),
		),
	);
	const 范围 = 限定字形(覆盖, 目标);
	let 前阶段 = new 字形库(范围);
	const 结构描述 = (形: 字形): string =>
		是部件(形)
			? "部件"
			: `${形.结构描述字符}(${形.部分列表.map((子) => (覆盖.has(子.id) ? 码(子.id) : 结构描述(子))).join("、")})`;

	function 对照(
		id: number,
		一: string,
		二: string,
		前: 字形 | undefined,
		后: 字形,
	) {
		return {
			id: 码(id),
			标题: 标题(id),
			图: [字形图(一, 前, 前 && 结构描述(前)), 字形图(二, 后, 结构描述(后))],
		};
	}
	const 覆盖条目 = 覆盖配置.map((配置) => {
		const { id } = 配置;
		const 前 = 覆盖前.获取字形(id);
		const 后 = 确保存在(前阶段.获取字形(id), `覆盖后缺少字形 ${码(id)}`);

		return {
			标题: 标题(id),
			说明: 前 ? "覆盖" : "新增",
			对照: [对照(id, "共享字库", "加载字形配置后", 前, 后)],
		};
	});
	const 运算条目 = 运算配置.map((运算, i) => {
		const 后阶段 = new 字形库(范围, 运算配置.slice(0, i + 1));
		const 变更: 对照项[] = [];
		for (const { id } of 范围) {
			const 前 = 确保存在(前阶段.获取字形(id), `运算前缺少字形 ${码(id)}`);
			const 后 = 确保存在(后阶段.获取字形(id), `运算后缺少字形 ${码(id)}`);
			if (结构描述(前) === 结构描述(后)) continue;

			变更.push(对照(id, "应用本条前", "应用本条后", 前, 后));
		}
		前阶段 = 后阶段;
		return {
			标题: `规则 ${i + 1}`,
			说明: `${模式文本(运算.from)} → ${模式文本(运算.to)} · 结构改写 ${变更.length} 个字形`,
			对照: 变更,
		};
	});
	const 融合条目 = 融合配置.map((id) => {
		const 前 = 确保存在(选用字库.获取字形(id), `融合前缺少字形 ${码(id)}`);
		const 后 = 取分析字形(id);

		return {
			标题: 标题(id),
			说明: 是部件(前) ? "原字形已是部件。" : "按整个字形枚举部件拆分。",
			对照: [对照(id, "应用字形运算后", "融合分析后", 前, 后)],
		};
	});
	const 来源计数 = new Map<string, number>();
	const 选用字符 = new Set(字列表.map(({ 字 }) => 字));
	let 回退数 = 0;
	for (const [, 记录] of 选用字库) {
		if (!选用字符.has(记录.character.获取名称())) continue;
		const 来源 = new Set(
			记录.final_extended_glyphs.map(({ source }) => source),
		);
		for (const 名 of 来源) {
			const 键 = 名 ?? "不分来源";
			来源计数.set(键, (来源计数.get(键) ?? 0) + 1);
		}
		if (
			![...来源].some(
				(名) => 名 === undefined || 数据.glyph_sources?.includes(名),
			)
		)
			回退数++;
	}

	const 字集设置 = {
		标题: 数据.character_set ?? "默认字集",
		说明: `纳入 ${选用字符.size} 字、${字列表.length} 条字形记录。`,
	};
	const 来源设置 = {
		标题: `选定来源 ${(数据.glyph_sources ?? ["G"]).join("、")}`,
		说明: [
			...[...来源计数]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([名, 数]) => `${名} ${数} 字`),
			`${回退数} 字使用缺省来源`,
		].join(" · "),
	};
	return [
		分区("character_set", "字集", [字集设置]),
		分区("glyph_sources", "字形来源", [来源设置]),
		分区(
			"glyphs",
			"新增与覆盖",
			覆盖条目,
			"左右并排对照共享字库与加载字形配置后的效果。",
		),
		分区(
			"glyph_algebra",
			"字形运算",
			运算条目,
			"按配置顺序对照每条规则应用前后的局部结构，范围包括方案字集及其依赖、覆盖和融合目标。",
		),
		分区(
			"fusion",
			"部件融合",
			融合条目,
			"颜色区分融合前的各分部。融合后沿用原笔顺，按整个字形分析。",
		),
	];
}

// 候选、拆分和归并核查
type 融合取法 = 扩展正根 & {
	笔画: number[];
	余拆: { 字根: string; 笔画: number[] }[];
};
export type 融合候选 = {
	id: string;
	笔画名称: 笔画名称[];
	结构: string;
	分部: number[];
	分部笔位: number[][];
	单元: number[][];
	取法: 融合取法[];
};
type 正根取法 = 扩展正根 & {
	标识: string;
	id: number;
	笔画: number[];
	余拆: number[][];
	禁用: boolean;
};
// 融合预筛只查已知笔名序列。逐笔沿前缀树前进，单元内各笔跟随第一笔的选择。
type 笔名树 = { 子: Map<string, 笔名树>; 命中?: boolean };
function 建笔名树(笔名组: Iterable<string>) {
	const 树: 笔名树 = { 子: new Map() };
	for (const 键 of 笔名组) {
		let 点 = 树;
		for (const 名 of 键.split(",")) {
			const 子: 笔名树 = 点.子.get(名) ?? { 子: new Map() };
			点.子.set(名, 子);
			点 = 子;
		}
		点.命中 = true;
	}
	return 树;
}

function 预筛候选(件: 部件, 单元: 单元[], 位置: "正根" | number[], 树: 笔名树) {
	return 穷举候选(件, 单元, 位置, (原笔位, 原子, 登记) => {
		const 组首: number[] = [];
		for (const 组 of 原子) for (const p of 组) 组首[p] = Math.min(...组);
		const 已选: number[] = [];
		const 匹配 = (i: number, 点: 笔名树) => {
			if (i === 原笔位.length) {
				if (点.命中) 登记(已选);
				return;
			}
			const 必选 = 组首[i] < i && 已选.includes(组首[i]);
			if (!必选) 匹配(i + 1, 点);
			if (必选 || 组首[i] === i) {
				const 名 = 件.笔画列表[原笔位[i]].feature;
				const 子 = 点.子.get(飞花退化笔名[名] ?? 名);
				if (!子) return;
				已选.push(i);
				匹配(i + 1, 子);
				已选.pop();
			}
		};
		匹配(0, 树);
	});
}
function 初始基本拆分(
	输入: 飞花输入,
	部件输入列表: readonly 部件输入[],
	必在小集合: ReadonlySet<string>,
) {
	const 拆分表 = new Map<
		string,
		{ 序: number; 根: { 字根: string; 笔画: number[] }[] }
	>();
	for (const [i, 件] of 输入.components.entries()) {
		// 输入中的拆分已按本轮优先规则排序。
		const 选号 = 件.splits.findIndex((分) =>
			分.every((r) => 必在小集合.has(r)),
		);
		if (选号 < 0) throw Error(`部件 ${件.id} 缺少基线拆分`);
		const 展示件 = 部件输入列表[i];
		拆分表.set(件.id, {
			序: 选号,
			根: 件.splits[选号].map((字根, k) => ({
				字根,
				笔画: 展示件.候选[展示件.拆分[选号][k]].笔画,
			})),
		});
	}
	return 拆分表;
}

const 路径缓存 = new Map<number, { 笔画: 矢量图形数据; 路径: string[] }>();
export type 核查数据 = ReturnType<typeof 组装核查数据>["核查数据"];
function 组装核查数据(结果: ReturnType<typeof 准备飞花>, 更新: 配置原文) {
	const {
		输入,
		展示,
		冻结,
		字库,
		字根统计,
		记录,
		字根,
		部件列表,
		分部列表,
		取字形,
		分类器,
		禁用根,
		根号,
		字列表,
		输入必在小集合,
		认同,
		签名,
		折叠映射表,
		认同类,
		求解字根表,
		弱字根,
		同笔根号,
		取根字形,
		归并组,
		形托表,
		扩展规则,
		可用末首,
		原始扩展表,
		正根标识,
		融合材料,
	} = 结果;
	const {
		必在小集合,
		基础笔画,
		必要字根,
		编码字形,
		复合体索引,
		查根,
		完整正根,
		单元记录,
		基本根名,
		编排候选,
		核心,
		正根可用,
		扩展根认同,
		禁用取法,
	} = 融合材料;
	const 未收录表 = new Map([...认同类].filter(([签名]) => !认同.has(签名)));
	const 初始拆分 = 初始基本拆分(输入, 展示.部件, 输入必在小集合);
	const 核查取法 = new Map<string, 正根取法>();
	for (const [i, 各项] of 原始扩展表.entries()) {
		const 件 = 展示.部件[i];
		for (const 项 of 各项 ?? []) {
			const 标识 = 正根标识(件.id, 项.正根, 项.正根笔画);
			const 禁用 = 禁用取法.has(标识);
			const 取法 = 核查取法.get(标识);
			if (取法) 取法.余拆.push(项.余根);
			else
				核查取法.set(标识, {
					标识,
					id: 件.id,
					正根: 项.正根,
					借音: 项.借音,
					笔画: 项.正根笔画,
					余拆: [项.余根],
					禁用,
				});
		}
	}
	const 末首表 = new Map<
		string,
		{ 标识: string; 序: number; 末根: number; 初始: boolean; 启用: boolean }[]
	>();
	for (const [标识, { 规则, 序, 末根 }] of 可用末首) {
		const 列 = 末首表.get(规则.id) ?? [];
		const 初始 = 初始拆分.get(规则.id)?.序;
		列.push({
			标识,
			序,
			末根,
			初始: 序 === 初始,
			启用: 扩展规则.启用末首.has(标识),
		});
		末首表.set(规则.id, 列);
	}
	// 按需预筛。只复用必选根，不为假想融合登记任何可选根或求解变量。
	let 融合缓存: 融合候选[] | undefined;
	function 融合候选列表() {
		if (融合缓存) return 融合缓存;
		const 结果: 融合候选[] = [];
		const 根笔名 = (名: string) => 笔名键(取根字形(名).图形盒子.获取笔画列表());
		const 基本树 = 建笔名树([
			...Object.keys(分类器).map((名) => 飞花退化笔名[名 as 笔画名称] ?? 名),
			...[...必在小集合].filter((名) => !基础笔画.has(名)).map(根笔名),
		]);
		const 正根树 = 建笔名树([
			...[...必要字根, ...独立正根]
				.filter((名) => !必在小集合.has(名))
				.map(根笔名),
			...部件列表
				.filter((件) => 编码字形.has(件.id))
				.map((件) => 笔名键(件.笔画列表)),
			...复合体索引.keys(),
		]);
		for (const 树 of 分部列表) {
			const { 形, 子项 } = 树;
			if (!编码字形.has(形.id)) continue;
			const 首部 = 子项[0].形;
			const 首根 = 查根(首部, 完整正根);
			if (首根 && !必在小集合.has(首根)) continue;
			const 件 = 按展开笔画取部件(形);
			if (查根(件, 必在小集合)) continue;
			const 单元: 单元[] = [];
			const 继承 = (项: 节点) => {
				if (项.子项.length) return 项.子项.forEach(继承);
				for (const 组 of 单元记录.get(项.形.id) ?? []) {
					const strokes = 组.strokes
						.map((p) => 项.笔画[p - 1] + 1)
						.filter((p) => p > 0);
					if (strokes.length > 1) 单元.push({ type: 组.type, strokes });
				}
			};
			继承(树);
			const 必选候选 = (已取: number[]) =>
				预筛候选(件, 单元, 已取, 基本树).filter((项) =>
					必在小集合.has(基本根名(件, 项.笔画, 项.签名) ?? ""),
				);
			const 基本 = 必选候选([]);
			const { 笔数, 字根候选 } = 编排候选(件, 基本, []);
			if (
				!合法拆分(
					笔数,
					字根候选.filter((项) => 核心.has(项.字根[0])),
				).length
			)
				continue;
			const 必要根笔位 = 基本.map((项) => 项.笔画);
			const 归属: number[] = [];
			for (const [i, 子] of 子项.entries())
				for (const p of 子.笔画) if (p >= 0) 归属[p] = i;
			const 取法: 融合取法[] = [];
			for (const 首 of 预筛候选(件, 单元, "正根", 正根树)) {
				const 笔 = 首.笔画;
				if (
					(笔[0] !== 0 && 笔.at(-1) !== 笔数 - 1) ||
					笔.every((p) => 归属[p] === 归属[笔[0]])
				)
					continue;
				if (!正根可用(件, 首, 必要根笔位)) continue;
				const 余 = 必选候选(首.笔画);
				const { 笔数: 余数, 字根候选: 候选 } = 编排候选(件, 余, 首.笔画);
				const [分] = 剪枝拆分(候选, 合法拆分(余数, 候选), 必在小集合);
				if (!分) continue;
				const 余拆 = 分.map((i) => ({
					字根: 根号(候选[i].字根[0]),
					笔画: 余[i].笔画.map((p) => p + 1),
				}));
				const 笔画 = 首.笔画.map((p) => p + 1);
				for (const 根 of 扩展根认同.get(首.签名) ?? []) {
					if (!禁用取法.has(正根标识(件.id, 根.正根, 笔画)))
						取法.push({ ...根, 笔画, 余拆 });
				}
			}
			if (取法.length)
				结果.push({
					id: 格式化字形ID(形.id),
					笔画名称: 件.笔画列表.map((p) => p.feature),
					结构: 确保存在(取码结构(树), "缺少复合体结构"),
					分部: 子项.map((子) => 子.形.id),
					分部笔位: 子项.map((子) =>
						子.笔画.filter((p) => p >= 0).map((p) => p + 1),
					),
					单元: 单元.map((组) => 组.strokes),
					取法,
				});
		}
		融合缓存 = 结果.sort(比较笔画顺序);
		return 融合缓存;
	}

	const 编辑笔顺 = new Map<string, string>();
	const 报告归并类表 = 记录
		.map((项) => ({
			...项,
			成员: 项.成员.filter((名) => 字根.has(名)),
		}))
		.filter((项) => 项.成员.length >= 2);
	const 报告图形 = new Map<number, 矢量图形数据>();
	for (const 形 of [...部件列表, ...分部列表.map(({ 形 }) => 形)])
		报告图形.set(形.id, 是部件(形) ? 形.矢量图形 : 形.图形盒子.获取笔画列表());
	const 其他笔顺: Record<string, string> = {};
	const 登记笔顺 = (根: string) => {
		if (根.length === 1) return 根;
		const id = Number.parseInt(根, 16);
		const 笔画 = 报告图形.get(id) ?? 取字形(id).图形盒子.获取笔画列表();
		报告图形.set(id, 笔画);
		return 笔画.map((p) => 分类器[p.feature]).join("");
	};
	type 核查根 = 根 & {
		空间: (string | { element: string })[];
		弱字根用字?: string;
		禁用?: boolean;
	};
	const 核查字根: 核查根[] = [...字根.values()].map((项) => {
		const id = 根号(折叠映射表.get(项.名称) ?? 项.名称);
		const 根 = 确保存在(求解字根表.get(id), id);
		const 弱字根用字 = 弱字根.get(id);
		const 键 = 根.fixed_key ?? (同笔根号.has(id) ? 同笔键 : 键域[项.落键]);
		const 空间: 核查根["空间"] = [...键].filter(
			(k) => !弱字根用字 || 键域.小集合.includes(k),
		);
		for (const 声 of 根.initials ?? []) 空间.push({ element: `声-${声}` });
		return { ...项, 空间, 弱字根用字 };
	});
	for (const 项 of 禁用根.values())
		核查字根.push({ ...项, 禁用: true, 空间: [] });
	for (const { 名称 } of 核查字根) {
		const 根 = 根号(名称);
		编辑笔顺.set(根, 登记笔顺(根));
	}
	// 原始登记还可能包含本轮未进入决策空间的字根。
	for (const { group } of 归并组) {
		for (const id of group) {
			if (编辑笔顺.has(id)) continue;
			其他笔顺[id] = 登记笔顺(id);
			编辑笔顺.set(id, 其他笔顺[id]);
		}
	}
	for (const id of Object.keys(形托表)) {
		if (编辑笔顺.has(id)) continue;
		其他笔顺[id] = 登记笔顺(id);
		编辑笔顺.set(id, 其他笔顺[id]);
	}
	const 初始拆分表 = 生成初始拆分表(输入, 字列表, 初始拆分, 输入必在小集合);
	const 复合体核查 = 汇总复合体(
		输入,
		字列表,
		输入必在小集合,
		初始拆分,
		冻结,
		(形) => {
			if (!是部件(形)) return 根名(形.id);
			if (形.笔画数() === 1) return String(分类器[形.笔画列表[0].feature]);
			const 标识 = 签名(形);
			return 认同.get(标识) ?? 标识;
		},
		折叠映射表,
	);

	const 核查数据 = 整理核查数据();
	let 配置: ReturnType<typeof 生成配置数据> | undefined;
	return {
		输入,
		形托表,
		归并组,
		扩展规则,
		可用末首,
		核查取法,
		未收录表,
		融合候选列表,
		编辑笔顺,
		核查数据,
		配置数据: () =>
			(配置 ??= 生成配置数据(
				共享字形,
				展示.配置.data ?? {},
				字库,
				取字形,
				字列表,
			)),
	};
	function 整理核查数据() {
		const 归并类 = 报告归并类表;
		const 归并编辑 = {
			记录: 归并组,
			版本: 配置版本(更新),
			原因: 归并原因,
			其他笔顺,
		};
		const 未收录候选 = [...未收录表].map(([签名, 项]) => ({
			...项,
			签名,
			笔画名称: 项.笔画.map((i) => 项.件.笔画列表[i].feature),
		}));
		const 取签名 = (名: string) => 签名(取根字形(名));
		const 默认笔画 = Object.entries(分类器) as [笔画名称, number][];
		const 部件列表 = 展示.部件
			.map((件) => ({
				id: 格式化字形ID(件.id),
				笔画名称: 确保存在(报告图形.get(件.id), 根名(件.id)).map(
					(p) => p.feature,
				),
				件,
			}))
			.sort(比较笔画顺序)
			.map(({ 件, 笔画名称 }) => ({
				...件,
				末首: 末首表.get(格式化字形ID(件.id)),
				笔顺: 笔画名称.map((名) => 分类器[名]).join(""),
			}));
		const 部件顺序 = new Map(部件列表.map((件, i) => [件.id, i]));
		const 扩展拆分 = [...核查取法.values()].sort(
			(a, b) => (部件顺序.get(a.id) ?? 0) - (部件顺序.get(b.id) ?? 0),
		);
		const 单笔名 = [1, 2, 3, 4, 5].map(
			(c) =>
				确保存在(
					默认笔画.find(([, v]) => v === c),
					"缺少单笔",
				)[0],
		);
		const 字根列表 = 核查字根
			.map((根) => ({
				id: 根.名称,
				笔画名称: 根.名称.startsWith("字形-")
					? 确保存在(
							报告图形.get(Number.parseInt(根.名称.slice(3), 16)),
							根.名称,
						).map((p) => p.feature)
					: [单笔名[Number(根.名称) - 1]],
				根,
			}))
			.sort(比较笔画顺序)
			.map(({ 根, 笔画名称 }) => ({
				...根,
				笔顺: 笔画名称.map((名) => 分类器[名]).join(""),
			}));
		const 未收录列表 = 未收录候选
			.map((项) => ({ id: 项.签名, 笔画名称: 项.笔画名称, 项 }))
			.sort(比较笔画顺序)
			.map(({ 项 }) => ({
				签名: 项.签名,
				部件: 项.件.id,
				笔画: 项.笔画.map((i) => i + 1),
				笔顺: 项.笔画名称.map((名) => 分类器[名]).join(""),
				路径: 生成笔画路径(项.笔画.map((i) => 项.件.矢量图形[i])),
				来源: [...项.来源].sort(
					(a, b) =>
						(部件顺序.get(a) ?? Infinity) - (部件顺序.get(b) ?? Infinity),
				),
			}));
		const 字根顺位 = new Map(字根列表.map((根, i) => [根.名称, i]));
		const 顺位 = (名: string) =>
			确保存在(字根顺位.get(名), `归并类缺少字根：${名}`);

		return {
			部件: 部件列表,
			扩展拆分,
			导出文件,
			复合体: 复合体核查.核查列表,
			字: 展示.字,
			键域,
			字根: 字根列表,
			字根统计,
			形托编辑: { 记录: 形托表 },
			未收录: 未收录列表,
			子图位置差异: 查子图位置差异(字根列表, 取签名),
			归并编辑,
			归并类: 归并类.map((类) => ({
				...类,
				成员: [...类.成员].sort((a, b) => 顺位(a) - 顺位(b)),
			})),
			图形: [...报告图形].map(([id, 笔画]) => {
				// 只有原笔画对象和次序都没变才复用路径。
				const 笔顺 = 笔画.map((p) => 分类器[p.feature]).join("");
				const 旧 = 路径缓存.get(id);
				if (
					旧 &&
					旧.笔画.length === 笔画.length &&
					旧.笔画.every((p, i) => p === 笔画[i])
				)
					return { id, 笔顺, 路径: 旧.路径 };
				const 路径 = 生成笔画路径(笔画);
				路径缓存.set(id, { 笔画, 路径 });
				return { id, 笔顺, 路径 };
			}),
			跳取: 复合体核查.列表,
			跳取基线: {
				字数: 复合体核查.基线字数,
				必在小集合: 复合体核查.必在小集合,
			},
			初始拆分表,
		};
	}
}
function 生成初始拆分表(
	输入: 飞花输入,
	字列表: readonly 字输入[],
	初始拆分: ReturnType<typeof 初始基本拆分>,
	必在小集合: ReadonlySet<string>,
) {
	const 必在补集合 = 固定键域字根(输入, "complement");
	const 首根键域 = (根: string) =>
		必在小集合.has(根) ? "小集合" : 必在补集合.has(根) ? "补集合" : "全集合";
	const 取部件 = (id: string) =>
		确保存在(初始拆分.get(id)?.根, `部件 ${id} 缺少初始拆分`);
	return 输入.chars
		.flatMap((字, 序号) => {
			const 形码: string[] = [];
			if (字.whole !== undefined) {
				for (const 根 of 取部件(字.whole).slice(0, 3)) 形码.push(根.字根);
				// 单根部件成字重复取两次，复合体引用该部件时只取一次。
				if (形码.length === 1) 形码.push(形码[0]);
			} else {
				for (const 源 of 确保存在(字.sources, `缺少取根来源：${字.char}`)) {
					if ("root" in 源) 形码.push(源.root);
					else {
						const 根 = 取部件(源.component)[源.index];
						if (根) 形码.push(根.字根);
					}
				}
			}
			if (形码.length < 2 || 形码.length > 3)
				throw Error(`初始形码长度异常：${字.char}`);
			const 比例 = 取声母比例(字.initial_counts ?? [1]);
			const 拆分 = {
				字: 字.char,
				字形: 格式化字形ID(字列表[序号].字形),
				首根键域: 首根键域(形码[0]),
				形码: 形码.map((id) => (id.length === 5 ? `字形-${id}` : id)),
			};
			return 字.initials.map((声母, i) => ({
				...拆分,
				声母,
				频数: 字.frequency * 比例[i],
			}));
		})
		.sort((甲, 乙) => 乙.频数 - 甲.频数);
}

function 汇总复合体(
	输入: 飞花输入,
	字列表: readonly 字输入[],
	必在小集合: ReadonlySet<string>,
	初始拆分: ReturnType<typeof 初始基本拆分>,
	冻结: ReadonlyMap<number, 冻结分部>,
	整件标识: (形: 字形) => string,
	折叠映射: ReadonlyMap<string, string>,
) {
	const 输入字根 = new Set(输入.roots.map((根) => 根.id));

	type 例字 = {
		字: string;
		字形: number;
		第一部: number;
		余部: number[];
	};
	const 字表 = new Map<number, 飞花输入["chars"]>();
	for (const [i, 字] of 输入.chars.entries()) {
		const id = 字列表[i].字形;
		const 同形 = 字表.get(id) ?? [];
		同形.push(字);
		字表.set(id, 同形);
	}
	const 字频 = new Map(
		输入.chars.map(({ char, frequency }) => [char, frequency]),
	);
	type 跳取候选 = { 形: 字形; 字形: Set<number>; 例字: 例字[] };
	const 分组 = {
		跳取其他: new Map<string, 跳取候选>(),
		跳取左右: new Map<string, 跳取候选>(),
	};
	const 正根字数 = new Map<string, number>();
	const 首部正根字数 = new Map<string, number>();
	const 基线字数 = { 跳取其他: 0, 跳取左右: 0 };
	const 核查列表 = [];
	const 取基本根 = (节点: 节点, 数量: number) => {
		const id = 格式化字形ID(节点.形.id);
		return 确保存在(初始拆分.get(id)?.根, `缺少部件 ${id} 的基线拆分`)
			.slice(0, 数量)
			.map(({ 笔画 }) => ({
				笔画: 笔画.map((笔) => 节点.笔画[笔 - 1]).filter((笔) => 笔 >= 0),
			}));
	};
	for (const { 树, 分部, 正部位, 来源, 余部, 余节点 } of 冻结.values()) {
		const 形 = 树.形;
		const 字 = 字表.get(形.id);
		if (!字) continue;
		const 正部 = 树.子项[正部位];
		const 正根笔画 =
			"字根" in 分部.正根 ? 来源.笔画 : 取基本根(来源, 1)[0].笔画;
		const 已取 = 余节点.map((节点, i) => 取基本根(节点, 分部.余根[i].数量));
		const 类型 = 判定余部拆分(余部, 已取.flat(), 树);
		核查列表.push({
			...分部,
			正部笔画: 正部.笔画.filter((笔) => 笔 >= 0).map((笔) => 笔 + 1),
			正根位置: 判定正根位置(树, 正部位, 正根笔画),
			余部拆分: 类型,
		});

		if ("字根" in 分部.正根) {
			const 名 = 分部.正根.字根;
			正根字数.set(名, (正根字数.get(名) ?? 0) + 字.length);
		} else {
			const 名 = 整件标识(来源.形);
			首部正根字数.set(名, (首部正根字数.get(名) ?? 0) + 字.length);
		}
		if (类型 !== "跳取其他" && 类型 !== "跳取左右") continue;
		const 第一部 = 余部.length === 1 ? 余部[0].子项[0] : 余部[0];
		基线字数[类型] += 字.length;
		const 整件 = { 笔画: 第一部.笔画.filter((笔) => 笔 >= 0) };
		const 结果 = 判定余部拆分(余部, [整件, ...已取.slice(1).flat()], 树);
		if (结果 === 类型) continue;
		const 候选 = 分组[类型];
		const 标识 = 整件标识(第一部.形);
		const 项 = 候选.get(标识) ?? { 形: 第一部.形, 字形: new Set(), 例字: [] };
		项.字形.add(第一部.形.id);
		项.例字.push(
			...字.map(({ char }) => ({
				字: char,
				字形: 形.id,
				第一部: 第一部.形.id,
				余部: 余部.map((节点) => 节点.形.id),
			})),
		);
		候选.set(标识, 项);
	}
	const 排序 = (候选: ReadonlyMap<string, 跳取候选>) =>
		[...候选]
			.map(([标识, 项]) => {
				const 部件 = 是部件(项.形);
				const 名 = 标识.startsWith("字形-") ? 标识 : 根名(项.形.id);
				const 字数 =
					(正根字数.get(标识) ?? 0) +
					(部件 ? (首部正根字数.get(标识) ?? 0) : 0);
				return {
					id: 项.形.id,
					字根: 名,
					同形: [...项.字形],
					类别: 部件 ? "部件" : "复合体",
					已收录: 输入字根.has((折叠映射.get(名) ?? 名).replace(/^字形-/, "")),
					减少: 项.例字.length,
					正根字数: 字数,
					性价比: 部件 && 字数 ? 项.例字.length / 字数 : null,
					例字: 项.例字.sort(
						(甲, 乙) =>
							(字频.get(乙.字) ?? 0) - (字频.get(甲.字) ?? 0) ||
							甲.字.localeCompare(乙.字),
					),
				};
			})
			.sort((甲, 乙) => 乙.减少 - 甲.减少 || 甲.id - 乙.id);
	return {
		核查列表,
		基线字数,
		必在小集合: 必在小集合.size,
		列表: { 跳取其他: 排序(分组.跳取其他), 跳取左右: 排序(分组.跳取左右) },
	};
}

function 查子图位置差异(
	字根: { 名称: string }[],
	取签名: (名: string) => string,
) {
	const 各组 = new Map<string, { 名称: string; 签名: string }[]>();
	for (const { 名称 } of 字根) {
		if (!名称.startsWith("字形-")) continue;
		const 签名 = 取签名(名称);
		const [笔名, 矩阵, 划分] = JSON.parse(签名);
		if (划分.length < 2) continue;
		const 组键 = JSON.stringify([笔名, 矩阵, 划分]);
		const 组 = 各组.get(组键) ?? [];
		组.push({ 名称, 签名 });
		各组.set(组键, 组);
	}
	const 对照: Record<string, string[]> = {};
	for (const 组 of 各组.values()) {
		for (const 根 of 组) {
			const 其他 = 组.filter((项) => 项.签名 !== 根.签名).map((项) => 项.名称);
			if (其他.length) 对照[根.名称] = 其他;
		}
	}
	return 对照;
}

function 配置版本(原文: 配置原文) {
	return createHash("sha256")
		.update(String(共享数据.length))
		.update("\0")
		.update(原文.归并)
		.update("\0")
		.update(原文.形托)
		.update("\0")
		.update(原文.单元)
		.update("\0")
		.update(原文.扩展规则)
		.digest("hex");
}

// 固定布局下的简码分配和前沿
/** 固定布局，枚举简码分配，再按完整双目标合并前沿。 */

// λ 的两个极限取邻近开区间上的最优解。
function 加权比较(λ: number) {
	return (省键: number, 减重: number) =>
		λ === Infinity ? 减重 || 省键 : λ === 0 ? 省键 || 减重 : 省键 + λ * 减重;
}

function 加权选项(
	data: FeihuaData,
	全码: string[],
	纯码长: Uint8Array,
	ρ: number,
): 简码规则 & { 允许二简: (i: number) => boolean } {
	const { 字频, 频序权重: 权 } = data;
	const 基准 = new Map<string, number>();
	for (const [i, 长] of 纯码长.entries())
		if (长 === 2) 基准.set(全码[i].slice(0, 2), 字频[i]);
	const 允许二简 = (i: number) =>
		字频[i] * ρ >= (基准.get(全码[i].slice(0, 2)) ?? 0);
	return {
		允许二简,
		排序: (a, b) => 权[b] - 权[a] || 字频[b] - 字频[a],
		收益(组, j, 长, 态) {
			const i = 组[j];
			if (长 === 2 && !允许二简(i)) return -Infinity;
			if (!让全码(长)) return 0;
			// 移出当前首选只省下递补者的权重，其余条目省下自身权重。
			const 已移出 = (态 & 1) + ((态 >> 1) & 1);
			return 已移出 === j ? (权[组[j + 1]] ?? 0) : 权[i];
		},
	};
}

const 默认最大权重 = 5;

// 每种分配的收益是一条直线 A + λB。在两条最优线的交点再求一次最优解，
// 若没有中间斜率的更优线，则二者相邻。各首键独立，合并分界点即可。
function* 枚举分配(
	data: FeihuaData,
	全码: string[],
	选项: 简码规则,
	上限 = 默认最大权重,
) {
	const 简长 = new Uint8Array(全码.length);
	const 首键组 = 按首键分组(全码);
	const 分界 = new Map<number, number[][]>();
	function 求解(组: number[], λ: number) {
		for (const i of 组) 简长[i] = 0;
		const { 省键, 附加 } = 计算首键最优简码(组, data, 全码, 简长, {
			...选项,
			比较: 加权比较(λ),
		});
		return { 省键, 减重: 附加 };
	}
	type 直线 = ReturnType<typeof 求解>;
	function 细分(组: number[], 左: 直线, 右: 直线) {
		if (左.减重 >= 右.减重) return;
		const λ = (左.省键 - 右.省键) / (右.减重 - 左.减重);
		if (!(λ > 0) || λ > 上限) return;
		const 中 = 求解(组, λ);
		if (左.减重 < 中.减重 && 中.减重 < 右.减重) {
			细分(组, 左, 中);
			细分(组, 中, 右);
		} else {
			const 组列 = 分界.get(λ) ?? [];
			组列.push(组);
			分界.set(λ, 组列);
		}
	}
	for (const 组 of 首键组) 细分(组, 求解(组, 0), 求解(组, 上限));
	const 界 = [...分界.keys()].filter((x) => x < 上限).sort((a, b) => a - b);
	// 也检查交点本身，同一 λ 有多个首键同时切换时，并列规则可能给出独立方案。
	for (const [i, 左] of [0, ...界].entries()) {
		const 变化 = 分界.get(左) ?? 首键组;
		let 交点: Uint8Array | undefined;
		if (左 > 0) {
			for (const 组 of 变化) 求解(组, 左);
			交点 = 简长.slice();
		}
		const 右 = 界[i] ?? 上限;
		const λ = 右 === Infinity ? Math.max(1, 左 * 2) : (左 + 右) / 2;
		for (const 组 of 变化) 求解(组, λ);
		yield { λ, 简长, 左, 右 };
		if (交点) yield { λ: 左, 简长: 交点, 左, 右: 左 };
	}
	if (Number.isFinite(上限)) {
		for (const 组 of 首键组) 求解(组, 上限);
		yield { λ: 上限, 简长, 左: 上限, 右: 上限 };
	}
}

const 前沿目录 = join(输出目录, "expanded-frontier");
function 读取布局() {
	const 子目录 = join(输出目录, "solutions");
	const 文件列表 = existsSync(子目录)
		? readdirSync(子目录, { withFileTypes: true })
				.filter((x) => x.isFile() && x.name.endsWith(".json"))
				.map((x) => join("solutions", x.name))
				.sort()
		: [];
	if (existsSync(join(输出目录, "solution.json")))
		文件列表.unshift("solution.json");
	if (!文件列表.length) return;
	const 哈希 = createHash("sha256");
	for (const 文件 of [
		"input.json",
		"../score.ts",
		"../../common/linear-equivalence.txt",
		...文件列表,
	]) {
		哈希
			.update(文件)
			.update("\0")
			.update(readFileSync(join(输出目录, 文件)))
			.update("\0");
	}
	return { 文件列表, 版本: 哈希.digest("hex") };
}
type 评分 = Extract<ReturnType<typeof 汇总评分>, { valid: true }>;
type 点 = 评分 & {
	source: string;
	weight: number;
	interval: [number, number | null];
	rho: number | null;
	codes: string;
};
type 分配点 = Pick<点, "weight" | "objectives" | "rho" | "interval"> & {
	metrics: Pick<
		评分["metrics"],
		| "lse"
		| "average_code_length"
		| "actual_collisions"
		| "character_collision_rate"
	>;
};
type 扩展结果 = {
	rhos: (number | null)[];
	maxLambda: number | null;
	samples: Record<string, 分配点[]>;
	version: string;
	layouts: number;
	evaluated: number;
	original: Omit<点, "codes">[];
	frontier: 点[];
};
const 不劣 = (a: 评分, b: 评分) =>
	a.objectives.balanced_average_code_length <=
		b.objectives.balanced_average_code_length &&
	a.objectives.character_exponential_collision_rate <=
		b.objectives.character_exponential_collision_rate;

function 扩展前沿() {
	const 记录 = 读取布局();
	if (!记录) throw Error("未找到布局");
	const { 文件列表, 版本 } = 记录;
	const 数据 = loadData(输出目录);
	const 目录 = 前沿目录;
	const 上限 = 默认最大权重;
	const ρ = 3;
	const samples: 扩展结果["samples"] = {};
	const original: 扩展结果["original"] = [];
	let 前沿: (Omit<点, "codes"> & { 码表: string })[] = [];
	let evaluated = 0;
	for (const source of 文件列表) {
		const 解 = JSON.parse(readFileSync(join(输出目录, source), "utf8"));
		const 方案 = 准备编码(解, 数据);
		const { 全码 } = 方案;
		const 词 = 统计词(数据, 方案);
		const 纯码长 = 计算最优简码(数据, 全码);
		const 已见 = new Set<string>();
		const 分配: 分配点[] = [];
		samples[source] = 分配;
		function 评价(
			简长: Uint8Array,
			weight: number,
			ρ: number,
			interval: 点["interval"],
		) {
			const 标识 = Buffer.from(简长).toString("latin1");
			if (已见.has(标识)) return;
			已见.add(标识);
			evaluated++;
			const 分数 = 汇总评分(方案, 计算指标(数据, 方案, 简长, 词));
			if (!分数.valid) throw Error(分数.error);
			const 点 = {
				...分数,
				source,
				weight,
				interval,
				rho: Number.isFinite(ρ) ? ρ : null,
			};
			if (!weight) original.push(点);
			const {
				lse,
				average_code_length,
				actual_collisions,
				character_collision_rate,
			} = 点.metrics;
			分配.push({
				weight,
				interval,
				rho: 点.rho,
				objectives: 点.objectives,
				metrics: {
					lse,
					average_code_length,
					actual_collisions,
					character_collision_rate,
				},
			});
			if (前沿.some((p) => 不劣(p, 分数))) return;
			前沿 = 前沿.filter((p) => !不劣(分数, p));
			const 码表 = 生成码表行(数据, 全码, 简长)
				.map(
					({ 字, 声母, 全码, 简码 }) =>
						`${字}\t${声母}\t${全码}\t${简码 ?? ""}\n`,
				)
				.join("");
			前沿.push({ ...点, 码表 });
		}
		const 起点: 点["interval"] = [0, 0];
		评价(纯码长, 0, Infinity, 起点);

		const 选项 = 加权选项(数据, 全码, 纯码长, ρ);
		for (const { λ, 简长, 左, 右 } of 枚举分配(数据, 全码, 选项, 上限)) {
			const 终点 = 右 === Infinity ? null : 右;
			if (左 === 0 && 简长.every((长, i) => 长 === 纯码长[i])) 起点[1] = 终点;
			评价(简长, λ, ρ, [左, 终点]);
		}
		分配.sort((a, b) => a.weight - b.weight);
	}
	前沿.sort(
		(a, b) =>
			a.objectives.balanced_average_code_length -
			b.objectives.balanced_average_code_length,
	);
	if (读取布局()?.版本 !== 版本)
		throw Error("输入、评分规则或解已更新，请重新扩展");
	mkdirSync(目录, { recursive: true });
	const frontier = 前沿.map(({ 码表, ...点 }, i) => {
		const codes = `codes-${i + 1}.tsv`;
		writeFileSync(join(目录, codes), `字\t声母\t全码\t简码\n${码表}`);
		return { ...点, codes };
	});
	const 文件 = join(目录, "frontier.json");
	const 结果: 扩展结果 = {
		rhos: [ρ],
		maxLambda: 上限,
		samples,
		version: 版本,
		layouts: 文件列表.length,
		evaluated,
		original,
		frontier,
	};
	writeFileSync(`${文件}.tmp`, `${JSON.stringify(结果, null, 2)}\n`);
	renameSync(`${文件}.tmp`, 文件);
	console.log(
		`${文件列表.length} 个布局，复算 ${evaluated} 种分配，前沿 ${前沿.length} 个点，已写入 ${文件}`,
	);
}

export type 图点 = 分配点 & { 布局: string; codes?: string };
export type 前沿数据 = {
	版本: string;
	运行中: boolean;
	原始: 图点[];
	扩展: 图点[];
	分配: Record<string, 分配点[]>;
	复算数: number;
};

function 读取记录({
	版本,
	文件列表,
}: NonNullable<ReturnType<typeof 读取布局>>) {
	const 文件 = join(前沿目录, "frontier.json");
	const 缓存: 扩展结果 | undefined = existsSync(文件)
		? JSON.parse(readFileSync(文件, "utf8"))
		: undefined;
	const 结果 =
		缓存?.version === 版本 &&
		缓存.maxLambda === 默认最大权重 &&
		缓存.rhos.length === 1 &&
		缓存.rhos[0] === 3
			? 缓存
			: undefined;
	const 数据 = 结果 ? undefined : loadData(输出目录);
	const 原始 = 文件列表.map((布局): 图点 => {
		const 记录 = 数据
			? score(JSON.parse(readFileSync(join(输出目录, 布局), "utf8")), 数据)
			: 结果?.original.find((p) => p.source === 布局);
		if (!记录?.valid)
			throw Error(`${布局} 与当前输入不匹配：${记录?.error ?? "请重新扩展"}`);
		return {
			布局,
			objectives: 记录.objectives,
			metrics: 记录.metrics,
			weight: 0,
			interval: [0, 0],
			rho: null,
		};
	});
	return { 原始, 结果 };
}

type 前沿选择 = Pick<图点, "布局" | "weight"> & { 版本: string };

function 读取前沿点({ 版本, 布局, weight }: 前沿选择) {
	const 轮 = 读取布局();
	if (!轮 || 轮.版本 !== 版本)
		throw Error("输入、评分规则或解已更新，请刷新后重新选点。");
	const { 原始, 结果 } = 读取记录(轮);
	const 原解 = 原始.find((p) => p.布局 === 布局);
	if (!原解) throw Error("所选布局不在本轮前沿上。");
	const 点 =
		weight === 0 ? 原解 : 结果?.samples[布局]?.find((p) => p.weight === weight);
	if (!点) throw Error("所选分配已失效，请刷新后重新选点。");
	return { 路径: join(输出目录, 原解.布局), 点 };
}

let 运行中 = false;
async function 前沿接口(响应: ServerResponse, 路径: string, 版本?: string) {
	const 轮 = 读取布局();
	if (!轮) return 响应.writeHead(204).end();

	if (版本 !== undefined) {
		if (运行中) return 响应.writeHead(409).end("正在扩展，请稍后刷新。");
		if (版本 !== 轮.版本)
			return 响应
				.writeHead(409)
				.end("输入、评分规则或解已更新，请刷新后重试。");

		运行中 = true;

		try {
			await promisify(execFile)("bun", [import.meta.filename, "frontier"]);
		} finally {
			运行中 = false;
		}
		if (读取布局()?.版本 !== 版本)
			throw Error("输入、评分规则或解已更新，请刷新后重试。");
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
			!existsSync(join(前沿目录, 名))
		)
			return 响应.writeHead(404).end();
		响应.writeHead(200, {
			"Content-Type": "application/octet-stream",
			"Content-Disposition": `attachment; filename="${名}"`,
		});
		return createReadStream(join(前沿目录, 名)).pipe(响应);
	}
	const 数据: 前沿数据 = {
		版本: 轮.版本,
		运行中,
		原始,
		扩展: 结果
			? 结果.frontier.map(
					({ source, weight, interval, rho, objectives, metrics, codes }) => ({
						布局: source,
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

// 交互报告及附加下载文件
export type 报告 = ReturnType<typeof 生成报告>["报告数据"];
function 统计按键({ 评分数据, 码表行, analysis }: 导出数据) {
	const 陈 = Object.fromEntries(
		readFileSync(join(默认数据目录, "equivalence.txt"), "utf8")
			.trimEnd()
			.split("\n")
			.map((行) => {
				const [键对, 值] = 行.split("\t");
				return [键对, Number(值)];
			}),
	);
	function 计算<T>(
		行: T[],
		取码: (项: T) => string,
		频率: (项: T, i: number) => number,
	) {
		const 分布 = Object.fromEntries([...`${键表}_`].map((k) => [k, 0]));
		let 键数 = 0,
			总 = 0,
			组合 = 0;
		for (const [i, 项] of 行.entries()) {
			const 码 = 取码(项),
				按键 = 码.length === 1 ? `${码}_` : 码,
				频 = 频率(项, i);
			for (const k of 按键) 分布[k] += 频;
			键数 += 频 * 按键.length;
			let 当量 = 0;
			for (let j = 1; j < 按键.length; j++)
				当量 += 陈[按键.slice(j - 1, j + 1)];
			总 += 频 * 当量;
			组合 += 频 * (按键.length - 1);
		}
		for (const k of Object.keys(分布)) 分布[k] /= 键数;
		return { 陈当量: 总 / 组合, 分布 };
	}
	const 单字 = 计算(
		码表行,
		(行) => 行.简码 ?? 行.全码,
		(_, i) => 评分数据.字频[i],
	);
	const 词 = 计算(评分数据.词, analysis.词码, (w) => w.frequency);
	const 混合 = (a: number, b: number) => 0.9 * a + 0.1 * b;
	return {
		陈当量: {
			单字陈当量: 单字.陈当量,
			词陈当量: 词.陈当量,
			混合陈当量: 混合(单字.陈当量, 词.陈当量),
		},
		按键分布: {
			单字: 单字.分布,
			词: 词.分布,
			混合: Object.fromEntries(
				Object.entries(单字.分布).map(([k, v]) => [k, 混合(v, 词.分布[k])]),
			),
		},
	};
}

function 生成报告(
	数据: 导出数据,
	快照路径: string,
	前沿?: ReturnType<typeof 读取前沿点>,
	选项?: ReturnType<typeof 加权选项>,
) {
	const {
		评分数据,
		全码,
		简长,
		analysis,
		输入,
		配置,
		码表行,
		取归并终点,
		取键,
		取拆分,
		取显示根图,
		根图,
		单笔图,
		是字形根,
	} = 数据;
	const { 字库, 冻结 } = 输入;
	const λ = 前沿?.点.weight ?? 0;
	const m = analysis.metrics;
	if (
		前沿 &&
		((前沿.点.objectives.balanced_average_code_length !== undefined &&
			m.balanced_average_code_length !==
				前沿.点.objectives.balanced_average_code_length) ||
			(前沿.点.objectives.character_exponential_collision_rate !== undefined &&
				m.character_exponential_collision_rate !==
					前沿.点.objectives.character_exponential_collision_rate))
	)
		throw Error("复算指标与选中的前沿点不一致，请重新扩展后再生成。");
	const { 陈当量, 按键分布 } = 统计按键(数据);
	const 导出指标 = {
		...(前沿 && { λ, ρ: 前沿.点.rho ?? undefined }),
		综合损失: m.lse,
		最大落后度: m.max_shortfall,
		平均落后度: m.mean_shortfall,
		实际选重数: m.actual_collisions,
		全码选重数: m.full_code_collisions,
		单字重码率: m.character_collision_rate,
		单字指数重码率: m.character_exponential_collision_rate,
		词重码率: m.word_collision_rate,
		均衡码长: m.balanced_average_code_length,
		单字键均当量: m.character_equivalence,
		词键均当量: m.word_equivalence,
		混合键均当量: m.mixed_equivalence,
		...陈当量,
		扩展拆分部件数: m.extended_split_count,
		平均码长: m.average_code_length,
		小集合记忆成本: analysis.小集合记忆成本,
		总字根数: analysis.总字根数,
		补集合记忆成本: analysis.补集合记忆成本,
		各项目标落后度: analysis.各项目标落后度,
	};
	const 分类器 = 合并分类器(配置.analysis?.classifier);
	const 声规则 = 确保存在(合并拼写运算(配置.algebra).get("声"), "缺少声母规则");
	const 权威码 = new Map<string, Map<string, number>>();
	for (const [i, { 字, 声母 }] of 码表行.entries()) {
		const 条目 = 权威码.get(字) ?? new Map<string, number>();
		条目.set(声母, i);
		权威码.set(字, 条目);
	}

	type 配色角色 =
		| "initial"
		| "component1"
		| "component2"
		| "component3"
		| "positive"
		| "remainder1"
		| "remainder2";
	type 字根出现 = { 名称: string; 笔画: number[] };
	const 笔画名 = ["横", "竖", "撇", "点", "折"];
	function 根元素(根: 字根出现, colorIndex: number, colorRole: 配色角色) {
		const paths = 是字形根(根.名称) ? 取显示根图(根.名称) : undefined;
		return {
			label: {
				initial: "声母",
				component1: "字根1",
				component2: "字根2",
				component3: "字根3",
				positive: "正根",
				remainder1: "余根1",
				remainder2: "余根2",
			}[colorRole],
			name: 是字形根(根.名称) ? 根.名称 : 笔画名[Number(根.名称) - 1],
			key: 取键(根.名称),
			colorIndex,
			colorRole,
			...(paths ? { paths } : {}),
		};
	}
	type 演示 = {
		paths: string[];
		roots: { strokes: number[]; name: string; colorRole: 配色角色 }[];
		shortestCode: string;
		shortestCollision?: boolean;
		rows: {
			pinyin: string;
			shortCode?: string;
			elements: {
				label: string;
				name: string;
				key: string;
				colorIndex: number;
				colorRole: 配色角色;
				paths?: string[];
			}[];
		}[];
	};

	function 分析字形(id: number) {
		const {
			形,
			树,
			正部位,
			正根位置,
			余部拆分,
			根,
			基本根,
			笔画,
			次数,
			另取正根,
			直取,
		} = 取拆分(id);
		const 根角色: 配色角色[] =
			是部件(形) && !另取正根
				? ["component1", "component2", "component3"]
				: ["positive", "remainder1", "remainder2"];
		const 基础形码 = 根.map((项, i) => 根元素(项, i + 2, 根角色[i]));
		if (直取) 基础形码[0].label = "补集合直取根";
		const 形码 = 基础形码.flatMap((项) =>
			Array.from({ length: 次数 }, () => 项),
		);
		return {
			形,
			子项: 树.子项,
			正部位,
			正根位置,
			余部拆分,
			根,
			基本根,
			基础形码,
			形码,
			paths: 生成笔画路径(笔画),
			笔画,
			roots: 根.map((项, i) => ({
				strokes: 项.笔画,
				name: 项.名称,
				colorRole: 根角色[i],
			})),
			完整拆分: 基本根.map((项) => {
				根元素(项, 2, "component1");
				return {
					名称: 项.名称,
					键: 取键(项.名称),
					笔画: 项.笔画,
				};
			}),
		};
	}

	const characters: Record<string, 演示> = {};
	const { 字频, 频序权重 } = 评分数据;
	const minimal = new Map<number, string[]>();
	for (const 字 of 输入.字) {
		const 字列 = minimal.get(字.字形) ?? [];
		if (!字列.includes(字.字)) 字列.push(字.字);
		minimal.set(字.字形, 字列);
	}
	const 目标字形 = new Set([...输入.部件.map((件) => 件.id), ...冻结.keys()]);
	const 别名 = new Map<number, Set<string>>();
	for (const [, 记录] of 字库) {
		for (const { id } of 记录.final_glyphs) {
			if (!目标字形.has(id)) continue;
			const 字列 = 别名.get(id) ?? new Set<string>();
			字列.add(记录.character.获取名称());
			别名.set(id, 字列);
		}
	}
	function 取选重码(全码: string, 简码?: string) {
		return 简码 && 让全码(简码.length) ? 简码 : 全码;
	}
	const 重码表 = new Map<string, number[]>();
	for (const [i, { 全码, 简码 }] of 码表行.entries()) {
		const 码 = 取选重码(全码, 简码);
		const 同组 = 重码表.get(码) ?? [];
		同组.push(i);
		重码表.set(码, 同组);
	}
	const 重码首选 = new Map<string, number>();
	for (const [码, 同组] of 重码表) {
		if (同组.length < 2) {
			重码表.delete(码);
			continue;
		}
		const [首选] = [...同组].sort(
			(甲, 乙) =>
				频序权重[乙] - 频序权重[甲] ||
				评分数据.字[甲].字序号 - 评分数据.字[乙].字序号,
		);
		重码首选.set(码, 首选);
	}
	if (
		码表行.length - new Set(码表行.map((行) => 行.全码)).size !==
		导出指标.全码选重数
	)
		throw Error("报告的全码选重统计与独立评分不一致");
	if (
		[...重码表.values()].reduce((和, 同组) => 和 + 同组.length - 1, 0) !==
		导出指标.实际选重数
	)
		throw Error("报告的重码统计与独立评分不一致");
	const 报告字形表: 报告字形[] = [];
	const 重码元素 = new Map<
		string,
		{ 成员: Map<number, string>; 位置: Set<string>[] }
	>();
	const 部件排序键: { id: string; 笔画名称: 笔画名称[] }[] = [];
	const 精简候选: { id: string; 正部: number; 余部: string }[] = [];
	const 形名 = (id: number) => id.toString(16).padStart(5, "0");
	for (const id of [...目标字形].sort(
		(甲, 乙) => Number(minimal.has(乙)) - Number(minimal.has(甲)) || 甲 - 乙,
	)) {
		const 结果 = 分析字形(id);
		const 主字 = minimal.get(id) ?? [];
		const 全别名 = [...new Set([...主字, ...(别名.get(id) ?? [])])];
		const 报告行: 报告字形["行"] = [];
		for (const 字 of 全别名) {
			const 读音 = 输入.读音频数.get(字);
			if (!读音) {
				if (主字.includes(字)) throw Error(`minimal 字缺少读音：${字}`);
				continue;
			}
			const 条目表 = 主字.includes(字)
				? 确保存在(权威码.get(字), "码表缺字")
				: undefined;
			const 各音 = [...读音.keys()].map((pinyin) => {
				const 声 = 应用拼写运算(声规则, pinyin);
				const elements = [
					{
						label: "声母",
						name: 声 === "0" ? "零声母" : 声,
						key: 取键(`声-${声}`),
						colorIndex: 0,
						colorRole: "initial" as const,
					},
					...结果.形码,
				];
				const 编码 = elements.map((项) => 项.key).join("");
				const i = 条目表?.get(声);
				if (条目表 && (i === undefined || 码表行[i].全码 !== 编码))
					throw Error(`展示与独立评分码表不一致：${字} ${声}`);
				const shortCode = i === undefined ? undefined : 码表行[i].简码;
				return {
					i,
					编码,
					声,
					行: {
						pinyin,
						...(shortCode ? { shortCode } : {}),
						elements,
					},
				};
			});
			for (const { i, 编码, 声, 行 } of 各音) {
				const 简码 = 行.shortCode;
				const 选重码 = 取选重码(编码, 简码);
				const 同组 = 重码表.get(选重码) ?? [];
				if (i !== undefined && 同组.length) {
					const 组 = 重码元素.get(选重码) ?? {
						成员: new Map<number, string>(),
						位置: 行.elements.map(() => new Set<string>()),
					};
					组.成员.set(i, 形名(id));
					for (const [位置, 项] of 行.elements.entries()) {
						const 名 =
							位置 === 0
								? `声-${项.name === "零声母" ? "0" : 项.name}`
								: 是字形根(项.name)
									? 项.name
									: String(笔画名.indexOf(项.name) + 1);
						组.位置[位置].add(取归并终点(名).名称);
					}
					重码元素.set(选重码, 组);
				}
				报告行.push({
					字,
					拼音: 行.pinyin,
					编码,
					简码,
					元素: 行.elements.map(({ label, name, key, colorRole }) => ({
						label,
						name,
						key,
						colorRole,
					})),
					重码同组:
						i === undefined
							? []
							: 同组.filter((j) => j !== i).map((j) => 码表行[j].字),
					声母: 声,
				});
			}
			if (条目表) {
				if (字 in characters) throw Error(`同一字有多个不同字形：${字}`);
				if (new Set(各音.map((音) => 音.i)).size !== 条目表.size)
					throw Error(`展示缺少声母：${字}`);
				let 最佳条目 = -1;
				let shortestCode = "";
				let 最短是简码 = false;
				let 最佳频数 = -1;
				for (const { 行, 编码, i } of 各音) {
					const 是简码 = 行.shortCode !== undefined;
					const 实际码 = 行.shortCode ?? 编码;
					if (i === undefined) throw Error("缺少字声条目");
					const 频数 = 字频[i];
					if (
						!shortestCode ||
						实际码.length < shortestCode.length ||
						(实际码.length === shortestCode.length && 频数 > 最佳频数)
					) {
						shortestCode = 实际码;
						最短是简码 = 是简码;
						最佳频数 = 频数;
						最佳条目 = i;
					}
				}
				const 首选 = 最短是简码 ? undefined : 重码首选.get(shortestCode);
				const shortestCollision = 首选 !== undefined && 首选 !== 最佳条目;
				characters[字] = {
					paths: 结果.paths,
					roots: 结果.roots,
					shortestCode,
					...(shortestCollision ? { shortestCollision: true } : {}),
					rows: 各音.map((音) => 音.行),
				};
			}
		}
		if (!报告行.length)
			报告行.push({
				字: "",
				拼音: "",
				声母: "",
				编码: 结果.基础形码.map((项) => 项.key).join(""),
				元素: 结果.基础形码,
				重码同组: [],
			});
		const 报告ID = 形名(id);
		const { 形 } = 结果;
		const 是部件字形 = 是部件(形);
		if (是部件字形)
			部件排序键.push({
				id: 报告ID,
				笔画名称: 结果.笔画.map((笔) => 笔.feature),
			});
		else if (主字.length) {
			const { 正部, 余部 } = 确保存在(冻结.get(id), "缺少冻结分部").分部;
			// 三分结构余下的两个操作数保留原排列，横排与竖排分别覆盖。
			精简候选.push({
				id: 报告ID,
				正部,
				余部: JSON.stringify(
					余部.length > 1 ? [形.结构描述字符, ...余部] : 余部,
				),
			});
		}
		报告字形表.push({
			id: 报告ID,
			名称: 字库.获取字形(id)?.name ?? "",
			别名: 全别名,
			minimal: 主字,
			类别: 是部件字形 ? "部件" : "复合体",
			正根位置: 结果.正根位置,
			余部拆分: 结果.余部拆分,
			笔顺: 结果.笔画.map((笔) => 分类器[笔.feature]).join(""),
			paths: 结果.paths,
			roots: 结果.roots,
			作为部件的形码: 是部件字形
				? 结果.完整拆分
						.slice(0, 3)
						.map((根) => 根.键)
						.join("")
				: 结果.基础形码.map((项) => 项.key).join(""),
			完整拆分: 结果.完整拆分,
			分部: 是部件字形
				? []
				: 结果.子项.map((子, i) => ({
						id: 形名(子.形.id),
						正部: i === 结果.正部位,
					})),
			行: 报告行,
		});
	}
	if (Object.keys(characters).length !== 权威码.size)
		throw Error("小鱼数据未完整覆盖 minimal");
	for (const 项 of 报告字形表)
		for (const 子 of 项.分部)
			if (!目标字形.has(Number.parseInt(子.id, 16)))
				throw Error(`递归分部未收录：${子.id}`);
	const 部件顺序 = 部件排序键.sort(比较笔画顺序).map(({ id }) => id);
	// 指定简码时只重算所在首键，其他首键贡献相消。
	function 生成编码诊断() {
		const 总频 = 评分数据.输入.chars.reduce((和, 字) => 和 + 字.frequency, 0);
		const 全码集 = new Set(全码);
		const 数字二简 = new Set(
			码表行.flatMap(({ 简码 }, i) =>
				评分数据.字[i].必为二码 && 简码 ? [简码] : [],
			),
		);
		const 字名 = (i: number) => 码表行[i].字;
		function 损失(组: number[], 长: Uint8Array) {
			let 码长 = 0,
				重码 = 0;
			const 首选 = new Map<string, number>();
			for (const i of 组) {
				码长 +=
					字频[i] * (长[i] === 1 ? 均衡一级简码码长 : 长[i] || 全码[i].length);
				if (让全码(长[i])) continue;
				const 前 = 首选.get(全码[i]) ?? 0;
				重码 += Math.min(前, 频序权重[i]);
				首选.set(全码[i], Math.max(前, 频序权重[i]));
			}
			return { 码长, 重码 };
		}
		const 条目 = [];
		const 试排 = new Uint8Array(全码.length);
		for (const 组 of 按首键分组(全码)) {
			const 原 = 损失(组, 简长);
			for (const i of 组) {
				const 字 = 字名(i),
					编码 = 全码[i],
					实际长 = 简长[i] || 编码.length;
				const 对照 = [];
				for (let 长度 = 1; 长度 <= 2 && 长度 < 实际长; 长度++) {
					const 码 = 编码.slice(0, 长度);
					if (评分数据.字[i].必为二码 || 数字二简.has(码)) {
						对照.push({ 原因: "数字二码" });
						continue;
					}
					if (编码.length === 2) {
						对照.push({ 原因: "两码全码" });
						continue;
					}
					if (全码集.has(码)) {
						对照.push({ 原因: "全码占位" });
						continue;
					}
					if (!字频[i]) {
						对照.push({ 原因: "零频" });
						continue;
					}
					if (长度 === 2 && 选项 && !选项.允许二简(i)) {
						对照.push({ 原因: "二简门槛" });
						continue;
					}
					试排.fill(0);
					计算首键最优简码(组, 评分数据, 全码, 试排, {
						...选项,
						限长: (j) => (j === i ? 长度 : 0),
					});
					if (试排[i] !== 长度) throw Error(`未能指定简码：${字}${码}`);
					const 新 = 损失(组, 试排);
					const 增键 = (新.码长 - 原.码长) * 10000,
						增重 = (新.重码 - 原.重码) * 10000;
					const 增量 = 增键 + λ * 增重;
					if (增量 < -1e-7) throw Error(`指定简码后目标反而改善：${字}${码}`);
					const 变动 = 组
						.filter((j) => 试排[j] !== 简长[j])
						.map((j) => {
							const 码 = 全码[j];
							return (
								字名(j) +
								" " +
								码.slice(0, 简长[j] || 码.length) +
								"→" +
								码.slice(0, 试排[j] || 码.length)
							);
						});
					对照.push({
						原因: 增量 < 1e-8 ? "并列择优" : 增键 < 1e-8 ? "选重" : "码长",
						增键,
						增重,
						变动,
					});
				}
				条目.push({
					字,
					声母: 码表行[i].声母,
					编码,
					频数: Number((字频[i] * 总频).toPrecision(15)),
					对照,
				});
			}
		}
		return 条目.sort((a, b) => b.频数 - a.频数);
	}
	const { 单字指数重码率: 单字实际指数选重率, ...其余指标 } = 导出指标;
	const 报告指标 = { ...其余指标, 单字实际指数选重率 };
	const 报告数据 = {
		编码条目: 生成编码诊断(),
		版本: 2 as const,
		来源: 快照路径,
		指标: 报告指标,
		按键分布,
		统计: {
			minimal字数: 权威码.size,
			字声母数: 码表行.length,
			字形数: 报告字形表.length,
			部件数: 输入.部件.length,
		},
		字根图: Object.fromEntries([...根图, ...单笔图]),
		部件顺序,
		精简集: 生成精简集(部件顺序, 精简候选),
		字形: 报告字形表,
		重码组: [...重码表]
			.sort(
				([甲码, 甲组], [乙码, 乙组]) =>
					乙组.length - 甲组.length || (甲码 < 乙码 ? -1 : Number(甲码 > 乙码)),
			)
			.map(([编码, 同组]) => {
				const { 成员, 位置 } = 确保存在(
					重码元素.get(编码),
					`报告缺少重码组：${编码}`,
				);
				return {
					编码,
					差异位置: 位置.flatMap((元素, i) => (元素.size > 1 ? [i + 1] : [])),
					成员: 同组.map((i) => ({
						id: 确保存在(成员.get(i), `重码组缺字：${码表行[i].字} ${编码}`),
						字: 码表行[i].字,
						声母: 码表行[i].声母,
					})),
				};
			}),
	};
	const 小鱼数据 = {
		version: 2,
		name: "冰雪飞花 beta",
		source: 快照路径,
		metrics: 导出指标,
		characters,
	};

	return { 报告数据, 导出指标, 小鱼数据, 部件排序键 };
}
type 复合体候选 = { id: string; 正部: number; 余部: string };

function 生成精简集(
	部件: readonly string[],
	复合体: readonly 复合体候选[],
): string[] {
	const 按正部 = new Map<number, 复合体候选[]>();
	const 余部首字 = new Map<string, 复合体候选>();
	for (const 字 of 复合体) {
		const 同正部 = 按正部.get(字.正部) ?? [];
		同正部.push(字);
		按正部.set(字.正部, 同正部);
		if (!余部首字.has(字.余部)) 余部首字.set(字.余部, 字);
	}
	const 匹配 = new Map<string, 复合体候选>();
	function 增广(同正部: readonly 复合体候选[], 已查余部: Set<string>): boolean {
		for (const 字 of 同正部) {
			if (已查余部.has(字.余部)) continue;
			已查余部.add(字.余部);
			const 原匹配 = 匹配.get(字.余部);
			if (!原匹配 || 增广(按正部.get(原匹配.正部) ?? [], 已查余部)) {
				匹配.set(字.余部, 字);
				return true;
			}
		}
		return false;
	}
	for (const 同正部 of 按正部.values()) 增广(同正部, new Set());

	const 保留 = new Set<string>();
	const 已匹配正部 = new Set<number>();
	for (const 字 of 匹配.values()) {
		保留.add(字.id);
		已匹配正部.add(字.正部);
	}
	for (const [正部, [首字]] of 按正部)
		if (!已匹配正部.has(正部)) 保留.add(首字.id);
	for (const [余部, 首字] of 余部首字) if (!匹配.has(余部)) 保留.add(首字.id);
	return [
		...部件,
		...复合体.filter((字) => 保留.has(字.id)).map((字) => 字.id),
	];
}

type 报告元素 = {
	label: string;
	name: string;
	key: string;
	colorRole: string;
};
type 报告字形 = {
	id: string;
	名称: string;
	别名: string[];
	minimal: string[];
	类别: "部件" | "复合体";
	正根位置?: "取前" | "取后" | "其他";
	余部拆分: 余部拆分 | "整字直取";
	笔顺: string;
	paths: string[];
	roots: { strokes: number[]; name: string; colorRole: string }[];
	作为部件的形码: string;
	完整拆分: { 名称: string; 键: string; 笔画: number[] }[];
	分部: { id: string; 正部: boolean }[];
	行: {
		字: string;
		拼音: string;
		编码: string;
		简码?: string;
		元素: 报告元素[];
		声母: string;
		重码同组: string[];
	}[];
};
function 生成基本拆分分页图(
	数据: 报告,
	部件排序键: readonly { id: string; 笔画名称: readonly 笔画名称[] }[],
): string {
	const 样式 = readFileSync(new URL("../index.css", import.meta.url), "utf8");
	// PDF 不解析 CSS 变量，与网页共用样式表中的拆分色序。
	const 基本拆分配色 = Array.from(
		样式.matchAll(/--split-\d+:\s*(#[\da-f]{6});/gi),
		([, 色]) => 色,
	);

	const 页宽 = 794;
	const 页高 = 1122;
	const 边距 = 28;
	const 间距 = 5;
	const 列数 = 6;
	const 栏宽 = (页宽 - 边距 * 2 - 间距 * (列数 - 1)) / 列数;
	const 部件大小 = 46;
	const 字根大小 = 18;
	const 根格宽 = 21;
	const 根格高 = 21;
	const 每行根数 = 3;
	const 内容顶 = 26;
	const 内容底 = 页高 - 28;
	const 区标题高 = 26;
	const 起笔名称 = ["横", "竖", "撇", "点", "折"];
	const 图形 = (
		横: number,
		纵: number,
		大小: number,
		笔画: string[],
		色: string[],
	) =>
		`<g transform="translate(${横} ${纵}) scale(${大小 / 100})" fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">\n${笔画.map((径, i) => `<path d="${转义XML(径)}" stroke="${色[i]}"/>`).join("")}</g>`;
	const 部件图解 = (项: 报告字形, 高: number, 字根图: 报告["字根图"]) => {
		const 笔画色 = 项.paths.map(() => "#a4aab3");
		const 根区高 = Math.ceil(项.完整拆分.length / 每行根数) * 根格高;
		const 根区顶 = (高 - 根区高) / 2;
		const 根格 = 项.完整拆分
			.map((根, i) => {
				const 色 = 基本拆分配色[i % 基本拆分配色.length];
				for (const 笔 of 根.笔画) 笔画色[笔] = 色;
				const 径 = 字根图[根.名称];
				if (!径) throw Error(`基本拆分 PDF 缺少字根图形：${项.id} ${根.名称}`);
				const 横 = 部件大小 + 6 + (i % 每行根数) * 根格宽;
				const 纵 =
					根区顶 + Math.floor(i / 每行根数) * 根格高 + (根格高 - 字根大小) / 2;
				return 图形(
					横,
					纵,
					字根大小,
					径,
					径.map(() => 色),
				);
			})
			.join("");
		return `${图形(0, (高 - 部件大小) / 2, 部件大小, 项.paths, 笔画色)}${根格}`;
	};

	const 字形 = new Map(数据.字形.map((项) => [项.id, 项]));
	type 部件项 = (typeof 部件排序键)[number] & { 字形: 报告字形 };
	const 部件区 = 起笔名称.map((): 部件项[] => []);
	for (const 键 of 部件排序键) {
		const 项 = 字形.get(键.id);
		if (!项) throw Error(`基本拆分 PDF 缺少部件：${键.id}`);
		if (项.完整拆分.length <= 1) continue;
		const 起笔 = 默认分类器[键.笔画名称[0]];
		if (!起笔) throw Error(`基本拆分 PDF 缺少首笔类别：${键.id}`);
		部件区[起笔 - 1].push({ ...键, 字形: 项 });
	}
	const 页面: string[][] = [[]];
	let 纵 = 内容顶;
	for (const [区号, 区] of 部件区.entries()) {
		区.sort(比较笔画顺序);
		for (let 起点 = 0; 起点 < 区.length; 起点 += 列数) {
			const 行 = 区.slice(起点, 起点 + 列数).map((项) => 项.字形);
			const 最大根数 = Math.max(...行.map((项) => 项.完整拆分.length));
			const 高 =
				Math.max(部件大小, Math.ceil(最大根数 / 每行根数) * 根格高) + 5;
			const 首行 = 起点 === 0;
			if (纵 + 高 + (首行 ? 区标题高 : 0) > 内容底) {
				页面.push([]);
				纵 = 内容顶;
			}
			const 本页 = 页面[页面.length - 1];
			if (首行) {
				本页.push(
					`<text x="${边距}" y="${纵 + 15}" font-size="14" font-weight="600" fill="#26394a">${起笔名称[区号]}起笔</text>`,
				);
				纵 += 区标题高;
			}
			for (const [列, 项] of 行.entries()) {
				const 横 = 边距 + 列 * (栏宽 + 间距);
				本页.push(
					`<g id="split-${转义XML(项.id)}" transform="translate(${横} ${纵})">${部件图解(项, 高, 数据.字根图)}</g>`,
				);
			}
			纵 += 高 + 间距;
		}
	}
	const 页序 = (i: number) => i * (页高 + 12);
	const 页标记 = 页面
		.map(
			(_, i) =>
				`<inkscape:page id="page-${i + 1}" x="0" y="${页序(i)}" width="${页宽}" height="${页高}"/>`,
		)
		.join("\n");
	const 内容 = 页面
		.map(
			(片段, i) =>
				`<g transform="translate(0 ${页序(i)})">${片段.join("\n")}</g>`,
		)
		.join("\n");
	return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="210mm" height="297mm" viewBox="0 0 ${页宽} ${页高}">
<sodipodi:namedview id="view">${页标记}</sodipodi:namedview>
<g font-family="PingFang SC, Noto Sans CJK SC, Source Han Sans SC, sans-serif">${内容}</g>
</svg>\n`;
}

// 前沿扩展和报告在独立的 Bun 子进程中执行，避免阻塞 Vite。
if (import.meta.main && process.argv[2] === "frontier") 扩展前沿();
if (import.meta.main && process.argv[2] === "report") {
	const 请求: 后处理请求 = JSON.parse(readFileSync(0, "utf8"));
	const 前沿 = 请求.前沿 ? 读取前沿点(请求.前沿) : undefined;
	const 快照路径 =
		前沿?.路径 ??
		(请求.解 === undefined
			? join(输出目录, "solution.json")
			: 请求.名称 || "本地解");
	const 解 =
		请求.解 === undefined
			? JSON.parse(readFileSync(快照路径, "utf8"))
			: 请求.解;
	let 选项: ReturnType<typeof 加权选项> | undefined;
	const 数据 = 准备导出(
		解,
		loadData(输出目录),
		前沿?.点.weight
			? (评分数据, 全码) => {
					const 纯码长 = 计算最优简码(评分数据, 全码);

					选项 = {
						...加权选项(评分数据, 全码, 纯码长, 前沿.点.rho ?? Infinity),
						比较: 加权比较(前沿.点.weight),
					};
					return 计算最优简码(评分数据, 全码, 选项);
				}
			: undefined,
	);
	const { 报告数据, 导出指标, 小鱼数据, 部件排序键 } = 生成报告(
		数据,
		快照路径,
		前沿,
		选项,
	);
	保存产物({
		...生成码表和字根表(数据),
		"splits.json": JSON.stringify(数据.导出拆分, null, 2),
		"分析.json": JSON.stringify(导出指标, null, 2),
		"feihua-beta.json": JSON.stringify(小鱼数据),
		"report.json": JSON.stringify(报告数据),
		"component-splits.pdf": 转换SVG(
			生成基本拆分分页图(报告数据, 部件排序键),
			"pdf",
		),
	});
}
