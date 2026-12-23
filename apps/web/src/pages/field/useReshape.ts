// The shape of the feature in the form, drawn on the map. Points are placed with the
// pin in the middle of the map (or GPS), or dragged; the middle of a segment adds one.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { maplibregl } from '../../lib/maplibre'
import {
  addPoint,
  canRemovePoint,
  handlesOf,
  isComplete,
  moveHandle,
  pathsOf,
  removePoint,
  type Handle
} from '../../lib/geometryEdit'

type Pos = [number, number]
type Press = maplibregl.MapMouseEvent | maplibregl.MapTouchEvent

export interface Step {
  geometry: GeoJSON.Geometry
  /** GPS accuracy in metres when a point was placed by GPS, null when it was placed by hand. */
  accuracy?: number | null
  /** The chosen point: buttons move or remove it, and new points come after it. */
  picked: Handle | null
}

export interface Reshape {
  step?: Step
  /** Points can be moved. Off for an existing feature until the officer asks for it. */
  live: boolean
  canUndo: boolean
  canRemove: boolean
  canAdd: boolean
  canMove: boolean
  /** `later`: a change to this geometry made before, in a form that is opened again. */
  begin: (geometry: GeoJSON.Geometry, live: boolean, later?: Step) => void
  goLive: () => void
  end: () => void
  add: (to: Pos, accuracy: number | null) => void
  move: (to: Pos, accuracy: number | null) => void
  remove: () => void
  undo: () => void
  /** The last press was on a point of the shape, so the click after it is not for the map. */
  grabbed: React.RefObject<boolean>
}

/** How far from a point a finger still grabs it, in pixels. */
const REACH = 24
/** Shorter segments show no middle: it would cover the points themselves. */
const MID_ROOM = 48

const same = (a: Handle | null, b: Handle) =>
  !!a && a.path === b.path && a.index === b.index && a.mid === b.mid
/** The middle of a segment becomes the point after it. */
const landed = (h: Handle): Handle => (h.mid ? { ...h, mid: false, index: h.index + 1 } : h)
const outline = (g: GeoJSON.Geometry): GeoJSON.Geometry[] =>
  isComplete(g)
    ? [g]
    : pathsOf(g)
        .filter((p) => p.points.length > 1)
        .map((p) => ({ type: 'LineString', coordinates: p.points }))

export function useReshape(
  mapRef: React.RefObject<maplibregl.Map | null>,
  show: (id: string, fc: GeoJSON.FeatureCollection) => void,
  /** Where a dragged point snaps to; null leaves it under the finger. */
  snap: (p: { x: number; y: number }, g: GeoJSON.Geometry, moving: Handle) => Pos | null,
  onDrop: () => void
): Reshape {
  const [steps, setSteps] = useState<Step[]>([])
  const [live, setLive] = useState(false)
  const grabbed = useRef(false)
  // A sync may bring new layers during a drag: that must not end the drag.
  const snapNow = useRef(snap)
  useEffect(() => {
    snapNow.current = snap
  }, [snap])
  const step: Step | undefined = steps[steps.length - 1]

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
    (s: Step | undefined, on: boolean) =>
      show('field-draft', {
        type: 'FeatureCollection',
        features: s
          ? [
              ...outline(s.geometry).map((geometry): GeoJSON.Feature => ({
                type: 'Feature',
                properties: {},
                geometry
              })),
              ...(on ? handles(s.geometry) : []).map((h): GeoJSON.Feature => ({
                type: 'Feature',
                properties: { role: same(s.picked, h) ? 'picked' : h.mid ? 'mid' : 'point' },
                geometry: { type: 'Point', coordinates: h.at }
              }))
            ]
          : []
      }),
    [show, handles]
  )
  const push = useCallback((next: Step) => setSteps((s) => [...s, next]), [])
  const now = useRef(step)
  useEffect(() => {
    now.current = step
    render(step, live)
  }, [step, live, render])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !live) return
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

    const redraw = () => {
      if (!drag) render(now.current, true)
    }
    const cancel = () => {
      if (!drag) return
      drag = null
      onDrop()
      redraw()
    }
    const down = (e: Press) => {
      const several = 'points' in e && e.points.length > 1
      if ('points' in e) touched = e.originalEvent.timeStamp
      else if (e.originalEvent.timeStamp - touched < 1000) return
      grabbed.current = false
      const geometry = now.current?.geometry
      if (!geometry || several) return cancel()
      let best: { h: Handle; d: number } | null = null
      for (const h of handles(geometry)) {
        const d = map.project(h.at).dist(e.point) + (h.mid ? REACH / 2 : 0)
        if (d <= REACH && (!best || d < best.d)) best = { h, d }
      }
      if (!best) return
      grabbed.current = true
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
      const p = { x: e.point.x + drag.offset.x, y: e.point.y + drag.offset.y }
      const c = map.unproject([p.x, p.y])
      const at = snapNow.current(p, drag.from, drag.handle) ?? [c.lng, c.lat]
      drag.moved = moveHandle(drag.from, drag.handle, at)
      render({ geometry: drag.moved, picked: landed(drag.handle) }, true)
    }
    const up = () => {
      if (!drag) return
      const { handle, from, moved } = drag
      drag = null
      onDrop()
      const picked = landed(handle)
      if (moved) push({ geometry: moved, accuracy: null, picked })
      else if (handle.mid)
        push({ geometry: moveHandle(from, handle, handle.at), accuracy: null, picked })
      // Choosing a point changes nothing, so there is nothing to undo.
      else setSteps((s) => [...s.slice(0, -1), { ...s[s.length - 1], picked }])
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
  }, [mapRef, live, handles, render, push, onDrop])

  return useMemo(() => {
    const g = step?.geometry
    const picked = step?.picked ?? null
    const single = g?.type === 'Point'
    const empty = !!g && pathsOf(g).every((p) => !p.points.length)
    return {
      step,
      live,
      grabbed,
      canUndo: steps.length > 1,
      canRemove: !!g && !!picked && !single && canRemovePoint(g, picked),
      canAdd: live && (empty || (!single && !!picked)),
      canMove: live && !!picked,
      begin: (geometry, on, later) => {
        const own = handlesOf(geometry)
        const first = {
          geometry,
          picked: geometry.type === 'Point' && own.length ? own[0] : null
        }
        setSteps(later ? [first, later] : [first])
        setLive(on)
      },
      goLive: () => setLive(true),
      end: () => {
        setSteps([])
        setLive(false)
      },
      add: (to, accuracy) => {
        if (!g) return
        const { geometry, handle } = addPoint(g, picked, to)
        push({ geometry, accuracy, picked: handle })
      },
      move: (to, accuracy) => {
        if (g && picked)
          push({ geometry: moveHandle(g, picked, to), accuracy, picked: { ...picked, at: to } })
      },
      remove: () => {
        if (!g || !picked) return
        // The one before it is next in line, so a run of points can be taken back.
        const index = Math.max(picked.index - 1, 0)
        const geometry = removePoint(g, picked)
        const next = handlesOf(geometry).find(
          (h) => !h.mid && h.path === picked.path && h.index === index
        )
        push({ geometry, accuracy: null, picked: next ?? null })
      },
      undo: () => setSteps((s) => (s.length > 1 ? s.slice(0, -1) : s))
    }
  }, [step, steps.length, live, push])
}
