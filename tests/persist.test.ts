import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyScene, plantAt } from './helpers'
import { useCanvas } from '../src/state/canvasStore'
import {
  AUTOSAVE_MS,
  buildSnapshot,
  hydrateFromDisk,
  isLayoutFile,
  LAYOUT_SCHEMA_VERSION,
  sanitizeWeights,
  startAutosave,
} from '../src/state/persist'
import { DEFAULT_WEIGHTS } from '../src/core/weights'
import type { Project } from '../src/core/types'

/* localStorage 在 node 里不存在：store 加载时会读方案库 */
function installStorage(): void {
  const mem = new Map<string, string>()
  ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: () => null,
    length: 0,
  } as unknown as Storage
}

interface SaveCall {
  schemaVersion: number
  savedAt: string
  project: Project
}

/** 装一个假 window.api，返回 save 调用记录 */
function installWindow(opts: { saved?: unknown; failOpen?: boolean } = {}): SaveCall[] {
  const calls: SaveCall[] = []
  ;(globalThis as unknown as { window: unknown }).window = {
    api: {
      layout: {
        save: async (s: SaveCall) => {
          calls.push(s)
          return { ok: true }
        },
        open: async () => {
          if (opts.failOpen) return { ok: false, reason: '尚无存档' }
          if (opts.saved === undefined) return { ok: false, reason: '尚无存档' }
          return { ok: true, data: opts.saved }
        },
        list: async () => [],
      },
      appInfo: async () => ({ appId: 'x', userData: 'y', version: '0' }),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  return calls
}

function resetStore(cols = 8, rows = 6, hydrated = false): void {
  useCanvas.setState({
    hydrated,
    project: {
      budget: 90,
      scenes: { crop: emptyScene(cols, rows), flower: emptyScene(cols, rows, 'flower') },
      weights: { ...DEFAULT_WEIGHTS },
    },
    sceneId: 'crop',
    undoStack: [],
    redoStack: [],
    focus: null,
    directPick: [],
    variantHighlight: false,
  })
}

function layoutOf(cols: number, rows: number): unknown {
  const crop = emptyScene(cols, rows)
  const flower = emptyScene(cols, rows, 'flower')
  return {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    savedAt: '2026-12-10T00:00:00.000Z',
    project: { budget: 90, scenes: { crop, flower }, weights: { ...DEFAULT_WEIGHTS } },
  }
}

beforeEach(() => {
  installStorage()
  resetStore()
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('存档格式', () => {
  it('快照带 schemaVersion 与时间戳', () => {
    const snap = buildSnapshot(useCanvas.getState().project)
    expect(snap.schemaVersion).toBe(LAYOUT_SCHEMA_VERSION)
    expect(Number.isNaN(Date.parse(snap.savedAt))).toBe(false)
    expect(snap.project.scenes.crop.cells).toHaveLength(48)
  })

  it('cells 长度与 cols×rows 不符 → 拒收（否则坐标全部错位）', () => {
    const bad = layoutOf(8, 6) as { project: { scenes: { crop: { cells: unknown[] } } } }
    bad.project.scenes.crop.cells = bad.project.scenes.crop.cells.slice(0, 10)
    expect(isLayoutFile(bad)).toBe(false)
  })

  it('schemaVersion 不同 → 拒收，不做静默猜测', () => {
    const bad = layoutOf(8, 6) as { schemaVersion: number }
    bad.schemaVersion = 99
    expect(isLayoutFile(bad)).toBe(false)
  })

  it('缺少花田 → 拒收（两个场景是硬结构，不是可选项）', () => {
    const bad = layoutOf(8, 6) as { project: { scenes: Record<string, unknown> } }
    delete bad.project.scenes.flower
    expect(isLayoutFile(bad)).toBe(false)
  })

  it('单个坏权重只回落那一项，其余保留', () => {
    const w = sanitizeWeights({ bigCap: 0.7, bigBase: NaN, oddCap: 99, banana: 1 })
    expect(w.bigCap).toBe(0.7)
    expect(w.bigBase).toBe(DEFAULT_WEIGHTS.bigBase)
    /* 99 夹到上限 1，而不是整组扔掉 */
    expect(w.oddCap).toBe(1)
    expect(w.oddHalf).toBe(DEFAULT_WEIGHTS.oddHalf)
  })
})

describe('启动恢复', () => {
  it('没存档 → empty，画布保持空', async () => {
    installWindow()
    expect(await hydrateFromDisk()).toBe('empty')
    expect(useCanvas.getState().project.scenes.crop.cells.filter((c) => c.kind === 'planted')).toHaveLength(0)
  })

  it('结构坏 → invalid，且不动当前画布', async () => {
    resetStore()
    plantAt(useCanvas.getState().project.scenes.crop, 0, 0, 'tomato')
    useCanvas.setState({ project: { ...useCanvas.getState().project } })

    installWindow({ saved: { schemaVersion: 1, project: { scenes: { crop: { cols: 3 } } } } })
    expect(await hydrateFromDisk()).toBe('invalid')
    expect(useCanvas.getState().project.scenes.crop.cells[0]).toMatchObject({ kind: 'planted' })
  })

  /* 方案 B：窗口只是视口。存档多大就恢复多大，哪怕当前窗口只放得下 8×6。
     旧行为（按窗口裁剪 + 自动存盘写回）等于永久删除玩家右下角的田。 */
  it('恢复保留存档画布尺寸：窗口比存档小时也一株不裁', async () => {
    const saved = layoutOf(12, 10) as { project: { scenes: { crop: ReturnType<typeof emptyScene> } } }
    plantAt(saved.project.scenes.crop, 0, 0, 'tomato', 'big')
    plantAt(saved.project.scenes.crop, 11, 9, 'rice') /* 右下：8×6 窗口放不下 */

    installWindow({ saved })
    resetStore(8, 6)
    expect(await hydrateFromDisk()).toBe('restored')

    const crop = useCanvas.getState().project.scenes.crop
    expect(crop.cols).toBe(12)
    expect(crop.rows).toBe(10)
    expect(crop.cells[0]).toMatchObject({ kind: 'planted', crop: 'tomato', quality: 'big' })
    expect(crop.cells[9 * 12 + 11]).toMatchObject({ kind: 'planted', crop: 'rice' })
    expect(crop.cells.filter((c) => c.kind === 'planted')).toHaveLength(2)
  })

  it('存档比窗口小 → 扩到窗口尺寸（只加空地，不动内容）', async () => {
    const saved = layoutOf(6, 4) as { project: { scenes: { crop: ReturnType<typeof emptyScene> } } }
    plantAt(saved.project.scenes.crop, 5, 3, 'rice')

    installWindow({ saved })
    resetStore(10, 8)
    expect(await hydrateFromDisk()).toBe('restored')

    const crop = useCanvas.getState().project.scenes.crop
    expect(crop.cols).toBe(10)
    expect(crop.rows).toBe(8)
    expect(crop.cells[3 * 10 + 5]).toMatchObject({ kind: 'planted', crop: 'rice' })
  })

  it('恢复存档：清掉自动布局的空框，保留手画的空框和有作物的框', async () => {
    const saved = layoutOf(8, 6) as {
      project: { scenes: { crop: ReturnType<typeof emptyScene> } }
    }
    saved.project.scenes.crop.zones = [
      { id: 'gen-empty', label: '自动布局 · 果王线', x: 0, y: 0, cols: 3, rows: 3, gen: true },
      { id: 'manual-empty', label: '我的规划', x: 4, y: 0, cols: 2, rows: 2 },
      { id: 'gen-full', label: '自动布局 · 有作物', x: 0, y: 4, cols: 1, rows: 1, gen: true },
      { id: 'zone-stamp-old', label: '丰硕田 · 3×3', x: 4, y: 3, cols: 3, rows: 3, fieldType: 'abundant' },
    ]
    plantAt(saved.project.scenes.crop, 0, 4, 'tomato')

    installWindow({ saved })
    resetStore(8, 6)
    expect(await hydrateFromDisk()).toBe('restored')

    const zones = useCanvas.getState().project.scenes.crop.zones
    expect(zones.map((z) => z.id)).toEqual(['manual-empty', 'gen-full'])
  })

  it('恢复要清空撤销栈——否则 Ctrl+Z 会退回「恢复之前的空白」', async () => {
    installWindow({ saved: layoutOf(8, 6) })
    useCanvas.setState({ undoStack: [{ tag: 'x', t: 0, chain: [] }] })
    await hydrateFromDisk()
    expect(useCanvas.getState().undoStack).toHaveLength(0)
  })

  it('没有 preload 桥（纯浏览器里跑）→ unavailable，不崩', async () => {
    delete (globalThis as unknown as { window?: unknown }).window
    expect(await hydrateFromDisk()).toBe('unavailable')
  })
})

describe('自动存盘', () => {
  /* 存盘只在「已恢复」之后开门，这条前提必须显式写出来，
     否则测试会靠上一个 describe 留下的 hydrated 状态蒙对 */
  beforeEach(() => useCanvas.setState({ hydrated: true }))

  it('改一笔后 700ms 落盘一次', async () => {
    const calls = installWindow()
    vi.useFakeTimers()
    const stop = startAutosave()

    useCanvas.getState().plantAt(2, 2)
    expect(calls).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10)

    expect(calls).toHaveLength(1)
    expect(calls[0]?.project.scenes.crop.cells[2 * 8 + 2]).toMatchObject({ kind: 'planted' })
    stop()
  })

  it('连续多次改动合并成一次写盘（debounce，不是每笔一个文件）', async () => {
    const calls = installWindow()
    vi.useFakeTimers()
    const stop = startAutosave()

    useCanvas.getState().plantAt(0, 0)
    await vi.advanceTimersByTimeAsync(200)
    useCanvas.getState().plantAt(1, 0)
    await vi.advanceTimersByTimeAsync(200)
    useCanvas.getState().plantAt(2, 0)
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10)

    expect(calls).toHaveLength(1)
    expect(calls[0]?.project.scenes.crop.cells.filter((c) => c.kind === 'planted')).toHaveLength(3)
    stop()
  })

  it('取消后不再写盘', async () => {
    const calls = installWindow()
    vi.useFakeTimers()
    const stop = startAutosave()
    stop()

    useCanvas.getState().plantAt(3, 3)
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 3)
    expect(calls).toHaveLength(0)
  })
})
