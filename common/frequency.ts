import { readSheet } from "read-excel-file/node";

const 字频来源 =
	"https://faculty.blcu.edu.cn/xinghb/zh_CN/article/167473/content/1437.htm";
const 字频地址 =
	"https://faculty.blcu.edu.cn/system/resource/tsites/download.jsp?ap=jswzfj&fl=Az2Q3iUBBfai&uid=2820&fid=7982d739e9d57796f8743eaee3c06702";
export async function 下载字频() {
	const 响应 = await fetch(字频地址, {
		headers: { Referer: 字频来源 },
		signal: AbortSignal.timeout(20000),
	});
	if (!响应.ok) throw Error(`下载北语字频表失败：HTTP ${响应.status}`);
	const [标题, ...行] = await readSheet(
		await 响应.arrayBuffer(),
		"25亿字文学语料汉字频率表",
	);
	// 末行仅有 token 列的合计值，不能当作单字。
	const 合计 = 行.pop();
	if (
		标题?.[1] !== "character" ||
		标题[2] !== "token" ||
		!行.length ||
		合计?.[1] !== null
	)
		throw Error("北语字频表缺少 character、token 列或合计行");
	const 字频 = new Map<string, number>();
	let 总频数 = 0;
	for (const [, 字, 频数] of 行) {
		if (
			typeof 字 !== "string" ||
			[...字].length !== 1 ||
			typeof 频数 !== "number" ||
			!Number.isSafeInteger(频数) ||
			频数 < 0 ||
			字频.has(字)
		)
			throw Error(`北语字频表条目无效：${字} ${频数}`);
		字频.set(字, 频数);
		总频数 += 频数;
	}
	if (总频数 !== 合计[2] || 总频数 <= 0)
		throw Error("北语字频表合计与逐字频数之和不符");
	return 字频;
}
