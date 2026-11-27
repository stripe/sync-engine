#!/usr/bin/env node
import { runCommand, runMain } from 'citty'
import { createProgram } from '../cli/command.js'
import { bootstrap } from './bootstrap.js'

bootstrap()

const program = await createProgram()
const rawArgs = process.argv.slice(2)

if (
  rawArgs.includes('--help') ||
  rawArgs.includes('-h') ||
  (rawArgs.length === 1 && rawArgs[0] === '--version')
) {
  await runMain(program)
} else {
  try {
    await runCommand(program, { rawArgs })
  } catch (err) {
    if (err instanceof Error && err.name === 'CLIError') {
      await runMain(program)
    } else {
      const msg = err instanceof Error ? err.message : String(err)
      process.stderr.write(`Error: ${msg}\n`)
      process.exit(1)
    }
  }
}
