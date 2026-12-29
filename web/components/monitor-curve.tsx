import { useEffect, useId, useRef, useState } from "react";
import type { 监控 } from "../optimize/index.ts";

type 纪录 = Extract<监控, { e: unknown }>["curve"][number];
const 分钟 = 60000;

// 取有效时长前 20% 处的最佳成绩，末尾平台不计时。首个采样点异常时至少比较第二个点。
function 自适应上限(点: 纪录[], 左端: number) {
	const 首 = 点[0],
		末 = 点[点.length - 1];
	if (点.length < 3) return 首.loss;
	const 起 = Math.max(左端, 首.created);
	const 时刻 = 起 + (末.created - 起) / 5;
	const 序号 = 点.findLastIndex((p) => p.created <= 时刻);
	const 参考 = 点[Math.min(点.length - 2, Math.max(1, 序号))].loss;
	return 首.loss - 末.loss > 2 * (参考 - 末.loss) ? 参考 : 首.loss;
}

function 刻度(下: number, 上: number, 格数: number) {
	const 步长 = (上 - 下) / 格数;
	const 位数 = Math.min(100, Math.max(0, 1 - Math.floor(Math.log10(步长))));
	return Array.from({ length: 格数 + 1 }, (_, i) => {
		const 值 = i === 格数 ? 上 : 下 + i * 步长;
		const 原值 = String(值);
		// 保留手动输入的短小数，避免较大的步长把端点舍入成整数。
		const 标签 = 原值.length <= 8 ? 原值 : String(+值.toFixed(位数));
		return { i, 标签 };
	});
}

function 绘图({
	点,
	左,
	右,
	下,
	上,
	start,
	end,
}: {
	点: 纪录[];
	左: number;
	右: number;
	下: number;
	上: number;
	start: number;
	end: number;
}) {
	const 图 = useRef<SVGSVGElement>(null);
	const 裁剪 = useId();
	const [宽, 设宽] = useState(800);
	useEffect(() => {
		const 观察 = new ResizeObserver(([项]) => 设宽(项.contentRect.width));
		if (图.current) 观察.observe(图.current);
		return () => 观察.disconnect();
	}, []);
	const 纵 = 刻度(下, 上, 4);
	const x0 = Math.max(...纵.map((t) => t.标签.length)) * 8 + 12,
		x1 = 宽 - 6;
	const 格数 = Math.max(1, Math.min(8, Math.floor((x1 - x0) / 90)));
	const 横 = 刻度((左 - start) / 分钟, (右 - start) / 分钟, 格数);
	const x = (t: number) => x0 + ((x1 - x0) * (t - 左)) / (右 - 左);
	const y = (n: number) =>
		12 + 168 * Math.max(-1, Math.min(2, (上 - n) / (上 - 下)));
	const 线 =
		`M${x(Math.max(左, 点[0].created))} ${y(点[0].loss)}` +
		点
			.slice(1)
			.map((p) => `H${x(p.created)}V${y(p.loss)}`)
			.join("") +
		`H${x(Math.min(右, end))}`;
	return (
		<svg
			ref={图}
			role="img"
			aria-label="历史最佳成绩，横轴为实验开始后的分钟数，纵轴为目标值"
		>
			<clipPath id={裁剪}>
				<rect x={x0} y={12} width={Math.max(0, x1 - x0)} height={168} />
			</clipPath>
			{纵.map(({ i, 标签 }) => (
				<g key={i} transform={`translate(0 ${180 - i * 42})`}>
					<line x1={x0} x2={x1} />
					<text x={x0 - 9} y={4} textAnchor="end">
						{标签}
					</text>
				</g>
			))}
			{横.map(({ i, 标签 }) => (
				<g key={i} transform={`translate(${x0 + ((x1 - x0) * i) / 格数} 0)`}>
					<line y1={12} y2={180} />
					<text
						y={201}
						textAnchor={i === 格数 ? "end" : i === 0 ? "start" : "middle"}
					>
						{标签}
					</text>
				</g>
			))}
			<path
				d={线}
				clipPath={`url(#${裁剪})`}
				fill="none"
				stroke="#147566"
				strokeWidth="2.2"
			/>
			{点
				.filter((p) => p.created >= 左 && p.loss >= 下 && p.loss <= 上)
				.map((p) => (
					<circle
						key={p.id}
						cx={x(p.created)}
						cy={y(p.loss)}
						r="3"
						fill="#147566"
					>
						<title>{`#${p.id} · ${new Date(p.created).toLocaleString("zh-CN")} · ${p.loss}`}</title>
					</circle>
				))}
		</svg>
	);
}

const 默认 = { time: "all", from: "", to: "", scale: "auto", min: "", max: "" };

export function 成绩曲线({
	curve,
	start,
	end,
}: {
	curve: 纪录[];
	start: number;
	end: number;
}) {
	const [范围, 设置] = useState(默认);
	const { time, from, to, scale, min, max } = 范围;
	const 右 =
		time === "custom" && to
			? start + Number(to) * 分钟
			: Math.max(start + 1, end);
	const 左 =
		time === "custom"
			? start + Number(from) * 分钟
			: time === "all"
				? start
				: Math.max(start, end - Number(time) * 分钟);
	// 窗口开始前已取得的最佳值仍然有效，直到窗口内首次刷新纪录。
	const 首 = curve.findLastIndex((p) => p.created <= 左);
	const 末 = curve.findLastIndex((p) => p.created <= 右);
	const 点 = curve.slice(Math.max(0, 首), 末 + 1);
	const 下限 = scale === "custom" && min !== "" ? Number(min) : undefined;
	const 上限 = scale === "custom" && max !== "" ? Number(max) : undefined;
	const 最低 = 下限 ?? 点.at(-1)?.loss ?? 0;
	const 最高 =
		上限 ??
		(scale === "auto" && 点.length ? 自适应上限(点, 左) : (点[0]?.loss ?? 0));
	// 留空的一侧随窗口变化，留白只按当前显示的跨度计算。
	const 留白 = Math.abs(最高 - 最低) * 0.06 || Math.abs(最低) * 0.01 || 1;
	const 下 = 下限 ?? 最低 - 留白;
	const 上 = 上限 ?? 最高 + 留白;
	const 超界 = 点.filter((p) => p.loss > 上 || p.loss < 下).length;
	let 提示 = "";
	if (左 < start || 左 >= 右 || !Number.isFinite(右 - 左))
		提示 = "开始时间应非负，且早于结束时间。";
	else if (!点.length || 左 > end) 提示 = "所选时段内还没有成绩。";
	else if (上限 !== undefined && 下限 !== undefined && 下限 >= 上限)
		提示 = "纵轴下限应小于上限。";
	else if (超界 === 点.length || !(下 < 上 && Number.isFinite(上 - 下)))
		提示 = "所选纵轴范围内没有成绩。";
	function 输入(
		字段: "from" | "to" | "min" | "max",
		名称: string,
		占位: string,
	) {
		return (
			<input
				type="number"
				step="any"
				min={字段 === "from" || 字段 === "to" ? 0 : undefined}
				aria-label={名称}
				title={`${名称}，留空自动确定`}
				placeholder={占位}
				value={范围[字段]}
				onChange={(e) => 设置({ ...范围, [字段]: e.target.value })}
			/>
		);
	}
	return (
		<>
			<div className="curve-options">
				<div>
					<label>
						实验用时（分钟）
						<select
							value={time}
							onChange={(e) => 设置({ ...范围, time: e.target.value })}
						>
							<option value="all">全部时段</option>
							<option value="15">最近 15 分钟</option>
							<option value="60">最近 1 小时</option>
							<option value="360">最近 6 小时</option>
							<option value="custom">自定义</option>
						</select>
					</label>
					{time === "custom" && (
						<span>
							{输入("from", "开始分钟", "0")} 至{" "}
							{输入("to", "结束分钟", "最新")}
						</span>
					)}
				</div>
				<div>
					<label>
						纵轴
						<select
							value={scale}
							title="自适应会根据所选时段的改善幅度，缩小初期高分对纵轴的影响"
							onChange={(e) => 设置({ ...范围, scale: e.target.value })}
						>
							<option value="auto">自适应</option>
							<option value="full">完整范围</option>
							<option value="custom">自定义</option>
						</select>
					</label>
					{scale === "custom" && (
						<span>
							{输入("min", "纵轴下限", "下限")} 至{" "}
							{输入("max", "纵轴上限", "上限")}
						</span>
					)}
				</div>
				<button
					type="button"
					disabled={范围 === 默认}
					onClick={() => 设置(默认)}
				>
					重置
				</button>
			</div>
			{提示 ? (
				<p className="curve-message" role="status">
					{提示}
				</p>
			) : (
				<绘图 {...{ 点, 左, 右, 下, 上, start, end }} />
			)}
			{!提示 && 超界 > 0 && (
				<p className="muted">
					有 {超界} 条纪录超出纵轴范围。
					<button
						type="button"
						className="curve-full"
						onClick={() => 设置({ ...范围, scale: "full" })}
					>
						显示完整纵轴
					</button>
				</p>
			)}
		</>
	);
}
