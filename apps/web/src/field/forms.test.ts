import { expect, it } from 'vitest'
import { point } from '../test/fieldServer'
import { dropForm, dropFormsOf, keepForm, savedForms, type SavedForm } from './forms'

const form = (key: string, deploymentId: string, at: string): SavedForm => ({
  key,
  deploymentId,
  layerId: 'l1',
  title: 'Hidran',
  draft: { id: null, geometry: null, props: {} },
  values: { nama: key },
  photos: [new File(['isi'], 'foto.jpg', { type: 'image/jpeg' })],
  step: { geometry: point(107, -6), accuracy: 3.2, picked: null },
  storedId: null,
  at
})

it('keeps forms with their photos and shape, per map, until they are dropped', async () => {
  await keepForm(form('a', 'A', '2026-01-01'))
  await keepForm(form('b', 'B', '2026-01-02'))
  await keepForm(form('c', 'A', '2026-01-03'))
  await keepForm({ ...form('a', 'A', '2026-01-04'), values: { nama: 'a2' } })
  expect((await savedForms()).map((f) => f.key)).toEqual(['a', 'c', 'b'])
  const [a] = await savedForms('A')
  expect(a).toMatchObject({ values: { nama: 'a2' }, step: { accuracy: 3.2 } })
  expect(await a.photos[0].text()).toBe('isi')
  await dropForm('a')
  expect((await savedForms('A')).map((f) => f.key)).toEqual(['c'])
  await dropFormsOf('A')
  expect((await savedForms()).map((f) => f.key)).toEqual(['b'])
})
