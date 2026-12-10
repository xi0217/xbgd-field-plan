/* ----------------------------------------------------------------------------
 * selection.ts — 选区几何与搬移（M3-6 的纯逻辑）
 *
 * 原型的口径原样搬过来，四条：
 *   1. 选区是**矩形**，由起点与终点取 min/max 得到
 *   2. 选区信息分三个数：filled（占格）、plants（真作物株数）、empty（空格）
 *      —— 果王预留位只占格不算株，所以 filled 与 plants 必须分开
 *   3. 搬移时**目标里与本选区重叠的格不算冲突**（自己挪自己，天经地义）
 *   4. 搬移的写入顺序：先拷贝源内容 → 清源（跳过与目标重叠的部分）→ 写目标
 *      顺序错了会在重叠区把内容抹掉
 *
 * 全部返回新数组，不改入参 —— store 里再包一层 immer，但纯函数层不做原地修改。
 * --------------------------------------------------------------------------*/

import type { Cell, Scene } from './types'

export interface Rect {
  x: number
  y: number
  cols: number
  rows: number
}

export interface Point {
  x: number
  y: number
}

export function rectOf(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    cols: Math.abs(a.x - b.x) + 1,
    rows: Math.abs(a.y - b.y) + 1,
  }
}

export function inRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.cols && y >= r.y && y < r.y + r.rows
}

/** 把坐标夹进画布内。原型点选格子时也这么夹，避免拖出画布得到负坐标 */
export function clampPoint(scene: Scene, x: number, y: number): Point {
  return {
    x: Math.min(Math.max(0, x), scene.cols - 1),
    y: Math.min(Math.max(0, y), scene.rows - 1),
  }
}

export interface SelectionInfo {
  /** 占格数（种了作物或果王预留位） */
  filled: number
  /** 真作物株数 */
  plants: number
  /** 空格数 */
  empty: number
  total: number
}

export function selectionInfo(scene: Scene, r: Rect): SelectionInfo {
  let filled = 0
  let plants = 0
  for (let dy = 0; dy < r.rows; dy++) {
    for (let dx = 0; dx < r.cols; dx++) {
      const c = scene.cells[(r.y + dy) * scene.cols + (r.x + dx)]
      if (!c || c.kind === 'empty') continue
      filled++
      if (c.kind === 'planted') plants++
    }
  }
  const total = r.cols * r.rows
  return { filled, plants, empty: total - filled, total }
}

/**
 * 能不能落到目标位置。返回冲突格数，供界面显示「目标有 N 格作物」。
 * 与本选区重叠的部分跳过 —— 原地挪一格不该被自己挡住。
 */
export function checkDrop(scene: Scene, from: Rect, to: Rect): { ok: boolean; blocked: number } {
  let blocked = 0
  for (let dy = 0; dy < from.rows; dy++) {
    for (let dx = 0; dx < from.cols; dx++) {
      const tx = to.x + dx
      const ty = to.y + dy
      if (inRect(from, tx, ty)) continue
      if (tx < 0 || ty < 0 || tx >= scene.cols || ty >= scene.rows) {
        blocked++
        continue
      }
      const c = scene.cells[ty * scene.cols + tx]
      if (c && c.kind !== 'empty') blocked++
    }
  }
  return { ok: blocked === 0, blocked }
}

/**
 * 把 from 里的内容搬到 to，返回**新的 cells 数组**（长度不变）。
 *
 * 顺序不能变：拷贝 → 清源 → 写目标。先清后拷会在重叠区丢内容。
 */
export function moveRect(scene: Scene, from: Rect, to: Rect): Cell[] {
  const { cols, rows } = scene
  const next = scene.cells.map((c) => (c.kind === 'planted' ? { ...c } : { ...c })) as Cell[]

  /* 1. 拷贝源区 */
  const buf: Cell[] = []
  for (let dy = 0; dy < from.rows; dy++) {
    for (let dx = 0; dx < from.cols; dx++) {
      const c = scene.cells[(from.y + dy) * cols + (from.x + dx)]
      buf.push(c ? { ...c } : { kind: 'empty' })
    }
  }

  /* 2. 清源，但不碰与目标重叠的部分（那些格子马上会被覆盖，先清会丢内容） */
  for (let dy = 0; dy < from.rows; dy++) {
    for (let dx = 0; dx < from.cols; dx++) {
      const sx = from.x + dx
      const sy = from.y + dy
      if (inRect(to, sx, sy)) continue
      next[sy * cols + sx] = { kind: 'empty' }
    }
  }

  /* 3. 写目标 */
  for (let dy = 0; dy < from.rows; dy++) {
    for (let dx = 0; dx < from.cols; dx++) {
      const tx = to.x + dx
      const ty = to.y + dy
      if (tx < 0 || ty < 0 || tx >= cols || ty >= rows) continue
      const c = buf[dy * from.cols + dx]
      next[ty * cols + tx] = c ? { ...c } : { kind: 'empty' }
    }
  }

  return next
}

/** 两个矩形的重叠面积（格数）。用来判断虚线标记是否还有意义 */
export function rectOverlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.cols, b.x + b.cols) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.rows, b.y + b.rows) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/**
 * 虚线标记该不该跟着搬：整块搬走 → 平移；只搬走一大半 → 撤掉；零星几株 → 保留。
 * 判据与原型一致：标记覆盖的内容没了一半以上就没意义了。
 */
export function zonesAfterMove<T extends Rect>(
  zones: T[],
  from: Rect,
  to: Rect,
): { kept: T[]; moved: T[] } {
  const kept: T[] = []
  const moved: T[] = []
  for (const z of zones) {
    const ov = rectOverlapArea(from, z)
    if (ov === 0) {
      kept.push(z)
      continue
    }
    /* 整块都在源区里 → 跟着平移 */
    if (ov >= z.cols * z.rows) {
      moved.push({ ...z, x: z.x + (to.x - from.x), y: z.y + (to.y - from.y) })
      continue
    }
    /* 被搬走的部分超过一半 → 标记已对不上，撤掉 */
    if (ov * 2 >= z.cols * z.rows) continue
    kept.push(z)
  }
  return { kept, moved }
}
