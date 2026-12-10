/* ----------------------------------------------------------------------------
 * zones.ts — 规划框的空满判定（纯函数）
 *
 * 规划框只是画布上一笔辅助线，它的存亡由框内作物决定：
 * 铲空或删空之后框必须跟着消失，否则画布会留下指向空地的「幽灵框」。
 * 橡皮擦（eraseAt）、框选删除（deleteSelection）、启动恢复（hydrateFromDisk）
 * 三条路径共用这里的判定，避免各写一份而漏掉某一条。
 * 另外提供旧版「模板印章框」的迁移：新版本盖章不再生成框，恢复存档时要清掉老的。
 * --------------------------------------------------------------------------*/

import type { Scene } from './types'

/** 矩形框内是否已经连一株作物都没有 */
export function isZoneEmpty(
  scene: Pick<Scene, 'cells' | 'cols'>,
  z: { x: number; y: number; cols: number; rows: number },
): boolean {
  for (let dy = 0; dy < z.rows; dy++) {
    for (let dx = 0; dx < z.cols; dx++) {
      const c = scene.cells[(z.y + dy) * scene.cols + (z.x + dx)]
      if (c && c.kind !== 'empty') return false
    }
  }
  return true
}

/**
 * 剔除框内已无作物的规划框。
 * @param onlyGenerated true 时只清理自动布局生成的框（gen），手动画的空框保留。
 */
export function pruneEmptyZones<
  T extends { x: number; y: number; cols: number; rows: number; gen?: boolean },
>(scene: Pick<Scene, 'cells' | 'cols'>, zones: readonly T[], onlyGenerated = false): T[] {
  return zones.filter((z) => (onlyGenerated && !z.gen) || !isZoneEmpty(scene, z))
}

/**
 * 老版本模板印章会在画布上留一圈 `zone-stamp-*` 规划框。
 * 印章已经改成只种作物、不建框，所以读存档 / 打开文件时把这些旧框迁掉；
 * 自动布局框（`gen: true`）和手画框都不动。
 */
export function dropLegacyStampZones<T extends { id: string }>(zones: readonly T[]): T[] {
  return zones.filter((z) => !z.id.startsWith('zone-stamp-'))
}
