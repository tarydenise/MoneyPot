// SR6 (Announcement Room) video: the tile grid picks columns and rows that
// keep each tile close to 3:4, as in Figure 15.
import { describe, expect, test } from 'vitest'
import { gridFor } from './kitTiles'

describe('tile grid', () => {
  test('a phone puts 2 or 3 members side by side', () => {
    expect(gridFor(2, 343, 210)).toEqual({ cols: 2, rows: 1 })
    expect(gridFor(3, 343, 210)).toEqual({ cols: 3, rows: 1 })
  })
  test('a desktop puts 2 members side by side', () => {
    expect(gridFor(2, 1360, 460)).toEqual({ cols: 2, rows: 1 })
  })
  test('one member fills the area; many members wrap into rows', () => {
    expect(gridFor(1, 343, 210)).toEqual({ cols: 1, rows: 1 })
    expect(gridFor(20, 343, 210).rows).toBeGreaterThan(1)
  })
})
