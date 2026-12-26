const 笔画别名 = "横竖撇点折一丨丿丶乙㇐㇑㇒㇔㇕";
const 提示 =
	"可输入汉字、字形 ID、笔顺前缀（123、横竖撇）、笔画数（5画）或笔顺正则（/^12.*3$/）。用 id: 或 笔顺: 限定搜索范围。";

export function 搜索条件(值: string) {
	const 输入 = 值.trim();
	const 指定ID = /^(id[:：]|字形-|0x)/i.test(输入);
	const 指定笔顺 = /^笔[画顺][:：]/.test(输入);
	const q = 输入.replace(/^(id[:：]|字形-|0x|笔[画顺][:：])\s*/i, "");
	const 词 = q.toLowerCase();
	const 笔数 = !指定ID && q.match(/^(\d+)\s*[画笔]$/);
	const 序 = q
		.replace(/[\s,，、]/g, "")
		.replace(/[横竖撇点折一丨丿丶乙㇐㇑㇒㇔㇕]/g, (c) =>
			String((笔画别名.indexOf(c) % 5) + 1),
		);
	const 前缀 = !指定ID && /^[1-5]+$/.test(序) ? 序 : "";
	let 正则: RegExp | undefined;
	let 错误 = "";
	// 单独的斜杠和句点也是飞花键位。显式 /…/ 或带笔顺语法的表达式才作为正则。
	const 显式 = q.length > 1 && q.startsWith("/") && q.endsWith("/");
	const 正则语法 = /[\\^$*+?()[\]{}|]|[1-5]\.|\.[1-5]/.test(q);
	if (!指定ID && (显式 || 正则语法)) {
		try {
			正则 = new RegExp(显式 ? q.slice(1, -1) : q);
		} catch {
			错误 = "笔顺正则表达式无效";
		}
	}
	const 空 = !输入;
	const 关键词 =
		!指定ID && !指定笔顺 && !笔数 && !正则 && !错误 && !/^[1-5]+$/.test(词)
			? 词
			: "";
	function 文本(内容?: string) {
		return 空 || !!(关键词 && 内容?.toLowerCase().includes(关键词));
	}
	function 笔顺(笔?: string) {
		if (空) return true;
		if (!笔 || 指定ID) return false;
		if (笔数) return 笔.length === Number(笔数[1]);
		if (正则) return 正则.test(笔);
		return !!前缀 && 笔.startsWith(前缀);
	}
	// 普通输入中的短字母串优先留给编码和拼音，ID 前缀可显式指定。
	const 可查编号 =
		/^[0-9a-f]{1,5}$/.test(词) && (指定ID || 词.length === 5 || /^\d/.test(词));
	function 编号(id: string) {
		if (空) return true;
		if (!可查编号 || 指定笔顺) return false;
		if (指定ID) return /^[1-5]$/.test(词) ? id === 词 : id.startsWith(词);
		return 前缀 ? id === 词 : id.includes(词);
	}
	function 字形(id: string, 笔?: string, 名?: string) {
		return 编号(id) || 笔顺(笔) || 文本(名);
	}
	return { 值, 空, 关键词, 错误, 文本, 编号, 笔顺, 字形 };
}

export function 搜索({
	条件,
	改,
	附加,
}: {
	条件: ReturnType<typeof 搜索条件>;
	改: (q: string) => void;
	附加?: string;
}) {
	const 提示词 = `搜索汉字、字形 ID、笔顺${附加 ? `、${附加}` : "或笔画数"}`;
	return (
		<>
			<input
				type="search"
				aria-label={提示词}
				placeholder={提示词}
				title={提示}
				aria-description={提示}
				aria-invalid={!!条件.错误}
				value={条件.值}
				onChange={(e) => 改(e.target.value)}
			/>
			{条件.错误 && <small role="alert">{条件.错误}</small>}
		</>
	);
}
