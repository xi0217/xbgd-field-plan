import { describe, expect, it } from 'vitest'
import { emptyScene, plantAt } from './helpers'
import { BUDGET_NEAR_RATIO, budgetLevel, budgetReport } from '../src/core/budget'
import type { Project } from '../src/core/types'
import { DEFAULT_WEIGHTS } from '../src/core/weights'

function projectWith(planted: number, budget: number, cols = 20, rows = 10): Project {
  const crop = emptyScene(cols, rows)
  let n = 0
  for (let y = 0; y < rows && n < planted; y++) {
    for (let x = 0; x < cols && n < planted; x++) {
      plantAt(crop, x, y, 'tomato')
      n++
    }
  }
  return {
    budget,
    scenes: { crop, flower: emptyScene(cols, rows, 'flower') },
    weights: DEFAULT_WEIGHTS,
  }
}

describe('预算三级状态（M4-6）', () => {
  it('阈值：<80% 正常，80%–100% 接近，>100% 超出', () => {
    expect(budgetLevel(0, 100)).toBe('ok')
    expect(budgetLevel(79, 100)).toBe('ok')
    expect(budgetLevel(80, 100)).toBe('near')
    expect(budgetLevel(100, 100)).toBe('near')
    expect(budgetLevel(101, 100)).toBe('over')
  })

  it('80% 边界用同一个常量，不在别处写死 0.8', () => {
    expect(BUDGET_NEAR_RATIO).toBe(0.8)
    expect(budgetLevel(0.8 * 90, 90)).toBe('near')
  })

  it('ratio 交给界面直接用，组件里不再做除法', () => {
    const r = budgetReport(projectWith(45, 90))
    expect(r.ratio).toBeCloseTo(0.5, 10)
    expect(r.level).toBe('ok')
    expect(r.remaining).toBe(45)
  })

  it('恰好用满不算超：90/90 是 near，不是 over', () => {
    const r = budgetReport(projectWith(90, 90))
    expect(r.exceeded).toBe(false)
    expect(r.level).toBe('near')
    expect(r.remaining).toBe(0)
  })

  it('超了：over、remaining 为负、exceeded 为 true', () => {
    const r = budgetReport(projectWith(95, 90))
    expect(r).toMatchObject({ level: 'over', exceeded: true, remaining: -5 })
    expect(r.ratio).toBeGreaterThan(1)
  })

  it('limit 为 0 时不炸（不上除零），且任何种植都算超', () => {
    const r = budgetReport(projectWith(1, 0))
    expect(r.ratio).toBe(0)
    expect(r.level).toBe('over')
  })
})
