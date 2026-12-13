import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'
import field from '../../shared/field.module.css'
import type { Placement, TileTarget } from './gameReducer'
import styles from './Board.module.css'

type Gesture = {
  id: number
  source: HTMLElement
  startX: number
  startY: number
  scroll?: { rack: HTMLElement; initial: number }
  frame?: number
  preview?: HTMLElement
  target?: HTMLElement | null
}

// Pointer capture keeps events on the source, even outside the board.
// Hit-test the actual pointer position separately, including gaps and used slots in the rack.
function dropTarget(area: HTMLElement, source: HTMLElement, hit: Element | null) {
  const target = hit?.closest<HTMLElement>('[data-state="empty"], [data-rack]')
  if (!target || !area.contains(target) || target.ariaDisabled === 'true') return null
  if (target.hasAttribute('data-rack') && source.dataset.state !== 'pending') return null
  return target
}

function edgeStep(position: number, start: number, end: number) {
  const edge = Math.min(24, (end - start) / 4)
  if (position < start + edge) return -Math.ceil((start + edge - position) / 3)
  if (position > end - edge) return Math.ceil((position - end + edge) / 3)
  return 0
}

// Keep finding the cell beneath a stationary pointer as an oversized board scrolls.
function trackTarget(area: HTMLElement, drag: Gesture, x: number, y: number) {
  const hit = document.elementFromPoint(x, y)
  const target = dropTarget(area, drag.source, hit)
  if (target !== drag.target) {
    drag.target?.removeAttribute('data-drop-target')
    target?.setAttribute('data-drop-target', '')
    drag.target = target
  }
  if (!hit) return
  const board = hit.closest<HTMLElement>('[data-field-viewport]')
  const bounds = board?.getBoundingClientRect()
  const dx = bounds ? edgeStep(x, bounds.left, bounds.right) : 0
  const dy = bounds ? edgeStep(y, bounds.top, bounds.bottom) : 0
  const pageStep = edgeStep(y, 0, window.innerHeight)
  if (!dx && !dy && !pageStep) return
  drag.frame = requestAnimationFrame(() => {
    const left = board?.scrollLeft
    const top = board?.scrollTop
    const pageTop = window.scrollY
    if (board && (dx || dy)) board.scrollBy(dx, dy)
    if (pageStep && top === board?.scrollTop) window.scrollBy(0, pageStep)
    if (left !== board?.scrollLeft || top !== board?.scrollTop || pageTop !== window.scrollY) {
      trackTarget(area, drag, x, y)
    }
  })
}

function createPreview(source: HTMLElement) {
  const preview = document.createElement('span')
  preview.className = styles.tile + ' ' + field.face + ' ' + styles.preview
  preview.setAttribute('aria-hidden', 'true')
  preview.textContent = source.textContent
  preview.dataset.points = source.dataset.points ?? ''
  if (source.dataset.joker === 'true') preview.dataset.joker = 'true'
  source.setAttribute('data-dragging', '')
  document.body.append(preview)
  return preview
}

export function useTileDrag(enabled: boolean, draft: Placement[], onMove: (index: number, target: TileTarget) => void) {
  const gesture = useRef<Gesture | null>(null)
  const suppressClick = useRef(false)

  const cancel = useCallback(() => {
    const drag = gesture.current
    if (!drag) return
    gesture.current = null
    if (drag.frame !== undefined) cancelAnimationFrame(drag.frame)
    drag.preview?.remove()
    drag.target?.removeAttribute('data-drop-target')
    drag.source.removeAttribute('data-dragging')
    if (drag.source.hasPointerCapture(drag.id)) drag.source.releasePointerCapture(drag.id)
  }, [])

  useEffect(() => {
    if (!enabled) return
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !gesture.current) return
      suppressClick.current = true
      cancel()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', cancel)
      cancel()
    }
  }, [enabled, draft, cancel])

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return
    suppressClick.current = false
    if (!enabled || !(event.target instanceof HTMLElement)) return
    const source = event.target.closest<HTMLElement>('[data-hand-index]')
    if (!source) return
    source.setPointerCapture(event.pointerId)
    const drag: Gesture = { id: event.pointerId, source, startX: event.clientX, startY: event.clientY }
    const rack = event.pointerType === 'touch' && source.closest<HTMLElement>('[data-rack]')
    if (rack && rack.scrollHeight > rack.clientHeight) drag.scroll = { rack, initial: rack.scrollTop }
    gesture.current = drag
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const drag = gesture.current
    if (!drag || drag.id !== event.pointerId) return
    const { clientX: x, clientY: y } = event
    if (!drag.preview) {
      const threshold = event.pointerType === 'touch' ? 8 : 5
      if (!suppressClick.current && Math.hypot(x - drag.startX, y - drag.startY) < threshold) return
      suppressClick.current = true
      // On a tall rack the same swipe scrolls until the finger leaves towards the board.
      if (drag.scroll && y >= drag.scroll.rack.getBoundingClientRect().top) {
        drag.scroll.rack.scrollTop = drag.scroll.initial + drag.startY - y
        return
      }
      drag.preview = createPreview(drag.source)
    }
    // Keep the destination visible and avoid rendering the entire grid on every move.
    const lift = event.pointerType === 'touch' ? 68 : 46
    const left = Math.max(24, Math.min(window.innerWidth - 24, x))
    const top = y < lift + 24 ? y + lift : y - lift
    drag.preview.style.transform = `translate(${left}px, ${top}px) translate(-50%, -50%)`
    if (drag.frame !== undefined) cancelAnimationFrame(drag.frame)
    trackTarget(event.currentTarget, drag, x, y)
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const drag = gesture.current
    if (!drag || drag.id !== event.pointerId) return
    const target = drag.preview && dropTarget(
      event.currentTarget, drag.source, document.elementFromPoint(event.clientX, event.clientY),
    )
    cancel()
    if (!target || !enabled) return
    onMove(Number(drag.source.dataset.handIndex), target.hasAttribute('data-rack')
      ? 'hand' : { x: Number(target.dataset.x), y: Number(target.dataset.y) })
  }

  function onPointerCancel(event: PointerEvent<HTMLElement>) {
    if (gesture.current?.id === event.pointerId) cancel()
  }

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    // A drag can still generate a click on its source. Keyboard activation has detail zero.
    if (suppressClick.current && event.detail > 0) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return {
    onPointerDown, onPointerMove, onPointerUp, onPointerCancel,
    onLostPointerCapture: onPointerCancel, onClickCapture,
  }
}
