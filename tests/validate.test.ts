/* ----------------------------------------------------------------------------
 * validate.test.ts — 校验器与通道（M2-11 / M2-12 / M2-13）
 *
 * 每条用例都对应一条「会让人白育」的真实错误，不是为覆盖率凑数。
 * --------------------------------------------------------------------------*/

import { describe, expect, it } from 'vitest'
import { budgetReport, cultivatedCount, plantedCount } from '../src/core/budget'
import { checkChannel, rectGap, validateChannels } from '../src/core/channel'
import { validateProject, validateScene } from '../src/core/validate'
import type { Project, Scene } from '../src/core/types'
import { DEFAULT_WEIGHTS } from '../src/core/weights'
import { emptyScene, fillAll, plantAt, zone } from './helpers'

function codes(scene: Scene, opts = {}): string[] {
  return validateScene(scene, opts).map((v) => v.code)
}

describe('M2-12 通道污染', () => {
  it('矩形间切比雪夫距离：相邻 1、隔一格 2、对角相接也是 1', () => {
    expect(rectGap(zone('a', 0, 0, 3, 3), zone('b', 3, 0, 3, 3))).toBe(1)
    expect(rectGap(zone('a', 0, 0, 3, 3), zone('b', 4, 0, 3, 3))).toBe(2)
    expect(rectGap(zone('a', 0, 0, 3, 3), zone('b', 3, 3, 3, 3))).toBe(1)
    expect(rectGap(zone('a', 0, 0, 3, 3), zone('b', 5, 5, 3, 3))).toBe(3)
  })

  it('不同田型贴在一起 → error（丰硕田边上贴奇异田，边界格两边都拿不到最优）', () => {
    const r = checkChannel(zone('a', 0, 0, 3, 3), zone('b', 3, 0, 3, 3), true)
    expect(r.level).toBe('error')
    expect(r.distance).toBe(1)
  })

  it('同型田贴在一起 → 只 warn（同类密植通常有益，确认品种一致即可）', () => {
    const r = checkChannel(zone('a', 0, 0, 3, 3), zone('b', 3, 0, 3, 3), false)
    expect(r.level).toBe('warn')
  })

  it('隔一格 → warn；隔两格以上 → 不报', () => {
    expect(checkChannel(zone('a', 0, 0, 3, 3), zone('b', 4, 0, 3, 3), true).level).toBe('warn')
    expect(checkChannel(zone('a', 0, 0, 3, 3), zone('b', 5, 0, 3, 3), true).level).toBe('none')
  })

  it('没有 fieldType 的占位框不参与比较，避免制造噪音', () => {
    const zones = [zone('a', 0, 0, 3, 3), zone('b', 3, 0, 3, 3)]
    expect(validateChannels(zones)).toHaveLength(0)
  })

  it('跨类型空间接进校验结果', () => {
    const s = emptyScene(10, 6)
    s.zones = [zone('a', 0, 0, 3, 3, 'abundant'), zone('b', 3, 0, 3, 3, 'odd')]
    const v = validateScene(s).find((x) => x.code === 'channel-pollution')
    expect(v?.level).toBe('error')
  })
})

describe('M2-11 果王校验', () => {
  it('2×2 混品种 → king-foreign-crop error', () => {
    const s = emptyScene(2, 2)
    plantAt(s, 0, 0, 'tomato', 'big')
    plantAt(s, 1, 0, 'corn', 'odd')
    plantAt(s, 0, 1, 'tomato')
    plantAt(s, 1, 1, 'tomato')
    const v = validateScene(s).find((x) => x.code === 'king-foreign-crop')
    expect(v?.level).toBe('error')
    expect(v?.cells).toHaveLength(4)
  })

  it('只有丰硕没有奇异 → king-missing-material warn（最容易被忽略的错）', () => {
    const s = emptyScene(2, 2)
    fillAll(s, 'tomato')
    plantAt(s, 0, 0, 'tomato', 'big')
    expect(codes(s)).toContain('king-missing-material')
  })

  it('2×2 缺一格 → king-empty-slot warn', () => {
    const s = emptyScene(2, 2)
    plantAt(s, 0, 0, 'tomato', 'big')
    plantAt(s, 1, 0, 'tomato', 'odd')
    plantAt(s, 0, 1, 'tomato')
    expect(codes(s)).toContain('king-empty-slot')
  })

  it('三排标准布局不报错、也不报空格——含普通苗是设计的一部分，不是问题', () => {
    const s = emptyScene(4, 3)
    for (let x = 0; x < 4; x++) {
      plantAt(s, x, 0, 'tomato')
      plantAt(s, x, 2, 'tomato')
    }
    plantAt(s, 0, 1, 'tomato', 'big')
    plantAt(s, 1, 1, 'tomato', 'odd')
    plantAt(s, 2, 1, 'tomato', 'big')
    plantAt(s, 3, 1, 'tomato', 'odd')

    const v = validateScene(s)
    expect(v.filter((x) => x.level === 'error')).toHaveLength(0)
    expect(v.map((x) => x.code)).not.toContain('king-empty-slot')
  })

  it('普通田（全 normal）不产生任何果王提示', () => {
    const s = emptyScene(4, 4)
    fillAll(s, 'tomato')
    expect(validateScene(s)).toEqual([])
  })
})

describe('M2-11 其它三条', () => {
  it('变异株被标「直接采摘」→ warn；普通苗被标不报', () => {
    const s = emptyScene(3, 3)
    plantAt(s, 0, 0, 'tomato', 'big')
    plantAt(s, 1, 0, 'tomato', 'normal')
    const v = validateScene(s, { directPickCells: new Set([0, 1]) })
    expect(v.filter((x) => x.code === 'variant-direct-pick')).toHaveLength(1)
    expect(v.find((x) => x.code === 'variant-direct-pick')?.cells).toEqual([0])
  })

  it('未知作物 → warn，且只报一条、列出所有未识别 id', () => {
    const s = emptyScene(2, 2)
    plantAt(s, 0, 0, 'ghost')
    plantAt(s, 1, 0, 'ghost2')
    const v = validateScene(s, { knownCrops: new Set(['tomato']) }).filter((x) => x.code === 'unknown-crop')
    expect(v).toHaveLength(1)
    expect(v[0]?.message).toContain('ghost')
    expect(v[0]?.message).toContain('ghost2')
  })

  it('不传 knownCrops 时不做未知作物检查（加载器失效时才该出现这条）', () => {
    const s = emptyScene(2, 2)
    plantAt(s, 0, 0, 'ghost')
    expect(codes(s)).not.toContain('unknown-crop')
  })
})

describe('M2-13 耕地预算', () => {
  function mkProject(budget: number, planted: number): Project {
    const crop = emptyScene(10, 10)
    for (let i = 0; i < planted; i++) plantAt(crop, i % 10, Math.floor(i / 10), 'tomato')
    return {
      budget,
      scenes: { crop, flower: emptyScene(10, 10, 'flower') },
      weights: DEFAULT_WEIGHTS,
    }
  }

  it('只算已种格：坑位算已开垦、不算占用', () => {
    const s = emptyScene(3, 3)
    plantAt(s, 0, 0, 'tomato')
    plantAt(s, 1, 0, 'tomato')
    s.cells[2] = { kind: 'pit' }
    expect(plantedCount(s)).toBe(2)
    expect(cultivatedCount(s)).toBe(3)
  })

  it('花田不占耕地——同样种满，预算只跟作物田走', () => {
    const p = mkProject(5, 3)
    fillAll(p.scenes.flower, 'rose')
    expect(budgetReport(p).planted).toBe(3)
    expect(budgetReport(p).exceeded).toBe(false)
  })

  it('超限只警告，不阻止，且说清超了几格', () => {
    const p = mkProject(5, 7)
    const v = validateProject(p).find((x) => x.code === 'budget-exceeded')
    expect(v?.level).toBe('warn')
    expect(v?.message).toContain('超出')
    expect(v?.message).toContain('2')
  })

  it('刚好 90 格不算超', () => {
    const p = mkProject(90, 90)
    expect(budgetReport(p).exceeded).toBe(false)
    expect(validateProject(p).some((x) => x.code === 'budget-exceeded')).toBe(false)
  })
})
