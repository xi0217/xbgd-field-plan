/* ----------------------------------------------------------------------------
 * channel.ts — 通道污染校验（M2-12）
 *
 * 规则 5.6 的原理：游戏判定只看周围 8 格，**不看田块边界**。两块田贴在一起，
 * 边界格会被对方污染——丰硕田旁边紧贴着奇异田，边界上的株同时看到「同类」和「异类」，
 * 两边都拿不到最优。
 *
 * 精确判据（不用「间距 ≥N」这种模糊说法）：
 *   两块矩形的最小**切比雪夫距离** = 1 → 互相污染（角对角相接也算）；
 *   = 2 → 只隔一格缓冲，仍建议再拉开。
 *
 * 矩形间的 L∞ 距离有解析解，不需要遍历格子对：
 *   dx = max(0, a.x - (b.x + b.cols - 1), b.x - (a.x + a.cols - 1))
 *   dy 同理，distance = max(dx, dy)
 * 两个轴都分离时，最大轴间隔就是 L∞ 距离——这正是切比雪夫距离的定义。
 * --------------------------------------------------------------------------*/

import type { Zone } from './types'

export interface RectLike {
  x: number
  y: number
  cols: number
  rows: number
}

export type ChannelLevel = 'none' | 'warn' | 'error'

export interface ChannelResult {
  /** 矩形间最小切比雪夫距离。重叠为 0，相邻为 1，中间隔一格为 2 */
  distance: number
  level: ChannelLevel
  message: string
}

/** 两个矩形的最小切比雪夫距离。重叠或相接在内部返回 0–1。 */
export function rectGap(a: RectLike, b: RectLike): number {
  const dx = Math.max(0, a.x - (b.x + b.cols - 1), b.x - (a.x + a.cols - 1))
  const dy = Math.max(0, a.y - (b.y + b.rows - 1), b.y - (a.y + a.rows - 1))
  return Math.max(dx, dy)
}

/**
 * 一对田块的污染判定。
 *
 * @param crossType 两块田型不同（丰硕 vs 奇异这种）。同田型贴紧通常**有益**
 *                  （同类密度更高），所以只在跨类型时判 error，同类型降为 warn 提醒确认品种。
 */
export function checkChannel(a: RectLike, b: RectLike, crossType = true): ChannelResult {
  const distance = rectGap(a, b)

  if (distance >= 3) return { distance, level: 'none', message: '' }

  if (distance <= 1) {
    return crossType
      ? {
          distance,
          level: 'error',
          message: '两块田贴在一起（有格子相邻或对角相接），边界格会互相污染判定——丰硕田边上贴着异类，那片株的同类密度直接掉下来',
        }
      : {
          distance,
          level: 'warn',
          message: '两块同型田紧贴，边界格判定会互相影响。同型通常有益，确认两边品种一致即可',
        }
  }

  return {
    distance,
    level: 'warn',
    message: '两块田只隔一格缓冲，边界仍容易受对方影响；想稳妥就再拉开一格',
  }
}

/**
 * 整块画布上所有田型标记两两检查。
 *
 * 只比 `fieldType` 不同的组合判 error，其余降为 warn——理由见 `checkChannel`。
 * 没有 `fieldType` 的标记（纯占位框）不参与比较：它们不表达「这里要种什么」，
 * 拿去报警只会制造噪音。
 */
export function validateChannels(zones: readonly Zone[]): Array<{
  a: string
  b: string
  result: ChannelResult
}> {
  const typed = zones.filter((z) => z.fieldType !== undefined)
  const out: Array<{ a: string; b: string; result: ChannelResult }> = []

  for (let i = 0; i < typed.length; i++) {
    for (let j = i + 1; j < typed.length; j++) {
      const a = typed[i]
      const b = typed[j]
      if (!a || !b) continue
      const crossType = a.fieldType !== b.fieldType
      const result = checkChannel(a, b, crossType)
      if (result.level !== 'none') out.push({ a: a.id, b: b.id, result })
    }
  }
  return out
}
