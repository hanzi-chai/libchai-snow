import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
	isMainThread,
	parentPort,
	Worker,
	workerData,
} from "node:worker_threads";
import {
	分析解,
	取字根,
	基础根,
	基础根键,
	声键,
	字根上限,
	形码号,
	形键,
	拆分部件,
	type 数据,
	码空间大小,
	type 解,
	读取数据,
	读取解,
} from "./score.ts";

class 随机数 {
	constructor(private 状态: number) {
		this.状态 = 状态 >>> 0 || 0x9e3779b9;
	}

	取小数() {
		this.状态 ^= this.状态 << 13;
		this.状态 ^= this.状态 >>> 17;
		this.状态 ^= this.状态 << 5;
		return (this.状态 >>> 0) / 0x100000000;
	}

	取整数(上限: number) {
		return Math.floor(this.取小数() * 上限);
	}
}

function 冷启动(数据: 数据, 随机: 随机数): 解 {
	return {
		finals: 数据.finals.map(() => 随机.取整数(10)),
		tones: [0, 1, 2, 随机.取整数(3), 随机.取整数(3)],
		roots: 数据.roots.map((_, i) => 基础根键[i] ?? null),
	};
}

function 复制解(决策: 解): 解 {
	return {
		finals: [...决策.finals],
		tones: [...决策.tones],
		roots: [...决策.roots],
	};
}

function 反向索引(长度: number, 关联: Iterable<Iterable<number>>) {
	const 依赖: number[][] = Array.from({ length: 长度 }, () => []);
	let i = 0;
	for (const 各项 of 关联) {
		for (const 项 of new Set(各项)) 依赖[项].push(i);
		i++;
	}
	return 依赖;
}

type 根变动 = [number, string | null];

class 搜索状态 {
	readonly 部件拆分: number[][];
	readonly 字码: number[][];
	readonly 字形码: number[][];
	readonly 字的部件: number[][];
	readonly 部件可选根: number[][];
	readonly 声码: number[];
	readonly 码频 = new Uint32Array(码空间大小);
	readonly 韵依赖: number[][];
	readonly 调依赖: number[][];
	readonly 根依赖: number[][];
	readonly 部件依赖: number[][];
	readonly 可选多笔根: number[];
	readonly 已启用多笔根 = new Set<number>();
	private readonly 待更新字 = new Set<number>();
	选重 = 0;

	constructor(
		readonly 数据: 数据,
		readonly 决策: 解,
	) {
		this.部件拆分 = 数据.components.map((件) =>
			拆分部件(件.candidates, 决策.roots),
		);
		this.字码 = 数据.chars.map(() => []);
		this.字形码 = 数据.chars.map(() => []);
		this.声码 = 数据.initials.map(([, 键]) => 声键.indexOf(键) * 30);
		this.韵依赖 = 反向索引(
			数据.finals.length,
			数据.chars.map((字) => 字.readings.map(([, 韵]) => 韵)),
		);
		this.调依赖 = 反向索引(
			5,
			数据.chars.map((字) => 字.readings.map(([, , 调]) => 调)),
		);
		this.字的部件 = 数据.chars.map((字) => [
			...new Set(字.glyphs.flatMap((形) => 形.parts.flat())),
		]);
		this.部件依赖 = 反向索引(数据.components.length, this.字的部件);
		this.部件可选根 = 数据.components.map((件) => [
			...new Set(件.candidates.flat().filter((根) => 根 >= 基础根.length)),
		]);
		this.根依赖 = 反向索引(
			数据.roots.length,
			数据.components.map((件, i) =>
				this.部件依赖[i].length ? 件.candidates.flat() : [],
			),
		);
		this.可选多笔根 = 数据.roots.flatMap((_, i) =>
			i >= 基础根.length && this.根依赖[i].length ? [i] : [],
		);
		for (let 根 = 基础根.length; 根 < 决策.roots.length; 根++) {
			if (决策.roots[根] !== null) this.已启用多笔根.add(根);
		}
		for (const [i] of 数据.chars.entries()) this.更新字码(i, true);
	}

	private 更新字码(i: number, 重算形码: boolean) {
		const 码表 = this.字码[i];
		for (const 码 of 码表) {
			if (--this.码频[码] > 0) this.选重--;
		}
		码表.length = 0;
		const { glyphs, readings } = this.数据.chars[i];
		const 形码 = this.字形码[i];
		if (重算形码) {
			for (const [位, 形] of glyphs.entries())
				形码[位] = 形码号(取字根(形, this.部件拆分), this.决策.roots);
		}
		for (const [声, 韵, 调] of readings) {
			const 音 =
				(this.声码[声] + 10 * this.决策.tones[调] + this.决策.finals[韵]) << 9;
			for (const 形 of 形码) {
				const 码 = 音 + 形;
				if (码表.includes(码)) continue;
				码表.push(码);
				if (this.码频[码]++ > 0) this.选重++;
			}
		}
	}

	private 重算(重算形码: boolean) {
		for (const 字 of this.待更新字) this.更新字码(字, 重算形码);
		this.待更新字.clear();
	}

	改音<T>(布局: T[], 依赖: number[][], 位: number, 值: T, 交换?: number) {
		const 原 = 布局[位];
		if (原 === 值) return;
		布局[位] = 值;
		for (const 字 of 依赖[位]) this.待更新字.add(字);
		if (交换 !== undefined) {
			布局[交换] = 原;
			for (const 字 of 依赖[交换]) this.待更新字.add(字);
		}
		this.重算(false);
	}

	改根(变动: readonly 根变动[]) {
		const 待重拆 = new Set<number>();
		for (const [根, 键] of 变动) {
			const 原 = this.决策.roots[根];
			this.决策.roots[根] = 键;
			if (原 === null || 键 === null) {
				if (键 === null) this.已启用多笔根.delete(根);
				else this.已启用多笔根.add(根);
				for (const 件 of this.根依赖[根]) 待重拆.add(件);
			} else {
				for (const 件 of this.根依赖[根]) {
					if (!this.部件拆分[件].includes(根)) continue;
					for (const 字 of this.部件依赖[件]) this.待更新字.add(字);
				}
			}
		}
		for (const 件 of 待重拆) {
			const 旧拆 = this.部件拆分[件];
			const 新拆 = 拆分部件(
				this.数据.components[件].candidates,
				this.决策.roots,
			);
			if (新拆.length === 旧拆.length && 新拆.every((项, i) => 项 === 旧拆[i]))
				continue;
			this.部件拆分[件] = 新拆;
			for (const 字 of this.部件依赖[件]) this.待更新字.add(字);
		}
		this.重算(true);
	}

	抽重码字(随机: 随机数) {
		for (let 次 = 0; 次 < 40; 次++) {
			const 字 = 随机.取整数(this.字码.length);
			if (this.字码[字].some((码) => this.码频[码] > 1)) return 字;
		}
		return undefined;
	}
}

function 试音<T>(
	状态: 搜索状态,
	随机: 随机数,
	布局: T[],
	依赖: number[][],
	值域: readonly T[],
) {
	const 位 = 随机.取整数(布局.length);
	const 原 = 布局[位];
	const 交换 = 随机.取小数() < 0.25 ? 随机.取整数(布局.length) : undefined;
	const 值 = 交换 === undefined ? 值域[随机.取整数(值域.length)] : 布局[交换];
	if (原 === 值) return;
	状态.改音(布局, 依赖, 位, 值, 交换);
	return () => 状态.改音(布局, 依赖, 位, 原, 交换);
}

const 列域 = Array.from({ length: 10 }, (_, i) => i);
const 行域 = [0, 1, 2];

function 试改根(状态: 搜索状态, 变动: 根变动[]) {
	if (变动.every(([根, 键]) => 状态.决策.roots[根] === 键)) return;
	const 回滚 = 变动.map(([根]): 根变动 => [根, 状态.决策.roots[根]]).reverse();
	状态.改根(变动);
	return () => 状态.改根(回滚);
}

function 可替换根(状态: 搜索状态, 截止: number) {
	const 原分 = 状态.选重;
	const 报价: { 根: number; 增量: number }[] = [];
	for (const 根 of [...状态.已启用多笔根]) {
		if (Date.now() >= 截止) break;
		const 回滚 = 试改根(状态, [[根, null]]);
		报价.push({ 根, 增量: 状态.选重 - 原分 });
		回滚?.();
	}
	return 报价
		.sort((甲, 乙) => 甲.增量 - 乙.增量)
		.slice(0, 8)
		.map(({ 根 }) => 根);
}

function 试变动(状态: 搜索状态, 随机: 随机数, 低代价: number[]) {
	const { 决策 } = 状态;
	const 分支 = 随机.取小数();
	if (分支 < 0.15 || !状态.可选多笔根.length)
		return 试音(状态, 随机, 决策.finals, 状态.韵依赖, 列域);
	if (分支 < 0.17) return 试音(状态, 随机, 决策.tones, 状态.调依赖, 行域);
	const 已启用 = [...状态.已启用多笔根];
	const 键 = 形键[随机.取整数(形键.length)];
	if (分支 < 0.37 && 已启用.length) {
		const 根 = 已启用[随机.取整数(已启用.length)];
		const 邻 = 已启用[随机.取整数(已启用.length)];
		if (随机.取小数() < 0.2)
			return 试改根(状态, [
				[根, 决策.roots[邻]],
				[邻, 决策.roots[根]],
			]);
		return 试改根(状态, [[根, 键]]);
	}

	let 候选 = 状态.可选多笔根;
	if (随机.取小数() < 0.75) {
		const 字 = 状态.抽重码字(随机);
		if (字 !== undefined) {
			const 部件 = 状态.字的部件[字];
			const 局部根 = 状态.部件可选根[部件[随机.取整数(部件.length)]];
			if (局部根.length) 候选 = 局部根;
		}
	}
	const 根 = 候选[随机.取整数(候选.length)];
	const 变动: 根变动[] = [[根, 键]];
	if (决策.roots[根] === null && 已启用.length === 字根上限 - 基础根.length) {
		const 近似最优 = 低代价[随机.取整数(低代价.length)];
		const 换出 =
			随机.取小数() < 0.86 && 状态.已启用多笔根.has(近似最优)
				? 近似最优
				: 已启用[随机.取整数(已启用.length)];
		变动.unshift([换出, null]);
	}
	return 试改根(状态, 变动);
}

type 纪录 = { 解: 解; 选重: number };
type 搜索参数 = {
	输入: 数据;
	种子: number;
	热启动?: 解;
	开始: number;
	截止: number;
	编号: number;
};

async function 搜索(
	参数: 搜索参数,
	上报: (纪录: 纪录) => void,
	查榜: () => 纪录 | undefined,
) {
	const { 输入, 种子, 热启动, 开始, 截止, 编号 } = 参数;
	const 随机 = new 随机数(种子);
	let 状态 = new 搜索状态(输入, 热启动 ? 复制解(热启动) : 冷启动(输入, 随机));
	let 最优: 纪录 = { 解: 复制解(状态.决策), 选重: 状态.选重 };
	let 下次报价 = 0;
	let 低代价: number[] = [];
	let 下次查榜 = 开始 + (截止 - 开始) * 0.22;
	while (最优.选重 > 0 && Date.now() < 截止) {
		const 现在 = Date.now();
		const 进度 = Math.max(0, (现在 - 开始) / (截止 - 开始));
		const 温度 = (编号 % 3 === 0 ? 2.7 : 1.6) * (1 - 进度) ** 2.4 + 0.12;
		if (现在 >= 下次查榜 && 编号 % 5 !== 0) {
			上报(最优);
			const 榜首 = 查榜();
			if (榜首 && 榜首.选重 < 最优.选重) {
				状态 = new 搜索状态(输入, 复制解(榜首.解));
				最优 = 榜首;
				下次报价 = 0;
			}
			下次查榜 = 现在 + 2300 + 随机.取整数(1800);
		}
		if (现在 >= 下次报价) {
			低代价 = 可替换根(状态, 截止);
			下次报价 = 现在 + 220;
		}
		const 让出时间 = Math.min(现在 + 18, 截止);
		while (Date.now() < 让出时间) {
			const 原 = 状态.选重;
			const 回滚 = 试变动(状态, 随机, 低代价);
			if (!回滚) continue;
			const 增量 = 状态.选重 - 原;
			if (增量 > 0 && 随机.取小数() >= Math.exp(-增量 / 温度)) 回滚();
			if (状态.选重 < 最优.选重)
				最优 = { 解: 复制解(状态.决策), 选重: 状态.选重 };
		}
		await new Promise<void>((继续) => setImmediate(继续));
	}
	上报(最优);
	return 最优;
}

async function 并行搜索(参数: 搜索参数, 线程数: number) {
	if (线程数 === 1 || 参数.截止 === 参数.开始)
		return 搜索(
			参数,
			() => {},
			() => undefined,
		);
	const 工作线程 = new Set<Worker>();
	let 最优: 纪录 | undefined;
	try {
		await Promise.all(
			Array.from(
				{ length: 线程数 },
				(_, 编号) =>
					new Promise<void>((完成, 失败) => {
						const 线程 = new Worker(fileURLToPath(import.meta.url), {
							workerData: {
								...参数,
								编号,
								种子: (参数.种子 + Math.imul(编号, 0x9e3779b9)) >>> 0,
							},
						});
						工作线程.add(线程);
						let 已上报 = false;
						线程.on("message", (新解: 纪录) => {
							已上报 = true;
							if (最优 && 新解.选重 >= 最优.选重) return;
							最优 = 新解;
							for (const 邻 of 工作线程) if (邻 !== 线程) 邻.postMessage(新解);
						});
						线程.once("error", 失败);
						线程.once("exit", (状态) => {
							工作线程.delete(线程);
							if (状态 === 0 && 已上报) 完成();
							else 失败(Error(`二拼搜索线程异常退出（${状态}）`));
						});
					}),
			),
		);
		if (!最优) throw Error("二拼搜索没有返回有效解");
		return 最优;
	} finally {
		await Promise.all([...工作线程].map((线程) => 线程.terminate()));
	}
}

function 预算秒数(文本: string) {
	const 匹配 = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/u.exec(文本);
	const 单位 = { ms: 0.001, s: 1, m: 60, h: 3600 };
	if (!匹配) throw Error(`无效的时间预算：${文本}`);
	const 秒 = Number(匹配[1]) * (单位[匹配[2] as keyof typeof 单位] ?? 1);
	if (!Number.isFinite(秒)) throw Error(`无效的时间预算：${文本}`);
	return 秒;
}

async function 主程序() {
	const { values } = parseArgs({
		options: {
			input: { type: "string" },
			"problem-dir": { type: "string" },
			output: { type: "string", default: "output/snow2/solution.json" },
			seconds: { type: "string" },
			"time-budget": { type: "string" },
			seed: { type: "string", default: "42" },
			threads: { type: "string", short: "t", default: "10" },
			init: { type: "string" },
		},
	});
	if (
		(values.input && values["problem-dir"]) ||
		(values.seconds && values["time-budget"])
	)
		throw Error("数据路径与时间预算分别只需指定一种参数");
	const 线程数 = Number(values.threads);
	if (
		!/^\d+$/u.test(values.threads) ||
		!Number.isSafeInteger(线程数) ||
		线程数 < 1
	)
		throw Error("线程数应为正整数");
	if (!/^\d+$/u.test(values.seed) || Number(values.seed) > 0xffffffff)
		throw Error("随机种子应为 0 至 4294967295 的整数");
	const 秒 = 预算秒数(values.seconds ?? values["time-budget"] ?? "60");
	const 输入路径 = resolve(
		values.input ??
			(values["problem-dir"] === undefined
				? "output/snow2/input.json"
				: join(values["problem-dir"], "data", "input.json")),
	);
	const 输出路径 = resolve(values.output);
	if (输出路径 === 输入路径) throw Error("解文件不能覆盖冻结输入");
	const 输入 = 读取数据(输入路径);
	const 热启动 = values.init ? 读取解(values.init, 输入) : undefined;
	const 开始 = Date.now();
	const 最优 = await 并行搜索(
		{
			输入,
			种子: Number(values.seed),
			热启动,
			开始,
			截止: 开始 + 1000 * 秒,
			编号: 0,
		},
		线程数,
	);
	const 结果 = 分析解(输入, 最优.解).结果;
	if (结果.objectives.total_collisions !== 最优.选重)
		throw Error("二拼搜索增量与完整评分不一致");
	mkdirSync(dirname(输出路径), { recursive: true });
	const 临时 = `${输出路径}.${process.pid}.tmp`;
	try {
		writeFileSync(临时, `${JSON.stringify(最优.解)}\n`);
		读取解(临时, 输入);
		renameSync(临时, 输出路径);
	} finally {
		rmSync(临时, { force: true });
	}
	console.log(JSON.stringify(结果, null, 2));
}

if (isMainThread) {
	await 主程序();
} else {
	const 端口 = parentPort;
	if (!端口) throw Error("二拼搜索线程缺少通信端口");
	let 榜首: 纪录 | undefined;
	端口.on("message", (新解: 纪录) => {
		if (!榜首 || 新解.选重 < 榜首.选重) 榜首 = 新解;
	});
	await 搜索(
		workerData as 搜索参数,
		(最优) => 端口.postMessage(最优),
		() => 榜首,
	);
	端口.close();
}
