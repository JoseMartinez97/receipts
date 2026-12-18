import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(rootDir, "apps/web/dist");
const vercelConfig = JSON.parse(readFileSync(path.join(rootDir, "vercel.json"), "utf8"));

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".gz": "application/gzip",
};

const headerRules = (vercelConfig.headers ?? []).map((rule) => ({
  re: new RegExp(`^${rule.source}$`),
  headers: rule.headers,
}));

function applyVercelHeaders(res, urlPath) {
  for (const rule of headerRules) {
    if (rule.re.test(urlPath)) {
      for (const h of rule.headers) {
        res.setHeader(h.key, h.value);
      }
    }
  }
}

const port = Number(process.env["PORT"] ?? 4173);
const host = process.env["HOST"] ?? "127.0.0.1";

const server = http.createServer((req, res) => {
  const rawUrl = new URL(req.url ?? "/", `http://${host}:${port}`);
  const urlPath = rawUrl.pathname === "/" ? "/index.html" : rawUrl.pathname;
  const safePath = path.normalize(urlPath).replace(/^(\.\.(\/|\\|$))+/, "");
  let filePath = path.join(distDir, safePath);

  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = path.join(distDir, "index.html");
  }

  const ext = path.extname(filePath).toLowerCase();
  res.setHeader("Content-Type", MIME_TYPES[ext] ?? "application/octet-stream");
  applyVercelHeaders(res, rawUrl.pathname);

  res.statusCode = 200;
  createReadStream(filePath).pipe(res);
});

server.listen(port, host, () => {
  console.log(
    `Production preview serving ${distDir} at http://${host}:${port} with vercel.json headers`,
  );
});
