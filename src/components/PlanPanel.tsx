/* ----------------------------------------------------------------------------
 * PlanPanel.tsx — 方案库存取面板（M3-12）
 *
 * 位置：顶栏「方案」按钮弹出的浮层。不做独立页面 —— 存/取是个瞬时动作，
 * 弹个整页再关掉会让「顺手存一下」变成一次导航。
 * --------------------------------------------------------------------------*/

import { useState } from 'react'
import { useCanvas } from '@state/canvasStore'
import { PLAN_LIMIT } from '@state/plans'

function fmtTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function PlanPanel({ onClose }: { onClose: () => void }) {
  const plans = useCanvas((s) => s.plans)
  const savePlan = useCanvas((s) => s.savePlan)
  const loadPlan = useCanvas((s) => s.loadPlan)
  const deletePlan = useCanvas((s) => s.deletePlan)
  const [name, setName] = useState('')
  const [confirmId, setConfirmId] = useState<string | null>(null)

  const submit = () => {
    if (savePlan(name)) setName('')
  }

  return (
    <div className="absolute right-2 top-10 z-40 w-[286px] rounded-md border border-line bg-panel p-2 shadow-lg">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-medium text-sub">方案库（{plans.length}/{PLAN_LIMIT}）</span>
        <button className="text-[10px] text-sub-2 hover:text-ink" onClick={onClose}>
          关闭
        </button>
      </div>

      <div className="mt-1.5 flex gap-1">
        <input
          className="min-w-0 flex-1 rounded border border-line bg-bg px-1.5 py-1 text-[11px] outline-none focus:border-green-line"
          placeholder="给这套布局起个名字"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') onClose()
          }}
        />
        <button
          className="rounded border border-green-line bg-green-soft px-2 py-1 text-[10.5px] text-green hover:bg-green-soft/70"
          onClick={submit}
        >
          存为方案
        </button>
      </div>

      <div className="mt-1.5 max-h-[280px] space-y-1 overflow-auto">
        {plans.length === 0 && (
          <div className="px-1 py-3 text-center text-[10.5px] leading-relaxed text-sub-2">
            还没有保存的方案。
            <br />
            存一套之后，换尺寸、换布局都能一键回到这里。
          </div>
        )}
        {plans.map((p) => (
          <div key={p.id} className="flex items-center gap-1 rounded border border-line bg-bg/40 px-1.5 py-1">
            <button className="min-w-0 flex-1 text-left" onClick={() => loadPlan(p.id)} title="点一下载入（可 Ctrl+Z 退回）">
              <div className="truncate text-[11px] text-ink">{p.name}</div>
              <div className="text-[9.5px] text-sub-2">
                {p.cols}×{p.rows} · {fmtTime(p.ts)}
              </div>
            </button>
            {confirmId === p.id ? (
              <button
                className="shrink-0 rounded bg-red-soft px-1.5 py-0.5 text-[9.5px] text-red"
                onClick={() => {
                  deletePlan(p.id)
                  setConfirmId(null)
                }}
              >
                确认删除
              </button>
            ) : (
              <button
                className="shrink-0 rounded px-1 py-0.5 text-[10px] text-sub-2 hover:text-red"
                onClick={() => setConfirmId(p.id)}
                title="删除这套方案（需再点一次确认）"
              >
                ✕
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="mt-1 border-t border-line pt-1 text-[9.5px] leading-relaxed text-sub-2">
        存的是整张画布（作物 + 花田 + 规划框），不含耕地上限与权重。载入后可 Ctrl+Z 退回。
      </div>
    </div>
  )
}
