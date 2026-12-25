import { defineConfig } from "vitest/config"
import path from "path"
import { fileURLToPath } from "url"

const dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
    resolve: {
        alias: {
            "@": path.resolve(dirname, "."),
        },
    },
    test: {
        environment: "node",
        include: ["**/*.test.ts"],
        exclude: ["**/node_modules/**", ".next", "agent/dist/**", "tax-agent/dist/**"],
        coverage: {
            provider: "v8",
            reporter: ["text", "html"],
        },
    },
})
