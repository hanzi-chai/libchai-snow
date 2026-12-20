import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { 列表, 字形图, 搜索, 筛选 } from "../../common/ui";
import type { 报告 } from "../postprocess";
import { 编码表 } from "./codes";
import { 指标页 } from "./metrics";
import { 根图 } from "./root-icon";

type 字形 = 报告["字形"][number];
type 成员 = 报告["重码组"][number]["成员"][number];
const 视图 = {
	characters: "看字",
	components: "部件基本拆分",
	codes: "编码条目",
	metrics: "指标",
};
const 取名 = (x: 字形) => x.minimal[0] || x.名称 || x.别名[0] || x.id;
const 链接 = (id: string, 基本 = false) =>
	`?view=${基本 ? "components" : "characters"}&id=${id}`;
const 差异名 = (s: string) =>
	s ? `第 ${[...s].join("、")} 位元素不同` : "第 2–4 位元素一样";
const 色 = (i: number) => `var(--split-${1 + (i % 7)})`;
function 笔顺匹配(q: string) {
	if (
		!q.startsWith("/") &&
		!/^[1-5]+$/.test(q) &&
		!/[\\^$.*+?()[\]{}|]/.test(q)
	)
		return;
	if (q.startsWith("/") && (q.length < 2 || !q.endsWith("/"))) return null;
	try {
		return new RegExp(q.startsWith("/") ? q.slice(1, -1) : q);
	} catch {
		return null;
	}
}
function 基本卡({ 数据, 项 }: { 数据: 报告; 项: 字形 }) {
	const [突出, 标] = useState<number>();
	const 分色 = 项.paths.map(() => "#acbac6");
	for (const [i, 根] of 项.完整拆分.entries())
		for (const 笔 of 根.笔画)
			if (突出 === undefined || 突出 === i) 分色[笔] = 色(i);
	return (
		<article className="card component">
			<div className="card-head">
				<h2>
					{项.minimal.length ? (
						<Link to={链接(项.id)}>{取名(项)}</Link>
					) : (
						取名(项)
					)}
				</h2>
				<span className="glyph-id">{项.id}</span>
			</div>
			<div className="component-body">
				<字形图 路径={项.paths} 分色={分色} 大小={78} />
				<div className="basic-roots">
					{项.完整拆分.map((根, i) => {
						const id = 根.名称.slice(3);
						const 内容 = (
							<span
								className="chip basic-root"
								style={{ color: 色(i) }}
								title={`${根.名称} · 笔序 ${根.笔画.map((n) => n + 1).join("、")}`}
								onPointerEnter={() => 标(i)}
								onPointerLeave={() => 标(undefined)}
							>
								<b>{i + 1}</b>
								<根图 数据={数据} 名={根.名称} /> {根.键}
							</span>
						);
						return (
							<span key={根.笔画.join()}>
								{数据.部件顺序.includes(id) ? (
									<Link to={链接(id, true)}>{内容}</Link>
								) : (
									内容
								)}
							</span>
						);
					})}
				</div>
			</div>
		</article>
	);
}
function 字卡({
	数据,
	项,
	人,
	索引,
}: {
	数据: 报告;
	项: 字形;
	人?: 成员;
	索引: Map<string, 字形>;
}) {
	const 分色 = 项.paths.map(() => "#acbac6");
	for (const 根 of 项.roots)
		for (const i of 根.strokes) 分色[i] = `var(--${根.colorRole})`;
	const 行 = 项.行.filter((v) =>
		人
			? v.字 === 人.字 && v.声母 === 人.声母
			: !项.minimal.length || 项.minimal.includes(v.字),
	);
	return (
		<article className="card character">
			<header className="card-head">
				<h2>{人?.字 ?? 取名(项)}</h2>
				<span className="chip tag">
					{项.minimal.length ? `${项.类别}字` : "分部取码"}
				</span>
				{项.正根位置} <small>{项.余部拆分}</small>
				<span className="glyph-id">{项.id}</span>
			</header>
			<div className="card-body">
				<div className="drawing">
					<字形图 路径={项.paths} 分色={分色} 大小={118} />
				</div>
				{行.map((v) => (
					<div className="code-row" key={[v.字, v.拼音, v.声母, v.编码].join()}>
						<div className="pronunciation">
							{v.字} · {v.拼音}
							<strong className="code">{v.编码}</strong>
							{v.简码 && <span className="code">简 {v.简码}</span>}
							{!人 && v.重码同组.length > 0 && (
								<span className="duplicate">同码 {v.重码同组.join("、")}</span>
							)}
						</div>
						<div className="elements">
							{v.元素.map((e, 码位) => (
								<span
									className="chip element"
									key={码位 + 1}
									style={{ color: `var(--${e.colorRole})` }}
								>
									<small>{e.label}</small>
									{e.colorRole === "initial" ? (
										e.name
									) : (
										<根图 数据={数据} 名={e.name} />
									)}
									<b>{e.key}</b>
								</span>
							))}
						</div>
					</div>
				))}
				<div className="parts">
					{项.类别 === "部件" ? (
						<Link to={链接(项.id, true)}>看基本拆分 →</Link>
					) : (
						项.分部.map((v, 序) => {
							const x = 索引.get(v.id);
							return (
								<Link
									key={序 + 1}
									className={v.正部 ? "positive" : ""}
									to={链接(v.id, 数据.部件顺序.includes(v.id))}
								>
									{v.正部 ? "正" : "余"} · {x ? 取名(x) : v.id}
								</Link>
							);
						})
					)}
				</div>
			</div>
		</article>
	);
}
function 字形列表({
	数据,
	基本,
	定位,
}: {
	数据: 报告;
	基本: boolean;
	定位: string;
}) {
	const [词, 查询] = useState(定位);
	const [类型, 选] = useState("");
	const [余, 取] = useState("");
	const [重码, 分组] = useState(false);
	const [精简, 简] = useState(false);
	const [隐藏, 隐] = useState(!定位);
	const [差异, 改] = useState("");
	const 索引 = useMemo(() => new Map(数据.字形.map((x) => [x.id, x])), [数据]);
	const q = 词
		.trim()
		.toLowerCase()
		.replace(/^字形-/, "");
	const 正则 =
		基本 && !数据.部件顺序.includes(q) && !词.startsWith("字形-")
			? 笔顺匹配(q)
			: undefined;
	function 命中(x: 字形) {
		if (
			(类型 && x.类别 !== 类型 && x.正根位置 !== 类型) ||
			(余 && x.余部拆分 !== 余)
		)
			return false;
		if (!q) return true;
		if (q === 定位) return x.id === 定位;
		if (正则 !== undefined) return 正则?.test(x.笔顺 ?? "");
		return [
			x.id,
			x.名称,
			...x.别名,
			...x.完整拆分.map((r) => r.名称),
			...x.roots.map((r) => r.name),
			...x.行.flatMap((v) => [v.字, v.编码, v.简码]),
		].some((s) => s?.toLowerCase().includes(q));
	}
	const 集 = new Set(数据.精简集);
	const 匹配 = 基本
		? 数据.部件顺序
				.flatMap((id) => 索引.get(id) ?? [])
				.filter((x) => (!隐藏 || x.完整拆分.length > 1) && 命中(x))
		: 数据.字形.filter(
				(x) =>
					(x.id === 定位 || (x.minimal.length && (!精简 || 集.has(x.id)))) &&
					命中(x),
			);
	const 组 = 重码
		? 数据.重码组.filter(
				(g) =>
					(!差异 ||
						差异 === 差异名(g.差异位置.filter((i) => i > 1).join(""))) &&
					g.成员.some((v) => {
						const x = 索引.get(v.id);
						return x && 命中(x);
					}),
			)
		: [];
	return (
		<>
			<div className="行">
				<搜索
					值={词}
					改={查询}
					提示={基本 ? "字形 ID、笔顺或正则表达式" : "搜索汉字、字形 ID 或编码"}
				/>
				{基本 ? (
					<label>
						<input
							type="checkbox"
							checked={隐藏}
							onChange={(e) => 隐(e.target.checked)}
						/>
						隐藏平凡拆分
					</label>
				) : (
					<>
						<筛选
							名="字形"
							值={类型}
							改={选}
							选项={["部件", "复合体", "取前", "取后", "其他"]}
						/>
						<筛选
							名="余部"
							值={余}
							改={取}
							选项={[
								"整字直取",
								"顺序完整",
								"顺序前缀",
								"跳取左右",
								"跳取其他",
							]}
						/>
						<label>
							<input
								type="checkbox"
								checked={重码}
								onChange={(e) => 分组(e.target.checked)}
							/>
							只看重码字
						</label>
						{重码 ? (
							<筛选
								名="差异"
								值={差异}
								改={改}
								选项={["", "2", "3", "4", "23", "24", "34", "234"].map(差异名)}
							/>
						) : (
							<label>
								<input
									type="checkbox"
									checked={精简}
									onChange={(e) => 简(e.target.checked)}
								/>
								只看精简集
							</label>
						)}
					</>
				)}
				<small>
					{正则 === null
						? "笔顺正则表达式无效"
						: 重码
							? `${组.length} 组`
							: `${匹配.length} 个字形`}
				</small>
			</div>
			{重码 ? (
				<列表 项={组} 样式="列">
					{(g) => (
						<section className="collision-group" key={g.编码}>
							<div className="collision-head">
								<b className="code">{g.编码}</b>
								{差异名(g.差异位置.filter((i) => i > 1).join(""))}
							</div>
							<div className="grid collision-members">
								{g.成员.map((v) => {
									const x = 索引.get(v.id);
									return (
										x && (
											<字卡
												key={v.字 + v.声母}
												项={x}
												人={v}
												索引={索引}
												数据={数据}
											/>
										)
									);
								})}
							</div>
						</section>
					)}
				</列表>
			) : (
				<列表
					项={匹配}
					样式={基本 ? "grid components-grid" : "grid characters-grid"}
				>
					{(x) =>
						基本 ? (
							<基本卡 key={x.id} 项={x} 数据={数据} />
						) : (
							<字卡 key={x.id} 项={x} 索引={索引} 数据={数据} />
						)
					}
				</列表>
			)}
		</>
	);
}
export function 求解报告({ 数据 }: { 数据: 报告 }) {
	const [参数] = useSearchParams();
	const 页 = 参数.get("view") ?? "characters";
	const id = 参数.get("id") ?? "";
	const t = 数据.统计;
	return (
		<section>
			<div className="行">
				<strong>报告 · {数据.来源.split("/").pop()}</strong>
				{数据.指标.λ !== undefined && (
					<span>
						λ = {数据.指标.λ}
						{数据.指标.ρ !== undefined && ` · ρ = ${数据.指标.ρ}`}
					</span>
				)}
				<small>
					{t.minimal字数} 字 · {t.字声母数} 字音条目 · {t.字形数} 字形 ·{" "}
					{t.部件数} 部件
				</small>
			</div>
			<nav className="行" aria-label="报告视图">
				{Object.entries(视图).map(([k, v]) => (
					<Link
						className="mode"
						aria-current={页 === k ? "page" : undefined}
						key={k}
						to={`?view=${k}`}
					>
						{v}
					</Link>
				))}
			</nav>
			{页 === "metrics" ? (
				<指标页 数据={数据} />
			) : 页 === "codes" ? (
				<编码表 数据={数据} />
			) : (
				<字形列表
					key={页 + id}
					数据={数据}
					基本={页 === "components"}
					定位={id}
				/>
			)}
		</section>
	);
}
