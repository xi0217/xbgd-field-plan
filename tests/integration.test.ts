/* ----------------------------------------------------------------------------
 * integration.test.ts — 跨模块接缝（不属于单个 M2 条目，但最容易在这断）
 *
 * 三处接缝：
 *   1. M2 的 `Scene` 能不能直接喂给 M0-7 的落位层（结构兼容，不靠转换函数）
 *   2. `Project` 能不能纯 JSON 往返（存档格式必须是纯数据，不能有 Map/Set/类实例）
 *   3. 真实 crops.json 的每一条都能种下去并算分（不是只测「测试瓜」一条）
 * --------------------------------------------------------------------------*/

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { genGuard, findFreeRect, placeTemplate } from '../src/core/placement'
import { loadCropData } from '../src/core/cropsLoader'
import { scoreScene } from '../src/core/score'
import { FLOWER_TAB_ENABLED, isSceneSelectable, type CropDataFile, type Project } from '../src/core/types'
import { DEFAULT_WEIGHTS } from '../src/core/weights'
import { emptyScene, plantAt } from './helpers'

const real = JSON.parse(readFileSync(resolve('data/crops.json'), 'utf8')) as CropDataFile
const loaded = loadCropData({ builtin: { label: 'data/crops.json', data: real } })

describe('接缝 1：Scene 直接喂给落位层', () => {
  it('不需要转换函数——Cell 的 kind 字段就是落位层需要的那一点信息', () => {
    const s = emptyScene(12, 8)
    expect(findFreeRect(s, 3, 3)).toEqual({ x: 0, y: 0 })
  })

  it('已种的格子会挡住模板；坑位不挡（挖好的坑可以直接种）', () => {
    const s = emptyScene(6, 4)
    s.cells[0] = { kind: 'pit' }
    expect(findFreeRect(s, 2, 2)).toEqual({ x: 0, y: 0 })

    plantAt(s, 0, 0, 'tomato')
    expect(findFreeRect(s, 2, 2)).toEqual({ x: 1, y: 0 })
  })

  it('自动布局区（gen 标记）外扩 1 格进禁区，模板自动让位', () => {
    const s = emptyScene(12, 8)
    s.zones = [{ id: 'auto', x: 0, y: 0, cols: 4, rows: 4, gen: true }]
    /* 外扩框本来是 6×6，但左边和上边扩到画布外被裁掉，实际 5×5 = 25 格 */
    expect(genGuard(s).size).toBe(25)
    const r = placeTemplate(s, 'abundant')
    expect(r).toMatchObject({ ok: true, x: 5, y: 0, clearOfGen: true })
  })
})

describe('接缝 2：Project 必须能纯 JSON 往返', () => {
  function mkProject(): Project {
    const crop = emptyScene(6, 4)
    for (let x = 0; x < 4; x++) plantAt(crop, x, 1, 'tomato', x % 2 === 0 ? 'big' : 'odd')
    return {
      budget: 90,
      scenes: { crop, flower: emptyScene(6, 4, 'flower') },
      weights: DEFAULT_WEIGHTS,
    }
  }

  it('序列化再解析后评分完全一致——存档里不能有 Map / Set / 类实例', () => {
    const p = mkProject()
    const before = scoreScene(p.scenes.crop)
    const round = JSON.parse(JSON.stringify(p)) as Project
    const after = scoreScene(round.scenes.crop)
    expect(after.planted).toBe(before.planted)
    expect(after.pBigAvg).toBe(before.pBigAvg)
    expect(after.kingWindows.length).toBe(before.kingWindows.length)
  })

  it('两个 scene key 都在（花田暂时是空网格也得存）——分期新增界面不改存档结构', () => {
    const p = JSON.parse(JSON.stringify(mkProject())) as Project
    expect(p.scenes.crop.scene).toBe('crop')
    expect(p.scenes.flower.scene).toBe('flower')
    expect(p.scenes.flower.cells).toHaveLength(24)
  })

  /* 花田 Tab 灰显是**界面层**的事：开关关着，数据和切换逻辑一条都不能少。
     否则 M7 解灰时就变成「改存档结构」而不是「填内容」了。 */
  it('M7 前花田界面不可选中，作物田始终可选', () => {
    expect(FLOWER_TAB_ENABLED).toBe(false)
    expect(isSceneSelectable('crop')).toBe(true)
    expect(isSceneSelectable('flower')).toBe(false)
  })

  it('界面开关不影响花田场景数据：flower 仍是完整空网格', () => {
    const p = JSON.parse(JSON.stringify(mkProject())) as Project
    expect(isSceneSelectable('flower')).toBe(false)
    expect(p.scenes.flower.scene).toBe('flower')
    expect(p.scenes.flower.cells).toHaveLength(24)
  })
})

describe('接缝 3：真实数据的每一条都能种、能算分', () => {
  it('12 种作物 + 测试瓜逐个种进 3×3 中心，评分都是有限数', () => {
    for (const c of loaded.crops) {
      const s = emptyScene(3, 3)
      for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) plantAt(s, x, y, c.id)
      const r = scoreScene(s)
      expect(r.planted, `${c.id} 种不进去`).toBe(9)
      expect(Number.isFinite(r.pBigAvg), `${c.id} 分数是 NaN`).toBe(true)
      expect(r.cells[4]?.pBig, `${c.id} 中心株丰硕估计不对`).toBeCloseTo(0.4, 10)
    }
  })

  it('一日熟与两日熟的差别不进评分——周期只影响日程，不影响概率', () => {
    const oneDay = loaded.crops.find((c) => c.matureDays === 1)
    const twoDay = loaded.crops.find((c) => c.matureDays === 2)
    expect(oneDay && twoDay).toBeTruthy()

    const a = emptyScene(3, 3)
    const b = emptyScene(3, 3)
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        plantAt(a, x, y, oneDay!.id)
        plantAt(b, x, y, twoDay!.id)
      }
    }
    expect(scoreScene(a).pBigAvg).toBe(scoreScene(b).pBigAvg)
  })
})
