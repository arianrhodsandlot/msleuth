import { Database } from 'bun:sqlite'
import fs from 'node:fs'
import { drizzle } from 'drizzle-orm/d1'
import * as schema from '../../src/database/schema.ts'

interface QueryFailure {
  error: unknown
  sql: string
}

export interface D1TestOptions {
  failOnQuery?: (details: { index: number; params: unknown[]; sql: string }) => unknown
  maxBindings?: number
}

export class D1TestDouble {
  readonly bindingCounts: number[] = []
  queryCount = 0
  readonly sqlite = new Database(':memory:')
  readonly statements: { params: unknown[]; sql: string }[] = []
  failure: QueryFailure | undefined
  maxBindings: number
  maxObservedBindings = 0
  rejectedBindings = 0
  readonly failOnQuery: D1TestOptions['failOnQuery']

  constructor({ failOnQuery, maxBindings = 100 }: D1TestOptions = {}) {
    this.failOnQuery = failOnQuery
    this.maxBindings = maxBindings
    const migration = fs
      .readFileSync(new URL('../../src/database/migrations/0000_init.sql', import.meta.url), 'utf8')
      .replaceAll('--> statement-breakpoint', '\n')
    this.sqlite.exec(migration)
  }

  prepare(sql: string) {
    return new D1TestPreparedStatement(this, sql)
  }
}

export class D1TestPreparedStatement {
  private params: unknown[] = []

  constructor(
    private readonly double: D1TestDouble,
    private readonly sql: string,
  ) {}

  bind(...params: unknown[]) {
    if (params.length > this.double.maxBindings) {
      this.double.rejectedBindings += 1
      throw new Error(`D1 statement rejected: ${params.length} bindings exceeds ${this.double.maxBindings}`)
    }
    this.params = params
    this.double.maxObservedBindings = Math.max(this.double.maxObservedBindings, params.length)
    return this
  }

  private execute() {
    const index = this.double.queryCount
    this.double.queryCount += 1
    this.double.bindingCounts.push(this.params.length)
    this.double.statements.push({ params: this.params, sql: this.sql })
    const error = this.double.failOnQuery?.({ index, params: this.params, sql: this.sql })
    if (error !== undefined) {
      this.double.failure = { error, sql: this.sql }
      throw error
    }
  }

  async all() {
    this.execute()
    const results = this.double.sqlite.query(this.sql).all(...(this.params as never[]))
    return { meta: { changes: 0 }, results, success: true }
  }

  async first(column?: string) {
    this.execute()
    const row = this.double.sqlite.query(this.sql).get(...(this.params as never[])) as Record<string, unknown> | null
    if (!row) return null
    return column === undefined ? row : row[column]
  }

  async raw() {
    this.execute()
    return this.double.sqlite.query(this.sql).values(...(this.params as never[]))
  }

  async run() {
    this.execute()
    const result = this.double.sqlite.query(this.sql).run(...(this.params as never[]))
    return { meta: { changes: result.changes }, results: [], success: true }
  }
}

export function createD1TestDB(options: D1TestOptions = {}) {
  const stub = new D1TestDouble(options)
  const db = drizzle(stub as unknown as Parameters<typeof drizzle>[0], { casing: 'snake_case', schema })
  return { db, stub }
}

export function insertLibretroGame(
  stub: D1TestDouble,
  row: {
    compactName?: string
    developer?: string | null
    goodcodesBaseCompactName?: string
    id: string
    md5?: string | null
    name: string | null
    platform: string
    romName?: string | null
    size?: number | null
  },
) {
  const compactName = row.compactName ?? row.name?.toLowerCase().replaceAll(/[^\p{Letter}\p{Mark}\p{Number}]/gu, '') ?? ''
  const goodcodesBaseCompactName = row.goodcodesBaseCompactName ?? compactName
  stub.sqlite
    .query(
      `insert into libretro_games
        (compact_name, developer, goodcodes_base_compact_name, id, md5, name, platform, rom_name, size)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      compactName,
      row.developer ?? null,
      goodcodesBaseCompactName,
      row.id,
      row.md5 ?? null,
      row.name,
      row.platform,
      row.romName ?? null,
      row.size ?? null,
    )
}

export function insertLaunchboxGame(
  stub: D1TestDouble,
  row: {
    compactName?: string
    databaseId: number
    developer?: string | null
    goodcodesBaseCompactName?: string
    name: string
    platform: string
  },
) {
  const compactName = row.compactName ?? row.name.toLowerCase().replaceAll(/[^\p{Letter}\p{Mark}\p{Number}]/gu, '')
  const goodcodesBaseCompactName = row.goodcodesBaseCompactName ?? compactName
  stub.sqlite
    .query(
      `insert into launchbox_games
        (compact_name, database_id, developer, goodcodes_base_compact_name, name, platform)
      values (?, ?, ?, ?, ?, ?)`,
    )
    .run(compactName, row.databaseId, row.developer ?? null, goodcodesBaseCompactName, row.name, row.platform)
}

export function insertLaunchboxAlternateName(
  stub: D1TestDouble,
  row: { compactName: string; databaseId: number; id: string },
) {
  stub.sqlite
    .query(
      `insert into launchbox_game_alternate_names
        (alternate_name, compact_name, database_id, id)
      values (?, ?, ?, ?)`,
    )
    .run(null, row.compactName, row.databaseId, row.id)
}
