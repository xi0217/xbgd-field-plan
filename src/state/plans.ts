/* ----------------------------------------------------------------------------
 * plans.ts — 方案库的存取（M3-12）
 *
 * 原型把 1–20 套方案存在 localStorage 的 `xbgd.plans`。正式版**先沿用同一个 key**：
 * M6 接文件存储时，只要把 readPlans/writePlans 换成走 IPC 的实现，
 * 上层 store 与 UI 一行都不用改。这是刻意的接缝设计。
 *
 * 存的是整张画布（cells + zones + 行列数），不含 budget 与 weights：
 *   · budget 是玩家自己的田地上限，属于设置而不是方案；
 *   · weights 是校准参数，全局唯一，跟着方案走会让同一个估计值在不同方案里不一样。
 * --------------------------------------------------------------------------*/

import type { Scene } from '@core/types'

export const PLAN_KEY = 'xbgd.plans'
export const PLAN_LIMIT = 20

export interface SavedPlan {
  id: string
  name: string
  /** 保存时间戳，列表按新到旧排 */
  ts: number
  cols: number
  rows: number
  scenes: { crop: Scene; flower: Scene }
}

export function readPlans(): SavedPlan[] {
  try {
    const raw = localStorage.getItem(PLAN_KEY)
    if (!raw) return []
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    return list.filter(isPlan).slice(0, PLAN_LIMIT)
  } catch {
    /* 存档坏了不能让整个应用起不来——方案库是可再生的，画布才是主数据 */
    return []
  }
}

export function writePlans(list: SavedPlan[]): void {
  try {
    localStorage.setItem(PLAN_KEY, JSON.stringify(list.slice(0, PLAN_LIMIT)))
  } catch {
    /* 配额满了也不能崩：调用方会收到写失败，提示用户删几套 */
    throw new Error('方案库写入失败（本地存储可能已满）')
  }
}

function isPlan(v: unknown): v is SavedPlan {
  if (!v || typeof v !== 'object') return false
  const p = v as Partial<SavedPlan>
  return (
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    typeof p.ts === 'number' &&
    typeof p.cols === 'number' &&
    typeof p.rows === 'number' &&
    !!p.scenes &&
    Array.isArray(p.scenes.crop?.cells) &&
    Array.isArray(p.scenes.flower?.cells)
  )
}

/** 深拷贝一份 scene，避免方案与当前画布共享引用（踩过一次：存完再种一株，方案里也多了） */
export function cloneScene(s: Scene): Scene {
  return {
    scene: s.scene,
    cols: s.cols,
    rows: s.rows,
    cells: s.cells.map((c) => (c.kind === 'planted' ? { ...c } : { ...c })),
    zones: s.zones.map((z) => ({ ...z })),
  }
}
