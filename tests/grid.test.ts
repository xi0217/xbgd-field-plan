import { describe, expect, it } from 'vitest'
import { CELL, MIN_COLS, MIN_H, MIN_ROWS, MIN_W, OX, OY, PITCH, cellOrigin, gridSize, gridSpec } from '@core/gridSpec'

/* 基准数来自原型 `界面原型.html` 的 gridSpec()：
 *   cols = floor((wrapW - 28 - OX*2) / PITCH)
 *   rows = floor((wrapH - 28 - OY - 6) / PITCH)
 * 这几个数字一旦被动过，黄金样本（17×12 / 17×11）的复现就会失败，
 * 所以这里锁死公式而不是只锁「>0」。 */
describe('gridSpec', () => {
  it('1024×680 窗口下仍能排下 ≥12×9（M1-3 验收）', () => {
    // 1024 宽 - 左栏 236 = 788；680 高 - 顶栏 40 - 状态条 32 = 608
    const s = gridSpec(1024 - 236, 680 - 40 - 32)
    expect(s.cols).toBeGreaterThanOrEqual(12)
    expect(s.rows).toBeGreaterThanOrEqual(9)
  })

  it('公式与原型一致', () => {
    const s = gridSpec(1044, 728) // 1280×800 窗口下的画布容器
    expect(s.availW).toBe(1044 - 28)
    expect(s.availH).toBe(728 - 28)
    expect(s.cols).toBe(Math.floor((1044 - 28 - OX * 2) / PITCH))
    expect(s.rows).toBe(Math.floor((728 - 28 - OY - 6) / PITCH))
    expect(s.width).toBe(OX * 2 + s.cols * PITCH)
    expect(s.height).toBe(OY + s.rows * PITCH + 6)
  })

  it('容器变大，行列数不减少', () => {
    const small = gridSpec(600, 500)
    const big = gridSpec(1200, 900)
    expect(big.cols).toBeGreaterThanOrEqual(small.cols)
    expect(big.rows).toBeGreaterThanOrEqual(small.rows)
  })

  it('极小容器退化到下限，不出现 0 或负数', () => {
    const s = gridSpec(0, 0)
    // 可用区先被夹到 MIN_W/MIN_H，再算行列；所以结果 ≥ 下限，而不是等于下限
    expect(s.availW).toBe(MIN_W)
    expect(s.availH).toBe(MIN_H)
    expect(s.cols).toBeGreaterThanOrEqual(MIN_COLS)
    expect(s.rows).toBeGreaterThanOrEqual(MIN_ROWS)
    expect(s.width).toBeGreaterThan(0)
    expect(s.height).toBeGreaterThan(0)
  })

  it('cellOrigin 与行列索引对应', () => {
    expect(cellOrigin(0, 0)).toEqual({ left: OX, top: OY })
    expect(cellOrigin(3, 2)).toEqual({ left: OX + 3 * PITCH, top: OY + 2 * PITCH })
  })

  it('格子尺寸常量没被改（44 / 48）', () => {
    expect(CELL).toBe(44)
    expect(PITCH).toBe(48)
  })
})

/* 方案 B 之后画布 DOM 尺寸由**画布行列**决定，不由窗口决定。
   gridSize 必须与 gridSpec 用同一套常量，否则「窗口尺寸算出来的格子」
   和「画布实际渲染的格子」会错位，点击全部落错格。 */
describe('gridSize', () => {
  it('与 gridSpec 同一套公式', () => {
    const s = gridSpec(1044, 728)
    expect(gridSize(s.cols, s.rows)).toEqual({ width: s.width, height: s.height })
  })

  it('行列增加时尺寸单调增加', () => {
    const a = gridSize(10, 8)
    const b = gridSize(12, 9)
    expect(b.width).toBeGreaterThan(a.width)
    expect(b.height).toBeGreaterThan(a.height)
  })
})
