import { DrizzleQueryError, type Column, type SQL } from 'drizzle-orm'
import json5 from 'json5'
import type { DB } from './database/index.ts'

export const MAX_SQL_BINDINGS = 100

export interface QueryTracker {
  maxBindings: number
  queries: number
}

export interface QueryMetadata {
  batchSize?: number
  bindings?: number
  provider?: string
  stage?: string
  tracker?: QueryTracker
}

export interface LookupFilter {
  buildCondition?: (values: (number | string)[]) => SQL
  column: Column
  values: (number | string)[]
}

export interface LookupChunk {
  filters: { buildCondition?: (values: (number | string)[]) => SQL; column: Column; values: (number | string)[] }[]
  valueCount: number
}

export class DatabaseQueryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DatabaseQueryError'
  }
}

export function createQueryTracker(): QueryTracker {
  return { maxBindings: 0, queries: 0 }
}

export function getCompactName(name: string) {
  return name.replaceAll(/[^\p{Letter}\p{Mark}\p{Number}]/gu, '').toLowerCase()
}

function getErrorDetail(error: unknown) {
  if (error instanceof DrizzleQueryError) {
    const cause = error.cause
    const causeType = cause instanceof Error ? cause.constructor.name : cause === undefined ? 'none' : typeof cause
    return `DrizzleQueryError (cause: ${causeType})`
  }
  if (error instanceof Error) {
    return error.constructor.name || 'Error'
  }
  return `NonError (${typeof error})`
}

export async function executeQuery<T>(db: DB, query: T, metadata?: QueryMetadata) {
  const { tracker } = metadata || {}
  if (tracker) {
    tracker.queries += 1
    if (metadata?.bindings !== undefined) {
      tracker.maxBindings = Math.max(tracker.maxBindings, metadata.bindings)
    }
  }

  try {
    return await query
  } catch (error) {
    if (metadata?.provider) {
      const errorDetail = getErrorDetail(error)
      console.error('MSleuth database query failed', {
        batchSize: metadata.batchSize,
        error: errorDetail,
        provider: metadata.provider,
        stage: metadata.stage,
      })
      throw new DatabaseQueryError(`Database query failed (${metadata.provider}/${metadata.stage}): ${errorDetail}`)
    }
    throw error
  }
}

export function chunkLookupFilters(filters: LookupFilter[], capacity: number): LookupChunk[] {
  if (!Number.isInteger(capacity) || capacity <= 0 || capacity > MAX_SQL_BINDINGS) {
    throw new Error(`Invalid lookup chunk capacity: ${capacity}`)
  }

  const chunks: LookupChunk[] = []
  let current: LookupChunk = { filters: [], valueCount: 0 }

  const flush = () => {
    if (current.valueCount > 0) {
      chunks.push(current)
      current = { filters: [], valueCount: 0 }
    }
  }

  for (const { buildCondition, column, values } of filters) {
    const uniqueValues = [...new Set(values)]
    let index = 0
    while (index < uniqueValues.length) {
      if (current.valueCount === capacity) {
        flush()
      }
      const take = Math.min(capacity - current.valueCount, uniqueValues.length - index)
      const slice = uniqueValues.slice(index, index + take)
      const existing = current.filters.find(({ column: existingColumn }) => existingColumn === column)
      if (existing) {
        existing.values.push(...slice)
      } else {
        current.filters.push({ buildCondition, column, values: slice })
      }
      current.valueCount += take
      index += take
    }
  }

  flush()
  return chunks
}

export function restoreTitleForSorting(title: string) {
  // Match titles ending with ", A", ", An", or ", The" followed by optional additional info
  const match = title.match(/^(?<main>.*),\s*(?<article>A|An|The)(?<extra>\s*(?:\S.*)?)$/u)
  if (match) {
    // Reconstruct: article + space + main title + additional info
    return `${match.groups.article} ${match.groups.main}${match.groups.extra}`
  }
  // Return original string if no match
  return title
}

export function safeParseJson5(input: string) {
  try {
    return json5.parse(input)
  } catch (error) {
    console.warn(error)
    return null
  }
}
