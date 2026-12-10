/* ----------------------------------------------------------------------------
 * persist.ts — 自动存盘与启动恢复（M4-10）
 *
 * 三条刻意的设计：
 *
 * 1. **没有「保存」按钮。** 700ms 静默落盘已经覆盖了手动保存的全部场景，
 *    再加一个按钮只会和「另存为方案」语义打架（M4-10 的注记）。
 *
 * 2. **恢复要连画布尺寸一起恢复，绝不按窗口裁剪。** 早期版本把「行列由窗口决定」
 *    写成了设计约束，于是小窗口打开大存档会裁掉右下角，裁剪结果又被自动存盘写回，
 *    等于永久删除玩家的田。现在窗口只是视口：存档多大就恢复多大，窗口再小也靠
 *    平移/缩放查看（方案 B：只增不减 + 内容下界锁定）。这里只在存档**比窗口小**
 *    时按窗口尺寸扩一下，扩大不会丢内容。
 *
 * 3. **恢复前不许存盘。** 启动时 App 会先按窗口重排一次，那一瞬间的 project
 *    是「空画布 + 窗口尺寸」。如果自动保存先跑，就会把玩家的存档覆盖成空白。
 *    所以 `startAutosave` 由 App 在 `hydrateFromDisk` 之后调用，且本模块内
 *    另有 `armed` 门闩，任何路径漏了调用顺序都不会写盘。
 *
 * IPC 只搬字节：结构校验、裁剪、兜底全在这里（渲染侧）。
 * 主进程的 `layout:save` 只负责把一个 JSON 写到 userData/data/layout.json。
 * --------------------------------------------------------------------------*/

import { resizeScene } from '@core/reshape'
import { dropLegacyStampZones, pruneEmptyZones } from '@core/zones'
import { DEFAULT_WEIGHTS, WEIGHT_META, type ProbabilityWeights } from '@core/weights'
import { useCanvas } from './canvasStore'
import type { Project, Scene } from '@core/types'

/** 存档格式版本。与 project 结构绑定：结构变了必须加一，并在 hydrate 里写迁移 */
export const LAYOUT_SCHEMA_VERSION = 1

/** 静默存盘延迟。与历史上的「自动保存 700ms」一致 */
export const AUTOSAVE_MS = 700

export interface LayoutFile {
  schemaVersion: number
  savedAt: string
  project: Project
}

export type HydrateResult = 'restored' | 'empty' | 'invalid' | 'unavailable'

/* ----------------------------------------------------------------------------
 * 结构校验
 *
 * **宁可丢一次存档，不可把坏结构塞进画布。** 一个 cells 长度与 cols*rows 不符的
 * 场景会让整套坐标换算错位：点击落错格、评分算到别的株、越界读到 undefined。
 * 那种状态比「从头再来」糟糕得多，玩家还会以为工具坏了。
 * --------------------------------------------------------------------------*/

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function isSceneLike(v: unknown, id: 'crop' | 'flower'): v is Scene {
  if (!v || typeof v !== 'object') return false
  const s = v as Partial<Scene>
  if (s.scene !== id) return false
  if (!isFiniteNumber(s.cols) || !isFiniteNumber(s.rows)) return false
  if (!Number.isInteger(s.cols) || !Number.isInteger(s.rows)) return false
  if (s.cols < 1 || s.rows < 1 || s.cols > 60 || s.rows > 60) return false
  if (!Array.isArray(s.cells)) return false
  if (s.cells.length !== s.cols * s.rows) return false
  if (!Array.isArray(s.zones)) return false
  for (const c of s.cells) {
    if (!c || typeof c !== 'object') return false
    const kind = (c as { kind?: unknown }).kind
    if (kind !== 'empty' && kind !== 'pit' && kind !== 'planted') return false
  }
  return true
}

/** 权重逐项夹到合法区间；缺项或非法项回落到默认值，**不让一个坏参数废掉整个存档** */
export function sanitizeWeights(v: unknown): ProbabilityWeights {
  const out: ProbabilityWeights = { ...DEFAULT_WEIGHTS }
  if (!v || typeof v !== 'object') return out
  for (const key of Object.keys(DEFAULT_WEIGHTS) as Array<keyof ProbabilityWeights>) {
    const raw = (v as Record<string, unknown>)[key]
    if (!isFiniteNumber(raw)) continue
    const meta = WEIGHT_META[key]
    out[key] = Math.min(meta.max, Math.max(meta.min, raw))
  }
  return out
}

function sanitizeBudget(v: unknown, fallback: number): number {
  if (!isFiniteNumber(v) || !Number.isInteger(v) || v < 0 || v > 200) return fallback
  return v
}

export function isLayoutFile(v: unknown): v is LayoutFile {
  if (!v || typeof v !== 'object') return false
  const f = v as Partial<LayoutFile>
  if (!isFiniteNumber(f.schemaVersion)) return false
  if (f.schemaVersion !== LAYOUT_SCHEMA_VERSION) return false
  const p = f.project as Partial<Project> | undefined
  if (!p || typeof p !== 'object') return false
  if (!p.scenes || typeof p.scenes !== 'object') return false
  return isSceneLike(p.scenes.crop, 'crop') && isSceneLike(p.scenes.flower, 'flower')
}

/* ----------------------------------------------------------------------------
 * 存盘
 * --------------------------------------------------------------------------*/

export function buildSnapshot(project: Project): LayoutFile {
  return {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    project,
  }
}

function api() {
  return typeof window !== 'undefined' ? window.api : undefined
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
/** 重复调用时先停掉上一份订阅，避免 HMR 后叠出两个 autosave（会重复写盘） */
let activeStop: (() => void) | null = null

function saveNow(project: Project): void {
  const a = api()
  if (!a) return
  void a.layout.save(buildSnapshot(project)).catch(() => {
    /* 存盘失败不打断操作：一会儿还会再存一次。反复报错才是真的烦 */
  })
}

/**
 * 开始自动存盘。**必须在 `hydrateFromDisk` 之后调用**（见文件头第 3 条）。
 * @returns 取消函数（测试与热更新用）
 */
export function startAutosave(): () => void {
  activeStop?.()
  let last = useCanvas.getState().project

  const unsub = useCanvas.subscribe((s, prev) => {
    /* 门闩读 store：没恢复完之前一律不写盘（见 canvasStore.hydrated 的注释） */
    if (!useCanvas.getState().hydrated) return
    if (s.project === prev.project) return
    last = s.project
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => saveNow(last), AUTOSAVE_MS)
  })

  /* 关窗/切走前把待写的补上。不是万无一失（IPC 是异步的），
     但比「改完立刻关掉，丢最后 700ms」好得多 */
  const flush = () => {
    if (!useCanvas.getState().hydrated) return
    clearTimeout(saveTimer)
    saveNow(useCanvas.getState().project)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
  }

  const stop = () => {
    clearTimeout(saveTimer)
    unsub()
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
    }
    if (activeStop === stop) activeStop = null
  }
  activeStop = stop
  return stop
}

/* ----------------------------------------------------------------------------
 * 恢复
 * --------------------------------------------------------------------------*/

/** 只清自动布局留下的空框与旧模板印章框；手动画的空框保留（那是玩家的规划意图） */
function pruneGeneratedZones(scene: Scene): Scene {
  const zones = pruneEmptyZones(scene, dropLegacyStampZones(scene.zones), true)
  return zones.length === scene.zones.length ? scene : { ...scene, zones }
}

/**
 * 从 userData 读回存档。**按存档自己的尺寸恢复，不裁剪**（见文件头第 2 条）。
 * 由 App 在首次尺寸确定之后调用一次。
 */
export async function hydrateFromDisk(): Promise<HydrateResult> {
  const a = api()
  if (!a) return 'unavailable'

  let raw: unknown
  try {
    const r = await a.layout.open()
    if (!r.ok) {
      useCanvas.setState({ hydrated: true })
      return 'empty'
    }
    raw = r.data
  } catch {
    useCanvas.setState({ hydrated: true })
    return 'empty'
  }

  if (!isLayoutFile(raw)) {
    useCanvas.setState({ hydrated: true })
    return 'invalid'
  }

  const st = useCanvas.getState()
  const cur = st.project.scenes.crop

  /* 只往大了取：存档比窗口大 → 保留存档尺寸（越界靠平移查看）；
     存档比窗口小 → 扩到窗口尺寸，多出来的只是空地，不碰内容。 */
  const cols = Math.max(cur.cols, raw.project.scenes.crop.cols)
  const rows = Math.max(cur.rows, raw.project.scenes.crop.rows)
  const crop = resizeScene(raw.project.scenes.crop, cols, rows)
  const flower = resizeScene(raw.project.scenes.flower, cols, rows)

  /* 存档里可能残留「自动布局」留下的空框（旧版本删作物时没清框）。
     只清自动生成的框：手动画的空框是玩家的规划意图，不能替他删。 */
  const cropScene = pruneGeneratedZones(crop.scene)
  const flowerScene = pruneGeneratedZones(flower.scene)

  useCanvas.setState({
    project: {
      budget: sanitizeBudget(raw.project.budget, st.project.budget),
      scenes: { crop: cropScene, flower: flowerScene },
      weights: sanitizeWeights(raw.project.weights),
    },
    /* 恢复不是一次编辑：撤销栈必须清空，否则 Ctrl+Z 会退回到「恢复之前」的空白 */
    undoStack: [],
    redoStack: [],
    focus: null,
    directPick: [],
    variantHighlight: false,
    /* 恢复完成，自动存盘从这里开始才被允许 */
    hydrated: true,
  })

  return 'restored'
}
