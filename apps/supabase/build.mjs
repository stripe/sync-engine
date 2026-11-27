import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { builtinModules, createRequire } from 'node:module'

// Prefer system esbuild (e.g. Homebrew) over the npm-bundled binary, which
// may be blocked by endpoint-security tools like Santa on macOS.
// Search well-known system paths only — node_modules/.bin must be excluded
// because its esbuild shim delegates to the same blocked platform binary.
// Only select a system binary whose version matches the installed JS esbuild
// package, otherwise esbuild refuses to start the service.
if (!process.env.ESBUILD_BINARY_PATH) {
  const require = createRequire(import.meta.url)
  const expectedVersion = require('esbuild/package.json').version
  const candidates = ['/opt/homebrew/bin/esbuild', '/usr/local/bin/esbuild']
  for (const c of candidates) {
    try {
      const version = execSync(`${c} --version`, { encoding: 'utf8', stdio: 'pipe' }).trim()
      if (version === expectedVersion) {
        process.env.ESBUILD_BINARY_PATH = c
        break
      }
    } catch {}
  }
}

const esbuild = await import('esbuild')

function denoImportsPlugin() {
  const builtins = new Set(builtinModules.map((m) => (m.startsWith('node:') ? m.slice(5) : m)))

  const isBare = (spec) =>
    !spec.startsWith('.') && !spec.startsWith('/') && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(spec)

  const isBuiltin = (spec) => {
    if (spec.startsWith('node:')) return true
    const root = spec.split('/')[0]
    return builtins.has(root)
  }

  return {
    name: 'deno-imports',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const spec = args.path
        if (!isBare(spec)) return

        if (isBuiltin(spec)) {
          return {
            path: spec.startsWith('node:') ? spec : `node:${spec}`,
            external: true,
          }
        }

        // @stripe/* workspace packages are bundled inline from the monorepo.
        // Everything else is externalized as npm: for Deno resolution.
        if (spec.startsWith('@stripe/')) return

        return { path: `npm:${spec}`, external: true }
      })
    },
  }
}

const rawTsBundledPlugin = {
  name: 'raw-ts-bundled',
  setup(build) {
    build.onResolve({ filter: /\.tsx?\?raw$/ }, (args) => {
      const withoutQuery = args.path.replace(/\?raw$/, '')
      return {
        path: path.resolve(args.resolveDir, withoutQuery),
        namespace: 'raw-ts-bundled',
      }
    })

    build.onLoad({ filter: /.*/, namespace: 'raw-ts-bundled' }, async (args) => {
      const result = await esbuild.build({
        entryPoints: [args.path],
        absWorkingDir: process.cwd(),
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'node',
        target: 'node22',
        external: ['npm:*', 'chalk', 'inquirer', './edge-function-code'],
        sourcemap: false,
        minify: false,
        logLevel: 'silent',
        plugins: [denoImportsPlugin()],
      })

      const bundled = result.outputFiles?.[0]?.text ?? ''

      return {
        contents: `export default ${JSON.stringify(bundled)};`,
        loader: 'js',
      }
    })
  },
}

const STRIPPED_DOC_KEYS = new Set([
  'description',
  'title',
  'summary',
  'example',
  'examples',
  'externalDocs',
])
const DEPRECATED_DESCRIPTION_RE = /^\s*<p>\s*\[Deprecated\]/i

function stripDocFields(value, isPropertiesMap = false) {
  if (Array.isArray(value)) {
    return value.map((item) => stripDocFields(item, false))
  }
  if (!value || typeof value !== 'object') {
    return value
  }
  const out = {}
  for (const [key, val] of Object.entries(value)) {
    if (!isPropertiesMap && STRIPPED_DOC_KEYS.has(key)) continue
    out[key] = stripDocFields(val, !isPropertiesMap && key === 'properties')
  }
  return out
}

function collectRefs(value, out) {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, out)
    return
  }
  if (!value || typeof value !== 'object') return
  if (typeof value.$ref === 'string' && value.$ref.startsWith('#/components/schemas/')) {
    out.add(value.$ref.slice('#/components/schemas/'.length))
  }
  for (const val of Object.values(value)) {
    collectRefs(val, out)
  }
}

function buildStrippedOpenApiSpec() {
  const oasDir = path.resolve(import.meta.dirname, '../../packages/openapi/oas')
  const specFiles = fs
    .readdirSync(oasDir)
    .filter((f) => f.endsWith('.json') && f !== 'manifest.json')
  if (specFiles.length !== 1) {
    throw new Error(`Expected exactly 1 bundled OpenAPI spec in ${oasDir}, found: ${specFiles.join(', ')}`)
  }
  const apiVersion = specFiles[0].replace(/\.json$/, '')
  const fullSpec = JSON.parse(fs.readFileSync(path.join(oasDir, specFiles[0]), 'utf8'))

  // Keep non-deprecated GET paths (200 response + params) and POST /v1/webhook_endpoints.
  const keptPaths = {}
  for (const [apiPath, pathItem] of Object.entries(fullSpec.paths ?? {})) {
    const keptItem = {}
    if (pathItem.get) {
      const op = pathItem.get
      const isDeprecated =
        op.deprecated === true ||
        (typeof op.description === 'string' && DEPRECATED_DESCRIPTION_RE.test(op.description))
      if (!isDeprecated) {
        keptItem.get = {
          ...(op.operationId ? { operationId: op.operationId } : {}),
          ...(op.parameters ? { parameters: op.parameters } : {}),
          ...(op.responses?.['200'] ? { responses: { '200': op.responses['200'] } } : {}),
        }
      }
    }
    if (apiPath === '/v1/webhook_endpoints' && pathItem.post) {
      const op = pathItem.post
      keptItem.post = {
        ...(op.operationId ? { operationId: op.operationId } : {}),
        ...(op.requestBody ? { requestBody: op.requestBody } : {}),
        ...(op.responses?.['200'] ? { responses: { '200': op.responses['200'] } } : {}),
      }
    }
    if (Object.keys(keptItem).length > 0) {
      keptPaths[apiPath] = keptItem
    }
  }

  // Collect all schemas reachable from kept paths and x-stripeEvent definitions.
  const allSchemas = fullSpec.components?.schemas ?? {}
  const reachable = new Set()
  collectRefs(keptPaths, reachable)
  for (const [name, schema] of Object.entries(allSchemas)) {
    if (schema && typeof schema === 'object' && schema['x-stripeEvent']) {
      reachable.add(name)
    }
  }
  const queue = [...reachable]
  while (queue.length > 0) {
    const name = queue.pop()
    const schema = allSchemas[name]
    if (!schema) continue
    const nested = new Set()
    collectRefs(schema, nested)
    for (const refName of nested) {
      if (!reachable.has(refName)) {
        reachable.add(refName)
        queue.push(refName)
      }
    }
  }

  const keptSchemas = {}
  for (const name of reachable) {
    if (allSchemas[name]) {
      keptSchemas[name] = stripDocFields(allSchemas[name])
    }
  }

  const stripped = {
    openapi: fullSpec.openapi,
    info: { version: fullSpec.info?.version ?? apiVersion },
    paths: stripDocFields(keptPaths),
    components: {
      schemas: keptSchemas,
    },
  }

  return {
    apiVersion,
    json: JSON.stringify(stripped),
  }
}

const bundledOpenApiSpecPlugin = {
  name: 'bundled-openapi-spec',
  setup(build) {
    build.onResolve({ filter: /^virtual:bundled-openapi-spec$/ }, () => ({
      path: 'virtual:bundled-openapi-spec',
      namespace: 'bundled-openapi-spec',
    }))
    build.onLoad({ filter: /.*/, namespace: 'bundled-openapi-spec' }, () => {
      const { apiVersion, json } = buildStrippedOpenApiSpec()
      return {
        contents: `export default { apiVersion: ${JSON.stringify(apiVersion)}, json: ${JSON.stringify(json)} };`,
        loader: 'js',
      }
    })
  },
}

await esbuild.build({
  entryPoints: ['src/index.ts'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external: ['npm:*', 'esbuild'],
  plugins: [rawTsBundledPlugin, bundledOpenApiSpecPlugin],
})

// Generate declarations
execSync('tsc --emitDeclarationOnly', { stdio: 'inherit' })
