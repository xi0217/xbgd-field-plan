/* ----------------------------------------------------------------------------
 * loader.test.ts — 三层合并（M2-3 / M2-4）
 *
 * 核心验收来自任务清单原文：**内置 15 条 + 用户只改 1 条 → 内置涨到 18 条后，
 * 加载出 18 条且那条改动保留。整份覆盖的实现会只剩 15 条，属不合格。**
 * 这条之所以是硬指标：它决定了「以后游戏更新加了新作物，玩家用不用删自己的配置」。
 * --------------------------------------------------------------------------*/

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  compareVersion,
  loadCropData,
  mergeCrop,
  paletteOf,
  sanitizeCrops,
  validateFile,
} from '../src/core/cropsLoader'
import { scoreScene } from '../src/core/score'
import type { CropDataFile, CropDef } from '../src/core/types'
import { emptyScene, plantAt } from './helpers'

function crop(id: string, extra: Partial<CropDef> = {}): CropDef {
  return {
    id,
    name: id,
    category: 'crop',
    matureDays: 2,
    harvests: 3,
    nativeSystem: null,
    icon: `${id}.png`,
    flags: { compostable: true, kingMaterial: true },
    tags: [],
    ...extra,
  }
}

function file(version: string, crops: CropDef[], removed?: string[]): CropDataFile {
  return { schemaVersion: 1, dataVersion: version, crops, ...(removed ? { removed } : {}) }
}

const builtin15 = file('2026.12.01', Array.from({ length: 15 }, (_, i) => crop(`c${i}`)))

describe('M2-3 三层合并', () => {
  it('内置 15 条 + 用户只改 1 条 → 内置涨到 18 条，加载出 18 条且改动保留', () => {
    /* 用户文件里只有一条：c3 改名 */
    const user = file('2026.12.05', [{ ...crop('c3'), name: '我改的名字' }])
    const builtin18 = file('2026.12.10', Array.from({ length: 18 }, (_, i) => crop(`c${i}`)))

    const r = loadCropData({
      builtin: { label: '内置', data: builtin18 },
      user: { label: '用户目录', data: user },
    })

    expect(r.crops).toHaveLength(18)
    expect(r.byId.get('c3')?.name).toBe('我改的名字')
    /* 新增的 3 条必须在——整份覆盖实现会在这里只剩 15 条 */
    expect(r.byId.has('c15')).toBe(true)
    expect(r.byId.has('c17')).toBe(true)
    expect(r.report.overridden).toContain('c3')
  })

  it('用户的条目「缺席」不等于删除：文件里只有 1 条，其余 14 条照在', () => {
    const user = file('2026.12.05', [crop('c1')])
    const r = loadCropData({ builtin: { label: '内置', data: builtin15 }, user: { label: '用户', data: user } })
    expect(r.crops).toHaveLength(15)
    expect(r.report.removed).toEqual([])
  })

  it('删除只认 removed 墓碑', () => {
    const user = file('2026.12.05', [], ['c4'])
    const r = loadCropData({ builtin: { label: '内置', data: builtin15 }, user: { label: '用户', data: user } })
    expect(r.crops).toHaveLength(14)
    expect(r.byId.has('c4')).toBe(false)
    expect(r.report.removed).toEqual(['c4'])
  })

  it('远程层夹在中间：优先级 用户 > 远程 > 内置', () => {
    const remote = file('2026.12.06', [{ ...crop('c1'), name: '远程版' }])
    const user = file('2026.12.07', [{ ...crop('c1'), name: '用户版' }])
    const r = loadCropData({
      builtin: { label: '内置', data: builtin15 },
      remote: { label: '远程', data: remote },
      user: { label: '用户', data: user },
    })
    expect(r.byId.get('c1')?.name).toBe('用户版')
  })

  it('远程缺省不影响加载（本期远程可暂缺）', () => {
    const r = loadCropData({ builtin: { label: '内置', data: builtin15 }, remote: null })
    expect(r.crops).toHaveLength(15)
    expect(r.report.layers.find((l) => l.layer === 'remote')).toBeUndefined()
  })
})

describe('M2-4 schema 校验与按层回退', () => {
  it('用户层顶层坏掉 → 只丢该层，内置 15 条照常', () => {
    const r = loadCropData({
      builtin: { label: '内置', data: builtin15 },
      user: { label: '用户目录', data: { notAFile: true } as unknown as CropDataFile },
    })
    expect(r.crops).toHaveLength(15)
    const layer = r.report.layers.find((l) => l.layer === 'user')
    expect(layer?.ok).toBe(false)
    expect(layer?.label).toBe('用户目录')
    expect(r.report.warnings.some((w) => w.includes('用户目录'))).toBe(true)
  })

  it('内置层坏掉 → 没有地基，返回空结果并说明原因，不是抛异常', () => {
    const r = loadCropData({ builtin: { label: '内置', data: null as unknown as CropDataFile } })
    expect(r.crops).toEqual([])
    expect(r.report.warnings[0]).toContain('内置数据无法加载')
  })

  it('坏一条丢一条，不整层作废', () => {
    const dirty = file('2026.12.01', [
      crop('ok1'),
      { id: 'no-name', name: '', category: 'crop', matureDays: 2, harvests: 3, icon: 'x', flags: {}, tags: [] } as CropDef,
      crop('ok2'),
      { ...crop('bad-days'), matureDays: 0 },
      { ...crop('dup'), name: 'a' },
      { ...crop('dup'), name: 'b' },
    ])
    const r = loadCropData({ builtin: { label: '内置', data: dirty } })
    expect(r.crops.map((c) => c.id)).toEqual(['ok1', 'ok2', 'dup'])
    expect(r.report.warnings.filter((w) => w.includes('丢弃条目')).length).toBeGreaterThanOrEqual(3)
  })

  it('validateFile 逐项检查顶层字段', () => {
    expect(validateFile(null).ok).toBe(false)
    expect(validateFile({ dataVersion: '1', crops: [] }).ok).toBe(false)
    expect(validateFile({ schemaVersion: 1, crops: [] }).ok).toBe(false)
    expect(validateFile({ schemaVersion: 1, dataVersion: '1', crops: {} }).ok).toBe(false)
    expect(validateFile({ schemaVersion: 1, dataVersion: '1', crops: [] }).ok).toBe(true)
  })

  it('sanitizeCrops：description 之类的多余字段被忽略，不报错', () => {
    const r = sanitizeCrops([{ ...crop('x'), description: '随便写的' }])
    expect(r.crops).toHaveLength(1)
    expect(r.dropped).toEqual([])
  })
})

describe('M2-4 整份旧副本检测', () => {
  it('旧版本 + 覆盖了内置全部 id → 标记 staleCopy 并警告', () => {
    const user = file('2026.11.20', Array.from({ length: 15 }, (_, i) => crop(`c${i}`)))
    const r = loadCropData({ builtin: { label: '内置', data: builtin15 }, user: { label: '用户', data: user } })
    expect(r.report.staleCopy).toBe(true)
    expect(r.report.warnings.some((w) => w.includes('完整副本'))).toBe(true)
  })

  it('旧版本但只含少量条目 → 不是整份副本，不误报', () => {
    const user = file('2026.11.20', [crop('c0')])
    const r = loadCropData({ builtin: { label: '内置', data: builtin15 }, user: { label: '用户', data: user } })
    expect(r.report.staleCopy).toBe(false)
  })

  it('版本比较按数字段，不按字典序（2026.9.1 < 2026.10.1）', () => {
    expect(compareVersion('2026.9.1', '2026.10.1')).toBe(-1)
    expect(compareVersion('2026.12.10', '2026.12.9')).toBe(1)
    expect(compareVersion('2026.12.10', '2026.12.10')).toBe(0)
  })
})

describe('字段级合并', () => {
  it('flags 深合并：用户只加一条，内置的其它 flag 不丢', () => {
    const merged = mergeCrop(crop('x'), { flags: { noWither: true } })
    expect(merged.flags).toEqual({ compostable: true, kingMaterial: true, noWither: true })
  })

  it('tags 整体替换，不取并集——否则玩家删不掉标签', () => {
    const merged = mergeCrop(crop('x', { tags: ['a', 'b'] }), { tags: ['c'] })
    expect(merged.tags).toEqual(['c'])
  })

  it('id 以 base 为准，patch 改不动它', () => {
    expect(mergeCrop(crop('x'), { id: 'y' } as Partial<CropDef>).id).toBe('x')
  })
})

describe('M2-16 硬性验收：真实 crops.json + 虚构作物', () => {
  const raw = readFileSync(resolve('data/crops.json'), 'utf8')
  const real = JSON.parse(raw) as CropDataFile

  it('真实数据能被加载器接受，12 条全部通过 schema', () => {
    const r = loadCropData({ builtin: { label: 'data/crops.json', data: real } })
    expect(r.crops).toHaveLength(12)
    expect(r.report.layers[0]?.ok).toBe(true)
    expect(r.report.warnings).toEqual([])
  })

  it('调色板按 category 分流，代码里不出现具体作物名', () => {
    const r = loadCropData({ builtin: { label: 'data/crops.json', data: real } })
    const palette = paletteOf(r, 'crop')
    expect(palette).toHaveLength(12)
    expect(palette.map((c) => c.id)).not.toContain('test_melon')
    expect(paletteOf(r, 'flower')).toHaveLength(0)
  })

  /* 虚构作物不再放在内置数据里（2026-12-10 产品化时移除）。
     硬性验收改由用户层注入来验证——这正是玩家自己加作物的真实路径：
     内置数据保持 12 条真实作物，玩家在 %APPDATA% 的 crops.json 写一条新作物，
     不改任何代码就能出现在调色板、能放置、能评分。 */
  it('玩家在用户层加的虚构作物不改代码就能放置、能评分', () => {
    const fakeId = 'my_new_crop'
    const user = file(real.dataVersion, [crop(fakeId)])
    const r = loadCropData({
      builtin: { label: 'data/crops.json', data: real },
      user: { label: '用户目录 crops.json', data: user },
    })
    expect(r.crops).toHaveLength(13)
    expect(r.report.added).toContain(fakeId)
    expect(r.byId.get(fakeId)).toBeDefined()

    const s = emptyScene(3, 3)
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) plantAt(s, x, y, fakeId)
    const score = scoreScene(s)
    expect(score.planted).toBe(9)
    expect(score.pBigAvg).toBeGreaterThan(0)
    /* 中心株周围 8 格全是同类 → 丰硕 0.40，与它是不是真作物无关 */
    expect(score.cells[4]?.pBig).toBeCloseTo(0.4, 10)
  })
})
