/* ----------------------------------------------------------------------------
 * ScorePanel.tsx — 右栏：评分、果王窗口、违规、变异株、参数校准（M4）
 *
 * 这个面板承担一件事：**让玩家看完就知道下一步改哪里**。
 * 所以分成五段，每段都可单独行动（点一条违规就定位，点一个窗口就高亮）：
 *
 *   1. 前提与免责 —— 永远在最上面，不能被滚动藏掉
 *   2. 四项指标 + 耕地预算（三级状态）
 *   3. 果王候选窗口（含冲突与「会吃掉几株普通苗」）
 *   4. 体检（违规格，点击定位）
 *   5. 变异株（M4-11）+ 参数校准（M4-7）
 *
 * 所有数字来自 `auditScene` 的同一份快照；这里不自己算概率，
 * 否则面板和 tooltip 迟早给出两个不同的百分比（M4-2 的教训）。
 * --------------------------------------------------------------------------*/

import { useMemo, useState } from 'react'
import { auditScene } from '@core/audit'
import { clampDraftInt, parseDraftInt } from '@core/numberInput'
import { kingWindowIndices } from '@core/king'
import { BUDGET_NEAR_RATIO } from '@core/budget'
import {
  calibrateBigCap,
  calibrateOddCap,
  DEFAULT_WEIGHTS,
  ESTIMATE_PREMISE,
  SCORE_DISCLAIMER,
  SCORE_DISCLAIMER_LONG,
  WEIGHT_META,
  type ProbabilityWeights,
} from '@core/weights'
import { useCanvas } from '@state/canvasStore'
import type { KingWindow, Violation } from '@core/types'

/** 概率统一的小数位。0.1% 的精度够用，再多是假精确 */
const pct = (v: number) => `${(v * 100).toFixed(1)}%`

export function ScorePanel() {
  const project = useCanvas((s) => s.project)
  const sceneId = useCanvas((s) => s.sceneId)
  const scene = useCanvas((s) => s.project.scenes[s.sceneId])
  const cropsData = useCanvas((s) => s.crops)
  const directPick = useCanvas((s) => s.directPick)
  const variantHighlight = useCanvas((s) => s.variantHighlight)

  const focusCells = useCanvas((s) => s.focusCells)
  const setSelectedZone = useCanvas((s) => s.setSelectedZone)
  const toggleVariantHighlight = useCanvas((s) => s.toggleVariantHighlight)
  const simulateDirectPick = useCanvas((s) => s.simulateDirectPick)
  const clearDirectPick = useCanvas((s) => s.clearDirectPick)
  const setBudget = useCanvas((s) => s.setBudget)

  const [calOpen, setCalOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  /* 耕地上限草稿：同 LayoutPanel，避免输到一半被 clamp 改写 */
  const [limitDraft, setLimitDraft] = useState<string | null>(null)

  /* knownCrops 必须是稳定的引用：每次新建 Set 会让 audit 的 useMemo 白算 */
  /* 作物与花卉都算已知：否则在花田界面，每一株都会被报「数据里没有这个品种」 */
  const knownCrops = useMemo(() => new Set(cropsData.byId.keys()), [cropsData])

  const audit = useMemo(
    () =>
      auditScene(project, sceneId, {
        weights: project.weights,
        knownCrops,
        directPickCells: new Set(directPick),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, sceneId, knownCrops, directPick],
  )

  const { score, violations, budget, variants, conflicts, channelIssues } = audit

  /* 冲突窗口涉及的下标，列表里要打标 */
  const conflictIdx = useMemo(() => {
    const set = new Set<number>()
    for (const [a, b] of conflicts) {
      set.add(a)
      set.add(b)
    }
    return set
  }, [conflicts])

  /* 未开垦 = 空格（坑位算已开垦，因为它已经被挖过了） */
  const unopened = useMemo(() => {
    let n = 0
    let pits = 0
    for (const c of scene.cells) {
      if (c.kind === 'empty') n++
      if (c.kind === 'pit') pits++
    }
    return { empty: n, pits }
  }, [scene.cells])

  const errors = violations.filter((v) => v.level === 'error').length
  const warns = violations.length - errors

  return (
    <aside className="flex w-[286px] shrink-0 flex-col border-l border-line bg-panel">
      {/* ---------------- 1. 前提声明：常驻，不折叠 ---------------- */}
      <div className="border-b border-line px-3 py-2">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold">布局体检</span>
          <button
            className="rounded border border-line px-1 py-0.5 text-[10px] text-sub hover:border-line-2 hover:text-ink"
            onClick={() => setHelpOpen(!helpOpen)}
            title="这些数字是怎么来的"
          >
            依据
          </button>
        </div>
        <div className="mt-1 text-[10px] leading-relaxed text-sub-2">
          {ESTIMATE_PREMISE}
          <span className="text-amber">；等级不够或施速生肥时实际结果会更差</span>
        </div>
        {helpOpen && (
          <div className="mt-1.5 rounded border border-line bg-bg/60 p-1.5 text-[10px] leading-relaxed text-sub">
            {SCORE_DISCLAIMER_LONG}
          </div>
        )}
      </div>

      <div className="flex-1 space-y-2 overflow-auto p-2.5">
        {/* ---------------- 2. 四项指标 ---------------- */}
        <div className="rounded-md border border-line bg-bg/40 p-2">
          <div className="flex items-baseline justify-between">
            <span className="text-[10.5px] font-medium text-sub">本界面估算</span>
            <span className="text-[9px] text-sub-2" title={SCORE_DISCLAIMER_LONG}>
              {SCORE_DISCLAIMER}
            </span>
          </div>

          <div className="mt-1.5 grid grid-cols-2 gap-1">
            <Metric label="丰硕率" value={pct(score.pBigAvg)} sub={`${score.bigReached} 格达标`} tone="amber" />
            <Metric label="奇异率" value={pct(score.pOddAvg)} sub={`${score.oddReached} 格达标`} tone="purple" />
            <Metric
              label="果王窗口"
              value={String(score.kingWindows.length)}
              sub={conflicts.length > 0 ? `${conflicts.length} 对冲突` : '无冲突'}
              tone={conflicts.length > 0 ? 'red' : 'gold'}
            />
            <Metric label="未开垦" value={String(unopened.empty)} sub={unopened.pits > 0 ? `${unopened.pits} 坑位` : '格'} tone="sub" />
          </div>

          <div className="mt-1.5 flex items-center justify-between border-t border-line pt-1 text-[10px] text-sub">
            <span>
              已种 <b className="font-medium text-ink">{score.planted}</b> 株
            </span>
            <span>
              同品种最多{' '}
              <b className="font-medium text-ink">{topCropCount(scene.cells)}</b> 株
            </span>
          </div>
          <div className="mt-1 text-[9.5px] leading-relaxed text-sub-2">
            平均值按已种格算；空地与坑位不参与，不会把均值拉低
          </div>
        </div>

        {/* ---------------- 2b. 耕地预算：三级状态，数字来自 budget.ts ---------------- */}
        <div
          className={`rounded-md border p-2 ${
            budget.level === 'over' ? 'border-red bg-red-soft' : budget.level === 'near' ? 'border-amber bg-amber-soft' : 'border-line bg-bg/40'
          }`}
        >
          <div className="flex items-baseline justify-between">
            <span className="text-[10.5px] font-medium text-sub">耕地占用</span>
            <span className="flex items-baseline gap-1">
              <input
                type="text"
                inputMode="numeric"
                value={limitDraft ?? String(budget.limit)}
                onChange={(e) => {
                  const raw = e.target.value
                  setLimitDraft(raw)
                  const parsed = parseDraftInt(raw, 1, 200)
                  if (parsed !== null) setBudget(parsed)
                }}
                onBlur={(e) => {
                  setBudget(clampDraftInt(e.target.value, budget.limit, 1, 200))
                  setLimitDraft(null)
                }}
                title="耕地上限（默认 90，按你的实际情况改）"
                className="w-12 rounded border border-line bg-panel px-1 py-0.5 text-[10px] tabular-nums outline-none focus:border-green-line"
              />
              <span
                className={`text-[11px] font-medium ${
                  budget.level === 'over' ? 'text-red' : budget.level === 'near' ? 'text-amber' : 'text-green'
                }`}
              >
                {budget.planted} / {budget.limit}
              </span>
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
            <div
              className={`h-full rounded-full ${budget.level === 'over' ? 'bg-red' : budget.level === 'near' ? 'bg-amber' : 'bg-green'}`}
              /* ratio 来自 budgetReport，组件不自己做除法 */
              style={{ width: `${Math.min(100, budget.ratio * 100)}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-[9.5px]">
            <span className="text-sub-2">
              {budget.level === 'over'
                ? `超 ${budget.planted - budget.limit} 格`
                : budget.level === 'near'
                  ? `接近上限 · 还剩 ${budget.remaining} 格`
                  : `还剩 ${budget.remaining} 格（${Math.round(budget.ratio * 100)}%）`}
            </span>
            {budget.cultivated !== budget.planted && (
              <span className="text-sub-2">另有 {budget.cultivated - budget.planted} 坑位不计</span>
            )}
          </div>
          {budget.ratio >= BUDGET_NEAR_RATIO && budget.level !== 'over' && (
            <div className="mt-1 text-[9.5px] leading-relaxed text-sub-2">
              上限只是规划约束：超了不会拦你，但游戏里种不下第 {budget.limit + 1} 格
            </div>
          )}
        </div>

        {/* ---------------- 3. 果王候选窗口 ---------------- */}
        {sceneId === 'crop' && (
          <div className="rounded-md border border-line bg-bg/40 p-2">
            <div className="flex items-baseline justify-between">
              <span className="text-[10.5px] font-medium text-sub">果王候选窗口（{score.kingWindows.length}）</span>
              {conflicts.length > 0 && <span className="text-[9.5px] text-red">{conflicts.length} 对抢格子</span>}
            </div>

            {score.kingWindows.length === 0 ? (
              <div className="mt-1 text-[10px] leading-relaxed text-sub-2">
                还没有成形的窗口。一个 2×2 里要同时有<b>成熟的丰硕与奇异</b>、且四格同品种。
              </div>
            ) : (
              <div className="mt-1 space-y-0.5">
                {score.kingWindows.map((w, k) => (
                  <KingRow
                    key={`${w.x}-${w.y}`}
                    w={w}
                    index={k}
                    conflict={conflictIdx.has(k)}
                    nameOf={(id) => cropsData.byId.get(id)?.name ?? id}
                    onFocus={() => focusCells(kingWindowIndices(scene, w))}
                  />
                ))}
                <div className="pt-0.5 text-[9.5px] leading-relaxed text-sub-2">
                  「吃掉 N 株」不是错误：三排布局里每个窗口都会跨到普通带，收完补种即可
                </div>
              </div>
            )}
          </div>
        )}

        {/* ---------------- 4. 体检：违规格 ---------------- */}
        <div className={`rounded-md border p-2 ${errors > 0 ? 'border-red bg-red-soft/60' : 'border-line bg-bg/40'}`}>
          <div className="flex items-baseline justify-between">
            <span className="text-[10.5px] font-medium text-sub">体检</span>
            <span className={`text-[10px] ${errors > 0 ? 'text-red' : warns > 0 ? 'text-amber' : 'text-green'}`}>
              {violations.length === 0 ? '没有发现问题' : `${errors} 必错 · ${warns} 提醒`}
            </span>
          </div>

          {violations.length === 0 ? (
            <div className="mt-1 text-[10px] leading-relaxed text-sub-2">
              按当前规则没有硬冲突。注意这里只查结构性错误，不猜你的产量。
            </div>
          ) : (
            <div className="mt-1 space-y-1">
              {violations.map((v, k) => (
                <ViolationRow
                  key={`${v.code}-${k}`}
                  v={v}
                  onClick={() => {
                    if (v.cells.length > 0) focusCells(v.cells)
                  }}
                />
              ))}
            </div>
          )}

          {channelIssues.length > 0 && (
            <div className="mt-1.5 border-t border-line pt-1">
              <div className="text-[9.5px] text-sub-2">田块通道（点一下选中那块田）</div>
              {channelIssues.map(({ a, b, result }, k) => (
                <button
                  key={`${a.id}-${b.id}-${k}`}
                  className={`mt-0.5 flex w-full items-start gap-1 rounded px-1 py-0.5 text-left text-[10px] hover:bg-line/30 ${
                    result.level === 'error' ? 'text-red' : 'text-amber'
                  }`}
                  onClick={() => setSelectedZone(a.id)}
                  title="点击选中左边的田，便于改名或删除"
                >
                  <span className="shrink-0 font-medium">{result.level === 'error' ? '✕' : '!'}</span>
                  <span className="flex-1 leading-snug">
                    {a.label ?? a.id} ↔ {b.label ?? b.id}：{result.message}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ---------------- 5. 变异株（M4-11） ---------------- */}
        {sceneId === 'crop' && (
          <div className="rounded-md border border-line bg-bg/40 p-2">
            <div className="flex items-baseline justify-between">
              <span className="text-[10.5px] font-medium text-sub">变异株搬运</span>
              <span className="text-[10px] text-ink">{variants.all.length} 株</span>
            </div>

            {variants.all.length === 0 ? (
              <div className="mt-1 text-[10px] leading-relaxed text-sub-2">
                没有丰硕 / 奇异 / 果王。用标记工具点格刷出形态后再看这里。
              </div>
            ) : (
              <>
                <div className="mt-1 flex flex-wrap items-center gap-1 text-[9.5px]">
                  {variants.big.length > 0 && <Tag cls="bg-[#fbf0d2] text-[#96700f]">丰 {variants.big.length}</Tag>}
                  {variants.odd.length > 0 && <Tag cls="bg-purple-soft text-purple">异 {variants.odd.length}</Tag>}
                  {variants.king.length > 0 && <Tag cls="bg-amber-soft text-amber">王 {variants.king.length}</Tag>}
                  {variants.rainbow.length > 0 && <Tag cls="bg-green-soft text-green">彩 {variants.rainbow.length}</Tag>}
                  {variants.immature.length > 0 && <Tag cls="bg-line text-sub">未熟 {variants.immature.length}</Tag>}
                </div>

                <div className="mt-1.5 flex items-center gap-1">
                  <button
                    className={`flex-1 rounded border py-1 text-[10px] ${
                      variantHighlight ? 'border-green-line bg-green-soft text-green' : 'border-line text-sub hover:border-line-2'
                    }`}
                    onClick={toggleVariantHighlight}
                    title="在画布上高亮全部不能被直接采摘的格子"
                  >
                    {variantHighlight ? '已高亮' : '筛选变异株'}
                  </button>
                  <button
                    className="flex-1 rounded border border-line py-1 text-[10px] text-amber hover:border-amber"
                    onClick={simulateDirectPick}
                    title="模拟把这些株用采摘键收掉，按规则属性会作废"
                  >
                    模拟直接采摘
                  </button>
                  {directPick.length > 0 && (
                    <button className="rounded border border-line px-1 py-1 text-[10px] text-sub-2 hover:text-ink" onClick={clearDirectPick} title="清除模拟">
                      清
                    </button>
                  )}
                </div>

                <div className="mt-1 text-[9.5px] leading-relaxed text-sub-2">
                  丰 / 异 / 王只能<b className="text-amber">铲子挖出再移栽</b>；直接采摘 = 一次性消耗，属性作废。
                </div>
              </>
            )}
          </div>
        )}

        {/* ---------------- 6. 参数校准（M4-7） ---------------- */}
        <div className="rounded-md border border-line bg-bg/40">
          <button
            className="flex w-full items-center justify-between px-2 py-1.5 text-left"
            onClick={() => setCalOpen(!calOpen)}
          >
            <span className="text-[10.5px] font-medium text-sub">参数校准</span>
            <span className="text-[9.5px] text-sub-2">{calOpen ? '收起' : '7 个权重 · 能用实测反推'}</span>
          </button>
          {calOpen && <CalibrationPanel />}
        </div>
      </div>

      <div className="border-t border-line px-2.5 py-1.5 text-[9.5px] leading-relaxed text-sub-2">
        {SCORE_DISCLAIMER} · 纯本地工具，无账号、无服务端
      </div>
    </aside>
  )
}

/* ============================================================================
 * 子组件
 * ==========================================================================*/

function Metric({ label, value, sub, tone }: {
  label: string
  value: string
  sub: string
  tone: 'amber' | 'purple' | 'gold' | 'red' | 'sub'
}) {
  const color =
    tone === 'amber' ? 'text-[#96700f]' : tone === 'purple' ? 'text-purple' : tone === 'gold' ? 'text-[#96700f]' : tone === 'red' ? 'text-red' : 'text-ink'
  return (
    <div className="rounded border border-line bg-panel/60 px-1.5 py-1">
      <div className="text-[9.5px] text-sub-2">{label}</div>
      <div className={`text-[14px] font-medium leading-tight ${color}`}>{value}</div>
      <div className="text-[9px] text-sub-2">{sub}</div>
    </div>
  )
}

function Tag({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={`rounded-full px-1.5 py-0.5 ${cls}`}>{children}</span>
}

function KingRow({ w, index, conflict, nameOf, onFocus }: {
  w: KingWindow
  index: number
  conflict: boolean
  nameOf: (id: string) => string
  onFocus: () => void
}) {
  return (
    <button
      className={`flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[10px] hover:bg-line/30 ${
        conflict ? 'text-red' : 'text-sub'
      }`}
      onClick={onFocus}
      title="点击定位到这 4 格"
    >
      <span className="shrink-0 text-sub-2">#{index + 1}</span>
      <span className="shrink-0">
        ({w.x},{w.y})
      </span>
      <span className="min-w-0 flex-1 truncate">{nameOf(w.crop)}</span>
      <span className="shrink-0 text-[#96700f]">丰{w.big.length}</span>
      <span className="shrink-0 text-purple">异{w.odd.length}</span>
      {w.wasted.length > 0 && (
        <span className="shrink-0 text-sub-2" title={`成型时会一起吸收 ${w.wasted.length} 株普通苗`}>
          吃{w.wasted.length}
        </span>
      )}
      {w.triggers.length === 0 && (
        <span className="shrink-0 text-amber" title="附近没有普通同类成熟株，暂不触发">
          无源
        </span>
      )}
      {conflict && <span className="shrink-0 font-medium">抢</span>}
    </button>
  )
}

function ViolationRow({ v, onClick }: { v: Violation; onClick: () => void }) {
  const isError = v.level === 'error'
  const clickable = v.cells.length > 0
  return (
    <button
      className={`flex w-full items-start gap-1 rounded px-1 py-0.5 text-left text-[10px] leading-snug ${
        isError ? 'text-red' : 'text-amber'
      } ${clickable ? 'hover:bg-line/30' : 'cursor-default'}`}
      onClick={onClick}
      disabled={!clickable}
      title={clickable ? '点击定位并闪烁对应格子' : '这条不指向具体格子'}
    >
      <span className="mt-[1px] shrink-0 font-medium">{isError ? '✕' : '!'}</span>
      <span className="flex-1">{v.message}</span>
    </button>
  )
}

/** 占比最高的品种株数，用来判断「是不是一整片只种了一种」 */
function topCropCount(cells: readonly { kind: string; crop?: string }[]): number {
  const m = new Map<string, number>()
  for (const c of cells) {
    if (c.kind !== 'planted' || !c.crop) continue
    m.set(c.crop, (m.get(c.crop) ?? 0) + 1)
  }
  let top = 0
  for (const n of m.values()) if (n > top) top = n
  return top
}

/* ============================================================================
 * 参数校准面板（M4-7）
 *
 * 两件事：
 *   1. 手动调权重（滑杆），tile 上带可靠性标记 —— low 的参数必须让人看见它是猜的
 *   2. 用实测反推 cap —— **只反推 cap**，理由是基线与曲率没有独立可观测信号，
 *      一起解会让方程欠定（见 weights.ts 的注释）
 * ==========================================================================*/

const WEIGHT_KEYS: Array<keyof ProbabilityWeights> = [
  'bigCap',
  'bigBase',
  'bigGamma',
  'oddCap',
  'oddBase',
  'oddHalf',
  'kingBase',
]

function CalibrationPanel() {
  const weights = useCanvas((s) => s.project.weights)
  const setWeight = useCanvas((s) => s.setWeight)
  const resetWeights = useCanvas((s) => s.resetWeights)

  const [obsBig, setObsBig] = useState(40)
  const [density, setDensity] = useState(100)
  const [obsOdd, setObsOdd] = useState(25)
  const [kinds, setKinds] = useState(3)

  const suggestedBig = calibrateBigCap(obsBig / 100, density / 100, weights)
  const suggestedOdd = calibrateOddCap(obsOdd / 100, kinds, weights)

  const dirty = WEIGHT_KEYS.some((k) => Math.abs(weights[k] - DEFAULT_WEIGHTS[k]) > 1e-9)

  return (
    <div className="border-t border-line px-2 py-1.5">
      <div className="text-[9.5px] leading-relaxed text-sub-2">
        官方从未公布概率。下面 7 个数里只有 <b className="text-ink">丰硕上限 40%</b> 有玩家实测来源，
        其余全标「推测」——调它们只是为了对齐你自己的观测，不代表真值。
      </div>

      <div className="mt-1.5 space-y-1">
        {WEIGHT_KEYS.map((k) => {
          const meta = WEIGHT_META[k]
          return (
            <div key={k}>
              <div className="flex items-baseline justify-between text-[10px]">
                <span className="text-sub" title={`${meta.meaning}\n来源：${meta.source}`}>
                  {meta.label}
                  {meta.reliability === 'low' && <span className="ml-1 text-[8.5px] text-amber">推测</span>}
                </span>
                <span className="tabular-nums text-ink">{weights[k].toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={meta.min}
                max={meta.max}
                step={0.01}
                value={weights[k]}
                onChange={(e) => setWeight(k, Number(e.target.value))}
                className="h-1 w-full accent-green"
              />
            </div>
          )
        })}
      </div>

      <div className="mt-1.5 flex items-center justify-between">
        <span className="text-[9px] text-sub-2">改动只影响本机显示，不进撤销栈</span>
        <button
          className={`rounded border px-1.5 py-0.5 text-[9.5px] ${
            dirty ? 'border-line text-sub hover:border-line-2 hover:text-ink' : 'border-line text-sub-2'
          }`}
          onClick={resetWeights}
          disabled={!dirty}
        >
          恢复初值
        </button>
      </div>

      {/* ---- 用实测反推 ---- */}
      <div className="mt-2 border-t border-line pt-1.5">
        <div className="text-[10px] font-medium text-sub">用我的实测反推</div>
        <div className="mt-1 text-[9px] leading-relaxed text-sub-2">
          只反推「上限」：基线、曲率没有独立的观测量，一起解会得到拟合好看但荒谬的参数组。
        </div>

        <div className="mt-1.5 rounded border border-line bg-panel/60 p-1.5">
          <div className="text-[9.5px] text-sub">丰硕</div>
          <div className="mt-1 flex items-center gap-1 text-[10px]">
            <label className="text-sub-2">实测出货</label>
            <NumInput value={obsBig} min={0} max={100} onChange={setObsBig} />
            <span className="text-sub-2">%</span>
            <label className="ml-1 text-sub-2">同类密度</label>
            <NumInput value={density} min={1} max={100} onChange={setDensity} />
            <span className="text-sub-2">%</span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px]">
            <span className="text-sub-2">
              → 上限建议{' '}
              <b className="tabular-nums text-ink">{suggestedBig === null ? '—' : pct(suggestedBig)}</b>
            </span>
            <button
              className="rounded border border-green-line bg-green-soft px-1.5 py-0.5 text-[9.5px] text-green disabled:border-line disabled:bg-transparent disabled:text-sub-2"
              disabled={suggestedBig === null || suggestedBig < 0.05 || suggestedBig > 1}
              onClick={() => suggestedBig !== null && setWeight('bigCap', suggestedBig)}
              title="采用后会把「丰硕上限」改成这个值"
            >
              采用
            </button>
          </div>
        </div>

        <div className="mt-1 rounded border border-line bg-panel/60 p-1.5">
          <div className="text-[9.5px] text-sub">奇异</div>
          <div className="mt-1 flex items-center gap-1 text-[10px]">
            <label className="text-sub-2">实测出货</label>
            <NumInput value={obsOdd} min={0} max={100} onChange={setObsOdd} />
            <span className="text-sub-2">%</span>
            <label className="ml-1 text-sub-2">异品种种类</label>
            <NumInput value={kinds} min={1} max={9} onChange={setKinds} />
            <span className="text-sub-2">种</span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px]">
            <span className="text-sub-2">
              → 上限建议{' '}
              <b className="tabular-nums text-ink">{suggestedOdd === null ? '—' : pct(suggestedOdd)}</b>
            </span>
            <button
              className="rounded border border-green-line bg-green-soft px-1.5 py-0.5 text-[9.5px] text-green disabled:border-line disabled:bg-transparent disabled:text-sub-2"
              disabled={suggestedOdd === null || suggestedOdd < 0.05 || suggestedOdd > 1}
              onClick={() => suggestedOdd !== null && setWeight('oddCap', suggestedOdd)}
            >
              采用
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 数字输入：清空时不要立刻变成 0，等失焦再夹取，否则输入「40」的过程会先写 0 */
function NumInput({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      className="w-11 rounded border border-line bg-panel px-1 py-0.5 text-[10px] tabular-nums outline-none focus:border-green-line"
      value={value}
      min={min}
      max={max}
      onChange={(e) => {
        const v = Number(e.target.value)
        if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)))
      }}
    />
  )
}
