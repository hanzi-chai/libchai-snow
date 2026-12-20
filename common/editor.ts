import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { createServer } from "vite";

export async function 启动编辑器(
	方案: string,
	port: number,
	打开: boolean,
	处理: (
		请求: IncomingMessage,
		响应: ServerResponse,
		路径: string,
	) => Promise<unknown>,
) {
	const 地址 = `http://localhost:${port}/${方案}`;
	const 前缀 = `/api/${方案}`;
	const 主机 = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
	const 服务 = await createServer({
		root: resolve(import.meta.dirname, ".."),
		server: {
			port,
			host: "127.0.0.1",
			strictPort: true,
			open: 打开 ? 地址 : false,
			cors: false,
		},
		plugins: [
			{
				name: "scheme-editor",
				configureServer(server) {
					server.middlewares.use("/api", async (req, res) => {
						const path = req.originalUrl?.split("?")[0] ?? "";
						res.setHeader("Cache-Control", "no-store");
						if (!path.startsWith(`${前缀}/`)) return res.writeHead(404).end();
						if (
							!主机.has(req.headers.host ?? "") ||
							(req.method === "POST" &&
								(req.headers.origin !== `http://${req.headers.host}` ||
									req.headers["content-type"] !== "application/json"))
						)
							return res.writeHead(403).end();
						await 处理(req, res, path.slice(前缀.length));
					});
				},
			},
		],
	});
	await 服务.listen();
	console.log(`编辑器 ${地址}`);
}
