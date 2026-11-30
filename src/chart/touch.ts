/**
 * Dragging on touch screens. Two things go wrong there without care:
 *
 * - The charts redraw what is being dragged at every move (the drawing's handles, the position tool's
 *   lines), so the element the finger pressed is soon removed. iOS keeps sending the finger's moves
 *   to that removed element, where they reach nothing, and the drag stops. `holdPointer` routes the
 *   finger's events to an element that stays (the chart's container) until it lifts.
 * - Handles drawn for a mouse (a 12 px circle, a 14 px strip) are hard to hit with a finger.
 *   `coarsePointer()` tells the charts to make their grab areas bigger.
 *
 * The elements that start a drag also need `touch-action: none`, or the browser takes the gesture for
 * scrolling or zooming the page and cancels the drag.
 */

/** The main input is a finger (phones, tablets), not a mouse. */
export function coarsePointer(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/** Sends the pointer's events to `holder` until it is released; returns the release (call it on pointerup / pointercancel). */
export function holdPointer(holder: Element, e: PointerEvent): () => void {
  if (e.pointerType === 'mouse') return () => {};
  try {
    holder.setPointerCapture(e.pointerId);
  } catch {
    return () => {};
  }
  return () => {
    try {
      if (holder.hasPointerCapture(e.pointerId)) holder.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  };
}
