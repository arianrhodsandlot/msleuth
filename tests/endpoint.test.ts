import { afterAll, describe, expect, mock, test } from 'bun:test'
import { createD1TestDB } from './helpers/d1.ts'

const databaseModule = await import('../src/database/index.ts')
let currentDB: unknown
mock.module('../src/database/index.ts', () => ({
  ...databaseModule,
  getDB: () => currentDB,
}))
const { app } = await import('../src/server.ts')

async function postFailure(failure: unknown, secretName: string, secretMd5: string) {
  const { db, stub } = createD1TestDB({
    failOnQuery: () => failure,
  })
  currentDB = db

  const originalError = console.error
  const logged: string[] = []
  console.error = (...args: unknown[]) => {
    logged.push(
      args
        .map((arg) => {
          if (arg instanceof Error) {
            return `${arg.name}: ${arg.message}\n${arg.stack}`
          }
          return typeof arg === 'string' ? arg : JSON.stringify(arg)
        })
        .join(' '),
    )
  }

  let response: Response
  try {
    response = await app.request('/api/v1/metadata/identify', {
      body: JSON.stringify({
        files: [{ md5: secretMd5, name: secretName }],
        platform: 'nes',
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  } finally {
    console.error = originalError
  }

  return { allLogs: logged.join('\n'), response, stub }
}

describe('identify endpoint failures', () => {
  test.each([
    ['Error rejection', new Error('simulated endpoint outage'), 'simulated endpoint outage'],
    ['non-Error rejection', 'offline', 'offline'],
  ])('returns 500 and keeps %s details safe in Hono logs', async (_label, failure, unsafeMessage) => {
    const secretName = 'Endpoint Secret Game.nes'
    const secretMd5 = 'endpointsecretmd5'
    const { allLogs, response, stub } = await postFailure(failure, secretName, secretMd5)

    expect(response.status).toBe(500)
    expect(stub.statements).toHaveLength(1)
    expect(stub.statements[0]!.params).toContain(secretMd5)
    expect(allLogs).toContain('Database query failed')
    expect(allLogs).toContain('DrizzleQueryError')
    expect(allLogs).not.toContain(secretName)
    expect(allLogs).not.toContain(secretMd5)
    expect(allLogs).not.toContain(unsafeMessage)
  })
})

afterAll(() => {
  mock.restore()
})
