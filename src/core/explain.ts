/* ----------------------------------------------------------------------------
 * explain.ts — 「这格为什么概率低」（M4-2）
 *
 * 界面上只丢一个「丰硕 12%」给玩家，等于什么都没说：他既不知道该往哪个方向改，
 * 也不知道这个数字是怎么来的。这里把同一套引擎数据拆成**可读的因果链**：
 * 周围几个同类 → 密度几分之几 → 丰硕多少；周围几种异类 → 奇异多少。
 *
 * 关键约束：**解释不能自己算一套数**。pBig / pOdd 必须来自 `score.ts`，
 * 否则解释和面板会给出两个不同的百分比，玩家把 tooltip 和面板一对比就不信了。
 * 这里只补充 `score.ts` 内部算了但没返回的中间量（同类数、异类种类、邻居位数）。
 * --------------------------------------------------------------------------*/

import { cellIndex, neighbors8 } from './neighbors'
import { scoreCell } from './score'
import type { Cell, Scene } from './types'
import { DEFAULT_WEIGHTS, type ProbabilityWeights } from './weights'

/** 判定范围固定 8，与 score.ts 一致。写在这里不是重复定义，是显式声明「解释也认这个 8」 */
const NEIGHBOR_SLOTS = 8

export interface ExplainReason {
  /** boost = 这一项在抬概率；drag = 这一项在压概率；info = 只是说明，不改变数字 */
  tone: 'boost' | 'drag' | 'info'
  text: string
}

export interface CellExplanation {
  x: number
  y: number
  kind: Cell['kind']
  /** 与面板同源（score.ts 的 scoreCell 输出） */
  pBig: number
  pOdd: number
  /** 周围同品种株数（不区分成熟度，与 score.ts 同口径） */
  sameCount: number
  /** 周围异品种 id 列表（去重后，按 id 排序保证稳定） */
  diffKinds: string[]
  /** 画布内实有邻居位数：角落 3、边 5、内部 8 */
  neighborSlots: number
  /** 画布内的空格数（不含坑位） */
  emptyNeighbors: number
  /** good ≥ 丰硕阈值；fair 有一点；poor 基本没有 */
  verdict: 'good' | 'fair' | 'poor' | 'none'
  reasons: ExplainReason[]
}

export interface ExplainOptions {
  weights?: ProbabilityWeights
  /** 与 scoreScene 的默认阈值保持一致，避免「面板说合格、tooltip 说不合格」 */
  bigThreshold?: number
  oddThreshold?: number
}

/**
 * 单格的完整解释。空格/坑位也给结果（`verdict: 'none'`），
 * 让 tooltip 不用在外面判断类型再拼文案。
 */
export function explainCell(scene: Scene, x: number, y: number, opts: ExplainOptions = {}): CellExplanation {
  const w = opts.weights ?? DEFAULT_WEIGHTS
  const bigThreshold = opts.bigThreshold ?? 0.3
  const oddThreshold = opts.oddThreshold ?? 0.2

  const i = cellIndex(scene, x, y)
  const cell = i < 0 ? null : scene.cells[i]
  const base: CellExplanation = {
    x,
    y,
    kind: cell?.kind ?? 'empty',
    pBig: 0,
    pOdd: 0,
    sameCount: 0,
    diffKinds: [],
    neighborSlots: i < 0 ? 0 : neighbors8(scene, x, y).length,
    emptyNeighbors: 0,
    verdict: 'none',
    reasons: [],
  }

  if (!cell || cell.kind !== 'planted') {
    base.reasons = [
      {
        tone: 'info',
        text: cell?.kind === 'pit' ? '坑位：已开垦但没种，没有果实可判定' : '空格：没有作物，不参与任何概率计算',
      },
    ]
    return base
  }

  const nb = neighbors8(scene, x, y)
  let sameCount = 0
  const kinds = new Set<string>()
  let emptyNeighbors = 0

  for (const ni of nb) {
    const n = scene.cells[ni]
    if (!n || n.kind === 'empty') {
      emptyNeighbors++
      continue
    }
    /* 坑位不计空、也不计同类：它是「预留了但还没种」，与空格在概率上是同一件事，
       但在提示里要分开说 —— 坑位是玩家主动留的，不一定是缺口。 */
    if (n.kind !== 'planted') continue
    if (n.crop === cell.crop) sameCount++
    else kinds.add(n.crop)
  }

  const score = scoreCell(scene, x, y, w)
  const diffKinds = [...kinds].sort()

  const reasons: ExplainReason[] = []
  const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`

  /* ---- 丰硕 ---- */
  if (sameCount === 0) {
    reasons.push({
      tone: 'drag',
      text: `周围没有同品种——丰硕只剩基线 ${pct(w.bigBase)}，这一格基本不会出大株`,
    })
  } else {
    reasons.push({
      tone: 'boost',
      text: `周围 ${sameCount}/${NEIGHBOR_SLOTS} 格是同一品种（密度 ${(sameCount / NEIGHBOR_SLOTS).toFixed(2)}）→ 丰硕 ${pct(score.pBig)}`,
    })
  }

  /* ---- 奇异 ---- */
  if (diffKinds.length === 0) {
    reasons.push({
      tone: 'drag',
      text: `周围没有异品种——奇异只剩基线 ${pct(w.oddBase)}（一个异类都没有，门槛不成立）`,
    })
  } else {
    reasons.push({
      tone: 'boost',
      text: `周围有 ${diffKinds.length} 种异品种 → 奇异 ${pct(score.pOdd)}`,
    })
    if (diffKinds.length >= 6) {
      reasons.push({
        tone: 'info',
        text: `异品种已到 ${diffKinds.length} 种：超过 3 种后收益明显递减，再凑种类不如保住产量`,
      })
    }
  }

  /* ---- 结构性限制：这往往才是「怎么调都上不去」的真正原因 ---- */
  if (nb.length < NEIGHBOR_SLOTS) {
    reasons.push({
      tone: 'info',
      text: `贴在画布${nb.length <= 3 ? '角' : '边'}上，只有 ${nb.length} 个邻居位（分母仍按 8 算）——上限天然比内部格低`,
    })
  }
  if (emptyNeighbors > 0) {
    reasons.push({
      tone: 'info',
      text: `周围还有 ${emptyNeighbors} 格空着：补同品种提丰硕，补异品种提奇异`,
    })
  }
  if (!cell.matured) {
    reasons.push({
      tone: 'info',
      text: '这株还没成熟：概率估算照常按密度算，但果王判定只认成熟株',
    })
  }
  if (cell.quality === 'big' || cell.quality === 'odd' || cell.quality === 'king') {
    const label = cell.quality === 'big' ? '丰硕' : cell.quality === 'odd' ? '奇异' : '果王'
    reasons.push({
      tone: 'info',
      text: `已标为${label}：标注不改变概率，只影响果王窗口与搬运提醒`,
    })
  }

  const verdict: CellExplanation['verdict'] =
    score.pBig >= bigThreshold || score.pOdd >= oddThreshold
      ? 'good'
      : score.pBig >= bigThreshold * 0.4 || score.pOdd >= oddThreshold * 0.4
        ? 'fair'
        : 'poor'

  return {
    ...base,
    pBig: score.pBig,
    pOdd: score.pOdd,
    sameCount,
    diffKinds,
    emptyNeighbors,
    verdict,
    reasons,
  }
}
