/* ----------------------------------------------------------------------------
 * weights.ts — 概率权重初值表（M0-6）
 *
 * 官方**从未公布**任何概率数值。规则文档 15 章把所有概率类数据定为「低可靠性」。
 * 所以这里不是一个「正确答案表」，而是一组**结构性初值**：
 *
 *   1. 3×3 全同类出丰硕 ≈ 40% —— 唯一有来源的锚点（三测经验值，单来源）
 *   2. 其余所有数值**没有任何实测支撑**，只保证三件事：
 *      · 单调（同类/异类越多，概率不降）
 *      · 非零基线（周围一个同类都没有，也有小概率出丰硕——规则 4.1 明说）
 *      · 互斥归一（一株成熟只能变一种品质，pBig + pOdd 不得超过 1）
 *
 * 换句话说：**绝对值不可信，形状可信**。界面上必须带 SCORE_DISCLAIMER，
 * 玩家用「参数校准」输入自己的实测出货率反推 cap，才让这些数真正有意义。
 *
 * 公式（score.ts 实现）：
 *   pBig = bigBase + (bigCap - bigBase) * (sameCount / 8) ** bigGamma
 *   pOdd = oddBase + (oddCap - oddBase) * k / (k + oddHalf)      // k = 异类「种类数」，非个体数
 *
 * 为什么 pOdd 用 k/(k+oddHalf) 而不是线性：规则 4.3 说「1 种就成立门槛，种类越多继续增益，
 * 但没必要为了凑种类把产量压掉」——这正是一条**饱和曲线**的描述，k 从 1 到 3 涨得快，
 * 3 到 8 涨得慢。oddHalf 就是「涨到半程所需的种类数」。
 *
 * 为什么 pBig 用 8 作分母：判定范围固定 8 格，密度天然是 0–1。
 * --------------------------------------------------------------------------*/

/** 数据可靠性分级，与规则文档 15 章一致 */
export type Reliability = 'high' | 'medium' | 'low'

export interface WeightMeta {
  /** 初值 */
  value: number
  /** 可调范围（校准面板用；超出范围视为输入错误，不静默夹取） */
  min: number
  max: number
  label: string
  /** 一句话说明这个参数在做什么 */
  meaning: string
  /** 数据来源，写清「哪来的」 */
  source: string
  reliability: Reliability
  /** 额外警告（没有来源的参数必须写清推测依据） */
  caveat?: string
}

/**
 * 引擎实际使用的纯数值形态。
 * 与 WEIGHT_META 分开的原因：score.ts 不该为了读一个数去解构对象，
 * 面板也不该为了展示说明去翻引擎结构。
 */
export interface ProbabilityWeights {
  bigBase: number
  bigCap: number
  bigGamma: number
  oddBase: number
  oddCap: number
  oddHalf: number
  kingBase: number
}

/**
 * 初值表。**这是 M0-6 的全部产出核心**：每一个数都写明来源与可靠性。
 *
 * 审阅时只看 reliability 一栏就能判断「这条结论能不能拿去劝说玩家」——
 * 全部 low，除了 40% 是「单来源经验值」，其余是「结构性推测」。
 */
export const WEIGHT_META = {
  bigBase: {
    value: 0.02,
    min: 0,
    max: 0.2,
    label: '丰硕基线',
    meaning: '周围 8 格一个同类都没有时，仍出丰硕的概率',
    source: '无实测。依据规则 4.1「即使周围没有同类，也有小概率出丰硕」设一个非零下限',
    reliability: 'low',
    caveat: '「小概率」的具体量级完全未知；设 2% 只是为了让曲线有非零截距，不代表真实值',
  },
  bigCap: {
    value: 0.4,
    min: 0.05,
    max: 1,
    label: '丰硕上限',
    meaning: '周围 8 格全是同类时的丰硕概率，也就是 3×3 九宫格的中心株',
    source: '三测经验值「3×3 布局出大株概率约 40%」，单来源、未经官方确认',
    reliability: 'low',
    caveat: '这是全表唯一的锚点，也是最该被玩家实测替换的一个数',
  },
  bigGamma: {
    value: 1,
    min: 0.3,
    max: 3,
    label: '丰硕曲线指数',
    meaning: '同类密度到概率的曲率。1 = 线性；大于 1 = 中段更保守（少量同类时几乎不涨）',
    source: '无实测。取 1 是最简形式，也是唯一不引入额外假设的选择',
    reliability: 'low',
    caveat: '只影响中段形状，不影响 3×3 锚点（密度 = 1 时任何指数都得 1）',
  },
  oddBase: {
    value: 0.01,
    min: 0,
    max: 0.2,
    label: '奇异基线',
    meaning: '周围 8 格全是同类（0 种异类）时，仍出奇异的概率',
    source: '无实测。依据规则 4.1「即使周围没有异类，也有小概率出奇异」',
    reliability: 'low',
    caveat: '低于丰硕基线是刻意的：纯种田里偶发奇异是例外，不该和偶发丰硕同量级',
  },
  oddCap: {
    value: 0.35,
    min: 0.05,
    max: 1,
    label: '奇异上限',
    meaning: '周围 8 格异类种类数趋于无穷时的奇异概率上限',
    source: '无任何实测锚点。仅由「种类越多越高」+「不应超过丰硕锚点」两条假设设定',
    reliability: 'low',
    caveat: '这个数纯属推测。规则只说了单调性，没说量级；玩家实测前不要拿它做决策',
  },
  oddHalf: {
    value: 3,
    min: 1,
    max: 8,
    label: '奇异半饱和种类数',
    meaning: '异类种类数达到几种时，走完「基线 → 上限」的一半路程',
    source: '规则 4.3「3 种以上、9 种铺满都会继续提高，但没必要为了凑种类把产量压掉」',
    reliability: 'low',
    caveat: '取 3 是按规则的叙述重心落在「3 种」上；取 2 或 4 同样说得通',
  },
  kingBase: {
    value: 0.1,
    min: 0,
    max: 1,
    label: '果王触发概率',
    meaning: '2×2 窗口里丰+异并存、附近又有普通同类成熟时，该株长成梦幻果王的概率',
    source: '无实测。规则 4.4 只说「就有概率吸收四块田的营养」，没给任何数值',
    reliability: 'low',
    caveat: 'M2 阶段不参与任何计算（果王只做「窗口存在性」判定），M4 指标面板才会用到',
  },
} as const satisfies Record<keyof ProbabilityWeights, WeightMeta>

/** 引擎默认权重，直接由初值表取值，避免两处数字各写一份 */
export const DEFAULT_WEIGHTS: ProbabilityWeights = {
  bigBase: WEIGHT_META.bigBase.value,
  bigCap: WEIGHT_META.bigCap.value,
  bigGamma: WEIGHT_META.bigGamma.value,
  oddBase: WEIGHT_META.oddBase.value,
  oddCap: WEIGHT_META.oddCap.value,
  oddHalf: WEIGHT_META.oddHalf.value,
  kingBase: WEIGHT_META.kingBase.value,
}

/* ----------------------------------------------------------------------------
 * 文案定稿（M0-6 的另一半产出）
 *
 * 这三句是界面上会反复出现的固定文案，集中在这里定稿，
 * 不要在组件里各写一遍——以后要改措辞只改一处。
 * --------------------------------------------------------------------------*/

/** 所有概率数字旁边必须出现的短标注 */
export const SCORE_DISCLAIMER = '估算值 · 非官方数据'

/** 悬停/展开时的完整解释 */
export const SCORE_DISCLAIMER_LONG =
  '游戏官方从未公布概率数值。这里的百分比是按公开规则与玩家经验拟合的估算，' +
  '不是游戏内的真实数值，实际出货会有偏差。可以在「参数校准」里用你自己的实测数据修正。'

/**
 * 估算前提（M4-8 面板顶部常驻）。
 * 本期不建模等级、课题、肥料（Q12 / Q13 已定），所以这三条前提必须**显式声明**，
 * 不能静默假设——4 级玩家会看到自己实际拿不到的果王布局，这是已知且已接受的代价。
 */
export const ESTIMATE_PREMISE = '按 Lv.12 满级、果王课题已达成、未施肥估算'

/**
 * 用玩家实测反推单一参数（校准入口的核心算式，M4 做成输入框）。
 *
 * 只反推 cap：基线、曲线形状没有可观测的独立信号，一起解会让方程欠定，
 * 得到「看起来拟合但实际荒谬」的参数组。固定其余参数、只解一个，是唯一诚实的做法。
 *
 * @param observedRate 玩家实测出货率（0–1），如 3×3 全同类里 40 株出了 16 株 → 0.4
 * @param density      该实测布局的平均同类密度（3×3 中心株 = 1；整片连植约 0.5–0.8）
 * @returns 反推出的 bigCap；density 为 0 时无法反推，返回 null
 */
export function calibrateBigCap(observedRate: number, density: number, base = DEFAULT_WEIGHTS): number | null {
  if (!(density > 0) || !(density <= 1)) return null
  const span = density ** base.bigGamma
  if (span <= 0) return null
  return (observedRate - base.bigBase) / span + base.bigBase
}

/** 同上，反推奇异上限。k 为该实测布局里平均的异类种类数。 */
export function calibrateOddCap(observedRate: number, k: number, base = DEFAULT_WEIGHTS): number | null {
  if (!(k > 0)) return null
  const t = k / (k + base.oddHalf)
  if (t <= 0) return null
  return (observedRate - base.oddBase) / t + base.oddBase
}
