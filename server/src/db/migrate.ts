import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Pool } from 'pg'

import { loadConfig } from '../config'
import { createPool } from './pool'

const MIGRATION_LOCK_KEY = 72839104

function resolveMigrationsDir(customDir?: string): string {
  if (customDir) return customDir
  const here = path.dirname(fileURLToPath(import.meta.url))
  const fromDist = path.resolve(here, '../migrations')
  if (existsSync(fromDist)) return fromDist
  const fromSrc = path.resolve(here, '../../migrations')
  if (existsSync(fromSrc)) return fromSrc
  return path.resolve(process.cwd(), 'server/migrations')
}

export async function runMigrations(pool: Pool, migrationsDir?: string): Promise<string[]> {
  const dir = resolveMigrationsDir(migrationsDir)
  const files = readdirSync(dir)
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort((a, b) => a.localeCompare(b))

  const applied: string[] = []
  const client = await pool.connect()
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY])
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    const existingRes = await client.query<{ version: string }>('SELECT version FROM schema_migrations')
    const done = new Set(existingRes.rows.map((r) => r.version))

    for (const file of files) {
      if (done.has(file)) continue
      const sql = readFileSync(path.join(dir, file), 'utf8')
      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file])
        await client.query('COMMIT')
        applied.push(file)
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw err
      }
    }
    return applied
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => undefined)
    client.release()
  }
}

function isMainEntry(): boolean {
  const arg = process.argv[1]
  if (!arg) return false
  try {
    return pathToFileURL(realpathSync(arg)).href === import.meta.url
  } catch {
    return pathToFileURL(path.resolve(arg)).href === import.meta.url
  }
}

if (isMainEntry()) {
  const config = loadConfig()
  const pool = createPool(config.databaseUrl)
  runMigrations(pool)
    .then((applied) => {
      console.log(`[migrate] done (${applied.length} applied)`)
    })
    .catch((err) => {
      console.error('[migrate] failed:', err instanceof Error ? err.message : String(err))
      process.exitCode = 1
    })
    .finally(async () => {
      await pool.end()
    })
}
