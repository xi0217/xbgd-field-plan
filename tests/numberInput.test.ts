import { describe, expect, it } from 'vitest'
import { clampDraftInt, parseDraftInt } from '../src/core/numberInput'

describe('受控数字输入：用户报告的「15 变 9」回归', () => {
  it('输到「1」这一中间态时不提交，避免被 clamp 成 9', () => {
    expect(parseDraftInt('1', 9, 200)).toBeNull()
    expect(parseDraftInt('', 9, 200)).toBeNull()
    expect(parseDraftInt('15', 9, 200)).toBe(15)
  })

  it('逐字符输入 55 → 清空 → 1 → 15，只有完整值才落地', () => {
    const seen: Array<number | null> = []
    for (const raw of ['55', '', '1', '15']) {
      seen.push(parseDraftInt(raw, 9, 200))
    }
    expect(seen).toEqual([55, null, null, 15])
  })

  it('低于下限 / 超上限 / 小数 / 负数不提交；前导零按数值处理', () => {
    expect(parseDraftInt('8', 9, 200)).toBeNull()
    expect(parseDraftInt('201', 9, 200)).toBeNull()
    expect(parseDraftInt('15.5', 9, 200)).toBeNull()
    expect(parseDraftInt('-1', 9, 200)).toBeNull()
    /* 草稿态允许显示 015、store 记 15；失焦时归一化为 15，不必拦截 */
    expect(parseDraftInt('015', 9, 200)).toBe(15)
  })

  it('边界值本身合法', () => {
    expect(parseDraftInt('9', 9, 200)).toBe(9)
    expect(parseDraftInt('200', 9, 200)).toBe(200)
  })

  it('失焦时收敛：空串回退上一个合法值', () => {
    expect(clampDraftInt('', 55, 9, 200)).toBe(55)
    expect(clampDraftInt('1', 55, 9, 200)).toBe(9)
    expect(clampDraftInt('15', 55, 9, 200)).toBe(15)
    expect(clampDraftInt('999', 55, 9, 200)).toBe(200)
  })

  it('耕地上限从 1 起，单字符 1 可即时提交，清空回退', () => {
    expect(parseDraftInt('1', 1, 200)).toBe(1)
    expect(parseDraftInt('15', 1, 200)).toBe(15)
    expect(clampDraftInt('', 90, 1, 200)).toBe(90)
    expect(clampDraftInt('0', 90, 1, 200)).toBe(1)
  })

  it('非有限输入回退，不产生 NaN 进 store', () => {
    expect(clampDraftInt('abc', 90, 1, 200)).toBe(90)
    expect(parseDraftInt('abc', 1, 200)).toBeNull()
  })
})
