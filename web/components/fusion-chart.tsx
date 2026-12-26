import { useRef } from "react";
import type { 融合候选 } from "../feihua/index.ts";
import { use飞花, 编号 } from "./model";

export type 取法 = 融合候选["取法"][number];
export const 根号 = (x: 取法) => x.正根.split("-")[1] ?? x.正根;
const 红 = "#b13f30",
	绿 = "#36720d",
	墨 = "#173450",
	浅 = "#526d86";
export function 下载(名: string, 内容: string, 类型: string) {
	const a = document.createElement("a");
	a.href = URL.createObjectURL(new Blob([内容], { type: 类型 }));
	a.download = 名;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function 合图({
	项,
	类别,
}: {
	项: 融合候选;
	类别: (x: 取法) => string;
}) {
	const { 索引 } = use飞花();
	const 图 = useRef<SVGSVGElement>(null);
	const id = Number.parseInt(项.id, 16);
	const 简名 = (名: string) => 索引.根标题(名).split(" · ")[0];
	const 画 = (
		号: string,
		x: number,
		y: number,
		宽: number,
		色: string,
		笔位?: number[],
	) => (
		<g
			transform={`translate(${x} ${y}) scale(${宽 / 100})`}
			fill="none"
			strokeWidth={宽 > 40 ? 4 : 5}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{索引.路径.get(Number.parseInt(号, 16))?.map((d, i) => (
				<path key={i} d={d} stroke={笔位 && !笔位.includes(i + 1) ? 绿 : 色}>
					<title>第{i + 1}笔</title>
				</path>
			))}
		</g>
	);
	const 高 = 44 + 项.取法.length * 106 + 24;
	return (
		<article className="card">
			<svg
				ref={图}
				xmlns="http://www.w3.org/2000/svg"
				role="img"
				aria-label={
					索引.标题(id) +
					" " +
					项.取法.map((x) => `取${简名(根号(x))}`).join("、")
				}
				viewBox={`0 0 390 ${高}`}
				width="390"
				height={高}
				fontSize="14"
				fontFamily="PingFang SC, Microsoft YaHei, sans-serif"
				fill={墨}
			>
				<rect width="390" height={高} fill="white" />
				<rect width="390" height="44" fill="#f5f9ff" />
				<text x="14" y="29" fontWeight="600" fontSize="21">
					{简名(项.id)}
				</text>
				<text x="50" y="27" fill={浅} fontSize="13">
					{项.id} · {项.笔画名称.length} 画
				</text>
				<text x="146" y="27" fill={浅}>
					{项.结构}
				</text>
				{项.分部.map((i, j) => (
					<g key={j}>
						<title>
							{索引.标题(i)} · 第{项.分部笔位?.[j].join("、")}笔
						</title>
						{画(编号(i), 165 + j * 42, 8, 28, 墨)}
						{j > 0 && (
							<text x={152 + j * 42} y="27" fill={浅}>
								+
							</text>
						)}
					</g>
				))}
				<text x="375" y="28" textAnchor="end" fontWeight="600">
					{项.取法.length} 种
				</text>
				{项.取法.map((x, i) => {
					const 根 = 根号(x),
						音 = x.借音;
					const 尺寸 = Math.min(29, 245 / x.余拆.length - 2);
					return (
						<g
							key={`${x.正根}/${x.笔画.join()}`}
							transform={`translate(0 ${44 + i * 106})`}
						>
							<path d="M12 0H378" stroke="#d4e3f1" />
							{画(项.id, 12, 10, 82, 红, x.笔画)}
							{画(根, 106, 6, 30, 红)}
							<text x="144" y="28" fontSize="17" fontWeight="600" fill={红}>
								取 {简名(根)}
							</text>
							<text x="375" y="26" textAnchor="end" fontSize="13">
								{类别(x)}
								{音 && ` ${音.拼音} → ${音.声母}`}
							</text>
							<text
								x="108"
								y="54"
								fontSize={x.笔画.length > 9 ? 11 : 13}
								fill={浅}
							>
								{根} · 第{x.笔画.join("、")}笔
							</text>
							<text x="108" y="86" fill={绿}>
								余
							</text>
							{x.余拆.map((h, j) => {
								const 左 = 132 + j * (尺寸 + 2);
								return (
									<g key={h.笔画.join()}>
										<title>
											{索引.根标题(h.字根)} · 第{h.笔画.join("、")}笔
										</title>
										{h.字根.length === 1 ? (
											<text x={左 + 5} y="86" fill={绿}>
												{简名(h.字根)}
											</text>
										) : (
											画(h.字根, 左, 79 - 尺寸 / 2, 尺寸, 绿)
										)}
									</g>
								);
							})}
						</g>
					);
				})}
				<text
					x="14"
					y={高 - 9}
					fontSize={Math.min(12, 390 / (项.单元.flat().length * 2 + 5))}
					fill={浅}
				>
					单元　{项.单元.map((a) => a.join("·")).join(" / ") || "无"}
				</text>
			</svg>
			<button
				type="button"
				onClick={() => {
					if (图.current)
						下载(
							`${简名(项.id)}-${项.id}.svg`,
							图.current.outerHTML,
							"image/svg+xml",
						);
				}}
			>
				保存 SVG
			</button>
		</article>
	);
}
