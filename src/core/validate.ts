/* ----------------------------------------------------------------------------
 * validate.ts — 布局校验器（M2-11）
 *
 * ⚠️ 本期只实现下面这 5 条。**故意不做的**清单写在文件末尾，谁想加先读一遍，
 *    否则很容易变成一个「半成品校验器」——半成品比没有更糟，因为它让人以为已经查过了。
 *
 *   ① 果王窗口：4 格必须同品种、必须丰+异齐全、不能有空格
 *   ② 丰硕/奇异/普通苗同品种（与 ① 同源，跨品种永不触发）
 *   ③ 通道污染：两块不同类型田的切比雪夫距离 = 1（含角对角）
 *   ④ 总耕地超限（只警告）
 *   ⑤ 变异株被标记「直接采摘」（只提醒，配合 M4-11）
 *
 * 另有两条附加提示：未知作物（M2-5）、果王材料不全。
 *
 * 判定方向很重要：`findKingWindows` 只返回**成立**的窗口，所以「品种不一致」这类
 * 错误永远不会出现在它的输出里。校验器必须自己重扫一遍原始 2×2，不能拿窗口列表
 * 当作问题来源——那样校验器只会永远绿。
 * --------------------------------------------------------------------------*/

import { validateBudget } from './budget'
import { validateChannels } from './channel'
import { cellIndex } from './neighbors'
import type { Cell, CropId, Project, Scene, Violation } from './types'

export interface ValidateOptions {
  /** 已知作物 id 集合（来自 cropsLoader）。不传 = 不做未知作物检查 */
  knownCrops?: ReadonlySet<CropId>
  /** 被标记「直接采摘」的变异株格索引（M4-11 提供）。不传 = 不做该检查 */
  directPickCells?: ReadonlySet<number>
}

/** 单界面校验：只与格子和田型标记有关，不涉及跨界面预算。 */
export function validateScene(scene: Scene, opts: ValidateOptions = {}): Violation[] {
  const out: Violation[] = []
  out.push(...validateKingIntent(scene))
  out.push(...validateUnknownCrops(scene, opts.knownCrops))
  out.push(...validateDirectPick(scene, opts.directPickCells))
  out.push(...validateChannels(scene.zones).map(({ a, b, result }) => ({
    code: 'channel-pollution' as const,
    level: result.level === 'error' ? ('error' as const) : ('warn' as const),
    message: `${result.message}（田 ${a} 与 田 ${b}，间隔 ${result.distance} 格）`,
    cells: [] as number[],
  })))
  return out
}

/** 整个项目校验 = 作物田 + 花田 + 预算 */
export function validateProject(project: Project, opts: ValidateOptions = {}): Violation[] {
  const out: Violation[] = [
    ...validateScene(project.scenes.crop, opts),
    ...validateScene(project.scenes.flower, opts),
  ]
  const budget = validateBudget(project)
  if (budget) out.push(budget)
  return out
}

/* ----------------------------------------------------------------------------
 * 果王意图扫描
 *
 * 「意图」的判定标准：2×2 里至少有一格 matured 的丰硕或奇异。
 * 一旦有，这块 2×2 就说明玩家在育果王，那么它的 4 格必须满足全部条件。
 *
 * 注意不能只看「有丰有异」：只有一个丰硕时玩家同样是抱着果王目的摆的，
 * 只是漏了奇异，这种错最该提示——它看起来「差不多对了」。
 * ------------------------------------------------------------------------*/
function validateKingIntent(scene: Scene): Violation[] {
  const { cols, rows, cells } = scene
  if (cols < 2 || rows < 2) return []

  const out: Violation[] = []

  for (let y = 0; y <= rows - 2; y++) {
    for (let x = 0; x <= cols - 2; x++) {
      const idx = [
        cellIndex(scene, x, y),
        cellIndex(scene, x + 1, y),
        cellIndex(scene, x, y + 1),
        cellIndex(scene, x + 1, y + 1),
      ]
      const group = idx.map((i) => cells[i])
      const planted = group.filter((c): c is Extract<Cell, { kind: 'planted' }> => !!c && c.kind === 'planted')

      const hasBig = planted.some((c) => c.matured && c.quality === 'big')
      const hasOdd = planted.some((c) => c.matured && c.quality === 'odd')
      /* 没有丰也没有异 → 这块 2×2 不是在育果王，跳过 */
      if (!hasBig && !hasOdd) continue

      const where = `${x},${y}`

      if (hasBig !== hasOdd) {
        out.push({
          code: 'king-missing-material',
          level: 'warn',
          message: hasBig
            ? `2×2 窗口 (${where}) 只有丰硕、没有奇异——缺一种材料，永远出不了果王`
            : `2×2 窗口 (${where}) 只有奇异、没有丰硕——缺一种材料，永远出不了果王`,
          cells: idx,
        })
      }

      /* ① 严格同品种 */
      const kinds = new Set(planted.map((c) => c.crop))
      if (kinds.size > 1) {
        out.push({
          code: 'king-foreign-crop',
          level: 'error',
          message: `2×2 窗口 (${where}) 混了两个品种（${[...kinds].join(' / ')}）——果王要求严格同品种，跨品种永不触发`,
          cells: idx,
        })
        /* 品种已经错了，再说空位/普通苗意义不大，跳过后面两条避免一次报一堆 */
        continue
      }

      /* 空格 / 坑位：2×2 不完整 */
      if (planted.length < 4) {
        out.push({
          code: 'king-empty-slot',
          level: 'warn',
          message: `2×2 窗口 (${where}) 只有 ${planted.length}/4 格有作物——果王要吃掉完整的 2×2，空格会让判定落空`,
          cells: idx,
        })
      }

      /* 窗口内的普通苗不报错：三排布局里每个 2×2 必然跨到普通带，这就是「普通带
         收获后补种」的由来。它的代价由 `KingWindow.wasted` 交给界面提示，
         放进 violations 只会让每条正确布局都挂一条黄。 */
    }
  }

  return out
}

function validateUnknownCrops(scene: Scene, known: ReadonlySet<CropId> | undefined): Violation[] {
  if (!known) return []
  const bad = new Set<CropId>()
  const cells: number[] = []
  for (let i = 0; i < scene.cells.length; i++) {
    const c = scene.cells[i]
    if (c && c.kind === 'planted' && !known.has(c.crop)) {
      bad.add(c.crop)
      cells.push(i)
    }
  }
  if (bad.size === 0) return []
  return [
    {
      code: 'unknown-crop',
      level: 'warn',
      message: `数据里没有这些作物：${[...bad].join('、')}（用占位色块显示，评分不参与同类统计）`,
      cells,
    },
  ]
}

function validateDirectPick(scene: Scene, marked: ReadonlySet<number> | undefined): Violation[] {
  if (!marked || marked.size === 0) return []
  const bad: number[] = []
  for (const i of marked) {
    const c = scene.cells[i]
    /* 只有变异株（丰/异）才有「必须铲子搬运」这条规则，普通苗随便摘 */
    if (c && c.kind === 'planted' && (c.quality === 'big' || c.quality === 'odd')) bad.push(i)
  }
  if (bad.length === 0) return []
  return [
    {
      code: 'variant-direct-pick',
      level: 'warn',
      message: `有 ${bad.length} 株丰硕/奇异被标成「直接采摘」——直接摘等于一次性消耗，必须用铲子挖出再移栽`,
      cells: bad,
    },
  ]
}

/* ----------------------------------------------------------------------------
 * ⛔ 本期故意不校验（写在这里，防止开发到一半被规则文档拽回去补半成品）
 *
 *   浇水覆盖范围（规则 5.5-3）：本工具不画水柱，无法判断覆盖。要做得先有水源数据。
 *   区块负荷（5.5-4）：无区块实体，负荷无从定义（v0.8 已取消 Block）。
 *   果王田禁速生促根肥（5.5-5）：Q13 决定不建模肥料档位，退化为纯文案提示。
 *   花田四周留空 / 相邻同种（5.5-7、8）：随 flower.ts 移入 M7。
 *   丰硕田周围不能有异类（5.5-9）：不硬校验——异类占位压低同类密度，pBig 自己就掉了，
 *                                再报一条等于同一件事说两遍。
 *   树木间隔 ≥3 格：本期不做林地。
 *
 * 每条都对应一个「做了会怎样」：半成品校验器会让人以为已经查过了，比没有更危险。
 * ------------------------------------------------------------------------*/
