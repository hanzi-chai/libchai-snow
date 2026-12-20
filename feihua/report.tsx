import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { 帕累托前沿 } from "./components/frontier";
import { use飞花 } from "./components/model";
import { 求解报告 } from "./components/results";
import { 导出文件, 请求后处理 } from "./exports";
import type { 报告 } from "./postprocess";
import "./report.css";

const 地址 = "/api/feihua/exports/";
async function 取报告(): Promise<报告 | undefined> {
	const r = await fetch(`${地址}report.json`);
	if (r.status === 204) return;
	if (!r.ok) throw Error(await r.text());
	return r.json();
}
export default function 结果页() {
	const [参数] = useSearchParams();
	const 前沿 = 参数.get("view") === "frontier";
	return (
		<>
			<nav className="行" aria-label="求解结果">
				<Link
					className="mode"
					aria-current={!前沿 ? "page" : undefined}
					to="?view=characters"
				>
					报告与后处理
				</Link>
				<Link
					className="mode"
					aria-current={前沿 ? "page" : undefined}
					to="?view=frontier"
				>
					帕累托前沿
				</Link>
			</nav>
			{前沿 ? <帕累托前沿 /> : <报告页 />}
		</>
	);
}
function 报告页() {
	const { 数据, 忙 } = use飞花();
	const [结果, 更新] = useState<报告>();
	const [文件, 选择] = useState<File>();
	const [处理中, 等待] = useState(false);
	const [消息, 提示] = useState("读取报告中…");
	useEffect(() => {
		取报告()
			.then((x) => {
				更新(x);
				提示(x ? "" : "还没有报告。选择与当前输入对应的解文件，或使用默认解。");
			})
			.catch((e) => 提示(String(e)));
	}, []);
	async function 生成() {
		等待(true);
		提示("正在核对编码、生成报告与字根图，请稍候…");
		try {
			const 解 = 文件 ? JSON.parse(await 文件.text()) : undefined;
			await 请求后处理(数据.归并编辑.版本, { 解, 名称: 文件?.name });
			更新(await 取报告());
			提示("后处理完成，已写入 feihua/output/");
		} catch (e) {
			提示(String(e));
		} finally {
			等待(false);
		}
	}
	return (
		<>
			<section className="card card-body">
				<h2>后处理</h2>
				<p className="muted">
					默认读取
					feihua/output/solution.json。选择其他解不会覆盖默认解，成功后会替换上次的报告、码表和图表。
				</p>
				<div className="行">
					<input
						type="file"
						aria-label="选择解文件"
						accept=".json"
						disabled={处理中}
						onChange={(e) => 选择(e.target.files?.[0])}
					/>
					<button
						type="button"
						className="主"
						disabled={忙 || 处理中}
						onClick={生成}
					>
						{处理中 ? "生成中…" : "生成报告与导出文件"}
					</button>
					<output>{消息}</output>
				</div>
				{结果 && (
					<div className="行">
						下载{" "}
						{Object.entries(导出文件).map(([文件, 名]) => (
							<a key={文件} download={文件} href={地址 + 文件}>
								{名}
							</a>
						))}
					</div>
				)}
			</section>
			{结果 && <求解报告 数据={结果} />}
		</>
	);
}
