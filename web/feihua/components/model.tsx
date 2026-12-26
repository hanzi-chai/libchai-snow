import { createContext, useContext } from "react";
import { 字形图, 拆分色, 搜索条件 } from "../../common/ui";
import type { 后处理请求, 核查数据 } from "../index.ts";

export async function 请求<T>(
	路径: string,
	正文?: object,
	signal?: AbortSignal,
): Promise<T | undefined> {
	const r = await fetch(`/api/feihua/${路径}`, {
		signal,
		...(正文 && {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(正文),
		}),
	});
	if (!r.ok) throw Error((await r.text()) || r.statusText);
	return r.status === 204 ? undefined : r.json();
}
export function 请求后处理(版本: string, 操作: 后处理请求) {
	return 请求<void>("postprocess", { 版本, ...操作 });
}

export type { 核查数据 };
export type 归并 = 核查数据["归并编辑"]["记录"][number];
export type 操作 =
	| { id: string; 形托: string[] | null }
	| { id: number; 归并: 归并 | null }
	| { 添加: string }
	| { 候选根: string; 禁用: boolean }
	| { 末首: string; 启用: boolean }
	| { 取法: string; 禁用: boolean };
export const 编号 = (id: number) => id.toString(16).padStart(5, "0");
export const 根号 = (名: string) => 名.replace(/^字形-/, "");
export function 建索引(数据: 核查数据) {
	const 路径 = new Map(数据.图形.map((x) => [x.id, x.路径]));
	const 字名 = new Map<number, string>();
	for (const { 字, 字形 } of 数据.字)
		字名.set(字形, (字名.get(字形) ?? "") + 字);
	const 部件 = new Map(数据.部件.map((x) => [x.id, x]));
	const 笔顺 = new Map(数据.图形.map((x) => [编号(x.id), x.笔顺]));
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
	function 搜索(词: string) {
		const 条件 = 搜索条件(词);
		function 命中(名: string | number) {
			if (条件.空) return true;
			const id = typeof 名 === "number" ? 编号(名) : 根号(名);
			return 条件.字形(
				id,
				笔顺.get(id),
				id.length === 1 ? 根标题(id) : 字名.get(Number.parseInt(id, 16)),
			);
		}
		return { ...条件, 命中 };
	}
	return { 路径, 标题, 根标题, 搜索, 笔顺, 部件 };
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
	const { 索引 } = use飞花();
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
						? 路径.map((_, i) => 拆分色(组.findIndex((g) => g.includes(i + 1))))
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
