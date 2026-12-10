/* ----------------------------------------------------------------------------
 * M5 求解器回归网
 *
 * 最重要的两条：
 *   1. 55 格 / 3 陪种 / kp=6 → 45±2 株、0 不达标（原型 v0.14 实测基准，方案 5.9）
 *   2. 同输入两次结果逐格相同（mulberry32 确定性，换成 Math.random 会立刻红）
 * 另外锁住果王黄金样本落点：17×12 预算 55 → 2 带 9 窗口 54 格 @(0,0)。
 * --------------------------------------------------------------------------*/

import { describe, expect, it } from 'vitest'
import {
  GOAL_MODES,
  buildKingBoard,
  buildNeighbours,
  kingPlan,
  kpCapFor,
  minCellsForGoal,
  mulberry32,
  pickSize,
  solve,
  type SolverResult,
} from '@core/solver'
import { buildStamp, resolveRole, tileStamp } from '@core/templates'

function fingerprint(r: SolverResult): string {
  return r.cells.map((c) => (c.role === null ? '.' : String(c.role))).join('')
}

describe('基础件', () => {
  it('mulberry32 同种子逐项一致，不同种子不同', () => {
    const a = mulberry32(12345)
    const b = mulberry32(12345)
    const c = mulberry32(12346)
    const seqA = Array.from({ length: 8 }, () => a())
    const seqB = Array.from({ length: 8 }, () => b())
    const seqC = Array.from({ length: 8 }, () => c())
    expect(seqA).toEqual(seqB)
    expect(seqA).not.toEqual(seqC)
    expect(seqA.every((v) => v >= 0 && v < 1)).toBe(true)
  })

  it('pickSize 挑浪费格少、接近正方的矩形；58 → 10×6 缺 2', () => {
    expect(pickSize(55)).toEqual({ w: 11, h: 5, waste: 0 })
    expect(pickSize(58).waste).toBe(2)
    expect(pickSize(58).w * pickSize(58).h - 58).toBe(2)
  })

  it('八邻域：角落 3、边 5、内部 8，缺角格不参与', () => {
    /* 4×3 只把前 10 格当耕地：(2,2)=10 / (3,2)=11 是缺角。
       (1,1) 本应有 8 邻，扣掉缺角 10 后是 7 —— 这条正是「缺角不参与邻域」的证据 */
    const nb = buildNeighbours(4, 3, 10)
    expect(nb[0]).toHaveLength(3)
    expect(nb[1]).toHaveLength(5)
    expect(nb[5]).toHaveLength(7)
    expect(nb[8]).not.toContain(10)
    const full = buildNeighbours(4, 3, 12)
    expect(full[5]).toHaveLength(8)
  })
})

describe('奇异求解器（原型基准）', () => {
  it('55 格 / 3 陪种 / kp=6 → 45±2 株、0 不达标', () => {
    const r = solve({ n: 55, k: 3, kp: 6, goal: 'catalog' })
    expect(r.engine).toBe('odd')
    expect(r.targetCount).toBeGreaterThanOrEqual(43)
    expect(r.targetCount).toBeLessThanOrEqual(47)
    expect(r.bad).toBe(0)
    expect(r.avgSame).toBeGreaterThan(0)
    expect(r.cells).toHaveLength(r.W * r.H)
  }, 20000)

  it('同样输入连点两次得到完全相同的棋盘', () => {
    const cfg = { n: 55, k: 3, kp: 6, goal: 'catalog' as const, steps: 12000 }
    expect(fingerprint(solve(cfg))).toBe(fingerprint(solve(cfg)))
  }, 20000)

  it('同类惩罚 kp 拉高 → 株数下降、平均同类下降', () => {
    const loose = solve({ n: 55, k: 3, kp: 0, goal: 'catalog', steps: 12000 })
    const strict = solve({ n: 55, k: 3, kp: 22, goal: 'catalog', steps: 12000 })
    expect(strict.targetCount).toBeLessThan(loose.targetCount)
    expect(strict.avgSame).toBeLessThan(loose.avgSame)
  }, 20000)

  it('90 格 / 6 陪种仍能全部达标', () => {
    const r = solve({ n: 90, k: 6, kp: 6, goal: 'catalog', steps: 12000 })
    expect(r.bad).toBe(0)
    expect(r.targetCount).toBeGreaterThan(60)
  }, 20000)

  it('kp 上限按耕地数动态给出，且落在 20–60', () => {
    const cap = kpCapFor(55, 3, 1500)
    expect(cap).toBeGreaterThanOrEqual(20)
    expect(cap).toBeLessThanOrEqual(60)
    expect(kpCapFor(55, 3, 1500)).toBe(cap) // 缓存命中
  }, 20000)
})

describe('M5-6 丰硕求解器（目标函数反向）', () => {
  it('丰硕收敛到全同品种密植：平均同类高于奇异，无硬门槛罚分', () => {
    const big = solve({ n: 55, k: 3, kp: 0, goal: 'money', steps: 12000 })
    const odd = solve({ n: 55, k: 3, kp: 0, goal: 'catalog', steps: 12000 })
    expect(big.engine).toBe('abundant')
    expect(big.avgSame).toBeGreaterThan(odd.avgSame)
    expect(big.avgSame).toBeGreaterThan(5)
    /* 目标是「同类越多越好」，所以每格都该是目标作物（role 0），不种陪种 */
    expect(big.cells.filter((c) => c.role === 0)).toHaveLength(big.n)
    expect(big.bad).toBe(0)
    expect(big.used).toBe(big.targetCount)
  }, 20000)

  it('刷钱与刷经验走同一引擎但目标权重不同', () => {
    const money = GOAL_MODES.find((g) => g.id === 'money')
    const xp = GOAL_MODES.find((g) => g.id === 'xp')
    expect(money?.engine).toBe('abundant')
    expect(xp?.engine).toBe('abundant')
    expect(money?.targetWeight).not.toBe(xp?.targetWeight)
    expect(money?.proxy).toContain('价格字段已删')
  })
})

describe('M5-5 果王确定性构造', () => {
  it('17×12 预算 55 → 2 带 9 窗口 54 格', () => {
    const p = kingPlan(55, 17, 12)
    expect(p).not.toBeNull()
    expect(p!.windows).toBe(9)
    expect(p!.bands).toBe(2)
    expect(p!.used).toBe(54)
    expect(p!.W).toBe(10)
    const b = buildKingBoard(p!)
    expect(b.H).toBe(6)
    expect(b.windows).toHaveLength(9)
    expect(b.rows[1]![0]).toBe('big')
    expect(b.rows[1]![1]).toBe('odd')
    expect(b.rows[0]![0]).toBe('normal')
  })

  it('15 格排满 5 列，给 8 个候选窗口（每多 3 格多 2 窗口）', () => {
    const p = kingPlan(15, 20, 14)
    expect(p).not.toBeNull()
    expect(p!.W).toBe(5)
    expect(p!.used).toBe(15)
    expect(p!.candidateWindows).toBe(8)
    expect(p!.windows).toBe(2) // 互不重叠、可同轮触发的仍只有 2 个
    const r = solve({ n: 15, k: 3, kp: 6, goal: 'king', cols: 20, rows: 14 })
    expect(r.W).toBe(5)
    expect(r.targetCount).toBe(15)
    expect(r.candidateWindows).toBe(8)
  })

  it('果王最小 6 格：solve 不再抬到 12，排 2 列 3 行给 2 个候选窗口', () => {
    const r = solve({ n: 6, k: 3, kp: 6, goal: 'king', cols: 20, rows: 14 })
    expect(r.W).toBe(2)
    expect(r.H).toBe(3)
    expect(r.used).toBe(6)
    expect(r.targetCount).toBe(6)
    expect(r.candidateWindows).toBe(2)
    expect(r.windows).toBe(1) // 互不重叠、可同轮触发的只有 1 个
  })

  it('minCellsForGoal：果王 6、其余模式 9', () => {
    expect(minCellsForGoal('king')).toBe(6)
    expect(minCellsForGoal('catalog')).toBe(9)
    expect(minCellsForGoal('money')).toBe(9)
    expect(minCellsForGoal('xp')).toBe(9)
  })

  it('格数 ↔ 候选窗口数按 3 格 2 窗口递增（6/9/12/15/18）', () => {
    const pairs: Array<[number, number, number]> = [
      [6, 2, 2],
      [9, 3, 4],
      [12, 4, 6],
      [15, 5, 8],
      [18, 6, 10],
    ]
    for (const [n, cols, wins] of pairs) {
      const p = kingPlan(n, 20, 14)
      expect(p, `n=${n}`).not.toBeNull()
      expect(p!.W, `n=${n} 列数`).toBe(cols)
      expect(p!.candidateWindows, `n=${n} 候选窗口`).toBe(wins)
      expect(p!.used, `n=${n} 格数`).toBe(n) // 3 的倍数必须排满，不许丢余格
    }
  })

  it('7×4 明确排不出三排单元', () => {
    expect(kingPlan(55, 7, 4)).toBeNull()
    const r = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 7, rows: 4 })
    expect(r.W).toBe(0)
    expect(r.windows).toBe(0)
  })

  it('果王结果每格都是目标作物，带 normal/big/odd 形态', () => {
    const r = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 20, rows: 14 })
    expect(r.engine).toBe('king')
    expect(r.windows).toBeGreaterThan(0)
    expect(r.cells.filter((c) => c.role === 0).length).toBe(r.targetCount)
    expect(r.cells.some((c) => c.quality === 'big')).toBe(true)
    expect(r.cells.some((c) => c.quality === 'odd')).toBe(true)
    expect(r.cells.some((c) => c.quality === 'normal')).toBe(true)
  })
})

describe('M5-7 目标模式', () => {
  it('四个模式都有标签与代理指标说明，且引擎各不相同', () => {
    expect(GOAL_MODES).toHaveLength(4)
    for (const g of GOAL_MODES) {
      expect(g.label.length).toBeGreaterThan(0)
      expect(g.proxy.length).toBeGreaterThan(10)
    }
    expect(new Set(GOAL_MODES.map((g) => g.engine)).size).toBe(3)
  })
})

describe('M5-1 / M5-2 模板印章', () => {
  it('丰硕田 3×3 全目标、无空格', () => {
    const u = buildStamp('abundant', 3)
    expect(u).toHaveLength(9)
    expect(u.every((c) => c.role === 0)).toBe(true)
  })

  it('奇异田 3×3：中心目标 + 外圈 8 格陪种循环', () => {
    const u = buildStamp('odd', 3)
    expect(u[4]!.role).toBe(0)
    expect(u.filter((c) => c.role !== 0)).toHaveLength(8)
    expect(new Set(u.filter((c) => c.role !== 0).map((c) => c.role)).size).toBe(3)
  })

  it('陪种不足 8 种时循环填满，不会留 undefined', () => {
    const u = buildStamp('odd', 2)
    expect(u.filter((c) => c.role !== 0).every((c) => c.role === 1 || c.role === 2)).toBe(true)
  })

  it('盖进选区：6×6 平铺成 36 格，角色只取合法值', () => {
    const cells = tileStamp('odd', 6, 6, 3)
    expect(cells).toHaveLength(36)
    expect(cells[0]!.role).toBe(1)
    /* 6×6 里第 2 行第 2 列（index 7）对应单元中心，应是目标作物 */
    expect(cells[7]!.role).toBe(0)
    expect(cells.every((c) => c.role === null || c.role >= 0)).toBe(true)
  })

  it('resolveRole 把角色映射成作物 id，null 表示不种', () => {
    expect(resolveRole(0, 'tomato', ['wheat', 'rice'])).toBe('tomato')
    expect(resolveRole(2, 'tomato', ['wheat', 'rice'])).toBe('rice')
    expect(resolveRole(null, 'tomato', ['wheat', 'rice'])).toBeNull()
    expect(resolveRole(9, 'tomato', ['wheat'])).toBeNull()
  })
})
