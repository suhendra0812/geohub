import { expect, test } from 'vitest'
import { assetRoute } from './assetRoute'

test('an asset opens in the app that shows it, anything else on its details page', () => {
  expect(assetRoute({ id: '1', type: 'map' })).toBe('/apps/map-studio?asset=1')
  expect(assetRoute({ id: '1', type: 'app' })).toBe('/apps/view/1')
  expect(assetRoute({ id: '1', type: 'field' })).toBe('/field/1')
  expect(assetRoute({ id: '1', type: 'dataset' })).toBe('/catalogue/item/1')
})
