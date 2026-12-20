import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type 单根 = { id: string; 候选键: string; 路径: string[] };
export function 斜线段(路径: string[]) {
	const 段 = 路径.flatMap((d, i) => {
		const 指令 = d.match(/[MLC][^MLC]*/g);
		if (!指令 || 指令.join("") !== d || !d.startsWith("M")) throw Error(d);
		let x = 0,
			y = 0;
		return 指令.flatMap((s, j) => {
			const 数 = s.slice(1).trim().split(/\s+/).map(Number);
			if (
				数.length !== (s.startsWith("C") ? 6 : 2) ||
				!数.every(Number.isFinite)
			)
				throw Error(s);
			const [u, v] = 数.slice(-2);
			const 中点 =
				数.length === 6 ? (x + 3 * 数[0] + 3 * 数[2] + u) / 8 : (x + u) / 2;
			const 项 = { 笔: i + 1, 段: j, x, y, u, v, 中点 };
			x = u;
			y = v;
			return j ? [项] : [];
		});
	});
	const X = 段.flatMap((s) => [s.x, s.u]),
		Y = 段.flatMap((s) => [s.y, s.v]);
	const 左 = Math.min(...X),
		宽 = Math.max(...X) - 左,
		高 = Math.max(...Y) - Math.min(...Y);
	return 段
		.filter(({ x, y, u, v, 中点 }) => {
			const [右上, 左下] = y < v ? [x, u] : [u, x];
			return (
				宽 > 0 &&
				高 > 0 &&
				右上 >= 左 + (宽 * 2) / 3 &&
				左下 <= 左 + 宽 / 3 &&
				右上 - 左下 >= 宽 * 0.45 &&
				Math.abs(v - y) >= 高 * 0.8 &&
				右上 - 中点 >= (右上 - 左下) / 4
			);
		})
		.map(({ 笔, 段 }) => ({ 笔, 段 }));
}

const 模型 = "gpt-6.2-sol";
export async function 批注(
	目录: string,
	任务: 单根[],
	并发: number,
	组大小 = 1,
) {
	if (!Number.isInteger(组大小) || 组大小 < 1 || 组大小 > 4)
		throw Error("每组应为 1 至 4 根");
	const 分组 = Array.from({ length: Math.ceil(任务.length / 组大小) }, (_, i) =>
		任务.slice(i * 组大小, (i + 1) * 组大小),
	);
	if (!Number.isInteger(并发) || 并发 < 1) throw Error("并发数应为正整数");
	const 指引 = readFileSync(join(import.meta.dirname, "SHAPE.md"), "utf8");
	const 缓存 = join(目录, "codex");
	mkdirSync(缓存, { recursive: true });
	let 下标 = 0,
		完成 = 0;
	const 答案: string[] = [];
	const 失败: string[] = [];
	async function 单次(组: 单根[]) {
		const 图片 = 组.map(({ id }) => join(目录, "roots", `${id}.png`));
		const 数据 = 组.map(({ id, 候选键, 路径 }) => ({
			id,
			候选键,
			路径,
			斜线段: 斜线段(路径),
		}));
		const 小集合 = 组.every((t) => t.候选键.length === 8);
		const 规则 = 小集合
			? 指引.replace(/## 全集合另查的字符[\s\S]*?## 输出/, "## 输出")
			: 指引;
		const 提示 = `${规则}
不要使用工具或 Markdown。共 ${组.length} 张独立图片，以下 JSON 数组与图片严格同序。每根检查自己的全部候选键，包含旋转或反射后的大小写形似${小集合 ? "" : "，不能跳过全集合另查的字符"}。只输出 ${组.length} 行 TSV，理由简洁，只说明命中依据或主要排除原因。
${JSON.stringify(数据)}`;
		const 哈希 = createHash("sha256").update(模型).update(提示);
		for (const 图 of 图片) 哈希.update(readFileSync(图));
		const 摘要 = 哈希.digest("hex");
		const 文件 = join(缓存, `${组.map((t) => t.id).join("-")}.json`);
		if (existsSync(文件)) {
			const 旧 = JSON.parse(readFileSync(文件, "utf8"));
			if (旧.摘要 === 摘要) return 旧.行;
		}
		const 临时 = mkdtempSync(join(tmpdir(), "shape-"));
		try {
			const stdout = await new Promise<string>((成功, 失败) => {
				const 子进程 = execFile(
					"codex",
					[
						"exec",
						"--ignore-user-config",
						"--ephemeral",
						"--skip-git-repo-check",
						"-s",
						"read-only",
						"-m",
						模型,
						"-C",
						临时,
						...图片.flatMap((图) => ["-i", 图]),
						"--",
						提示,
					],
					{ cwd: 临时, timeout: 120000, maxBuffer: 2 ** 20 },
					(err, out, log) =>
						err ? 失败(new Error(log.slice(-500) || err.message)) : 成功(out),
				);
				子进程.stdin?.end();
			});
			const 行列 = stdout.trim().split(/\r?\n/);
			if (行列.length !== 组.length) throw Error(stdout);
			const 行 = 行列
				.map((原行, i) => {
					const { id, 候选键, 斜线段: 斜线 } = 数据[i];
					const [号, 键, 理由, ...余] = 原行.split("\t");
					if (
						号 !== id ||
						!键 ||
						!理由?.trim() ||
						余.length ||
						(键 !== "-" && [...键].some((k) => !候选键.includes(k))) ||
						(!斜线.length && 键.includes("/"))
					)
						throw Error(原行);
					const 有序键 =
						键 === "-"
							? "-"
							: [...候选键].filter((k) => 键.includes(k)).join("");
					return [id, 有序键, 理由.trim()].join("\t");
				})
				.join("\n");
			writeFileSync(文件, JSON.stringify({ 模型, 摘要, 行 }));
			return 行;
		} finally {
			rmSync(临时, { recursive: true, force: true });
		}
	}
	async function 工作者() {
		while (下标 < 分组.length) {
			const i = 下标++,
				组 = 分组[i];
			const 组号 = 组.map((t) => t.id).join(",");
			for (let n = 0; n < 3; n++) {
				try {
					答案[i] = await 单次(组);
					完成 += 组.length;
					console.log(完成, 组号);
					break;
				} catch (e) {
					const 错误 = e as Error & { stderr?: string };
					console.error(组号, (错误.stderr || 错误.message).slice(-500));
					if (n === 2) 失败.push(组号);
					else await new Promise((r) => setTimeout(r, 2000 * (n + 1)));
				}
			}
			if (失败.length >= 3) return;
		}
	}
	await Promise.all(
		Array.from({ length: Math.min(并发, 分组.length) }, 工作者),
	);
	if (失败.length) throw Error(`未完成，重跑可续传 ${失败.join(" ")}`);
	return `${答案.join("\n")}\n`;
}
