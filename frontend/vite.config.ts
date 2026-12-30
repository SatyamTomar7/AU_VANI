import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";
import { normalizePath } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

const root = fileURLToPath(new URL(".", import.meta.url));
const assetPath = (...parts: string[]) => normalizePath(resolve(root, ...parts));

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    viteStaticCopy({
      targets: [
        {
          src: assetPath(
            "node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js",
          ),
          dest: "vad",
          rename: { stripBase: true },
        },
        {
          src: assetPath("node_modules/@ricky0123/vad-web/dist/*.onnx"),
          dest: "vad",
          rename: { stripBase: true },
        },
        {
          src: assetPath("node_modules/onnxruntime-web/dist/*.wasm"),
          dest: "ort",
          rename: { stripBase: true },
        },
        {
          src: assetPath("node_modules/onnxruntime-web/dist/*.mjs"),
          dest: "ort",
          rename: { stripBase: true },
        },
      ],
    }),
  ],
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
})
