/* ----------------------------------------------------------------------------
 * SidePanel.tsx — 左栏：工具、调色板、标记档位、规划框、预算、统计
 *
 * 一屏之内必须回答三个问题，否则玩家要来回切标签：
 *   1. 我现在拿的是什么工具、什么品种
 *   2. 还能种几格（耕地预算）
 *   3. 已经种了什么（按品种计数）
 * --------------------------------------------------------------------------*/

import { useEffect, useMemo, useState } from 'react'
import { paletteOf } from '@core/cropsLoader'
import { STAMPS } from '@core/templates'
import { useCanvas, type Tool } from '@state/canvasStore'
import { cropTint } from './CanvasLayers'

const TOOLS: Array<{ id: Tool; label: string; key: string; hint: string }> = [
  { id: 'brush', label: '画笔', key: '1', hint: '点格种植，按住可连续画' },
  { id: 'eraser', label: '橡皮', key: '2', hint: '点格清除，按住可连续擦' },
  { id: 'select', label: '选择', key: '3', hint: '拖出矩形框选，按住框内可整块搬移' },
  { id: 'mark', label: '标记', key: '4', hint: '拖出虚线规划框，仅作标注；不参与判定' },
]

type Palette = ReturnType<typeof paletteOf>

/** 印章陪种的默认建议：同熟期优先，最多 8 种；玩家仍可自己改 */
function suggestedMates(palette: Palette, targetId: string): string[] {
  const days = palette.find((c) => c.id === targetId)?.matureDays ?? 0
  return palette
    .filter((c) => c.id !== targetId)
    .slice()
    .sort((a, b) => Math.abs(a.matureDays - days) - Math.abs(b.matureDays - days))
    .slice(0, 8)
    .map((c) => c.id)
}

export function SidePanel() {
  const sceneId = useCanvas((s) => s.sceneId)
  const scene = useCanvas((s) => s.project.scenes[s.sceneId])
  const tool = useCanvas((s) => s.tool)
  const paintCrop = useCanvas((s) => s.paintCrop)
  const markQ = useCanvas((s) => s.markQ)
  const cropsData = useCanvas((s) => s.crops)
  const selection = useCanvas((s) => s.selection)

  const setTool = useCanvas((s) => s.setTool)
  const setPaintCrop = useCanvas((s) => s.setPaintCrop)
  const setMarkQ = useCanvas((s) => s.setMarkQ)
  const stampTemplate = useCanvas((s) => s.stampTemplate)
  const showToast = useCanvas((s) => s.showToast)

  const palette = useMemo(
    () => paletteOf(cropsData, sceneId === 'flower' ? 'flower' : 'crop'),
    [cropsData, sceneId],
  )

  const groups = useMemo(() => {
    const g = new Map<number, typeof palette>()
    for (const c of palette) {
      const list = g.get(c.matureDays) ?? []
      list.push(c)
      g.set(c.matureDays, list)
    }
    return [...g.entries()].sort((a, b) => a[0] - b[0])
  }, [palette])

  /* 统计：按品种计数，只算当前场景 */
  const stat = useMemo(() => {
    const map = new Map<string, number>()
    let plants = 0
    for (const c of scene.cells) {
      if (c.kind !== 'planted') continue
      map.set(c.crop, (map.get(c.crop) ?? 0) + 1)
      plants++
    }
    return { map, plants }
  }, [scene.cells])

  const activeDef = cropsData.byId.get(paintCrop)

  /* 两种印章走两条路：
     · 丰硕田：点一下直接盖，9 格全用当前画笔品种，不弹窗
     · 奇异田：先弹窗让玩家选目标与陪种，在弹窗里点确认才盖章 */
  const [stampTarget, setStampTarget] = useState(paintCrop)
  const [stampMates, setStampMates] = useState<string[]>(() => suggestedMates(palette, paintCrop))
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerInto, setPickerInto] = useState(false)
  const stampTargetDef = cropsData.byId.get(stampTarget)

  /* 弹窗用 Esc 也能关，和点 × / 遮罩 / 「取消」等价 —— 关闭不盖章 */
  useEffect(() => {
    if (!pickerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickerOpen])

  const chooseStampTarget = (id: string) => {
    setStampTarget(id)
    setStampMates((prev) => prev.filter((m) => m !== id))
  }
  const toggleStampMate = (id: string) => {
    setStampMates((prev) => {
      if (prev.includes(id)) return prev.filter((m) => m !== id)
      return prev.length >= 8 ? prev : [...prev, id]
    })
  }

  const failToast = (message: string, ok: boolean) => {
    /* 成功提示由 store 统一发；失败没有 toast，这里补一条，免得点了没反应 */
    if (!ok) showToast(message, 'warn')
  }

  const stampAbundant = () => {
    const rep = stampTemplate('abundant', paintCrop, [], null)
    failToast(rep.message, rep.ok)
  }

  const openOddPicker = (into: boolean) => {
    setPickerInto(into)
    setPickerOpen(true)
  }

  const runOddStamp = (into: boolean) => {
    setPickerOpen(false)
    const rep = stampTemplate('odd', stampTarget, stampMates, into && selection ? selection : null)
    failToast(rep.message, rep.ok)
  }

  return (
    <>
    <aside className="flex w-[236px] shrink-0 flex-col border-r border-line bg-panel">
      <div className="border-b border-line px-3 py-2.5">
        <div className="text-[13px] font-semibold">布局规划器</div>
        <div className="mt-0.5 text-[11px] text-sub">
          {sceneId === 'crop' ? '作物田 · 占耕地' : '花田 · 不占耕地'}
        </div>
      </div>

      <div className="flex-1 space-y-2.5 overflow-auto p-2.5">
        {/* ---------------- 工具 ---------------- */}
        <div className="rounded-md border border-line bg-bg/40 p-2">
          <div className="text-[10.5px] font-medium text-sub">工具</div>
          <div className="mt-1.5 grid grid-cols-4 gap-1">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTool(t.id)}
                title={`${t.hint}（快捷键 ${t.key}）`}
                className={`rounded border py-1.5 text-[11px] transition ${
                  tool === t.id
                    ? 'border-green-line bg-green-soft font-medium text-green'
                    : 'border-line bg-panel text-sub hover:border-line-2 hover:text-ink'
                }`}
              >
                {t.label}
                <span className="ml-0.5 text-[8px] opacity-50">{t.key}</span>
              </button>
            ))}
          </div>
          <div className="mt-1.5 text-[10px] leading-relaxed text-sub-2">
            {TOOLS.find((t) => t.id === tool)?.hint}
          </div>
        </div>

        {/* ---------------- 标记档位：只有标记工具下出现 ---------------- */}
        {tool === 'mark' && sceneId === 'crop' && (
          <div className="rounded-md border border-line bg-bg/40 p-2">
            <div className="text-[10.5px] font-medium text-sub">刷子档位（点单格）</div>
            <div className="mt-1.5 grid grid-cols-3 gap-1">
              {[
                { q: 'big' as const, label: '丰硕', cls: 'text-[#96700f]' },
                { q: 'odd' as const, label: '奇异', cls: 'text-purple' },
                { q: 'normal' as const, label: '普通', cls: 'text-sub' },
              ].map((m) => (
                <button
                  key={m.q}
                  onClick={() => setMarkQ(m.q)}
                  className={`rounded border py-1 text-[10.5px] ${
                    markQ === m.q ? 'border-green-line bg-green-soft font-medium ' + m.cls : 'border-line text-sub'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="mt-1.5 text-[10px] leading-relaxed text-sub-2">
              点同档位等于取消，回到普通。拖出虚线框可直接生成规划区。
            </div>
          </div>
        )}

        {/* ---------------- 调色板 ---------------- */}
        <div className="rounded-md border border-line bg-bg/40 p-2">
          <div className="flex items-baseline justify-between">
            <div className="text-[10.5px] font-medium text-sub">
              {sceneId === 'flower' ? '花卉' : '作物'}（{palette.length} 种）
            </div>
            {activeDef && <div className="text-[9.5px] text-sub-2">{activeDef.matureDays} 日熟 · {activeDef.harvests} 茬</div>}
          </div>

          {groups.length === 0 && (
            <div className="mt-2 text-[10px] leading-relaxed text-sub-2">
              花卉 3 条要等 M7 入库。当前场景没有可用品种。
            </div>
          )}

          {groups.map(([days, list]) => (
            <div key={days} className="mt-2">
              <div className="text-[9.5px] text-sub-2">{days} 日熟</div>
              <div className="mt-1 grid grid-cols-4 gap-1">
                {list.map((c) => {
                  const on = c.id === paintCrop
                  return (
                    <button
                      key={c.id}
                      onClick={() => setPaintCrop(c.id)}
                      title={`${c.name} · ${c.matureDays} 日熟 · ${c.harvests} 茬${c.nativeSystem ? ` · ${c.nativeSystem === 'hexia' ? '禾夏特产' : '塔法特产'}` : ''}`}
                      className={`flex h-10 flex-col items-center justify-center rounded border text-[9.5px] leading-none transition ${
                        on ? 'border-green bg-green-soft font-medium text-green' : 'border-line text-sub hover:border-line-2'
                      }`}
                      style={on ? undefined : { background: cropTint(c.id) }}
                    >
                      <span className="text-[11px]">{c.name.slice(0, 1)}</span>
                      <span className="mt-0.5 scale-90 opacity-80">{c.name.slice(1, 3)}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        {/* ---------------- 模板印章：从自动布局弹窗独立出来 ---------------- */}
        {sceneId === 'crop' && (
          <div className="rounded-md border border-line bg-bg/40 p-2">
            <div className="flex items-baseline justify-between">
              <div className="text-[10.5px] font-medium text-sub">模板印章</div>
              <div className="text-[9.5px] text-sub-2">盖在空地，不覆盖作物</div>
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-1">
              <button
                onClick={stampAbundant}
                title={`${STAMPS[0]?.hint ?? ''} 全用当前画笔品种：${activeDef?.name ?? paintCrop}`}
                className="rounded border border-line py-1 text-[10.5px] text-sub transition hover:border-line-2 hover:text-ink"
              >
                盖上丰硕田 3×3
              </button>
              <button
                onClick={() => openOddPicker(false)}
                title={`${STAMPS[1]?.hint ?? ''} 点开后先选目标与陪种`}
                className="rounded border border-purple bg-purple-soft py-1 text-[10.5px] text-purple transition hover:brightness-95"
              >
                盖上奇异田 3×3
              </button>
            </div>
            {selection && (
              <button
                onClick={() => openOddPicker(true)}
                title={`把奇异田平铺进选区 ${selection.cols}×${selection.rows}`}
                className="mt-1 w-full rounded border border-green-line bg-green-soft py-1 text-[10.5px] text-green transition hover:brightness-95"
              >
                铺进选区 {selection.cols}×{selection.rows}
              </button>
            )}
            <div className="mt-1.5 space-y-0.5 text-[9.5px] leading-relaxed text-sub-2">
              <div>
                丰硕田：跟随画笔 <b className="text-ink">{activeDef?.name ?? paintCrop}</b>，9 格同种
              </div>
              <div>
                奇异田：目标 <b className="text-ink">{stampTargetDef?.name ?? stampTarget}</b> · 陪种 {stampMates.length} 种（点按钮可改）
              </div>
            </div>
            <div className="mt-1 text-[9.5px] leading-relaxed text-sub-2">
              {STAMPS.map((s) => `${s.label}：${s.hint}`).join(' ')}
            </div>
          </div>
        )}

        {/* ---------------- 统计 ---------------- */}
        <div className="rounded-md border border-line bg-bg/40 p-2">
          <div className="flex items-baseline justify-between">
            <span className="text-[10.5px] font-medium text-sub">本界面已种</span>
            <span className="text-[11px] text-ink">{stat.plants} 株</span>
          </div>
          {stat.map.size === 0 ? (
            <div className="mt-1 text-[10px] text-sub-2">还没有作物，选个品种点格开始</div>
          ) : (
            <div className="mt-1 space-y-0.5">
              {[...stat.map.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([id, n]) => (
                  <div key={id} className="flex items-center gap-1.5 text-[10px]">
                    <span className="h-2 w-2 rounded-sm" style={{ background: cropTint(id) }} />
                    <span className="flex-1 truncate text-sub">{cropsData.byId.get(id)?.name ?? id}</span>
                    <span className="text-ink">{n}</span>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-line px-2.5 py-2 text-[10px] leading-relaxed text-sub-2">
        纯本地工具 · 无账号 · 无服务端
      </div>
    </aside>

    {/* 奇异田专用弹窗：只有点盖章按钮才落地，× / 遮罩 / 取消 / Esc 都只是关掉 */}
    {pickerOpen && (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/35 p-4"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setPickerOpen(false)
        }}
      >
        <div className="flex max-h-[88vh] w-[480px] flex-col overflow-hidden rounded-xl border border-line-2 bg-panel shadow-2xl">
          <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5">
            <b className="text-[13px] text-ink">奇异田作物选择</b>
            <span className="text-[10px] text-sub-2">选好后点下方按钮盖章</span>
            <button
              className="ml-auto rounded px-2 py-0.5 text-[13px] text-sub hover:bg-line/40"
              onClick={() => setPickerOpen(false)}
              title="关闭"
            >
              ×
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <div className="mb-1.5 text-[11px] font-medium text-ink">
              目标作物<em className="ml-1.5 not-italic font-normal text-sub-2">单选 · 占中心 1 格</em>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {palette.map((c) => {
                const on = c.id === stampTarget
                return (
                  <button
                    key={c.id}
                    onClick={() => chooseStampTarget(c.id)}
                    className={`flex items-center gap-1.5 rounded border px-2 py-1.5 text-[11px] transition ${
                      on ? 'border-green-line bg-green-soft font-medium text-green' : 'border-line text-sub hover:border-line-2'
                    }`}
                  >
                    <i className="h-3 w-3 shrink-0 rounded-sm" style={{ background: cropTint(c.id) }} />
                    <span className="truncate">{c.name}</span>
                  </button>
                )
              })}
            </div>

            <div className="mb-1.5 mt-4 text-[11px] font-medium text-ink">
              陪种作物<em className="ml-1.5 not-italic font-normal text-sub-2">最多 8 种 · 目标自动排除</em>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {palette.map((c) => {
                const on = stampMates.includes(c.id)
                const disabled = c.id === stampTarget || (!on && stampMates.length >= 8)
                return (
                  <button
                    key={c.id}
                    disabled={disabled}
                    onClick={() => toggleStampMate(c.id)}
                    className={`flex items-center gap-1.5 rounded border px-2 py-1.5 text-[11px] transition ${
                      on ? 'border-purple bg-purple-soft font-medium text-purple' : 'border-line text-sub hover:border-line-2'
                    } ${disabled ? 'cursor-not-allowed opacity-40' : ''}`}
                  >
                    <i className="h-3 w-3 shrink-0 rounded-sm" style={{ background: cropTint(c.id) }} />
                    <span className="truncate">{c.name}</span>
                  </button>
                )
              })}
            </div>

            <div className="mt-3 flex gap-2">
              <button
                onClick={() => {
                  setStampTarget(paintCrop)
                  setStampMates(suggestedMates(palette, paintCrop))
                }}
                className="flex-1 rounded border border-line py-1 text-[10.5px] text-sub hover:border-line-2 hover:text-ink"
              >
                跟随画笔
              </button>
              <button
                onClick={() => setStampMates([])}
                className="flex-1 rounded border border-line py-1 text-[10.5px] text-sub hover:border-line-2 hover:text-ink"
              >
                清空陪种
              </button>
            </div>
            <p className={`mt-2 text-[10px] leading-4 ${stampMates.length === 0 ? 'text-red' : 'text-sub-2'}`}>
              {stampMates.length === 0
                ? '没选陪种：奇异田外圈会空着，只有中心一株'
                : `已选 ${stampMates.length} 种 · 奇异田外圈按所选陪种循环`}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5">
            <span className="text-[10px] text-sub-2">
              目标：<b className="text-ink">{stampTargetDef?.name ?? stampTarget}</b> · 陪种 {stampMates.length} 种
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setPickerOpen(false)}
                className="rounded border border-line px-2 py-1 text-[10.5px] text-sub hover:border-line-2 hover:text-ink"
              >
                取消
              </button>
              {selection && (
                <button
                  onClick={() => runOddStamp(true)}
                  className={`rounded border px-2 py-1 text-[10.5px] transition ${
                    pickerInto
                      ? 'border-green-line bg-green-soft font-medium text-green hover:brightness-95'
                      : 'border-line text-sub hover:border-line-2 hover:text-ink'
                  }`}
                >
                  铺进选区 {selection.cols}×{selection.rows}
                </button>
              )}
              <button
                onClick={() => runOddStamp(false)}
                className={`rounded border px-3 py-1 text-[11px] transition ${
                  pickerInto
                    ? 'border-line text-sub hover:border-line-2 hover:text-ink'
                    : 'border-green-line bg-green-soft font-medium text-green hover:brightness-95'
                }`}
              >
                盖上奇异田 3×3
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
    </>
  )
}
