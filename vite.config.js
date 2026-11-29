import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  base: "./",
  server:
    command === "serve"
      ? {
          cors: true,
          host: "localhost",
          hmr: {
            host: "localhost",
          },
          open: false,
        }
      : undefined,
}));
