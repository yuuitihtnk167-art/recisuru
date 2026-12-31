import { expect, it } from 'vitest'
import { filename, generation, japanTime } from '../../src/backup/archive'

const info = { source: 'test', createdAt: '2026-12-31T05:28:40.000Z', totalParts: 1, totalCount: 4, setId: 'abc' }
it('日本時間の年月日と時刻、更新回数、分冊を先頭から読める', () => {
  expect(filename(info, 1)).toBe('20261231_1428_初版_ReciSuru.zip')
  const update = { ...info, updated: true, createdAt: '2026-12-31T06:30:00.000Z' }
  expect(generation(update)).toBe(1)
  expect(filename(update, 1)).toBe('20261231_1530_更新01_ReciSuru.zip')
  expect(filename(update, 1, true)).toBe('20261231_1530_更新01_ReciSuru_abc.zip')
  const parts = { ...update, generation: 2, createdAt: '2026-12-31T07:45:12.000Z', totalParts: 3 }
  for (const i of [1, 2, 3]) expect(filename(parts, i)).toBe('20261231_1645_0' + i + '-03_更新02_ReciSuru.zip')
  expect(japanTime('2026-12-31T15:01:00Z')).toBe('2027/01/01 00:01')
  expect(filename({ ...parts, generation: 100, totalParts: 101 }, 10)).toContain('010-101_更新100')
})
