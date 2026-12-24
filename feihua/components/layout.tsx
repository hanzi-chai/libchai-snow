import "../editor.css";
import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet } from "react-router";
import { 建索引, type 操作, type 核查数据, 飞花 } from "./model";

const 页面 = [
	["", "字根与决策空间"],
	["components", "部件"],
	["extended-splits", "扩展拆分"],
	["compounds", "复合体"],
	["fusion", "复合体融合候选"],
	["jump-impact", "跳取影响"],
	["statistics", "统计"],
	["config", "配置"],
	["report", "求解结果"],
];
async function 请求(path: string, body?: object) {
	const r = await fetch(
		`/api/feihua/${path}`,
		body
			? {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}
			: {},
	);
	if (!r.ok) throw Error((await r.text()) || r.statusText);
	return r.json();
}
export default function 飞花页面() {
	const [数据, 更新] = useState<核查数据>();
	const [消息, 提示] = useState("");
	const [忙, 等待] = useState(false);
	const 索引 = useMemo(() => 数据 && 建索引(数据), [数据]);
	useEffect(() => {
		请求("data")
			.then(更新)
			.catch((e) => 提示(String(e)));
	}, []);
	if (!数据 || !索引)
		return (
			<main className="workspace">{消息 || "正在载入飞花字形与拆分…"}</main>
		);
	const 版本 = 数据.归并编辑.版本;
	async function 保存(操作: 操作) {
		等待(true);
		提示("正在重新生成输入…");
		try {
			const id = await 请求("save", { 版本, ...操作 });
			更新(await 请求("data"));
			提示(`已保存 · ${id}`);
			return true;
		} catch (e) {
			提示(String(e));
			return false;
		} finally {
			等待(false);
		}
	}
	return (
		<飞花.Provider value={{ 数据, 索引, 保存, 消息, 忙 }}>
			<header className="page-header">
				<h1>
					飞花 <small>方案编辑</small>
				</h1>
				<div className="summary">
					{数据.字.length} 字形 · {数据.部件.length} 部件 ·{" "}
					{数据.字根.filter((x) => !x.禁用).length} 字根 ·{" "}
					{数据.归并编辑.记录.length} 归并组
				</div>
			</header>
			<nav className="toolbar modes">
				{页面.map(([path, name]) => (
					<NavLink key={name} end className="mode" to={path || "."}>
						{name}
					</NavLink>
				))}
				<output>{消息}</output>
			</nav>
			<main className="workspace">
				<Outlet />
			</main>
		</飞花.Provider>
	);
}
