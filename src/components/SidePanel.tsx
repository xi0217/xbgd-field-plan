/* ----------------------------------------------------------------------------
 * SidePanel.tsx — 左栏：工具、调色板、标记档位、规划框、预算、统计
 *
 * 一屏之内必须回答三个问题，否则玩家要来回切标签：
 *   1. 我现在拿的是什么工具、什么品种
 *   2. 还能种几格（耕地预算）
 *   3. 已经种了什么（按品种计数）
 * --------------------------------------------------------------------------*/

import { useMemo } from 'react'
import { paletteOf } from '@core/cropsLoader'
import { STAMPS } from '@core/templates'
import { useCanvas, type Tool } from '@state/canvasStore'
import { cropTint } from './CanvasLayers'

const TOOLS: Array<{ id: Tool; label: string; key: string; hint: string }> = [
  { id: 'brush', label: '画笔', key: '1', hint: '点格种植，按住可连续画' },
  { id: 'eraser', label: '橡皮', key: '2', hint: '点格清除，按住可连续擦' },
  { id: 'select', label: '选择', key: '3', hint: '拖出矩形框选，按住框内可整块搬移' },
  { id: 'mark', label: '标记', key: '4', hint: '拖出虚线规划框，点框可改名或删除' },
]

export function SidePanel() {
  const sceneId = useCanvas((s) => s.sceneId)
  const scene = useCanvas((s) => s.project.scenes[s.sceneId])
  const tool = useCanvas((s) => s.tool)
  const paintCrop = useCanvas((s) => s.paintCrop)
  const markQ = useCanvas((s) => s.markQ)
  const cropsData = useCanvas((s) => s.crops)
  const selectedZoneId = useCanvas((s) => s.selectedZoneId)
  const selection = useCanvas((s) => s.selection)

  const setTool = useCanvas((s) => s.setTool)
  const setPaintCrop = useCanvas((s) => s.setPaintCrop)
  const setMarkQ = useCanvas((s) => s.setMarkQ)
  const renameZone = useCanvas((s) => s.renameZone)
  const removeZone = useCanvas((s) => s.removeZone)
  const setSelectedZone = useCanvas((s) => s.setSelectedZone)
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

  const selectedZone = scene.zones.find((z) => z.id === selectedZoneId) ?? null
  const activeDef = cropsData.byId.get(paintCrop)

  /* 印章的陪种不另开一套配置：取当前调色板里除目标外的作物，优先同熟期，最多 8 种。
     目标就是画笔选中的品种 —— 玩家不必先开自动布局才能盖章。 */
  const stampMates = useMemo(() => {
    const days = activeDef?.matureDays ?? 0
    return palette
      .filter((c) => c.id !== paintCrop)
      .slice()
      .sort((a, b) => Math.abs(a.matureDays - days) - Math.abs(b.matureDays - days))
      .slice(0, 8)
      .map((c) => c.id)
  }, [palette, activeDef, paintCrop])

  const stamp = (id: 'abundant' | 'odd', into: boolean) => {
    const rep = stampTemplate(id, paintCrop, stampMates, into && selection ? selection : null)
    /* 成功提示由 store 统一发；失败没有 toast，这里补一条，免得点了没反应 */
    if (!rep.ok) showToast(rep.message, 'warn')
  }

  return (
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
              {STAMPS.map((s) => (
                <button
                  key={s.id}
                  onClick={() => stamp(s.id, false)}
                  title={s.hint}
                  className="rounded border border-line py-1 text-[10.5px] text-sub transition hover:border-line-2 hover:text-ink"
                >
                  盖上{s.label} 3×3
                </button>
              ))}
            </div>
            {selection && (
              <button
                onClick={() => stamp('odd', true)}
                title={`把奇异田平铺进选区 ${selection.cols}×${selection.rows}`}
                className="mt-1 w-full rounded border border-green-line bg-green-soft py-1 text-[10.5px] text-green transition hover:brightness-95"
              >
                铺进选区 {selection.cols}×{selection.rows}
              </button>
            )}
            <div className="mt-1.5 text-[10px] leading-relaxed text-sub-2">
              目标：{activeDef?.name ?? paintCrop} · 奇异田陪种自动取 {stampMates.length} 种（优先同熟期）
            </div>
            <div className="mt-1 text-[9.5px] leading-relaxed text-sub-2">
              {STAMPS.map((s) => `${s.label}：${s.hint}`).join(' ')}
            </div>
          </div>
        )}

        {/* ---------------- 规划框 ---------------- */}
        {scene.zones.length > 0 && (
          <div className="rounded-md border border-line bg-bg/40 p-2">
            <div className="text-[10.5px] font-medium text-sub">规划框（{scene.zones.length}）· 不参与判定</div>
            {selectedZone ? (
              <div className="mt-1.5 space-y-1">
                <input
                  className="w-full rounded border border-line bg-panel px-1.5 py-1 text-[11px] outline-none focus:border-green-line"
                  value={selectedZone.label ?? ''}
                  onChange={(e) => renameZone(selectedZone.id, e.target.value)}
                  placeholder="给这块地起个名字"
                />
                <div className="flex items-center justify-between text-[9.5px] text-sub-2">
                  <span>
                    {selectedZone.cols}×{selectedZone.rows} @ ({selectedZone.x},{selectedZone.y})
                  </span>
                  <button className="text-red hover:underline" onClick={() => removeZone(selectedZone.id)}>
                    删除框
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-1 space-y-0.5">
                {scene.zones.map((z) => (
                  <button
                    key={z.id}
                    onClick={() => setSelectedZone(z.id)}
                    className="flex w-full items-center justify-between rounded px-1 py-0.5 text-[10px] text-sub hover:bg-green-soft hover:text-green"
                  >
                    <span className="truncate">{z.label}</span>
                    <span className="text-sub-2">
                      {z.cols}×{z.rows}
                    </span>
                  </button>
                ))}
              </div>
            )}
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
  )
}
