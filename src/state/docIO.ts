/* ----------------------------------------------------------------------------
 * docIO.ts — M6-1 / M6-2 / M6-4 渲染侧封装
 *
 * 主进程只管「选路径、读写字节」，这里管「结构校验、按当前画布裁剪、写回 store」。
 * 另存文件与 M4-10 的自动存档**格式完全一致**（buildSnapshot → LayoutFile），
 * 所以自动保存的 layout.json 也能被「打开」直接读回来，不需要第二套解析器。
 * --------------------------------------------------------------------------*/

import { useCanvas } from './canvasStore'
import { buildSnapshot, isLayoutFile, sanitizeWeights } from './persist'
import { resizeScene } from '@core/reshape'
import { dropLegacyStampZones } from '@core/zones'
import type { RecentEntry } from '../env'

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
  /* 行列由窗口决定：在小窗打开大画布必须裁，否则内容溢出到看不见的地方 */
  const { cols, rows } = st.project.scenes.crop
  const file = r.data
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
  const msg = `已打开 ${r.name ?? '布局'}${crop.changed || flower.changed ? ' · 已按当前画布尺寸重排（越界部分裁剪）' : ''}`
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
