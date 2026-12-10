/* ----------------------------------------------------------------------------
 * CanvasLayers.tsx — 画布的三层渲染（格子 / 虚线规划框 / 选区）
 *
 * 为什么用绝对定位而不是 CSS Grid：格子落点必须与 `cellOrigin()` 的
 * `OX + x * PITCH` 严格一致，黄金样本里记的坐标（如奇异 6×5@(11,0)）就是按这套
 * 换算得出的。换成 CSS Grid 后 gap 与 padding 的实际像素由浏览器决定，
 * 缩放到 125%/150% 时会出现半像素偏移，命中测试立刻对不上。
 *
 * 三层顺序（z 轴从下到上）：格子 → 虚线框 → 选区。选区必须压在最上面，
 * 否则框选到边缘时会被格子盖住一角，玩家会以为少选了一格。
 * --------------------------------------------------------------------------*/

import { memo } from 'react'
import { CELL, PAD, PITCH, OX, OY } from '@core/gridSpec'
import type { Cell, CropDef, KingWindow, Scene, Zone } from '@core/types'
import { kingWindowIndices } from '@core/king'
import { rectOf, type Rect } from '@core/selection'

/** 作物没有配图标时，按 id 哈希出一个稳定的柔和色，保证同一种作物每次都是同一颜色 */
export function cropTint(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360
  /* 固定低饱和高亮度，避免 12 种颜色互相打架 */
  return `hsl(${h} 42% 86%)`
}

interface CellViewProps {
  cell: Cell
  def: CropDef | undefined
  x: number
  y: number
  inSelection: boolean
}

const CellView = memo(function CellView({ cell, def, x, y, inSelection }: CellViewProps) {
  const left = OX + x * PITCH + PAD
  const top = OY + y * PITCH + PAD
  const size = CELL - PAD * 2

  if (cell.kind === 'empty') {
    return (
      <div
        data-cell={`${x},${y}`}
        className={`absolute rounded-[7px] border border-line-2 bg-[#fbf9f3] ${
          inSelection ? 'ring-1 ring-green/40' : ''
        }`}
        style={{ left, top, width: size, height: size }}
      />
    )
  }

  if (cell.kind === 'pit') {
    return (
      <div
        data-cell={`${x},${y}`}
        className="absolute rounded-[7px] border border-dashed border-line-2 bg-[#f1ece0]"
        style={{ left, top, width: size, height: size }}
        title="坑位（已开垦，未种植）"
      />
    )
  }

  const isBig = cell.quality === 'big'
  const isOdd = cell.quality === 'odd'
  const ring = isBig ? 'inset 0 0 0 2px rgba(196,154,52,.6)' : isOdd ? 'inset 0 0 0 2px rgba(138,107,176,.55)' : undefined

  return (
    <div
      data-cell={`${x},${y}`}
      className="absolute flex items-center justify-center rounded-[7px] text-[11px] font-medium text-ink/80"
      style={{
        left,
        top,
        width: size,
        height: size,
        background: cropTint(cell.crop),
        boxShadow: ring,
      }}
      title={`${def?.name ?? cell.crop}${isBig ? ' · 丰硕' : ''}${isOdd ? ' · 奇异' : ''}`}
    >
      {(def?.name ?? cell.crop).slice(0, 1)}
      {isBig && (
        <span className="absolute right-[2px] top-[1px] rounded-[4px] bg-[#fbf0d2] px-[3px] text-[8px] leading-[11px] text-[#96700f]">
          丰
        </span>
      )}
      {isOdd && (
        <span className="absolute right-[2px] top-[1px] rounded-[4px] bg-purple-soft px-[3px] text-[8px] leading-[11px] text-purple">
          异
        </span>
      )}
    </div>
  )
})

export function CellLayer({ scene, cropsById, selection }: {
  scene: Scene
  cropsById: ReadonlyMap<string, CropDef>
  selection: Rect | null
}) {
  return (
    <>
      {scene.cells.map((cell, i) => {
        const x = i % scene.cols
        const y = Math.floor(i / scene.cols)
        const inSel =
          !!selection &&
          x >= selection.x &&
          x < selection.x + selection.cols &&
          y >= selection.y &&
          y < selection.y + selection.rows
        return (
          <CellView key={i} cell={cell} def={cell.kind === 'planted' ? cropsById.get(cell.crop) : undefined} x={x} y={y} inSelection={inSel} />
        )
      })}
    </>
  )
}

export function ZoneLayer({ zones, selectedId, onSelect, interactive }: {
  zones: Zone[]
  selectedId: string | null
  onSelect: (id: string) => void
  /** 只有标记工具下虚线框才接收指针事件。否则它覆盖的格子会点不进去 —— 
      一个 3×3 的规划框会让那 9 格完全无法种植，而玩家看不出原因。 */
  interactive: boolean
}) {
  return (
    <>
      {zones.map((z) => {
        const on = z.id === selectedId
        return (
          <div
            key={z.id}
            className={`absolute rounded-[9px] border-2 border-dashed ${
              interactive ? 'pointer-events-auto' : 'pointer-events-none'
            } ${on ? 'border-green bg-green/5' : 'border-line-2 bg-transparent'} ${z.gen ? 'border-gold/70' : ''}`}
            style={{
              left: OX + z.x * PITCH - 5,
              top: OY + z.y * PITCH - 5,
              width: z.cols * PITCH - 4 + 10,
              height: z.rows * PITCH - 4 + 10,
            }}
            onPointerDown={(e) => {
              /* 虚线框在标记工具下可选中（改名/删除），其他工具下不拦事件 */
              e.stopPropagation()
              onSelect(z.id)
            }}
          >
            <span className="pointer-events-none absolute -top-[18px] left-0 whitespace-nowrap text-[10px] text-sub">
              {z.label}
              {z.gen && <em className="ml-1 rounded-full bg-[#f3f0e8] px-1 text-[9px] not-italic text-sub-2">自动</em>}
            </span>
          </div>
        )
      })}
    </>
  )
}

/** 拖拽中的框选预览：虚线，半透明 */
export function MarqueeBox({ rect, bad = false }: { rect: Rect; bad?: boolean }) {
  return (
    <div
      data-marquee
      className={`pointer-events-none absolute rounded-[9px] border-2 ${
        bad ? 'border-red bg-red/10' : 'border-green bg-green/10'
      }`}
      style={{
        left: OX + rect.x * PITCH - 5,
        top: OY + rect.y * PITCH - 5,
        width: rect.cols * PITCH - 4 + 10,
        height: rect.rows * PITCH - 4 + 10,
      }}
    />
  )
}

/* ----------------------------------------------------------------------------
 * OverlayLayer — 判定结果的可视化（M4-3 / M4-4 / M4-5 / M4-11）
 *
 * 这一层**全部 pointer-events-none**：它只负责让人看见，不改任何交互。
 * 五类标记按重要性从下到上叠：
 *   通道污染（框在田外围）→ 果王窗口（框住 2×2）→ 冲突格（窗口交叠处）
 *   → 变异株（每格一圈）→ 违规定位闪烁 → 悬停格
 *
 * 「冲突格」是最容易做错的一处：它指两个果王窗口**共享**的格子。
 * 共享意味着两边争同一批材料，玩家看到红块就知道「这两个窗口得错开」，
 * 而不是笼统地给两个窗口都刷成红色（那样没法判断往哪边挪）。
 * --------------------------------------------------------------------------*/

export function OverlayLayer({
  scene,
  hover,
  kingWindows,
  conflicts,
  channelIssues,
  variantCells,
  focus,
}: {
  scene: Scene
  hover: { x: number; y: number } | null
  kingWindows: readonly KingWindow[]
  conflicts: ReadonlyArray<readonly [number, number]>
  channelIssues: ReadonlyArray<{ a: Zone; b: Zone; level: 'warn' | 'error' }>
  variantCells: readonly number[]
  focus: { cells: number[]; at: number } | null
}) {
  const conflictWindows = new Set<number>()
  const conflictCells = new Set<number>()

  for (const [a, b] of conflicts) {
    const wa = kingWindows[a]
    const wb = kingWindows[b]
    if (!wa || !wb) continue
    conflictWindows.add(a)
    conflictWindows.add(b)
    const sa = new Set(kingWindowIndices(scene, wa))
    for (const i of kingWindowIndices(scene, wb)) if (sa.has(i)) conflictCells.add(i)
  }

  return (
    <div className="pointer-events-none absolute inset-0">
      {/* 通道污染：只描两块田的外框，不涂格子 —— 格子本身没问题，问题是两块田离太近 */}
      {channelIssues.map(({ a, b, level }, k) => (
        <div key={`ch-${a.id}-${b.id}-${k}`}>
          {[a, b].map((z) => (
            <div
              key={z.id}
              className={`absolute rounded-[9px] border-2 ${level === 'error' ? 'border-red' : 'border-amber'}`}
              style={{
                left: OX + z.x * PITCH - 7,
                top: OY + z.y * PITCH - 7,
                width: z.cols * PITCH - 4 + 14,
                height: z.rows * PITCH - 4 + 14,
                boxShadow: level === 'error' ? '0 0 0 1px rgba(192,82,69,.25)' : '0 0 0 1px rgba(192,132,48,.22)',
              }}
            />
          ))}
        </div>
      ))}

      {/* 果王窗口：金框（正常）/ 红框（与其它窗口抢格子） */}
      {kingWindows.map((w, k) => (
        <div
          key={`kw-${k}`}
          className={`absolute rounded-[8px] border border-dashed ${
            conflictWindows.has(k) ? 'border-red/80 bg-red/[.04]' : 'border-gold/70 bg-gold/[.04]'
          }`}
          style={{
            left: OX + w.x * PITCH - 3,
            top: OY + w.y * PITCH - 3,
            width: 2 * PITCH + 2,
            height: 2 * PITCH + 2,
          }}
        />
      ))}

      {/* 冲突格：两窗口共享的位置，会被争抢 */}
      {[...conflictCells].map((i) => {
        const x = i % scene.cols
        const y = Math.floor(i / scene.cols)
        return (
          <div
            key={`cc-${i}`}
            className="absolute rounded-[7px] bg-red/20"
            style={{ left: OX + x * PITCH + PAD, top: OY + y * PITCH + PAD, width: CELL - PAD * 2, height: CELL - PAD * 2 }}
          />
        )
      })}

      {/* 变异株：每格一圈琥珀色虚线，一眼看出哪些不能用采摘键 */}
      {variantCells.map((i) => {
        const x = i % scene.cols
        const y = Math.floor(i / scene.cols)
        return (
          <div
            key={`vr-${i}`}
            className="absolute rounded-[7px] border border-dashed border-amber"
            style={{
              left: OX + x * PITCH + PAD - 1,
              top: OY + y * PITCH + PAD - 1,
              width: CELL - PAD * 2 + 2,
              height: CELL - PAD * 2 + 2,
            }}
          />
        )
      })}

      {/* 违规定位闪烁：key 用 at，同一组格子再点一次也会重播动画 */}
      {focus?.cells.map((i, k) => {
        const x = i % scene.cols
        const y = Math.floor(i / scene.cols)
        return (
          <div
            key={`fo-${focus.at}-${i}-${k}`}
            className="absolute rounded-[7px] border-2 border-red"
            style={{
              left: OX + x * PITCH + PAD - 2,
              top: OY + y * PITCH + PAD - 2,
              width: CELL - PAD * 2 + 4,
              height: CELL - PAD * 2 + 4,
              animation: 'xb-flash .44s ease-in-out 3',
            }}
          />
        )
      })}

      {/* 悬停格：深色细环。不用大面积填色，否则会盖住作物颜色 */}
      {hover && (
        <div
          className="absolute rounded-[7px] ring-1 ring-ink/45"
          style={{
            left: OX + hover.x * PITCH + PAD,
            top: OY + hover.y * PITCH + PAD,
            width: CELL - PAD * 2,
            height: CELL - PAD * 2,
          }}
        />
      )}
    </div>
  )
}

export { rectOf }
