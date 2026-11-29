import path from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname),
      // `import "server-only"` (barreira contra módulos de servidor no navegador) vira vazio nos testes.
      "server-only": path.resolve(import.meta.dirname, "lib/test-stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
  },
})
