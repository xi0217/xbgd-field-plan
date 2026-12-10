/* ----------------------------------------------------------------------------
 * score.ts — 丰硕/奇异概率估计（M2-8）
 *
 * 公式与权重来源全部在 `weights.ts`，这里只管算。两条不能改的性质：
 *
 *   1. **输出是估计值，不是判定结果。** 规则 4.1 明说「概率型加成，不是硬性条件」，
 *      所以任何「满足条件必出」的实现都是错的（方案 14.2 也专门警告过）。
 *      界面显示这些数字时必须带 `SCORE_DISCLAIMER`。
 *   2. **分母固定 8。** 贴边的格只有 3–5 个邻居，若用 `neighbors.length` 作分母，
 *      角落 3 个同类就满分，摆角落白赚——这与「3×3 九宫格最优」的实测结论直接冲突。
 *
 * 互斥归一放在 `scoreCell`：一株成熟只能变一种品质，`pBig + pOdd > 1` 时按比例压到 1。
 * 默认权重下几乎不可能触发（8 同类 + 8 异类无法同时成立），但权重可被玩家校准到
 * cap=1，那时归一就是唯一的防线。
 * --------------------------------------------------------------------------*/

import { cellIndex, neighbors8 } from './neighbors'
import { findKingWindows } from './king'
import type { CellScore, Scene, SceneScore } from './types'
import { DEFAULT_WEIGHTS, type ProbabilityWeights } from './weights'

/** 判定范围固定 8 格，是规则而不是可调参数 */
const NEIGHBOR_SLOTS = 8

/**
 * 丰硕估计：周围 8 格同类**密度**。
 *
 * `p = bigBase + (bigCap - bigBase) * (sameCount / 8) ** bigGamma`
 *
 * @returns 0–1。空格、坑位、未种格都返回 0（没有果实可判定）。
 */
export function bigScore(scene: Scene, x: number, y: number, w: ProbabilityWeights = DEFAULT_WEIGHTS): number {
  const self = cellIndex(scene, x, y)
  if (self < 0) return 0
  const cell = scene.cells[self]
  if (!cell || cell.kind !== 'planted') return 0

  let same = 0
  for (const i of neighbors8(scene, x, y)) {
    const n = scene.cells[i]
    /* 同类不区分成熟度：规则 4.2 只说「周围存在同类作物」，没要求已成熟。
       果王窗口才要求 matured（那条是另一回事，见 king.ts） */
    if (n && n.kind === 'planted' && n.crop === cell.crop) same++
  }

  const density = same / NEIGHBOR_SLOTS
  const shaped = density === 0 ? 0 : density ** w.bigGamma
  return clamp01(w.bigBase + (w.bigCap - w.bigBase) * shaped)
}

/**
 * 奇异估计：周围 8 格异类**种类数**（不是个体数）。
 *
 * `p = oddBase + (oddCap - oddBase) * k / (k + oddHalf)`
 *
 * 为什么是种类数：规则 4.3 明确「混的品种越多概率越高，同一个品种重复摆再多也只是一个品种」。
 * 为什么用饱和曲线：k 从 1 到 3 涨得快、3 到 8 收益递减——这是规则叙述的形状，不是猜的。
 */
export function oddScore(scene: Scene, x: number, y: number, w: ProbabilityWeights = DEFAULT_WEIGHTS): number {
  const self = cellIndex(scene, x, y)
  if (self < 0) return 0
  const cell = scene.cells[self]
  if (!cell || cell.kind !== 'planted') return 0

  const kinds = new Set<string>()
  for (const i of neighbors8(scene, x, y)) {
    const n = scene.cells[i]
    if (n && n.kind === 'planted' && n.crop !== cell.crop) kinds.add(n.crop)
  }

  const k = kinds.size
  /* k = 0 时门槛不成立（规则 4.3：门槛只有「存在异类」一条），只剩基线小概率 */
  if (k === 0) return clamp01(w.oddBase)
  return clamp01(w.oddBase + (w.oddCap - w.oddBase) * (k / (k + w.oddHalf)))
}

/**
 * 单株综合估计，含互斥归一。
 *
 * 归一方式：按比例缩到和为 1，**不改变两者比值**。
 * 不用「取较大者置 1、另一个置 0」——那会让「两个都中等」的格子看起来比「一个中等」
 * 更容易出货，方向反了。
 */
export function scoreCell(scene: Scene, x: number, y: number, w: ProbabilityWeights = DEFAULT_WEIGHTS): CellScore {
  const pBig = bigScore(scene, x, y, w)
  const pOdd = oddScore(scene, x, y, w)
  const sum = pBig + pOdd
  if (sum <= 1) return { pBig, pOdd }
  return { pBig: pBig / sum, pOdd: pOdd / sum }
}

export interface ScoreOptions {
  weights?: ProbabilityWeights
  /** 「达标」阈值：丰硕估计达到多少算这一格合格（界面上的绿色格）。默认 0.30 */
  bigThreshold?: number
  /** 奇异达标阈值。默认 0.20——奇异上限本就低于丰硕，用同一阈值会全不达标 */
  oddThreshold?: number
}

/**
 * 整片田的评分汇总。
 *
 * `cells` 与 `scene.cells` 等长、同序，未种格为 `null`，方便界面直接按索引取。
 * 果王窗口一并算出来，避免界面为了显示一个数字再算一遍全画布。
 */
export function scoreScene(scene: Scene, opts: ScoreOptions = {}): SceneScore {
  const w = opts.weights ?? DEFAULT_WEIGHTS
  const bigThreshold = opts.bigThreshold ?? 0.3
  const oddThreshold = opts.oddThreshold ?? 0.2

  const cells: Array<CellScore | null> = new Array(scene.cells.length).fill(null)
  let planted = 0
  let sumBig = 0
  let sumOdd = 0
  let bigReached = 0
  let oddReached = 0

  for (let i = 0; i < scene.cells.length; i++) {
    const cell = scene.cells[i]
    if (!cell || cell.kind !== 'planted') continue
    const s = scoreCell(scene, i % scene.cols, Math.floor(i / scene.cols), w)
    cells[i] = s
    planted++
    sumBig += s.pBig
    sumOdd += s.pOdd
    if (s.pBig >= bigThreshold) bigReached++
    if (s.pOdd >= oddThreshold) oddReached++
  }

  return {
    planted,
    pBigAvg: planted === 0 ? 0 : sumBig / planted,
    pOddAvg: planted === 0 ? 0 : sumOdd / planted,
    bigReached,
    oddReached,
    kingWindows: findKingWindows(scene),
    cells,
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return v < 0 ? 0 : v > 1 ? 1 : v
}
