import { type FormEvent, useState } from "react";
import type { 监控 } from "../optimize/index.ts";

type 已有实验 = Extract<监控, { e: unknown }>;
type 方向 = 已有实验["research"]["directions"][number];
const 来源 = { human: "人工提议", agent: "Agent 提议", audit: "审计建议" };
const 状态 = {
	proposed: "待评估",
	active: "研究中",
	paused: "已暂停",
	closed: "已结束",
};
const 日期 = new Intl.DateTimeFormat("zh-CN", {
	month: "numeric",
	day: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
}).format;

function 提议({ experiment }: { experiment: string }) {
	const [内容, 输入] = useState("");
	const [提交中, 忙] = useState(false);
	const [消息, 提示] = useState("");
	const title = 内容.trim();
	async function 提交(e: FormEvent) {
		e.preventDefault();
		if (!title || 提交中 || title.length > 2000) return;
		忙(true);
		提示("");
		try {
			const res = await fetch("/api/optimize/directions", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ experiment, title }),
			});
			const data = await res.json();
			if (!res.ok) {
				提示(data.error || "未能提交，请稍后重试。");
				return;
			}
			输入("");
			提示(`已记录方向 #${data.id}，等待主 Agent 评估。`);
		} catch {
			提示("未收到确认，请在刷新后核对提议是否已记录。");
		} finally {
			忙(false);
		}
	}
	return (
		<form onSubmit={提交}>
			<textarea
				rows={2}
				aria-label="提议研究方向"
				placeholder="写下想验证的想法或发现的问题"
				disabled={提交中}
				value={内容}
				onChange={(e) => {
					输入(e.target.value);
					提示("");
				}}
			/>
			<button
				type="submit"
				className="主"
				disabled={提交中 || !title || title.length > 2000}
			>
				{提交中 ? "正在提交…" : "提交建议"}
			</button>
			<p role="status" className="muted">
				{title.length > 2000
					? "提议请控制在 2,000 字以内。"
					: 消息 ||
						`提交到实验「${experiment}」，由主 Agent 评估，不会直接启动任务。`}
			</p>
		</form>
	);
}

function 方向记录({ d }: { d: 方向 }) {
	return (
		<article>
			<div className="research-meta">
				<b>#{d.id}</b>
				<span data-state={d.state}>{状态[d.state]}</span>
				<span>{来源[d.source]}</span>
				<span>更新于 {日期(d.updated)}</span>
			</div>
			<p>{d.title}</p>
			{d.note && <p className="research-note">{d.note}</p>}
			{d.jobs > 0 && (
				<div className="research-meta">
					<span>
						{d.jobs} 项任务 · {d.running} 项运行中
					</span>
					<span>预留 CPU {d.cpuHours.toFixed(2)} 线程时</span>
					{d.gpuHours > 0 && <span>预留 GPU {d.gpuHours.toFixed(2)} 小时</span>}
					{d.best && (
						<span>
							最佳解 #{d.best.id} · {+d.best.loss.toFixed(7)}
						</span>
					)}
				</div>
			)}
		</article>
	);
}

export function 研究面板({ e, research, now }: 已有实验) {
	const { directions, audit } = research;
	const 截止 = e.deadline !== null && now >= e.deadline;
	const 当前 = directions.filter((d) => d.state !== "closed");
	const 已结束 = directions.filter((d) => d.state === "closed");
	const { active, due, last, nextAt } = audit;
	function 审计状态() {
		if (截止) return "实验已截止";
		if (due) return active ? "逾期未完成，待跟进" : "已到期，待发起";
		if (nextAt !== null)
			return `${active ? "跟进时间" : "下次审计"} ${日期(nextAt)}`;
		return audit.everyMs ? "截止前无后续提醒" : "未设置定期审计";
	}
	return (
		<section className="research">
			<h2>
				研究方向 <small>共 {directions.length} 项</small>
			</h2>
			<div className="research-audit">
				<div className="research-meta">
					<h3>独立审计</h3>
					{active && (
						<span>
							#{active.id} · {active.reviewer} · {日期(active.started)} 开始
						</span>
					)}
					<span data-state={due ? "due" : undefined}>{审计状态()}</span>
				</div>
				{last && (
					<details>
						<summary>
							最近结论 · #{last.id} · {last.reviewer} · {日期(last.finished)}
						</summary>
						<p>{last.note}</p>
					</details>
				)}
			</div>
			{!截止 && <提议 experiment={e.name} />}
			{当前.map((d) => (
				<方向记录 key={d.id} d={d} />
			))}
			{已结束.length > 0 && (
				<details>
					<summary>已结束的方向（{已结束.length}）</summary>
					{已结束.map((d) => (
						<方向记录 key={d.id} d={d} />
					))}
				</details>
			)}
		</section>
	);
}
