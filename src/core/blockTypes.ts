/* ----------------------------------------------------------------------------
 * blockTypes.ts — 田型预设（M2-6）
 *
 * ⚠️ 名字里的 block 是历史包袱，**这里没有 Block 实体**。v0.8 取消「星球区块」后，
 * 这个文件退化成「模板的元数据表」：尺寸 + 硬约束提示文案。它不可拖拽、不参与
 * 坐标计算、不产生任何数据结构——真正落在画布上的是 `Zone`（虚线框）。
 *
 * 为什么还留着这张表：界面上「我要盖一块丰硕田」需要知道默认盖多大、盖完提醒什么。
 * 把这些塞进组件里会让文案和尺寸散落在各处，改一次要翻三个文件。
 *
 * `forest` 只有定义不进 UI（本期不做林地，但类型与文案先写好，免得以后改枚举）。
 * --------------------------------------------------------------------------*/

import { TEMPLATE_SIZES } from './placement'
import type { FieldType } from './types'

export interface FieldTypePreset {
  id: FieldType
  label: string
  /** 盖印章时的默认尺寸。与 `placement.TEMPLATE_SIZES` 同源，不另写一份 */
  defaultSize: { cols: number; rows: number }
  /** 盖完在面板上显示的硬约束（一条一行，不要写成一段话） */
  constraints: string[]
  /** 是否出现在 UI 的田型选择器里 */
  inUi: boolean
}

export const FIELD_PRESETS: Record<FieldType, FieldTypePreset> = {
  abundant: {
    id: 'abundant',
    label: '丰硕田',
    defaultSize: { cols: TEMPLATE_SIZES.abundant.w, rows: TEMPLATE_SIZES.abundant.h },
    constraints: [
      '整片同一品种，3×3 为一个单元',
      '单元之间留隔离带，不能混入异类',
      '周围一圈有异类会拉低丰硕概率',
    ],
    inUi: true,
  },
  odd: {
    id: 'odd',
    label: '奇异田',
    defaultSize: { cols: TEMPLATE_SIZES.odd.w, rows: TEMPLATE_SIZES.odd.h },
    constraints: [
      '至少 1 种异类才成立门槛，种类越多概率越高',
      '交错摆放效率高于行列对齐',
      '可以紧密连植，不必留空',
    ],
    inUi: true,
  },
  king: {
    id: 'king',
    label: '果王田',
    defaultSize: { cols: TEMPLATE_SIZES.king.w, rows: TEMPLATE_SIZES.king.h },
    constraints: [
      '2×2 内丰硕与奇异必须同品种',
      '果王成型会吸收 2×2 内全部作物，需预留空位',
      '不要用速生促根肥（本工具不校验，自行留意）',
    ],
    inUi: true,
  },
  normal: {
    id: 'normal',
    label: '常规田',
    defaultSize: { cols: 3, rows: 3 },
    constraints: ['只种普通苗，用作触发源与缓冲带'],
    inUi: true,
  },
  flower: {
    id: 'flower',
    label: '花田',
    defaultSize: { cols: 3, rows: 3 },
    constraints: ['每株四周留空', '必须有相邻同品种', '遵守每日产出上限'],
    inUi: false,
  },
  forest: {
    id: 'forest',
    label: '林地',
    defaultSize: { cols: 3, rows: 3 },
    constraints: ['树苗间隔 ≥3 格', '四周留 1–2 格'],
    inUi: false,
  },
}

/** UI 里可选的田型（本期：丰硕 / 奇异 / 果王 / 常规） */
export const UI_FIELD_TYPES: FieldType[] = (Object.keys(FIELD_PRESETS) as FieldType[]).filter(
  (id) => FIELD_PRESETS[id].inUi,
)
