import { readFileSync } from "node:fs";

const 样式 = readFileSync(new URL("./report.css", import.meta.url), "utf8");
// PDF 不解析 CSS 变量，与网页共用样式表中的拆分色序。
export const 基本拆分配色 = Array.from(
	样式.matchAll(/--split-\d+:\s*(#[\da-f]{6});/gi),
	([, 色]) => 色,
);
