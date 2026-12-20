import { type ReactNode, useEffect, useRef, useState } from "react";

export function 字形图({
	路径,
	分色 = [],
	大小 = 38,
}: {
	路径: string[];
	分色?: string[];
	大小?: number;
}) {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 100 100"
			width={大小}
			height={大小}
			fill="none"
			strokeWidth={5}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{路径.map((d, i) => (
				<path key={d} stroke={分色[i] ?? "currentColor"} d={d}>
					<title>第{i + 1}笔</title>
				</path>
			))}
		</svg>
	);
}
export function 搜索({
	值,
	改,
	提示 = "搜索汉字、字形 ID 或笔顺",
}: {
	值: string;
	改: (q: string) => void;
	提示?: string;
}) {
	return (
		<input
			type="search"
			aria-label={提示}
			placeholder={提示}
			value={值}
			onChange={(e) => 改(e.target.value)}
		/>
	);
}
export function 筛选({
	名,
	值,
	改,
	选项,
}: {
	名: string;
	值: string;
	改: (v: string) => void;
	选项: string[];
}) {
	return (
		<label>
			{名}{" "}
			<select value={值} onChange={(e) => 改(e.target.value)}>
				<option value="">全部</option>
				{选项.map((v) => (
					<option key={v}>{v}</option>
				))}
			</select>
		</label>
	);
}
export function 列表<T>({
	项,
	children,
	样式 = "grid",
	每批 = 40,
}: {
	项: T[];
	children: (v: T) => ReactNode;
	样式?: string;
	每批?: number;
}) {
	const [数量, 显示] = useState(每批);
	const 底 = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!底.current || 数量 >= 项.length) return;
		const 观察 = new IntersectionObserver(
			([entry]) => {
				if (entry.isIntersecting) 显示((n) => n + 每批);
			},
			{ rootMargin: "300px" },
		);
		观察.observe(底.current);
		return () => 观察.disconnect();
	}, [数量, 项.length, 每批]);
	return (
		<>
			<div className={样式}>{项.slice(0, 数量).map(children)}</div>
			{!项.length ? (
				<p className="empty">没有匹配结果</p>
			) : (
				数量 < 项.length && (
					<button type="button" ref={底} onClick={() => 显示(数量 + 每批)}>
						加载更多 · {数量} / {项.length}
					</button>
				)
			)}
		</>
	);
}
export function 弹窗({
	标题,
	关闭,
	children,
}: {
	标题: string;
	关闭: () => void;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		ref.current?.showModal();
	}, []);
	return (
		<dialog ref={ref} onCancel={关闭} aria-label={标题}>
			<header className="toolbar">
				<h2>{标题}</h2>
				<button type="button" onClick={关闭}>
					关闭
				</button>
			</header>
			<div className="workspace">{children}</div>
		</dialog>
	);
}
