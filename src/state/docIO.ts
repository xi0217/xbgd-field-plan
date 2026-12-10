/* ----------------------------------------------------------------------------
 * docIO.ts — M6-1 / M6-2 / M6-4 渲染侧封装
 *
 * 主进程只管「选路径、读写字节」，这里管「结构校验、装进 store（画布尺寸只扩不裁）、
 * 刷新最近列表」。
 * 另存文件与 M4-10 的自动存档**格式完全一致**（buildSnapshot → LayoutFile），
 * 所以自动保存的 layout.json 也能被「打开」直接读回来，不需要第二套解析器。
 * --------------------------------------------------------------------------*/

import { buildCropLoad, useCanvas } from './canvasStore'
import { buildSnapshot, isLayoutFile, sanitizeWeights } from './persist'
import { resizeScene } from '@core/reshape'
import { dropLegacyStampZones } from '@core/zones'
import { paletteOf, type LayerSource } from '@core/cropsLoader'
import type { CropDataFile } from '@core/types'
import type { CropFilesResult, CropLayerDto, RecentEntry } from '../env'

export interface DocResult {
  ok: boolean
  message: string
  recent?: RecentEntry[]
}

function api() {
  return typeof window !== 'undefined' ? window.api : undefined
}

function safeBudget(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 200 ? v : fallback
}

/** 另存为：把当前 Project 快照写到用户选的 .json，并刷新最近列表 */
export async function saveDocument(): Promise<DocResult> {
  const a = api()
  if (!a?.layout?.saveAs) return { ok: false, message: '当前环境不支持文件保存' }
  try {
    const r = await a.layout.saveAs(buildSnapshot(useCanvas.getState().project))
    if (!r.ok) return { ok: false, message: r.reason === '已取消' ? '已取消保存' : `保存失败：${r.reason ?? '未知错误'}` }
    const msg = `已保存到 ${r.name ?? r.path ?? '文件'}`
    useCanvas.getState().showToast(msg)
    return { ok: true, message: msg, recent: r.recent }
  } catch (err) {
    return { ok: false, message: `保存失败：${(err as Error).message}` }
  }
}

/** 打开：不传路径弹系统对话框，传路径则直接读（最近列表用） */
export async function openDocument(path?: string): Promise<DocResult> {
  const a = api()
  if (!a?.layout?.openFrom) return { ok: false, message: '当前环境不支持文件打开' }

  let r
  try {
    r = await a.layout.openFrom(path)
  } catch (err) {
    return { ok: false, message: `打开失败：${(err as Error).message}` }
  }
  if (!r.ok) {
    return { ok: false, message: r.reason === '已取消' ? '已取消打开' : `打开失败：${r.reason ?? '未知错误'}` }
  }
  if (!isLayoutFile(r.data)) {
    return {
      ok: false,
      message: '文件结构无法识别：需要带 schemaVersion 1 的布局文件',
      recent: r.recent,
    }
  }

  const st = useCanvas.getState()
  /* 方案 B：文件自带画布尺寸一律保留，只扩不裁 —— 打开别人的大布局不会缺一角 */
  const cur = st.project.scenes.crop
  const file = r.data
  const cols = Math.max(cur.cols, file.project.scenes.crop.cols)
  const rows = Math.max(cur.rows, file.project.scenes.crop.rows)
  const crop = resizeScene(file.project.scenes.crop, cols, rows)
  const flower = resizeScene(file.project.scenes.flower, cols, rows)

  useCanvas.setState({
    project: {
      budget: safeBudget(file.project.budget, st.project.budget),
      scenes: {
        crop: { ...crop.scene, zones: dropLegacyStampZones(crop.scene.zones) },
        flower: { ...flower.scene, zones: dropLegacyStampZones(flower.scene.zones) },
      },
      weights: sanitizeWeights(file.project.weights),
    },
    /* 打开不是一次编辑：撤销栈必须清空，否则 Ctrl+Z 会退回打开前的画布 */
    undoStack: [],
    redoStack: [],
    focus: null,
    directPick: [],
    variantHighlight: false,
    selection: null,
    marquee: null,
    dropPreview: null,
    hydrated: true,
  })
  const grew = cols !== cur.cols || rows !== cur.rows
  const msg = `已打开 ${r.name ?? '布局'}${grew ? ` · 画布扩到 ${cols}×${rows} 以装下整份布局` : ''}`
  useCanvas.getState().showToast(msg)
  return { ok: true, message: msg, recent: r.recent }
}

export async function recentDocuments(): Promise<RecentEntry[]> {
  const a = api()
  if (!a?.layout?.recent) return []
  try {
    return await a.layout.recent()
  } catch {
    return []
  }
}

export async function clearRecentDocuments(): Promise<RecentEntry[]> {
  const a = api()
  if (!a?.layout?.clearRecent) return []
  try {
    return await a.layout.clearRecent()
  } catch {
    return []
  }
}

/** M6-4 窗口置顶：小窗对照游戏时用的 */
export async function toggleAlwaysOnTop(): Promise<boolean> {
  const a = api()
  if (!a?.window?.toggleTop) return false
  try {
    const on = await a.window.toggleTop()
    useCanvas.getState().showToast(on ? '窗口已置顶' : '已取消置顶')
    return on
  } catch {
    return false
  }
}

export async function alwaysOnTop(): Promise<boolean> {
  const a = api()
  if (!a?.window?.topState) return false
  try {
    return await a.window.topState()
  } catch {
    return false
  }
}

/* ----------------------------------------------------------------------------
 * 外置作物数据（方案 11.5 的渲染侧）
 *
 * main 只给字节，这里负责：坏层不进合并 → 三层按 id 合并 → 写回 store。
 * 启动自动跑一次，文件菜单也能手动重跑，所以玩家改完 json 连重启都不必。
 * --------------------------------------------------------------------------*/

/** 一层 IPC 结果 → 加载器输入。坏层直接跳过（错误单独提示，不重复进 report） */
function cropLayerOf(dto: CropLayerDto | null): LayerSource | null {
  if (!dto || dto.error || dto.data == null) return null
  return { label: dto.label, data: dto.data as CropDataFile }
}

/** 上次提示内容，避免 HMR / 重复载入时反复弹同一句 */
let lastCropNotice = ''

export async function loadCropOverrides(opts: { quiet?: boolean } = {}): Promise<DocResult> {
  const a = api()
  if (!a?.crops?.open) return { ok: false, message: '当前环境不支持外置作物数据' }

  let r: CropFilesResult
  try {
    r = await a.crops.open()
  } catch (err) {
    return { ok: false, message: `作物数据读取失败：${(err as Error).message}` }
  }

  const result = buildCropLoad(cropLayerOf(r.app), cropLayerOf(r.user))
  const st = useCanvas.getState()
  /* 画笔可能正指向被墓碑删掉的作物，换回第一个可用品种，免得点下去没反应 */
  const paintCrop = result.byId.has(st.paintCrop)
    ? st.paintCrop
    : (paletteOf(result, 'crop')[0]?.id ?? st.paintCrop)
  useCanvas.setState({ crops: result, paintCrop })

  const errors = [r.app?.error, r.user?.error].filter((x): x is string => !!x)
  const warnings = result.report.warnings
  const rep = result.report
  const parts: string[] = []
  if (rep.added.length) parts.push(`新增 ${rep.added.length} 种`)
  if (rep.overridden.length) parts.push(`覆盖 ${rep.overridden.length} 种`)
  if (rep.removed.length) parts.push(`删除 ${rep.removed.length} 种`)

  const head = errors.length
    ? `作物数据有问题，已用内置数据继续：${errors[0] ?? ''}`
    : warnings.length
      ? `作物数据提示：${warnings[0] ?? ''}`
      : ''
  const tail = parts.length ? `已加载自定义作物：${parts.join(' · ')}` : ''
  const message =
    [head, tail].filter(Boolean).join('；') ||
    (r.created ? `已生成自定义作物模板：${r.userPath}（改完重启或点「重新载入」生效）` : '')

  /* quiet 供文件菜单用：菜单自己会把结果弹出来，别弹两遍 */
  if (!opts.quiet && message && message !== lastCropNotice) {
    lastCropNotice = message
    useCanvas.getState().showToast(message, head ? 'warn' : 'info')
  }
  return { ok: true, message }
}

/** 用系统默认编辑器打开用户目录下的作物补丁文件 */
export async function revealCropData(): Promise<DocResult> {
  const a = api()
  if (!a?.crops?.reveal) return { ok: false, message: '当前环境不支持打开作物数据文件' }
  try {
    const r = await a.crops.reveal()
    return r.ok
      ? { ok: true, message: '已打开作物数据文件，保存后点「重新载入作物数据」生效' }
      : { ok: false, message: `打开失败：${r.reason ?? '未知错误'}` }
  } catch (err) {
    return { ok: false, message: `打开失败：${(err as Error).message}` }
  }
}
