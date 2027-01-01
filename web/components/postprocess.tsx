import { type ReactNode, useEffect, useState } from "react";
import type { 报告 } from "../feihua/index.ts";
import { use飞花, 请求, 请求后处理 } from "./model";
import { 求解报告 } from "./results";

async function 取报告() {
	const 数据 = await 请求<报告>("report");
	if (数据 && 数据.版本 !== 2) throw Error("评分规则已变更，请重新生成报告。");
	return 数据;
}
export function 报告页({ children }: { children: ReactNode }) {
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
	const 统计 = 结果?.统计;
	return (
		<>
			<div className="行 结果栏">
				{children}
				{结果 && 统计 && (
					<div className="报告摘要">
						<strong title={结果.来源}>{结果.来源.split("/").pop()}</strong>
						{结果.指标.λ !== undefined && (
							<span>
								λ = {结果.指标.λ}
								{结果.指标.ρ !== undefined && ` · ρ = ${结果.指标.ρ}`}
							</span>
						)}
						<span>
							{统计.minimal字数} 字 · {统计.字声母数} 字音 · {统计.字形数} 字形
							· {统计.部件数} 部件
						</span>
					</div>
				)}
				<div className="报告操作">
					<input
						type="file"
						aria-label="选择解文件"
						title={文件?.name ?? "未选择时使用 feihua/output/solution.json"}
						accept=".json"
						disabled={处理中}
						onChange={(e) => 选择(e.target.files?.[0])}
					/>
					<button
						type="button"
						className="主"
						title="生成后替换上次的报告、码表和图表，保留默认解"
						disabled={忙 || 处理中}
						onClick={生成}
					>
						{处理中 ? "生成中…" : "生成报告并导出"}
					</button>
				</div>
			</div>
			{消息 && <output>{消息}</output>}
			{结果 && <求解报告 数据={结果} />}
		</>
	);
}
