/* ----------------------------------------------------------------------------
 * neighbors.ts — 八格邻居查询（M2-7）
 *
 * 规则 4.1：判定范围是自身周围 8 格，**斜向算**。整个引擎只信这一条。
 *
 * 两条实现要点：
 *   1. **只返回真实存在的邻居**，绝不返回 undefined 占位。原型里有一版保留了长度 8 的
 *      稀疏数组，结果「周围 8 格」的分母把不存在的格子也算进去了，贴在画布边角的株
 *      永远拿不到高分——角落有 3 个同类就等于满密度，摆角落白赚。所以这里返回**变长**
 *      数组（角落 3、边 5、内部 8）。
 *
 *      ⚠️ 但**分数公式的分母仍然是常数 8**（见 `score.ts`）：缺的邻居位等于空格，
 *      空格不提供同类加成。变长只影响「遍历哪些格」，不影响「8 格里有几格同类」。
 *      这两件事分开，角落的丰硕估计才是合理的。
 *   2. 坐标 → 索引统一走 `y * cols + x`，与 `cells` 的行优先布局一致。
 *
 * 纯函数、不分配多余对象（闭包外复用常量数组）。10×10 全画布算一遍也就 800 次查询。
 * --------------------------------------------------------------------------*/

import type { Scene } from './types'

/** 八个方向的偏移，顺序固定：NW, N, NE, W, E, SW, S, SE（顺时针，便于调试时肉眼对位） */
const OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
]

/**
 * 返回 (x, y) 周围 8 格中**落在画布内**的格索引。
 *
 * @returns 长度 0–8 的数组。画布外的位置直接不出现，调用方不要假设长度是 8。
 */
export function neighbors8(scene: Scene, x: number, y: number): number[] {
  const { cols, rows } = scene
  const out: number[] = []
  for (const [dx, dy] of OFFSETS) {
    const nx = x + dx
    const ny = y + dy
    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue
    out.push(ny * cols + nx)
  }
  return out
}

/** 同上，入参换成格索引。 */
export function neighbors8At(scene: Scene, index: number): number[] {
  const { cols } = scene
  return neighbors8(scene, index % cols, Math.floor(index / cols))
}

/**
 * 周围 8 格里「已种作物」的格索引。
 * 空格与坑位都不算——它们不参与同类/异类统计（规则 4.1 判定的是作物，不是土地）。
 */
export function plantedNeighbors8(scene: Scene, x: number, y: number): number[] {
  const out: number[] = []
  for (const i of neighbors8(scene, x, y)) {
    if (scene.cells[i]?.kind === 'planted') out.push(i)
  }
  return out
}

/**
 * 坐标 → 格索引。越界返回 -1，不返回 undefined / NaN。
 * 引擎里所有「这个坐标合法吗」的判断都走这一个函数。
 */
export function cellIndex(scene: Scene, x: number, y: number): number {
  const { cols, rows } = scene
  if (!Number.isInteger(x) || !Number.isInteger(y)) return -1
  if (x < 0 || y < 0 || x >= cols || y >= rows) return -1
  return y * cols + x
}

/** 索引 → 坐标。调用方保证 index 合法（内部计算得来）。 */
export function cellCoords(scene: Scene, index: number): { x: number; y: number } {
  return { x: index % scene.cols, y: Math.floor(index / scene.cols) }
}

/**
 * 切比雪夫距离 = 1 的邻居（8 格），与 `neighbors8` 同义。
 * 单独留一个名字，是为了让通道校验读起来像规则原文（`channel.ts` 用）。
 */
export const chebyshevAdjacent = neighbors8
