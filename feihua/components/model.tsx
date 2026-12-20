import { createContext, useContext } from "react";
import { 字形图 } from "../../common/ui";
import type { 核查数据 } from "../preprocess";

export type { 核查数据 };
export type 归并 = 核查数据["归并编辑"]["记录"][number];
export type 操作 =
	| { id: string; 形托: string[] | null }
	| { id: number; 归并: 归并 | null }
	| { 添加: string }
	| { 取法: string; 禁用: boolean };
export const 编号 = (id: number) => id.toString(16).padStart(5, "0");
export const 根号 = (名: string) => 名.replace(/^字形-/, "");
export function 建索引(数据: 核查数据) {
	const 路径 = new Map(数据.图形.map((x) => [x.id, x.路径]));
	const 字名 = new Map<number, string>();
	for (const { 字, 字形 } of 数据.字)
		字名.set(字形, (字名.get(字形) ?? "") + 字);
	const 部件 = new Map(数据.部件.map((x) => [x.id, x]));
	const 笔顺 = new Map(Object.entries(数据.归并编辑.其他笔顺));
	for (const x of 数据.字根) 笔顺.set(根号(x.名称), x.笔顺);
	function 标题(id: number) {
		return [字名.get(id), 编号(id)].filter(Boolean).join(" · ");
	}
	function 根标题(名: string) {
		const id = 根号(名);
		return id.length === 1
			? " 横竖撇点折"[Number(id)]
			: 标题(Number.parseInt(id, 16));
	}
	function 匹配(查询: string) {
		const 词 = 查询.trim().toLowerCase();
		const 指定ID = /^(id[:：]|字形-|0x)/.test(词);
		const 指定笔顺 = /^笔[画顺][:：]/.test(词);
		const q = 词.replace(/^(id[:：]|字形-|0x|笔[画顺][:：])\s*/, "");
		const 笔数 = q.match(/^(\d+)\s*[画笔]$/);
		const 序 = q
			.replace(/[\s,，、]/g, "")
			.replace(/[横竖撇点折一丨丿丶乙㇐㇑㇒㇔㇕]/g, (c) =>
				String(("横竖撇点折一丨丿丶乙㇐㇑㇒㇔㇕".indexOf(c) % 5) + 1),
			);
		return (名: string, 笔 = 笔顺.get(根号(名)) ?? "") => {
			if (!q) return true;
			const id = 根号(名);
			if (指定ID) return 笔顺.has(q) ? id === q : id.startsWith(q);
			if (笔数) return 笔.length === Number(笔数[1]);
			if (笔.startsWith(序)) return true;
			if (指定笔顺) return false;
			return /^[1-5]+$/.test(q) ? id === q : 根标题(名).includes(q);
		};
	}
	return { 路径, 标题, 根标题, 匹配, 笔顺, 部件 };
}
export const 飞花 = createContext<{
	数据: 核查数据;
	索引: ReturnType<typeof 建索引>;
	保存: (操作: 操作) => Promise<boolean>;
	忙: boolean;
	消息: string;
} | null>(null);
export function use飞花() {
	const v = useContext(飞花);
	if (!v) throw Error("未加载飞花");
	return v;
}
export function 图({
	id,
	组 = [],
	正部,
	大 = false,
}: {
	id: number;
	组?: number[][];
	正部?: number[];
	大?: boolean;
}) {
	const { 索引, 数据 } = use飞花();
	const 路径 = 索引.路径.get(id) ?? [];
	return (
		<字形图
			路径={路径}
			大小={大 ? 76 : 34}
			分色={
				正部
					? 路径.map((_, i) =>
							正部.includes(i + 1) ? "var(--positive)" : "var(--remainder1)",
						)
					: 组.length
						? 路径.map(
								(_, i) =>
									数据.配色[组.findIndex((g) => g.includes(i + 1))] ??
									"#c5ced8",
							)
						: []
			}
		/>
	);
}
export function 根({ 名 }: { 名: string }) {
	const { 索引 } = use飞花();
	const id = 根号(名);
	return (
		<span className="chip" title={索引.根标题(名)}>
			{id.length > 1 && <图 id={Number.parseInt(id, 16)} />}
			{索引.根标题(名)}
		</span>
	);
}
