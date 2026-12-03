//! 从键域、归并边与拆分约束构造种群。只交流满足两区预算的完整决策。
use super::*;
use rand::seq::SliceRandom;
use std::{sync::Mutex, time::Duration};

pub const 默认小集合根数上限: usize = 150;

struct 搜索空间 {
    小根上限: usize,
    键域: Vec<u32>,
    必要: Vec<usize>,
    有免费: Vec<Vec<usize>>,
    部件根: Vec<Vec<usize>>,
    多根候选: Vec<(usize, usize)>,
}

impl 搜索空间 {
    fn 新建(模型: &上下文, 小根上限: usize) -> Self {
        let mut 键域: Vec<u32> = 模型
            .根
            .iter()
            .map(|根| {
                (1..=30)
                    .filter(|&k| 根.落键.包含(k))
                    .fold(0, |m, k| m | (1 << k))
                    | u32::from(根.是备选())
            })
            .collect();
        // 强归并子根的键域同时约束它的目标，必须逆拓扑传播。
        for &r in 模型.归并.顺序.iter().rev() {
            if let [布局::归并(p)] = 模型.根[r].空间[..] {
                键域[p] &= 键域[r];
            }
        }
        let 必要 = (0..模型.根.len())
            .filter(|&r| !模型.根[r].是备选() && 模型.根[r].空间.len() > 1)
            .collect();
        let 有免费 = 模型
            .根
            .iter()
            .map(|根| {
                根.空间
                    .iter()
                    .enumerate()
                    .filter_map(|(i, v)| (!matches!(v, 布局::键(_))).then_some(i))
                    .collect()
            })
            .collect();
        let 部件根 = 模型
            .部件
            .iter()
            .map(|件| {
                let mut 根: Vec<_> = 模型.候选[件.候选.clone()]
                    .iter()
                    .flat_map(|项| 项.根.iter().copied())
                    .collect();
                根.sort_unstable();
                根.dedup();
                根.retain(|&r| 模型.根[r].空间.len() > 1);
                根
            })
            .collect();
        let 多根候选 = 模型
            .部件
            .iter()
            .enumerate()
            .flat_map(|(件, 数据)| 数据.候选.clone().map(move |候| (件, 候)))
            .filter(|&(_, 候)| 模型.候选[候].根.len() > 1)
            .collect();
        Self {
            小根上限,
            多根候选,
            键域,
            必要,
            有免费,
            部件根,
        }
    }

    fn 换候选根(
        &self, 模型: &上下文, 状态: &mut 状态, 工作: &mut 工作区, 随机: &mut 随机
    ) {
        let (件, 候) = self.多根候选[随机.范围(self.多根候选.len())];
        let 根表 = &模型.候选[候].根;
        let 新 = 根表[随机.范围(根表.len())];
        let 旧 = 状态.决策.选根[候];
        if 新 != 旧 && 是小集合(状态.键[新]) {
            工作.选根.push((候, 旧));
            状态.决策.选根[候] = 新;
            工作.标部件(件, false);
        }
    }

    fn 构造(&self, 模型: &上下文, 随机: &mut 随机, 尝试: usize) -> Option<决策> {
        let mut 键 = vec![0; 模型.根.len()];
        let mut 安排 = vec![0; 模型.根.len()];
        for &r in &模型.归并.顺序 {
            let 根 = &模型.根[r];
            let mut 最好 = None;
            // 先关掉大多数任选根、优先免费归并。重试时也抽取其他可行的 B 分区。
            let 偏好小 = !尝试.is_multiple_of(4) && 随机.范围(10) == 0;
            let 启用 = !尝试.is_multiple_of(4) && 随机.范围(140) == 0;
            for (i, &项) in 根.空间.iter().enumerate() {
                let Some(k) = 根.取键(i, &键) else {
                    continue;
                };
                if self.键域[r] & (1 << k) == 0 {
                    continue;
                }
                if 模型
                    .同笔主根
                    .is_some_and(|组| 组.contains(&r) && 组.iter().any(|&p| 键[p] == k))
                {
                    continue;
                }
                let 值 = (
                    根.是备选() && (k != 0) != 启用,
                    k != 0 && 是小集合(k) != 偏好小,
                    matches!(项, 布局::键(_)),
                    随机.状态.random::<u32>(),
                );
                if 最好.is_none_or(|(前, _, _)| 值 < 前) {
                    最好 = Some((值, i, k));
                }
            }
            let (_, i, k) = 最好?;
            安排[r] = i;
            键[r] = k;
        }
        if !模型.同笔键合法(&键) {
            return None;
        }
        let 选根: Vec<_> = 模型
            .候选
            .iter()
            .map(|候| {
                候.根
                    .iter()
                    .copied()
                    .find(|&r| 是小集合(键[r]))
                    .unwrap_or(无根)
            })
            .collect();
        let 拆分 = self.相容拆分(模型, &选根, 随机)?;
        Some(决策 {
            安排,
            选根,
            重复: vec![1; 拆分.len()],
            拆分,
        })
    }

    fn 相容拆分(
        &self, 模型: &上下文, 选根: &[usize], 随机: &mut 随机
    ) -> Option<Vec<usize>> {
        let mut 菜单 = Vec::new();
        for (件, 数据) in 模型.部件.iter().enumerate() {
            let mut 长 = usize::MAX;
            let mut 选项 = Vec::new();
            for (i, 分) in 数据.拆分.iter().enumerate() {
                if 分.len() > 长 {
                    break;
                }
                if 分.iter().all(|&c| 选根[c] != 无根) {
                    长 = 分.len();
                    选项.push(i);
                }
            }
            if 选项.is_empty() {
                return None;
            }
            选项.shuffle(&mut 随机.状态);
            菜单.push((件, 选项));
        }
        菜单.sort_by_key(|(_, v)| v.len());
        let mut 拆分 = vec![0; 菜单.len()];
        let mut 占用 = 模型.冲突.空集();
        // 迭代回溯，先处理最少候选的部件。限制每次构造的工作量以便及时换分区。
        let mut 下标 = vec![0; 菜单.len()];
        let mut 层 = 0;
        for _ in 0..(菜单.len() * 30 + 1) {
            if 层 == 菜单.len() {
                return Some(拆分);
            }
            let (件, 项) = &菜单[层];
            if let Some(&分) = 项.get(下标[层]) {
                下标[层] += 1;
                let 号 = 模型.冲突.起点[*件] + 分;
                if 模型.冲突.相容(号, &占用) {
                    占用[号 / 64] |= 1 << (号 % 64);
                    拆分[*件] = 分;
                    层 += 1
                }
            } else {
                if 层 == 0 {
                    return None;
                }
                下标[层] = 0;
                层 -= 1;
                let 件 = 菜单[层].0;
                let 号 = 模型.冲突.起点[件] + 拆分[件];
                占用[号 / 64] &= !(1 << (号 % 64));
            }
        }
        None
    }
}

// 报价项按（重码增量，根索引，安排索引）排序。下标 0 为补集合，1 为 B。
#[derive(Default)]
struct 名额报价 {
    付费: Vec<usize>,
    回收: [Vec<(isize, usize, usize)>; 2],
}

#[derive(Clone)]
struct 记录 {
    重码: usize,
    解: 决策,
}

impl 记录 {
    fn 更新(最好: &mut Option<Self>, 状态: &状态, 预算: 预算, 小根上限: usize) {
        if 状态.小根 <= 小根上限
            && 状态.小组 <= 预算.小集合
            && 状态.补组 <= 预算.补集合
            && 最好.as_ref().is_none_or(|旧| 状态.重码 < 旧.重码)
        {
            *最好 = Some(Self {
                重码: 状态.重码,
                解: 状态.决策.clone(),
            });
        }
    }
}
impl 上下文 {
    /// 用独立的冷启动线程搜索，并周期性交换预算内最优解。
    pub fn 限时搜索(
        &self, 秒: u32, 线程: usize, 种子: u64, 预算: 预算
    ) -> 结果<决策> {
        self.限时搜索按根数(秒, 线程, 种子, 预算, 默认小集合根数上限)
    }
    pub fn 限时搜索按根数(
        &self,
        秒: u32,
        线程: usize,
        种子: u64,
        预算: 预算,
        小根上限: usize,
    ) -> 结果<决策> {
        检查(秒 > 0 && 线程 > 0, "秒数与线程数必须大于零")?;
        let 开始 = Instant::now();
        let 时长 = Duration::from_secs(秒.into());
        let 空间 = 搜索空间::新建(self, 小根上限);
        let 共享 = Mutex::new(None::<记录>);
        std::thread::scope(|域| -> 结果<()> {
            let mut 线程组 = Vec::new();
            for i in 0..线程 {
                let 空间 = &空间;
                let 共享 = &共享;
                线程组.push(std::thread::Builder::new().spawn_scoped(
                    域,
                    move || -> 结果<()> {
                        let mut 随机 = 随机::新建(
                            种子.wrapping_add((i as u64).wrapping_mul(0x9e3779b97f4a7c15)),
                        );
                        let mut 次 = 0;
                        while 开始.elapsed() < 时长 {
                            if let Some(解) = 空间.构造(self, &mut 随机, 次) {
                                return self.限时改进(
                                    空间,
                                    解,
                                    &mut 随机,
                                    预算,
                                    || 开始.elapsed().as_secs_f64() / 时长.as_secs_f64(),
                                    共享,
                                );
                            }
                            次 += 1;
                        }
                        Ok(())
                    },
                )?);
            }
            for 句柄 in 线程组 {
                句柄.join().map_err(|_| 报错("搜索线程异常"))??;
            }
            Ok(())
        })?;
        共享
            .into_inner()
            .unwrap()
            .map(|记| 记.解)
            .ok_or_else(|| 报错("限时内未找到满足 B 组数、B 根数和补集合例外组数上限的解"))
    }

    fn 碰撞根(
        &self, 状态: &状态, 空间: &搜索空间, 随机: &mut 随机
    ) -> Option<usize> {
        for _ in 0..32 {
            let 字 = 随机.范围(self.字.len());
            let 码 = 状态.码[字];
            if 码 == 0 || 状态.计数[码 as usize] < 2 {
                continue;
            }
            let 数据 = &self.字[字];
            let 位 = 随机.范围(3);
            let (件, 位) = match 数据.整字 {
                Some(c) => (c, 位),
                None => match 数据.来源[位] {
                    来源::根(r) => return Some(r),
                    来源::部件(c, p) => (c, p),
                    来源::空 => continue,
                },
            };
            if !空间.部件根[件].is_empty() && 随机.范围(3) == 0 {
                return Some(空间.部件根[件][随机.范围(空间.部件根[件].len())]);
            }
            if let Some(&候) = self.部件[件].拆分[状态.决策.拆分[件]].get(位) {
                return Some(状态.决策.选根[候]);
            }
        }
        None
    }

    fn 单根报价(
        &self,
        状态: &mut 状态,
        工作: &mut 工作区,
        随机: &mut 随机,
        r: usize,
        新: usize,
    ) -> Option<(isize, usize, usize)> {
        let (小, 补, 重) = (状态.小组, 状态.补组, 状态.重码);
        let 启用 = self.根[r].空间[状态.决策.安排[r]] == 布局::关闭;
        工作.清空();
        工作.改安排(状态, r, 新);
        let 合法 = self.更新(状态, 工作, 随机, 启用);
        let 差 = 状态.重码 as isize - 重 as isize;
        工作.回退(状态);
        状态.小组 = 小;
        状态.补组 = 补;
        合法.then_some((差, r, 新))
    }

    /// 精确试算撤销一个付费安排的代价。给新根腾名额时优先配对损失较小的撤销动作。
    fn 回收报价(
        &self,
        状态: &mut 状态,
        工作: &mut 工作区,
        空间: &搜索空间,
        随机: &mut 随机,
        付费: &[usize],
    ) -> [Vec<(isize, usize, usize)>; 2] {
        let mut 表 = [Vec::new(), Vec::new()];
        for &r in 付费 {
            let 区 = usize::from(是小集合(状态.键[r]));
            let 最低 = 空间.有免费[r]
                .iter()
                .filter_map(|&新| self.单根报价(状态, 工作, 随机, r, 新))
                .min();
            表[区].extend(最低);
        }
        for 区 in &mut 表 {
            区.sort_unstable();
        }
        表
    }

    fn 提议根交换(
        &self,
        状态: &mut 状态,
        工作: &mut 工作区,
        随机: &mut 随机,
        类型: usize,
        空间: &搜索空间,
        预算: 预算,
        报价: &名额报价,
    ) {
        let 付费 = &报价.付费;
        let 回收 = &报价.回收;
        let r = if 类型 < 55 {
            self.碰撞根(状态, 空间, 随机)
        } else if 类型 < 78 && !空间.必要.is_empty() {
            Some(空间.必要[随机.范围(空间.必要.len())])
        } else if !付费.is_empty() {
            Some(付费[随机.范围(付费.len())])
        } else {
            None
        };
        let Some(mut r) = r else { return };
        while let 布局::归并(p) = self.根[r].空间[状态.决策.安排[r]] {
            if self.根[r].空间.len() > 1 && 随机.范围(2) == 0 {
                break;
            }
            r = p;
        }
        let 根 = &self.根[r];
        if 根.空间.len() < 2 {
            return;
        }
        let 免 = &空间.有免费[r];
        let 新 = if 类型 >= 78 && !免.is_empty() {
            免[随机.范围(免.len())]
        } else {
            随机.范围(根.空间.len())
        };
        let 旧 = 根.空间[状态.决策.安排[r]];
        工作.改安排(状态, r, 新);
        if let 布局::键(k) = 根.空间[新]
            && !matches!(旧,布局::键(原) if 是小集合(原)==是小集合(k))
            && (if 是小集合(k) {
                状态.小组 >= 预算.小集合
            } else {
                状态.补组 >= 预算.补集合
            })
            && 随机.范围(5) != 0
        {
            let 表 = &回收[usize::from(是小集合(k))];
            if !表.is_empty() {
                for _ in 0..5 {
                    let i = 随机
                        .范围(表.len())
                        .min(随机.范围(表.len()))
                        .min(随机.范围(表.len()));
                    let (_, p, 退) = 表[i];
                    if p != r
                        && matches!(self.根[p].空间[状态.决策.安排[p]],布局::键(原) if 是小集合(原)==是小集合(k))
                    {
                        工作.改安排(状态, p, 退);
                        break;
                    }
                }
            }
        }
    }

    fn 限时改进(
        &self,
        空间: &搜索空间,
        解: 决策,
        随机: &mut 随机,
        预算: 预算,
        mut 读进度: impl FnMut() -> f64,
        共享: &Mutex<Option<记录>>,
    ) -> 结果<()> {
        let mut 状态 = 状态::新建(self, 解, true)?;
        let mut 工作 = 工作区::新建(self);
        let mut 最好 = None::<记录>;
        记录::更新(&mut 最好, &状态, 预算, 空间.小根上限);
        let mut 报价 = 名额报价::default();
        let mut 轮 = 0;
        let mut 批 = 0;
        loop {
            let 进度 = 读进度();
            let 新轮 = (进度 * 8.) as usize;
            if 新轮 != 轮 {
                let mut 榜 = 共享.lock().unwrap();
                if let Some(记) = &最好
                    && 榜.as_ref().is_none_or(|旧| 记.重码 < 旧.重码)
                {
                    *榜 = Some(记.clone());
                }
                if 进度 >= 1. {
                    break;
                }
                if let Some(记) = 榜.as_ref()
                    && 随机.范围(4) != 0
                {
                    let 解 = 记.解.clone();
                    drop(榜);
                    状态 = super::状态::新建(self, 解, true)?;
                }
                轮 = 新轮;
                批 = 0;
            }
            let 段内 = (进度 * 8.).fract();
            let 温度 = if 轮 == 0 { 2.6 } else { 1.15 } * (1. - 段内).powi(2) + 0.08;
            let 惩罚 = 5. + 12. * 段内;
            let 评分 = |s: &状态| {
                s.重码 as f64
                    + 惩罚
                        * (s.小组.saturating_sub(预算.小集合)
                            + s.补组.saturating_sub(预算.补集合)
                            + s.小根.saturating_sub(空间.小根上限)) as f64
            };
            // 付费根变化较慢。抽到已过期的项时按当前状态检查。
            报价.付费.clear();
            报价.付费.extend((0..self.根.len()).filter(|&r| {
                Some(r) != self.零声母
                    && matches!(self.根[r].空间[状态.决策.安排[r]], 布局::键(_))
                    && !空间.有免费[r].is_empty()
            }));
            if 批 % 8 == 0 {
                报价.回收 = self.回收报价(&mut 状态, &mut 工作, 空间, 随机, &报价.付费);
            }
            批 += 1;
            for _ in 0..512 {
                工作.清空();
                let 类型 = 随机.范围(100);
                if !空间.多根候选.is_empty() && 随机.范围(32) == 0 {
                    空间.换候选根(self, &mut 状态, &mut 工作, 随机);
                } else if 类型 < 22 {
                    self.提议(&mut 状态, &mut 工作, 随机, &空间.必要);
                } else {
                    self.提议根交换(&mut 状态, &mut 工作, 随机, 类型, 空间, 预算, &报价);
                }
                if 工作.安排.is_empty()
                    && 工作.拆分.is_empty()
                    && 工作.重复.is_empty()
                    && 工作.选根.is_empty()
                {
                    continue;
                }
                let (小, 补) = (状态.小组, 状态.补组);
                let 旧分 = 评分(&状态);
                let 启用 = 工作
                    .安排
                    .iter()
                    .any(|&(r, 旧)| self.根[r].空间[旧] == 布局::关闭);
                if self.更新(&mut 状态, &mut 工作, 随机, 启用) {
                    let 差 = 评分(&状态) - 旧分;
                    if 差 <= 0. || 随机.小数().ln() < -差 / 温度 {
                        记录::更新(&mut 最好, &状态, 预算, 空间.小根上限);
                        continue;
                    }
                }
                工作.回退(&mut 状态);
                状态.小组 = 小;
                状态.补组 = 补;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::feihua::tests::小模型;

    // 固定每批的进度，隔离墙钟与线程调度差异；比较起点、输出、消耗的随机序列。
    fn 单线轨迹(模型: &上下文) -> (决策, 决策, u64) {
        let 空间 = 搜索空间::新建(模型, 默认小集合根数上限);
        let mut 随机 = 随机::新建(578);
        let 解 = (0..100)
            .find_map(|次| 空间.构造(模型, &mut 随机, 次))
            .unwrap();
        let 榜 = Mutex::new(None);
        let mut 批 = 0;
        模型
            .限时改进(
                &空间,
                解.clone(),
                &mut 随机,
                预算::default(),
                || {
                    let 进度 = 批 as f64 / 24.;
                    批 += 1;
                    进度
                },
                &榜,
            )
            .unwrap();
        let 结果 = 榜.into_inner().unwrap().unwrap().解;
        状态::新建(模型, 结果.clone(), true)
            .unwrap()
            .核验(模型)
            .unwrap();
        (解, 结果, 随机.状态.random())
    }

    #[test]
    fn 替换合法初始决策不改变固定工作量的轨迹() {
        let mut 模型 = 小模型();
        let 原 = 状态::新建(&模型, 模型.初始.clone(), true).unwrap();
        let 第一条 = 单线轨迹(&模型);
        let mut 另 = 模型.初始.clone();
        另.安排[2] = 4;
        另.拆分[0] = 1;
        另.重复[0] = 3;
        let 状态 = 状态::新建(&模型, 另, false).unwrap();
        assert_ne!(原.重码, 状态.重码);
        模型.初始 = 状态.决策;
        assert_eq!(第一条, 单线轨迹(&模型));
    }
}
