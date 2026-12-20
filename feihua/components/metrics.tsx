import { useState } from "react";
import type { 报告 } from "../postprocess";

type 明细 = [string, number | string][];
function 数值(v: number | string) {
	return typeof v === "number" && !Number.isInteger(v) ? v.toFixed(6) : v;
}
function 比例(v: number) {
	return `${(100 * v).toFixed(4)}%`;
}
function 行({ 项, 累加 = false }: { 项: 明细; 累加?: boolean }) {
	return (
		<dl className={累加 ? "metric-sum" : ""}>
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
function 累加(
	目标: string,
	各项: [string, number, number][],
	结果: string,
	格式: (v: number) => string,
) {
	const 项: 明细 = 各项.map(([名, 值, 权], i) => [
		权 === 1 ? 名 : `${名} × ${权}`,
		`${i ? "＋ " : ""}${格式(值 * 权)}`,
	]);
	return <行 项={[...项, [目标, 结果]]} 累加 />;
}
export function 指标页({ 数据 }: { 数据: 报告 }) {
	const [选中, 选] = useState("");
	const { 指标: m, 按键分布 } = 数据;
	const 效率 = m.编码效率.toFixed(6),
		离散 = 比例(m.混合重码率);
	const 均衡码长 = m.原均衡平均码长 - m.扩展拆分惩罚;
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
				style={{
					background: `rgb(${色.join(",")})`,
					color: 位置 > 2.6 ? "white" : "#0a2942",
				}}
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
							<dt>编码效率（越低越好）</dt>
							<dd>{效率}</dd>
						</div>
						<div>
							<dt>混合重码率</dt>
							<dd>{离散}</dd>
						</div>
					</dl>
				</section>
				{分组(
					"离散",
					[
						["单字实际选重数", m.实际选重数],
						["单字全码选重数", m.全码选重数],
						["单字实际选重率", 比例(m.单字重码率)],
						["单字实际指数选重率", 比例(m.单字实际指数选重率)],
						["词重码率", 比例(m.词重码率)],
					],
					累加(
						"混合重码率",
						[
							["单字实际指数选重率", m.单字实际指数选重率, 1],
							["词重码率", m.词重码率, 0.1],
						],
						离散,
						(v) => `${(100 * v).toFixed(6)}%`,
					),
				)}
				{分组(
					"效率",
					[
						["单字实际平均码长", m.平均码长],
						["均衡平均码长（一级简码计 1.5 键）", 均衡码长],
						["扩展拆分部件数", m.扩展拆分部件数],
						["扩展拆分惩罚", m.扩展拆分惩罚],
						["基础均衡码长（含扩展拆分惩罚）", m.原均衡平均码长],
						["单字键均当量", m.单字键均当量],
						["词键均当量", m.词键均当量],
						["原始混合线性当量", m.原始混合键均当量],
						["当量惩罚", m.当量惩罚],
						["按键分布偏离量", m.按键分布偏离],
						["单字陈当量", m.单字陈当量],
						["词陈当量", m.词陈当量],
						["混合陈当量", m.混合陈当量],
					],
					<>
						<p className="metric-note">
							陈当量仅供参考。下方按未舍入的数值计算。
						</p>
						{累加(
							"编码效率",
							[
								["均衡平均码长", 均衡码长, 1],
								["扩展拆分部件数", m.扩展拆分部件数, 0.0001],
								["单字键均当量", m.单字键均当量, 0.18],
								["词键均当量", m.词键均当量, 0.02],
								["按键分布偏离量", m.按键分布偏离, 0.01],
							],
							效率,
							(v) => v.toFixed(6),
						)}
					</>,
				)}
				{分组("字根与记忆成本", [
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
