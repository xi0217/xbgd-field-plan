/* ----------------------------------------------------------------------------
 * reshape.test.ts — 窗口尺寸变化重排（M3-10 / M3-11）
 *
 * 最关键的一条：**保留左上、丢弃越界，且丢弃必须能被统计出来**。
 * 静默裁掉作物是最让人愤怒的一种 bug —— 玩家以为自己误操作了。
 * --------------------------------------------------------------------------*/

import { describe, expect, it } from 'vitest'
import { reshapeNotice, reshapeZones, resizeScene } from '../src/core/reshape'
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
