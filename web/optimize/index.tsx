import { useEffect, useState } from "react";
import { 实验面板, 持续 } from "../components/monitor";
import type { 监控 } from "./index";
export default function 页面() {
	const [id, 选择] = useState(0),
		[d, 更新] = useState<监控>(),
		[错误, 告警] = useState(false);
	useEffect(() => {
		document.title = "冰雪 · 优化实验";
		const controller = new AbortController();
		let timer: number;
		async function refresh() {
			try {
				const res = await fetch(`/api/optimize?id=${id}`, {
					signal: controller.signal,
				});
				if (!res.ok) throw Error();
				更新(await res.json());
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
	}, [id]);
	const e = d && "e" in d ? d.e : null;
	return (
		<>
			<header className="page-header">
				<h1>冰雪 · 优化实验</h1>
				<div className="summary">
					本机资源汇总 · 每 3 秒刷新
					{e && <span title={e.hash}>问题版本 {e.hash.slice(0, 12)}</span>}
				</div>
			</header>
			<nav className="toolbar">
				{e && (
					<>
						<label>
							实验
							<select
								value={e.id}
								onChange={(a) => 选择(Number(a.target.value))}
							>
								{d?.experiments.map((x) => (
									<option key={x.id} value={x.id}>
										#{x.id} · {x.scheme} ·{" "}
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
							<code>bun run experiment create feihua</code> 后，这里会自动刷新。
						</p>
					) : (
						"正在读取实验…"
					)}
				</main>
			)}
		</>
	);
}
