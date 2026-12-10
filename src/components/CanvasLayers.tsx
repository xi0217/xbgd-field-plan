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
import type { Cell, CropDef, Scene, Zone } from '@core/types'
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

export { rectOf }
