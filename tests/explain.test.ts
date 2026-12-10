import { describe, expect, it } from 'vitest'
import { emptyScene, fillAll, plantAt } from './helpers'
import { explainCell } from '../src/core/explain'
import { DEFAULT_WEIGHTS } from '../src/core/weights'
import { scoreCell } from '../src/core/score'

describe('explainCell（M4-2）', () => {
  it('空格 / 坑位：verdict 为 none，不当成「概率低」', () => {
    const s = emptyScene(6, 6)
    s.cells[7] = { kind: 'pit' }

    const empty = explainCell(s, 0, 0)
    expect(empty.verdict).toBe('none')
    expect(empty.pBig).toBe(0)
    expect(empty.reasons[0]?.text).toContain('空格')

    const pit = explainCell(s, 1, 1)
    expect(pit.verdict).toBe('none')
    expect(pit.reasons[0]?.text).toContain('坑位')
  })

  it('数字必须与 scoreCell 完全一致——解释不能自己算一套', () => {
    const s = emptyScene(8, 8)
    fillAll(s, 'tomato')
    plantAt(s, 3, 3, 'tomato')

    const e = explainCell(s, 3, 3)
    const sc = scoreCell(s, 3, 3)

    expect(e.pBig).toBe(sc.pBig)
    expect(e.pOdd).toBe(sc.pOdd)
    expect(e.sameCount).toBe(8)
  })

  it('3×3 中心株：说出「8/8 格同品种」并给出上限值', () => {
    const s = emptyScene(6, 6)
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) plantAt(s, x, y, 'tomato')

    const e = explainCell(s, 2, 2)
    expect(e.sameCount).toBe(8)
    expect(e.pBig).toBeCloseTo(DEFAULT_WEIGHTS.bigCap, 10)
    expect(e.verdict).toBe('good')
    expect(e.reasons.some((r) => r.text.includes('8/8'))).toBe(true)
  })

  it('孤立一株：明确指出「周围没有同品种 → 只剩基线」', () => {
    const s = emptyScene(8, 8)
    plantAt(s, 4, 4, 'tomato')

    const e = explainCell(s, 4, 4)
    expect(e.sameCount).toBe(0)
    expect(e.pBig).toBeCloseTo(DEFAULT_WEIGHTS.bigBase, 10)
    expect(e.verdict).toBe('poor')
    expect(e.reasons.some((r) => r.tone === 'drag' && r.text.includes('基线'))).toBe(true)
  })

  it('异品种种类去重：同一种摆 3 株只算 1 种', () => {
    const s = emptyScene(6, 6)
    plantAt(s, 2, 2, 'tomato')
    plantAt(s, 1, 1, 'rice')
    plantAt(s, 2, 1, 'rice')
    plantAt(s, 3, 1, 'rice')

    const e = explainCell(s, 2, 2)
    expect(e.diffKinds).toEqual(['rice'])
    expect(e.reasons.some((r) => r.text.includes('1 种异品种'))).toBe(true)
  })

  it('边角格：说明「只有 3 个邻居位、分母仍是 8」，这是上限上不去的原因', () => {
    const s = emptyScene(6, 6)
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) plantAt(s, x, y, 'tomato')

    const e = explainCell(s, 0, 0)
    expect(e.neighborSlots).toBe(3)
    expect(e.sameCount).toBe(3)
    /* 3 个同类 / 8 = 0.375 密度，不是 3/3 = 1 */
    expect(e.pBig).toBeCloseTo(
      DEFAULT_WEIGHTS.bigBase + (DEFAULT_WEIGHTS.bigCap - DEFAULT_WEIGHTS.bigBase) * (3 / 8),
      10,
    )
    expect(e.reasons.some((r) => r.text.includes('只有 3 个邻居位'))).toBe(true)
  })

  it('异品种 ≥6 种：补一条「收益递减」，避免玩家为了凑种类牺牲产量', () => {
    const s = emptyScene(6, 6)
    plantAt(s, 2, 2, 'tomato')
    const others = ['rice', 'wheat', 'corn', 'chili', 'melon', 'potato']
    others.forEach((c, k) => plantAt(s, k % 3 + 1, k < 3 ? 1 : 3, c))

    const e = explainCell(s, 2, 2)
    expect(e.diffKinds.length).toBeGreaterThanOrEqual(6)
    expect(e.reasons.some((r) => r.text.includes('递减'))).toBe(true)
  })

  it('未成熟株：提示「果王只认成熟株」，但概率照常算', () => {
    const s = emptyScene(6, 6)
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) plantAt(s, x, y, 'tomato', 'normal', false)

    const e = explainCell(s, 2, 2)
    expect(e.sameCount).toBe(8)
    expect(e.reasons.some((r) => r.text.includes('还没成熟'))).toBe(true)
  })

  it('已标变异株：说明「标注不改变概率」', () => {
    const s = emptyScene(6, 6)
    plantAt(s, 2, 2, 'tomato', 'big')
    const e = explainCell(s, 2, 2)
    expect(e.reasons.some((r) => r.text.includes('标注不改变概率'))).toBe(true)
  })
})
