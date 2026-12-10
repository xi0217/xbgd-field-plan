/* ----------------------------------------------------------------------------
 * reshape.ts — 画布尺寸变化时的重排（M3-10 / M3-11）
 *
 * 规则：**保留左上角已有内容，超出新边界的丢弃**。
 * 为什么不是「按比例缩放」：格子是一株作物，缩一半就变成「半株」了。
 * 玩家拉小窗口只是想少看几列，不是想把田压扁。
 *
 * 丢弃必须**有提示**（M3-10 验收）：静默裁掉作物是最让人愤怒的一种 bug——
 * 玩家以为自己误操作了，实际上工具吃掉了他的布局。
 *
 * 纯函数：返回新 scene + 丢弃统计，不碰 store、不碰 DOM。
 * --------------------------------------------------------------------------*/

import type { Cell, Scene, Zone } from './types'

export interface ReshapeResult {
  scene: Scene
  /** 被丢掉的格子数（含作物与坑位） */
  droppedCells: number
  /** 被丢掉的作物株数（只算 planted，给提示文案用） */
  droppedPlants: number
  /** 被裁短或整块删掉的虚线框数 */
  droppedZones: number
  /** 尺寸真的变了才为 true */
  changed: boolean
}

/**
 * 把 scene 重排成 cols × rows。
 *
 * 行优先重排：新索引 = y * cols + x，源索引 = y * oldCols + x，只走两者交集。
 * zones 超出新边界的部分**截断**而不是删除：能留一部分就留，整块都在外面才删。
 */
export function resizeScene(scene: Scene, cols: number, rows: number): ReshapeResult {
  const targetCols = Math.max(1, Math.floor(cols))
  const targetRows = Math.max(1, Math.floor(rows))

  if (scene.cols === targetCols && scene.rows === targetRows) {
    return { scene, droppedCells: 0, droppedPlants: 0, droppedZones: 0, changed: false }
  }

  const old = scene.cells
  const next: Cell[] = new Array(targetCols * targetRows)
  for (let i = 0; i < next.length; i++) next[i] = { kind: 'empty' }

  const copyCols = Math.min(targetCols, scene.cols)
  const copyRows = Math.min(targetRows, scene.rows)

  let droppedCells = 0
  let droppedPlants = 0

  for (let y = 0; y < copyRows; y++) {
    for (let x = 0; x < copyCols; x++) {
      const c = old[y * scene.cols + x]
      if (!c) continue
      next[y * targetCols + x] = c.kind === 'planted' ? { ...c } : { ...c }
    }
  }

  /* 统计丢弃：原画布里落在新边界之外的格子 */
  for (let y = 0; y < scene.rows; y++) {
    for (let x = 0; x < scene.cols; x++) {
      if (x < targetCols && y < targetRows) continue
      const c = old[y * scene.cols + x]
      if (!c || c.kind === 'empty') continue
      droppedCells++
      if (c.kind === 'planted') droppedPlants++
    }
  }

  const { zones, droppedZones } = reshapeZones(scene.zones, targetCols, targetRows)

  return {
    scene: { scene: scene.scene, cols: targetCols, rows: targetRows, cells: next, zones },
    droppedCells,
    droppedPlants,
    droppedZones,
    changed: true,
  }
}

/** 虚线框：与新画布求交，能留就截短，完全在外就删 */
export function reshapeZones(
  zones: Zone[],
  cols: number,
  rows: number,
): { zones: Zone[]; droppedZones: number } {
  const out: Zone[] = []
  let dropped = 0

  for (const z of zones) {
    const x0 = Math.max(0, z.x)
    const y0 = Math.max(0, z.y)
    const x1 = Math.min(cols, z.x + z.cols)
    const y1 = Math.min(rows, z.y + z.rows)

    if (x1 <= x0 || y1 <= y0) {
      dropped++
      continue
    }
    if (x0 === z.x && y0 === z.y && x1 === z.x + z.cols && y1 === z.y + z.rows) {
      out.push(z)
      continue
    }
    out.push({ ...z, x: x0, y: y0, cols: x1 - x0, rows: y1 - y0 })
  }

  return { zones: out, droppedZones: dropped }
}

/** 重排后给玩家的提示文案。没有丢弃返回 null，避免弹无意义的 toast */
export function reshapeNotice(r: ReshapeResult): string | null {
  if (!r.changed) return null
  const parts: string[] = []
  if (r.droppedPlants > 0) parts.push(`${r.droppedPlants} 株作物`)
  if (r.droppedCells > r.droppedPlants) parts.push(`${r.droppedCells - r.droppedPlants} 格坑位`)
  if (r.droppedZones > 0) parts.push(`${r.droppedZones} 个规划框`)
  if (parts.length === 0) return null
  return `画布缩小，超出边界的 ${parts.join(' / ')} 已被丢弃`
}
