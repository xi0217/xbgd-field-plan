/* ----------------------------------------------------------------------------
 * canvasStore.ts — 画布状态与全部编辑动作（M3 的中枢）
 *
 * 三条设计约束：
 *
 * 1. **`project` 是唯一要存盘的东西**，也是「不可改五项」之一。工具、画笔、
 *    选区、缩放全在它外面——重开应用时这些不该被恢复（回到上次的工具状态很烦人）。
 *
 * 2. **撤销用 immer patches，不用全量快照。** 原型的 80 步 × 90 格全量拷贝能跑，
 *    但那是把一整张画布复制 80 次；patches 一次绘制通常只有 1–3 条，
 *    内存差两个数量级。同类操作 900ms 合并的规则照搬（连续拖动不该吐出 40 步）。
 *
 * 3. **种下去的作物默认 `matured: true`。** 规划器里没有时间轴，玩家摆的是
 *    「都成熟时会长成什么样」。若默认未成熟，果王窗口一个都算不出来——
 *    那不是保守，那是把工具做瞎了。真实成熟时间由 M4 的日程面板另行呈现。
 * --------------------------------------------------------------------------*/

import { create } from 'zustand'
import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer'
import builtinData from '../../data/crops.json'
import { loadCropData, paletteOf, type LayerSource, type LoadResult } from '@core/cropsLoader'
import { checkDrop, moveRect, rectOf, selectionInfo, zonesAfterMove, type Rect, type Point } from '@core/selection'
import { contentBounds, reshapeNotice, resizeScene } from '@core/reshape'
import { MAX_COLS, MAX_ROWS, MIN_COLS, MIN_ROWS } from '@core/gridSpec'
import { cloneScene, PLAN_LIMIT, readPlans, writePlans, type SavedPlan } from './plans'
import { plantedCount } from '@core/budget'
import { DEFAULT_WEIGHTS, WEIGHT_META, type ProbabilityWeights } from '@core/weights'
import { findVariants } from '@core/variant'
import { findFreeRect, placeTemplate, type PlacementScene } from '@core/placement'
import { pruneEmptyZones } from '@core/zones'
import { GOAL_MODES, KING_LAYOUT_MODES, minCellsForGoal, type GoalMode, type KingLayoutMode, type SolverResult } from '@core/solver'
import { STAMPS, tileStamp, resolveRole, type StampId } from '@core/templates'
import type { Cell, CropId, CropDataFile, Project, Quality, Scene, SceneId } from '@core/types'

enablePatches()

export type Tool = 'brush' | 'eraser' | 'select' | 'mark'
export type ToastKind = 'info' | 'warn' | 'error'

export interface Toast {
  id: number
  text: string
  kind: ToastKind
}

interface PatchStep {
  patches: Patch[]
  inverse: Patch[]
}

interface HistoryEntry {
  tag: string
  t: number
  /** 同一批操作合并成一条：顺序应用 patches 即重做，逆序应用 inverse 即撤销 */
  chain: PatchStep[]
}

/** 同类操作合并窗口（毫秒）。与原型一致 */
const COALESCE_MS = 900
/** 历史上限（步）。与原型一致 */
const HISTORY_LIMIT = 80

/**
 * 作物表的唯一构造入口。内置那份永远当地基，外置层只按 id 覆盖 / 追加 / 墓碑删除。
 *
 * 程序目录那份外置副本跟内置一字不差时直接跳过：它只是随包附带的备份，
 * 若当成 remote 层合并，report 会刷出 12 条「被覆盖」的假消息。只有玩家
 * 真的改过它，才作为一层参与合并。
 */
export function buildCropLoad(remote?: LayerSource | null, user?: LayerSource | null): LoadResult {
  const builtinSource: LayerSource = { label: '内置 data/crops.json', data: builtinData as CropDataFile }
  const sameAsBuiltin = remote?.data != null && JSON.stringify(remote.data) === JSON.stringify(builtinData)
  return loadCropData({
    builtin: builtinSource,
    remote: remote && !sameAsBuiltin ? remote : null,
    user: user ?? null,
  })
}

const crops: LoadResult = buildCropLoad()

/** 初始尺寸。真实尺寸由容器测量后在 mounted 时 resize 过来 */
const INIT_COLS = 12
const INIT_ROWS = 9

/** 自动布局默认选株：从加载结果里取，不在代码里写死任何作物名（M2-2 的硬约束） */
const INITIAL_PALETTE = paletteOf(crops, 'crop')

function emptyScene(cols: number, rows: number, scene: SceneId): Scene {
  return {
    scene,
    cols,
    rows,
    cells: Array.from({ length: cols * rows }, (): Cell => ({ kind: 'empty' })),
    zones: [],
  }
}

function initialProject(): Project {
  return {
    budget: 55,
    scenes: {
      crop: emptyScene(INIT_COLS, INIT_ROWS, 'crop'),
      flower: emptyScene(INIT_COLS, INIT_ROWS, 'flower'),
    },
    weights: DEFAULT_WEIGHTS,
  }
}

/** M5 自动布局配置。只存配置不存结果——结果落进 project，撤销栈能完整回退。 */
export interface LayoutConfig {
  target: CropId
  mates: CropId[]
  n: number
  kp: number
  goal: GoalMode
  /** 果王条带衔接方式。默认 separate，保持旧版布局结果不变 */
  kingLayout: KingLayoutMode
}

/** 一次生成/印章的落地报告，供面板与 toast 共用同一份文案。 */
export interface ApplyReport {
  ok: boolean
  message: string
  warning: string | null
  x: number
  y: number
}

export interface CanvasState {
  project: Project
  sceneId: SceneId
  tool: Tool
  paintCrop: CropId
  /** 标记工具当前档位。'normal' = 清除标记 */
  markQ: Quality
  selection: Rect | null
  /** 选区拖拽中的落点预览 */
  dropPreview: Rect | null
  /** 拖拽中的框选预览 */
  marquee: Rect | null
  selectedZoneId: string | null
  zoom: number
  pan: Point
  toast: Toast | null
  undoStack: HistoryEntry[]
  redoStack: HistoryEntry[]
  crops: LoadResult
  /** 方案库。启动时从 localStorage 读，M6 换成走 IPC 的文件存储 */
  plans: SavedPlan[]
  /** 违规定位：cells 要闪烁，at 让同一组格子再次点击时动画能重播 */
  focus: { cells: number[]; at: number } | null
  /** 是否高亮全部变异株（M4-11 的「筛选变异株」） */
  variantHighlight: boolean
  /** 被模拟成「直接采摘」的格索引，交给 validateScene 报「属性作废」 */
  directPick: number[]
  /**
   * 是否已完成「从磁盘恢复」这一步。
   *
   * 为什么放进 store 而不是模块变量：自动存盘必须等恢复之后才开门，
   * 否则启动瞬间的「空画布 + 窗口尺寸」会覆盖玩家的存档。而开发期改一行
   * persist.ts 就会让模块变量重置 —— 门闩若在模块里，热更新后存盘会静默失效
   * （2026-12-10 实测踩到：改了代码，之后所有编辑都没落盘）。
   * 放进 store，HMR 不动它，生产环境也只认这一个真相。
   */
  hydrated: boolean
  /** Ctrl+S / 全局快捷键要能开「方案保存」面板，故把开关放 store 而非组件局部状态 */
  planDialogOpen: boolean

  /* ---- 派生读取 ---- */
  current: () => Scene
  palette: () => ReturnType<typeof paletteOf>
  budgetUsed: () => number
  canUndo: () => boolean
  canRedo: () => boolean

  /* ---- 动作 ---- */
  setScene: (id: SceneId) => void
  setPlanDialogOpen: (open: boolean) => void
  setTool: (t: Tool) => void
  setPaintCrop: (id: CropId) => void
  setMarkQ: (q: Quality) => void
  setSelection: (r: Rect | null) => void
  setMarquee: (r: Rect | null) => void
  setDropPreview: (r: Rect | null) => void
  setSelectedZone: (id: string | null) => void
  setZoom: (z: number) => void
  setPan: (p: Point) => void
  showToast: (text: string, kind?: ToastKind) => void
  dismissToast: () => void

  plantAt: (x: number, y: number) => boolean
  eraseAt: (x: number, y: number) => boolean
  markAt: (x: number, y: number) => boolean
  markSelection: (q: Quality) => void
  fillSelection: () => void
  deleteSelection: () => void
  moveSelection: (to: Point) => void
  resize: (cols: number, rows: number) => void
  addZone: (r: Rect) => void
  renameZone: (id: string, label: string) => void
  removeZone: (id: string) => void
  setBudget: (n: number) => void

  /* M5 自动布局与模板印章 -------------------------------------------------- */
  layout: LayoutConfig
  setLayout: (patch: Partial<LayoutConfig>) => void
  /** 把求解结果铺到作物田空地（左上优先 + 1 格隔离带），返回落地报告 */
  applyGenerated: (result: SolverResult, target: CropId, mates: readonly CropId[]) => ApplyReport
  /** 模板印章；into 非空时铺进选区（不覆盖已有作物） */
  stampTemplate: (id: StampId, target: CropId, mates: readonly CropId[], into?: Rect | null) => ApplyReport

  savePlan: (name: string) => boolean
  loadPlan: (id: string) => void
  deletePlan: (id: string) => void

  focusCells: (cells: number[]) => void
  clearFocus: () => void
  toggleVariantHighlight: () => void
  simulateDirectPick: () => void
  clearDirectPick: () => void
  setWeight: (key: keyof ProbabilityWeights, value: number) => void
  resetWeights: () => void

  undo: () => void
  redo: () => void
}

let toastSeq = 0

/** 违规定位的显示节奏：闪三下 → 停留 → 淡出。CSS 动画与这里共用同一组常量。 */
export const FOCUS_FADE_DELAY_MS = 2400
export const FOCUS_FADE_MS = 600
const FOCUS_TOTAL_MS = FOCUS_FADE_DELAY_MS + FOCUS_FADE_MS
let focusTimer: ReturnType<typeof setTimeout> | null = null

function cancelFocusTimer() {
  if (focusTimer !== null) {
    clearTimeout(focusTimer)
    focusTimer = null
  }
}

export const useCanvas = create<CanvasState>()((set, get) => {
  /* --------------------------------------------------------------------------
   * 提交一次变更：produceWithPatches → 压历史 → 写 project
   * 空 patch 不入栈（比如点了一格已经是同品种的地，不该产生「可撤销」的假动作）
   * ------------------------------------------------------------------------*/
  function commit(tag: string, recipe: (draft: Project) => void): boolean {
    const state = get()
    const [next, patches, inverse] = produceWithPatches(state.project, recipe)
    if (patches.length === 0) return false

    const now = Date.now()
    const stack = [...state.undoStack]
    const last = stack[stack.length - 1]
    const step: PatchStep = { patches, inverse }

    if (last && last.tag === tag && now - last.t < COALESCE_MS) {
      last.chain = [...last.chain, step]
      last.t = now
      stack[stack.length - 1] = last
    } else {
      stack.push({ tag, t: now, chain: [step] })
      if (stack.length > HISTORY_LIMIT) stack.shift()
    }

    set({ project: next, undoStack: stack, redoStack: [] })
    return true
  }

  /** Scene → PlacementScene。落位层只需要「有没有作物」，结构天然兼容，不做深拷贝。 */
  function placementOf(scene: Scene): PlacementScene {
    return {
      scene: scene.scene,
      cols: scene.cols,
      rows: scene.rows,
      cells: scene.cells,
      zones: scene.zones,
    }
  }

  function guardCrop(id: CropId, sceneId: SceneId): { ok: boolean; why?: string } {
    const def = get().crops.byId.get(id)
    if (!def) return { ok: false, why: '未知作物' }
    const wantFlower = sceneId === 'flower'
    if ((def.category === 'flower') !== wantFlower) {
      return {
        ok: false,
        why: wantFlower ? '这里是花田，只能种花卉' : '这里是作物田，花卉请到花田界面',
      }
    }
    return { ok: true }
  }

  return {
    project: initialProject(),
    sceneId: 'crop',
    tool: 'brush',
    paintCrop: 'tomato',
    markQ: 'big',
    selection: null,
    dropPreview: null,
    marquee: null,
    selectedZoneId: null,
    zoom: 1,
    pan: { x: 0, y: 0 },
    toast: null,
    undoStack: [],
    redoStack: [],
    crops,
    plans: readPlans(),
    focus: null,
    variantHighlight: false,
    directPick: [],
    hydrated: false,
    planDialogOpen: false,
    layout: {
      /* 默认目标取调色板里第一条真实作物；陪种取紧随其后的三条。
         不写死作物名常量，保证「加一条 JSON 就能用」。 */
      target: INITIAL_PALETTE[0]?.id ?? '',
      mates: INITIAL_PALETTE.slice(1, 4).map((c) => c.id),
      n: 55,
      kp: 6,
      goal: 'king',
      kingLayout: 'separate',
    },

    current: () => get().project.scenes[get().sceneId],
    palette: () => paletteOf(get().crops, get().sceneId === 'flower' ? 'flower' : 'crop'),
    budgetUsed: () => plantedCount(get().project.scenes.crop),
    canUndo: () => get().undoStack.length > 0,
    canRedo: () => get().redoStack.length > 0,

    setScene: (id) => {
      /* 切换场景不销毁数据，只换渲染对象；选区属于画布坐标，但内容不同，一并清掉。
         定位的格子编号也跟着场景变，留着会指错格，直接取消。 */
      cancelFocusTimer()
      set({ sceneId: id, focus: null, selection: null, marquee: null, dropPreview: null, selectedZoneId: null })
      /* 切到花田时画笔必须换成花卉，否则下一次点击会被场景隔离拦下来 */
      const list = paletteOf(get().crops, id === 'flower' ? 'flower' : 'crop')
      const first = list[0]
      if (first && get().crops.byId.get(get().paintCrop)?.category !== (id === 'flower' ? 'flower' : 'crop')) {
        set({ paintCrop: first.id })
      }
    },
    setPlanDialogOpen: (open) => set({ planDialogOpen: open }),
    setTool: (t) => set({ tool: t, selection: t === 'select' ? get().selection : null, marquee: null }),
    setPaintCrop: (id) => set({ paintCrop: id, tool: 'brush' }),
    setMarkQ: (q) => set({ markQ: q }),
    setSelection: (r) => set({ selection: r }),
    setMarquee: (r) => set({ marquee: r }),
    setDropPreview: (r) => set({ dropPreview: r }),
    setSelectedZone: (id) => set({ selectedZoneId: id }),
    /* 下限 0.2：「适应窗口」在 60×60 画布 + 小窗口时需要缩到 20% 左右，
       卡在 0.5 就永远看不全。上限 2 不变。 */
    setZoom: (z) => set({ zoom: Math.min(2, Math.max(0.2, z)) }),
    setPan: (p) => set({ pan: { x: p.x, y: p.y } }),
    showToast: (text, kind = 'info') => set({ toast: { id: ++toastSeq, text, kind } }),
    dismissToast: () => set({ toast: null }),

    plantAt: (x, y) => {
      const state = get()
      const s = state.project.scenes[state.sceneId]
      const i = y * s.cols + x
      if (i < 0 || i >= s.cells.length) return false

      const g = guardCrop(state.paintCrop, state.sceneId)
      if (!g.ok) {
        if (g.why) state.showToast(g.why, 'warn')
        return false
      }

      const cell = s.cells[i]
      /* 同品种且没有标记 → 什么都不做。有标记时再点一次等于「重种并清标」，这是原型定的口径 */
      if (cell?.kind === 'planted' && cell.crop === state.paintCrop && cell.quality === 'normal') return false

      const next: Cell = { kind: 'planted', crop: state.paintCrop, quality: 'normal', matured: true }
      return commit('paint', (draft) => {
        draft.scenes[state.sceneId].cells[i] = next
      })
    },

    eraseAt: (x, y) => {
      const state = get()
      const s = state.project.scenes[state.sceneId]
      const i = y * s.cols + x
      const cell = s.cells[i]
      if (!cell || cell.kind === 'empty') return false

      return commit('erase', (draft) => {
        const sc = draft.scenes[state.sceneId]
        sc.cells[i] = { kind: 'empty' }
        /* 铲空之后，完全落空的虚线框跟着消失（原型 pruneEmptyZones 的口径）。
           放在同一次 commit 里而不是追加第二次 commit —— 否则「铲掉最后一株」
           会变成两步撤销，玩家按一次 Ctrl+Z 只看到框回来了、作物没回来。 */
        sc.zones = pruneEmptyZones(sc, sc.zones)
      })
    },

    markAt: (x, y) => {
      const state = get()
      const s = state.project.scenes[state.sceneId]
      const i = y * s.cols + x
      const cell = s.cells[i]

      if (!cell || cell.kind !== 'planted') {
        state.showToast('这格还没种作物，先种一株再打标', 'warn')
        return false
      }
      if (state.sceneId === 'flower') {
        state.showToast('花卉只走杂交判定，不分丰硕与奇异', 'warn')
        return false
      }

      /* 点已经是这个档位的格子 = 取消，省得再切一次「普通」档 */
      const target: Quality = cell.quality === state.markQ ? 'normal' : state.markQ
      if (cell.quality === target) return false

      return commit('mark', (draft) => {
        const c = draft.scenes[state.sceneId].cells[i]
        if (c && c.kind === 'planted') c.quality = target
      })
    },

    markSelection: (q) => {
      const state = get()
      const r = state.selection
      if (!r) return
      if (state.sceneId === 'flower') {
        state.showToast('花田不刷丰硕/奇异', 'warn')
        return
      }
      let n = 0
      const ok = commit('mark-batch', (draft) => {
        const s = draft.scenes[state.sceneId]
        for (let dy = 0; dy < r.rows; dy++) {
          for (let dx = 0; dx < r.cols; dx++) {
            const c = s.cells[(r.y + dy) * s.cols + (r.x + dx)]
            if (c && c.kind === 'planted' && c.quality !== q) {
              c.quality = q
              n++
            }
          }
        }
      })
      if (ok) state.showToast(`已把 ${n} 株标成${q === 'big' ? '丰硕' : '奇异'}`)
    },

    /** 只补空，不覆盖已有作物；填完选区保留，方便接着调整 */
    fillSelection: () => {
      const state = get()
      const r = state.selection
      if (!r) return
      const s = state.project.scenes[state.sceneId]
      const info = selectionInfo(s, r)
      if (info.empty === 0) {
        state.showToast('选区里没有空格', 'warn')
        return
      }
      const g = guardCrop(state.paintCrop, state.sceneId)
      if (!g.ok) {
        if (g.why) state.showToast(g.why, 'warn')
        return
      }

      const cropId = state.paintCrop
      const ok = commit('fill', (draft) => {
        const sc = draft.scenes[state.sceneId]
        for (let dy = 0; dy < r.rows; dy++) {
          for (let dx = 0; dx < r.cols; dx++) {
            const i = (r.y + dy) * sc.cols + (r.x + dx)
            const c = sc.cells[i]
            if (c && c.kind === 'empty') sc.cells[i] = { kind: 'planted', crop: cropId, quality: 'normal', matured: true }
          }
        }
      })
      if (!ok) return

      const over = plantedCount(get().project.scenes.crop) - get().project.budget
      const name = get().crops.byId.get(cropId)?.name ?? cropId
      state.showToast(
        over > 0 && get().sceneId === 'crop'
          ? `已填充 ${info.empty} 格 · ${name}，耕地超出上限 ${over} 格`
          : `已填充 ${info.empty} 格 · ${name}`,
      )
    },

    deleteSelection: () => {
      const state = get()
      const r = state.selection
      if (!r) return
      const s = state.project.scenes[state.sceneId]
      const info = selectionInfo(s, r)
      if (info.filled === 0) {
        state.showToast('选区里没有可删的内容', 'warn')
        return
      }

      const ok = commit('delete', (draft) => {
        const sc = draft.scenes[state.sceneId]
        for (let dy = 0; dy < r.rows; dy++) {
          for (let dx = 0; dx < r.cols; dx++) {
            sc.cells[(r.y + dy) * sc.cols + (r.x + dx)] = { kind: 'empty' }
          }
        }
        /* 与橡皮擦同一口径：框内作物删空后，虚线框跟着消失。
           放在同一次 commit 里，保证一次 Ctrl+Z 同时退回作物和框。 */
        sc.zones = pruneEmptyZones(sc, sc.zones)
      })
      if (ok) state.showToast(`已删除 ${info.filled} 格 · ${info.plants} 株`)
    },

    moveSelection: (to) => {
      const state = get()
      const from = state.selection
      if (!from) return
      const s = state.project.scenes[state.sceneId]
      const target: Rect = { x: to.x, y: to.y, cols: from.cols, rows: from.rows }

      /* 贴边：越界部分夹回来，而不是拒绝整次搬移（原型口径） */
      const x = Math.min(Math.max(0, target.x), Math.max(0, s.cols - target.cols))
      const y = Math.min(Math.max(0, target.y), Math.max(0, s.rows - target.rows))
      const dest: Rect = { ...target, x, y }

      if (dest.x === from.x && dest.y === from.y) return
      const chk = checkDrop(s, from, dest)
      if (!chk.ok) {
        state.showToast(`目标有 ${chk.blocked} 格作物，放不下`, 'warn')
        return
      }

      const info = selectionInfo(s, from)
      const nextCells = moveRect(s, from, dest)
      const { kept, moved } = zonesAfterMove(s.zones, from, dest)

      commit('move', (draft) => {
        const sc = draft.scenes[state.sceneId]
        sc.cells = nextCells
        sc.zones = [...kept, ...moved]
      })

      set({ selection: { ...dest }, dropPreview: null, selectedZoneId: null })
      state.showToast(`已移动 ${info.total} 格 · ${info.plants} 株`)
    },

    resize: (cols, rows) => {
      const state = get()
      const { crop: curCrop, flower: curFlower } = state.project.scenes

      /* 方案 B：**只增不减 + 内容下界锁定**。
         窗口只是视口，画布才是数据。目标尺寸先顶到「装得下全部内容」，
         所以下面的 resizeScene 永远不会丢掉任何一株作物：
           · 窗口变大 → 画布跟着变大（只是多几列空地，能种更多）；
           · 窗口变小 → 画布最多缩到内容边界就停住，右下角荒地照旧被裁掉，
             但作物、坑位、规划框一个都不动。 */
      const need = contentBounds(curCrop, curFlower)
      const wantCols = Number.isFinite(cols) ? Math.floor(cols) : curCrop.cols
      const wantRows = Number.isFinite(rows) ? Math.floor(rows) : curCrop.rows
      const targetCols = Math.min(MAX_COLS, Math.max(MIN_COLS, wantCols, need.cols))
      const targetRows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, wantRows, need.rows))
      if (targetCols === curCrop.cols && targetRows === curCrop.rows) return

      const crop = resizeScene(curCrop, targetCols, targetRows)
      const flower = resizeScene(curFlower, targetCols, targetRows)

      set({
        project: { ...state.project, scenes: { crop: crop.scene, flower: flower.scene } },
        selection: null,
        marquee: null,
        dropPreview: null,
        selectedZoneId: null,
      })

      /* 尺寸已顶到内容边界，dropped 理论上恒为 0。
         真丢了就是 bug —— 宁可弹提示，也不要静默吃掉玩家的田。 */
      const notice = reshapeNotice(crop) ?? reshapeNotice(flower)
      if (notice) state.showToast(notice, 'warn')
    },

    addZone: (r) => {
      const state = get()
      const s = state.project.scenes[state.sceneId]
      const x = Math.min(Math.max(0, r.x), s.cols - 1)
      const y = Math.min(Math.max(0, r.y), s.rows - 1)
      const cols = Math.min(r.cols, s.cols - x)
      const rows = Math.min(r.rows, s.rows - y)
      const existing = s.zones.length
      const id = `zone-${Date.now().toString(36)}-${existing}`

      const ok = commit('zone-add', (draft) => {
        draft.scenes[state.sceneId].zones.push({
          id,
          label: `规划区 ${existing + 1}`,
          x,
          y,
          cols,
          rows,
        })
      })
      if (ok) set({ selectedZoneId: id })
    },

    renameZone: (id, label) => {
      const state = get()
      const trimmed = label.trim()
      if (!trimmed) return
      commit('zone-rename', (draft) => {
        const z = draft.scenes[state.sceneId].zones.find((x) => x.id === id)
        if (z) z.label = trimmed
      })
    },

    removeZone: (id) => {
      const state = get()
      const ok = commit('zone-remove', (draft) => {
        const sc = draft.scenes[state.sceneId]
        sc.zones = sc.zones.filter((z) => z.id !== id)
      })
      if (ok) set({ selectedZoneId: null })
    },

    setBudget: (n) => {
      const v = Math.min(200, Math.max(1, Math.floor(n)))
      commit('budget', (draft) => {
        draft.budget = v
      })
    },

    /* ---- M5 自动布局与模板印章 ------------------------------------------- */

    setLayout: (patch) => {
      const cur = get().layout
      const merged = { ...cur, ...patch }
      const goal = GOAL_MODES.some((g) => g.id === merged.goal) ? merged.goal : cur.goal
      const kingLayout = KING_LAYOUT_MODES.some((m) => m.id === merged.kingLayout)
        ? merged.kingLayout!
        : (cur.kingLayout ?? 'separate')
      const mates = merged.mates.filter((id) => id !== merged.target).slice(0, 8)
      set({
        layout: {
          target: merged.target,
          mates,
          n: Math.max(minCellsForGoal(goal), Math.min(200, Math.floor(merged.n))),
          kp: Math.max(0, Math.min(60, Math.round(merged.kp))),
          goal,
          kingLayout,
        },
      })
    },

    applyGenerated: (result, target, mates) => {
      const fail = (message: string): ApplyReport => ({ ok: false, message, warning: null, x: 0, y: 0 })
      if (result.W <= 0 || result.H <= 0) {
        return fail('当前画布排不出这片田：把占用格数调大些，或换一个更大的画布')
      }
      const state = get()
      const s = state.project.scenes.crop
      const spot = findFreeRect(placementOf(s), result.W, result.H, { gap: 1 })
      if (!spot) {
        return fail(
          `画布剩余空地不够：需要 ${result.W}×${result.H} 再加 1 格隔离带。缩小占用格数，或先清掉一些作物`,
        )
      }
      const { x, y } = spot
      const w = result.W
      const h = result.H
      const ok = commit('gen', (draft) => {
        const sc = draft.scenes.crop
        for (let dy = 0; dy < h; dy++) {
          for (let dx = 0; dx < w; dx++) {
            const c = result.cells[dy * w + dx]
            if (!c || c.role === null) continue
            const cropId = resolveRole(c.role, target, mates)
            if (!cropId) continue
            sc.cells[(y + dy) * sc.cols + (x + dx)] = {
              kind: 'planted',
              crop: cropId,
              quality: c.quality ?? 'normal',
              matured: true,
            }
          }
        }
        const label = result.engine === 'king' ? '果王线' : result.engine === 'odd' ? '奇异' : '丰硕'
        sc.zones.push({
          id: `zone-gen-${Date.now().toString(36)}-${sc.zones.length}`,
          label: `自动布局 · ${label} · ${w}×${h}`,
          x,
          y,
          cols: w,
          rows: h,
          gen: true,
          fieldType: result.engine === 'king' ? 'king' : result.engine === 'odd' ? 'odd' : 'abundant',
          area: result.n,
        })
      })
      if (!ok) return fail('这次生成没有改动画布')
      set({ sceneId: 'crop', selection: null, marquee: null, dropPreview: null })
      const over = plantedCount(get().project.scenes.crop) - get().project.budget
      const warning = over > 0 ? `已超耕地上限 ${over} 格` : null
      const body =
        result.engine === 'king'
          ? `已铺 ${result.candidateWindows} 个果王窗口（${result.used} 格 · 同轮可触发 ${result.windows} 个）· 左上角第 ${x + 1},${y + 1} 格起，四周留了 1 格隔离带`
          : `已铺 ${result.targetCount} 株目标 + ${result.mateCells} 格陪种 · 左上角第 ${x + 1},${y + 1} 格起`
      const message = warning ? `${body} · ${warning}` : body
      state.showToast(message, warning ? 'warn' : 'info')
      return { ok: true, message, warning, x, y }
    },

    stampTemplate: (id, target, mates, into) => {
      const fail = (message: string): ApplyReport => ({ ok: false, message, warning: null, x: 0, y: 0 })
      const def = STAMPS.find((t) => t.id === id)
      if (!def) return fail('未知模板')
      const state = get()
      const s = state.project.scenes.crop
      let x: number
      let y: number
      let w: number
      let h: number
      let warning: string | null = null

      if (into) {
        x = Math.max(0, Math.min(into.x, s.cols - 1))
        y = Math.max(0, Math.min(into.y, s.rows - 1))
        w = Math.min(into.cols, s.cols - x)
        h = Math.min(into.rows, s.rows - y)
        if (w <= 0 || h <= 0) return fail('选区不在画布范围内')
        /* 选区模式下自己检查一次：findFreeRect 那边没参与，不能覆盖已有作物 */
        for (let dy = 0; dy < h; dy++) {
          for (let dx = 0; dx < w; dx++) {
            const c = s.cells[(y + dy) * s.cols + (x + dx)]
            if (c && c.kind !== 'empty') return fail('选区里已经有作物或坑位，模板不会覆盖它们')
          }
        }
      } else {
        const r = placeTemplate(placementOf(s), id, { w: def.w, h: def.h })
        if (!r.ok) return fail(r.message)
        x = r.x
        y = r.y
        w = r.w
        h = r.h
        warning = r.warning
      }

      const degraded = warning !== null
      const cells = tileStamp(id, w, h, mates.length)
      const ok = commit('stamp', (draft) => {
        const sc = draft.scenes.crop
        for (let dy = 0; dy < h; dy++) {
          for (let dx = 0; dx < w; dx++) {
            const c = cells[dy * w + dx]
            if (!c || c.role === null) continue
            const cropId = resolveRole(c.role, target, mates)
            if (!cropId) continue
            sc.cells[(y + dy) * sc.cols + (x + dx)] = {
              kind: 'planted',
              crop: cropId,
              quality: 'normal',
              matured: true,
            }
          }
        }
        /* 印章只种作物，不再生成规划框：画布上的虚线框只留给自动布局 / 手动标记，
           盖章不会在左栏或画布上多出一圈框。 */
      })
      if (!ok) return fail('这次盖章没有改动画布')
      set({ sceneId: 'crop', selection: null, marquee: null, dropPreview: null })
      const over = plantedCount(get().project.scenes.crop) - get().project.budget
      if (over > 0) warning = `${warning ? `${warning} · ` : ''}已超耕地上限 ${over} 格`
      const body = `已盖上一块${def.label} ${w}×${h} · 第 ${x + 1} 列 / 第 ${y + 1} 行起`
      const message = warning ? `${body} · ${warning}` : body
      state.showToast(message, over > 0 || degraded ? 'warn' : 'info')
      return { ok: true, message, warning, x, y }
    },

    focusCells: (cells) => {
      if (cells.length === 0) return
      cancelFocusTimer()
      const at = Date.now()
      set({ focus: { cells: [...cells], at } })
      /* 点过一次就自己收场，不需要用户再点哪里取消；格子被铲空后也不会留一圈空红框。
         回调里核对 at，防止旧计时器误清掉后来新点的定位。 */
      focusTimer = setTimeout(() => {
        focusTimer = null
        if (get().focus?.at === at) set({ focus: null })
      }, FOCUS_TOTAL_MS)
    },

    clearFocus: () => {
      cancelFocusTimer()
      set({ focus: null })
    },

    toggleVariantHighlight: () => {
      const state = get()
      const v = findVariants(state.project.scenes[state.sceneId])
      if (v.all.length === 0) {
        set({ variantHighlight: false })
        state.showToast('当前界面没有丰硕 / 奇异 / 果王——没有需要搬运的变异株', 'info')
        return
      }
      const next = !state.variantHighlight
      set({ variantHighlight: next })
      state.showToast(
        next
          ? `已高亮 ${v.all.length} 株变异株${v.immature.length > 0 ? `（其中 ${v.immature.length} 株未成熟）` : ''}`
          : '已取消变异株高亮',
        'info',
      )
    },

    simulateDirectPick: () => {
      const state = get()
      const v = findVariants(state.project.scenes[state.sceneId])
      if (v.all.length === 0) {
        state.showToast('没有变异株可模拟——先摆几株丰硕或奇异', 'info')
        return
      }
      /* 只把「当前这一份快照」交给校验器，不改画布内容：
         模拟的作用是立刻看到后果，不是真的把格子改坏 */
      set({ directPick: v.all, variantHighlight: true })
      state.showToast(`模拟直接采摘 ${v.all.length} 株变异株：按规则属性作废，须用铲子挖出再移栽`, 'warn')
    },

    clearDirectPick: () => set({ directPick: [] }),

    setWeight: (key, value) => {
      const meta = WEIGHT_META[key]
      if (!meta || !Number.isFinite(value)) return
      /* 越界夹取而不是丢弃：滑杆拖到边界、输入框清空再输入都会产生越界值，
         丢弃会让玩家看到「动了没反应」，夹取至少停在合法边界上 */
      const v = Math.min(meta.max, Math.max(meta.min, value))
      const state = get()
      if (state.project.weights[key] === v) return
      const weights = { ...state.project.weights, [key]: v } as ProbabilityWeights
      /* 权重不进撤销栈：它不是画布内容，Ctrl+Z 应该退的是布局而不是参数 */
      set({ project: { ...state.project, weights } })
    },

    resetWeights: () => {
      const state = get()
      set({ project: { ...state.project, weights: { ...DEFAULT_WEIGHTS } } })
      state.showToast('权重已恢复初值：1 个实测锚点 + 6 个推测值', 'info')
    },

    savePlan: (name) => {
      const state = get()
      const trimmed = name.trim()
      if (!trimmed) {
        state.showToast('给方案起个名字再存', 'warn')
        return false
      }
      if (state.plans.length >= PLAN_LIMIT) {
        state.showToast(`方案库最多 ${PLAN_LIMIT} 套，先删一套再存`, 'warn')
        return false
      }
      const plan: SavedPlan = {
        id: `plan-${Date.now().toString(36)}`,
        name: trimmed,
        ts: Date.now(),
        cols: state.project.scenes.crop.cols,
        rows: state.project.scenes.crop.rows,
        /* 必须深拷贝：存完再种一株，方案里也多了——这个坑原型踩过一次 */
        scenes: {
          crop: cloneScene(state.project.scenes.crop),
          flower: cloneScene(state.project.scenes.flower),
        },
      }
      const next = [plan, ...state.plans]
      try {
        writePlans(next)
      } catch (e) {
        state.showToast((e as Error).message, 'error')
        return false
      }
      set({ plans: next })
      state.showToast(`已存为「${trimmed}」`)
      return true
    },

    loadPlan: (id) => {
      const state = get()
      const plan = state.plans.find((p) => p.id === id)
      if (!plan) return

      /* 方案 B：方案自带的画布尺寸**保住**，只扩大不裁剪。
         在小窗口里载入一张大方案时，画布会变成方案那么大，靠平移看右下，
         而不是把越界那部分扔掉（那是永久丢数据的来源）。 */
      const cur = state.project.scenes.crop
      const cols = Math.max(cur.cols, plan.scenes.crop.cols, plan.scenes.flower.cols)
      const rows = Math.max(cur.rows, plan.scenes.crop.rows, plan.scenes.flower.rows)
      const cropFit = resizeScene(plan.scenes.crop, cols, rows)
      const flowerFit = resizeScene(plan.scenes.flower, cols, rows)

      /* 走 commit 而不是 set：载入方案必须能 Ctrl+Z 退回去（M3-12 验收） */
      commit('load-plan', (draft) => {
        draft.scenes.crop = cropFit.scene
        draft.scenes.flower = flowerFit.scene
      })
      set({ selection: null, marquee: null, dropPreview: null, selectedZoneId: null })

      const grew = cols !== cur.cols || rows !== cur.rows
      state.showToast(
        grew ? `已载入「${plan.name}」· 画布扩到 ${cols}×${rows} 以装下整张方案` : `已载入「${plan.name}」`,
        'info',
      )
    },

    deletePlan: (id) => {
      const state = get()
      const plan = state.plans.find((p) => p.id === id)
      if (!plan) return
      const next = state.plans.filter((p) => p.id !== id)
      try {
        writePlans(next)
      } catch (e) {
        state.showToast((e as Error).message, 'error')
        return
      }
      set({ plans: next })
      state.showToast(`已删除「${plan.name}」`)
    },

    undo: () => {
      const state = get()
      const stack = [...state.undoStack]
      const entry = stack.pop()
      if (!entry) {
        state.showToast('没有可撤销的操作', 'warn')
        return
      }
      let p = state.project
      for (let i = entry.chain.length - 1; i >= 0; i--) {
        p = applyPatches(p, entry.chain[i]!.inverse)
      }
      set({
        project: p,
        undoStack: stack,
        redoStack: [...state.redoStack, entry],
        selection: null,
        marquee: null,
        dropPreview: null,
      })
      set({ toast: { id: ++toastSeq, text: `已撤销 · 还剩 ${stack.length} 步`, kind: 'info' } })
    },

    redo: () => {
      const state = get()
      const stack = [...state.redoStack]
      const entry = stack.pop()
      if (!entry) {
        state.showToast('没有可重做的操作', 'warn')
        return
      }
      let p = state.project
      for (const step of entry.chain) p = applyPatches(p, step.patches)
      set({
        project: p,
        redoStack: stack,
        undoStack: [...state.undoStack, entry],
        selection: null,
      })
      set({ toast: { id: ++toastSeq, text: `已重做 · 还剩 ${stack.length} 步`, kind: 'info' } })
    },
  }
})

/** 供组件用：把两点变成矩形（拖框选、拖标记都走它） */
/* 仅开发期：允许 CDP 直接读 store 做视觉验证（造带田型的规划框、跳场景等）。
   生产构建里 `import.meta.env.DEV` 为 false，这一整行会被摇掉，不留调试口子。 */
if (import.meta.env.DEV && typeof window !== 'undefined') {
  ;(window as unknown as { __xbgd?: unknown }).__xbgd = useCanvas
}

export { rectOf }
