import { existsSync, readdirSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import Pages from "vite-plugin-pages";

const dirs = readdirSync(import.meta.dirname)
	.filter((方案) => existsSync(new URL(`./${方案}/index.tsx`, import.meta.url)))
	.map((方案) => ({ dir: 方案, filePattern: "*.tsx", baseRoute: 方案 }));

export default defineConfig({
	plugins: [
		react(),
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
		watch: { ignored: ["**/output/**"] },
		fs: {
			deny: [
				".env",
				".env.*",
				"*.{crt,pem}",
				"**/.git/**",
				"**/output/**",
				"**/*.{yaml,txt,lock}",
			],
		},
	},
	build: { outDir: "output/web", emptyOutDir: true },
	resolve: { dedupe: ["react", "react-dom"] },
});
