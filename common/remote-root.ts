import {
	existsSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseEnv } from "node:util";
import {
	type 基本字形数据,
	type 基本部件数据,
	校验字库整数,
	格式化字形ID,
	type 矢量图形数据,
	规划新增字形ID,
	默认数据目录,
} from "hanzi-chai";

const 接口 = "https://api.chaifen.app/glyphs";
const 环境文件 = new URL("../../hanzi-chai/.env", import.meta.url);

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
		new URL("../../hanzi-chai/data/glyphs.json", import.meta.url),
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

export async function 收录字根(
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
