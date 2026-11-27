export type ParsedPsqlConnection = {
  user: string
  password: string
  host: string
  port: string
  database: string
}

const PSQL_COMMAND_RE = /^psql(?:\s+(.+))?$/i
const PSQL_WITH_CONNECTION_RE = /^psql\s+(.+)$/i

export function getPsqlConnectionTarget(command: string): string | null {
  const psqlMatch = command.trim().match(PSQL_COMMAND_RE)
  if (!psqlMatch) return null
  return psqlMatch[1]?.trim() ?? ""
}

export function validatePsqlConnectionString(connectionTarget: string): string | null {
  if (!connectionTarget) return "error: missing connection string"

  const withoutScheme = connectionTarget.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")

  const atIndex = withoutScheme.indexOf("@")
  if (atIndex === -1) return "error: missing '@' — expected user:password@host:port/database"

  const credentials = withoutScheme.slice(0, atIndex)
  const hostPortDb = withoutScheme.slice(atIndex + 1)

  const credentialsSplit = credentials.indexOf(":")
  if (credentialsSplit === -1) return "error: missing password — expected user:password@..."
  if (credentialsSplit === 0) return "error: missing user — expected user:password@..."
  if (credentialsSplit === credentials.length - 1) return "error: missing password — expected user:password@..."

  const slashIndex = hostPortDb.indexOf("/")
  if (slashIndex === -1) return "error: missing database — expected host:port/database"

  const hostPort = hostPortDb.slice(0, slashIndex)
  const database = hostPortDb.slice(slashIndex + 1)

  if (database.length === 0 || /\s/.test(database)) return "error: missing or invalid database name"

  const hostColonIndex = hostPort.indexOf(":")
  if (hostColonIndex === -1) return "error: missing port — expected host:port/database"
  if (hostColonIndex === 0) return "error: missing host"

  const host = hostPort.slice(0, hostColonIndex)
  const port = hostPort.slice(hostColonIndex + 1)

  if (host.length === 0 || /[\s/]/.test(host)) return "error: missing or invalid host"
  if (port.length === 0) return "error: missing port number"
  if (!/^\d+$/.test(port)) return `error: port must be numeric — got '${port}'`
  if (port.length < 2 || port.length > 5) return `error: port must be 2–5 digits — got '${port}'`

  return null
}

export function isValidPsqlCommand(command: string): boolean {
  const connectionTarget = getPsqlConnectionTarget(command)
  if (connectionTarget === null) return false
  return validatePsqlConnectionString(connectionTarget) === null
}

export function parsePsqlConnectionFromCommand(command: string): ParsedPsqlConnection | null {
  const psqlMatch = command.trim().match(PSQL_WITH_CONNECTION_RE)
  if (!psqlMatch) return null

  const connectionTarget = psqlMatch[1].trim()
  const withoutScheme = connectionTarget.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")

  const atIndex = withoutScheme.indexOf("@")
  if (atIndex === -1) return null

  const credentials = withoutScheme.slice(0, atIndex)
  const hostPortDb = withoutScheme.slice(atIndex + 1)

  const credentialsSplit = credentials.indexOf(":")
  if (credentialsSplit <= 0) return null

  const user = credentials.slice(0, credentialsSplit)
  const password = credentials.slice(credentialsSplit + 1)

  const slashIndex = hostPortDb.indexOf("/")
  if (slashIndex === -1) return null

  const hostPort = hostPortDb.slice(0, slashIndex)
  const database = hostPortDb.slice(slashIndex + 1)

  const hostColonIndex = hostPort.indexOf(":")
  if (hostColonIndex === -1) return null

  const host = hostPort.slice(0, hostColonIndex)
  const port = hostPort.slice(hostColonIndex + 1)

  if (!user || !password || !host || !port || !database) return null
  return { user, password, host, port, database }
}
