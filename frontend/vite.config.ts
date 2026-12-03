/// <reference types="node" />
// Oculet frontend build.
// Two modes share one component tree:
//   --mode native : the local adapter calls /api, which this server proxies to the loopback Oculet API.
//                   Bearer tokens are read from owner-only files on the server side and never enter the bundle.
//   --mode public : the public adapter runs Relate WASM on synthetic fixtures; no /api, no credentials.
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { constants, openSync, closeSync, fstatSync, readFileSync } from "node:fs";
import type { Plugin } from "vite";
import { BRAND } from "./src/brand/brand";


function brandHead(): Plugin {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return {
    name: "oculet-brand-head",
    transformIndexHtml(html) {
      return html.replace("%OCULET_HEAD%", [
        `<title>${esc(BRAND.meta.title)}</title>`,
        `<meta name="description" content="${esc(BRAND.meta.description)}" />`,
        `<meta name="theme-color" content="${BRAND.meta.themeColor}" />`,
        `<meta property="og:site_name" content="${esc(BRAND.meta.siteName)}" />`,
        `<meta property="og:title" content="${esc(BRAND.meta.title)}" />`,
        `<meta property="og:description" content="${esc(BRAND.meta.description)}" />`,
      ].join("\n    "));
    },
  };
}

/** Local-mode boundary: the privileged /api proxy only serves same-origin requests from a loopback Host.
 *  Blocks cross-site pages (CSRF) and DNS-rebinding Hosts from using the founder and read bearers. */
function apiGuard(): Plugin {
  const guard = (req: any, res: any, next: () => void) => {
    if (!req.url?.startsWith("/api")) return next();
    const host = String(req.headers.host ?? "");
    const origin = req.headers.origin as string | undefined;
    const site = req.headers["sec-fetch-site"] as string | undefined;
    const loopbackHost = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);
    const sameOrigin = !origin || origin === `http://${host}`;
    if (!loopbackHost || !sameOrigin || (site && site !== "same-origin" && site !== "none")) {
      res.statusCode = 403; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ error: "cross_origin_refused" })); return;
    }
    next();
  };
  return { name: "oculet-api-guard", configureServer(s) { s.middlewares.use(guard); }, configurePreviewServer(s) { s.middlewares.use(guard); } };
}



function token(file?: string) {
  if (!file) return undefined;
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > 257 || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077))))
      throw new Error("Oculet credentials must be in a bounded owner-only file");
    const value = readFileSync(fd, "utf8").trim();
    if (!/^[!-~]{32,256}$/.test(value)) throw new Error("Invalid Oculet credential file");
    return value;
  } finally { closeSync(fd); }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "OCULET_");
  const api = env.OCULET_API || "http://127.0.0.1:8790";
  if (mode !== "public" && (!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(api) || !(Number(new URL(api).port || 80) <= 65535)))
    throw new Error("The Oculet proxy requires an IPv4 loopback API origin");
  const read = mode === "public" ? undefined : token(env.OCULET_READ_TOKEN_FILE);
  const founder = mode === "public" ? undefined : token(env.OCULET_FOUNDER_TOKEN_FILE);
  const proxy = mode === "public" ? undefined : {
    "/api": {
      target: api,
      changeOrigin: false,
      rewrite: (p: string) => p.replace(/^\/api/, ""),
      configure(proxyServer: any) {
        proxyServer.on("proxyReq", (req: any) => {
          // Founder routes (/v4) use the separate founder bearer; everything else uses the read bearer.
          const path: string = req.path || "";
          const bearer = path.startsWith("/v4/") ? founder : read;
          req.removeHeader("authorization");
          if (bearer) req.setHeader("Authorization", "Bearer " + bearer);
          req.removeHeader("cookie");
        });
      },
    },
  };
  return {
    plugins: [brandHead(), ...(mode === "public" ? [] : [apiGuard()]), react()],
    base: "./",
    define: { __OCULET_MODE__: JSON.stringify(mode === "public" ? "public" : "local") },
    server: { host: "127.0.0.1", port: mode === "public" ? 5174 : 5173, strictPort: true, proxy },
    preview: { host: "127.0.0.1", port: mode === "public" ? 4174 : 4173, strictPort: true, proxy },
    build: { target: "es2022", sourcemap: false, assetsInlineLimit: 0 },
    optimizeDeps: { exclude: ["@relate/relate-wasm"] },
  };
});
