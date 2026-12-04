import {
	合并分类器,
	图形盒子,
	是部件,
	生成笔画路径,
	type 矢量图形数据,
} from "hanzi-chai";
import { 比较笔画顺序, 路径标签, 转义XML } from "../scripts/glyphs.ts";
import type { 读取二拼字库 } from "./preprocess.ts";
import { 基础根, 形键, type 数据, type 解, 韵键 } from "./score.ts";

const 单笔字形 = [0x00000, 0x00002, 0x00004, 0x00006, 0x00015];
const 色 = {
	字: "#7950a4",
	底: "#faf7fd",
	边: "#d7c7e7",
	标题: "#17364a",
	说明: "#617380",
};

function 绘制笔画(
	笔画: 矢量图形数据,
	x: number,
	y: number,
	大小: number,
	颜色: string,
	根?: string,
) {
	const { 横向区间, 纵向区间 } = 图形盒子.从笔画列表构建(笔画, true);
	const 边长 = Math.max(64, 横向区间.长度(), 纵向区间.长度()) + 22;
	const 视窗 = [横向区间, 纵向区间].map(
		(区间) => (区间.起点() + 区间.终点() - 边长) / 2,
	);
	const 标记 = 根 === undefined ? "" : ` data-root="${根}"`;
	const 路径 = 路径标签(生成笔画路径(笔画));
	return `<svg${标记} x="${x}" y="${y}" width="${大小}" height="${大小}" viewBox="${视窗.join(" ")} ${边长} ${边长}"><g fill="none" stroke="${颜色}" stroke-width="${边长 * 0.054}" stroke-linecap="round" stroke-linejoin="round">${根 === undefined ? "" : `<title>${根}</title>`}${路径}</g></svg>`;
}

export function 生成字根图(
	数据: 数据,
	决策: 解,
	字库: ReturnType<typeof 读取二拼字库>,
) {
	const 笔画顺位 = new Map(Object.keys(合并分类器()).map((笔, i) => [笔, i]));
	const 字根 = 数据.roots.flatMap((id, i) => {
		const 键 = 决策.roots[i];
		if (键 === null) return [];
		const 单笔 = i < 基础根.length;
		const 来源 = /^字形-([0-9a-f]+)(?::(\d+)-(\d+))?$/u.exec(id);
		if (!单笔 && !来源) throw Error(`字根图无法识别字根来源 ${id}`);
		const 形号 = 单笔 ? 单笔字形[i] : Number.parseInt(来源?.[1] ?? "", 16);
		const 形 = 字库.获取字形(形号);
		if (!形 || !是部件(形)) throw Error(`字根图缺少部件 ${id}`);
		const 起 = 来源?.[2] === undefined ? 0 : Number(来源[2]) - 1;
		const 止 = 来源?.[3] === undefined ? 形.笔画数() : Number(来源[3]);
		const 笔画 = 形.矢量图形.slice(起, 止);
		if (!笔画.length || 笔画.length !== 止 - 起 || (单笔 && 笔画.length !== 1))
			throw Error(`字根图的笔画区间无效 ${id}`);
		return [
			{ id, 键, 单笔, 笔画, 笔画名称: 笔画.map(({ feature }) => feature) },
		];
	});
	const 声调名 = ["阴平", "阳平", "上声", "去声", "轻声"];
	const 各行声调 = [0, 1, 2].map((行) =>
		声调名.flatMap((名, 调) => (决策.tones[调] === 行 ? [{ 名, 调 }] : [])),
	);
	const 各列韵母 = Array.from({ length: 10 }, (_, 列) =>
		数据.finals
			.filter((_, 韵) => 决策.finals[韵] === 列)
			.sort(([甲], [乙]) => 甲.localeCompare(乙)),
	);
	const 形码键位 = [...形键].map((键) => {
		const 本键 = 字根.filter((根) => 根.键 === 键);
		return {
			键,
			单笔: 本键.filter((根) => 根.单笔),
			多笔: 本键
				.filter((根) => !根.单笔)
				.sort((甲, 乙) => 比较笔画顺序(甲, 乙, 笔画顺位)),
		};
	});
	const 宽 = 1680;
	const 边距 = 40;
	const 格间距 = 10;
	const 键盘左 = 边距 + 106;
	const 键盘宽 = 宽 - 键盘左 - 边距;
	const 格宽 = (键盘宽 - 格间距 * 9) / 10;
	const 形码格宽 = (键盘宽 - 格间距 * 6) / 7;
	const 每行根数 = 5;
	const 每根间距 = 37;
	const 行高 = 各行声调.map((调, 行) =>
		Math.max(
			62,
			20 + 22 * Math.ceil(调.length / 2),
			行 === 1 ? 48 + 22 * Math.max(...各列韵母.map((组) => 组.length)) : 0,
		),
	);
	const 行顶 = [
		106,
		106 + 行高[0] + 格间距,
		106 + 行高[0] + 行高[1] + 格间距 * 2,
	];
	const 形码顶 = 行顶[2] + 行高[2] + 25;
	const 形码高 =
		56 +
		每根间距 *
			Math.max(
				1,
				...形码键位.map(({ 多笔 }) => Math.ceil(多笔.length / 每行根数)),
			);
	const 高 = 形码顶 + 形码高 + 34;
	const 音色 = { 字: "#3065a0", 底: "#f7faff", 边: "#c5d6ea" };
	const 标点色 = { 字: "#626b76", 底: "#f4f5f6", 边: "#d0d4d9" };
	const 图题 = [..."冰雪二拼"].map((字, i) => {
		const id = 字库.校验字符(字)?.final_glyphs[0]?.id;
		const 形 = id === undefined ? undefined : 字库.获取字形(id);
		if (!形) throw Error(`字根图缺少标题字形 ${字}`);
		return 绘制笔画(形.图形盒子.获取笔画列表(), 边距 + i * 52, 25, 48, 色.标题);
	});
	const 键格 = (
		左: number,
		顶: number,
		宽: number,
		高: number,
		键: string,
		配色: typeof 音色,
	) => `<rect x="${左}" y="${顶}" width="${宽}" height="${高}" rx="10" fill="${配色.底}" stroke="${配色.边}"/>
<text x="${左 + 13}" y="${顶 + 32}" font-family="Arial, sans-serif" font-size="27" font-weight="700" fill="${配色.字}">${键.toUpperCase()}</text>`;
	const 声调 = 各行声调.map((调, 行) => {
		const 中 = 行顶[行] + 行高[行] / 2;
		const 起 = 中 - 11 * (Math.ceil(调.length / 2) - 1) + 5;
		return `<g data-tone-row="${行}">${调.map(({ 名, 调 }, i) => `<text data-tone="${调 + 1}" x="${边距 + (i % 2) * 45}" y="${起 + Math.floor(i / 2) * 22}" font-size="18" fill="${音色.字}">${名}</text>`).join("")}</g>`;
	});
	const 键盘 = [...韵键].map((键, i) => {
		const 行 = Math.floor(i / 10);
		const 列 = i % 10;
		const 左 = 键盘左 + 列 * (格宽 + 格间距);
		const 顶 = 行顶[行];
		const 配色 = 形键.includes(键) ? 色 : ",.".includes(键) ? 标点色 : 音色;
		const 声母 = 数据.initials
			.filter(([, 落键]) => 落键 === 键)
			.map(([声]) => 声);
		const 声标签 = 声母
			.map(
				(声) => `<tspan data-initial="${转义XML(声)}">${转义XML(声)}</tspan>`,
			)
			.join(" · ");
		const 韵标签 =
			行 === 1
				? 各列韵母[列]
						.map((组, i) => {
							const 显示 = 组
								.map((韵) => (韵 === "uen" ? "un" : 韵.replaceAll("v", "ü")))
								.join("/");
							const 字号 = Math.min(
								18,
								Math.floor((格宽 - 26) / (0.62 * 显示.length)),
							);
							return `<text data-final-group="${转义XML(组.join("/"))}" x="${左 + 13}" y="${顶 + 54 + i * 22}" font-size="${字号}" fill="${色.标题}">${转义XML(显示)}</text>`;
						})
						.join("\n")
				: "";
		return `<g data-key="${键.toUpperCase()}" data-row="${行}" data-column="${列}">
${键格(左, 顶, 格宽, 行高[行], 键, 配色)}
<text x="${左 + 格宽 - 13}" y="${顶 + 30}" text-anchor="end" font-size="16" fill="${配色.字}">${声标签}</text>
${韵标签}
</g>`;
	});
	const 形码 = 形码键位.map(({ 键, 单笔, 多笔 }, i) => {
		const 左 = 键盘左 + i * (形码格宽 + 格间距);
		const 根区左 = 左 + (形码格宽 - 每行根数 * 每根间距) / 2;
		return `<g data-shape-key="${键.toUpperCase()}">
${键格(左, 形码顶, 形码格宽, 形码高, 键, 色)}
${单笔.map((根, i) => 绘制笔画(根.笔画, 左 + 形码格宽 - 39 - i * 29, 形码顶 + 10, 26, 色.字, 根.id)).join("\n")}
${多笔.map((根, i) => 绘制笔画(根.笔画, 根区左 + (i % 每行根数) * 每根间距 + 2, 形码顶 + 46 + Math.floor(i / 每行根数) * 每根间距, 33, 色.字, 根.id)).join("\n")}
</g>`;
	});
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${宽}" height="${高}" viewBox="0 0 ${宽} ${高}" role="img" aria-labelledby="title desc">
<title id="title">冰雪二拼字根图</title>
<desc id="desc">声调位于三行十键的左侧，韵母列标于中排，${字根.length} 个启用字根列于下方。</desc>
<rect width="${宽}" height="${高}" fill="white"/>
<g font-family="PingFang SC, Noto Sans CJK SC, Source Han Sans SC, sans-serif">
<g aria-label="冰雪二拼">${图题.join("")}</g>
<text x="${边距 + 222}" y="61" font-size="24" fill="${色.说明}">字根图</text>
${声调.join("\n")}
${键盘.join("\n")}
<text x="${边距}" y="${形码顶 + 31}" font-size="20" fill="${色.字}">形码</text>
<text x="${边距}" y="${形码顶 + 55}" font-size="15" fill="${色.说明}">${字根.length} 根</text>
${形码.join("\n")}
</g></svg>\n`;
}
