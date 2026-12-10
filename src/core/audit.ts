/* ----------------------------------------------------------------------------
 * audit.ts — 一次算清「面板要看的全部东西」（M4）
 *
 * 为什么要有这一层：评分面板、违规格列表、画布高亮、预算条四块界面，
 * 如果各自去调 scoreScene / validateScene / budgetReport，会出现三种典型事故：
 *   1. 三处算了三遍，改动画布后某处忘了重算 → 面板与画布对不上；
 *   2. 参数不同（比如某处忘了传 weights）→ 两个百分比同时出现在屏幕上；
 *   3. 阈值各写一份 → 「面板说合格、tooltip 说不合格」。
 *
 * 这里把同一份输入算成**一个快照对象**，界面只读不算。纯函数，方便单测。
 * --------------------------------------------------------------------------*/

import { budgetReport, type BudgetReport } from './budget'
import { validateChannels, type ChannelResult } from './channel'
import { conflictingWindows } from './king'
import { scoreScene, type ScoreOptions } from './score'
import { validateScene } from './validate'
import { findVariants, type VariantReport } from './variant'
import type { CropId, Project, SceneId, Violation, Zone } from './types'
import type { SceneScore } from './types'

export interface ChannelIssue {
  a: Zone
  b: Zone
  result: ChannelResult
}

export interface SceneAudit {
  score: SceneScore
  /** 当前场景的违规（已含预算之外的所有检查） */
  violations: Violation[]
  /** 耕地预算，**永远只算作物田**，与当前看的是哪个场景无关 */
  budget: BudgetReport
  variants: VariantReport
  /** 冲突果王窗口对。窗口共享格子时，两边都会争同一批材料 */
  conflicts: Array<[number, number]>
  /** 通道污染（只对带 fieldType 的规划框生效） */
  channelIssues: ChannelIssue[]
}

export interface AuditOptions extends ScoreOptions {
  /** 已知作物 id（来自 cropsLoader），用于「数据里没有这个品种」检查 */
  knownCrops?: ReadonlySet<CropId>
  /** 被模拟成「直接采摘」的格索引（M4-11） */
  directPickCells?: ReadonlySet<number>
}

/**
 * @param sceneId 当前界面。只影响「校验/评分/变异株」这几项，预算始终看作物业田。
 */
export function auditScene(project: Project, sceneId: SceneId, opts: AuditOptions = {}): SceneAudit {
  const scene = project.scenes[sceneId]
  const score = scoreScene(scene, opts)
  const violations = validateScene(scene, {
    knownCrops: opts.knownCrops,
    directPickCells: opts.directPickCells,
  })

  /* 通道污染：validateScene 里也有，但它把 zone 细节压成了文案。
     这里保留 zone 引用，界面才能把红/黄框画到画布上（M4-5）。 */
  const channelIssues: ChannelIssue[] = []
  const zoneById = new Map(scene.zones.map((z) => [z.id, z]))
  for (const { a, b, result } of validateChannels(scene.zones)) {
    const za = zoneById.get(a)
    const zb = zoneById.get(b)
    if (za && zb) channelIssues.push({ a: za, b: zb, result })
  }

  return {
    score,
    violations,
    budget: budgetReport(project),
    variants: findVariants(scene),
    conflicts: conflictingWindows(scene, score.kingWindows),
    channelIssues,
  }
}
