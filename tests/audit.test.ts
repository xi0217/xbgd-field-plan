import { describe, expect, it } from 'vitest'
import { emptyScene, plantAt, zone } from './helpers'
import { auditScene } from '../src/core/audit'
import type { Project } from '../src/core/types'
import { DEFAULT_WEIGHTS } from '../src/core/weights'

function project(scene = emptyScene(10, 8)): Project {
  return {
    budget: 90,
    scenes: { crop: scene, flower: emptyScene(10, 8, 'flower') },
    weights: DEFAULT_WEIGHTS,
  }
}

describe('auditScene（M4 面板快照）', () => {
  it('空田：四项指标全零，没有违规，预算正常', () => {
    const a = auditScene(project(), 'crop')
    expect(a.score.planted).toBe(0)
    expect(a.score.pBigAvg).toBe(0)
    expect(a.violations).toEqual([])
    expect(a.budget.level).toBe('ok')
    expect(a.variants.all).toEqual([])
    expect(a.conflicts).toEqual([])
  })

  it('跨品种果王窗口 → 一条 error', () => {
    const s = emptyScene(6, 6)
    plantAt(s, 0, 0, 'tomato', 'big')
    plantAt(s, 1, 0, 'rice', 'odd')
    plantAt(s, 0, 1, 'tomato', 'big')
    plantAt(s, 1, 1, 'tomato', 'odd')

    const a = auditScene(project(s), 'crop')
    const v = a.violations.find((x) => x.code === 'king-foreign-crop')
    expect(v?.level).toBe('error')
    expect(v?.cells).toEqual([0, 1, 6, 7])
  })

  it('两个窗口共享格子 → 报冲突对，供画布标「会被吃掉」', () => {
    const s = emptyScene(6, 4)
    /* 窗口 (0,0)：big(0,0) odd(1,0) big(0,1) odd(1,1) */
    plantAt(s, 0, 0, 'tomato', 'big')
    plantAt(s, 1, 0, 'tomato', 'odd')
    plantAt(s, 0, 1, 'tomato', 'big')
    plantAt(s, 1, 1, 'tomato', 'odd')
    /* 窗口 (1,0)：与上面共享 (1,0)(1,1)，自身也成立 */
    plantAt(s, 2, 0, 'tomato', 'big')
    plantAt(s, 2, 1, 'tomato', 'big')

    const a = auditScene(project(s), 'crop')
    expect(a.score.kingWindows.length).toBeGreaterThanOrEqual(2)
    expect(a.conflicts.length).toBeGreaterThanOrEqual(1)
    /* 冲突对的下标指向 score.kingWindows，不是格索引 */
    const [i, j] = a.conflicts[0]!
    expect(a.score.kingWindows[i]?.x).toBe(0)
    expect(a.score.kingWindows[j]?.x).toBe(1)
  })

  it('带 fieldType 的两块田贴在一起 → 通道 error，并保留 zone 引用', () => {
    const s = emptyScene(10, 8)
    s.zones = [zone('z1', 0, 0, 3, 3, 'abundant'), zone('z2', 3, 0, 3, 3, 'odd')]

    const a = auditScene(project(s), 'crop')
    expect(a.channelIssues).toHaveLength(1)
    expect(a.channelIssues[0]?.result.level).toBe('error')
    expect(a.channelIssues[0]?.a.id).toBe('z1')
    expect(a.channelIssues[0]?.b.id).toBe('z2')
    expect(a.channelIssues[0]?.result.distance).toBe(1)
  })

  it('不带 fieldType 的规划框不参与通道校验', () => {
    const s = emptyScene(10, 8)
    s.zones = [zone('z1', 0, 0, 3, 3), zone('z2', 3, 0, 3, 3)]

    const a = auditScene(project(s), 'crop')
    expect(a.channelIssues).toEqual([])
  })

  it('预算始终看作物业：站在花田也要能看到作物田超了', () => {
    const p = project()
    for (let x = 0; x < 10; x++) plantAt(p.scenes.crop, x, 0, 'tomato')
    p.budget = 5

    expect(auditScene(p, 'flower').budget.level).toBe('over')
    expect(auditScene(p, 'flower').budget.planted).toBe(10)
  })

  it('模拟直接采摘 → 变异株违规，且只在当前场景报', () => {
    const p = project()
    plantAt(p.scenes.crop, 2, 2, 'tomato', 'big')
    plantAt(p.scenes.flower, 3, 3, 'lily', 'big')

    const crop = auditScene(p, 'crop', { directPickCells: new Set([2 * 10 + 2]) })
    expect(crop.violations.some((v) => v.code === 'variant-direct-pick')).toBe(true)

    const flower = auditScene(p, 'flower', { directPickCells: new Set([3 * 10 + 3]) })
    expect(flower.violations.some((v) => v.code === 'variant-direct-pick')).toBe(true)
  })
})
