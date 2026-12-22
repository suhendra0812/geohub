// Editing the shape of one feature on the map: drag a point, drag the middle of a
// segment to add one, or tap a point and place it with the crosshair or GPS.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { maplibregl } from '../../lib/maplibre'
import {
  canRemovePoint,
  handlesOf,
  moveHandle,
  removePoint,
  type Handle
} from '../../lib/geometryEdit'

type Pos = [number, number]
type Press = maplibregl.MapMouseEvent | maplibregl.MapTouchEvent

export interface Step {
  geometry: GeoJSON.Geometry
  /** GPS accuracy in metres when a point was placed by GPS, null when it was placed by hand. */
  accuracy?: number | null
}

/** How far from a point a finger still grabs it, in pixels. */
const REACH = 24
/** Shorter segments show no middle: it would cover the points themselves. */
const MID_ROOM = 48

const same = (a: Handle | null, b: Handle) =>
  !!a && a.path === b.path && a.index === b.index && a.mid === b.mid

export function useReshape(
  mapRef: React.RefObject<maplibregl.Map | null>,
  show: (id: string, fc: GeoJSON.FeatureCollection) => void
) {
  const [steps, setSteps] = useState<Step[] | null>(null)
  const [picked, setPicked] = useState<Handle | null>(null)
  const step = steps?.[steps.length - 1]
  const active = !!steps

  const handles = useCallback(
    (g: GeoJSON.Geometry) => {
      const map = mapRef.current
      const all = handlesOf(g)
      if (!map) return all
      const points = new Map(
        all.filter((h) => !h.mid).map((h) => [`${h.path}:${h.index}`, map.project(h.at)])
      )
      return all.filter(
        (h) => !h.mid || points.get(`${h.path}:${h.index}`)!.dist(map.project(h.at)) * 2 >= MID_ROOM
      )
    },
    [mapRef]
  )
  const render = useCallback(
    (g: GeoJSON.Geometry, selected: Handle | null) =>
      show('field-draft', {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: { role: 'shape' }, geometry: g },
          ...handles(g).map((h): GeoJSON.Feature => ({
            type: 'Feature',
            properties: { role: same(selected, h) ? 'picked' : h.mid ? 'mid' : 'point' },
            geometry: { type: 'Point', coordinates: h.at }
          }))
        ]
      }),
    [show, handles]
  )

  const push = useCallback((next: Step, selected: Handle | null) => {
    setSteps((s) => s && [...s, next])
    setPicked(selected)
  }, [])

  const now = useRef({ step, picked })
  useEffect(() => {
    now.current = { step, picked }
    if (step) render(step.geometry, picked)
  }, [step, picked, render])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !active) return
    let drag: {
      handle: Handle
      from: GeoJSON.Geometry
      /** From the finger to the point, so the point does not jump under it. */
      offset: { x: number; y: number }
      start: maplibregl.Point
      moved: GeoJSON.Geometry | null
    } | null = null

    // After a tap the browser also sends the mouse events of that tap.
    let touched = -Infinity
    const down = (e: Press) => {
      if ('points' in e) touched = e.originalEvent.timeStamp
      else if (e.originalEvent.timeStamp - touched < 1000) return
      const geometry = now.current.step?.geometry
      if (!geometry || ('points' in e && e.points.length > 1)) {
        cancel()
        return
      }
      let best: { h: Handle; d: number } | null = null
      for (const h of handles(geometry)) {
        const d = map.project(h.at).dist(e.point) + (h.mid ? REACH / 2 : 0)
        if (d <= REACH && (!best || d < best.d)) best = { h, d }
      }
      if (!best) return
      e.preventDefault() // the map itself must not pan
      const p = map.project(best.h.at)
      drag = {
        handle: best.h,
        from: geometry,
        offset: { x: p.x - e.point.x, y: p.y - e.point.y },
        start: e.point,
        moved: null
      }
    }
    const move = (e: Press) => {
      if (!drag) return
      if ('points' in e && e.points.length > 1) return cancel()
      // A finger never lies still: a few pixels are a tap.
      if (!drag.moved && drag.start.dist(e.point) < 4) return
      const c = map.unproject([e.point.x + drag.offset.x, e.point.y + drag.offset.y])
      drag.moved = moveHandle(drag.from, drag.handle, [c.lng, c.lat])
      render(drag.moved, landed(drag.handle))
    }
    /** The middle of a segment has become the point after it. */
    const landed = (h: Handle): Handle => (h.mid ? { ...h, mid: false, index: h.index + 1 } : h)
    const up = () => {
      if (!drag) return
      const { handle, from, moved } = drag
      drag = null
      if (moved) push({ geometry: moved, accuracy: null }, landed(handle))
      else if (handle.mid) push({ geometry: moveHandle(from, handle, handle.at) }, landed(handle))
      else setPicked(handle)
    }
    const cancel = () => {
      if (!drag) return
      drag = null
      redraw()
    }
    const redraw = () => {
      const s = now.current
      if (!drag && s.step) render(s.step.geometry, s.picked)
    }
    map.on('mousedown', down)
    map.on('touchstart', down)
    map.on('mousemove', move)
    map.on('touchmove', move)
    map.on('touchcancel', cancel)
    map.on('zoomend', redraw)
    // On the window: the finger may be lifted outside the map.
    window.addEventListener('mouseup', up)
    window.addEventListener('touchend', up)
    return () => {
      map.off('mousedown', down)
      map.off('touchstart', down)
      map.off('mousemove', move)
      map.off('touchmove', move)
      map.off('touchcancel', cancel)
      map.off('zoomend', redraw)
      window.removeEventListener('mouseup', up)
      window.removeEventListener('touchend', up)
    }
  }, [mapRef, active, handles, render, push])

  return useMemo(() => {
    const g = step?.geometry
    // A single point needs no choosing.
    const selected = picked ?? (g?.type === 'Point' ? handlesOf(g)[0] : null)
    return {
      step,
      selected,
      canUndo: (steps?.length ?? 0) > 1,
      canRemove: !!g && !!selected && canRemovePoint(g, selected),
      start: (from: Step) => {
        setPicked(null)
        setSteps([from])
      },
      stop: () => {
        setPicked(null)
        setSteps(null)
      },
      place: (to: Pos, accuracy: number | null) => {
        if (g && selected) push({ geometry: moveHandle(g, selected, to), accuracy }, picked)
      },
      remove: () => {
        if (g && selected) push({ geometry: removePoint(g, selected), accuracy: null }, null)
      },
      undo: () => {
        setPicked(null)
        setSteps((s) => (s && s.length > 1 ? s.slice(0, -1) : s))
      }
    }
  }, [step, steps, picked, push])
}
