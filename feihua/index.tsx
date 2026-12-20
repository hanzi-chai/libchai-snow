import { useState } from "react";
import { 列表, 搜索, 筛选 } from "../common/ui";
import { type 编辑, 编辑器 } from "./components/editors";
import { use飞花, 图, 根, 根号 } from "./components/model";
export default function 字根页() {
	const { 数据, 索引 } = use飞花();
	const [当前, 打开] = useState<编辑>();
	const [词, 查询] = useState("");
	const [条件, 改] = useState<Record<string, string>>({});
	const [分组, 选] = useState("");
	const 命中 = 索引.匹配(词);
	const 值 = 数据.小集合必选成本;
	const 域 = Object.entries(数据.键域);
	const 键 = [...数据.键域.全集合];
	const 选项 = {
		类别: ["核心", "准核心", "动态候选", "弱字根", "其他"],
		落键: [...new Set(数据.字根.map((x) => x.落键))],
		覆盖: [...Object.keys(数据.键域), "部分", "无"],
		键位: 键,
		形托: ["有形托", "无形托", ...键],
		归并: ["字根", "声母", "无"],
		子图位置: ["有差异"],
	};
	const 项 = 数据.字根
		.filter((x) => 命中(x.名称, x.笔顺))
		.map((x) => {
			const id = 根号(x.名称);
			const 形托 = 数据.形托编辑.记录[id] ?? [];
			const 组 = 数据.归并类.filter((g) => g.成员.includes(x.名称));
			const 直落 = x.空间.filter((v) => typeof v === "string");
			const 跟随 = x.空间.flatMap((v) =>
				typeof v === "string" ? [] : [v.element],
			);
			const 完整 = 域.filter(([, s]) => [...s].every((k) => 直落.includes(k)));
			const 类别 = x.弱字根用字
				? "弱字根"
				: x.核心
					? "核心"
					: x.准核心
						? "准核心"
						: x.备选
							? "动态候选"
							: "其他";
			const 差异 = 数据.子图位置差异[x.名称];
			const 归并 = [
				...new Set([
					...组.map(() => "字根"),
					...跟随.map((v) => (v.startsWith("声-") ? "声母" : "字根")),
				]),
			];
			const 匹配: Record<string, string[]> = {
				类别: [类别],
				落键: [x.落键],
				覆盖: 完整.length
					? 完整.map(([k]) => k)
					: [直落.length ? "部分" : "无"],
				键位: 直落,
				形托: 形托.length ? ["有形托", ...形托] : ["无形托"],
				归并: 归并.length ? 归并 : ["无"],
				子图位置: 差异 ? ["有差异"] : [],
			};
			return {
				x,
				id,
				形托,
				组,
				直落,
				跟随,
				类别,
				差异,
				匹配,
				域名: 完整.find(([, s]) => s.length === 直落.length)?.[0],
			};
		})
		.filter(({ 匹配 }) =>
			Object.entries(条件).every(([k, v]) => !v || 匹配[k].includes(v)),
		);
	return (
		<>
			<div className="行">
				<搜索 值={词} 改={查询} />
				<button
					className="主"
					type="button"
					onClick={() => 打开({ 页: "归并" })}
				>
					管理归并
				</button>
				<button type="button" onClick={() => 打开({ 页: "形托" })}>
					管理形托
				</button>
				<button type="button" onClick={() => 打开({ 页: "未收录" })}>
					未收录字根 · {数据.未收录.length}
				</button>
			</div>
			<details className="card card-body">
				<summary>
					小集合必选记忆成本{" "}
					<b>
						{值.总成本} / {值.上限}
					</b>
					{" · "}视觉根 {值.视觉根数} · 必选根 {值.总必选根数} / {值.根数上限}
					{" · "}
					{值.补集合摘要}
				</summary>
				<p className="muted">
					仅计算必在小集合的字根。下列键位是一种最优安排，每棵树的首根按形托、韵母、无提示分别计
					0.25、0.5、1，其余每根计 0.25。完整方案可能改变分组及成本。
				</p>
				<筛选
					名="关联"
					值={分组}
					改={选}
					选项={["多边", "孤立", "单边", "单笔"]}
				/>
				<div className="grid">
					{值.分组
						.filter(
							(g) =>
								!分组 ||
								分组 ===
									(g.关联组.length > 1
										? "多边"
										: g.固定单笔
											? "单笔"
											: g.关联组.length
												? "单边"
												: "孤立"),
						)
						.map((g) => (
							<div key={g.视觉点[0].名称} className="card card-body">
								<b>
									{g.键} · 成本 {g.成本}
								</b>{" "}
								{g.有形托 && "形托"} {g.固定单笔 && "单笔"}
								<div className="行">
									{g.视觉点.flatMap((v) =>
										v.成员.map((n) => (
											<button
												key={n}
												type="button"
												onClick={() => 打开({ 页: "归并", 目标: 根号(n) })}
											>
												<根 名={n} />
											</button>
										)),
									)}
								</div>
								{g.关联组.flatMap((a) =>
									a.归并组.map((v) => (
										<button
											title={a.视觉根.map(索引.根标题).join("、")}
											type="button"
											key={v.id}
											onClick={() => 打开({ 页: "归并", id: v.id })}
										>
											#{v.id} {v.原因}
										</button>
									)),
								)}
							</div>
						))}
				</div>
			</details>
			<div className="行">
				{Object.entries(选项).map(([k, vs]) => (
					<筛选
						key={k}
						名={k}
						值={条件[k] ?? ""}
						改={(v) => 改({ ...条件, [k]: v })}
						选项={vs}
					/>
				))}
				<button
					type="button"
					onClick={() => {
						改({});
						查询("");
					}}
				>
					重置
				</button>
				<b>{项.length} 个字根</b>
			</div>
			<列表 样式="grid 根表" 项={项}>
				{({ x, id, 形托, 组, 直落, 跟随, 类别, 差异, 域名 }) => (
					<article className="card" key={id}>
						<header className="card-head">
							{id.length === 5 && <图 id={Number.parseInt(id, 16)} 大 />}
							<div>
								<h2>{索引.根标题(id)}</h2>
								<small>
									{类别} · {x.落键} · {x.笔顺}
								</small>
							</div>
							<div className="动作">
								<button type="button" onClick={() => 打开({ 页: "形托", id })}>
									形托 {形托.join(" ") || "＋"}
								</button>
								<button
									type="button"
									onClick={() => 打开({ 页: "归并", 目标: id })}
								>
									归并组
								</button>
							</div>
						</header>
						<div className="card-body">
							<p title={直落.join(" ")}>
								直落　{域名 || 直落.join(" ") || "无"}
							</p>
							{x.弱字根用字 && <p>正根仅用于「{x.弱字根用字}」</p>}
							{跟随.length > 0 && (
								<div className="行">
									跟随{" "}
									{跟随.map((v) =>
										v.startsWith("声-") ? v : <根 key={v} 名={v} />,
									)}
								</div>
							)}
							{组.map((g) => (
								<div className="行" key={g.id}>
									<button
										type="button"
										onClick={() => 打开({ 页: "归并", id: g.id })}
									>
										#{g.id} {g.原因} {g.强 && "强"} {g.折叠 && "折叠"}
									</button>
									{g.成员
										.filter((n) => n !== x.名称)
										.map((n) => (
											<button
												key={n}
												type="button"
												onClick={() => 打开({ 页: "归并", 目标: 根号(n) })}
											>
												<根 名={n} />
											</button>
										))}
								</div>
							))}
							{差异 && (
								<div className="行">
									子图位置差异{" "}
									{差异.map((n) => (
										<button
											key={n}
											type="button"
											onClick={() => 打开({ 页: "归并", 目标: 根号(n) })}
										>
											<根 名={n} />
										</button>
									))}
								</div>
							)}
						</div>
					</article>
				)}
			</列表>
			{当前 && <编辑器 key={JSON.stringify(当前)} 当前={当前} 打开={打开} />}
		</>
	);
}
