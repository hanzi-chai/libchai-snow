import { useState } from "react";
import { 列表, 弹窗, 搜索, 筛选 } from "../../common/ui";
import { use飞花, 图, type 核查数据, 根号 } from "./model";

export function 状态开关({
	名,
	启用,
	切换,
}: {
	名: string;
	启用: boolean;
	切换: () => void;
}) {
	const { 忙 } = use飞花();
	const 动作 = (启用 ? "禁用" : "启用") + 名;
	return (
		<button
			className="取法开关"
			type="button"
			aria-label={动作}
			title={动作}
			aria-pressed={启用}
			disabled={忙}
			onClick={切换}
		>
			<span />
			{启用 ? "已启用" : "已禁用"}
		</button>
	);
}

type 部件 = 核查数据["部件"][number];
type 取法 = NonNullable<部件["末首"]>[number];

function 末首行({ 件, 项 }: { 件: 部件; 项: 取法 }) {
	const { 索引, 保存 } = use飞花();
	const 分 = 件.拆分[项.序].map((i) => 件.候选[i]);
	const 两根 = [分[项.末根], 分[0]];
	const 原拆 = 分.map((h) => 索引.根标题(h.字根[0])).join(" + ");
	return (
		<section className="取法行 末首行" data-enabled={项.启用}>
			<图 id={件.id} 组={两根.map((v) => v.笔画)} />
			<div className="末首图">
				{两根.map((根, i) => {
					const id = 根号(根.字根[0]);
					return (
						<div className="取法根" key={i}>
							<strong>{i ? "首" : "末"}</strong>
							{id.length > 1 && <图 id={Number.parseInt(id, 16)} />}
							{索引.根标题(id)} <small>第{根.笔画.join("、")}笔</small>
						</div>
					);
				})}
			</div>
			<状态开关
				名={`${索引.标题(件.id)} 末首取法 ${原拆}`}
				启用={项.启用}
				切换={() => 保存({ 末首: 项.标识, 启用: !项.启用 })}
			/>
			<small>
				{项.初始 ? "初始拆分" : "基本拆分"}　{原拆}
			</small>
		</section>
	);
}

export function 末首选择({ 关闭 }: { 关闭: () => void }) {
	const { 数据, 索引, 消息 } = use飞花();
	const [词, 查询] = useState("");
	const [状态, 改] = useState("");
	const 检索 = 索引.搜索(词);
	const { 命中 } = 检索;
	const 组 = 数据.部件.flatMap((件) => {
		if (!件.末首) return [];
		const 整字 = 命中(件.id);
		const 项 = 件.末首.filter(
			(x) =>
				(!状态 || x.启用 === (状态 === "已启用")) &&
				(整字 || 件.拆分[x.序].some((i) => 命中(件.候选[i].字根[0]))),
		);
		return 项.length ? [{ 件, 项 }] : [];
	});
	const 全部 = 组.flatMap((g) => g.项);
	return (
		<弹窗 标题="末首取法 · 成字部件" 关闭={关闭}>
			<p>
				先取末笔所在根，再取首笔所在根。首末同根，或末根与外层扩展字根取法相同的拆分已隐藏。
			</p>
			<p className="muted">
				只有当前布局选中已启用的基本拆分时，求解器才能选用末首取法。
			</p>
			<div className="行">
				<搜索 条件={检索} 改={查询} />
				<筛选 名="状态" 值={状态} 改={改} 选项={["已启用", "已禁用"]} />
				<b>
					{组.length} 字 · {全部.length} 种拆分 · 已启用{" "}
					{全部.filter((x) => x.启用).length}
				</b>
				<output>{消息}</output>
			</div>
			<列表 项={组} 样式="grid 末首表">
				{({ 件, 项 }) => (
					<article key={件.id} className="card">
						<header>
							<h2>{索引.标题(件.id)}</h2>
							<small>
								{项.filter((x) => x.启用).length} / {项.length} 启用
							</small>
						</header>
						{项.map((x) => (
							<末首行 件={件} 项={x} key={x.标识} />
						))}
					</article>
				)}
			</列表>
		</弹窗>
	);
}
