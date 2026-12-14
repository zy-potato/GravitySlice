import { verifyAgentBootstrap } from './agent/bootstrap'
import { buildServer } from './app'
import { loadConfig } from './config'

if (process.argv.includes('--check-agent-bootstrap')) {
  const result = await verifyAgentBootstrap()
  console.log(
    JSON.stringify({
      ok: true,
      registered: result.registered,
      versions: result.versions,
    }),
  )
  process.exit(0)
}

const config = loadConfig()
const app = await buildServer({ config })

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down server')
  await app.close()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

await app.listen({ host: config.host, port: config.port })
