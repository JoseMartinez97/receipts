# Deploying `receipts` to Vercel

`receipts` is a static, local-first Vite app inside a pnpm monorepo. DuckDB-WASM (`duckdb-eh.wasm`, 34.2 MB / ~7.7 MB gzip) is bundled into `apps/web/dist/assets/` so the browser never calls an external CDN.

## Prerequisites

- The `receipts` repository pushed to GitHub.
- A Vercel account (Hobby or Pro).

## Step-by-step

1. **Import the repository in Vercel**
   - Open [vercel.com/new](https://vercel.com/new) and select your `receipts` GitHub repository.
   - Leave **Root Directory** at the repository root (`.`).

2. **Verify build settings**
   Vercel reads [`vercel.json`](../vercel.json) automatically:
   - **Install Command:** `pnpm install --frozen-lockfile`
   - **Build Command:** `pnpm build`
   - **Output Directory:** `apps/web/dist`
   - **Node.js Version:** `22.x` (in Project Settings → General).

3. **Deploy**
   - Click **Deploy**. No environment variables or API keys are required.

4. **Verify production headers after deploy**
   Replace `<your-app>.vercel.app` with your live URL:

   ```bash
   # Check security headers & CSP on the document
   curl -sI https://<your-app>.vercel.app/ | grep -iE 'content-security-policy|x-content-type-options|referrer-policy'

   # Check Content-Type and immutable caching on the .wasm asset
   curl -sI https://<your-app>.vercel.app/assets/duckdb-eh-*.wasm | grep -iE 'content-type|cache-control'
   ```

   Expected headers:
   - `Content-Security-Policy` allows `'self'`, `'wasm-unsafe-eval'`, and `worker-src 'self' blob:` with zero external domains.
   - `X-Content-Type-Options: nosniff`
   - `Referrer-Policy: strict-origin-when-cross-origin`
   - `Content-Type: application/wasm` and `Cache-Control: public, max-age=31536000, immutable` on `.wasm` and hashed `/assets/*`.

5. **Test the exact same headers locally before pushing**

   ```bash
   pnpm build
   pnpm preview:prod
   ```
