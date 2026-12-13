import { defineConfig } from 'vitest/config'

const VIRTUAL_SPEC_ID = 'virtual:bundled-openapi-spec'
const RESOLVED_VIRTUAL_SPEC_ID = `\0${VIRTUAL_SPEC_ID}`

export default defineConfig({
  plugins: [
    {
      name: 'vitest-virtual-bundled-openapi-spec',
      resolveId(id) {
        if (id === VIRTUAL_SPEC_ID) return RESOLVED_VIRTUAL_SPEC_ID
      },
      load(id) {
        if (id === RESOLVED_VIRTUAL_SPEC_ID) {
          return `export default { apiVersion: '2026-03-25.dahlia', json: '{"openapi":"3.1.0","info":{"version":"2026-03-25.dahlia"},"paths":{},"components":{"schemas":{}}}' }`
        }
      },
    },
  ],
  test: {
    exclude: ['**/*.integration.test.*', '**/*.e2e.test.*', '**/node_modules/**'],
  },
})
