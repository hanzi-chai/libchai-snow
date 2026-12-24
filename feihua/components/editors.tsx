import { useState } from "react";
import { 列表, 字形图, 弹窗, 搜索, 筛选 } from "../../common/ui";
import { use飞花, 图, type 归并, 根, 根号 } from "./model";

type 编辑 =
	| { 页: "形托"; id?: string }
	| { 页: "归并"; id?: number; 目标?: string; 初始?: string[]; 原因?: string }
	| { 页: "未收录" };
const 切换 = (组: string[], 项: string) =>
	组.includes(项) ? 组.filter((x) => x !== 项) : [...组, 项];
export function 编辑器({
	当前,
	打开,
}: {
	当前: 编辑;
	打开: (v?: 编辑) => void;
}) {
	const { 数据, 索引, 保存, 忙, 消息 } = use飞花();
	const 参数 = 当前.页 === "归并" ? 当前 : undefined;
	const [词, 查询] = useState(参数?.目标 ? `id:${参数.目标}` : "");
	const [类型, 选] = useState("");
	const [排序, 排序改] = useState(false);
	const { 记录, 原因 } = 数据.归并编辑;
	const 序号 = 当前.页 === "归并" ? 当前.id : undefined;
	const [组, 修改] = useState<归并>(
		记录[序号 ?? -1] ?? {
			group: 参数?.初始 ?? [],
			type: 参数?.原因 || 原因[0],
		},
	);
	const id = 当前.页 === "形托" ? 当前.id : undefined;
	const 形托 = 数据.形托编辑.记录;
	const [键列, 换键] = useState(id ? (形托[id] ?? []) : []);
	const 检索 = 索引.搜索(词);
	const { 命中 } = 检索;
	const 字根 = [
		...数据.字根.map((x) => 根号(x.名称)),
		...Object.keys(数据.归并编辑.其他笔顺),
	];
	const 选择 = 当前.页 === "形托" ? id !== undefined : 序号 !== undefined;
	const 同序 = 索引.笔顺.get(组.group[0]);
	const 限笔 = 组.type === "笔画按类一致";
	const [限同序, 限制] = useState(true);
	const 候选 = 字根.filter(
		(x) => 命中(x) && (!限笔 || !限同序 || !同序 || 索引.笔顺.get(x) === 同序),
	);
	const 同类 = new Map<string, string[]>();
	for (const x of 数据.字根) {
		const 名 = 根号(x.名称);
		同类.set(x.笔顺, [...(同类.get(x.笔顺) ?? []), 名]);
	}
	const 收录 = 数据.未收录.filter(
		(x) => 检索.笔顺(x.笔顺) || x.来源.some(命中),
	);
	if (排序) 收录.sort((a, b) => b.来源.length - a.来源.length);
	function 成员(x: string) {
		return (
			<button
				type="button"
				key={x}
				aria-pressed={组.group.includes(x)}
				onClick={() => 修改({ ...组, group: 切换(组.group, x) })}
			>
				<根 名={x} />
			</button>
		);
	}
	const 返回 = () => 打开(当前.页 === "形托" ? { 页: "形托" } : { 页: "归并" });
	async function 存组(v: 归并 | null) {
		if (序号 !== undefined && (await 保存({ id: 序号, 归并: v }))) 返回();
	}
	return (
		<弹窗 标题={当前.页} 关闭={() => 打开()}>
			<div className="行">
				{!id && <搜索 条件={检索} 改={查询} />}
				{选择 && (
					<button type="button" onClick={返回}>
						返回列表
					</button>
				)}
				<output>{消息}</output>
			</div>
			{当前.页 === "未收录" ? (
				<>
					<label>
						<input
							type="checkbox"
							checked={排序}
							onChange={(e) => 排序改(e.target.checked)}
						/>
						按来源数量排序
					</label>{" "}
					· {收录.length} 项
					<列表 项={收录}>
						{(x) => (
							<article className="card card-body" key={x.签名}>
								<div className="行">
									<字形图 路径={x.路径} 大小={60} />
									<图 id={x.部件} 组={[x.笔画]} 大 />
									{x.笔顺}
									<button
										type="button"
										disabled={忙}
										onClick={() => {
											if (
												confirm("确认将这个字根写入远程共享字库并同步到本地？")
											)
												保存({ 添加: x.签名 });
										}}
									>
										收录到共享字库
									</button>
								</div>
								<details>
									<summary>来源 · {x.来源.length}</summary>
									{x.来源.map((i) => (
										<根 key={i} 名={i.toString(16).padStart(5, "0")} />
									))}
								</details>
							</article>
						)}
					</列表>
				</>
			) : 当前.页 === "形托" ? (
				id ? (
					<>
						<div className="行">
							<根 名={id} />
							原形托 {形托[id]?.join(" ") || "无"} → {键列.join(" ") || "无"}
						</div>
						{[数据.键域.小集合, 数据.键域.补集合].map((s) => (
							<div className="行" key={s}>
								{[...s].map((k) => (
									<button
										type="button"
										key={k}
										aria-pressed={键列.includes(k)}
										onClick={() => 换键(切换(键列, k))}
									>
										{k}
									</button>
								))}
							</div>
						))}
						<button
							type="button"
							className="主"
							disabled={忙 || (!键列.length && !形托[id])}
							onClick={async () => {
								if (await 保存({ id, 形托: 键列.length ? 键列 : null })) 返回();
							}}
						>
							{键列.length || !形托[id] ? "保存形托" : "删除形托"}
						</button>{" "}
						<button
							type="button"
							disabled={!键列.length}
							onClick={() => 换键([])}
						>
							清除形托
						</button>
					</>
				) : (
					<>
						<筛选
							名="形托"
							值={类型}
							改={选}
							选项={["有形托", "无形托", ...数据.键域.全集合]}
						/>
						<列表
							样式="行"
							项={字根.filter(
								(x) =>
									(命中(x) || 形托[x]?.includes(检索.关键词)) &&
									(!类型 ||
										(类型 === "有形托"
											? 形托[x]
											: 类型 === "无形托"
												? !形托[x]
												: 形托[x]?.includes(类型))),
							)}
						>
							{(x) => (
								<button
									key={x}
									type="button"
									onClick={() => 打开({ 页: "形托", id: x })}
								>
									<根 名={x} /> {形托[x]?.join(" ")}
								</button>
							)}
						</列表>
					</>
				)
			) : 序号 === undefined ? (
				<>
					<div className="行">
						<筛选 名="原因" 值={类型} 改={选} 选项={原因} />
						<button
							className="主"
							type="button"
							onClick={() =>
								打开({
									页: "归并",
									id: 记录.length,
									原因: 类型,
									初始: 参数?.目标 ? [参数.目标] : [],
								})
							}
						>
							新增归并
						</button>
					</div>
					{(类型 === "笔画按类一致" || 参数?.目标) && (
						<details open={!!参数?.目标}>
							<summary>按相同笔顺查找归并候选</summary>
							{[...同类]
								.filter(([, 组]) => 组.length > 1 && 组.some((x) => 命中(x)))
								.map(([序, 成员]) => (
									<div className="行" key={序}>
										<button
											type="button"
											onClick={() =>
												打开({
													页: "归并",
													id: 记录.length,
													初始: 成员,
													原因: "笔画按类一致",
												})
											}
										>
											以 {序} 建组
										</button>
										{成员.map((x) => (
											<根 key={x} 名={x} />
										))}
									</div>
								))}
						</details>
					)}
					<列表
						样式="列"
						项={记录
							.map((g, i) => ({ ...g, i }))
							.filter(
								(g) =>
									(!类型 || g.type === 类型) &&
									(检索.关键词 === `#${g.i}` || g.group.some((x) => 命中(x))),
							)}
					>
						{(g) => (
							<div className="行 card card-body" key={g.i}>
								<button
									type="button"
									onClick={() => 打开({ 页: "归并", id: g.i })}
								>
									编辑 #{g.i}
								</button>
								{g.type} {g.strong && "强"} {g.fold && "折叠"}
								{g.group.map((x) => (
									<根 key={x} 名={x} />
								))}
							</div>
						)}
					</列表>
				</>
			) : (
				<>
					<div className="行">
						#{序号}
						<select
							aria-label="归并原因"
							value={组.type}
							onChange={(e) =>
								修改({
									...组,
									type: e.target.value,
									fold: e.target.value !== "字源" && 组.fold,
								})
							}
						>
							{原因.map((v) => (
								<option key={v}>{v}</option>
							))}
						</select>
						<label>
							<input
								type="checkbox"
								checked={!!组.strong}
								onChange={(e) =>
									修改({
										...组,
										strong: e.target.checked,
										fold: e.target.checked && 组.fold,
									})
								}
							/>
							强归并
						</label>
						{组.strong && 组.type !== "字源" && (
							<label>
								<input
									type="checkbox"
									checked={!!组.fold}
									onChange={(e) => 修改({ ...组, fold: e.target.checked })}
								/>
								折叠
							</label>
						)}
						<button
							type="button"
							className="主"
							disabled={忙 || 组.group.length < 2}
							onClick={() => 存组(组)}
						>
							保存归并
						</button>
						{记录[序号] && (
							<button
								type="button"
								disabled={忙}
								onClick={() => {
									if (confirm("删除本组归并？")) 存组(null);
								}}
							>
								删除本组
							</button>
						)}
					</div>
					<p>已选成员按选择顺序排列，点击移除</p>
					<div className="行">{组.group.map(成员)}</div>
					{限笔 && (
						<label>
							<input
								type="checkbox"
								checked={限同序}
								onChange={(e) => 限制(e.target.checked)}
							/>
							仅列出与首项笔顺相同的字根 {同序}
						</label>
					)}
					<列表 样式="行" 项={候选}>
						{成员}
					</列表>
				</>
			)}
		</弹窗>
	);
}
export type { 编辑 };
