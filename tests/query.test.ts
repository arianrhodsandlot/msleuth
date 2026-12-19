import { describe, expect, test } from 'bun:test'
import { query } from '../src/controllers/query.ts'

describe('query', () => {
  test('query', async () => {
    const metadata = await query([
      {
        launchboxId: 140,
        libretroId: 'f9cdb2326feed8f40eb50940e3cae3feea41d82f',
      },
    ])
    expect(metadata).toMatchObject([
      {
        launchbox: { name: 'Super Mario Bros.' },
        libretro: { name: 'Super Mario Bros. (World)' },
      },
    ])
  })
})
