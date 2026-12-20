import { execFile } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { basename, join } from "node:path";
import { type 后处理请求, 导出文件 } from "./exports";

export function 创建后处理接口(目录: string) {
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
			const 参数 = [join(import.meta.dirname, "postprocess.ts")];
			if (前沿) 参数.push("--frontier");
			else if (解 !== undefined)
				参数.push("--stdin", `--solution=${basename(名称 || "本地解.json")}`);
			else if (!existsSync(join(目录, "solution.json")))
				throw Error("未找到 feihua/output/solution.json，请选择解文件。");
			运行中 = true;
			try {
				await new Promise<void>((成功, 失败) => {
					const 子进程 = execFile(
						process.execPath,
						参数,
						(错误, _输出, 诊断) =>
							错误 ? 失败(Error(诊断.trim() || 错误.message)) : 成功(),
					);
					子进程.stdin?.end(JSON.stringify(前沿 ?? 解));
				});
			} finally {
				运行中 = false;
			}
		},
	};
}
