/* ----------------------------------------------------------------------------
 * variant.ts — 变异株筛选与搬运提醒（M4-11）
 *
 * 规则 14.3-8：丰硕 / 奇异 / 果王**不能用采摘键直接收**，必须用铲子挖出再移栽。
 * 直接采摘的后果是「属性作废」——果实变成普通收获，那株变异白养了。
 *
 * 这是整份规则里唯一「玩家一次误操作就永久损失资源」的地方。
 * 布局工具恰好知道哪些格是材料，所以这条提醒必须做，而且必须一眼能全选出来。
 *
 * 判定口径：
 *   · 只认 `planted` 且品质为 big / odd / king / rainbow 的格
 *   · **不要求 matured**：没成熟的变异株照样只能铲，等熟了再发现就晚了
 *   · 果王（king）也列进去，因为它同样是「挖出来才能搬」的实体
 * --------------------------------------------------------------------------*/

import type { Quality, Scene } from './types'

/** 需要铲子才能搬的品质。`normal` / `thin` 可以直接摘，不算材料。 */
export const VARIANT_QUALITIES: readonly Quality[] = ['big', 'odd', 'king', 'rainbow']

export interface VariantReport {
  /** 丰硕株格索引 */
  big: number[]
  /** 奇异株格索引 */
  odd: number[]
  /** 果王格索引（果王占 1 格还是 4 格取决于存档怎么写，这里只按 `quality` 认） */
  king: number[]
  rainbow: number[]
  /** 以上全部，按索引升序。界面「一键全选」与「模拟直接采摘」都用它 */
  all: number[]
  /** 其中还没成熟的：提醒里要区分，因为「现在还不能收」和「收错会废」是两件事 */
  immature: number[]
}

/** 扫描整片田的变异株。纯函数，界面上每次改动画布重算一次，90 格无压力。 */
export function findVariants(scene: Scene): VariantReport {
  const big: number[] = []
  const odd: number[] = []
  const king: number[] = []
  const rainbow: number[] = []
  const all: number[] = []
  const immature: number[] = []

  for (let i = 0; i < scene.cells.length; i++) {
    const c = scene.cells[i]
    if (!c || c.kind !== 'planted') continue
    if (!VARIANT_QUALITIES.includes(c.quality)) continue

    all.push(i)
    if (!c.matured) immature.push(i)
    if (c.quality === 'big') big.push(i)
    else if (c.quality === 'odd') odd.push(i)
    else if (c.quality === 'king') king.push(i)
    else rainbow.push(i)
  }

  return { big, odd, king, rainbow, all, immature }
}

/** 该品质是否属于「必须铲子搬运」的一类。给单元格角标与 tooltip 用。 */
export function isVariant(q: Quality): boolean {
  return VARIANT_QUALITIES.includes(q)
}
