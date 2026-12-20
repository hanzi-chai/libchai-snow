import { 字形图 } from "../../common/ui";
import type { 报告 } from "../postprocess";
export function 根图({ 数据, 名 }: { 数据: 报告; 名: string }) {
	const 路径 = 数据.字根图[名];
	return 路径 ? (
		<字形图 路径={路径} 大小={24} />
	) : (
		<span>{["", "一", "丨", "丿", "丶", "乙"][Number(名)] || 名}</span>
	);
}
