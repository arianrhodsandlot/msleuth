import { describe, expect, test } from 'bun:test'
import { identify } from '../src/controllers/identify.ts'
import { createQueryTracker, DatabaseQueryError } from '../src/utils.ts'
import {
  createD1TestDB,
  insertLaunchboxAlternateName,
  insertLaunchboxGame,
  insertLibretroGame,
} from './helpers/d1.ts'

const nesLibretroPlatform = 'Nintendo - Nintendo Entertainment System'
const nesLaunchboxPlatform = 'Nintendo Entertainment System'

describe('identify', () => {
  test('identify with name', async () => {
    const metadata = await identify('nes', [{ name: 'Contra (USA).zip' }, { name: 'Contra (USA) [!].zip' }])
    expect(metadata).toMatchObject([
      { launchbox: { databaseId: 1258 }, libretro: { id: 'cd20571925105ecc00859b0160f1fd81f1be2bab' } },
      { launchbox: { databaseId: 1258 }, libretro: { id: 'cd20571925105ecc00859b0160f1fd81f1be2bab' } },
    ])
  })

  test('identify with md5', async () => {
    const metadata = await identify('nes', [
      {
        md5: 'cdf73714ff3ef47f4eeb2b71707be2a0',
        name: 'Super Mario Bros. (USA).zip', // a wrong name
      },
    ])
    expect(metadata).toMatchObject([
      { launchbox: { databaseId: 1258 }, libretro: { id: '347754bc836f5859323c4d2638410c13d821b3e9' } },
    ])
  })

  test('batched results match small-request behavior for mixed lookups', async () => {
    const { db, stub } = createD1TestDB()

    insertLibretroGame(stub, {
      developer: 'MD5 Developer',
      id: 'lr-md5',
      md5: 'md5-hit-001',
      name: 'MD5 Game',
      platform: nesLibretroPlatform,
      romName: 'MD5 Game (USA).nes',
      size: 1024,
    })
    insertLibretroGame(stub, {
      developer: 'Filename Developer',
      id: 'lr-filename',
      md5: 'filename-md5',
      name: 'Filename Game',
      platform: nesLibretroPlatform,
      romName: 'Different ROM Name.nes',
      size: 2048,
    })
    insertLibretroGame(stub, {
      compactName: 'compactmatch',
      developer: 'Compact Developer',
      goodcodesBaseCompactName: 'compactmatch',
      id: 'lr-compact',
      name: 'Different Compact Name',
      platform: nesLibretroPlatform,
      romName: 'Different Compact ROM Name.nes',
      size: 4096,
    })
    insertLibretroGame(stub, {
      id: 'lr-dup',
      md5: 'duplicate-md5',
      name: 'Duplicate Game',
      platform: nesLibretroPlatform,
      romName: 'Duplicate Game.nes',
      size: 8192,
    })
    insertLibretroGame(stub, {
      id: 'lr-wrong-platform',
      name: 'Platform Filtered Game',
      platform: 'Nintendo - Game Boy',
      romName: 'Platform Filtered Game.nes',
    })

    insertLaunchboxGame(stub, {
      compactName: 'md5game',
      databaseId: 101,
      developer: 'LaunchBox MD5 Developer',
      goodcodesBaseCompactName: 'md5game',
      name: 'MD5 Game',
      platform: nesLaunchboxPlatform,
    })
    insertLaunchboxGame(stub, {
      compactName: 'filenamegame',
      databaseId: 102,
      developer: 'LaunchBox Filename Developer',
      goodcodesBaseCompactName: 'filenamegame',
      name: 'Filename Game',
      platform: nesLaunchboxPlatform,
    })
    insertLaunchboxGame(stub, {
      compactName: 'unrelatedalias',
      databaseId: 103,
      developer: 'LaunchBox Alias Developer',
      goodcodesBaseCompactName: 'unrelatedalias',
      name: 'Alias Game',
      platform: nesLaunchboxPlatform,
    })
    insertLaunchboxGame(stub, {
      compactName: 'duplicategame',
      databaseId: 104,
      developer: 'LaunchBox Duplicate Developer',
      goodcodesBaseCompactName: 'duplicategame',
      name: 'Duplicate Game',
      platform: nesLaunchboxPlatform,
    })
    insertLaunchboxGame(stub, {
      compactName: 'directmatch',
      databaseId: 105,
      developer: 'LaunchBox Direct Developer',
      goodcodesBaseCompactName: 'directmatch',
      name: 'Direct Match',
      platform: nesLaunchboxPlatform,
    })
    insertLaunchboxGame(stub, {
      compactName: 'alternateid',
      databaseId: 106,
      developer: 'LaunchBox Alternate Developer',
      goodcodesBaseCompactName: 'alternateid',
      name: 'Alternate Match',
      platform: nesLaunchboxPlatform,
    })
    insertLaunchboxGame(stub, {
      compactName: 'wrongplatformgame',
      databaseId: 107,
      name: 'Wrong Platform Game',
      platform: 'Game Boy',
    })
    insertLaunchboxAlternateName(stub, { compactName: 'aliasonly', databaseId: 103, id: 'alt-alias' })
    insertLaunchboxAlternateName(stub, { compactName: 'directmatch', databaseId: 106, id: 'alt-direct' })

    const files = [
      { md5: 'md5-hit-001', name: 'Wrong Name (USA).zip' },
      { name: 'Filename Game.nes' },
      { name: 'Compact Match.nes' },
      { name: 'Alias Only.nes' },
      { md5: 'duplicate-md5', name: 'Duplicate Game.nes' },
      { name: 'Duplicate Game.nes' },
      { name: 'Direct Match.nes' },
      { name: 'Platform Filtered Game.nes' },
      { name: 'Completely Missing.nes' },
    ]

    const batchResults = await identify('nes', files, { db: db as never })
    const smallRequestResults = []
    for (const file of files) {
      const [result] = await identify('nes', [file], { db: db as never })
      if (!result) throw new Error('Expected a result for a single-file identify request')
      smallRequestResults.push(result)
    }

    expect(batchResults).toEqual(smallRequestResults)
    expect(batchResults).toHaveLength(files.length)
    expect(batchResults.map(({ launchbox }) => launchbox?.databaseId ?? null)).toEqual([
      101, 102, null, 103, 104, 104, 105, null, null,
    ])
    expect(batchResults.map(({ libretro }) => libretro?.id ?? null)).toEqual([
      'lr-md5',
      'lr-filename',
      'lr-compact',
      null,
      'lr-dup',
      'lr-dup',
      null,
      null,
      null,
    ])
    expect(batchResults[0]!.libretro).toMatchObject({
      developer: 'MD5 Developer',
      md5: 'md5-hit-001',
      name: 'MD5 Game',
      platform: nesLibretroPlatform,
      size: 1024,
    })
    expect(batchResults[0]!.launchbox).toMatchObject({
      databaseId: 101,
      developer: 'LaunchBox MD5 Developer',
      name: 'MD5 Game',
      platform: nesLaunchboxPlatform,
    })
    expect(batchResults[6]!.launchbox?.databaseId).toBe(105)
    expect(stub.rejectedBindings).toBe(0)
    expect(stub.maxObservedBindings).toBeLessThanOrEqual(100)
  })

  test('preserves the original arcade match and LaunchBox metadata for alexkida.zip', async () => {
    const [result] = await identify('arcade', [{ name: 'alexkida.zip' }])
    expect(result).toMatchObject({
      launchbox: { databaseId: 16790 },
      libretro: { name: 'Alex Kidd: The Lost Stars (set 2)', platform: 'MAME 2003-Plus' },
    })
    expect(result?.libretro).not.toHaveProperty('rowId')
  })

  test('batched arcade results match small-request behavior', async () => {
    const { db, stub } = createD1TestDB()

    insertLibretroGame(stub, {
      id: 'lr-arcade-1',
      name: 'Metal Slug',
      platform: 'FBNeo - Arcade Games',
      romName: 'mslug.zip',
      size: 100,
    })
    insertLibretroGame(stub, {
      id: 'lr-arcade-2',
      name: 'Neo Turf Masters',
      platform: 'MAME 2003-Plus',
      romName: 'turfmast.zip',
      size: 200,
    })
    insertLibretroGame(stub, {
      id: 'lr-arcade-wrong-platform',
      name: 'Not Arcade',
      platform: nesLibretroPlatform,
      romName: 'notarcade.zip',
    })
    insertLaunchboxGame(stub, {
      compactName: 'metalslug',
      databaseId: 201,
      developer: 'SNK',
      goodcodesBaseCompactName: 'metalslug',
      name: 'Metal Slug',
      platform: 'Arcade',
    })
    insertLaunchboxGame(stub, {
      compactName: 'neoturfmasters',
      databaseId: 202,
      goodcodesBaseCompactName: 'neoturfmasters',
      name: 'Neo Turf Masters',
      platform: 'Arcade',
    })

    const files = [
      { name: 'mslug.zip' },
      { name: 'turfmast.zip' },
      { name: 'mslug.zip' },
      { name: 'unknown.zip' },
      { name: 'notarcade.zip' },
    ]
    const batchResults = await identify('arcade', files, { db: db as never })
    const smallRequestResults = []
    for (const file of files) {
      const [result] = await identify('arcade', [file], { db: db as never })
      if (!result) throw new Error('Expected a result for a single-file arcade identify request')
      smallRequestResults.push(result)
    }

    expect(batchResults).toEqual(smallRequestResults)
    expect(batchResults).toHaveLength(files.length)
    expect(batchResults.map(({ libretro }) => libretro?.id ?? null)).toEqual([
      'lr-arcade-1',
      'lr-arcade-2',
      'lr-arcade-1',
      null,
      null,
    ])
    expect(batchResults.map(({ launchbox }) => launchbox?.databaseId ?? null)).toEqual([201, 202, 201, null, null])
    expect(stub.rejectedBindings).toBe(0)
    expect(stub.maxObservedBindings).toBeLessThanOrEqual(100)
  })

  test.each([24, 25, 50, 500])('matches %i populated files through D1', async (count) => {
    const { db, stub } = createD1TestDB()
    const padLength = String(count).length
    const files = []
    const expectedLibretroIds = []
    const expectedLaunchboxIds = []

    for (let index = 1; index <= count; index += 1) {
      const number = String(index).padStart(Math.max(3, padLength), '0')
      const name = `Batch Game ${number}`
      const compactName = `batchgame${number}`
      insertLibretroGame(stub, {
        developer: `Libretro Dev ${number}`,
        id: `lr-${number}`,
        md5: `missing-md5-${number}`,
        name,
        platform: nesLibretroPlatform,
        romName: `${name} (Rev 1).nes`,
        size: index,
      })
      insertLaunchboxGame(stub, {
        compactName,
        databaseId: 1000 + index,
        developer: `LaunchBox Dev ${number}`,
        goodcodesBaseCompactName: compactName,
        name,
        platform: nesLaunchboxPlatform,
      })
      files.push({ md5: `wrong-md5-${number}`, name: `${name}.nes` })
      expectedLibretroIds.push(`lr-${number}`)
      expectedLaunchboxIds.push(1000 + index)
    }

    const tracker = createQueryTracker()
    const results = await identify('nes', files, { db: db as never, tracker })
    expect(results).toHaveLength(count)
    expect(results.map(({ libretro }) => libretro?.id ?? null)).toEqual(expectedLibretroIds)
    expect(results.map(({ launchbox }) => launchbox?.databaseId ?? null)).toEqual(expectedLaunchboxIds)
    expect(results[0]!.libretro).toMatchObject({
      developer: 'Libretro Dev 001',
      id: 'lr-001',
      md5: 'missing-md5-001',
      name: 'Batch Game 001',
      platform: nesLibretroPlatform,
      size: 1,
    })
    expect(results.at(-1)!.launchbox).toMatchObject({
      databaseId: 1000 + count,
      developer: `LaunchBox Dev ${String(count).padStart(Math.max(3, padLength), '0')}`,
      name: `Batch Game ${String(count).padStart(Math.max(3, padLength), '0')}`,
      platform: nesLaunchboxPlatform,
    })
    expect(stub.rejectedBindings).toBe(0)
    expect(stub.maxObservedBindings).toBeLessThanOrEqual(100)
    expect(Math.max(...stub.bindingCounts)).toBeLessThanOrEqual(100)
    expect(tracker.queries).toBe(stub.queryCount)
    expect(tracker.maxBindings).toBe(Math.max(...stub.bindingCounts))
    expect(stub.queryCount).toBeLessThanOrEqual(50)
  })

  test.each([24, 25, 50, 500])('returns nulls for %i unmatched files through D1', async (count) => {
    const { db, stub } = createD1TestDB()
    const files = Array.from({ length: count }, (_, index) => ({
      md5: `absent-md5-${index}`,
      name: `Missing Game ${index}.nes`,
    }))

    const results = await identify('nes', files, { db: db as never })
    expect(results).toHaveLength(count)
    expect(results.every(({ launchbox, libretro }) => launchbox === null && libretro === null)).toBe(true)
    expect(stub.rejectedBindings).toBe(0)
    expect(stub.maxObservedBindings).toBeLessThanOrEqual(100)
    expect(Math.max(...stub.bindingCounts)).toBeLessThanOrEqual(100)
    expect(stub.queryCount).toBeLessThanOrEqual(50)
  })

  test('chunks alternate IDs that expand beyond 100 per file', async () => {
    const { db, stub } = createD1TestDB()
    const alternateNameCount = 150
    const targetId = 9000 + alternateNameCount

    for (let index = 0; index < alternateNameCount; index += 1) {
      insertLaunchboxAlternateName(stub, {
        compactName: 'aliasjackpot',
        databaseId: 9000 + index,
        id: `alt-${index}`,
      })
    }
    insertLaunchboxAlternateName(stub, {
      compactName: 'aliasjackpot',
      databaseId: targetId,
      id: 'alt-target',
    })
    insertLaunchboxGame(stub, {
      compactName: 'targetgame',
      databaseId: targetId,
      developer: 'Target Developer',
      goodcodesBaseCompactName: 'targetgame',
      name: 'Target Game',
      platform: nesLaunchboxPlatform,
    })

    const results = await identify('nes', [{ name: 'Alias Jackpot.nes' }], { db: db as never })
    expect(results).toHaveLength(1)
    expect(results[0]!.libretro).toBeNull()
    expect(results[0]!.launchbox).toMatchObject({
      databaseId: targetId,
      developer: 'Target Developer',
      name: 'Target Game',
      platform: nesLaunchboxPlatform,
    })
    expect(stub.rejectedBindings).toBe(0)
    expect(stub.maxObservedBindings).toBeLessThanOrEqual(100)
    expect(Math.max(...stub.bindingCounts)).toBeLessThanOrEqual(100)
    expect(stub.queryCount).toBeGreaterThan(1)
  })

  test('propagates database failures and logs without leaking filenames or hashes', async () => {
    const secretName = 'Secret Filename Game.nes'
    const secretMd5 = 'deadbeefsecretmd5'
    const { db, stub } = createD1TestDB({
      failOnQuery: () => new Error('simulated database outage'),
    })
    const originalError = console.error
    const logged: string[] = []
    console.error = (...args: unknown[]) => {
      logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    }

    let caughtError: unknown
    try {
      await identify('nes', [{ md5: secretMd5, name: secretName }], { db: db as never })
    } catch (error) {
      caughtError = error
    } finally {
      console.error = originalError
    }

    expect(stub.statements).toHaveLength(1)
    expect(stub.statements[0]!.params).toContain(secretMd5)
    expect(logged.length).toBeGreaterThan(0)
    const allLogs = logged.join('\n')
    expect(allLogs).toContain('libretro')
    expect(allLogs).toContain('md5')
    expect(allLogs).toContain('batchSize')
    expect(allLogs).toContain('DrizzleQueryError')
    expect(allLogs).not.toContain('simulated database outage')
    expect(allLogs).not.toContain(secretName)
    expect(allLogs).not.toContain(secretMd5)
    expect(stub.failure?.error instanceof Error ? stub.failure.error.message : '').toBe('simulated database outage')
    expect(caughtError).toBeInstanceOf(DatabaseQueryError)
    expect(String(caughtError)).not.toContain(secretName)
    expect(String(caughtError)).not.toContain(secretMd5)
    expect((caughtError as Error).stack).not.toContain(secretName)
    expect((caughtError as Error).stack).not.toContain(secretMd5)
  })

  test('uses a deterministic Libretro tie-break regardless of chunking', async () => {
    const insertOrderingFixture = (stub: ReturnType<typeof createD1TestDB>['stub']) => {
      insertLibretroGame(stub, {
        compactName: 'xy',
        goodcodesBaseCompactName: 'xy',
        id: 'X Y',
        name: 'X Y',
        platform: nesLibretroPlatform,
        romName: 'X Y.nes',
      })
      insertLibretroGame(stub, {
        compactName: 'xy',
        goodcodesBaseCompactName: 'xy',
        id: 'X-Y',
        name: 'X-Y',
        platform: nesLibretroPlatform,
        romName: 'X-Y.nes',
      })
    }

    const small = createD1TestDB()
    insertOrderingFixture(small.stub)
    const smallFiles = [{ name: 'XY.nes' }, { name: 'X-Y.nes' }, { name: 'X Y.nes' }]
    const smallResult = await identify('nes', smallFiles, { db: small.db as never })
    expect(smallResult.map(({ libretro }) => libretro?.id ?? null)).toEqual(['X Y', 'X-Y', 'X Y'])
    expect(small.stub.rejectedBindings).toBe(0)
    expect(small.stub.maxObservedBindings).toBeLessThanOrEqual(100)

    const large = createD1TestDB()
    insertOrderingFixture(large.stub)
    const fillerFiles = Array.from({ length: 98 }, (_, index) => ({
      name: `Filler${index}.nes`,
    }))
    const largeFiles = [{ name: 'XY.nes' }, { name: 'X-Y.nes' }, ...fillerFiles, { name: 'X Y.nes' }]
    const largeResult = await identify('nes', largeFiles, { db: large.db as never })
    expect(largeResult).toHaveLength(101)
    expect(largeResult[0]!.libretro?.id).toBe('X Y')
    expect(largeResult[1]!.libretro?.id).toBe('X-Y')
    expect(largeResult.at(-1)!.libretro?.id).toBe('X Y')
    expect(large.stub.rejectedBindings).toBe(0)
    expect(large.stub.maxObservedBindings).toBeLessThanOrEqual(100)
  })

  test('prefers the lowest database ID regardless of chunking', async () => {
    const insertOrderingFixture = (stub: ReturnType<typeof createD1TestDB>['stub']) => {
      insertLaunchboxGame(stub, {
        compactName: 'game200',
        databaseId: 200,
        goodcodesBaseCompactName: 'game200',
        name: 'Game 200',
        platform: nesLaunchboxPlatform,
      })
      insertLaunchboxGame(stub, {
        compactName: 'game100',
        databaseId: 100,
        goodcodesBaseCompactName: 'game100',
        name: 'Game 100',
        platform: nesLaunchboxPlatform,
      })
      insertLaunchboxAlternateName(stub, { compactName: 'orderalias', databaseId: 200, id: 'alt-200' })
      insertLaunchboxAlternateName(stub, { compactName: 'orderalias', databaseId: 100, id: 'alt-100' })
    }

    const single = createD1TestDB()
    insertOrderingFixture(single.stub)
    const singleResult = await identify('nes', [{ name: 'Order Alias.nes' }], { db: single.db as never })
    expect(singleResult[0]!.launchbox?.databaseId).toBe(100)

    const batched = createD1TestDB()
    insertOrderingFixture(batched.stub)
    const fillerFiles = Array.from({ length: 48 }, (_, index) => ({
      name: `Unrelated Filler ${String(index + 1).padStart(2, '0')}.nes`,
    }))
    const batchedResult = await identify('nes', [{ name: 'Order Alias.nes' }, ...fillerFiles], {
      db: batched.db as never,
    })
    expect(batchedResult).toHaveLength(49)
    expect(batchedResult[0]!.launchbox?.databaseId).toBe(100)
    expect(batched.stub.rejectedBindings).toBe(0)
    expect(batched.stub.maxObservedBindings).toBeLessThanOrEqual(100)
  })

  test('stays within 50 queries for 500 unmatched MD5s plus 783 distinct alternate IDs', async () => {
    const { db, stub } = createD1TestDB()
    const count = 500
    const files = []
    let alternateId = 100_000
    const firstAlternateId = alternateId

    for (let index = 1; index <= count; index += 1) {
      const number = String(index).padStart(3, '0')
      const name = `Combo Game ${number}`
      const compactName = `combogame${number}`
      files.push({ md5: `combo-missing-md5-${number}`, name: `${name}.nes` })
      const alternateCount = index <= 283 ? 2 : 1
      for (let alternateIndex = 0; alternateIndex < alternateCount; alternateIndex += 1) {
        insertLaunchboxAlternateName(stub, {
          compactName,
          databaseId: alternateId,
          id: `combo-alt-${alternateId}`,
        })
        alternateId += 1
      }
    }
    expect(alternateId - firstAlternateId).toBe(783)
    insertLaunchboxGame(stub, {
      compactName: 'onlyviaalias',
      databaseId: firstAlternateId,
      developer: 'Combined Fixture Developer',
      goodcodesBaseCompactName: 'onlyviaalias',
      name: 'Only Via Alias',
      platform: nesLaunchboxPlatform,
    })

    const tracker = createQueryTracker()
    const results = await identify('nes', files, { db: db as never, tracker })
    expect(results).toHaveLength(count)
    expect(results[0]!.launchbox?.databaseId).toBe(firstAlternateId)
    expect(results[1]!.launchbox).toBeNull()
    expect(stub.rejectedBindings).toBe(0)
    expect(stub.maxObservedBindings).toBeLessThanOrEqual(100)
    expect(Math.max(...stub.bindingCounts)).toBeLessThanOrEqual(100)
    expect(tracker.queries).toBe(stub.queryCount)
    expect(stub.queryCount).toBeLessThanOrEqual(50)
  })
})
