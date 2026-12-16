import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

/** Minimal D1-shaped wrapper over Node's DatabaseSync for local HTTP tests. */
export function createLocalD1(migrationPath = resolve(here, '../migrations/0001_init.sql')) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(migrationPath, 'utf8'))
  const db = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          return {
            async first<T = unknown>() {
              const row = sqlite.prepare(sql).get(...values) as T | undefined
              return row ?? null
            },
            async run() {
              const info = sqlite.prepare(sql).run(...values)
              return {
                results: [] as unknown[],
                meta: { changes: Number(info.changes ?? 0) },
              }
            },
            async all<T = unknown>() {
              const results = sqlite.prepare(sql).all(...values) as T[]
              return { results, meta: { changes: 0 } }
            },
          }
        },
      }
    },
  }
  return {
    db,
    sqlite,
    close: () => sqlite.close(),
  }
}
