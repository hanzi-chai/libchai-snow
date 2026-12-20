import { useState } from "react";
import { 列表, 搜索 } from "../common/ui";
import { use飞花, 图, type 核查数据, 根 } from "./components/model";

type 部件 = 核查数据["部件"][number];
export function 拆分({ 件, 分 }: { 件: 部件; 分: number[] }) {
	return (
		<div className="行">
			<图 id={件.id} 组={分.map((i) => 件.候选[i].笔画)} />
			{分.map((i) => (
				<div key={i}>
					{件.候选[i].字根.map((n) => (
						<根 key={n} 名={n} />
					))}
					<small> 第{件.候选[i].笔画.join("、")}笔</small>
				</div>
			))}
		</div>
	);
}
export default function 部件页() {
	const { 数据, 索引 } = use飞花();
	const [词, 查询] = useState("");
	const 匹配 = 索引.匹配(词);
	const 项 = 数据.部件.filter(
		(x) =>
			索引.标题(x.id).includes(词) ||
			x.笔顺.startsWith(词) ||
			x.候选.some((c) => c.字根.some((n) => 匹配(n))),
	);
	return (
		<>
			<div className="行">
				<搜索 值={词} 改={查询} />
				{项.length} 个部件
			</div>
			<列表 项={项}>
				{(x) => (
					<article className="card" key={x.id}>
						<header className="card-head">
							<图 id={x.id} 大 组={x.单元.map((v) => v.strokes)} />
							<div>
								<h2>{索引.标题(x.id)}</h2>
								<small>{x.笔顺}</small>
								{x.单元.map((v) => (
									<p key={v.strokes.join()}>
										{v.type} · {v.strokes.join("、")}
									</p>
								))}
							</div>
						</header>
						<div className="card-body">
							<h3>基本拆分 · {x.拆分.length}</h3>
							{x.拆分.map((分) => (
								<拆分 key={分.join()} 件={x} 分={分} />
							))}
							<details>
								<summary>全部候选 · {x.候选.length}</summary>
								{x.候选.map((v, i) => (
									<拆分 key={v.笔画.join()} 件={x} 分={[i]} />
								))}
							</details>
						</div>
					</article>
				)}
			</列表>
		</>
	);
}
