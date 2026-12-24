import { execFileSync } from 'node:child_process'
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import { openuiLibrary, openuiPromptOptions } from '@openuidev/react-ui/genui-lib'
import { resolve } from "path";

export default defineConfig(({ mode }) => {
  let commit = 'unknown'
  try { commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim() }
  catch { /* Source archives have no Git metadata. */ }
  const isProd = mode === "production";

  return {
    main: {
      define: {
        // Generate at build time so Electron main never imports the browser component library.
        __OPENUI_PROMPT__: JSON.stringify(openuiLibrary.prompt(openuiPromptOptions)),
        __SAGE_BUILD__: JSON.stringify({ commit, builtAt: new Date().toISOString() }),
      },
      plugins: [externalizeDepsPlugin()],
      build: {
        sourcemap: !isProd,
        watch: {
          exclude: ["src/renderer/**", "out/**", "node_modules/**"],
        },
        rollupOptions: {
          input: {
            index: resolve(__dirname, "src/main/index.ts"),
            maintenance: resolve(__dirname, "src/main/database/maintenance.ts"),
            migrate: resolve(__dirname, "src/main/database/migrate.ts"),
          },
        },
      },
    },
    preload: {
      plugins: [externalizeDepsPlugin()],
      build: {
        sourcemap: !isProd,
        watch: {
          exclude: ["src/renderer/**", "out/**", "node_modules/**"],
        },
        rollupOptions: {
          input: {
            index: resolve(__dirname, "src/preload/index.ts"),
          },
        },
      },
    },
    renderer: {
      plugins: [react()],
      // Avoid a dev-server reload when a conversation first lazy-loads OpenUI.
      optimizeDeps: { include: ['@openuidev/react-lang', '@openuidev/react-ui', '@openuidev/react-headless', 'zod/v4', 'lucide-react'] },
      resolve: {
        alias: {
          "@renderer": resolve("src/renderer/src"),
        },
      },
    },
  };
});
