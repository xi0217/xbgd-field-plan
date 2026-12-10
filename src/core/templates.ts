/* ----------------------------------------------------------------------------
 * templates.ts — M5-1 / M5-2 模板印章（纯函数）
 *
 * 原型 v0.13 把「区块库」改成了模板印章：在空地上盖一块图案，并加一个虚线标记框。
 * 正式工程沿用这个语义，另外补上清单 M5-2 里没做完的「盖进选区」——
 * 选了 6×6 之后一次铺满，而不是只盖一个 3×3。
 *
 * 落位本身不在这里：placement.ts 的 placeTemplate 已经把「避开自动布局区 →
 * 降级贴边 → 一格都放不下才报错」三级阶梯做完了，这里只负责「盖什么」。
 * --------------------------------------------------------------------------*/

import type { FieldType } from './types'
import type { LayoutCell } from './solver'

export type StampId = 'abundant' | 'odd'

export interface StampDef {
  id: StampId
  label: string
  w: number
  h: number
  fieldType: FieldType
  hint: string
}

export const STAMPS: readonly StampDef[] = [
  {
    id: 'abundant',
    label: '丰硕田',
    w: 3,
    h: 3,
    fieldType: 'abundant',
    hint: '3×3 全同品种密植，周围一圈不能混入异类。丰硕是概率加成，不是满足条件必出。',
  },
  {
    id: 'odd',
    label: '奇异田',
    w: 3,
    h: 3,
    fieldType: 'odd',
    hint: '中心 1 格目标株 + 外圈 8 格陪种，让中心那株看到最多种异类。',
  },
]

/** 3×3 外圈的 8 个偏移，顺时针从左上角起。顺序只影响陪种分配，不影响判定。 */
const ODD_RING: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [1, 0],
  [2, 0],
  [2, 1],
  [2, 2],
  [1, 2],
  [0, 2],
  [0, 1],
]

/**
 * 生成一个模板单元。
 * role: 0 = 目标作物，1..k = 第 n 种陪种。种子里绝不出现具体作物名。
 */
export function buildStamp(id: StampId, mateCount: number): LayoutCell[] {
  const def = STAMPS.find((s) => s.id === id)
  if (!def) return []
  const { w, h } = def
  const cells: LayoutCell[] = new Array(w * h).fill(null).map(() => ({ role: null }))
  const k = Math.max(1, mateCount)

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (id === 'abundant') {
        cells[y * w + x] = { role: 0 }
      } else if (x === 1 && y === 1) {
        cells[y * w + x] = { role: 0 }
      } else {
        const idx = ODD_RING.findIndex(([dx, dy]) => dx === x && dy === y)
        cells[y * w + x] = { role: 1 + ((idx < 0 ? 0 : idx) % k) }
      }
    }
  }
  return cells
}

/**
 * 把模板单元平铺到 w×h 的矩形里（M5-2「盖进选区」）。
 * 超出单元边界的部分按周期重复，不做裁剪 —— 选区多大就铺多大。
 */
export function tileStamp(id: StampId, w: number, h: number, mateCount: number): LayoutCell[] {
  const unit = buildStamp(id, mateCount)
  const def = STAMPS.find((s) => s.id === id)
  if (!def) return []
  const out: LayoutCell[] = new Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[y * w + x] = unit[(y % def.h) * def.w + (x % def.w)]!
    }
  }
  return out
}

/** 把一个 LayoutCell 矩阵按角色映射成实际作物 id。未知角色（null）返回 null = 不种。 */
export function resolveRole(role: number | null, target: string, mates: readonly string[]): string | null {
  if (role === null) return null
  if (role === 0) return target
  const id = mates[role - 1]
  return id ?? null
}
