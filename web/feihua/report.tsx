import { Link, useSearchParams } from "react-router";
import { 帕累托前沿 } from "../components/frontier";
import { 报告页 } from "../components/postprocess";

const 视图 = {
	characters: "看字",
	components: "部件基本拆分",
	codes: "编码条目",
	metrics: "指标",
	frontier: "帕累托前沿",
};

export default function 结果页() {
	const [参数] = useSearchParams();
	const 页 = 参数.get("view") ?? "characters";
	const 导航 = (
		<nav className="modes" aria-label="求解结果">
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
	);
	return 页 === "frontier" ? (
		<>
			<div className="行 结果栏">{导航}</div>
			<帕累托前沿 />
		</>
	) : (
		<报告页>{导航}</报告页>
	);
}
