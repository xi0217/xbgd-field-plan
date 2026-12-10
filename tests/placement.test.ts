import { describe, expect, it } from 'vitest'
import {
  TEMPLATE_SIZES,
  findFreeRect,
  genGuard,
  placeTemplate,
  type CellLike,
  type PlacementScene,
  type ZoneLike,
} from '@core/placement'

/* M0-7 定死的六个用例：缺省参数 / 贴边降级 / 禁区避让 / 画布过小返回 null /
 * 与已有作物重叠 / zones 越界裁剪。另加三组防守：坑位算空、反向扫描语义、未知模板。
 *
 * 这层是纯几何，一旦改了语义（比如把「优先左上」改成「优先居中」），
 * 黄金样本 17×12 / 17×11 的落点 `果王 10×6@(0,0)`、`奇异 6×5@(11,0)` 立刻对不上。 */

function mkScene(
  cols: number,
  rows: number,
  planted: ReadonlyArray<readonly [number, number]> = [],
  zones: ZoneLike[] = [],
  scene: 'crop' | 'flower' = 'crop',
): PlacementScene {
  const cells: CellLike[] = Array.from({ length: cols * rows }, () => ({ kind: 'empty' as const }))
  for (const [x, y] of planted) cells[y * cols + x] = { kind: 'planted' }
  return { scene, cols, rows, cells, zones }
}

/** 落点矩形内是否真的没有作物——所有用例的最后一道共同断言 */
function rectHasNoCrop(scene: PlacementScene, rect: { x: number; y: number }, w: number, h: number): boolean {
  for (let y = rect.y; y < rect.y + h; y++) {
    for (let x = rect.x; x < rect.x + w; x++) {
      if (scene.cells[y * scene.cols + x]?.kind === 'planted') return false
    }
  }
  return true
}

describe('findFreeRect · 缺省参数（G7 的 NaN 事故回归）', () => {
  it('只传 3 个参数时落在左上角，与显式传全部默认值一致', () => {
    const scene = mkScene(10, 8)
    expect(findFreeRect(scene, 3, 3)).toEqual({ x: 0, y: 0 })
    expect(findFreeRect(scene, 3, 3, { gap: 0, blocked: null, fromBottomRight: false })).toEqual({ x: 0, y: 0 })
  })

  it('左上角被占时不会退化成「永远返回 (0,0)」', () => {
    /* 原型里 gap 收到 undefined → `dy < h + gap` 是 NaN < NaN → 内层不跑 → 恒返回 (0,0)。
       这条断言就是那道事故的守门员：缺省调用必须真的跳过被占格。 */
    const scene = mkScene(10, 8, [[0, 0]])
    expect(findFreeRect(scene, 3, 3)).toEqual({ x: 1, y: 0 })
    expect(findFreeRect(scene, 3, 3, { gap: 0 })).toEqual({ x: 1, y: 0 })
  })

  it('非法尺寸返回 null，而不是抛错或算出怪结果', () => {
    const scene = mkScene(10, 8)
    expect(findFreeRect(scene, 0, 3)).toBeNull()
    expect(findFreeRect(scene, 3, -1)).toBeNull()
    expect(findFreeRect(scene, 3.5, 3)).toBeNull()
  })
})

describe('placeTemplate · 贴边降级（Q9：先盖后警告）', () => {
  it('只剩贴着自动布局区的位置时，仍然成功，但 clearOfGen=false 且带 warning', () => {
    /* 6×3 画布：自动布局占掉左侧 3×3，禁区外扩到 x=3，
       剩下能放 3×3 的地方只有 x=3 —— 正好贴着禁区，属于降级。 */
    const scene = mkScene(6, 3, [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]], [
      { x: 0, y: 0, cols: 3, rows: 3, gen: true },
    ])
    const res = placeTemplate(scene, 'abundant')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res).toMatchObject({ x: 3, y: 0, w: 3, h: 3, clearOfGen: false })
    expect(res.warning).toContain('自动布局')
    expect(rectHasNoCrop(scene, res, res.w, res.h)).toBe(true)
  })

  it('关掉降级开关就只剩硬失败，给上层留着「宁可不盖」的选择', () => {
    const scene = mkScene(6, 3, [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]], [
      { x: 0, y: 0, cols: 3, rows: 3, gen: true },
    ])
    expect(placeTemplate(scene, 'abundant', { allowDegradeNearGen: false })).toEqual({
      ok: false,
      reason: 'no-space',
      message: '找不到 3×3 的空地',
    })
  })
})

describe('genGuard + 禁区避让', () => {
  it('模板落在自动布局区外扩 1 格之外，两者之间留够隔离带', () => {
    const scene = mkScene(12, 6, [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]], [
      { x: 0, y: 0, cols: 3, rows: 3, gen: true },
    ])
    const res = placeTemplate(scene, 'odd')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res).toMatchObject({ x: 4, y: 0, clearOfGen: true, warning: null })
    /* 自动布局右边界 x=2，禁区到 x=3，模板从 x=4 起 —— 中间正好空 1 格 */
    expect(res.x).toBe(2 + 1 + 1)
  })

  it('复现黄金样本：17×12 果王 10×6@(0,0) 之后，3×3 丰硕落 (11,0)', () => {
    /* 方案 §5.7 实测值：果王区 10×6 落在左上，再盖丰硕田 3×3 → (11,0)，隔 1 格。
       这条把「黄金样本的落点」和「模板避让」两件事锁在一起，M5 改坏了会立刻红。 */
    const planted: Array<readonly [number, number]> = []
    for (let y = 0; y < 6; y++) for (let x = 0; x < 10; x++) planted.push([x, y])
    const scene = mkScene(17, 12, planted, [{ x: 0, y: 0, cols: 10, rows: 6, gen: true }])
    expect(placeTemplate(scene, 'abundant')).toMatchObject({ x: 11, y: 0, clearOfGen: true, warning: null })
  })

  it('非 gen 的虚线标记不进禁区（只是规划，不是自动布局）', () => {
    const scene = mkScene(12, 6, [], [{ x: 0, y: 0, cols: 3, rows: 3 }])
    expect(genGuard(scene).size).toBe(0)
    expect(placeTemplate(scene, 'abundant')).toMatchObject({ x: 0, y: 0, clearOfGen: true })
  })

  it('花田不套用作物田的禁区规则', () => {
    const scene = mkScene(12, 6, [], [{ x: 0, y: 0, cols: 3, rows: 3, gen: true }], 'flower')
    expect(placeTemplate(scene, 'abundant')).toMatchObject({ x: 0, y: 0, clearOfGen: true })
  })
})

describe('画布过小 · 返回 null 而不是负数或越界坐标', () => {
  it('w 或 h 超过画布直接 null', () => {
    const scene = mkScene(5, 5)
    expect(findFreeRect(scene, 6, 3)).toBeNull()
    expect(findFreeRect(scene, 3, 6)).toBeNull()
  })

  it('模板放不下时报 no-space，文案带尺寸', () => {
    const scene = mkScene(5, 5)
    expect(placeTemplate(scene, 'odd', { w: 6 })).toEqual({
      ok: false,
      reason: 'no-space',
      message: '找不到 6×3 的空地',
    })
  })
})

describe('与已有作物重叠 · 任何情况都不覆盖', () => {
  it('gap 生效时，落点与已有 3×3 之间还隔 1 格', () => {
    /* 三个候选都要排除：贴着(0,0)林的 (0,0)(3,0)(0,3)，
       再加上 (3,3) 会斜向贴到 (2,2)，最后正确落点是 (4,0)。 */
    const scene = mkScene(10, 6, [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]])
    const rect = findFreeRect(scene, 3, 3, { gap: 1 })
    expect(rect).toEqual({ x: 4, y: 0 })
    if (!rect) return
    expect(rectHasNoCrop(scene, rect, 3, 3)).toBe(true)
  })

  it('坑位（pit）算空，可以直接种——挖好的坑不该挡住模板', () => {
    const base = mkScene(10, 8)
    const cells = [...base.cells]
    cells[0] = { kind: 'pit' }
    const scene: PlacementScene = { ...base, cells }
    expect(findFreeRect(scene, 3, 3)).toEqual({ x: 0, y: 0 })
  })
})

describe('zones 越界裁剪', () => {
  it('跨右边和下边的标记只把画布内的格子放进禁区', () => {
    const scene = mkScene(8, 6, [], [{ x: 7, y: 5, cols: 3, rows: 3, gen: true }])
    const guard = genGuard(scene)
    /* 只剩右下角 2×2：x=6..7, y=4..5 */
    expect(guard.size).toBe(4)
    expect([...guard].sort((a, b) => a - b)).toEqual([38, 39, 46, 47])
    for (const key of guard) {
      expect(key).toBeGreaterThanOrEqual(0)
      expect(key).toBeLessThan(scene.cols * scene.rows)
    }
  })

  it('负坐标的标记裁到左上角，不产生负数键', () => {
    const scene = mkScene(8, 6, [], [{ x: -2, y: -2, cols: 2, rows: 2, gen: true }])
    const guard = genGuard(scene)
    expect([...guard]).toEqual([0])
  })

  it('完全在画布外的标记产出空禁区', () => {
    const scene = mkScene(8, 6, [], [{ x: 20, y: 20, cols: 3, rows: 3, gen: true }])
    expect(genGuard(scene).size).toBe(0)
  })
})

describe('反向扫描 · 只改落点偏好，不改可解性（Q8 的实测结论）', () => {
  it('同一张空画布，正扫落左上、反向落右下', () => {
    const scene = mkScene(10, 8)
    expect(findFreeRect(scene, 3, 3)).toEqual({ x: 0, y: 0 })
    expect(findFreeRect(scene, 3, 3, { fromBottomRight: true })).toEqual({ x: 7, y: 5 })
  })

  it('正扫无解时反向同样无解——它枚举的是同一批矩形', () => {
    const full = Array.from({ length: 4 }, (_, y) => [0, 1, 2, 3].map((x) => [x, y] as const)).flat()
    const scene = mkScene(4, 4, full)
    expect(findFreeRect(scene, 2, 2)).toBeNull()
    expect(findFreeRect(scene, 2, 2, { fromBottomRight: true })).toBeNull()
  })
})

describe('未知模板 · 注册表之外的 id', () => {
  it('没尺寸就报 unknown-template，给了尺寸就能用（M5 传 king 的带宽）', () => {
    const scene = mkScene(10, 8)
    expect(placeTemplate(scene, 'flower')).toEqual({
      ok: false,
      reason: 'unknown-template',
      message: '未知模板「flower」：注册表里没有，也没显式给 w/h',
    })
    expect(placeTemplate(scene, 'king')).toMatchObject({ ok: true, w: 4, h: 3 })
    expect(placeTemplate(scene, 'king', { w: 6, h: 3 })).toMatchObject({ ok: true, w: 6, h: 3 })
    expect(TEMPLATE_SIZES.abundant).toEqual({ w: 3, h: 3 })
  })
})
