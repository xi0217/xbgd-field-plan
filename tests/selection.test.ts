/* ----------------------------------------------------------------------------
 * selection.test.ts — 选区几何与搬移（M3-6 的纯逻辑）
 * --------------------------------------------------------------------------*/

import { describe, expect, it } from 'vitest'
import { checkDrop, inRect, moveRect, rectOf, rectOverlapArea, selectionInfo, zonesAfterMove } from '../src/core/selection'
import { emptyScene, plantAt, zone } from './helpers'

describe('选区几何', () => {
  it('两点成矩形，不管从哪个方向拖', () => {
    expect(rectOf({ x: 4, y: 3 }, { x: 2, y: 1 })).toEqual({ x: 2, y: 1, cols: 3, rows: 3 })
    expect(rectOf({ x: 2, y: 1 }, { x: 4, y: 3 })).toEqual({ x: 2, y: 1, cols: 3, rows: 3 })
    expect(rectOf({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5, cols: 1, rows: 1 })
  })

  it('inRect 左闭右开：右下角那一格不算在内', () => {
    const r = { x: 2, y: 2, cols: 3, rows: 3 }
    expect(inRect(r, 2, 2)).toBe(true)
    expect(inRect(r, 4, 4)).toBe(true)
    expect(inRect(r, 5, 4)).toBe(false)
    expect(inRect(r, 1, 2)).toBe(false)
  })

  it('3×3 全种 → filled 9 / plants 9', () => {
    const s = emptyScene(6, 6)
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) plantAt(s, x, y, 'tomato')
    expect(selectionInfo(s, { x: 0, y: 0, cols: 3, rows: 3 })).toEqual({ filled: 9, plants: 9, empty: 0, total: 9 })
  })

  it('坑位只算 filled，不算 plants —— 果王预留位占格但不是株', () => {
    const s = emptyScene(6, 6)
    plantAt(s, 2, 2, 'tomato')
    s.cells[2 * 6 + 3] = { kind: 'pit' }
    const info = selectionInfo(s, { x: 2, y: 2, cols: 2, rows: 1 })
    expect(info.filled).toBe(2)
    expect(info.plants).toBe(1)
  })
})

describe('能否落位', () => {
  it('目标全是空地 → ok', () => {
    const s = emptyScene(8, 8)
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) plantAt(s, x, y, 'tomato')
    expect(checkDrop(s, { x: 0, y: 0, cols: 2, rows: 2 }, { x: 4, y: 4, cols: 2, rows: 2 })).toEqual({ ok: true, blocked: 0 })
  })

  it('目标有作物 → 拒绝并报格数', () => {
    const s = emptyScene(8, 8)
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) plantAt(s, x, y, 'tomato')
    plantAt(s, 5, 5, 'corn')
    const r = checkDrop(s, { x: 0, y: 0, cols: 2, rows: 2 }, { x: 4, y: 4, cols: 2, rows: 2 })
    expect(r.ok).toBe(false)
    expect(r.blocked).toBe(1)
  })

  it('自己挪自己：与源区重叠的部分不算冲突', () => {
    const s = emptyScene(8, 8)
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) plantAt(s, x, y, 'tomato')
    /* 右移一格，8 个格子在源区里，只有最右一列是新位置（原本空的） */
    expect(checkDrop(s, { x: 0, y: 0, cols: 3, rows: 3 }, { x: 1, y: 0, cols: 3, rows: 3 }).ok).toBe(true)
  })

  it('越界算冲突，不让整块搬出画布', () => {
    const s = emptyScene(8, 8)
    const r = checkDrop(s, { x: 0, y: 0, cols: 3, rows: 3 }, { x: 7, y: 7, cols: 3, rows: 3 })
    expect(r.ok).toBe(false)
  })
})

describe('搬移', () => {
  it('3×3 从 (0,0) 搬到 (4,3)：源区清空、目标区内容一致', () => {
    const s = emptyScene(8, 8)
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) plantAt(s, x, y, 'tomato')
    plantAt(s, 1, 1, 'tomato', 'big')

    const next = moveRect(s, { x: 0, y: 0, cols: 3, rows: 3 }, { x: 4, y: 3, cols: 3, rows: 3 })
    /* 源区 9 格全空 */
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) expect(next[y * 8 + x]).toEqual({ kind: 'empty' })
    /* 目标区 9 格全是番茄，丰硕标记跟着走 */
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const c = next[(3 + y) * 8 + (4 + x)]
        expect(c?.kind).toBe('planted')
      }
    }
    expect(next[(3 + 1) * 8 + (4 + 1)]).toMatchObject({ crop: 'tomato', quality: 'big' })
  })

  it('重叠搬移（右移一格）不会在重叠区丢内容', () => {
    const s = emptyScene(8, 4)
    for (let y = 0; y < 2; y++) for (let x = 0; x < 3; x++) plantAt(s, x, y, 'tomato')
    plantAt(s, 0, 0, 'tomato', 'odd')

    const next = moveRect(s, { x: 0, y: 0, cols: 3, rows: 2 }, { x: 1, y: 0, cols: 3, rows: 2 })
    /* (0,0) 被挪空；(1,0) 原本是普通番茄，现在应该是源区 (0,0) 的奇异 */
    expect(next[0]).toEqual({ kind: 'empty' })
    expect(next[1]).toMatchObject({ quality: 'odd' })
    /* (3,0) 是源区 (2,0) 挪过去的，仍是番茄 */
    expect(next[3]).toMatchObject({ kind: 'planted', crop: 'tomato' })
    expect(next[2]).toMatchObject({ kind: 'planted', crop: 'tomato' })
  })

  it('不改入参：源 scene 的 cells 保持原样', () => {
    const s = emptyScene(6, 6)
    plantAt(s, 0, 0, 'tomato')
    const snapshot = JSON.stringify(s.cells)
    moveRect(s, { x: 0, y: 0, cols: 1, rows: 1 }, { x: 3, y: 3, cols: 1, rows: 1 })
    expect(JSON.stringify(s.cells)).toBe(snapshot)
  })
})

describe('虚线框跟随', () => {
  it('整块搬走 → 框跟着平移', () => {
    const zones = [zone('a', 0, 0, 3, 3)]
    const { kept, moved } = zonesAfterMove(zones, { x: 0, y: 0, cols: 3, rows: 3 }, { x: 4, y: 3, cols: 3, rows: 3 })
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatchObject({ x: 4, y: 3 })
    expect(kept).toHaveLength(0)
  })

  it('搬走一半以上 → 框撤掉', () => {
    const zones = [zone('a', 0, 0, 4, 2)] /* 8 格 */
    const { kept, moved } = zonesAfterMove(zones, { x: 0, y: 0, cols: 3, rows: 2 }, { x: 6, y: 0, cols: 3, rows: 2 })
    expect(kept).toHaveLength(0)
    expect(moved).toHaveLength(0)
  })

  it('只碰了个边 → 框保留', () => {
    const zones = [zone('a', 0, 0, 4, 4)] /* 16 格 */
    const { kept } = zonesAfterMove(zones, { x: 0, y: 0, cols: 1, rows: 1 }, { x: 6, y: 6, cols: 1, rows: 1 })
    expect(kept).toHaveLength(1)
  })

  it('完全不相交 → 原样保留', () => {
    const zones = [zone('a', 5, 5, 2, 2)]
    const { kept } = zonesAfterMove(zones, { x: 0, y: 0, cols: 2, rows: 2 }, { x: 1, y: 1, cols: 2, rows: 2 })
    expect(kept).toEqual(zones)
  })

  it('rectOverlapArea 算的是格数', () => {
    expect(rectOverlapArea({ x: 0, y: 0, cols: 3, rows: 3 }, { x: 1, y: 1, cols: 3, rows: 3 })).toBe(4)
    expect(rectOverlapArea({ x: 0, y: 0, cols: 2, rows: 2 }, { x: 5, y: 5, cols: 2, rows: 2 })).toBe(0)
  })
})
