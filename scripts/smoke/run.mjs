import { createServer } from "vite";
import path from "node:path";
const server = await createServer({
  configFile: false, root: process.cwd(), appType: "custom", logLevel: "error",
  server: { middlewareMode: true, hmr: false, watch: null },
  resolve: { alias: { "@": path.resolve("src") } },
  ssr: { external: ["@electric-sql/pglite"] },
});
try { await server.ssrLoadModule(path.resolve(process.argv[2])); } finally { await server.close(); }
process.exit(0);
