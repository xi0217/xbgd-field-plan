/* ----------------------------------------------------------------------------
 * placement.ts — 几何落位层（M0-7 定死接口，M5 使用）
 *
 * 只做三件事：
 *   1. findFreeRect  在网格上找一块 w×h 的空矩形（可带隔离带 / 禁区 / 反向扫描）
 *   2. genGuard      把自动布局铺过的区域外扩 1 格，做成模板的禁放集
 *   3. placeTemplate 模板印章的落位阶梯：避开自动布局 → 降级贴边 → 报错
 *
 * 为什么单独成模块：原型里两份同名 `findFreeRect` 互相覆盖（3 参那份被 5 参那份顶掉），
 * 导致模板调用时 `gap` 收到 undefined，`dy < h + gap` 变成 `NaN < NaN` 恒为假、
 * 内层循环一次不跑，函数**永远返回 (0,0)** —— 每次盖模板实际上是把左上角推平重铺。
 * 所以本文件的三条硬规矩（见任务清单 §10）：
 *   · 所有几何参数都有默认值，缺省退化成「无隔离带」，绝不让 undefined 参与算术；
 *   · 全项目只有这一个 `findFreeRect`；
 *   · 落位必须能接受禁区集合。
 *
 * 纯函数、零依赖、不碰 DOM：Vitest 直接能测，也不需要 store。
 * --------------------------------------------------------------------------*/

/** 界面标识：作物田 / 花田。自动布局只存在于作物田。 */
export type SceneId = 'crop' | 'flower'

/** 落位只需要知道「这一格有没有作物」，不依赖 M2 的完整 Cell 类型。 */
export interface CellLike {
  kind: 'empty' | 'pit' | 'planted'
}

/** 虚线规划标记。`gen` 为真表示这块是自动布局铺出来的。 */
export interface ZoneLike {
  x: number
  y: number
  cols: number
  rows: number
  gen?: boolean
}

/** findFreeRect / genGuard 的输入：只要求尺寸、格子、标记三样。 */
export interface PlacementScene {
  scene: SceneId
  cols: number
  rows: number
  cells: readonly CellLike[]
  zones: readonly ZoneLike[]
}

export interface Rect {
  x: number
  y: number
}

export interface FindFreeRectOptions {
  /** 矩形四周额外要求空的格数（隔离带），缺省 0 */
  gap?: number
  /** 额外禁区，键 = y * cols + x（genGuard 的产物就是这个形状） */
  blocked?: ReadonlySet<number> | null
  /** 反向扫描：从右下往左上找（Q8）。只改落点偏好，不改变「有没有解」 */
  fromBottomRight?: boolean
}

/** 模板标识。`abundant` 丰硕田 / `odd` 奇异田 / `king` 果王田。 */
export type TemplateId = 'abundant' | 'odd' | 'king'

export interface TemplateSize {
  w: number
  h: number
}

/**
 * 模板默认尺寸。
 * `king` 只是占位默认值——果王带宽是算出来的（末带可窄），M5 会显式传 w/h 覆盖。
 */
export const TEMPLATE_SIZES: Record<TemplateId, TemplateSize> = {
  abundant: { w: 3, h: 3 },
  odd: { w: 3, h: 3 },
  king: { w: 4, h: 3 },
}

export interface PlaceTemplateOptions extends FindFreeRectOptions {
  /** 覆盖默认尺寸（king 的宽度由 kingPlan 算，必须传） */
  w?: number
  h?: number
  /** 允许降级贴着自动布局区放（Q9「先盖后警告」，默认允许） */
  allowDegradeNearGen?: boolean
}

export type PlaceTemplateResult =
  | {
      ok: true
      x: number
      y: number
      w: number
      h: number
      /** true = 完全避开了自动布局区（含 1 格隔离带）；false = 降级贴边放 */
      clearOfGen: boolean
      warning: string | null
    }
  | {
      /* 真放不下才走到这里。Q9 说的「不返回 error」指的是降级情形走 ok:true + warning，
         而不是把「一格都放不下」也当成功。 */
      ok: false
      reason: 'unknown-template' | 'no-space'
      message: string
    }

/** 这一格是否已被作物占住。坑位（`pit`）算空——挖好的坑可以直接种。 */
function isOccupied(scene: PlacementScene, x: number, y: number): boolean {
  const cell = scene.cells[y * scene.cols + x]
  return cell?.kind === 'planted'
}

function spaceTaken(guard: ReadonlySet<number>, extra: ReadonlySet<number> | null): ReadonlySet<number> {
  if (!extra || extra.size === 0) return guard
  const merged = new Set(guard)
  for (const key of extra) merged.add(key)
  return merged
}

/**
 * 在网格上找第一块 w×h 的空矩形。
 *
 * 扫描顺序固定「从左到右、从上到下」，因此**永远优先落在左上角**：果王与奇异都是这个规则，
 * 先铺的那块占住左上，后铺的自然让到旁边（gap 负责留出隔离带）。
 * `fromBottomRight: true` 时改为「从右到左、从下到上」，用于需要优先占右下的场合。
 *
 * 出界不算违规：矩形本身必须完整落在画布内，但 `gap` 扩出去的格子可以出界。
 */
export function findFreeRect(
  scene: PlacementScene,
  w: number,
  h: number,
  opts: FindFreeRectOptions = {},
): Rect | null {
  const gap = opts.gap ?? 0
  const blocked = opts.blocked ?? null
  const fromBottomRight = opts.fromBottomRight ?? false

  const { cols, rows } = scene
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) return null
  if (w > cols || h > rows) return null

  const xStart = fromBottomRight ? cols - w : 0
  const xEnd = fromBottomRight ? 0 : cols - w
  const xStep = fromBottomRight ? -1 : 1
  const yStart = fromBottomRight ? rows - h : 0
  const yEnd = fromBottomRight ? 0 : rows - h
  const yStep = fromBottomRight ? -1 : 1

  for (let y = yStart; yStep > 0 ? y <= yEnd : y >= yEnd; y += yStep) {
    for (let x = xStart; xStep > 0 ? x <= xEnd : x >= xEnd; x += xStep) {
      if (fits(scene, x, y, w, h, gap, blocked)) return { x, y }
    }
  }
  return null
}

function fits(
  scene: PlacementScene,
  x: number,
  y: number,
  w: number,
  h: number,
  gap: number,
  blocked: ReadonlySet<number> | null,
): boolean {
  const { cols, rows } = scene
  for (let dy = -gap; dy < h + gap; dy++) {
    for (let dx = -gap; dx < w + gap; dx++) {
      const nx = x + dx
      const ny = y + dy
      /* gap 扩到画布外不算违规，跳过即可 */
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue
      if (isOccupied(scene, nx, ny)) return false
      if (blocked && blocked.has(ny * cols + nx)) return false
    }
  }
  return true
}

/**
 * 自动布局区外扩 1 格，作为模板的禁放集（键 = y * cols + x）。
 *
 * 自动布局是算好的一整块田（果王三排 / 奇异辐射），模板贴着它盖会吃掉隔离带，
 * 看起来就像布局被挤掉一块。外扩 1 格后模板只能盖在「碰不到它」的地方。
 * 扩展超出画布的部分直接裁掉，不往集合里塞非法键。
 */
export function genGuard(scene: PlacementScene): ReadonlySet<number> {
  const set = new Set<number>()
  for (const zone of scene.zones) {
    if (!zone.gen) continue
    const x0 = Math.max(0, zone.x - 1)
    const x1 = Math.min(scene.cols - 1, zone.x + zone.cols)
    const y0 = Math.max(0, zone.y - 1)
    const y1 = Math.min(scene.rows - 1, zone.y + zone.rows)
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) set.add(y * scene.cols + x)
    }
  }
  return set
}

function lookupSize(id: string): TemplateSize | null {
  if (id === 'abundant' || id === 'odd' || id === 'king') return TEMPLATE_SIZES[id]
  return null
}

/**
 * 模板印章的落位阶梯（Q9：先盖后警告，不拿「放不下」当唯一结局）：
 *
 *   1. 正扫，避开自动布局区（含 1 格隔离带）→ 最理想，`clearOfGen: true`
 *   2. 正扫，允许贴边降级            → `clearOfGen: false` + warning，**仍然成功**
 *   3. 反向（右下）重跑 1、2          → 仅当 `fromBottomRight` 传入时
 *   4. 一格都放不下                   → `ok: false`，交给上层报「找不到 W×H 的空地」
 *
 * 任何情况下都不覆盖已有作物——这是 findFreeRect 的本职，不是这里额外加的检查。
 *
 * ⚠️ 注意：`fromBottomRight` 只改**落点偏好**，不改**可解性**。正扫无解时反向同样无解，
 * 因为它俩枚举的是同一批矩形，只是顺序不同。早期把它当成「兜底能救回来」是误解，
 * 真正的兜底是第 2 步的降级贴边。
 */
export function placeTemplate(
  scene: PlacementScene,
  id: string,
  opts: PlaceTemplateOptions = {},
): PlaceTemplateResult {
  const defaultSize = lookupSize(id)
  const w = opts.w ?? defaultSize?.w
  const h = opts.h ?? defaultSize?.h

  if (w === undefined || h === undefined) {
    return {
      ok: false,
      reason: 'unknown-template',
      message: `未知模板「${id}」：注册表里没有，也没显式给 w/h`,
    }
  }

  const base: FindFreeRectOptions = {
    gap: opts.gap ?? 0,
    blocked: opts.blocked ?? null,
    fromBottomRight: opts.fromBottomRight ?? false,
  }

  /* 自动布局只在作物田；花田即便有 gen 标记也不该挡住模板 */
  const guard = scene.scene === 'crop' ? genGuard(scene) : new Set<number>()
  const allowDegrade = opts.allowDegradeNearGen ?? true

  if (guard.size > 0) {
    const away = findFreeRect(scene, w, h, { ...base, blocked: spaceTaken(guard, base.blocked ?? null) })
    if (away) return { ok: true, ...away, w, h, clearOfGen: true, warning: null }

    if (allowDegrade) {
      const near = findFreeRect(scene, w, h, base)
      if (near) {
        return {
          ok: true,
          ...near,
          w,
          h,
          clearOfGen: false,
          warning: '空地不够独立，只能贴着自动布局区放（没有覆盖它）',
        }
      }
    }
  } else {
    const spot = findFreeRect(scene, w, h, base)
    if (spot) return { ok: true, ...spot, w, h, clearOfGen: true, warning: null }
  }

  return { ok: false, reason: 'no-space', message: `找不到 ${w}×${h} 的空地` }
}
