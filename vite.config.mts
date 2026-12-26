import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import Pages from "vite-plugin-pages";

const root = resolve(import.meta.dirname, "web");
const dirs = readdirSync(root)
	.filter((方案) => existsSync(resolve(root, 方案, "index.tsx")))
	.map((方案) => ({ dir: 方案, filePattern: "*.tsx", baseRoute: 方案 }));

export default defineConfig({
	root,
	plugins: [
		react(),
		{
			name: "feihua",
			apply: "serve",
			async configureServer({ middlewares }) {
				const { 创建飞花接口 } = await import("./web/feihua/index.ts");
				middlewares.use("/api/feihua", await 创建飞花接口());
			},
		},
		Pages({
			resolver: "react",
			dirs,
			importMode: "async",
			extendRoute(route, parent) {
				if (!parent) return { element: `/${route.path}/components/layout.tsx` };
			},
		}),
	],
	server: {
		host: "127.0.0.1",
		port: 4185,
		cors: false,
		watch: { ignored: ["**/output/**"] },
		fs: {
			deny: [
				".env",
				".env.*",
				"*.{crt,pem}",
				"**/.git/**",
				"**/web/feihua/index.ts",
				"**/output/**",
				"**/*.{yaml,txt,lock}",
			],
		},
	},
	build: { outDir: "../output/web", emptyOutDir: true },
	resolve: { dedupe: ["react", "react-dom"] },
});
