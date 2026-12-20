import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router";
import { 导出文件 } from "../exports";
import { 求解报告 } from "./results";

const root = document.getElementById("app");
const data = document.getElementById("data");
if (root && data)
	createRoot(root).render(
		<HashRouter>
			<header className="page-header">
				<h1>飞花 · 求解报告</h1>
			</header>
			<main className="workspace">
				<div className="行">
					{Object.entries(导出文件)
						.filter(([名]) => 名 !== "report.html")
						.map(([名, 标题]) => (
							<a href={名} key={名}>
								{标题}
							</a>
						))}
				</div>
				<求解报告 数据={JSON.parse(data.textContent)} />
			</main>
		</HashRouter>,
	);
