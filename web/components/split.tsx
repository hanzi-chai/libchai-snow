import { 图, type 核查数据, 根 } from "./model";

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
