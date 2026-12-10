/* ----------------------------------------------------------------------------
 * store.test.ts — 编辑动作与撤销栈（M3-4 / M3-6 / M3-8 / M3-9 / M3-10 / M3-11）
 *
 * store 是模块单例，每个用例前必须 reset 到一个干净的 8×6 画布。
 * 这里测的是「动作的后果」，不是渲染 —— 渲染靠 dev + CDP 实测。
 * --------------------------------------------------------------------------*/

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FOCUS_FADE_DELAY_MS, FOCUS_FADE_MS, useCanvas } from '../src/state/canvasStore'
import { DEFAULT_WEIGHTS } from '../src/core/weights'
import type { Cell, CropDef, Scene } from '../src/core/types'

function mkScene(cols: number, rows: number, id: 'crop' | 'flower'): Scene {
  return {
    scene: id,
    cols,
    rows,
    cells: Array.from({ length: cols * rows }, (): Cell => ({ kind: 'empty' })),
    zones: [],
  }
}

function reset() {
  useCanvas.getState().clearFocus()
  useCanvas.setState({
    project: {
      budget: 55,
      scenes: { crop: mkScene(8, 6, 'crop'), flower: mkScene(8, 6, 'flower') },
      weights: DEFAULT_WEIGHTS,
    },
    sceneId: 'crop',
    tool: 'brush',
    paintCrop: 'tomato',
    markQ: 'big',
    selection: null,
    marquee: null,
    dropPreview: null,
    selectedZoneId: null,
    zoom: 1,
    pan: { x: 0, y: 0 },
    toast: null,
    undoStack: [],
    redoStack: [],
    focus: null,
  })
}

const st = () => useCanvas.getState()
const cellAt = (x: number, y: number) => {
  const s = st().project.scenes[st().sceneId]
  return s.cells[y * s.cols + x]
}

beforeEach(reset)

describe('种植与擦除', () => {
  it('种一格：作物写入，且默认已成熟（否则果王窗口永远算不出来）', () => {
    expect(st().plantAt(2, 1)).toBe(true)
    expect(cellAt(2, 1)).toMatchObject({ kind: 'planted', crop: 'tomato', quality: 'normal', matured: true })
    expect(st().undoStack).toHaveLength(1)
  })

  it('同品种再点同一格：不产生历史和重渲染（不是「无效但可撤销」的假动作）', () => {
    st().plantAt(2, 1)
    const before = st().undoStack.length
    expect(st().plantAt(2, 1)).toBe(false)
    expect(st().undoStack).toHaveLength(before)
  })

  it('橡皮：清成空格；空格上擦不出历史', () => {
    st().plantAt(2, 1)
    expect(st().eraseAt(2, 1)).toBe(true)
    expect(cellAt(2, 1)).toEqual({ kind: 'empty' })
    const n = st().undoStack.length
    expect(st().eraseAt(2, 1)).toBe(false)
    expect(st().undoStack).toHaveLength(n)
  })

  it('连续画 3 格在 900ms 内合并成一条历史，撤销一次全回退', () => {
    st().plantAt(0, 0)
    st().plantAt(1, 0)
    st().plantAt(2, 0)
    expect(st().undoStack).toHaveLength(1)
    st().undo()
    expect(cellAt(0, 0)).toEqual({ kind: 'empty' })
    expect(cellAt(1, 0)).toEqual({ kind: 'empty' })
    expect(cellAt(2, 0)).toEqual({ kind: 'empty' })
  })
})

describe('场景隔离', () => {
  it('花田里种不了作物，会给出明确原因', () => {
    st().setScene('flower')
    expect(st().plantAt(0, 0)).toBe(false)
    expect(st().toast?.text).toContain('花田')
  })

  it('作物田里种不了花卉（数据里有花卉条目时才会走到这条）', () => {
    const rose: CropDef = {
      id: 'rose',
      name: '玫瑰',
      category: 'flower',
      matureDays: 2,
      harvests: 1,
      nativeSystem: null,
      icon: 'rose.png',
      flags: {},
      tags: [],
    }
    const base = st().crops
    useCanvas.setState({
      crops: {
        ...base,
        crops: [...base.crops, rose],
        byId: new Map([...base.byId, ['rose', rose]]),
      },
      paintCrop: 'rose',
    })
    expect(st().plantAt(0, 0)).toBe(false)
    expect(st().toast?.text).toContain('作物田')
  })

  it('切换场景不销毁另一边的数据', () => {
    st().plantAt(0, 0)
    st().setScene('flower')
    st().setScene('crop')
    expect(cellAt(0, 0)).toMatchObject({ kind: 'planted', crop: 'tomato' })
  })
})

describe('标记工具', () => {
  it('点空格给提示，不写数据', () => {
    expect(st().markAt(0, 0)).toBe(false)
    expect(st().toast?.text).toContain('先种一株')
  })

  it('标丰硕 → 同档再点回到普通（不用切「普通」档）', () => {
    st().plantAt(0, 0)
    st().markAt(0, 0)
    expect(cellAt(0, 0)).toMatchObject({ quality: 'big' })
    st().markAt(0, 0)
    expect(cellAt(0, 0)).toMatchObject({ quality: 'normal' })
  })

  it('标记能立刻改变果王窗口数（标完 2×2 里出现丰+异）', () => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) st().plantAt(x, y)
    st().markAt(0, 0) /* big */
    expect(st().project.scenes.crop.cells.filter((c) => c.kind === 'planted' && c.quality !== 'normal')).toHaveLength(1)
    st().markAt(1, 0) /* 还是 big 档 */
    st().setMarkQ('odd')
    st().markAt(0, 1)
    expect(cellAt(0, 1)).toMatchObject({ quality: 'odd' })
  })
})

describe('选区动作', () => {
  it('补空：只填空格，不覆盖已有作物', () => {
    st().plantAt(0, 0)
    st().setPaintCrop('corn')
    st().setSelection({ x: 0, y: 0, cols: 2, rows: 2 })
    st().fillSelection()
    expect(cellAt(0, 0)).toMatchObject({ crop: 'tomato' })
    expect(cellAt(1, 0)).toMatchObject({ crop: 'corn' })
    expect(st().toast?.text).toContain('已填充 3 格')
  })

  it('删除：选区清空并报株数', () => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) st().plantAt(x, y)
    st().setSelection({ x: 0, y: 0, cols: 2, rows: 2 })
    st().deleteSelection()
    expect(cellAt(0, 0)).toEqual({ kind: 'empty' })
    expect(st().toast?.text).toContain('已删除 4 格')
  })

  it('搬移成功：目标区有内容、源区清空，选区跟着走', () => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) st().plantAt(x, y)
    st().setTool('select')
    st().setSelection({ x: 0, y: 0, cols: 2, rows: 2 })
    st().moveSelection({ x: 4, y: 3 })
    expect(cellAt(0, 0)).toEqual({ kind: 'empty' })
    expect(cellAt(4, 3)).toMatchObject({ kind: 'planted' })
    expect(st().selection).toMatchObject({ x: 4, y: 3 })
    expect(st().toast?.text).toContain('已移动 4 格')
  })

  it('搬移被挡住：目标有作物时拒绝并报格数，数据不变', () => {
    st().plantAt(0, 0)
    st().plantAt(5, 5, )
    st().setSelection({ x: 0, y: 0, cols: 1, rows: 1 })
    st().moveSelection({ x: 5, y: 5 })
    expect(cellAt(0, 0)).toMatchObject({ kind: 'planted' })
    expect(st().toast?.text).toContain('目标有 1 格作物')
  })
})

describe('撤销与重做', () => {
  it('删除 4 格 → Ctrl+Z 全回来 → Ctrl+Y 再删掉', () => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) st().plantAt(x, y)
    st().setSelection({ x: 0, y: 0, cols: 2, rows: 2 })
    st().deleteSelection()
    expect(cellAt(0, 0)).toEqual({ kind: 'empty' })

    st().undo()
    expect(cellAt(0, 0)).toMatchObject({ kind: 'planted' })
    st().redo()
    expect(cellAt(0, 0)).toEqual({ kind: 'empty' })
  })

  it('新操作会清空重做栈（不能重做一条已被改写的未来）', () => {
    st().plantAt(0, 0)
    st().undo()
    expect(st().redoStack).toHaveLength(1)
    st().plantAt(3, 3)
    expect(st().redoStack).toHaveLength(0)
  })

  it('空栈时撤销给提示，不抛错', () => {
    expect(() => st().undo()).not.toThrow()
    expect(st().toast?.text).toContain('没有可撤销')
  })

  it('切换场景后仍能撤销上一步（栈是全局的，不分场景）', () => {
    st().plantAt(0, 0)
    st().setScene('flower')
    st().undo()
    expect(useCanvas.getState().project.scenes.crop.cells[0]).toEqual({ kind: 'empty' })
  })
})

describe('尺寸重排', () => {
  /* 方案 B（只增不减 + 内容下界锁定）：窗口缩小只能缩到「装得下全部内容」为止，
     缩到会裁作物时直接拒绝 —— 画布尺寸是数据，不是窗口的从属物。 */

  it('缩到会裁掉作物时拒绝：画布保持原尺寸，一株都不丢', () => {
    st().plantAt(7, 5)
    st().resize(4, 3)

    const s = st().project.scenes.crop
    expect(s.cols).toBe(8)
    expect(s.rows).toBe(6)
    expect(s.cells).toHaveLength(48)
    /* 右下角那株仍在原位——这正是这次改动的目的 */
    expect(cellAt(7, 5)).toMatchObject({ kind: 'planted' })
    expect(st().toast?.text ?? '').not.toContain('丢弃')
  })

  it('缩到内容边界是可以的：右下角空地裁掉，内容全留', () => {
    st().plantAt(5, 3)
    st().resize(6, 4)
    const s = st().project.scenes.crop
    expect(s.cols).toBe(6)
    expect(s.rows).toBe(4)
    expect(s.cells).toHaveLength(24)
    expect(cellAt(5, 3)).toMatchObject({ kind: 'planted' })
  })

  it('内容为空时可以缩到最小 4×4（不能缩成一条缝）', () => {
    st().resize(1, 1)
    const s = st().project.scenes.crop
    expect(s.cols).toBe(4)
    expect(s.rows).toBe(4)
  })

  it('坑位与虚线规划框同样算内容，不会因为缩窗被裁掉', () => {
    st().setTool('mark')
    st().addZone({ x: 5, y: 4, cols: 3, rows: 2 }) /* 右下角的规划框 */
    st().resize(4, 3)
    const s = st().project.scenes.crop
    expect(s.cols).toBe(8)
    expect(s.zones).toHaveLength(1)
    expect(s.zones[0]).toMatchObject({ x: 5, y: 4, cols: 3, rows: 2 })
  })

  it('放大不丢内容也不发提示', () => {
    st().plantAt(0, 0)
    st().resize(10, 8)
    expect(st().project.scenes.crop.cells[0]).toMatchObject({ kind: 'planted' })
    expect(st().toast).toBeNull()
  })

  it('重排不进撤销栈（撤销不该把画布改回别的尺寸）', () => {
    st().plantAt(0, 0)
    const n = st().undoStack.length
    st().resize(10, 8)
    expect(st().undoStack).toHaveLength(n)
  })
})

describe('规划框', () => {
  it('拖出一个框 → 自动命名并选中', () => {
    st().setTool('mark')
    st().addZone({ x: 2, y: 2, cols: 3, rows: 2 })
    const z = st().project.scenes.crop.zones
    expect(z).toHaveLength(1)
    expect(z[0]).toMatchObject({ x: 2, y: 2, cols: 3, rows: 2, label: '规划区 1' })
    expect(st().selectedZoneId).toBe(z[0]?.id)
  })

  it('框被夹到画布内，不会有一半在外面', () => {
    st().addZone({ x: 7, y: 5, cols: 5, rows: 5 })
    expect(st().project.scenes.crop.zones[0]).toMatchObject({ x: 7, y: 5, cols: 1, rows: 1 })
  })

  it('改名与删除都进撤销栈', () => {
    st().addZone({ x: 0, y: 0, cols: 2, rows: 2 })
    const id = st().project.scenes.crop.zones[0]!.id
    st().renameZone(id, '果王带')
    expect(st().project.scenes.crop.zones[0]?.label).toBe('果王带')
    st().removeZone(id)
    expect(st().project.scenes.crop.zones).toHaveLength(0)
    st().undo()
    expect(st().project.scenes.crop.zones).toHaveLength(1)
  })

  it('铲空框内最后一株 → 框自动消失，且撤销能把它带回来', () => {
    st().addZone({ x: 0, y: 0, cols: 2, rows: 2 })
    st().plantAt(0, 0)
    st().eraseAt(0, 0)
    expect(st().project.scenes.crop.zones).toHaveLength(0)
    st().undo()
    expect(st().project.scenes.crop.zones).toHaveLength(1)
    expect(cellAt(0, 0)).toMatchObject({ kind: 'planted' })
  })

  it('框选删除清空框内作物 → 框跟着消失，一次撤销把作物和框一起带回', () => {
    st().addZone({ x: 0, y: 0, cols: 2, rows: 2 })
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) st().plantAt(x, y)
    st().setSelection({ x: 0, y: 0, cols: 2, rows: 2 })
    st().deleteSelection()
    expect(cellAt(0, 0)).toEqual({ kind: 'empty' })
    expect(st().project.scenes.crop.zones).toHaveLength(0)

    st().undo()
    expect(st().project.scenes.crop.zones).toHaveLength(1)
    expect(cellAt(0, 0)).toMatchObject({ kind: 'planted' })
  })

  it('框内还剩作物时删除一部分 → 框保留', () => {
    st().addZone({ x: 0, y: 0, cols: 2, rows: 2 })
    st().plantAt(0, 0)
    st().plantAt(1, 0)
    st().setSelection({ x: 0, y: 0, cols: 1, rows: 1 })
    st().deleteSelection()
    expect(st().project.scenes.crop.zones).toHaveLength(1)
  })
})

/* ----------------------------------------------------------------------------
 * 方案库（M3-12）：localStorage 在 node 里不存在，这里给一个最小内存实现
 * ------------------------------------------------------------------------*/
describe('方案库', () => {
  beforeEach(() => {
    const mem = new Map<string, string>()
    ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
      key: () => null,
      length: 0,
    } as unknown as Storage
    useCanvas.setState({ plans: [] })
  })

  it('存一套：名字、尺寸、两个场景都在', () => {
    st().plantAt(1, 1)
    expect(st().savePlan('果王带 A')).toBe(true)
    const p = st().plans[0]
    expect(p?.name).toBe('果王带 A')
    expect(p?.scenes.crop.cells[1 * 8 + 1]).toMatchObject({ kind: 'planted' })
  })

  it('存完之后再种一株，方案里不该跟着变（深拷贝）', () => {
    st().plantAt(1, 1)
    st().savePlan('A')
    st().plantAt(2, 2)
    const p = st().plans[0]
    expect(p?.scenes.crop.cells[2 * 8 + 2]).toEqual({ kind: 'empty' })
  })

  it('空名字不存，并给提示', () => {
    expect(st().savePlan('   ')).toBe(false)
    expect(st().plans).toHaveLength(0)
    expect(st().toast?.kind).toBe('warn')
  })

  it('载入能还原内容，且 Ctrl+Z 能退回载入之前', () => {
    st().plantAt(1, 1)
    st().savePlan('A')
    st().deleteSelection()
    st().setSelection({ x: 0, y: 0, cols: 8, rows: 6 })
    st().deleteSelection()
    expect(cellAt(1, 1)).toEqual({ kind: 'empty' })

    st().loadPlan(st().plans[0]!.id)
    expect(cellAt(1, 1)).toMatchObject({ kind: 'planted' })

    st().undo()
    expect(cellAt(1, 1)).toEqual({ kind: 'empty' })
  })

  it('载入尺寸不同的方案：画布扩到方案尺寸，右下角内容完整回来', () => {
    st().plantAt(7, 5)
    st().savePlan('大画布')
    st().resize(4, 3) /* 被内容边界挡住，画布仍是 8×6 */
    st().loadPlan(st().plans[0]!.id)
    const s = st().project.scenes.crop
    expect(s.cols).toBe(8)
    expect(cellAt(7, 5)).toMatchObject({ kind: 'planted' })
    expect(st().toast?.text).toMatch(/已载入/)
  })

  it('删除方案', () => {
    st().savePlan('A')
    st().deletePlan(st().plans[0]!.id)
    expect(st().plans).toHaveLength(0)
  })
})

describe('违规定位自动淡出', () => {
  const total = FOCUS_FADE_DELAY_MS + FOCUS_FADE_MS

  it('定位几秒后自己清空，格子被铲空也不会留空红框', () => {
    vi.useFakeTimers()
    try {
      st().focusCells([1, 2])
      expect(st().focus?.cells).toEqual([1, 2])
      vi.advanceTimersByTime(total - 1)
      expect(st().focus).not.toBeNull()
      vi.advanceTimersByTime(1)
      expect(st().focus).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('重复点击时旧计时器不会误清新的定位', () => {
    vi.useFakeTimers()
    try {
      st().focusCells([3])
      vi.advanceTimersByTime(total - 100)
      st().focusCells([4])
      vi.advanceTimersByTime(101)
      expect(st().focus?.cells).toEqual([4])
      vi.advanceTimersByTime(total - 101)
      expect(st().focus).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('切换画布场景会立即取消定位，避免编号指到别的格子', () => {
    st().focusCells([0])
    expect(st().focus).not.toBeNull()
    st().setScene('flower')
    expect(st().focus).toBeNull()
  })
})
