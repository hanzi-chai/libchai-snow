import type { 监控 } from "../optimize/index.ts";

const 指标名: Record<string, string> = {
	lse: "综合损失",
	character_exponential_collision_rate: "单字指数选重率",
	word_collision_rate: "词重码率",
	balanced_average_code_length: "均衡码长",
	mixed_equivalence: "混合当量",
};
const 状态: Record<string, string> = {
	queued: "排队",
	running: "运行中",
	done: "完成",
	stopping: "停止中",
	failed: "失败",
	memory: "超过内存",
	timeout: "超时",
	cancelled: "已取消",
	"log-limit": "日志超限",
};
const 时间 = (ms: number) =>
	new Date(ms).toLocaleTimeString("zh-CN", { hour12: false });
export function 持续(ms: number) {
	const s = Math.max(0, Math.floor(ms / 1000));
	return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
		.map((x) => String(x).padStart(2, "0"))
		.join(":");
}
type 已有实验 = Extract<监控, { e: unknown }>;
function 走势({ curve, e, now }: 已有实验) {
	if (!curve.length) return <p className="muted">还没有通过评分的解。</p>;
	const first = curve[0],
		last = curve[curve.length - 1];
	const end = Math.max(last.created, Math.min(now, e.deadline ?? now));
	const x = (t: number) =>
		10 + (780 * (t - first.created)) / Math.max(end - first.created, 1);
	const y = (n: number) =>
		10 + (86 * (first.loss - n)) / (first.loss - last.loss || 1);
	return (
		<figure>
			<svg
				aria-label="历史最佳损失"
				viewBox="0 0 800 110"
				role="img"
				preserveAspectRatio="none"
			>
				{[10, 53, 96].map((v) => (
					<path key={v} d={`M10 ${v}H790`} stroke="var(--line)" />
				))}
				<path
					fill="none"
					stroke="#147566"
					strokeWidth="2.6"
					d={
						`M10 ${y(first.loss)}` +
						curve
							.slice(1)
							.map((r) => `H${x(r.created)}V${y(r.loss)}`)
							.join("") +
						"H790"
					}
				/>
				{curve.map((r) => (
					<circle
						key={r.id}
						cx={x(r.created)}
						cy={y(r.loss)}
						r="3"
						fill="#147566"
					>
						<title>{`#${r.id} · ${new Date(r.created).toLocaleString("zh-CN")} · ${r.loss}`}</title>
					</circle>
				))}
			</svg>
			<figcaption>
				<span>
					首解 {first.loss.toFixed(6)} · {时间(first.created)}
				</span>
				<span>
					最佳 {last.loss.toFixed(6)} · {时间(last.created)}
				</span>
				<span>最佳已保持 {持续(end - last.created)}</span>
			</figcaption>
		</figure>
	);
}
export function 实验面板(d: 已有实验) {
	const { e, best, capacity: c, usage: u, count, jobs, lineages } = d;
	const 谱系数 = lineages.filter((r) => r.lineage !== null).length;
	const 任务有谱系 = jobs.some((j) => j.lineage !== null);
	const keys = Object.keys(best[0]?.objectives ?? {}).filter(
		(k) =>
			k !== e.metric && (e.scheme !== "feihua" || Object.hasOwn(指标名, k)),
	);
	const 目标 = 指标名[e.metric] ?? e.metric;
	return (
		<main className="workspace monitor">
			<div className="meter-row">
				{(
					[
						["预留 CPU 线程", u.cpu, c.cpu],
						["GPU 任务", u.gpu, c.gpu],
						["预留内存 · GiB", u.memory / 1024, c.memory / 1024],
					] as const
				).map(([title, v, max]) => (
					<section key={title}>
						<h4>{title}</h4>
						<strong>
							{+v.toFixed(2)} / {+max.toFixed(2)}
						</strong>
						<progress value={v} max={max} />
					</section>
				))}
				<section>
					<h4>运行任务总 RSS</h4>
					<strong>{(u.rss / 1024).toFixed(2)} GiB</strong>
				</section>
			</div>
			<section>
				<h2>
					最佳成绩 · {目标} ↓{" "}
					<small>
						已收录 {count} 份解，改善 {Math.max(0, d.curve.length - 1)} 次
					</small>
				</h2>
				<走势 {...d} />
			</section>
			{谱系数 > 0 && (
				<section>
					<details key={e.id} open={lineages.length <= 8}>
						<summary>
							谱系进展 <small>已标注 {谱系数} 个谱系</small>
						</summary>
						<table>
							<thead>
								<tr>
									<th>谱系</th>
									<th>最佳解</th>
									<th>{目标} ↓</th>
									<th title="同一解可以计入多个谱系">提交 / 谱系内去重解</th>
									<th>任务数</th>
									<th>预留 CPU 线程时</th>
									<th>预留 GPU 小时</th>
								</tr>
							</thead>
							<tbody>
								{lineages.map((r) => (
									<tr key={r.lineage ?? ""}>
										<td>{r.lineage ?? "未标注"}</td>
										<td>{r.best ? `#${r.best.id}` : "—"}</td>
										<td>{r.best?.loss.toFixed(7) ?? "—"}</td>
										<td>
											{r.submissions} / {r.solutions}
										</td>
										<td>{r.jobs}</td>
										<td>{r.cpuHours.toFixed(3)}</td>
										<td>{r.gpuHours.toFixed(3)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</details>
				</section>
			)}
			<section>
				<h2>
					任务{" "}
					<small>
						共 {d.jobCount} 条，优先显示运行中和排队的任务，最多 100 条
					</small>
				</h2>
				{!jobs.length ? (
					<p className="muted">还没有提交任务。</p>
				) : (
					<table>
						<thead>
							<tr>
								{[
									"编号",
									"程序",
									...(任务有谱系 ? ["谱系"] : []),
									"状态",
									"耗时",
									"线程",
									"CPU 占用",
									"GPU",
									"RSS / 峰值 MiB",
									"预算 MiB",
								].map((k) => (
									<th key={k}>{k}</th>
								))}
							</tr>
						</thead>
						<tbody>
							{jobs.map((j) => (
								<tr key={j.id}>
									<td>#{j.id}</td>
									<td>{j.command}</td>
									{任务有谱系 && <td>{j.lineage ?? "—"}</td>}
									<td data-state={j.state}>{状态[j.state] ?? j.state}</td>
									<td>
										{j.started ? 持续((j.finished ?? d.now) - j.started) : "—"}
									</td>
									<td>{j.cpu}</td>
									<td>{j.finished ? "—" : `${j.usage.toFixed(1)}%`}</td>
									<td>{j.gpu ? "是" : "—"}</td>
									<td>
										{Math.round(j.rss)} / {Math.round(j.peak)}
									</td>
									<td>{j.memory}</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</section>
			<section>
				<h2>
					解库 <small>按 {目标} 升序，最多 20 份</small>
				</h2>
				{best.length > 0 && (
					<table>
						<thead>
							<tr>
								<th>编号</th>
								<th>来源</th>
								<th>提交时间</th>
								<th>{目标}</th>
								{keys.map((k) => (
									<th key={k} title={k}>
										{指标名[k] ?? k}
									</th>
								))}
								<th>备注</th>
							</tr>
						</thead>
						<tbody>
							{best.map((r) => (
								<tr key={r.id}>
									<td>#{r.id}</td>
									<td>{r.source}</td>
									<td>{时间(r.created)}</td>
									<td>
										<b>{r.loss.toFixed(7)}</b>
									</td>
									{keys.map((k) => (
										<td key={k}>{r.objectives[k].toFixed(6)}</td>
									))}
									<td>{r.note}</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
				{!best.length && (
					<code>
						bun run solutions submit --experiment {e.id} solution.json
					</code>
				)}
			</section>
		</main>
	);
}
