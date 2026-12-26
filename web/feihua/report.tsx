import { Link, useSearchParams } from "react-router";
import { 帕累托前沿 } from "../components/frontier";
import { 报告页 } from "../components/postprocess";

export default function 结果页() {
	const [参数] = useSearchParams();
	const 前沿 = 参数.get("view") === "frontier";
	return (
		<>
			<nav className="行" aria-label="求解结果">
				<Link
					className="mode"
					aria-current={!前沿 ? "page" : undefined}
					to="?view=characters"
				>
					报告与后处理
				</Link>
				<Link
					className="mode"
					aria-current={前沿 ? "page" : undefined}
					to="?view=frontier"
				>
					帕累托前沿
				</Link>
			</nav>
			{前沿 ? <帕累托前沿 /> : <报告页 />}
		</>
	);
}
