#!/usr/bin/env node
import { createProgram } from '../cli/command.js'
import { runCli } from '../cli/run.js'
import { bootstrap } from './bootstrap.js'

bootstrap()

try {
  const program = await createProgram()
  await runCli(program, process.argv.slice(2))
} catch (err) {
  const message = err instanceof Error ? err.message : String(err)
  process.stderr.write(`Error: ${message}\n`)
  process.exit(1)
}
