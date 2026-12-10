/* ----------------------------------------------------------------------------
 * cropsLoader.ts — 三层数据加载与合并（M2-3 / M2-4）
 *
 * 方案 11.5 的核心一句：**合并的单位是「同 id 一条」，不是「整份文件」**。
 *
 * 为什么这件事必须写死：将来 `crops.json` 从 12 条涨到 18 条，玩家本地还留着旧的
 * 15 条副本。整份覆盖的实现会让新增的 3 条**永远不出现**——用户不改数据就看不到
 * 新作物，改了数据就把旧副本连锅端。这决定了本模块的全部形状：
 *
 *   内置 12 条  ∪  远程 N 条  ∪  用户 M 条     逐 id 合并
 *   字段级覆盖：用户 > 远程 > 内置
 *   删除**只认** `removed: ["id"]` 墓碑，条目「缺席」不等于「删除」
 *
 * 缺席 ≠ 删除这一条尤其重要：玩家只改了甜瓜一项，他的文件里只有甜瓜一条，
 * 其余 11 条内置作物不该因此消失。
 *
 * 本模块是纯函数，不碰 fs —— 读文件在 main 进程，合并在这里，这样能直接单测。
 * --------------------------------------------------------------------------*/

import type { CropDataFile, CropDef, CropId } from './types'

export type CropLayer = 'builtin' | 'remote' | 'user'

export interface LayerSource {
  /** 文件路径或标识，出错时原样报给用户 */
  label: string
  data: CropDataFile | null
}

export interface LayerReport {
  layer: CropLayer
  label: string
  ok: boolean
  /** 该层贡献的条目数（含被上层覆盖的） */
  count: number
  /** 该层解析失败的原因；ok 为 true 时无 */
  error?: string
  /** 被本次合并实际采纳的条数 */
  applied: number
}

export interface LoadReport {
  layers: LayerReport[]
  /** 仅在某层新增了内置没有的 id */
  added: CropId[]
  /** 被更高优先级层覆盖过的 id（内置/远程的 id 出现在上层） */
  overridden: CropId[]
  /** 被墓碑删掉的 id */
  removed: CropId[]
  /**
   * 是否发现「整份旧副本」：某层的 dataVersion 比内置低，且它的 id 覆盖了内置的全部 id。
   * 这种文件不是「一条改动」，而是某个旧版本的完整快照，它会悄悄把新增条目盖回旧状态。
   */
  staleCopy: boolean
  warnings: string[]
}

export interface LoadResult {
  schemaVersion: number
  /** 合并后最高的 dataVersion */
  dataVersion: string
  crops: CropDef[]
  /** id → 定义，供 O(1) 查询 */
  byId: ReadonlyMap<CropId, CropDef>
  report: LoadReport
}

/** 三层输入。远程层允许为 null（本期可暂缺）。 */
export interface LoadSources {
  builtin: LayerSource
  remote?: LayerSource | null
  user?: LayerSource | null
}

/* ----------------------------------------------------------------------------
 * schema 校验
 * --------------------------------------------------------------------------*/

/**
 * 校验整份文件的结构。**只查顶层**：条目级的错误由 `sanitizeCrops` 逐条丢弃，
 * 因为一条坏数据不该让整层消失（那会让玩家改坏一个字段就丢掉 12 种作物）。
 */
export function validateFile(data: unknown): { ok: true; file: CropDataFile } | { ok: false; error: string } {
  if (!data || typeof data !== 'object') return { ok: false, error: '不是对象（JSON 解析出来的顶层必须是对象）' }
  const d = data as Partial<CropDataFile>
  if (typeof d.schemaVersion !== 'number') return { ok: false, error: 'schemaVersion 缺失或不是数字' }
  if (typeof d.dataVersion !== 'string' || d.dataVersion.trim() === '') {
    return { ok: false, error: 'dataVersion 缺失或不是字符串' }
  }
  if (!Array.isArray(d.crops)) return { ok: false, error: 'crops 不是数组' }
  if (d.removed !== undefined && !Array.isArray(d.removed)) return { ok: false, error: 'removed 不是数组' }
  return { ok: true, file: d as CropDataFile }
}

export interface SanitizeResult {
  crops: CropDef[]
  /** 被丢弃的条目及原因，报给用户而不是静默吞掉 */
  dropped: Array<{ id: string; reason: string }>
}

/**
 * 逐条校验。**坏一条丢一条**，不整层作废。
 *
 * 必填矩阵与 `crops.json` 的字段表一致（方案 11.3）：id / name / category /
 * matureDays / harvests / icon / flags / tags。缺任何一个，这条数据在 UI 上就是
 * 「有名字但点不下去」的半残状态，不如直接丢掉并说明。
 */
export function sanitizeCrops(crops: unknown[]): SanitizeResult {
  const out: CropDef[] = []
  const dropped: Array<{ id: string; reason: string }> = []
  const seen = new Set<string>()

  for (const raw of crops) {
    const c = raw as Partial<CropDef>
    const id = typeof c.id === 'string' ? c.id.trim() : ''
    const fail = (reason: string) => dropped.push({ id: id || '(无 id)', reason })

    if (!id) {
      fail('缺 id')
      continue
    }
    if (seen.has(id)) {
      fail('id 重复')
      continue
    }
    if (typeof c.name !== 'string' || c.name.trim() === '') {
      fail('缺 name')
      continue
    }
    if (c.category !== 'crop' && c.category !== 'flower') {
      fail('category 必须是 crop 或 flower')
      continue
    }
    if (!Number.isInteger(c.matureDays) || (c.matureDays as number) <= 0) {
      fail('matureDays 必须是正整数')
      continue
    }
    if (!Number.isInteger(c.harvests) || (c.harvests as number) <= 0) {
      fail('harvests 必须是正整数')
      continue
    }
    if (typeof c.icon !== 'string' || c.icon.trim() === '') {
      fail('缺 icon（加载器按首字降级，但字段不能空）')
      continue
    }
    if (!c.flags || typeof c.flags !== 'object') {
      fail('缺 flags 对象')
      continue
    }
    if (!Array.isArray(c.tags)) {
      fail('tags 必须是数组')
      continue
    }

    seen.add(id)
    out.push({
      id,
      name: c.name,
      category: c.category,
      matureDays: c.matureDays as number,
      harvests: c.harvests as number,
      nativeSystem: c.nativeSystem ?? null,
      icon: c.icon,
      flags: c.flags,
      tags: c.tags,
      ...(c.color !== undefined ? { color: c.color } : {}),
      ...(c.hybrids !== undefined ? { hybrids: c.hybrids } : {}),
    })
  }

  return { crops: out, dropped }
}

/* ----------------------------------------------------------------------------
 * 合并
 * --------------------------------------------------------------------------*/

/**
 * 单条作物合并。**顶层字段逐个覆盖，`flags` 再深合并一层**。
 *
 * 为什么 flags 要深合并：玩家只想给甜瓜加 `noWither: true`，如果整块替换，
 * 内置的 `noFertilize` 就丢了，而玩家根本不知道有这个字段。
 * `tags` / `hybrids` 是数组，整体替换——数组合并（取并集）会让玩家无法删标签。
 */
export function mergeCrop(base: CropDef, patch: Partial<CropDef>): CropDef {
  const merged: CropDef = {
    ...base,
    ...patch,
    flags: { ...base.flags, ...(patch.flags ?? {}) },
  }
  /* id 永远以 base 为准：patch 的 id 已经用于配对，不该再改写结果 */
  merged.id = base.id
  return merged
}

function versionParts(v: string): number[] {
  return v
    .split(/[.\-+]/)
    .map((s) => Number.parseInt(s, 10))
    .map((n) => (Number.isFinite(n) ? n : 0))
}

/** 版本比较：a < b 返回 -1。非数字段按 0 处理，不抛错（数据是人手写的）。 */
export function compareVersion(a: string, b: string): number {
  const pa = versionParts(a)
  const pb = versionParts(b)
  const n = Math.max(pa.length, pb.length)
  for (let i = 0; i < n; i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/**
 * 三层合并主函数。
 *
 * 顺序固定「内置 → 远程 → 用户」，后者覆盖前者。**每一层失败都只丢该层**，
 * 并把它自己的错误写进报告——玩家看到「用户数据第 12 行少个逗号，已忽略这层，
 * 其余 12 条正常」，比看到「加载失败」有用得多。
 */
export function loadCropData(sources: LoadSources): LoadResult {
  const order: Array<{ layer: CropLayer; src: LayerSource | null | undefined }> = [
    { layer: 'builtin', src: sources.builtin },
    { layer: 'remote', src: sources.remote ?? null },
    { layer: 'user', src: sources.user ?? null },
  ]

  const layers: LayerReport[] = []
  const warnings: string[] = []
  const merged = new Map<CropId, CropDef>()
  const removed = new Set<CropId>()
  const added: CropId[] = []
  const overridden = new Set<CropId>()

  let builtinIds: Set<string> | null = null
  let builtinVersion = ''
  let staleCopy = false
  let schemaVersion = 1
  let dataVersion = ''

  for (const { layer, src } of order) {
    if (!src) {
      if (layer === 'builtin') break
      continue
    }

    const check = validateFile(src.data)
    if (!check.ok) {
      layers.push({ layer, label: src.label, ok: false, count: 0, applied: 0, error: check.error })
      /* 内置层失败就没有地基了，直接返回空结果 */
      if (layer === 'builtin') {
        return emptyResult(layers, `内置数据无法加载：${check.error}`)
      }
      warnings.push(`${src.label}：${check.error}，已忽略该层`)
      continue
    }

    const file = check.file
    const { crops, dropped } = sanitizeCrops(file.crops)
    for (const d of dropped) warnings.push(`${src.label}：丢弃条目 ${d.id}（${d.reason}）`)

    let applied = 0
    for (const crop of crops) {
      const existing = merged.get(crop.id)
      if (existing) {
        merged.set(crop.id, mergeCrop(existing, crop))
        if (layer !== 'builtin') overridden.add(crop.id)
      } else {
        merged.set(crop.id, crop)
        if (layer !== 'builtin' && layer === 'user') added.push(crop.id)
        else if (layer === 'remote') added.push(crop.id)
      }
      applied++
    }

    /* 墓碑：只在这里删。缺席不算删除 */
    if (file.removed && file.removed.length > 0 && layer !== 'builtin') {
      for (const id of file.removed) {
        if (merged.delete(id)) removed.add(id)
      }
    }

    layers.push({ layer, label: src.label, ok: true, count: crops.length, applied })

    if (layer === 'builtin') {
      builtinIds = new Set(crops.map((c) => c.id))
      builtinVersion = file.dataVersion
      schemaVersion = file.schemaVersion
      dataVersion = file.dataVersion
    } else {
      if (compareVersion(file.dataVersion, dataVersion) > 0) dataVersion = file.dataVersion
      /* 整份旧副本检测：版本更低 + 覆盖了内置全部 id */
      if (builtinIds && compareVersion(file.dataVersion, builtinVersion) < 0 && coversAll(file, builtinIds)) {
        staleCopy = true
        warnings.push(
          `${src.label}：这是一份 ${file.dataVersion} 的完整副本（内置已是 ${builtinVersion}），` +
            '它会按 id 一条条盖掉现有数据。新增作物仍会出现，但被你这份副本里同名 id 的旧值覆盖',
        )
      }
    }
  }

  const crops = [...merged.values()]
  return {
    schemaVersion,
    dataVersion,
    crops,
    byId: merged,
    report: {
      layers,
      added,
      overridden: [...overridden],
      removed: [...removed],
      staleCopy,
      warnings,
    },
  }
}

function coversAll(file: CropDataFile, ids: Set<string>): boolean {
  const have = new Set(file.crops.map((c) => c?.id).filter((x): x is string => typeof x === 'string'))
  for (const id of ids) if (!have.has(id)) return false
  return true
}

function emptyResult(layers: LayerReport[], error: string): LoadResult {
  return {
    schemaVersion: 1,
    dataVersion: '',
    crops: [],
    byId: new Map(),
    report: { layers, added: [], overridden: [], removed: [], staleCopy: false, warnings: [error] },
  }
}

/**
 * 按品类取调色板条目。**代码里不写任何具体作物名**，全部由数据决定（M2-2）。
 */
export function paletteOf(result: LoadResult, category: 'crop' | 'flower'): CropDef[] {
  return result.crops.filter((c) => c.category === category)
}
