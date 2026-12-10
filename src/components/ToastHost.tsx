/* ----------------------------------------------------------------------------
 * ToastHost.tsx — 单条浮动提示
 *
 * 只显示一条：新的直接顶掉旧的。历史消息在这里没有价值——玩家关心的是
 * 「刚才那下发生了什么」，堆十条提示只会盖住画布。
 * 自动消失 2.6 秒（与原型一致），点一下也能立刻关掉。
 * --------------------------------------------------------------------------*/

import { useEffect } from 'react'
import { useCanvas } from '@state/canvasStore'

const KIND_CLS: Record<string, string> = {
  info: 'border-line bg-panel text-ink',
  warn: 'border-amber bg-amber-soft text-[#8a5d16]',
  error: 'border-red bg-red-soft text-red',
}

export function ToastHost() {
  const toast = useCanvas((s) => s.toast)
  const dismiss = useCanvas((s) => s.dismissToast)

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => dismiss(), 2600)
    return () => window.clearTimeout(t)
  }, [toast?.id, toast, dismiss])

  if (!toast) return null

  return (
    <div className="pointer-events-none fixed bottom-11 left-1/2 z-50 -translate-x-1/2">
      <button
        onClick={dismiss}
        className={`pointer-events-auto rounded-full border px-3.5 py-1.5 text-[11.5px] shadow-md ${KIND_CLS[toast.kind] ?? KIND_CLS.info}`}
      >
        {toast.text}
      </button>
    </div>
  )
}
