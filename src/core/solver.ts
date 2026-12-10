/* ----------------------------------------------------------------------------
 * solver.ts — M5 自动布局求解器（纯函数，零 DOM / 零 store 依赖）
 *
 * 移植自原型 v0.14 的 runSolver / kingPlan / buildKingBoard，并在正式工程里补齐
 * 原型没有的两项：M5-6 丰硕求解器（目标函数方向与奇异相反）与 M5-7 目标模式切换。
 *
 * 三条不能破的规矩：
 *   1. **确定性**：mulberry32 由 (n, k, kp, goal) 派生，同样输入必须得到同样棋盘。
 *      换成 Math.random 会让玩家连点两次「生成」得到两个答案，直接摧毁信任。
 *   2. **代码里不出现任何具体作物名**：board 里只有「角色编号」——
 *      0 = 目标作物，1..k = 第 n 种陪种，null = 不种。上层再把角色映射成 CropId。
 *   3. **几何与判定分离**：求解器只负责排布，不读 crops.json、不读 Cell。
 *
 * 口径修正（v0.6，沿用）：奇异门槛是「周围 8 格存在 ≥1 种异类」，不是「≥3 种」。
 * 写成硬门槛会把 55 格逼到 30 株，白扔一半耕地。
 * --------------------------------------------------------------------------*/

/** 三种求解引擎。king 走确定性构造，不走退火（见方案 5.10）。 */
export type EngineKind = 'odd' | 'abundant' | 'king'

/** M5-7 目标模式。三种对应三种变异目标，见 GOAL_MODES 的 proxy 说明。 */
export type GoalMode = 'king' | 'catalog' | 'xp'

/**
 * 果王条带的衔接方式（玩家可在自动布局面板里切）。
 *
 *   separate 独立：每条带独占「普通 / 变异 / 普通」3 行。换行处出现两行连续普通，
 *                  两格都凑不出窗口，等于白占一行；好处是两带补种互不干扰。
 *   compact  紧凑：相邻带复用中间那行普通株，行数从 3×bands 降到 2×bands+1。
 *                  同样耕地能排更多窗口；代价是共享行同时被上下两带的丰/异夹着，
 *                  按规则 4.4 更容易被判成变异株，搬运补种更频繁。
 *
 * 两档只改几何构造，不动 2×2 判定：候选窗口仍是每带 2×(列数−1)，
 * 并行窗口仍是每带 floor(列数/2)。
 */
export type KingLayoutMode = 'separate' | 'compact'

export const KING_LAYOUT_MODES: readonly { id: KingLayoutMode; label: string; hint: string }[] = [
  {
    id: 'separate',
    label: '独立',
    hint: '每条带各有专属普通行，两带补种互不干扰、操作最省心；换行处会有两行连续普通，白占一行格数。',
  },
  {
    id: 'compact',
    label: '紧凑',
    hint: '相邻带复用同一行普通株，同样耕地能排更多果王窗口；但共享行更容易被判成变异株，补种更频繁。',
  },
]

/** 果王布局里一株的形态标记。与 types.ts 的 Quality 同义，这里保持求解器零依赖。 */
export type SolverQuality = 'normal' | 'big' | 'odd'

export interface GoalMeta {
  id: GoalMode
  label: string
  engine: EngineKind
  /** 同类惩罚默认值（%）。king / abundant 不用，保留字段方便配置层统一处理 */
  kp: number
  /** 异类种类软奖励。奇异模式调高，让算法多铺几种陪种 */
  typeWeight: number
  /** 目标株权重倍数。丰硕模式用 crops.json 的真实字段做代理，不是官方价格 */
  targetWeight: number
  /** 这一模式到底在优化什么。**必须能直白地告诉玩家**，不能拿假概率糊弄 */
  proxy: string
}

/**
 * M5-7 目标模式表：三档直接对应三种变异目标，名字就是玩家要种出来的东西。
 *
 * 原先的「刷钱 / 刷经验」两档都走丰硕引擎，一日熟作物下 harvests 与 matureDays
 * 同为 1，最优解完全一样，属于重复功能，已合并为一档「丰硕」。
 * 价格字段早已删除（Q：「关于价格方面的字段删除」），官方也没公布经验值，
 * 所以丰硕只用**可观测的代理指标**：目标株数 × 生长天数（照看次数），
 * 并在 UI 常驻「估算值 · 非官方数据」——宁可少算，也不编一个 38% 的假收益。
 */
export const GOAL_MODES: readonly GoalMeta[] = [
  {
    id: 'king',
    label: '果王',
    engine: 'king',
    kp: 6,
    typeWeight: 40,
    targetWeight: 1,
    proxy: '果王：并行 2×2 果王窗口数最大化。这是结构收益，不是出货概率。',
  },
  {
    id: 'catalog',
    label: '奇异',
    engine: 'odd',
    kp: 6,
    typeWeight: 40,
    targetWeight: 1,
    proxy: '奇异：异类种类越多概率越高（软奖励 40/种），密植 + 零星陪种出不同变异。',
  },
  {
    id: 'xp',
    label: '丰硕',
    engine: 'abundant',
    kp: 0,
    typeWeight: 0,
    targetWeight: 2,
    proxy: '丰硕：全同品种密植，按「目标株数 × 生长天数」代理照看次数。官方未公布概率与经验值，仅作相对比较。',
  },
]

export const GOAL_BY_ID: Record<GoalMode, GoalMeta> = Object.fromEntries(
  GOAL_MODES.map((g) => [g.id, g]),
) as Record<GoalMode, GoalMeta>

/**
 * 目标模式对应的最小占用格数。求解器、store、输入框都读这里，别各自写死。
 *
 * 果王 6 格 = 三排田最小单元（2 列 × 3 行），已经能出 2 个候选窗口；
 * 奇异 / 丰硕走退火，少于 9 格密植与陪种都铺不开，保持 9。
 */
export function minCellsForGoal(goal: GoalMode): number {
  return GOAL_BY_ID[goal]!.engine === 'king' ? 6 : 9
}

export interface SolverConfig {
  /** 本次自动布局占用的耕地格数 */
  n: number
  /** 陪种种类数（1–8）。丰硕/果王引擎不用，但保留以统一签名 */
  k: number
  /** 同类惩罚百分比。只作用于 odd / catalog */
  kp: number
  goal?: GoalMode
  /** 退火步数。默认 60000，测试里可传小值加速 */
  steps?: number
  /** 画布尺寸，king 反推带数要用 */
  cols?: number
  rows?: number
  /** 目标株权重倍数，由上层按目标作物的 harvests / matureDays 传入 */
  targetMultiplier?: number
  /** 果王条带衔接方式。只作用于 king 引擎，默认 separate（旧存档/旧调用结果不变） */
  kingLayout?: KingLayoutMode
}

/** 棋盘里一格。role: 0=目标，1..k=陪种，null=不种（缺角 / 窄带右侧 / 丰硕外圈留空）。 */
export interface LayoutCell {
  role: number | null
  quality?: SolverQuality
}

export interface SolverResult {
  engine: EngineKind
  goal: GoalMode
  W: number
  H: number
  /** 实际耕地格数（矩形 W×H 里前 n 格算耕地，后面是缺角） */
  n: number
  waste: number
  cells: LayoutCell[]
  /** 目标作物株数 */
  targetCount: number
  /** 陪种 / 空格数 */
  mateCells: number
  avgSame: number
  avgTypes: number
  /** 不达标株数：奇异=周围无同类异类；丰硕=周围同类 < 5 */
  bad: number
  /** 条纹基准的目标株数（隔行同种，50% 密植） */
  stripeTarget: number
  /** 点阵 2×2 稀疏解的目标株数，用于 kp 上限判定 */
  dotTarget: number
  /** 果王并行窗口数（互不重叠，一轮最多同时成几个） */
  windows: number
  /** 果王候选窗口数（全部合格 2×2，含重叠位置） */
  candidateWindows: number
  windowAt: Array<{ x: number; y: number }>
  bands: number
  /** 果王实际占用格数 */
  used: number
  /** 果王条带衔接方式；非果王引擎恒为 separate */
  kingLayout: KingLayoutMode
  score: number
  ms: number
}

/* ----------------------------------------------------------------------------
 * 基础件：确定性随机 / 矩形近似 / 邻域 / popcount
 * --------------------------------------------------------------------------*/

/** mulberry32：同样的种子必定得到同样的序列。原型原样搬，别换成 Math.random。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 在 n 格里挑一个浪费格少、接近正方、优先横放的矩形。58 格 → 10×6 缺 2 格。 */
export function pickSize(n: number): { w: number; h: number; waste: number } {
  let best: { w: number; h: number; waste: number; cost: number } | null = null
  for (let w = 2; w <= n; w++) {
    const h = Math.ceil(n / w)
    const waste = w * h - n
    const ratio = Math.max(w, h) / Math.min(w, h)
    const cost = waste * 7 + (ratio - 1) * 1.6 + (w < h ? 0.6 : 0)
    if (!best || cost < best.cost) best = { w, h, waste, cost }
  }
  return { w: best?.w ?? n, h: best?.h ?? 1, waste: best?.waste ?? 0 }
}

/** 八邻域（含斜向），越界与缺角格都不参与统计。 */
export function buildNeighbours(W: number, H: number, n: number): number[][] {
  const NB: number[][] = new Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const x = i % W
    const y = Math.floor(i / W)
    const a: number[] = []
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const j = ny * W + nx
        if (j >= n) continue
        a.push(j)
      }
    }
    NB[i] = a
  }
  return NB
}

/** 位掩码里有多少种异类（PC[mask]）。原型用 Uint8Array(256) 查表，这里保留。 */
const PC = new Uint8Array(256)
for (let i = 1; i < 256; i++) PC[i] = PC[i >> 1]! + (i & 1)

const TYPE_W = 40
const KING_GAP = 1

/* ----------------------------------------------------------------------------
 * 退火：目标函数参数化，让奇异与丰硕共用同一套增量评估
 * --------------------------------------------------------------------------*/

type SeedMode = 'lattice' | 'stripe' | 'dot' | 'full'

function seedBoard(mode: SeedMode, W: number, H: number, n: number, k: number): Int8Array {
  const b = new Int8Array(W * H).fill(-1)
  for (let i = 0; i < n; i++) {
    const x = i % W
    const y = Math.floor(i / W)
    if (mode === 'full') {
      b[i] = 0
    } else if (mode === 'dot') {
      const xo = x % 2
      const yo = y % 2
      if (xo === 0 && yo === 0) b[i] = 0
      else b[i] = 1 + (((xo + 2 * yo - 1) % k) + k) % k
    } else if (mode === 'lattice') {
      /* 每 3 行 3 列放一个陪种：一个陪种覆盖周围 8 格，其余 8/9 密植目标 */
      const on = x % 3 === 0 && y % 3 === 0
      b[i] = on ? 1 + ((Math.floor(x / 3) + Math.floor(y / 3)) % k) : 0
    } else {
      /* stripe：目标整行，陪种行错位一个周期，四角留陪种 */
      if (y % 2 === 0) {
        const corner = (y === 0 || y === H - 1) && (x === 0 || x === W - 1)
        b[i] = corner ? 1 + ((x === 0 ? 0 : 1) % k) : 0
      } else {
        b[i] = 1 + ((x + ((y >> 1) % 2)) % k)
      }
    }
  }
  return b
}

interface Objective {
  /** 每株目标作物的得分 */
  target: number
  /** 每株不达标的罚分（正数） */
  penalty: number
  /** 同类邻居总数的系数。奇极为负（惩罚），丰硕为正（奖励） */
  same: number
  /** 异类种类总数的系数 */
  type: number
  /** 这一株算不算不达标。mask=异类种类位掩码，same=同类邻居数 */
  badOf: (mask: number, same: number) => boolean
}

interface AnnealOut {
  board: Int8Array
  score: number
  T: number
  bad: number
  sameSum: number
  typeSum: number
}

/**
 * 增量模拟退火。改动一格时只重算它和周围 8 格里的目标株（最多 9 株 × 8 邻 = 72 次读），
 * 全量评估要 n × 8，差 6 倍——这是 55 格能在 100ms 内跑完的原因。
 */
function anneal(
  board: Int8Array,
  W: number,
  H: number,
  n: number,
  NB: number[][],
  k: number,
  obj: Objective,
  steps: number,
  rnd: () => number,
): AnnealOut {
  const N = W * H
  const isT = new Uint8Array(N)
  const mk = new Uint8Array(N)
  const sm = new Uint8Array(N)

  const evalAt = (j: number): void => {
    if (board[j] !== 0) {
      isT[j] = 0
      mk[j] = 0
      sm[j] = 0
      return
    }
    let m = 0
    let s = 0
    for (const q of NB[j]!) {
      const v = board[q]!
      if (v === 0) s++
      else if (v > 0) m |= 1 << (v - 1)
    }
    isT[j] = 1
    mk[j] = m
    sm[j] = s
  }

  let T = 0
  let bad = 0
  let sameSum = 0
  let typeSum = 0
  for (let i = 0; i < n; i++) {
    evalAt(i)
    if (isT[i]) {
      T++
      if (obj.badOf(mk[i]!, sm[i]!)) bad++
      sameSum += sm[i]!
      typeSum += PC[mk[i]!]!
    }
  }
  let cur = T * obj.target - bad * obj.penalty + sameSum * obj.same + typeSum * obj.type
  let bestScore = cur
  let bestBoard = board.slice()

  const aff: number[] = []
  const prev: number[] = []
  for (let s = 0; s < steps; s++) {
    const temp = 500 * (1 - s / steps) + 0.8
    const i = (rnd() * n) | 0
    const nv = (rnd() * (k + 1)) | 0
    const old = board[i]!
    if (nv === old) continue

    aff.length = 0
    aff.push(i)
    for (const j of NB[i]!) if (board[j] === 0) aff.push(j)

    let dT = 0
    let dB = 0
    let dS = 0
    let dY = 0
    prev.length = 0
    for (const j of aff) {
      prev.push(isT[j]!, mk[j]!, sm[j]!)
      if (isT[j]!) {
        dT--
        if (obj.badOf(mk[j]!, sm[j]!)) dB--
        dS -= sm[j]!
        dY -= PC[mk[j]!]!
      }
    }

    board[i] = nv
    for (const j of aff) {
      evalAt(j)
      if (isT[j]!) {
        dT++
        if (obj.badOf(mk[j]!, sm[j]!)) dB++
        dS += sm[j]!
        dY += PC[mk[j]!]!
      }
    }

    const d = dT * obj.target - dB * obj.penalty + dS * obj.same + dY * obj.type
    if (d >= 0 || rnd() < Math.exp(d / temp)) {
      T += dT
      bad += dB
      sameSum += dS
      typeSum += dY
      const sc = T * obj.target - bad * obj.penalty + sameSum * obj.same + typeSum * obj.type
      if (sc > bestScore) {
        bestScore = sc
        bestBoard.set(board)
      }
    } else {
      board[i] = old
      for (let q = 0; q < aff.length; q++) {
        const j = aff[q]!
        const o = q * 3
        isT[j] = prev[o]!
        mk[j] = prev[o + 1]!
        sm[j] = prev[o + 2]!
      }
    }
  }
  return { board: bestBoard, score: bestScore, T, bad, sameSum, typeSum }
}

/* ----------------------------------------------------------------------------
 * 奇异 / 丰硕两个退火引擎
 * --------------------------------------------------------------------------*/

function solveAnnealed(cfg: SolverConfig, engine: 'odd' | 'abundant'): SolverResult {
  const t0 = now()
  const goal = cfg.goal ?? (engine === 'odd' ? 'catalog' : 'xp')
  const meta = GOAL_BY_ID[goal]!
  const n = Math.max(9, Math.min(200, Math.floor(cfg.n)))
  /* 丰硕引擎里「陪种槽」被当作空地用，所以最少也要有 1 个非目标值可切换 */
  const k = Math.max(1, Math.min(8, cfg.k))
  const steps = cfg.steps ?? 60000
  const { w: W, h: H, waste } = pickSize(n)
  const NB = buildNeighbours(W, H, n)

  const wSame = (engine === 'odd' ? cfg.kp : 0) * 10
  const obj: Objective =
    engine === 'odd'
      ? {
          target: 1000 * (cfg.targetMultiplier ?? meta.targetWeight),
          penalty: 20000,
          same: -wSame,
          type: meta.typeWeight || TYPE_W,
          badOf: (mask) => mask === 0,
        }
      : {
          /* M5-6：方向与奇异相反——同类越多越好。
             **不设「≥5 同类」硬门槛**：丰硕是概率加成，不是满足条件必出；
             设硬门槛会把边界株判成不达标、逼着退火挖空一整圈，反而降低产量。
             这里只把「同类邻居总数」作为正奖励，最优解自然收敛到全同品种密植。 */
          target: 1000 * (cfg.targetMultiplier ?? meta.targetWeight),
          penalty: 0,
          same: 10,
          type: 0,
          badOf: () => false,
        }

  const seeds: SeedMode[] = engine === 'odd' ? ['lattice', 'stripe', 'dot'] : ['full', 'lattice', 'stripe']
  /* 种子公式与原型逐字一致：改一个常数都会让 55 格基准值飘掉。
     丰硕与奇异的差异靠种子集合与目标函数体现，不靠改随机种子。 */
  const base = (n * 7919 + k * 104729 + Math.round(wSame) * 31) >>> 0
  let best: AnnealOut | null = null
  let idx = 0
  for (const mode of seeds) {
    const seed = seedBoard(mode, W, H, n, k)
    const r = anneal(seed, W, H, n, NB, k, obj, steps, mulberry32(base + idx * 99991 + 7))
    if (!best || r.score > best.score) best = r
    idx++
  }
  /* 从最优解再跑一轮低温精修 */
  if (best) {
    const refine = anneal(best.board.slice(), W, H, n, NB, k, obj, Math.round(steps * 0.66), mulberry32(base + 5351))
    if (refine.score > best.score) best = refine
  }

  const b = best?.board ?? seedBoard('lattice', W, H, n, k)
  const cells: LayoutCell[] = new Array(W * H)
  let T = 0
  let bad = 0
  let sameSum = 0
  let typeSum = 0
  let dotT = 0
  let stripeT = 0
  for (let i = 0; i < W * H; i++) {
    if (i >= n) {
      cells[i] = { role: null }
      continue
    }
    const v = b[i]!
    /* 丰硕引擎：v>=1 的槽位是留空，不种陪种 */
    cells[i] = engine === 'abundant' && v > 0 ? { role: null } : { role: v < 0 ? null : v }
    const x = i % W
    const y = Math.floor(i / W)
    if (x % 2 === 0 && y % 2 === 0) dotT++
    if (y % 2 === 0) {
      const corner = (y === 0 || y === H - 1) && (x === 0 || x === W - 1)
      if (!corner) stripeT++
    }
    if (v !== 0) continue
    let m = 0
    let s = 0
    for (const j of NB[i]!) {
      const q = b[j]!
      if (q === 0) s++
      else if (q > 0) m |= 1 << (q - 1)
    }
    T++
    sameSum += s
    typeSum += PC[m]!
    if (obj.badOf(m, s)) bad++
  }

  return {
    engine,
    goal,
    W,
    H,
    n,
    waste,
    cells,
    targetCount: T,
    mateCells: n - T,
    avgSame: T ? sameSum / T : 0,
    avgTypes: T ? typeSum / T : 0,
    bad,
    stripeTarget: stripeT,
    dotTarget: dotT,
    windows: 0,
    candidateWindows: 0,
    windowAt: [],
    bands: 0,
    /* 奇异每格都种（目标或陪种），占用 = n；丰硕若偶有留空，占用只算真正种下的目标株 */
    used: engine === 'abundant' ? T : n,
    kingLayout: 'separate',
    score: best?.score ?? 0,
    ms: now() - t0,
  }
}

/* ----------------------------------------------------------------------------
 * 果王：确定性三排构造，不用退火
 * --------------------------------------------------------------------------*/

export interface KingPlan {
  /** 条带衔接方式 */
  mode: KingLayoutMode
  K: number
  bands: number
  /** 每带的「双列单元」数。独立档每单元 2 列（上普 / 中丰异交替 / 下普），占 6 格 */
  bandWins: number[]
  /** 每带实际列数。紧凑档全部相等（共享行必须够长） */
  bandCols: number[]
  /** 哪一带额外多 1 列（-1 = 无）。n 不是 6 的倍数且余 ≥3 时用满这 3 格 */
  extraBand: number
  W: number
  perBand: number
  rowsNeed: number
  used: number
  /** 并行窗口（互不重叠），一轮最多同时成几个 */
  windows: number
  /** 候选窗口（全部合格 2×2，含重叠），等于 Σ(列数−1)×2 */
  candidateWindows: number
}

/**
 * 尺寸反推入口。mode 决定条带怎么接：
 *   separate —— 沿用原型口径：N 列占 3N 格，给 2×(N−1) 个候选窗口；
 *                余数 ≥3 时补 1 列，让 15 格排满 5 列、报 8 个候选窗口。
 *                55 格余 1 格不补列，黄金样本（2 带 9 窗口 54 格 @ W=10）保持不变。
 *   compact  —— 相邻带复用普通行，首带 3 行、之后每带 2 行，共 2×bands+1 行；
 *                C 列 × b 带占 C×(2b+1) 格，枚举 C、b 取预算内窗口最多的解。
 */
export function kingPlan(
  n: number,
  cols: number,
  rows: number,
  mode: KingLayoutMode = 'separate',
): KingPlan | null {
  return mode === 'compact' ? kingPlanCompact(n, cols, rows) : kingPlanSeparate(n, cols, rows)
}

function kingPlanSeparate(n: number, cols: number, rows: number): KingPlan | null {
  const gap = KING_GAP
  const perBandMax = Math.max(1, Math.floor(Math.max(2, cols - 2 * gap) / 2))
  for (let K = Math.floor(n / 6); K >= 1; K--) {
    const rem = n - 6 * K
    const extraCols = rem >= 3 ? 1 : 0
    const totalCols = 2 * K + extraCols
    const bands = Math.ceil(totalCols / (2 * perBandMax))
    if (bands * 3 + 2 * gap > rows) continue
    const base = Math.floor(K / bands)
    const extra = K % bands
    const bandWins: number[] = []
    const bandCols: number[] = []
    /* 多出来的 1 列放第一带；放这里不影响黄金样本的首带列数 */
    const extraBand = extraCols ? 0 : -1
    let used = 0
    let W = 0
    let candidateWindows = 0
    for (let b = 0; b < bands; b++) {
      const w = base + (b < extra ? 1 : 0)
      bandWins.push(w)
      const colsInBand = 2 * w + (b === extraBand ? 1 : 0)
      bandCols.push(colsInBand)
      used += 3 * colsInBand
      W = Math.max(W, colsInBand)
      candidateWindows += (colsInBand - 1) * 2
    }
    if (W + 2 * gap > cols) continue
    if (used > n) continue
    return {
      mode: 'separate', K, bands, bandWins, bandCols, extraBand, W,
      perBand: bandWins[0]!,
      rowsNeed: bands * 3 + 2 * gap,
      used,
      windows: K,
      candidateWindows,
    }
  }
  return null
}

/**
 * 紧凑档：相邻带共享一行普通株，总行数 2×bands+1。
 *
 * 所有带统一列数 C —— 共享行必须够长；若第二带比第一带宽，多出来的列上方没有
 * 普通触发源，2×2 窗口就不成立。枚举 (C, bands)，在 used ≤ n 且装得进画布的组合里
 * 取「候选窗口最多 → 并行最多 → 占格最少」的解。所以同样 55 格预算下会从独立档的
 * 2 带 32 窗口变成 4 带 40 窗口，而不是单纯把 6 行压成 5 行。
 */
function kingPlanCompact(n: number, cols: number, rows: number): KingPlan | null {
  const gap = KING_GAP
  const maxC = cols - 2 * gap
  const maxB = Math.floor((rows - 2 * gap - 1) / 2)
  if (maxC < 2 || maxB < 1) return null
  let best: { C: number; bands: number; used: number; cand: number; par: number } | null = null
  for (let bands = 1; bands <= maxB; bands++) {
    const H = 2 * bands + 1
    for (let C = 2; C <= maxC; C++) {
      const used = C * H
      if (used > n) break
      const cand = bands * 2 * (C - 1)
      const par = bands * Math.floor(C / 2)
      if (
        !best ||
        cand > best.cand ||
        (cand === best.cand &&
          (par > best.par ||
            (par === best.par &&
              (used < best.used || (used === best.used && bands < best.bands)))))
      ) {
        best = { C, bands, used, cand, par }
      }
    }
  }
  if (!best) return null
  const { C, bands, used, cand, par } = best
  const perBand = Math.floor(C / 2)
  return {
    mode: 'compact',
    K: par,
    bands,
    bandWins: Array.from({ length: bands }, () => perBand),
    bandCols: Array.from({ length: bands }, () => C),
    extraBand: -1,
    W: C,
    perBand,
    rowsNeed: 2 * bands + 1 + 2 * gap,
    used,
    windows: par,
    candidateWindows: cand,
  }
}

export interface KingBoard {
  W: number
  H: number
  rows: Array<Array<SolverQuality | null>>
  windows: Array<{ x: number; y: number }>
}

/**
 * 普通带 / 丰·奇交替带 / 普通带。
 *   独立档：带与带紧贴，衔接处两行都是普通，凑不出窗口 —— 这一行就是冗余。
 *   紧凑档：第 b 带直接复用第 b−1 带已 push 的底普通行当顶普通行，因此每带只加 2 行，
 *           总行数 2×bands+1。共享行上下各有一族窗口，候选总数不变、占格更少。
 */
export function buildKingBoard(plan: KingPlan): KingBoard {
  const { bands, W, mode } = plan
  const H = mode === 'compact' ? 2 * bands + 1 : 3 * bands
  const rows: Array<Array<SolverQuality | null>> = []
  const colsOf = (b: number) =>
    mode === 'compact'
      ? plan.bandCols[b]!
      : plan.bandWins[b]! * 2 + (b === plan.extraBand ? 1 : 0)

  const normalRow = (w: number): Array<SolverQuality | null> => {
    const r = new Array<SolverQuality | null>(W).fill(null)
    for (let x = 0; x < w; x++) r[x] = 'normal'
    return r
  }
  const mixedRow = (w: number): Array<SolverQuality | null> => {
    const r = new Array<SolverQuality | null>(W).fill(null)
    for (let x = 0; x < w; x++) r[x] = x % 2 === 0 ? 'big' : 'odd'
    return r
  }

  for (let b = 0; b < bands; b++) {
    const w = colsOf(b)
    if (mode === 'separate' || b === 0) rows.push(normalRow(w))
    rows.push(mixedRow(w))
    rows.push(normalRow(w))
  }
  /* 并行窗口：中行相邻的一对（偶,奇）才成立，每 2 列一个，互不重叠 */
  const windows: Array<{ x: number; y: number }> = []
  for (let b = 0; b < bands; b++) {
    const y = mode === 'compact' ? 2 * b + 1 : b * 3 + 1
    for (let x = 0; x + 1 < colsOf(b); x += 2) windows.push({ x, y })
  }
  return { W, H, rows, windows }
}

function solveKing(cfg: SolverConfig): SolverResult {
  const t0 = now()
  const goal: GoalMode = 'king'
  const mode = cfg.kingLayout ?? 'separate'
  const n = Math.max(minCellsForGoal(goal), Math.min(200, Math.floor(cfg.n)))
  const cols = cfg.cols ?? 20
  const rows = cfg.rows ?? 14
  const plan = kingPlan(n, cols, rows, mode)
  if (!plan) {
    return {
      engine: 'king',
      goal,
      W: 0,
      H: 0,
      n,
      waste: 0,
      cells: [],
      targetCount: 0,
      mateCells: 0,
      avgSame: 0,
      avgTypes: 0,
      bad: 0,
      stripeTarget: 0,
      dotTarget: 0,
      windows: 0,
      candidateWindows: 0,
      windowAt: [],
      bands: 0,
      used: 0,
      kingLayout: mode,
      score: -1,
      ms: now() - t0,
    }
  }
  const board = buildKingBoard(plan)
  const cells: LayoutCell[] = new Array(board.W * board.H)
  let planted = 0
  for (let y = 0; y < board.H; y++) {
    for (let x = 0; x < board.W; x++) {
      const q = board.rows[y]![x]
      cells[y * board.W + x] = q ? { role: 0, quality: q } : { role: null }
      if (q) planted++
    }
  }
  return {
    engine: 'king',
    goal,
    W: board.W,
    H: board.H,
    n: plan.used,
    waste: plan.used - planted,
    cells,
    targetCount: planted,
    mateCells: 0,
    avgSame: 0,
    avgTypes: 0,
    bad: 0,
    stripeTarget: 0,
    dotTarget: 0,
    windows: board.windows.length,
    candidateWindows: plan.candidateWindows,
    windowAt: board.windows,
    bands: plan.bands,
    used: plan.used,
    kingLayout: mode,
    score: board.windows.length * 1000 + plan.candidateWindows,
    ms: now() - t0,
  }
}

/* ----------------------------------------------------------------------------
 * 对外唯一入口
 * --------------------------------------------------------------------------*/

export function solve(cfg: SolverConfig): SolverResult {
  const meta = GOAL_BY_ID[cfg.goal ?? 'catalog']
  if (meta.engine === 'king') return solveKing(cfg)
  return solveAnnealed(cfg, meta.engine)
}

/**
 * kp 的有效上限：扫到「零同类解开始占优」那一档就停，再往右滑是死区。
 * 结果按 n 缓存；只在耕地数变化时重算（UI 层做 300ms 防抖）。
 */
const kpCapCache = new Map<string, number>()
export function kpCapFor(n: number, k: number, steps = 6000): number {
  const key = `${n}:${k}`
  const hit = kpCapCache.get(key)
  if (hit !== undefined) return hit
  let cap = 60
  for (let kp = 10; kp <= 60; kp += 5) {
    const r = solveAnnealed({ n, k, kp, goal: 'catalog', steps }, 'odd')
    if (r.avgSame === 0 && r.targetCount === r.dotTarget) {
      cap = kp
      break
    }
  }
  cap = Math.max(20, Math.min(60, cap))
  kpCapCache.set(key, cap)
  return cap
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}
