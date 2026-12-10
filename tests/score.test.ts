/* ----------------------------------------------------------------------------
 * score.test.ts — 丰硕/奇异/果王（M2-8 / M2-9）
 *
 * 三组「符合规则文档」的标准布局，加边界与降级用例。
 * 最重要的那条是「3×3 中心 = 0.40」——它把权重表、邻居分母、幂曲线三件事焊在一起，
 * 任何一个改错都会立刻红。
 * --------------------------------------------------------------------------*/

import { describe, expect, it } from 'vitest'
import { conflictingWindows, findKingWindows, collectWindow } from '../src/core/king'
import { neighbors8, plantedNeighbors8, cellIndex } from '../src/core/neighbors'
import { bigScore, oddScore, scoreCell, scoreScene } from '../src/core/score'
import { DEFAULT_WEIGHTS } from '../src/core/weights'
import { emptyScene, fillAll, plantAt } from './helpers'

describe('M2-7 八格邻居', () => {
  it('内部格有 8 个邻居，斜向算', () => {
    const s = emptyScene(5, 5)
    expect(neighbors8(s, 2, 2)).toHaveLength(8)
  })

  it('角落只有 3 个、边上 5 个，且不返回 undefined 占位', () => {
    const s = emptyScene(5, 5)
    expect(neighbors8(s, 0, 0)).toHaveLength(3)
    expect(neighbors8(s, 0, 2)).toHaveLength(5)
    expect(neighbors8(s, 0, 0).every((i) => Number.isInteger(i) && i >= 0 && i < 25)).toBe(true)
  })

  it('越界坐标返回 -1，不返回 NaN', () => {
    const s = emptyScene(5, 5)
    expect(cellIndex(s, -1, 0)).toBe(-1)
    expect(cellIndex(s, 5, 0)).toBe(-1)
    expect(cellIndex(s, 1.5, 0)).toBe(-1)
  })

  it('只统计已种作物：空格与坑位不算邻居', () => {
    const s = emptyScene(3, 3)
    plantAt(s, 0, 0, 'tomato')
    s.cells[1] = { kind: 'pit' }
    s.cells[3] = { kind: 'empty' }
    expect(plantedNeighbors8(s, 1, 1)).toEqual([0])
  })
})

describe('M2-8 丰硕评分（pBig）', () => {
  it('3×3 九宫格中心 = 0.40，与三测经验值对齐', () => {
    const s = emptyScene(3, 3)
    fillAll(s, 'tomato')
    expect(bigScore(s, 1, 1)).toBeCloseTo(0.4, 10)
  })

  it('角落只有 1 个同类时用 8 作分母：0.02 + 0.38 × (1/8) = 0.0675', () => {
    /*
     * 这条防的是原型的老 bug：拿 `neighbors.length` 当分母，角落 1/1 = 满密度，
     * 于是「摆角落白赚 40%」，与「3×3 最优」的实测结论直接冲突。
     */
    const s = emptyScene(2, 2)
    plantAt(s, 0, 0, 'tomato')
    plantAt(s, 1, 1, 'tomato')
    expect(bigScore(s, 0, 0)).toBeCloseTo(0.0675, 10)
  })

  it('周围全异类 → 只剩基线 0.02', () => {
    const s = emptyScene(3, 3)
    fillAll(s, 'corn')
    plantAt(s, 1, 1, 'tomato')
    expect(bigScore(s, 1, 1)).toBeCloseTo(DEFAULT_WEIGHTS.bigBase, 10)
  })

  it('空格与未种格返回 0，不返回 NaN', () => {
    const s = emptyScene(3, 3)
    expect(bigScore(s, 1, 1)).toBe(0)
    expect(bigScore(s, 99, 99)).toBe(0)
  })
})

describe('M2-8 奇异评分（pOdd）', () => {
  it('异类种类数而不是个体数：8 个邻居全是同一个异种，只算 1 种', () => {
    const s = emptyScene(3, 3)
    fillAll(s, 'corn')
    plantAt(s, 1, 1, 'tomato')
    /* k=1 → 0.01 + 0.34 × 1/(1+3) = 0.095 */
    expect(oddScore(s, 1, 1)).toBeCloseTo(0.01 + 0.34 * 0.25, 10)
  })

  it('9 色九宫格：k=8，饱和曲线到 0.01 + 0.34 × 8/11', () => {
    const s = emptyScene(3, 3)
    const crops = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
    let k = 0
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        if (x === 1 && y === 1) continue
        plantAt(s, x, y, crops[k++] ?? 'a')
      }
    }
    plantAt(s, 1, 1, 'center')
    expect(oddScore(s, 1, 1)).toBeCloseTo(0.01 + 0.34 * (8 / 11), 10)
  })

  it('种类数比个体数管用：1 种异类 8 株 < 3 种异类各 2 株', () => {
    const one = emptyScene(3, 3)
    fillAll(one, 'corn')
    plantAt(one, 1, 1, 'tomato')

    const three = emptyScene(3, 3)
    const mix = ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b']
    let k = 0
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (!(x === 1 && y === 1)) plantAt(three, x, y, mix[k++] ?? 'a')
    plantAt(three, 1, 1, 'tomato')

    expect(oddScore(three, 1, 1)).toBeGreaterThan(oddScore(one, 1, 1))
  })

  it('周围全同类 → 门槛不成立，只剩 0.01 基线', () => {
    const s = emptyScene(3, 3)
    fillAll(s, 'tomato')
    expect(oddScore(s, 1, 1)).toBeCloseTo(DEFAULT_WEIGHTS.oddBase, 12)
  })
})

describe('M2-8 互斥归一与整片汇总', () => {
  it('把 cap 调到 1 也不让 pBig + pOdd 超过 1', () => {
    const s = emptyScene(3, 3)
    const mix = ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b']
    let k = 0
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (!(x === 1 && y === 1)) plantAt(s, x, y, mix[k++] ?? 'a')
    plantAt(s, 1, 1, 'a')
    const extreme = { ...DEFAULT_WEIGHTS, bigCap: 1, oddCap: 1, bigBase: 0.5, oddBase: 0.5 }
    const sc = scoreCell(s, 1, 1, extreme)
    /* 未归一前：pBig = 0.5 + 0.5×(3/8) = 0.6875，pOdd = 0.5 + 0.5×(2/5) = 0.7 */
    expect(sc.pBig + sc.pOdd).toBeCloseTo(1, 10)
    /* 归一按比例压，不改变两者比值 */
    expect(sc.pBig / sc.pOdd).toBeCloseTo(0.6875 / 0.7, 10)
  })

  it('整片汇总：空格为 null、已种格有分数、果王窗口一并算出', () => {
    const s = emptyScene(4, 3)
    fillAll(s, 'tomato')
    plantAt(s, 0, 1, 'tomato', 'big')
    plantAt(s, 1, 1, 'tomato', 'odd')
    const r = scoreScene(s)
    expect(r.planted).toBe(12)
    expect(r.cells).toHaveLength(12)
    expect(r.cells.every((c) => c !== null)).toBe(true)
    expect(r.kingWindows.length).toBeGreaterThan(0)
  })

  it('空画布不崩：planted 0、概率 0', () => {
    const r = scoreScene(emptyScene(5, 5))
    expect(r.planted).toBe(0)
    expect(r.pBigAvg).toBe(0)
    expect(r.pOddAvg).toBe(0)
    expect(r.kingWindows).toEqual([])
  })
})

describe('M2-9 果王窗口', () => {
  it('标准三排布局（4×3）产出 6 个候选窗口，每个吃掉 2 株普通苗', () => {
    const s = emptyScene(4, 3)
    for (let x = 0; x < 4; x++) {
      plantAt(s, x, 0, 'tomato')
      plantAt(s, x, 2, 'tomato')
    }
    plantAt(s, 0, 1, 'tomato', 'big')
    plantAt(s, 1, 1, 'tomato', 'odd')
    plantAt(s, 2, 1, 'tomato', 'big')
    plantAt(s, 3, 1, 'tomato', 'odd')

    const windows = findKingWindows(s)
    /* 3 列 × 2 行 = 6 个 2×2 位置全部成立；不是每格算一次 */
    expect(windows).toHaveLength(6)
    expect(windows.every((w) => w.wasted.length === 2)).toBe(true)
    expect(windows.every((w) => w.triggers.length > 0)).toBe(true)
    expect(windows.every((w) => w.crop === 'tomato')).toBe(true)
  })

  it('10×10 交替果王田只算出 81 个窗口，不是 100 个（原型虚高一个数量级）', () => {
    const s = emptyScene(10, 10)
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) plantAt(s, x, y, 'tomato', (x + y) % 2 === 0 ? 'big' : 'odd')
    }
    expect(findKingWindows(s)).toHaveLength(81)
  })

  it('跨品种永不成立：2×2 里丰/异是两个品种 → null', () => {
    const s = emptyScene(2, 2)
    plantAt(s, 0, 0, 'tomato', 'big')
    plantAt(s, 1, 0, 'corn', 'odd')
    plantAt(s, 0, 1, 'tomato')
    plantAt(s, 1, 1, 'tomato')
    expect(collectWindow(s, 0, 0)).toBeNull()
  })

  it('未成熟的丰/异不算：判定只在成熟瞬间发生', () => {
    const s = emptyScene(2, 2)
    plantAt(s, 0, 0, 'tomato', 'big', false)
    plantAt(s, 1, 0, 'tomato', 'odd', false)
    plantAt(s, 0, 1, 'tomato')
    plantAt(s, 1, 1, 'tomato')
    expect(collectWindow(s, 0, 0)).toBeNull()
  })

  it('只有丰硕没有奇异 → 窗口不成立（缺一永远不出金）', () => {
    const s = emptyScene(2, 2)
    fillAll(s, 'tomato')
    plantAt(s, 0, 0, 'tomato', 'big')
    expect(collectWindow(s, 0, 0)).toBeNull()
  })

  it('窗口含空格 → 不成立（四块相邻田地里必须都有作物）', () => {
    const s = emptyScene(2, 2)
    plantAt(s, 0, 0, 'tomato', 'big')
    plantAt(s, 1, 0, 'tomato', 'odd')
    plantAt(s, 0, 1, 'tomato')
    expect(collectWindow(s, 0, 0)).toBeNull()
  })

  it('触发源只认窗口外的成熟普通同类；外圈里放一株就够', () => {
    const s = emptyScene(5, 5)
    plantAt(s, 1, 1, 'tomato', 'big')
    plantAt(s, 2, 1, 'tomato', 'odd')
    plantAt(s, 1, 2, 'tomato')
    plantAt(s, 2, 2, 'tomato')
    /* 暂无外圈普通苗 → 窗口成立但触发不了 */
    const before = collectWindow(s, 1, 1)
    expect(before?.triggers).toEqual([])

    plantAt(s, 3, 2, 'tomato')
    expect(collectWindow(s, 1, 1)?.triggers.length).toBe(1)
  })

  it('相邻窗口抢同一批格子：冲突检测能指出它们', () => {
    const s = emptyScene(4, 3)
    for (let x = 0; x < 4; x++) {
      plantAt(s, x, 0, 'tomato')
      plantAt(s, x, 2, 'tomato')
    }
    plantAt(s, 0, 1, 'tomato', 'big')
    plantAt(s, 1, 1, 'tomato', 'odd')
    plantAt(s, 2, 1, 'tomato', 'big')
    plantAt(s, 3, 1, 'tomato', 'odd')

    const pairs = conflictingWindows(s, findKingWindows(s))
    expect(pairs.length).toBeGreaterThan(0)
  })
})
