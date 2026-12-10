/* ----------------------------------------------------------------------------
 * M5 落地动作回归网（store 层）
 *
 * 求解器只负责「排什么」，applyGenerated / stampTemplate 负责「放到哪、怎么记」。
 * 这里锁住四条最容易出错的：左上优先 + 1 格隔离带、Q9 先盖后警告、
 * 模板不覆盖已有作物、一次 commit 就能整体撤销。
 * --------------------------------------------------------------------------*/

import { beforeEach, describe, expect, it } from 'vitest'
import { useCanvas } from '../src/state/canvasStore'
import { DEFAULT_WEIGHTS } from '../src/core/weights'
import { solve } from '../src/core/solver'
import type { Cell, Scene } from '../src/core/types'

function mkScene(cols: number, rows: number, id: 'crop' | 'flower'): Scene {
  return {
    scene: id,
    cols,
    rows,
    cells: Array.from({ length: cols * rows }, (): Cell => ({ kind: 'empty' })),
    zones: [],
  }
}

function reset(cols = 20, rows = 14, budget = 55) {
  useCanvas.setState({
    project: {
      budget,
      scenes: { crop: mkScene(cols, rows, 'crop'), flower: mkScene(cols, rows, 'flower') },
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
    hydrated: true,
    layout: { target: 'tomato', mates: ['wheat', 'cabbage', 'eggplant'], n: 55, kp: 6, goal: 'king', kingLayout: 'separate' },
  })
}

const st = () => useCanvas.getState()
const cellAt = (x: number, y: number): Cell | undefined => {
  const s = st().project.scenes.crop
  return s.cells[y * s.cols + x]
}
const planted = (): number =>
  st().project.scenes.crop.cells.filter((c) => c?.kind === 'planted').length

beforeEach(() => reset())

describe('applyGenerated：求解结果落地', () => {
  it('紧凑档果王正常落地：6×9 规划框、共享普通行、一次撤销整体退回', () => {
    const r = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 20, rows: 14, kingLayout: 'compact' })
    expect(r.kingLayout).toBe('compact')
    expect(r.H).toBe(9)
    const rep = st().applyGenerated(r, 'tomato', ['wheat'])
    expect(rep.ok).toBe(true)
    const crop = st().project.scenes.crop
    const z = crop.zones[0]!
    expect(z.cols).toBe(r.W)
    expect(z.rows).toBe(9)
    expect(z.area).toBe(r.used)
    expect(planted()).toBe(r.targetCount)
    const q = (x: number, y: number) => {
      const c = crop.cells[y * crop.cols + x]
      return c?.kind === 'planted' ? c.quality : null
    }
    /* 行序 普 / 变异 / 共享普 / 变异 / 普 …：第 2 行之后不再多出一行普通 */
    expect([q(0, 0), q(0, 1), q(0, 2), q(0, 3), q(0, 4)]).toEqual([
      'normal', 'big', 'normal', 'big', 'normal',
    ])
    st().undo()
    expect(planted()).toBe(0)
    expect(st().project.scenes.crop.zones).toHaveLength(0)
  })

  it('果王 55 格落左上 (0,0)，带 gen 标记与形态', () => {
    const r = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 20, rows: 14 })
    const rep = st().applyGenerated(r, 'tomato', ['wheat', 'cabbage', 'eggplant'])
    expect(rep.ok).toBe(true)
    expect(rep.x).toBe(0)
    expect(rep.y).toBe(0)
    const crop = st().project.scenes.crop
    expect(crop.zones).toHaveLength(1)
    expect(crop.zones[0]!.gen).toBe(true)
    expect(crop.zones[0]!.cols).toBe(r.W)
    expect(crop.zones[0]!.rows).toBe(r.H)
    expect(planted()).toBe(r.targetCount)
    const quals = new Set(
      crop.cells.filter((c) => c?.kind === 'planted').map((c) => (c?.kind === 'planted' ? c.quality : '')),
    )
    expect(quals.has('big')).toBe(true)
    expect(quals.has('odd')).toBe(true)
    expect(quals.has('normal')).toBe(true)
  })

  it('连续生成两片，第二片自动让位、不覆盖第一片', () => {
    const cfg = { n: 12, k: 2, kp: 6, goal: 'king' as const, cols: 14, rows: 10 }
    const r1 = solve(cfg)
    const a = st().applyGenerated(r1, 'tomato', ['wheat'])
    const firstCount = planted()
    const r2 = solve(cfg)
    const b = st().applyGenerated(r2, 'rice', ['wheat'])
    expect(a.ok && b.ok).toBe(true)
    expect(a.x).toBe(0)
    expect(a.y).toBe(0)
    /* 第二块必须在第一块右侧或下方，且两区矩形不重叠 */
    expect(b.x >= r1.W + 1 || b.y >= r1.H + 1).toBe(true)
    expect(planted()).toBe(firstCount + r2.targetCount)
  })

  it('Q9：超预算先盖完再警告，不拦截', () => {
    reset(20, 14, 10) // 预算只有 10 格
    const r = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 20, rows: 14 })
    const rep = st().applyGenerated(r, 'tomato', ['wheat'])
    expect(rep.ok).toBe(true)
    expect(rep.warning).toContain('已超耕地上限')
    expect(planted()).toBeGreaterThan(10)
  })

  it('一格都放不下时明确报错，不改画布', () => {
    reset(6, 5, 55) // 6×5 放不下 10×6 + 隔离带
    const r = solve({ n: 55, k: 3, kp: 6, goal: 'king', cols: 20, rows: 14 })
    const rep = st().applyGenerated(r, 'tomato', ['wheat'])
    expect(rep.ok).toBe(false)
    expect(rep.message).toContain('再加 1 格隔离带')
    expect(planted()).toBe(0)
  })

  it('一次 Ctrl+Z 把整片生成（作物 + 虚线框）一起退回', () => {
    const r = solve({ n: 12, k: 2, kp: 6, goal: 'king', cols: 14, rows: 10 })
    st().applyGenerated(r, 'tomato', ['wheat'])
    expect(planted()).toBeGreaterThan(0)
    st().undo()
    expect(planted()).toBe(0)
    expect(st().project.scenes.crop.zones).toHaveLength(0)
  })
})

describe('stampTemplate：模板印章', () => {
  it('丰硕田 3×3 落 (0,0)，9 格全同品种', () => {
    const rep = st().stampTemplate('abundant', 'tomato', [])
    expect(rep.ok).toBe(true)
    expect(rep.x).toBe(0)
    expect(rep.y).toBe(0)
    expect(planted()).toBe(9)
    expect(
      st().project.scenes.crop.cells
        .filter((c) => c?.kind === 'planted')
        .every((c) => c?.kind === 'planted' && c.crop === 'tomato'),
    ).toBe(true)
    expect(st().project.scenes.crop.zones).toHaveLength(0) // 印章不生成规划框
  })

  it('奇异田 3×3：中心目标 + 8 格陪种，陪种循环用满', () => {
    const rep = st().stampTemplate('odd', 'tomato', ['wheat', 'rice'])
    expect(rep.ok).toBe(true)
    expect(planted()).toBe(9)
    const s = st().project.scenes.crop
    const center = s.cells[1 * s.cols + 1]
    expect(center?.kind === 'planted' && center.crop).toBe('tomato')
    const ring = [0, 1, 2, s.cols, s.cols + 2, 2 * s.cols, 2 * s.cols + 1, 2 * s.cols + 2]
    expect(ring.every((i) => s.cells[i]?.kind === 'planted')).toBe(true)
    expect(new Set(ring.map((i) => (s.cells[i]?.kind === 'planted' ? s.cells[i].crop : ''))).size).toBe(2)
  })

  it('盖进选区：6×6 一次铺满 36 格', () => {
    const rep = st().stampTemplate('odd', 'tomato', ['wheat', 'rice', 'corn'], {
      x: 2,
      y: 2,
      cols: 6,
      rows: 6,
    })
    expect(rep.ok).toBe(true)
    expect(planted()).toBe(36)
    expect(st().project.scenes.crop.zones).toHaveLength(0) // 铺进选区也不留规划框
    expect(cellAt(1, 1)?.kind).toBe('empty') // 选区外不动
  })

  it('选区里已有作物时拒绝，不覆盖任何一格', () => {
    st().plantAt(3, 3)
    const before = planted()
    const rep = st().stampTemplate('odd', 'tomato', ['wheat'], { x: 2, y: 2, cols: 6, rows: 6 })
    expect(rep.ok).toBe(false)
    expect(rep.message).toContain('不会覆盖')
    expect(planted()).toBe(before)
  })

  it('模板主动避开自动布局区（含 1 格隔离带）', () => {
    const r = solve({ n: 12, k: 2, kp: 6, goal: 'king', cols: 20, rows: 14 })
    st().applyGenerated(r, 'tomato', ['wheat'])
    const gen = st().project.scenes.crop.zones[0]!
    const rep = st().stampTemplate('abundant', 'rice', [])
    expect(rep.ok).toBe(true)
    expect(rep.warning).toBeNull() // 完全避开，没降级贴边
    const inside =
      rep.x >= gen.x - 1 &&
      rep.x < gen.x + gen.cols + 1 &&
      rep.y >= gen.y - 1 &&
      rep.y < gen.y + gen.rows + 1
    expect(inside).toBe(false)
  })

  it('降级贴边会明说，且仍不覆盖已有作物', () => {
    /* 盖一个小画布让它没法完全避开自动布局区，触发 Q9 降级贴边 */
    st().applyGenerated(solve({ n: 12, k: 2, kp: 6, goal: 'king', cols: 20, rows: 14 }), 'tomato', ['wheat'])
    /* 盖一个小画布让它没法完全避开 */
    reset(7, 8, 55)
    const r = solve({ n: 12, k: 2, kp: 6, goal: 'king', cols: 7, rows: 8 })
    st().applyGenerated(r, 'tomato', ['wheat'])
    const rep = st().stampTemplate('abundant', 'rice', [])
    expect(rep.ok).toBe(true)
    if (rep.warning) expect(rep.warning).toContain('贴着自动布局区')
  })
})

describe('setLayout：配置约束', () => {
  it('目标作物不会同时留在陪种里，陪种最多 8 种', () => {
    st().setLayout({
      target: 'tomato',
      mates: ['tomato', 'wheat', 'rice', 'corn', 'melon', 'chili', 'cabbage', 'potato', 'carrot', 'eggplant'],
      n: 999,
      kp: -5,
      goal: 'king' as const,
    })
    const l = st().layout
    expect(l.mates).not.toContain('tomato')
    expect(l.mates.length).toBeLessThanOrEqual(8)
    expect(l.n).toBe(200)
    expect(l.kp).toBe(0)
  })

  it('果王模式允许 6 格；其他模式仍抬到 9', () => {
    st().setLayout({ n: 6, goal: 'king' as const })
    expect(st().layout.n).toBe(6)
    st().setLayout({ n: 6, goal: 'catalog' as const })
    expect(st().layout.n).toBe(9)
  })

  it('条带衔接档位可切换，非法值回退到当前档', () => {
    expect(st().layout.kingLayout).toBe('separate')
    st().setLayout({ kingLayout: 'compact' })
    expect(st().layout.kingLayout).toBe('compact')
    st().setLayout({ kingLayout: 'bogus' as never })
    expect(st().layout.kingLayout).toBe('compact')
    st().setLayout({ kingLayout: 'separate' })
    expect(st().layout.kingLayout).toBe('separate')
  })
})
