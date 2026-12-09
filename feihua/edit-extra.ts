import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { 下载字频, 准备飞花 } from "./preprocess.ts";

const 仓库 = fileURLToPath(new URL("../", import.meta.url));
process.chdir(仓库);
const 端口 = Number(process.argv[2] ?? 4185);
const 主机 = `127.0.0.1:${端口}`;
const 地址 = `http://${主机}`;
const 文件 = new URL("./extra.yaml", import.meta.url);
const 报告 = new URL("../output/feihua/index.html", import.meta.url);
const 字频 = await 下载字频();
let 可禁用 = new Set<string>();
let 版本 = "";

function 重建(禁用变更?: ReadonlyMap<string, boolean>) {
	const { 展示 } = 准备飞花(字频, true, { 禁用变更 });
	可禁用 = new Set(
		展示.字根.filter((根) => 根.备选).map((根) => 根.名称.slice(3)),
	);
	版本 = readFileSync(文件, "utf8");
}

createServer(async (请求, 响应) => {
	响应.setHeader("Cache-Control", "no-store");
	if (请求.headers.host !== 主机) {
		响应.writeHead(403).end();
		return;
	}
	try {
		if (请求.method === "GET" && 请求.url?.split("?")[0] === "/") {
			if (版本 !== readFileSync(文件, "utf8")) 重建();
			const html = readFileSync(报告, "utf8").replace(
				"<head>",
				'<head><meta name="extra-editor" content="local">',
			);
			响应
				.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
				.end(html);
			return;
		}
		if (请求.method !== "POST" || 请求.url !== "/extra") {
			响应.writeHead(404).end();
			return;
		}
		if (
			请求.headers.origin !== 地址 ||
			请求.headers["content-type"] !== "application/json"
		) {
			响应.writeHead(403).end();
			return;
		}
		let body = "";
		for await (const chunk of 请求) {
			body += chunk;
			if (body.length > 65536) {
				响应.writeHead(413).end();
				return;
			}
		}
		if (版本 !== readFileSync(文件, "utf8")) {
			响应.writeHead(409).end("extra.yaml 已变更，请刷新核查页后重试。");
			return;
		}
		const 状态 = JSON.parse(body);
		if (!状态 || typeof 状态 !== "object" || Array.isArray(状态))
			throw Error("禁用变更格式错误");
		const 变更 = new Map<string, boolean>();
		for (const [id, 禁用] of Object.entries(状态)) {
			if (
				!/^f[0-9a-f]{4}$/.test(id) ||
				typeof 禁用 !== "boolean" ||
				(禁用 && !可禁用.has(id))
			)
				throw Error(`不可编辑的动态字根：${id}`);
			变更.set(id, 禁用);
		}
		if (变更.size) 重建(变更);
		响应.writeHead(204).end();
	} catch (错误) {
		响应
			.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" })
			.end(错误 instanceof Error ? 错误.message : String(错误));
	}
}).listen(端口, "127.0.0.1", () =>
	console.log(`飞花字根编辑页：${地址}/#roots`),
);
