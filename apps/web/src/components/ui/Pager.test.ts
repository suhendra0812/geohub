import { describe, expect, it } from 'vitest'
import { pageRange } from './Pager'

describe('pageRange', () => {
  it('cuts a list into pages', () => {
    expect(pageRange(23, 0, 10)).toEqual({ page: 0, last: 2, from: 0, to: 10 })
    expect(pageRange(23, 2, 10)).toEqual({ page: 2, last: 2, from: 20, to: 23 })
  })
  it('has no empty last page', () => expect(pageRange(20, 0, 10).last).toBe(1))
  it('goes to the last page when rows were removed', () =>
    expect(pageRange(20, 2, 10)).toEqual({ page: 1, last: 1, from: 10, to: 20 }))
  it('accepts an empty list', () =>
    expect(pageRange(0, 3, 10)).toEqual({ page: 0, last: 0, from: 0, to: 0 }))
})
