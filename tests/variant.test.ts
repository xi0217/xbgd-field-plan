import { describe, expect, it } from 'vitest'
import { emptyScene, plantAt } from './helpers'
import { findVariants, isVariant } from '../src/core/variant'
import { validateScene } from '../src/core/validate'

describe('findVariants（M4-11）', () => {
  it('只收变异株：普通苗不算材料', () => {
    const s = emptyScene(4, 4)
    plantAt(s, 0, 0, 'tomato')
    plantAt(s, 1, 0, 'tomato', 'big')
    plantAt(s, 2, 0, 'tomato', 'odd')

    const v = findVariants(s)
    expect(v.big).toEqual([1])
    expect(v.odd).toEqual([2])
    expect(v.all).toEqual([1, 2])
  })

  it('未成熟的变异株照样算材料，并单独列出', () => {
    const s = emptyScene(4, 4)
    plantAt(s, 0, 0, 'tomato', 'big', false)
    plantAt(s, 1, 0, 'tomato', 'big', true)

    const v = findVariants(s)
    expect(v.all).toEqual([0, 1])
    expect(v.immature).toEqual([0])
  })

  it('果王与焕彩都算——它们同样只能挖不能摘', () => {
    const s = emptyScene(4, 4)
    plantAt(s, 0, 0, 'tomato', 'king')
    plantAt(s, 1, 0, 'tomato', 'rainbow')

    const v = findVariants(s)
    expect(v.king).toEqual([0])
    expect(v.rainbow).toEqual([1])
    expect(v.all).toEqual([0, 1])
  })

  it('空田返回全空数组，不是 null', () => {
    const v = findVariants(emptyScene(3, 3))
    expect(v).toEqual({ big: [], odd: [], king: [], rainbow: [], all: [], immature: [] })
  })

  it('isVariant 与 VARIANT 口径一致：normal / thin 可直接摘', () => {
    expect(isVariant('normal')).toBe(false)
    expect(isVariant('thin')).toBe(false)
    expect(isVariant('big')).toBe(true)
    expect(isVariant('odd')).toBe(true)
    expect(isVariant('king')).toBe(true)
  })

  it('把筛选结果喂给校验器，就能报出「直接采摘会作废」', () => {
    const s = emptyScene(6, 6)
    plantAt(s, 2, 2, 'tomato', 'big')
    plantAt(s, 3, 2, 'tomato', 'odd')
    plantAt(s, 4, 2, 'tomato')

    const all = findVariants(s).all
    const v = validateScene(s, { directPickCells: new Set(all) })
    const hit = v.find((x) => x.code === 'variant-direct-pick')
    expect(hit).toBeDefined()
    expect(hit?.cells).toEqual([2 * 6 + 2, 2 * 6 + 3])
    expect(hit?.message).toContain('2 株')
  })
})
