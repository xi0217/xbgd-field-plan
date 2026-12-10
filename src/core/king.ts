/* ----------------------------------------------------------------------------
 * king.ts — 梦幻果王窗口判定（M2-9）
 *
 * 规则 4.4 原文拆成可执行的四条：
 *   ① 范围是 **2×2 四块相邻田地**
 *   ② 同时存在**已成熟**的「同类丰硕」与「同类奇异」
 *   ③ **严格同品种**——丰、异、普通苗必须同一作物，跨品种永不成立
 *   ④ 触发源是**附近一株普通同类**成熟时吸收四块田的营养
 *
 * 因此窗口成立的完整条件是：
 *   4 格全部已种植 → 品种全同 → 至少 1 个 matured big → 至少 1 个 matured odd
 *   → 外圈 12 格里存在 matured 的普通同类（触发源）
 *
 * 第 ④ 条**不参与窗口成立**，只影响「能不能马上触发」。所以窗口分两级返回：
 *   `triggers` 非空 = 可立即触发；为空 = 材料齐了但缺一株普通同类，补上就行。
 *   把这两种混成一种「不成立」会让玩家看不懂为什么金框不亮。
 *
 * **去重口径**：每个 2×2 位置只枚举一次（左上角遍历 (cols-1) × (rows-1)）。
 * 原型曾把「每个格 × 每个方向」都算一遍，10×10 的果王田算出 100 个窗口，
 * 虚高整整一个数量级（M2-8 的验收就是这条）。
 * --------------------------------------------------------------------------*/

import { cellIndex, cellCoords } from './neighbors'
import type { Cell, CropId, KingWindow, Scene } from './types'

/**
 * 枚举全部果王候选窗口。
 *
 * @returns 每个 2×2 位置最多一条，按「先行后列」排序。`triggers` 为空表示缺触发源。
 */
export function findKingWindows(scene: Scene): KingWindow[] {
  const { cols, rows } = scene
  if (cols < 2 || rows < 2) return []

  const out: KingWindow[] = []

  for (let y = 0; y <= rows - 2; y++) {
    for (let x = 0; x <= cols - 2; x++) {
      const window = collectWindow(scene, x, y)
      if (window) out.push(window)
    }
  }
  return out
}

/** 2×2 的四格，顺序固定：左上、右上、左下、右下 */
const WINDOW_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
]

/**
 * 单个 2×2 窗口的判定。不成立返回 null。
 * 拆出来是为了让测试能针对一个窗口断言，不必构造整片田。
 */
export function collectWindow(scene: Scene, x: number, y: number): KingWindow | null {
  const idx: number[] = []
  const picked: Array<Extract<Cell, { kind: 'planted' }>> = []

  for (const [dx, dy] of WINDOW_OFFSETS) {
    const i = cellIndex(scene, x + dx, y + dy)
    if (i < 0) return null
    const c = scene.cells[i]
    /* ① 4 格必须都是作物。空格/坑位意味着这块田还没铺满，谈不上「四块相邻田地」 */
    if (!c || c.kind !== 'planted') return null
    idx.push(i)
    picked.push(c)
  }

  const first = picked[0]
  if (!first) return null
  const crop = first.crop

  /* ③ 严格同品种 */
  if (picked.some((c) => c.crop !== crop)) return null

  const big: number[] = []
  const odd: number[] = []
  const wasted: number[] = []
  for (let k = 0; k < picked.length; k++) {
    const c = picked[k]
    const i = idx[k]
    if (!c || i === undefined) continue
    if (!c.matured) continue
    if (c.quality === 'big') big.push(i)
    else if (c.quality === 'odd') odd.push(i)
    else wasted.push(i)
  }

  /* ② 必须同时有成熟的丰硕与奇异，缺一永远不出金 */
  if (big.length === 0 || odd.length === 0) return null

  return {
    x,
    y,
    big,
    odd,
    wasted,
    triggers: findTriggers(scene, x, y, crop, new Set(idx)),
    crop,
  }
}

/**
 * 触发源：围绕 2×2 的**外圈 12 格**里，成熟、同品种、普通品质的株。
 *
 * 外圈 = 把窗口外扩 1 格后的 4×4 区域减去窗口自身 4 格。
 * 为什么排除窗口内：窗口内只有丰/异材料，普通苗进不去（进去了窗口就不成立）。
 */
export function findTriggers(scene: Scene, x: number, y: number, crop: CropId, inside: ReadonlySet<number>): number[] {
  const out: number[] = []
  for (let dy = -1; dy <= 2; dy++) {
    for (let dx = -1; dx <= 2; dx++) {
      const i = cellIndex(scene, x + dx, y + dy)
      if (i < 0 || inside.has(i)) continue
      const c = scene.cells[i]
      if (!c || c.kind !== 'planted') continue
      if (!c.matured || c.crop !== crop || c.quality !== 'normal') continue
      out.push(i)
    }
  }
  return out
}

/**
 * 冲突检测：两个候选窗口若共享格子，就会争夺同一批材料。
 * 界面上用来提示「这两个果王抢位置，得错开」。
 *
 * 只在 M2 里提供能力，界面上什么时候提示由 M4 决定——本期不做自动错开。
 */
export function conflictingWindows(scene: Scene, windows: readonly KingWindow[]): Array<[number, number]> {
  const sets = windows.map((w) => new Set(kingWindowIndices(scene, w)))
  const pairs: Array<[number, number]> = []
  for (let a = 0; a < sets.length; a++) {
    const sa = sets[a]
    if (!sa) continue
    for (let b = a + 1; b < sets.length; b++) {
      const sb = sets[b]
      if (!sb) continue
      for (const key of sa) {
        if (sb.has(key)) {
          pairs.push([a, b])
          break
        }
      }
    }
  }
  return pairs
}

/** 窗口的 4 个格索引（行优先：左上、右上、左下、右下）。索引依赖 cols，所以必须传 scene。 */
export function kingWindowIndices(scene: Scene, w: KingWindow): number[] {
  const { x, y } = w
  return [
    cellIndex(scene, x, y),
    cellIndex(scene, x + 1, y),
    cellIndex(scene, x, y + 1),
    cellIndex(scene, x + 1, y + 1),
  ]
}

/** 索引 → 坐标，便于日志与测试断言 */
export function kingWindowAt(scene: Scene, index: number): { x: number; y: number } {
  return cellCoords(scene, index)
}
