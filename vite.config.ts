import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  server: { port: 3200 },
  preview: { port: 3200 },
  build: { target: "es2022" },
});
