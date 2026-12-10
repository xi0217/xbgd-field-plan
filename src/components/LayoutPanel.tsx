/* ----------------------------------------------------------------------------
 * LayoutPanel.tsx — M5 自动布局与模板印章（居中弹窗）
 *
 * 为什么是弹窗而不是第三栏：M4 已经把右栏占了，再开一栏画布会从 14 列掉到 10 列，
 * 90 格预算都快排不下。弹窗用完即走，画布宽度不变。
 *
 * 两份数字源严格分开：
 *   · 求解器 solve() 只产出棋盘与统计，不碰画布
 *   · applyGenerated()/stampTemplate() 只负责落位、记账与撤销
 * 面板不自己再算一遍指标，避免「预览说 45 株、画布只种了 43 株」。
 * --------------------------------------------------------------------------*/

import { useEffect, useMemo, useState } from 'react'
import { useCanvas } from '@state/canvasStore'
import { clampDraftInt, parseDraftInt } from '@core/numberInput'
import { paletteOf } from '@core/cropsLoader'
import { ESTIMATE_PREMISE, SCORE_DISCLAIMER } from '@core/weights'
import { GOAL_BY_ID, GOAL_MODES, KING_LAYOUT_MODES, minCellsForGoal, kpCapFor, solve, type SolverResult } from '@core/solver'
import { resolveRole } from '@core/templates'
import { cropTint } from './CanvasLayers'

interface Props {
  onClose: () => void
}

const btn =
  'rounded border border-line px-2 py-1 text-[11px] text-sub transition hover:border-line-2 hover:text-ink'
const btnGreen =
  'rounded border border-green-line bg-green-soft px-3 py-1 text-[11px] font-medium text-green transition hover:brightness-95'

export function LayoutPanel({ onClose }: Props) {
  const layout = useCanvas((s) => s.layout)
  const setLayout = useCanvas((s) => s.setLayout)
  const crops = useCanvas((s) => s.crops)
  /* 自动布局按**画布**尺寸算，不是窗口尺寸：窗口只是视口，
     画布比窗口大时要排满整块田，而不是只排看得见的那一块 */
  const cols = useCanvas((s) => s.project.scenes.crop.cols)
  const rows = useCanvas((s) => s.project.scenes.crop.rows)
  const budget = useCanvas((s) => s.project.budget)
  const setBudget = useCanvas((s) => s.setBudget)
  const applyGenerated = useCanvas((s) => s.applyGenerated)
  const undo = useCanvas((s) => s.undo)
  const showToast = useCanvas((s) => s.showToast)

  const palette = useMemo(() => paletteOf(crops, 'crop'), [crops])
  const [result, setResult] = useState<SolverResult | null>(null)
  /* auto = 已经生成过一次。此后任何配置变化都自动重算，不用再点「生成布局」 */
  const [auto, setAuto] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [badMsg, setBadMsg] = useState(false)
  /* number 输入框的本地草稿：null 表示跟随 store。
     输入过程中先写草稿，只有合法整数才提交；失焦再 clamp，避免「1」被立刻改成 9 */
  const [nDraft, setNDraft] = useState<string | null>(null)

  const meta = GOAL_BY_ID[layout.goal]
  const target = layout.target || palette[0]?.id || ''
  const nameOf = (id: string) => crops.byId.get(id)?.name ?? id
  const isOdd = meta.engine === 'odd'
  const kpCap = useMemo(
    () => (isOdd ? kpCapFor(layout.n, Math.max(1, layout.mates.length), 1500) : 60),
    [isOdd, layout.n, layout.mates.length],
  )

  const note = (text: string, bad = false) => {
    setMsg(text)
    setBadMsg(bad)
  }

  const makeResult = (): SolverResult => {
    const def = crops.byId.get(target)
    /* 丰硕：用真实字段「生长天数」做照看次数代理。原先刷钱按可收茬数另开一档，
       两者在绝大多数作物上结果相同，已合并，不硬凑差别。 */
    const multiplier = meta.engine === 'abundant' ? Math.max(1, def?.matureDays ?? 1) : undefined
    return solve({
      n: layout.n,
      k: Math.max(1, layout.mates.length),
      kp: layout.kp,
      goal: layout.goal,
      cols,
      rows,
      targetMultiplier: multiplier,
      kingLayout: layout.kingLayout,
    })
  }

  /* 配置一变就重算：预览、指标和「应用到画布」用的是同一份结果，不会各说各话。
     打字时连续触发只保留最后一次，避免同步退火卡住输入。 */
  useEffect(() => {
    if (!auto) return
    if (isOdd && layout.mates.length < 1) {
      setResult(null)
      setBusy(false)
      note('至少选 1 种陪种：周围没有异类就不会出奇异', true)
      return
    }
    setBusy(true)
    note('配置已变，正在实时重算…')
    const id = window.setTimeout(() => {
      const r = makeResult()
      setResult(r)
      setBusy(false)
      note(r.W === 0 ? '当前画布排不出这片田：把占用格数调大些，或换更大的画布' : `搜索完成 · ${r.ms.toFixed(0)} ms · ${r.W}×${r.H}`, r.W === 0)
    }, 30)
    return () => window.clearTimeout(id)
  }, [auto, layout, cols, rows, crops, target, isOdd])

  const runGen = () => {
    if (isOdd && layout.mates.length < 1) {
      note('至少选 1 种陪种：周围没有异类就不会出奇异', true)
      return
    }
    setAuto(true)
  }

  const apply = () => {
    if (!result) return
    const rep = applyGenerated(result, target, layout.mates)
    if (!rep.ok) {
      note(rep.message, true)
      return
    }
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[88vh] w-[600px] flex-col overflow-hidden rounded-xl border border-line-2 bg-panel shadow-2xl">
        {/* 标题栏 */}
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5">
          <b className="text-[13px] text-ink">自动布局</b>
          <span className="text-[10px] text-sub-2">{result ? '求解结果' : '生成配置'} · {nameOf(target)}</span>
          <button className="ml-auto rounded px-2 py-0.5 text-[13px] text-sub hover:bg-line/40" onClick={onClose} title="关闭">
            ×
          </button>
        </div>

        {/* 估算前提：M4-8 的补偿声明，常驻不能省 */}
        <div className="shrink-0 border-b border-line bg-[#f6f3ea] px-4 py-1.5 text-[10px] leading-4 text-sub">
          {ESTIMATE_PREMISE} · {SCORE_DISCLAIMER}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {/* 目标模式（M5-7） */}
          <div className="mb-3">
            <label className="mb-1 block text-[11px] font-medium text-ink">目标模式</label>
            <div className="flex gap-1">
              {GOAL_MODES.map((g) => (
                <button
                  key={g.id}
                  onClick={() => setLayout({ goal: g.id, kp: g.kp })}
                  className={`flex-1 rounded border px-2 py-1.5 text-[11px] transition ${
                    layout.goal === g.id
                      ? 'border-green-line bg-green-soft font-medium text-green'
                      : 'border-line text-sub hover:border-line-2 hover:text-ink'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 rounded bg-[#f6f3ea] px-2 py-1.5 text-[10px] leading-4 text-sub">
              <b className="text-ink">优化目标：</b>{meta.proxy}
            </p>
          </div>

          {/* 果王条带衔接：独立 / 紧凑。只改几何构造，2×2 判定口径不变 */}
          {meta.engine === 'king' && (
            <div className="mb-3">
              <label className="mb-1 block text-[11px] font-medium text-ink">
                条带衔接<em className="ml-1.5 not-italic font-normal text-sub-2">仅果王模式 · 决定换行处普通行怎么处理</em>
              </label>
              <div className="flex gap-1">
                {KING_LAYOUT_MODES.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setLayout({ kingLayout: m.id })}
                    className={`flex-1 rounded border px-2 py-1.5 text-[11px] transition ${
                      layout.kingLayout === m.id
                        ? 'border-green-line bg-green-soft font-medium text-green'
                        : 'border-line text-sub hover:border-line-2 hover:text-ink'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 rounded bg-[#f6f3ea] px-2 py-1.5 text-[10px] leading-4 text-sub">
                {KING_LAYOUT_MODES.find((m) => m.id === layout.kingLayout)?.hint}
              </p>
            </div>
          )}

          {/* 目标作物 */}
          <div className="mb-3">
            <label className="mb-1 block text-[11px] font-medium text-ink">
              {isOdd ? '目标作物' : meta.engine === 'king' ? '整片同品种' : '密植作物'}
              <em className="ml-1.5 not-italic font-normal text-sub-2">只统计它的产出</em>
            </label>
            <div className="flex flex-wrap gap-1">
              {palette.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setLayout({ target: c.id })}
                  className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] transition ${
                    target === c.id ? 'border-green bg-green-soft text-green' : 'border-line text-sub hover:border-line-2'
                  }`}
                >
                  <i className="h-2.5 w-2.5 rounded-sm" style={{ background: cropTint(c.id) }} />
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          {/* 陪种（仅奇异引擎） */}
          {isOdd && (
            <div className="mb-3">
              <label className="mb-1 block text-[11px] font-medium text-ink">
                陪种作物<em className="ml-1.5 not-italic font-normal text-sub-2">至少 1 种 · 最多 8 种 · 与目标同周期</em>
              </label>
              <div className="flex flex-wrap gap-1">
                {palette.map((c) => {
                  const on = layout.mates.includes(c.id)
                  const isTarget = c.id === target
                  return (
                    <button
                      key={c.id}
                      disabled={isTarget}
                      onClick={() =>
                        setLayout({
                          mates: on ? layout.mates.filter((m) => m !== c.id) : [...layout.mates, c.id],
                        })
                      }
                      className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] transition ${
                        isTarget
                          ? 'cursor-not-allowed border-line text-sub-2 opacity-40'
                          : on
                            ? 'border-purple bg-purple-soft text-purple'
                            : 'border-line text-sub hover:border-line-2'
                      }`}
                    >
                      <i className="h-2.5 w-2.5 rounded-sm" style={{ background: cropTint(c.id) }} />
                      {c.name}
                    </button>
                  )
                })}
              </div>
              <p className={`mt-1 text-[10px] ${layout.mates.length < 1 ? 'text-red' : 'text-sub-2'}`}>
                {layout.mates.length < 1
                  ? '还没选陪种：周围没有异类，奇异判定一株都不成立'
                  : `已选 ${layout.mates.length} 种 · 判定成立，异类种类越多概率越高`}
              </p>
            </div>
          )}

          {/* 耕地数 + kp */}
          <div className="mb-3 flex gap-3">
            <div className="flex-1">
              <label className="mb-1 block text-[11px] font-medium text-ink">
                自动布局占用<em className="ml-1.5 not-italic font-normal text-sub-2">上限 {budget} 格</em>
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={nDraft ?? String(layout.n)}
                onChange={(e) => {
                  const raw = e.target.value
                  setNDraft(raw)
                  /* 只在完整合法时提交。输到「15」才写 store；「1」这一帧不动，
                     否则 minCellsForGoal(goal)=9 时 Math.max(9,1) 会把它改成 9，后面怎么输都错了。
                     果王模式下限是 6（三排田 2 列 × 3 行）。 */
                  const min = minCellsForGoal(layout.goal)
                  const parsed = parseDraftInt(raw, min, 200)
                  if (parsed !== null) {
                    setLayout({ n: parsed })
                    if (parsed > budget) setBudget(parsed) // 原型口径：大于上限时自动抬上限
                  }
                }}
                onBlur={(e) => {
                  const n = clampDraftInt(e.target.value, layout.n, minCellsForGoal(layout.goal), 200)
                  setLayout({ n })
                  if (n > budget) setBudget(n)
                  setNDraft(null)
                }}
                className="w-full rounded border border-line bg-bg px-2 py-1 text-[12px] text-ink outline-none focus:border-green-line"
              />
              <p className="mt-1 text-[10px] text-sub-2">
                {layout.n > budget ? `本次要铺 ${layout.n} 格，已把耕地上限同步为 ${layout.n}` : `自动铺 ${layout.n} 格 · 剩余 ${budget - layout.n} 格留给你手种`}
                {auto ? ' · 改动后预览实时重算' : ''}
              </p>
            </div>
            <div className="flex-1">
              <label className="mb-1 block text-[11px] font-medium text-ink">
                同类惩罚<em className="ml-1.5 not-italic font-normal text-sub-2">{isOdd ? `${layout.kp}% / 上限 ${kpCap}%` : '本模式不用'}</em>
              </label>
              <input
                type="range"
                min={0}
                max={kpCap}
                step={1}
                disabled={!isOdd}
                value={Math.min(layout.kp, kpCap)}
                onChange={(e) => setLayout({ kp: Number(e.target.value) })}
                className="w-full disabled:opacity-30"
              />
              <p className="mt-1 text-[10px] text-sub-2">
                {isOdd
                  ? layout.kp >= kpCap
                    ? `${kpCap}% 是本地形下「零同类」解开始占优的临界点，再往右结果不变`
                    : `每多 1 个同类邻居，折算损失 ${layout.kp}% 的一株`
                  : '丰硕 / 果王模式不按同类纯度折算'}
              </p>
            </div>
          </div>

          {/* 结果 */}
          {result && result.W > 0 && (
            <div className="mb-3 rounded-lg border border-line-2 bg-bg p-2.5">
              <div className="mb-2 grid grid-cols-4 gap-1.5 text-center">
                {result.engine === 'king' ? (
                  <>
                    <Metric value={result.candidateWindows} label="果王窗口" highlight />
                    <Metric value={result.windows} label="可并行" />
                    <Metric value={result.used} label="占用格" />
                    <Metric value={result.windows * 4} label="一轮清空格" />
                  </>
                ) : (
                  <>
                    <Metric value={result.targetCount} label="目标株数" highlight />
                    <Metric value={result.mateCells} label="陪伴格" />
                    <Metric value={result.avgSame.toFixed(2)} label="平均同类" />
                    <Metric value={result.bad} label="不达标株" danger={result.bad > 0} />
                  </>
                )}
              </div>
              <Preview result={result} target={target} mates={layout.mates} />
              {result.engine === 'king' ? (
                <p className="mt-2 text-[10px] leading-4 text-sub">
                  金框 = 丰硕 · 紫框 = 奇异 · 淡色 = 普通（触发源）。{result.bands} 条带 ·{' '}
                  {result.kingLayout === 'compact'
                    ? `紧凑衔接：相邻带复用同一行普通株，只占 ${result.H} 行（独立档要 ${result.bands * 3} 行）；共享行更容易被判成变异株，补种更频繁`
                    : `独立衔接：每带独占 3 行，共 ${result.H} 行；换行处两行普通凑不出窗口，但两带补种互不干扰`}
                  。每带每多 1 列多 2 个窗口；其中 {result.windows} 个互不重叠、可同轮触发
                  {result.kingLayout === 'compact' ? '（每带统一取上族窗口即可避开共享行）' : ''}。
                  这是<b className="text-ink">结构收益</b>不是概率：软件只保证窗口凑齐了同品种丰硕 + 奇异。
                </p>
              ) : (
                <CompareBar result={result} />
              )}
              <p className="mt-1.5 text-[10px] leading-4 text-sub-2">
                {result.W}×{result.H}
                {result.waste ? ` · 有 ${result.waste} 格缺角不种` : ''} · 平均异类 {result.avgTypes.toFixed(1)} 种 · 搜索 {result.ms.toFixed(0)} ms
              </p>
            </div>
          )}

        </div>

        {/* 底部操作条 */}
        <div className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-2.5">
          <span className={`min-w-0 flex-1 truncate text-[10px] ${badMsg ? 'text-red' : 'text-sub-2'}`}>{msg}</span>
          {auto && (
            <button
              className={btn}
              onClick={() => {
                setAuto(false)
                setResult(null)
                setBusy(false)
                note('')
              }}
              disabled={busy}
            >
              返回改配置
            </button>
          )}
          <button
            className={btn}
            onClick={() => {
              undo()
              showToast('已撤销上一步（生成可用 Ctrl+Z 退回）', 'info')
            }}
            title="恢复上一版布局：等价于撤销最后一次生成"
          >
            恢复上一版
          </button>
          {auto ? (
            <button className={btnGreen} onClick={apply} disabled={busy || !result || result.W === 0}>
              {busy ? '重算中…' : '应用到画布'}
            </button>
          ) : (
            <button className={btnGreen} onClick={runGen} disabled={busy}>
              {busy ? '计算中…' : '生成布局'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function Metric({ value, label, highlight, danger }: { value: number | string; label: string; highlight?: boolean; danger?: boolean }) {
  return (
    <div className={`rounded border px-1 py-1.5 ${danger ? 'border-red bg-red/10' : highlight ? 'border-green-line bg-green-soft' : 'border-line bg-panel'}`}>
      <b className={`block text-[16px] leading-5 tabular-nums ${danger ? 'text-red' : highlight ? 'text-green' : 'text-ink'}`}>{value}</b>
      <s className="block text-[9px] not-italic text-sub-2">{label}</s>
    </div>
  )
}

function Preview({ result, target, mates }: { result: SolverResult; target: string; mates: readonly string[] }) {
  const cs = result.W <= 12 ? 18 : result.W <= 16 ? 14 : 11
  return (
    <div className="flex justify-center overflow-auto rounded border border-line bg-panel py-2">
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${result.W}, ${cs}px)` }}>
        {result.cells.map((c, i) => {
          if (c.role === null) return <i key={i} style={{ width: cs, height: cs }} />
          const id = resolveRole(c.role, target, mates) ?? ''
          const ring =
            c.quality === 'big'
              ? 'inset 0 0 0 2px rgba(196,154,52,.9)'
              : c.quality === 'odd'
                ? 'inset 0 0 0 2px rgba(138,107,176,.85)'
                : c.role === 0
                  ? 'inset 0 0 0 1.5px rgba(47,74,36,.55)'
                  : 'none'
          return (
            <i
              key={i}
              style={{
                width: cs,
                height: cs,
                background: cropTint(id),
                opacity: c.role === 0 ? 1 : 0.5,
                boxShadow: ring,
                borderRadius: 3,
              }}
            />
          )
        })}
      </div>
    </div>
  )
}

function CompareBar({ result }: { result: SolverResult }) {
  const kp = GOAL_BY_ID[result.goal].kp
  const expT = result.targetCount * Math.max(0, 1 - (kp / 100) * result.avgSame)
  const baseExp = result.stripeTarget * Math.max(0, 1 - (kp / 100) * 1.8)
  const peak = Math.max(expT, baseExp, 1)
  const w = (p: number) => Math.max(3, Math.round((p / peak) * 100))
  const gain = baseExp > 0 ? (expT / baseExp - 1) * 100 : 0
  return (
    <div className="mt-2 space-y-1">
      <div className="flex items-center gap-2 text-[10px] text-sub">
        <span className="w-14 shrink-0">条纹基准</span>
        <div className="h-2 flex-1 rounded bg-line/60"><i className="block h-2 rounded bg-sub-2" style={{ width: `${w(baseExp)}%` }} /></div>
        <b className="w-8 tabular-nums">{baseExp.toFixed(0)}</b>
      </div>
      <div className="flex items-center gap-2 text-[10px] text-green">
        <span className="w-14 shrink-0">本次方案</span>
        <div className="h-2 flex-1 rounded bg-line/60"><i className="block h-2 rounded bg-green" style={{ width: `${w(expT)}%` }} /></div>
        <b className="w-8 tabular-nums">{expT.toFixed(0)}</b>
      </div>
      <p className="text-[10px] leading-4 text-sub-2">
        对比行是<b className="text-sub">相对期望指数</b>，不是官方概率：条纹基准 = 隔行同种的朴素密植。
        本次方案 {gain >= 0 ? '+' : ''}{gain.toFixed(0)}%。折算规则「每多 1 个同类邻居损失 {kp}% 的一株」。
      </p>
    </div>
  )
}
