/* ----------------------------------------------------------------------------
 * budget.ts — 耕地预算（M2-13）
 *
 * 规则：耕地上限 90 格，**只算作物田**，花田不占耕地。
 *
 * 记账口径（方案 4.x 定）：**占用 = 已种格数**，即 `cells` 里真正有作物的格子。
 *   · 空格算未开垦，不计
 *   · 坑位（pit）是已开垦但没种，**也不计**——它是「准备种」的状态，不消耗作物位
 *   · 果王占 4 格，但那 4 格里原本就是作物，所以自然被算成 4
 *
 * 超限**只警告不阻止**：这是玩家对自己田地的规划，工具没有资格拦。
 * 但必须说清超了多少格，否则「超了」等于没说。
 * --------------------------------------------------------------------------*/

import type { Project, Scene, Violation } from './types'

/** 已种格数（occupancy 口径，见文件头） */
export function plantedCount(scene: Scene): number {
  let n = 0
  for (const cell of scene.cells) if (cell.kind === 'planted') n++
  return n
}

/** 已开垦格数（种了 + 挖了坑）。与 `plantedCount` 的区别只看坑位，报告里两个都给。 */
export function cultivatedCount(scene: Scene): number {
  let n = 0
  for (const cell of scene.cells) if (cell.kind === 'planted' || cell.kind === 'pit') n++
  return n
}

/**
 * 三级状态。界面用它决定进度条颜色与文案（M4-6），
 * **不在组件里再算一遍阈值** —— 否则「条是黄的、文字是绿的」这种事故迟早出现。
 *
 *   ok    < 80%   还能继续铺
 *   near  80–100% 快满了，提示「还剩 N 格」
 *   over  > 100%  超了，提示「超 N 格」
 */
export type BudgetLevel = 'ok' | 'near' | 'over'

/** 「接近」的门槛。80% 是经验值：90 格的上限里剩不到 18 格时确实该提醒了 */
export const BUDGET_NEAR_RATIO = 0.8

export interface BudgetReport {
  limit: number
  planted: number
  cultivated: number
  /** 剩余可用格数，可为负（超了） */
  remaining: number
  exceeded: boolean
  level: BudgetLevel
  /** 已用比例（0–1，可超过 1）。进度条宽度直接用它，不在组件里除 */
  ratio: number
}

/** 三级判定。抽出来是为了让预算条与违规列表读同一个结论。 */
export function budgetLevel(planted: number, limit: number): BudgetLevel {
  if (planted > limit) return 'over'
  if (limit > 0 && planted >= limit * BUDGET_NEAR_RATIO) return 'near'
  return 'ok'
}

/** 只读 `scenes.crop`。花田传进来也不算——这是刻意的，避免以后误用。 */
export function budgetReport(project: Project): BudgetReport {
  const planted = plantedCount(project.scenes.crop)
  const cultivated = cultivatedCount(project.scenes.crop)
  return {
    limit: project.budget,
    planted,
    cultivated,
    remaining: project.budget - planted,
    exceeded: planted > project.budget,
    level: budgetLevel(planted, project.budget),
    ratio: project.budget > 0 ? planted / project.budget : 0,
  }
}

/** 超限时给一条 warn，否则 null。 */
export function validateBudget(project: Project): Violation | null {
  const r = budgetReport(project)
  if (!r.exceeded) return null
  return {
    code: 'budget-exceeded',
    level: 'warn',
    message: `已种 ${r.planted} 格，超出耕地预算 ${r.limit} 格共 ${r.planted - r.limit} 格`,
    cells: [],
  }
}
