import { useState } from "react";
import type { 报告 } from "../index.ts";

type 明细 = [string, number | string][];
function 数值(v: number | string) {
	return typeof v === "number" && !Number.isInteger(v) ? v.toFixed(6) : v;
}
function 比例(v: number) {
	return `${(100 * v).toFixed(4)}%`;
}
function 行({ 项 }: { 项: 明细 }) {
	return (
		<dl>
			{项.map(([名, 值]) => (
				<div key={名} className="metric-row">
					<dt>{名}</dt>
					<dd>{数值(值)}</dd>
				</div>
			))}
		</dl>
	);
}
function 分组(标题: string, 各行: 明细, 附录?: React.ReactNode) {
	return (
		<section className="card">
			<h2>{标题}</h2>
			<行 项={各行} />
			{附录}
		</section>
	);
}
export function 指标页({ 数据 }: { 数据: 报告 }) {
	const [选中, 选] = useState("");
	const { 指标: m, 按键分布 } = 数据;
	const 落后 = m.各项目标落后度;
	const 上限 = Math.ceil(
		100 *
			Math.max(...Object.values(按键分布).flatMap((表) => Object.values(表))),
	);
	const 色阶 = [
		[237, 245, 252],
		[166, 220, 217],
		[67, 179, 173],
		[18, 103, 137],
		[22, 54, 105],
	];

	function 键帽(键: string, 值: number) {
		const 位置 = (400 * 值) / 上限,
			段 = Math.min(3, Math.floor(位置));
		const 色 = 色阶[段].map((v, i) =>
			Math.round(v + (色阶[段 + 1][i] - v) * (位置 - 段)),
		);
		const 名 = 键 === "_" ? "空格" : 键.toUpperCase();

		return (
			<span
				key={键}
				className={选中 === 键 ? "key-cell marked" : "key-cell"}
				onPointerEnter={() => 选(键)}
				onPointerLeave={() => 选("")}
				title={`${名} · ${比例(值)}`}
				data-dark={位置 > 2.6}
				style={{ "--heat": `rgb(${色.join(",")})` } as React.CSSProperties}
			>
				<b>{名}</b>
				<span>
					{(100 * 值).toFixed(2)}
					<em>%</em>
				</span>
			</span>
		);
	}
	function 键盘(标题: string, 说明: string, 表: Record<string, number>) {
		return (
			<figure>
				<figcaption>
					{标题}
					<small>{说明}</small>
				</figcaption>
				<div className="keyboard">
					{["qwertyuiop", "asdfghjkl;", "zxcvbnm,./", "_"].map((排) => (
						<div className="key-row" key={排}>
							{[...排].map((键) => 键帽(键, 表[键]))}
						</div>
					))}
				</div>
			</figure>
		);
	}
	return (
		<div className="metrics-view">
			<div className="metric-list">
				<section className="card">
					<dl className="metric-head">
						<div>
							<dt>综合损失（LogSumExp，越低越好）</dt>
							<dd>{m.综合损失.toFixed(6)}</dd>
						</div>
						<div>
							<dt>最大 / 平均落后度</dt>
							<dd>
								{m.最大落后度.toFixed(4)} / {m.平均落后度.toFixed(4)}
							</dd>
						</div>
					</dl>
				</section>
				{分组("五项原始目标与标准化落后度（a→0, r→1）", [
					[
						"单字实际指数选重率（1% .. 2%）",
						`${比例(m.单字实际指数选重率)}（s = ${落后.character_exponential_collision_rate.toFixed(4)}）`,
					],
					[
						"词重码率（3% .. 4%）",
						`${比例(m.词重码率)}（s = ${落后.word_collision_rate.toFixed(4)}）`,
					],
					[
						"均衡平均码长（2.15 .. 2.25）",
						`${m.均衡码长.toFixed(6)}（s = ${落后.balanced_average_code_length.toFixed(4)}）`,
					],
					[
						"混合线性当量 9:1（0.20 .. 0.25）",
						`${m.混合键均当量.toFixed(6)}（s = ${落后.mixed_equivalence.toFixed(4)}）`,
					],
					[
						"按键分布偏离量（10% .. 20%）",
						`${比例(m.按键分布偏离)}（s = ${落后.key_distribution_loss.toFixed(4)}）`,
					],
				])}
				{分组("离散明细", [
					["单字实际选重数", m.实际选重数],
					["单字全码选重数", m.全码选重数],
					["单字实际选重率", 比例(m.单字重码率)],
					["单字实际指数选重率", 比例(m.单字实际指数选重率)],
					["词重码率", 比例(m.词重码率)],
				])}
				{分组(
					"效率与当量明细",
					[
						["单字实际平均码长", m.平均码长],
						["均衡平均码长（一级简码计 1.5 键）", m.均衡码长],
						["扩展拆分部件数", m.扩展拆分部件数],
						["单字键均当量", m.单字键均当量],
						["词键均当量", m.词键均当量],
						["混合线性当量（9:1）", m.混合键均当量],
						["按键分布偏离量", m.按键分布偏离],
						["单字陈当量", m.单字陈当量],
						["词陈当量", m.词陈当量],
						["混合陈当量", m.混合陈当量],
					],
					<p className="metric-note">陈当量仅供参考。</p>,
				)}
				{分组("预算与记忆成本", [
					["总字根数", m.总字根数],
					["小集合记忆成本", m.小集合记忆成本],
					["补集合记忆成本", m.补集合记忆成本],
				])}
			</div>
			<section className="card key-charts">
				<div className="key-heading">
					<h2>按键频率分布</h2>
					<div className="heat-scale">
						0%
						<i />
						{上限}%
					</div>
				</div>
				{键盘("实际字频", "单字取简码或全码，一级简码补空格", 按键分布.单字)}
				{键盘("实际词频", "按词频加权，每词四键", 按键分布.词)}
				{键盘("混合", "单字 90% ＋ 词 10%", 按键分布.混合)}
			</section>
		</div>
	);
}
