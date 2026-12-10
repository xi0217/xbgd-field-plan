/* ----------------------------------------------------------------------------
 * cropOverrides.test.ts — 外置作物数据落地
 *
 * 验收口径：玩家在自己那份 crops.json 里加 / 改 / 删一条，重新载入后界面数据
 * 立刻跟着变，且内置作物不因为「用户文件里没写」而消失（方案 11.5）。
 * --------------------------------------------------------------------------*/

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildCropLoad, useCanvas } from '../src/state/canvasStore'
import { loadCropOverrides, revealCropData } from '../src/state/docIO'
import type { CropFilesResult, CropLayerDto } from '../src/env'
import type { CropDataFile } from '../src/core/types'

const builtin = JSON.parse(readFileSync(resolve('data/crops.json'), 'utf8')) as CropDataFile
const BUILTIN_COUNT = builtin.crops.length

function layer(data: unknown, label = '用户目录 crops.json'): CropLayerDto {
  return { label, path: 'C:/fake/crops.json', data }
}

function files(app: CropLayerDto | null, user: CropLayerDto | null, created = false): CropFilesResult {
  return { ok: true, app, user, created, userPath: 'C:/fake/crops.json' }
}

/** 故意允许塞坏条目，用来测「坏一条丢一条」；运行时按 CropDataFile 交给加载器 */
function userFile(crops: unknown[], removed: string[] = []): CropDataFile {
  return { schemaVersion: 1, dataVersion: '2026-12-10.2', crops, removed } as unknown as CropDataFile
}

function newCrop(id = 'lettuce', name = '生菜') {
  return {
    id,
    name,
    category: 'crop',
    matureDays: 1,
    harvests: 1,
    nativeSystem: null,
    icon: `${id}.png`,
    flags: {},
    tags: [],
  }
}

function stubCrops(open: () => Promise<CropFilesResult>, reveal = async () => ({ ok: true })) {
  vi.stubGlobal('window', { api: { crops: { open, reveal } } })
}

beforeEach(() => {
  useCanvas.setState({ crops: buildCropLoad(), paintCrop: 'tomato' })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('buildCropLoad：内置永远是地基', () => {
  it('无外置层时就是内置那份，没有任何覆盖记录', () => {
    const r = buildCropLoad()
    expect(r.crops).toHaveLength(BUILTIN_COUNT)
    expect(r.report.added).toEqual([])
    expect(r.report.overridden).toEqual([])
  })

  it('程序目录那份与内置一字不差时跳过，不刷出一堆假覆盖', () => {
    const r = buildCropLoad({ label: '程序目录 crops.json', data: builtin })
    expect(r.crops).toHaveLength(BUILTIN_COUNT)
    expect(r.report.overridden).toEqual([])
    expect(r.report.layers.some((l) => l.layer === 'remote' && l.ok)).toBe(false)
  })

  it('程序目录确实被改过时按 id 覆盖', () => {
    const patched = { ...builtin, crops: builtin.crops.map((c) => (c.id === 'tomato' ? { ...c, name: '西红柿' } : c)) }
    const r = buildCropLoad({ label: '程序目录 crops.json', data: patched })
    expect(r.byId.get('tomato')?.name).toBe('西红柿')
    expect(r.report.overridden).toContain('tomato')
  })

  it('用户层只写一条也能新增，内置作物一条不少', () => {
    const r = buildCropLoad(null, { label: '用户目录', data: userFile([newCrop()]) })
    expect(r.crops).toHaveLength(BUILTIN_COUNT + 1)
    expect(r.byId.get('lettuce')?.name).toBe('生菜')
    expect(r.byId.has('tomato')).toBe(true)
    expect(r.report.added).toEqual(['lettuce'])
  })

  it('删内置作物只认 removed 墓碑', () => {
    const r = buildCropLoad(null, { label: '用户目录', data: userFile([], ['tomato']) })
    expect(r.crops).toHaveLength(BUILTIN_COUNT - 1)
    expect(r.byId.has('tomato')).toBe(false)
    expect(r.report.removed).toEqual(['tomato'])
  })

  it('用户层覆盖内置条目时，flags 深合并不丢内置开关', () => {
    const r = buildCropLoad(null, {
      label: '用户目录',
      data: userFile([{ id: 'tomato', name: '番茄（改名）', category: 'crop', matureDays: 2, harvests: 3, icon: 'tomato.png', flags: {}, tags: [] }]),
    })
    expect(r.byId.get('tomato')?.name).toBe('番茄（改名）')
    expect(r.byId.get('tomato')?.flags).toMatchObject(builtin.crops.find((c) => c.id === 'tomato')!.flags)
  })

  it('优先级：用户层盖过程序目录层', () => {
    const app = { ...builtin, crops: builtin.crops.map((c) => (c.id === 'tomato' ? { ...c, name: 'A' } : c)) }
    const r = buildCropLoad(
      { label: '程序目录', data: app },
      { label: '用户目录', data: userFile([{ ...newCrop('tomato', 'B') }]) },
    )
    expect(r.byId.get('tomato')?.name).toBe('B')
  })
})

describe('loadCropOverrides：改完 json 重新载入即生效', () => {
  it('用户文件新增一条 → store.crops 立刻多一种', async () => {
    stubCrops(async () => files(null, layer(userFile([newCrop()]))))
    const r = await loadCropOverrides({ quiet: true })
    expect(r.ok).toBe(true)
    expect(r.message).toContain('新增 1 种')
    expect(useCanvas.getState().crops.byId.get('lettuce')?.name).toBe('生菜')
    expect(useCanvas.getState().crops.crops).toHaveLength(BUILTIN_COUNT + 1)
  })

  it('用户层删掉当前画笔品种 → 画笔自动回退到可用作物', async () => {
    useCanvas.setState({ paintCrop: 'tomato' })
    stubCrops(async () => files(null, layer(userFile([], ['tomato']))))
    await loadCropOverrides({ quiet: true })
    expect(useCanvas.getState().crops.byId.has(useCanvas.getState().paintCrop)).toBe(true)
    expect(useCanvas.getState().paintCrop).not.toBe('tomato')
  })

  it('某一层 JSON 坏了 → 跳过该层、内置数据照常，提示说明原因', async () => {
    stubCrops(async () =>
      files(null, { label: '用户目录 crops.json', path: 'C:/fake/crops.json', data: null, error: 'JSON 解析失败：Unexpected token' }),
    )
    const r = await loadCropOverrides({ quiet: true })
    expect(r.message).toContain('已用内置数据继续')
    expect(r.message).toContain('JSON 解析失败')
    expect(useCanvas.getState().crops.crops).toHaveLength(BUILTIN_COUNT)
  })

  it('条目缺字段被丢弃 → 给出警告，不让玩家以为改了没生效', async () => {
    stubCrops(async () => files(null, layer(userFile([{ id: 'bad', name: '坏条目' }]))))
    const r = await loadCropOverrides({ quiet: true })
    expect(r.message).toContain('作物数据提示')
    expect(useCanvas.getState().crops.crops).toHaveLength(BUILTIN_COUNT)
  })

  it('首次生成模板时把路径告诉玩家', async () => {
    stubCrops(async () => files(null, layer(userFile([])), true))
    const r = await loadCropOverrides({ quiet: true })
    expect(r.message).toContain('C:/fake/crops.json')
  })

  it('没有 api（浏览器/测试环境）时优雅降级，不抛错', async () => {
    vi.stubGlobal('window', {})
    const r = await loadCropOverrides({ quiet: true })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('不支持')
  })
})

describe('revealCropData：文件菜单入口', () => {
  it('主进程打开成功时返回提示', async () => {
    stubCrops(async () => files(null, null))
    const r = await revealCropData()
    expect(r.ok).toBe(true)
    expect(r.message).toContain('重新载入')
  })

  it('主进程打开失败时把原因带回来', async () => {
    stubCrops(async () => files(null, null), async () => ({ ok: false, reason: '没有关联程序' }))
    const r = await revealCropData()
    expect(r.ok).toBe(false)
    expect(r.message).toContain('没有关联程序')
  })
})
