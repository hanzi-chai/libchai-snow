import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { 请求后处理 } from "../exports";
import type { 前沿数据, 图点 } from "../frontier-api";
import { use飞花 } from "./model";

const 地址 = "/api/feihua/frontier";
const 名称 = (x: string) => x.replace(/\.json$/, "");
const 效率 = (p: 图点) => p.objectives.code_efficiency;
const 重码 = (p: 图点) => p.objectives.mixed_collision_rate;
const 百分比 = (x: number) => `${(x * 100).toFixed(4)}%`;
const 权重 = (x: number | null) =>
	x === null ? "∞" : String(+x.toPrecision(6));
const 按效率 = (a: 图点, b: 图点) => 效率(a) - 效率(b);

async function 获取(版本?: string): Promise<前沿数据 | undefined> {
	const r = await fetch(
		地址,
		版本
			? {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ 版本 }),
				}
			: {},
	);
	if (!r.ok) throw Error(await r.text());
	if (r.status !== 204) return r.json();
}

function 曲线({
	点,
	原始,
	当前,
	选择,
}: {
	点: 图点[];
	原始: 图点[];
	当前: 图点;
	选择: (p: 图点) => void;
}) {
	const 图 = useRef<SVGSVGElement>(null);
	const [宽, 设宽] = useState(800);
	useEffect(() => {
		const 观察 = new ResizeObserver(([项]) => 设宽(项.contentRect.width));
		if (图.current) 观察.observe(图.current);
		return () => 观察.disconnect();
	}, []);
	const 全部 = [...点, ...原始];
	const 左 = Math.min(...全部.map(效率)),
		右 = Math.max(...全部.map(效率));
	const 下 = Math.min(...全部.map(重码)),
		上 = Math.max(...全部.map(重码));
	const 横 = (比例: number) => 62 + 比例 * (宽 - 94);
	const 纵 = (比例: number) => 307 - 比例 * 274;
	const x = (p: 图点) => 横((效率(p) - 左) / (右 - 左 || 1));
	const y = (p: 图点) => 纵((重码(p) - 下) / (上 - 下 || 1));
	function 折线(列: 图点[], 色: string, 虚线 = false) {
		return (
			<polyline
				fill="none"
				stroke={色}
				strokeWidth={1.6}
				strokeDasharray={虚线 ? "5 4" : undefined}
				points={列.map((p) => `${x(p)},${y(p)}`).join(" ")}
			/>
		);
	}
	const 格数 = 宽 < 500 ? 2 : 5;
	return (
		<svg
			ref={图}
			className="前沿图"
			width="100%"
			height="364"
			role="img"
			aria-label="编码效率和混合重码率的帕累托前沿，越靠左下越好"
			onPointerDown={(e) => {
				const 框 = e.currentTarget.getBoundingClientRect();
				const 距离 = (p: 图点) =>
					Math.hypot(x(p) + 框.left - e.clientX, y(p) + 框.top - e.clientY);
				选择(全部.reduce((a, b) => (距离(a) <= 距离(b) ? a : b)));
			}}
		>
			<title>点选查看分配，或用下方滑块逐点浏览</title>
			<text x={6} y={15}>
				混合重码率 ↓
			</text>
			<text x={宽 / 2 + 14} y={355} textAnchor="middle">
				编码效率（越小越好）
			</text>
			{Array.from({ length: 上 === 下 ? 1 : 6 }, (_, i) => i / 5).map((t) => (
				<g key={t}>
					<line x1={横(0)} x2={横(1)} y1={纵(t)} y2={纵(t)} />
					<text x={横(0) - 10} y={纵(t) + 4} textAnchor="end">
						{((下 + t * (上 - 下)) * 100).toFixed(2)}%
					</text>
				</g>
			))}
			{Array.from({ length: 右 === 左 ? 1 : 格数 + 1 }, (_, i) => i / 格数).map(
				(t) => (
					<g key={t}>
						<line x1={横(t)} x2={横(t)} y1={纵(0)} y2={纵(1)} />
						<text x={横(t)} y={纵(0) + 23} textAnchor="middle">
							{(左 + t * (右 - 左)).toFixed(4)}
						</text>
					</g>
				),
			)}
			{折线(原始, "var(--split-4)", true)}
			{折线(点, "var(--accent)")}
			{点.map((p) => (
				<circle
					key={p.布局 + p.weight}
					cx={x(p)}
					cy={y(p)}
					r={3}
					fill={p.codes ? "var(--accent)" : "#87b8de"}
				>
					<title>
						{名称(p.布局)} · λ = {权重(p.weight)} · {效率(p).toFixed(6)} ·{" "}
						{百分比(重码(p))}
					</title>
				</circle>
			))}
			{原始.map((p) => (
				<circle
					key={p.布局}
					cx={x(p)}
					cy={y(p)}
					r={4.5}
					strokeWidth={2}
					fill="white"
					stroke="var(--split-4)"
				/>
			))}
			<circle
				cx={x(当前)}
				cy={y(当前)}
				r={8}
				stroke="var(--ink)"
				strokeWidth={2}
				fill="none"
			/>
		</svg>
	);
}

function 浏览({
	数据,
	生成,
	生成中,
}: {
	数据: 前沿数据;
	生成?: (点: 图点) => void;
	生成中: boolean;
}) {
	const [布局, 切换] = useState("");
	const [放大, 缩放] = useState(false);
	const [选点, 选择] = useState<图点>();
	const 全局 = 数据.扩展;
	const 原始 = 数据.原始
		.filter((p) => !布局 || p.布局 === 布局)
		.map((p) => ({
			...p,
			interval: 数据.分配[p.布局]?.[0].interval ?? p.interval,
		}))
		.sort(按效率);
	const 上限 = Math.max(...原始.map(效率));
	const 点: 图点[] = 布局
		? 数据.分配[布局].map((p) => ({
				...p,
				布局,
				codes: 全局.find((q) => q.布局 === 布局 && q.weight === p.weight)
					?.codes,
			}))
		: 全局.filter((p) => !放大 || 效率(p) <= 上限);
	const 看原始 = !点.length || (!布局 && 选点?.weight === 0 && !选点.codes);
	const 列 = 看原始 ? 原始 : 点;
	const 当前 = 选点 ?? 列[Math.floor(列.length / 2)];
	const 序号 = 列.findIndex(
		(p) => p.布局 === 当前.布局 && p.weight === 当前.weight,
	);
	const 原 = 原始.find((p) => p.布局 === 当前.布局) ?? 当前;
	const [左, 右] = 当前.interval;
	function 查看(名: string) {
		切换(名);
		缩放(false);
		选择(
			名 === 当前.布局 || (!名 && (当前.codes || !当前.weight))
				? 当前
				: undefined,
		);
	}
	return (
		<>
			<div className="行 前沿选项">
				<span className="原线">○ 原前沿</span>
				{全局.length > 0 && (
					<>
						<span className="新线">● 扩展前沿</span>
						{布局 && <span className="其他线">● 其余分配</span>}
						<select
							value={布局}
							aria-label="查看布局"
							onChange={(e) => 查看(e.target.value)}
						>
							<option value="">全局前沿</option>
							{Object.keys(数据.分配)
								.sort()
								.map((名) => (
									<option key={名} value={名}>
										{名称(名)} · {数据.分配[名].length} 种
									</option>
								))}
						</select>
						{!布局 && (
							<button
								type="button"
								aria-pressed={放大}
								onClick={() => {
									缩放(!放大);
									if (!放大 && 效率(当前) > 上限) 选择(undefined);
								}}
							>
								{放大 ? "显示全部" : "放大原前沿范围"}
							</button>
						)}
					</>
				)}
			</div>
			<div className="前沿对照">
				<div>
					<曲线 点={点} 原始={原始} 当前={当前} 选择={选择} />
					<div className="行 前沿滑块">
						<small>
							{看原始 ? "浏览原前沿" : 布局 ? "按 λ 浏览" : "按编码效率浏览"}
						</small>
						<input
							aria-label="逐点浏览"
							type="range"
							min={0}
							max={列.length - 1}
							value={Math.max(0, 序号)}
							onChange={(e) => 选择(列[Number(e.target.value)])}
						/>
						<small>{序号 < 0 ? "原始点" : `${序号 + 1} / ${列.length}`}</small>
					</div>
				</div>
				<aside>
					<h3>
						{名称(当前.布局)}{" "}
						<small>
							{当前.weight === 0
								? "原始解"
								: 当前.codes
									? "扩展前沿"
									: "其余分配"}
						</small>
					</h3>
					<div className="行">
						<strong title={String(当前.weight)}>λ = {权重(当前.weight)}</strong>
						{数据.复算数 > 0 && (
							<small title={`${左} ～ ${右 ?? "∞"}`}>
								分界 {权重(左)} ～ {权重(右)}
							</small>
						)}
					</div>
					<table>
						<thead>
							<tr>
								<th>指标</th>
								<th>原始解</th>
								<th>选中点</th>
							</tr>
						</thead>
						<tbody>
							{(
								[
									["编码效率", (p) => 效率(p).toFixed(6)],
									["混合重码率", (p) => 百分比(重码(p))],
									["实际码长", (p) => p.metrics.average_code_length.toFixed(6)],
									[
										"单字选重率",
										(p) => 百分比(p.metrics.character_collision_rate),
									],
									["单字选重数", (p) => String(p.metrics.actual_collisions)],
								] as [string, (p: 图点) => string][]
							).map(([名, 值]) => (
								<tr key={名}>
									<td>{名}</td>
									<td>{值(原)}</td>
									<td>{值(当前)}</td>
								</tr>
							))}
						</tbody>
					</table>
					<div className="行">
						{全局.length > 0 && (
							<button type="button" onClick={() => 查看(布局 ? "" : 当前.布局)}>
								{布局 ? "返回全局前沿" : "查看此布局"}
							</button>
						)}
						{当前.codes && (
							<a href={`${地址}/${当前.codes}`} download>
								下载码表 TSV
							</a>
						)}
					</div>
					<button
						type="button"
						className="主"
						disabled={!生成}
						onClick={() => 生成?.(当前)}
					>
						{生成中 ? "生成中…" : "生成报告与导出文件"}
					</button>
					<p className="muted">
						成功后替换上次导出并打开报告，默认解保持不变。
					</p>
				</aside>
			</div>
		</>
	);
}

export function 帕累托前沿() {
	const [数据, 更新] = useState<前沿数据>();
	const [消息, 提示] = useState("读取最近一轮求解…");
	const [任务, 设置任务] = useState<"扩展" | "生成">();
	const { 数据: 配置, 忙: 编辑中 } = use飞花();
	const 跳转 = useNavigate();
	useEffect(() => {
		let 定时: number;
		let 有效 = true;
		async function 加载() {
			try {
				const d = await 获取();
				if (!有效) return;
				更新(d);
				提示(d ? "" : "尚未找到飞花求解记录。");
				if (d?.运行中) 定时 = window.setTimeout(加载, 1500);
			} catch (e) {
				提示(String(e));
			}
		}
		加载();
		return () => {
			有效 = false;
			window.clearTimeout(定时);
		};
	}, []);
	async function 扩展() {
		if (!数据) return;
		设置任务("扩展");
		提示("");
		try {
			const d = await 获取(数据.版本);
			if (!d) throw Error("未找到求解记录。");
			更新(d);
			提示("已重新计算并保存扩展前沿。");
		} catch (e) {
			提示(String(e));
		} finally {
			设置任务(undefined);
		}
	}
	async function 生成({ 布局, weight }: 图点) {
		if (!数据) return;
		设置任务("生成");
		提示(`正在生成 ${名称(布局)} 的报告与导出文件（λ = ${权重(weight)}）…`);
		try {
			await 请求后处理(配置.归并编辑.版本, {
				前沿: { 版本: 数据.版本, 布局, weight },
			});
			跳转("?view=metrics");
		} catch (e) {
			提示(String(e));
		} finally {
			设置任务(undefined);
		}
	}
	const 扩展中 = 任务 === "扩展" || 数据?.运行中;
	const 忙 = 扩展中 || 任务 === "生成";
	return (
		<section className="card card-body 前沿">
			<div className="行">
				<h2>帕累托前沿</h2>
				{数据 && (
					<>
						<small>
							{数据.批次} / {数据.名称}
						</small>
						<button
							type="button"
							className="主"
							disabled={忙 || !数据.原始.length}
							onClick={扩展}
						>
							{扩展中 ? "扩展中…" : 数据.复算数 ? "重新扩展" : "扩展前沿"}
						</button>
						{数据.复算数 > 0 && (
							<a href={`${地址}/frontier.json`} download>
								下载 JSON
							</a>
						)}
					</>
				)}
			</div>
			{数据 && (
				<div className="行">
					<b>{数据.原始.length} 个原始布局</b>
					{数据.复算数 > 0 && (
						<>
							<span>·</span>
							<b>{数据.复算数.toLocaleString()} 种分配</b>
							<span>·</span>
							<b>{数据.扩展.length} 个非支配点</b>
						</>
					)}
					<small>ρ = 3，λ ≤ 5，遍历全部 λ 分界点和区间</small>
				</div>
			)}
			<output>
				{扩展中 ? "正在按冻结输入重新分配简码并复算双目标…" : 消息}
			</output>
			{数据 && 数据.原始.length > 0 && (
				<浏览
					key={数据.版本 + 数据.复算数}
					数据={数据}
					生成={忙 || 编辑中 ? undefined : 生成}
					生成中={任务 === "生成"}
				/>
			)}
			<p className="muted">
				点选图中位置可对比同一布局的原始解。λ
				越大，简码分配越重视减少单字指数选重。二简候选字频须达到原占位字频的三分之一。扩展不会改写原解或报告。
			</p>
		</section>
	);
}
