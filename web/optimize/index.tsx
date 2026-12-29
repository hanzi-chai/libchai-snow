import { useEffect, useState } from "react";
import { 实验面板, 持续 } from "../components/monitor";
import type { 监控 } from "./index";
export default function 页面() {
	const [名称, 选择] = useState(""),
		[d, 更新] = useState<监控>(),
		[错误, 告警] = useState(false);
	useEffect(() => {
		document.title = "冰雪 · 优化实验";
		const controller = new AbortController();
		let 当前 = 名称;
		let timer: number;
		async function refresh() {
			try {
				const res = await fetch(
					`/api/optimize?name=${encodeURIComponent(当前)}`,
					{
						signal: controller.signal,
					},
				);
				if (res.status === 404 && 当前 && !controller.signal.aborted) {
					当前 = "";
					选择("");
					更新(undefined);
					return;
				}
				if (!res.ok) throw Error();
				const data: 监控 = await res.json();
				if (controller.signal.aborted) return;
				// 首次看到可提议的实验后保持选中，避免新实验创建时切走正在填写的提议。
				if (
					!当前 &&
					"e" in data &&
					(data.e.deadline === null || data.e.deadline > data.now)
				)
					当前 = data.e.name;
				更新(data);
				告警(false);
			} catch {
				if (!controller.signal.aborted) 告警(true);
			} finally {
				if (!controller.signal.aborted)
					timer = window.setTimeout(refresh, 3000);
			}
		}
		refresh();
		return () => {
			controller.abort();
			window.clearTimeout(timer);
		};
	}, [名称]);
	const e = d && "e" in d ? d.e : null;
	return (
		<>
			<header className="page-header">
				<h1>冰雪 · 优化实验</h1>
				<div className="summary">
					所选实验的资源和进展 · 每 3 秒刷新
					{e && <span title={e.hash}>问题版本 {e.hash.slice(0, 12)}</span>}
				</div>
			</header>
			<nav className="toolbar">
				{e && (
					<>
						<label style={{ maxWidth: "100%" }}>
							实验
							<select
								style={{ minWidth: 0 }}
								value={e.name}
								onChange={(a) => 选择(a.target.value)}
							>
								{d?.experiments.map((x) => (
									<option key={x.name} value={x.name}>
										{x.name} · {x.scheme} ·{" "}
										{new Date(x.created).toLocaleString("zh-CN")}
									</option>
								))}
							</select>
						</label>
						<span>
							{e.deadline
								? e.deadline <= Date.now()
									? "已截止"
									: `剩余 ${持续(e.deadline - Date.now())}`
								: "不限时"}
						</span>
					</>
				)}
				{错误 && <strong role="alert">连接中断，正在重试</strong>}
			</nav>
			{d && "e" in d ? (
				<实验面板 {...d} />
			) : (
				<main className="workspace">
					{d ? (
						<p>
							还没有实验。在仓库根目录运行{" "}
							<code>bun run experiment NAME create example</code>，将 NAME
							换为实验名称。
						</p>
					) : (
						"正在读取实验…"
					)}
				</main>
			)}
		</>
	);
}
