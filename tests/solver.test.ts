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
  KING_LAYOUT_MODES,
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
    const big = solve({ n: 55, k: 3, kp: 0, goal: 'xp', steps: 12000 })
    const odd = solve({ n: 55, k: 3, kp: 0, goal: 'catalog', steps: 12000 })
    expect(big.engine).toBe('abundant')
    expect(big.avgSame).toBeGreaterThan(odd.avgSame)
    expect(big.avgSame).toBeGreaterThan(5)
    /* 目标是「同类越多越好」，所以每格都该是目标作物（role 0），不种陪种 */
    expect(big.cells.filter((c) => c.role === 0)).toHaveLength(big.n)
    expect(big.bad).toBe(0)
    expect(big.used).toBe(big.targetCount)
  }, 20000)

  it('重复的「刷钱」已合并，丰硕只剩一档 abundant 引擎', () => {
    expect(GOAL_MODES.filter((g) => g.engine === 'abundant')).toHaveLength(1)
    const xp = GOAL_MODES.find((g) => g.id === 'xp')
    expect(xp?.label).toBe('丰硕')
    expect(xp?.proxy).toContain('生长天数')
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

describe('果王条带衔接：独立 / 紧凑', () => {
  it('两档常量齐全，默认仍是独立档（旧存档/旧调用结果不变）', () => {
    expect(KING_LAYOUT_MODES.map((m) => m.id)).toEqual(['separate', 'compact'])
    expect(kingPlan(55, 17, 12)!.mode).toBe('separate')
    expect(solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 17, rows: 12 }).kingLayout).toBe('separate')
    expect(solve({ n: 30, k: 3, kp: 6, goal: 'catalog', steps: 300 }).kingLayout).toBe('separate')
  })

  it('紧凑档 55 格：4 带只占 9 行，40 候选 / 12 并行', () => {
    const p = kingPlan(55, 17, 12, 'compact')!
    expect(p).not.toBeNull()
    expect(p.mode).toBe('compact')
    expect(p.bands).toBe(4)
    expect(p.W).toBe(6)
    expect(p.used).toBe(54)
    expect(p.candidateWindows).toBe(40)
    expect(p.windows).toBe(12)
    /* 共享行必须够长，所以每带列数统一 */
    expect(p.bandCols).toEqual([6, 6, 6, 6])

    const b = buildKingBoard(p)
    expect(b.H).toBe(2 * 4 + 1)
    expect(b.windows).toHaveLength(12)
    for (let y = 0; y < b.H; y += 2) {
      expect(b.rows[y]!.every((q) => q === 'normal'), `第 ${y} 行应全是普通`).toBe(true)
    }
    for (let y = 1; y < b.H; y += 2) {
      expect(b.rows[y]![0]).toBe('big')
      expect(b.rows[y]![1]).toBe('odd')
    }
  })

  it('同格数预算下紧凑档窗口严格更多，独立档黄金样本不被改动', () => {
    const sep = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 17, rows: 12 })
    const cmp = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 17, rows: 12, kingLayout: 'compact' })
    expect([sep.H, sep.candidateWindows, sep.windows, sep.used]).toEqual([6, 32, 9, 54])
    expect(cmp.H).toBe(9)
    expect(cmp.candidateWindows).toBeGreaterThan(sep.candidateWindows)
    expect(cmp.windows).toBeGreaterThan(sep.windows)
    expect(cmp.used).toBeLessThanOrEqual(sep.used)
    expect(cmp.targetCount).toBe(cmp.used) // 每格都种满，没有缺角
  })

  it('紧凑档并行窗口互不重叠：每带统一取上族 2×2 就避开共享行', () => {
    const b = buildKingBoard(kingPlan(55, 17, 12, 'compact')!)
    const occupied = new Set<string>()
    for (const w of b.windows) {
      /* 上族窗口 = 顶普通行 (y−1) + 变异行 (y)，两列 (x, x+1) */
      for (let dy = -1; dy <= 0; dy++) {
        for (let dx = 0; dx <= 1; dx++) {
          const key = `${w.x + dx}:${w.y + dy}`
          expect(occupied.has(key), `格子 ${key} 被两个并行窗口共用`).toBe(false)
          occupied.add(key)
        }
      }
    }
    expect(occupied.size).toBe(b.windows.length * 4)
  })

  it('紧凑档边界：6 格与独立档一致，15 格只有一带、无共享机会', () => {
    const c6 = kingPlan(6, 20, 14, 'compact')!
    const s6 = kingPlan(6, 20, 14)!
    expect([c6.W, c6.used, c6.candidateWindows, c6.windows]).toEqual([2, 6, 2, 1])
    expect([s6.W, s6.used, s6.candidateWindows]).toEqual([2, 6, 2])
    const c15 = kingPlan(15, 20, 14, 'compact')!
    expect(c15.bands).toBe(1)
    expect(c15.W).toBe(5)
    expect(c15.candidateWindows).toBe(8)
  })

  it('紧凑档同样遵守画布尺寸：7×4 排不出', () => {
    expect(kingPlan(55, 7, 4, 'compact')).toBeNull()
    const r = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 7, rows: 4, kingLayout: 'compact' })
    expect(r.W).toBe(0)
    expect(r.kingLayout).toBe('compact')
  })

  it('紧凑档确定性：同输入两次棋盘逐格一致', () => {
    const cfg = { n: 55, k: 3, kp: 6, goal: 'king' as const, cols: 17, rows: 12, kingLayout: 'compact' as const }
    expect(fingerprint(solve(cfg))).toBe(fingerprint(solve(cfg)))
  })
})

describe('M5-7 目标模式', () => {
  it('三档对应三种变异目标：果王 / 奇异 / 丰硕，引擎各不相同', () => {
    expect(GOAL_MODES).toHaveLength(3)
    expect(GOAL_MODES.map((g) => g.label)).toEqual(['果王', '奇异', '丰硕'])
    for (const g of GOAL_MODES) {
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
