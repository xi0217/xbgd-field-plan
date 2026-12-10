/* ----------------------------------------------------------------------------
 * reshape.test.ts — 窗口尺寸变化重排（M3-10 / M3-11）
 *
 * resizeScene 本身仍是「保留左上、丢弃越界」的底层工具；产品层不再让它丢东西，
 * 靠的是 contentBounds()（方案 B 的内容下界）。两者各自测清楚：
 *   · resizeScene：丢弃必须能被统计出来（静默吃作物是最让人愤怒的 bug）
 *   · contentBounds：装得下所有内容的那个尺寸，算小了就会丢东西
 * --------------------------------------------------------------------------*/

import { describe, expect, it } from 'vitest'
import { contentBounds, reshapeNotice, reshapeZones, resizeScene } from '../src/core/reshape'
import { emptyScene, plantAt, zone } from './helpers'

describe('重排', () => {
  it('放大：原有内容原位保留，新格全是空', () => {
    const s = emptyScene(4, 3)
    for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) plantAt(s, x, y, 'tomato')
    const r = resizeScene(s, 8, 6)
    expect(r.changed).toBe(true)
    expect(r.droppedCells).toBe(0)
    expect(r.scene.cells).toHaveLength(48)
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 4; x++) expect(r.scene.cells[y * 8 + x]).toMatchObject({ kind: 'planted' })
    }
    expect(r.scene.cells[0 * 8 + 7]).toEqual({ kind: 'empty' })
  })

  it('缩小：保留左上，越界的按株计数并报出来', () => {
    const s = emptyScene(6, 5)
    for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) plantAt(s, x, y, 'tomato')
    const r = resizeScene(s, 3, 3)
    expect(r.scene.cells).toHaveLength(9)
    /* 原 30 格，留下左上 9 格，丢 21 株 */
    expect(r.droppedPlants).toBe(21)
    expect(reshapeNotice(r)).toContain('21 株作物')
  })

  it('坑位也算「被丢弃的内容」，提示里单独说', () => {
    const s = emptyScene(4, 2)
    plantAt(s, 0, 0, 'tomato')
    s.cells[3] = { kind: 'pit' }
    const r = resizeScene(s, 2, 2)
    expect(r.droppedCells).toBe(1)
    expect(r.droppedPlants).toBe(0)
    expect(reshapeNotice(r)).toContain('坑位')
  })

  it('尺寸没变 → changed 为 false，且返回同一个对象（不做无意义的复制）', () => {
    const s = emptyScene(5, 5)
    const r = resizeScene(s, 5, 5)
    expect(r.changed).toBe(false)
    expect(r.scene).toBe(s)
    expect(reshapeNotice(r)).toBeNull()
  })

  it('重排后行列数与索引口径一致（index = y * cols + x）', () => {
    const s = emptyScene(3, 3)
    plantAt(s, 2, 2, 'corn', 'big')
    const r = resizeScene(s, 5, 5)
    expect(r.scene.cells[2 * 5 + 2]).toMatchObject({ crop: 'corn', quality: 'big' })
  })
})

describe('内容下界（方案 B：只增不减）', () => {
  it('空画布 → 下界为 0，交给 MIN 尺寸兜底', () => {
    const s = emptyScene(8, 6)
    expect(contentBounds(s)).toEqual({ cols: 0, rows: 0 })
  })

  it('右下角一格作物 → 下界正好到那一格，不是整张画布', () => {
    const s = emptyScene(8, 6)
    plantAt(s, 7, 5, 'tomato')
    expect(contentBounds(s)).toEqual({ cols: 8, rows: 6 })

    const s2 = emptyScene(8, 6)
    plantAt(s2, 2, 1, 'tomato')
    expect(contentBounds(s2)).toEqual({ cols: 3, rows: 2 })
  })

  it('坑位也算内容', () => {
    const s = emptyScene(8, 6)
    s.cells[4 * 8 + 5] = { kind: 'pit' }
    expect(contentBounds(s)).toEqual({ cols: 6, rows: 5 })
  })

  it('虚线规划框算内容，且按框的右下角算', () => {
    const s = emptyScene(10, 10)
    s.zones = [zone('a', 6, 7, 3, 2)]
    expect(contentBounds(s)).toEqual({ cols: 9, rows: 9 })
  })

  it('作物田与花田取并集（两者共用一套尺寸）', () => {
    const crop = emptyScene(8, 6)
    plantAt(crop, 1, 1, 'tomato')
    const flower = emptyScene(8, 6)
    plantAt(flower, 5, 3, 'rose')

    expect(contentBounds(crop, flower)).toEqual({ cols: 6, rows: 4 })
  })

  it('下界尺寸重排后一株都不丢（这就是不裁剪的充要条件）', () => {
    const s = emptyScene(9, 7)
    plantAt(s, 8, 6, 'corn')
    s.zones = [zone('a', 5, 5, 4, 2)]
    const b = contentBounds(s)

    const r = resizeScene(s, b.cols, b.rows)
    expect(r.droppedCells).toBe(0)
    expect(r.droppedZones).toBe(0)
    expect(r.scene.cells[b.rows * b.cols - 1]).toMatchObject({ kind: 'planted' })
    expect(r.scene.zones).toHaveLength(1)
  })
})

describe('虚线框裁剪', () => {
  it('整块在画布内 → 原样保留（连引用都不换）', () => {
    const z = zone('a', 1, 1, 2, 2)
    const r = reshapeZones([z], 5, 5)
    expect(r.zones[0]).toBe(z)
    expect(r.droppedZones).toBe(0)
  })

  it('超出边界 → 截短，不是整块删掉', () => {
    const r = reshapeZones([zone('a', 3, 3, 4, 4)], 5, 5)
    expect(r.droppedZones).toBe(0)
    expect(r.zones[0]).toMatchObject({ x: 3, y: 3, cols: 2, rows: 2 })
  })

  it('完全在画布外 → 删掉并计数', () => {
    const r = reshapeZones([zone('a', 8, 8, 3, 3)], 5, 5)
    expect(r.zones).toHaveLength(0)
    expect(r.droppedZones).toBe(1)
  })

  it('负坐标的框被夹回画布内', () => {
    const r = reshapeZones([zone('a', -2, -1, 4, 4)], 5, 5)
    expect(r.zones[0]).toMatchObject({ x: 0, y: 0, cols: 2, rows: 3 })
  })
})
