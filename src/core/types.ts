/* ----------------------------------------------------------------------------
 * types.ts — 全项目唯一的数据模型定义（M2-1）
 *
 * 三条硬约束，改任何一条都会让已存档的方案失效：
 *   1. **没有 Block 实体**。早期原型有「星球区块」这一层，v0.8 已取消（见 G10）。
 *      现在的 Scene 就是一张 cols × rows 的网格，田型只是模板的元数据。
 *   2. `cells` 是**行优先的一维数组**，index = y * cols + x。不存稀疏结构、不存二维数组。
 *   3. 品质直接写在 `cell.quality` 上，**不另设标记表**——评分、果王窗口、手动刷形态
 *      共用同一字段，否则迟早对不上（v0.9 定）。
 *
 * `Project` 的形状属于「不可改五项」之一（另四项：crops.json 字段名、IPC 通道名、
 * userData 目录名、appId）。新增字段只能加**可选**字段，不能改名、不能改嵌套层级。
 * --------------------------------------------------------------------------*/

import type { ProbabilityWeights } from './weights'

/**
 * 品质。`thin` 是瘦小（缺水/虫害），本期不建模但保留枚举——
 * 删掉以后再想加回来会动到存档里的字符串。
 */
export type Quality = 'normal' | 'thin' | 'big' | 'odd' | 'king' | 'rainbow'

/**
 * 作物/花卉标识。
 *
 * **故意用 string 而不是字面量联合**（M2-2）：代码里不允许出现任何具体作物名，
 * 数据全由 `crops.json` 提供。写成 `'rice' | 'wheat' | ...` 就等于把 12 种作物
 * 钉进类型系统，以后加一条要改代码 + 重新编译，违背「加一条 JSON 就能用」的目标。
 */
export type CropId = string

/** 田型。只是模板尺寸与校验提示的元数据，不产生实体。`forest` 本期不进 UI。 */
export type FieldType = 'abundant' | 'odd' | 'king' | 'normal' | 'flower' | 'forest'

/** 界面标识。自动布局只在作物田。 */
export type SceneId = 'crop' | 'flower'

/**
 * 分期开关（M7）：花田 Tab 在花卉功能接入前**灰显、不可选中**。
 *
 * 这是**纯界面开关**，只决定顶部 Tab 能不能点进去：
 *   · 存档结构不变 —— `scenes.flower` 仍是硬结构，照常写入、读取、裁剪、校验；
 *   · 数据层不变 —— `setScene('flower')`、场景隔离、切换不销毁数据、画笔跟随
 *     全部保留，并有单测持续覆盖，M7 不必重写；
 *   · 求解 / 校验 / 评分里的花田分支也不动。
 *
 * M7 接入花卉数据、花卉调色板与杂交判定后，把这里改成 `true` 即可解灰
 * （对应任务清单 M7-4「花田 Tab 解灰」），不需要改组件或存档格式。
 */
export const FLOWER_TAB_ENABLED = false

/** 某个界面当前是否允许玩家选中。UI 唯一口径；数据层不受它约束。 */
export function isSceneSelectable(id: SceneId): boolean {
  return id !== 'flower' || FLOWER_TAB_ENABLED
}

/**
 * 一格地。
 *
 * 与 `placement.ts` 的 `CellLike` 结构兼容（都有 `kind`），所以 `Cell[]` 可以直接
 * 喂给落位层，不需要转换。这不是巧合——落位层只需要知道「有没有作物」。
 */
export type Cell =
  | { kind: 'empty' }
  | { kind: 'pit' }
  | {
      kind: 'planted'
      crop: CropId
      quality: Quality
      /** 是否已成熟。果王判定只认成熟株（`matured: true`） */
      matured: boolean
      /** 花卉二期用：幼苗 / 花苞 / 开花。一期引擎不读，但字段先留好（存档格式不可改） */
      stage?: 'seedling' | 'bud' | 'bloom'
      /** 花卉二期用：花色。焕彩果王要读它，提前留位 */
      color?: string
    }

/** 虚线规划标记。纯展示层，**不参与任何判定**。 */
export interface Zone {
  id: string
  /** 用户自定义名称 */
  label?: string
  x: number
  y: number
  cols: number
  rows: number
  /** 印章盖出来的框带田型，只用于文案 */
  fieldType?: FieldType
  /** 非矩形耕地时 area < cols × rows */
  area?: number
  /** true = 自动布局铺出来的区域（模板落位要避开它，见 placement.genGuard） */
  gen?: boolean
}

/** 一个界面 = 一张网格。两个界面各自独立，切换时不销毁数据。 */
export interface Scene {
  scene: SceneId
  cols: number
  rows: number
  /** 长度必须等于 cols * rows，index = y * cols + x */
  cells: Cell[]
  zones: Zone[]
}

/**
 * 存档根对象。
 * `budget` 全局唯一，只与 `scenes.crop` 的已种格数比较——**花田不占耕地**。
 */
export interface Project {
  budget: number
  scenes: {
    crop: Scene
    flower: Scene
  }
  weights: ProbabilityWeights
}

/* ----------------------------------------------------------------------------
 * 数据定义（来自 crops.json）
 * --------------------------------------------------------------------------*/

/** 条目 flags。字段名属「不可改五项」，改了就与用户目录里的旧副本对不上。 */
export interface CropFlags {
  /** 不产枯株（一日熟作物摘下即清地） */
  noWither?: boolean
  /** 不吃催熟/肥料加成 */
  noFertilize?: boolean
  /** 可堆肥 */
  compostable?: boolean
  /** 可育果王材料 */
  kingMaterial?: boolean
}

/** 一条作物/花卉定义。花卉条目走同一结构，用 `category` 分流（M2-2 / M7-3）。 */
export interface CropDef {
  id: CropId
  name: string
  category: 'crop' | 'flower'
  /** 成熟天数。目前实测只有 1 / 2 两档 */
  matureDays: number
  /** 可收茬数。目前实测只有 1 / 3 两档 */
  harvests: number
  /** 特产星球：hexia(禾夏) / tafa(塔法) / null */
  nativeSystem?: 'hexia' | 'tafa' | null
  /** 图标文件名，缺图时加载器按首字降级 */
  icon: string
  flags: CropFlags
  tags: string[]
  /** 花卉二期：花色与杂交配方。作物条目留空 */
  color?: string
  hybrids?: string[]
}

/** crops.json 顶层结构 */
export interface CropDataFile {
  schemaVersion: number
  /** 数据版本。用于判断某层是不是「整份旧副本」（见 11.5） */
  dataVersion: string
  crops: CropDef[]
  /** 删除墓碑。**只认这个字段删条目**，缺失条目不算删除 */
  removed?: CropId[]
}

/* ----------------------------------------------------------------------------
 * 校验与评分输出
 * --------------------------------------------------------------------------*/

export type ViolationCode =
  | 'king-foreign-crop'
  | 'king-empty-slot'
  | 'king-missing-material'
  | 'channel-pollution'
  | 'budget-exceeded'
  | 'variant-direct-pick'
  | 'unknown-crop'

export interface Violation {
  code: ViolationCode
  /** error = 违反硬规则，必然失效；warn = 只是概率受损或需要人看一眼 */
  level: 'error' | 'warn'
  message: string
  /** 涉及的格索引（行优先），用来在画布上标红 */
  cells: number[]
}

/** 果王候选窗口。2×2，左上角坐标 (x, y)。 */
export interface KingWindow {
  x: number
  y: number
  /** 窗口内丰硕株的格索引 */
  big: number[]
  /** 窗口内奇异株的格索引 */
  odd: number[]
  /**
   * 窗口内**非材料**的格（普通苗），成型时会被一起吸收。
   * 不是错误——推荐的三排布局里每个窗口必然跨到普通带，这就是「普通带收获后补种」的由来。
   * 只用于界面提示「这个窗口会吃掉 N 株普通苗」。
   */
  wasted: number[]
  /** 附近（窗口外 8 格内）普通同类成熟株，即触发源。空数组 = 窗口成立但暂时触发不了 */
  triggers: number[]
  /** 品种，窗口内必须一致 */
  crop: CropId
}

/** 单株的评分估计 */
export interface CellScore {
  pBig: number
  pOdd: number
}

/** 整片田的评分汇总。所有概率都是估算，界面必须带 SCORE_DISCLAIMER。 */
export interface SceneScore {
  /** 已种格数 */
  planted: number
  /** 已种格的平均丰硕估计（0–1） */
  pBigAvg: number
  /** 已种格的平均奇异估计（0–1） */
  pOddAvg: number
  /** 达到一定丰硕/奇异估计的格子数，给「达标率」用 */
  bigReached: number
  oddReached: number
  kingWindows: KingWindow[]
  cells: Array<CellScore | null>
}
