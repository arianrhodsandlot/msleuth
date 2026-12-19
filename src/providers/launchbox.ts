import path from 'node:path'
import { and, type Column, eq, inArray, or, type SQL } from 'drizzle-orm'
import { parse } from 'goodcodes-parser'
import { platformMap, type PlatformName } from '../constants/platform.ts'
import type { DB } from '../database/index.ts'
import { launchboxGameAlternateNameTable, launchboxGameTable } from '../database/schema.ts'
import type { ROMFile } from '../types/file.ts'
import {
  chunkLookupFilters,
  createQueryTracker,
  executeQuery,
  getCompactName,
  MAX_SQL_BINDINGS,
  type QueryTracker,
  restoreTitleForSorting,
} from '../utils.ts'

export class LaunchboxProvider {
  private db: DB

  constructor({ db }: { db: DB }) {
    this.db = db
  }

  async identify(platform: string, files: ROMFile[], tracker: QueryTracker = createQueryTracker()) {
    const platformLaunchboxName = platformMap[platform as PlatformName]?.launchboxName
    if (!platformLaunchboxName) {
      return Array.from<null>({ length: files.length }).fill(null)
    }

    const extendedFiles = await this.getExtendedFiles(files, tracker)

    const columns = ['compactName', 'goodcodesBaseCompactName'] as const

    interface Filter {
      buildCondition?: (values: (number | string)[]) => SQL
      column: Column
      values: (number | string)[]
    }
    const filters: Filter[] = columns.map((column) => ({
      column: launchboxGameTable[column],
      values: extendedFiles.map(({ [column]: value }) => value || '').filter(Boolean),
    }))

    const alternateDatabaseIds = [...new Set(extendedFiles.flatMap(({ alternateDatabaseIds }) => alternateDatabaseIds))]
    if (alternateDatabaseIds.length > 0) {
      const alternateCompactNames = [
        ...new Set(
          extendedFiles
            .filter(({ alternateDatabaseIds }) => alternateDatabaseIds.length > 0)
            .map(({ compactName }) => compactName),
        ),
      ]
      if (alternateCompactNames.length < alternateDatabaseIds.length) {
        filters.push({
          buildCondition: (values) =>
            inArray(
              launchboxGameTable.databaseId,
              this.db
                .select({ databaseId: launchboxGameAlternateNameTable.databaseId })
                .from(launchboxGameAlternateNameTable)
                .where(inArray(launchboxGameAlternateNameTable.compactName, values as string[])),
            ),
          column: launchboxGameAlternateNameTable.compactName,
          values: alternateCompactNames,
        })
      } else {
        filters.push({ column: launchboxGameTable.databaseId, values: alternateDatabaseIds })
      }
    }

    const validFilters = filters.filter(({ values }) => values.length)
    if (validFilters.length === 0) {
      return Array.from<null>({ length: files.length }).fill(null)
    }

    const chunks = chunkLookupFilters(validFilters, MAX_SQL_BINDINGS - 1)
    const rowsByDatabaseId = new Map<number, LaunchboxGameRow>()

    for (const chunk of chunks) {
      const query = this.db
        .select()
        .from(launchboxGameTable)
        .where(
          and(
            or(
              ...chunk.filters.map(({ buildCondition, column, values }) =>
                buildCondition ? buildCondition(values) : inArray(column, values),
              ),
            ),
            eq(launchboxGameTable.platform, platformLaunchboxName),
          ),
        )

      const rows = await executeQuery(this.db, query, {
        batchSize: chunk.valueCount,
        bindings: chunk.valueCount + 1,
        provider: 'launchbox',
        stage: 'games',
        tracker,
      })
      for (const row of rows) {
        if (!rowsByDatabaseId.has(row.databaseId)) {
          rowsByDatabaseId.set(row.databaseId, row)
        }
      }
    }

    const rows = [...rowsByDatabaseId.values()].sort((left, right) => left.databaseId - right.databaseId)

    return extendedFiles.map((extendedFile) => {
      for (const column of columns) {
        const result = rows.find(({ [column]: value }) => value === extendedFile[column])
        if (result) {
          return result
        }

        const alternateResult = rows.find(({ databaseId }) => extendedFile.alternateDatabaseIds.includes(databaseId))
        if (alternateResult) {
          return alternateResult
        }
      }
      return null
    })
  }

  private async getExtendedFiles(files: ROMFile[], tracker: QueryTracker) {
    if (files.length === 0) {
      return []
    }

    const extendedFiles = files.map((file) => {
      const alternateDatabaseIds: number[] = []
      const baseName = path.parse(file.name || '').name
      const restoredBaseName = restoreTitleForSorting(parse(`0 - ${baseName}`).rom)
      const compactName = file.compactName || getCompactName(restoredBaseName)
      const goodcodes = parse(`0 - ${restoredBaseName}`)
      const goodcodesBaseName = goodcodes.rom
      const goodcodesBaseCompactName = file.goodcodesBaseCompactName || getCompactName(goodcodesBaseName)
      return { ...file, alternateDatabaseIds, baseName, compactName, goodcodesBaseCompactName, restoredBaseName }
    })

    const chunks = chunkLookupFilters(
      [
        {
          column: launchboxGameAlternateNameTable.compactName,
          values: extendedFiles.map(({ compactName }) => compactName),
        },
      ],
      MAX_SQL_BINDINGS,
    )

    const rows: LaunchboxAlternateNameRow[] = []
    for (const chunk of chunks) {
      const query = this.db
        .select()
        .from(launchboxGameAlternateNameTable)
        .where(
          or(...chunk.filters.map(({ column, values }) => inArray(column, values))),
        )

      const chunkRows = await executeQuery(this.db, query, {
        batchSize: chunk.valueCount,
        bindings: chunk.valueCount,
        provider: 'launchbox',
        stage: 'alternateNames',
        tracker,
      })
      rows.push(...chunkRows)
    }

    for (const row of rows) {
      for (const extendedFile of extendedFiles) {
        if (row.compactName === extendedFile.compactName && row.databaseId) {
          extendedFile.alternateDatabaseIds.push(row.databaseId)
        }
      }
    }

    return extendedFiles
  }
}

type LaunchboxGameRow = typeof launchboxGameTable.$inferSelect
type LaunchboxAlternateNameRow = typeof launchboxGameAlternateNameTable.$inferSelect
