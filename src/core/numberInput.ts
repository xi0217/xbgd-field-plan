/* ----------------------------------------------------------------------------
 * numberInput.ts — 受控数字输入框的中间态解析
 *
 * 背景：React 受控 input 若把 value 直接绑到 store，且 onChange 里立刻 clamp，
 * 用户输入「15」的第一位「1」会被 Math.max(min, 1) 改成 min（自动布局是 9），
 * 后续输入就全乱了。根因是**中间态被当成最终值写回**。
 *
 * 约定：
 *   · 组件持有本地草稿字符串，输入过程中只更新草稿、显示草稿
 *   · parseDraftInt 判定当前草稿是否已是合法整数：是才提交到 store，
 *     否则返回 null 表示「继续等，别碰 store」
 *   · 失焦时 clampDraftInt 把草稿收敛到 [min,max]，写回 store 并清掉草稿
 *
 * 纯函数、零依赖，便于单测覆盖所有中间态。
 * --------------------------------------------------------------------------*/

/**
 * 解析输入中的草稿。只有「纯整数且落在 [min,max]」才认为是可提交值。
 * 空串、单个前导数字、小数、负数、超范围都返回 null（保持草稿，不动 store）。
 */
export function parseDraftInt(raw: string, min: number, max: number): number | null {
  const s = raw.trim()
  if (!/^\d+$/.test(s)) return null
  const v = Number(s)
  if (!Number.isSafeInteger(v) || v < min || v > max) return null
  return v
}

/**
 * 失焦收敛：把草稿 clamp 到 [min,max]。
 * 空串或非法内容回退到 fallback（通常是 store 里上一个合法值），不擅自造数。
 */
export function clampDraftInt(raw: string, fallback: number, min: number, max: number): number {
  const s = raw.trim()
  if (s === '') return fallback
  const v = Number(s)
  if (!Number.isFinite(v)) return fallback
  return Math.max(min, Math.min(max, Math.floor(v)))
}
