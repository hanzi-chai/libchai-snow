import { useState } from "react";
import { 列表, 搜索, 筛选 } from "../common/ui";
import { use飞花, 图, 根, 根号, 编号 } from "./components/model";
export default function 复合体页() {
	const { 数据, 索引 } = use飞花();
	const [词, 查询] = useState("");
	const [位置, 改] = useState("");
	const [余拆, 选] = useState("");
	const q = 根号(词.toLowerCase().trim());
	const 项 = 数据.复合体.filter(
		(x) =>
			(!位置 || 位置 === x.正根位置) &&
			(!余拆 || 余拆 === x.余部拆分) &&
			(!q ||
				[
					x.id,
					x.正部,
					...x.余部,
					"部件" in x.正根 ? x.正根.部件 : undefined,
					...x.余根.map((r) => r.部件),
				].some((i) => i !== undefined && 索引.标题(i).includes(q)) ||
				("字根" in x.正根 && 索引.根标题(x.正根.字根).includes(q))),
	);
	if (q)
		项.sort(
			(a, b) =>
				Number(索引.标题(b.id).includes(q)) -
				Number(索引.标题(a.id).includes(q)),
		);
	return (
		<>
			<div className="行">
				<搜索 值={词} 改={查询} 提示="搜索整字、正部、余部或字根 ID" />
				<筛选
					名="正根位置"
					值={位置}
					改={改}
					选项={[...new Set(数据.复合体.map((x) => x.正根位置))]}
				/>
				<筛选
					名="余部拆分"
					值={余拆}
					改={选}
					选项={[...new Set(数据.复合体.map((x) => x.余部拆分))]}
				/>
				{项.length} 个复合体
			</div>
			<列表 项={项}>
				{(x) => (
					<article key={x.id} className="card card-body">
						<div className="行">
							<图 id={x.id} 大 正部={x.正部笔画} />
							<h2>{索引.标题(x.id)}</h2>
							{x.正根位置} · {x.余部拆分}
						</div>
						<div className="行">
							正 <根 名={编号(x.正部)} /> →{" "}
							{"字根" in x.正根 ? (
								<根 名={x.正根.字根} />
							) : (
								`${编号(x.正根.部件)} 首根`
							)}
						</div>
						<div className="行">
							余{" "}
							{x.余部.map((i) => (
								<根 名={编号(i)} key={i} />
							))}{" "}
							→{" "}
							{x.余根
								.map(
									(r) => `${编号(r.部件)} ${r.数量 === 2 ? "前两根" : "首根"}`,
								)
								.join("、")}
						</div>
					</article>
				)}
			</列表>
		</>
	);
}
