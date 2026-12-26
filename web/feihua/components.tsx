import { useState } from "react";
import { use飞花, 图 } from "../components/model";
import { 拆分 } from "../components/split";
import { 列表, 搜索 } from "../components/ui";
export default function 部件页() {
	const { 数据, 索引 } = use飞花();
	const [词, 查询] = useState("");
	const 检索 = 索引.搜索(词);
	const { 命中 } = 检索;
	const 项 = 数据.部件.filter(
		(x) => 命中(x.id) || x.候选.some((c) => c.字根.some(命中)),
	);
	return (
		<>
			<div className="行">
				<搜索 条件={检索} 改={查询} />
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
