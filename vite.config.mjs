import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath, URL } from "node:url";
import { localInnovationPlugin } from "./scripts/local-innovation.mjs";

export default defineConfig(({ command, mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  return {
    plugins: [vue(), command === "serve" && env.VITE_USE_MOCK !== "false" && localInnovationPlugin(env)],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    build: {
      outDir: "dist",
      // EdgeOne Pages / 静态托管：资源使用相对路径，兼容子路径部署
      base: "./",
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks: {
            "vendor-vue": ["vue", "vue-router", "pinia"],
            "vendor-element": ["element-plus"],
            "vendor-icons": ["@phosphor-icons/vue"],
          },
        },
      },
    },
    server: {
      port: 4173,
      host: true,
    },
  };
});
