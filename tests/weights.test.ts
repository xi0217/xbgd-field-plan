/* ----------------------------------------------------------------------------
 * weights.test.ts — 权重初值表与校准（M0-6）
 * --------------------------------------------------------------------------*/

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WEIGHTS,
  ESTIMATE_PREMISE,
  SCORE_DISCLAIMER,
  SCORE_DISCLAIMER_LONG,
  WEIGHT_META,
  calibrateBigCap,
  calibrateOddCap,
} from '../src/core/weights'

describe('M0-6 权重初值表', () => {
  it('每个参数都写明了来源与可靠性——没有来源的数字不许出现在表里', () => {
    for (const [key, meta] of Object.entries(WEIGHT_META)) {
      expect(meta.source.length, `${key} 缺来源说明`).toBeGreaterThan(8)
      expect(['high', 'medium', 'low']).toContain(meta.reliability)
      expect(meta.value).toBeGreaterThanOrEqual(meta.min)
      expect(meta.value).toBeLessThanOrEqual(meta.max)
      /* 全表都必须是 low：官方从未公布概率，任何 high 都是自欺 */
      expect(meta.reliability, `${key} 不该是 high`).toBe('low')
    }
  })

  it('唯一有经验值支撑的只有 bigCap = 0.40（三测 3×3 约 40%）', () => {
    expect(WEIGHT_META.bigCap.value).toBe(0.4)
    expect(WEIGHT_META.bigCap.source).toContain('40%')
    /* 其余参数都不该在来源里声称有实测 */
    for (const key of ['bigBase', 'oddBase', 'oddCap', 'oddHalf', 'kingBase'] as const) {
      expect(WEIGHT_META[key].caveat, `${key} 必须写明是推测`).toBeTruthy()
    }
  })

  it('DEFAULT_WEIGHTS 与初值表同源，不存在两处各写一份数字', () => {
    expect(DEFAULT_WEIGHTS).toEqual({
      bigBase: WEIGHT_META.bigBase.value,
      bigCap: WEIGHT_META.bigCap.value,
      bigGamma: WEIGHT_META.bigGamma.value,
      oddBase: WEIGHT_META.oddBase.value,
      oddCap: WEIGHT_META.oddCap.value,
      oddHalf: WEIGHT_META.oddHalf.value,
      kingBase: WEIGHT_META.kingBase.value,
    })
  })

  it('三句固定文案已定稿，且短标注就是「估算值 · 非官方数据」', () => {
    expect(SCORE_DISCLAIMER).toBe('估算值 · 非官方数据')
    expect(SCORE_DISCLAIMER_LONG).toContain('官方从未公布')
    expect(SCORE_DISCLAIMER_LONG).toContain('参数校准')
    expect(ESTIMATE_PREMISE).toContain('Lv.12')
    expect(ESTIMATE_PREMISE).toContain('未施肥')
  })

  it('校准往返：实测 40% + 密度 1 → 反推出 0.40，不再改动锚点', () => {
    const cap = calibrateBigCap(0.4, 1)
    expect(cap).toBeCloseTo(0.4, 12)
  })

  it('校准能把玩家实测倒推成新上限：实测 55% → cap ≈ 0.55', () => {
    expect(calibrateBigCap(0.55, 1)).toBeCloseTo(0.55, 12)
  })

  it('密度非法（0 或 >1）返回 null，不返回 NaN 让上层当数字用', () => {
    expect(calibrateBigCap(0.4, 0)).toBeNull()
    expect(calibrateBigCap(0.4, 1.2)).toBeNull()
    expect(calibrateOddCap(0.2, 0)).toBeNull()
    expect(Number.isNaN(calibrateOddCap(0.2, 3))).toBe(false)
  })

  it('奇异校准：k=3 时 t = 3/(3+3) = 0.5，反推值 = 0.01 + (0.2-0.01)/0.5 = 0.39', () => {
    expect(calibrateOddCap(0.2, 3)).toBeCloseTo(0.39, 12)
  })
})
