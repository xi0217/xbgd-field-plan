/* ----------------------------------------------------------------------------
 * 网格几何（从原型 `界面原型.html` 的 gridSpec() 原样搬来，值一个都不许改）
 *
 * 原型里格距与内边距是硬编码的，正式版同样先按常量来；等 M3 做缩放/平移时，
 * 这套常量会变成「100% 缩放下的基准」，而不是唯一取值。
 *
 * 纯函数、零依赖：不碰 DOM，不读 window —— 这样 Vitest 直接能测。
 * --------------------------------------------------------------------------*/

/** 单格边长（px） */
export const CELL = 44
/** 格距（含 1px 间隙，视觉上 44 + 4） */
export const PITCH = 48
/** 格内色块内缩（px） */
export const PAD = 2
/** 网格左/右内边距（px） */
export const OX = 10
/** 网格上内边距（px） */
export const OY = 26

/** 画布容器的内边距：原型是 `wrap.clientWidth - 28` */
export const WRAP_PAD = 28
/** 最小可用区（低于此值不再缩小，避免算出 0 或负数） */
export const MIN_W = 320
export const MIN_H = 280
/** 行数下限：画布再小也留 4×4，否则没法操作 */
export const MIN_COLS = 4
export const MIN_ROWS = 4
/** 画布上限：全量渲染 + 存档校验都按这个口径，超过 60×60 既卡又存不下 */
export const MAX_COLS = 60
export const MAX_ROWS = 60

export interface GridSpec {
  cols: number
  rows: number
  /** 参与计算的可用宽高（已扣掉容器内边距） */
  availW: number
  availH: number
  /** 网格 DOM 的实际尺寸（px），给容器用 */
  width: number
  height: number
}

/**
 * 由容器可视区大小反推行列数。
 * @param areaW 画布容器的 clientWidth
 * @param areaH 画布容器的 clientHeight
 */
export function gridSpec(areaW: number, areaH: number): GridSpec {
  const availW = Math.max(MIN_W, areaW - WRAP_PAD)
  const availH = Math.max(MIN_H, areaH - WRAP_PAD)

  const cols = Math.max(MIN_COLS, Math.floor((availW - OX * 2) / PITCH))
  const rows = Math.max(MIN_ROWS, Math.floor((availH - OY - 6) / PITCH))

  return {
    cols,
    rows,
    availW,
    availH,
    width: OX * 2 + cols * PITCH,
    height: OY + rows * PITCH + 6,
  }
}

/**
 * 由行列反算网格 DOM 尺寸。
 * 画布尺寸不再等于窗口尺寸之后（方案 B），inner 的宽高必须由**画布**决定，
 * 由窗口算出来的 spec 只代表「一屏能放多少格」。
 */
export function gridSize(cols: number, rows: number): { width: number; height: number } {
  return { width: OX * 2 + cols * PITCH, height: OY + rows * PITCH + 6 }
}

/** 单格左上角坐标（相对网格原点），给绝对定位用 */
export function cellOrigin(x: number, y: number): { left: number; top: number } {
  return { left: OX + x * PITCH, top: OY + y * PITCH }
}
