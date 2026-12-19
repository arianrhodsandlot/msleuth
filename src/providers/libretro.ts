import path from 'node:path'
import { and, inArray, or, sql } from 'drizzle-orm'
import { compact } from 'es-toolkit'
import { parse } from 'goodcodes-parser'
import { platformMap } from '../constants/platform.ts'
import type { DB } from '../database/index.ts'
import { libretroGameTable } from '../database/schema.ts'
import type { ROMFile } from '../types/file.ts'
import {
  chunkLookupFilters,
  createQueryTracker,
  executeQuery,
  getCompactName,
  MAX_SQL_BINDINGS,
  type QueryTracker,
} from '../utils.ts'

export class LibretroProvider {
  private readonly db: DB

  constructor({ db }: { db: DB }) {
    this.db = db
  }

  async identify(platform: string, files: ROMFile[], tracker: QueryTracker = createQueryTracker()) {
    const md5Results = await this.identifyByColumns(platform, files, ['md5'], tracker)
    if (md5Results.every(Boolean)) {
      return md5Results
    }

    const arcadeNameColumns = ['romName'] as const
    const generalNameColumns = ['romName', 'name', 'compactName', 'goodcodesBaseCompactName'] as const
    const nameColumns = platform === 'arcade' ? arcadeNameColumns : generalNameColumns

    const missingIndices: number[] = []
    const missingFiles: ROMFile[] = []
    for (let index = 0; index < files.length; index += 1) {
      if (!md5Results[index]) {
        missingIndices.push(index)
        missingFiles.push(files[index]!)
      }
    }

    const nameResults = await this.identifyByColumns(platform, missingFiles, nameColumns, tracker)
    const mergedNameResults = Array.from<null | (typeof nameResults)[number]>({ length: files.length }).fill(null)
    for (let index = 0; index < nameResults.length; index += 1) {
      mergedNameResults[missingIndices[index]!] = nameResults[index] ?? null
    }

    return files.map((file, index) => md5Results[index] || mergedNameResults[index])
  }

  private static getExtendedFiles(files: ROMFile[]) {
    const extendedFiles = files.map((file) => {
      const { name } = path.parse(file.name || '')
      const compactName = getCompactName(name)
      const goodcodesBaseCompactName = getCompactName(parse(`0 - ${name}`).rom)
      return { ...file, compactName, goodcodesBaseCompactName, name, romName: file.name }
    })

    return extendedFiles
  }

  private async identifyByColumns(
    platform: string,
    files: ROMFile[],
    columns: readonly ('compactName' | 'goodcodesBaseCompactName' | 'md5' | 'name' | 'romName')[],
    tracker: QueryTracker,
  ) {
    const extendedFiles = LibretroProvider.getExtendedFiles(files)

    const filters = columns.map((column) => ({
      column: libretroGameTable[column],
      values: extendedFiles.map(({ [column]: value }) => value || '').filter(Boolean),
    }))
    const validFilters = filters.filter(({ values }) => values.length)
    if (validFilters.length === 0) {
      return Array.from<null>({ length: files.length }).fill(null)
    }

    const arcadeLibretroPlatforms = ['MAME', 'MAME 2003-Plus', 'FBNeo - Arcade Games']
    const libretroPlatforms =
      platform === 'arcade' ? arcadeLibretroPlatforms : compact([platformMap[platform]?.libretroName])
    if (libretroPlatforms.length === 0) {
      return Array.from<null>({ length: files.length }).fill(null)
    }

    const chunks = chunkLookupFilters(validFilters, MAX_SQL_BINDINGS - libretroPlatforms.length)
    const rowsByRowId = new Map<number, LibretroRow>()

    for (const chunk of chunks) {
      const query = this.db
        .select({ rowId: sql<number>`rowid`, game: libretroGameTable })
        .from(libretroGameTable)
        .where(
          and(
            or(...chunk.filters.map(({ column, values }) => inArray(column, values))),
            inArray(libretroGameTable.platform, libretroPlatforms),
          ),
        )

      const rows = await executeQuery(this.db, query, {
        batchSize: chunk.valueCount,
        bindings: chunk.valueCount + libretroPlatforms.length,
        provider: 'libretro',
        stage: columns.length === 1 ? columns[0] : 'name',
        tracker,
      })
      for (const { rowId, game } of rows) {
        rowsByRowId.set(rowId, game)
      }
    }

    // SQLite breaks ties in each lookup index by rowid, not by the game's hash.
    const rows = [...rowsByRowId].sort(([left], [right]) => left - right).map(([, game]) => game)

    return extendedFiles.map((extendedFile) => {
      for (const column of columns) {
        const result = rows.find(({ [column]: value }) => value === extendedFile[column])
        if (result) {
          return result
        }
      }
      return null
    })
  }
}

type LibretroRow = typeof libretroGameTable.$inferSelect
