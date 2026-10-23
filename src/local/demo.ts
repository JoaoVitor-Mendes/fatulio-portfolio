import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { buildDashboard, dashboardFiltersSchema } from "../analytics/dashboard.js";
import { readDemoSnapshot } from "./demo-seed.js";

export const PERSONAL_ORIGIN = "https://example.invalid/area-pessoal";
const assets = new Map([["/", ["demo.html", "text/html"]], ["/demo.js", ["demo.js", "text/javascript"]], ["/dashboard.js", ["dashboard.js", "text/javascript"]], ["/style.css", ["style.css", "text/css"]]]);
export async function startDemoServer(options: { root: string; origin?: string; port?: number }) {
  const snapshot = await readDemoSnapshot(options.root);
  if (options.origin && (new URL(options.origin).protocol !== "https:" || new URL(options.origin).origin !== options.origin)) throw new Error("Origem de demonstração inválida.");
  let authority = "", origin = "";
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store"); response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer"); response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const json = (status: number, value: unknown) => { response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); response.end(JSON.stringify(value)); };
    void (async () => {
      const path = request.url ?? "";
      const navigation = request.method === "GET" && (path === "/" || path === "/login") && request.headers["sec-fetch-mode"] === "navigate" && request.headers["sec-fetch-dest"] === "document";
      if (request.headers.host !== authority || (request.headers.origin !== undefined && request.headers.origin !== origin) ||
          (request.headers["sec-fetch-site"] === "cross-site" && !navigation)) { json(403, { code: "FORBIDDEN" }); return; }
      if (request.method === "GET") {
        const asset = assets.get(path);
        if (asset) { response.writeHead(200, { "Content-Type": `${asset[1]}; charset=utf-8` }); response.end(await readFile(new URL(`./web/${asset[0]}`, import.meta.url))); return; }
        if (path === "/health/ready") { json(200, { ready: true, demo: true }); return; }
        if (path === "/api/invoices") { json(200, snapshot.listed); return; }
        if (path === "/api/categories") { json(200, snapshot.categories); return; }
        const match = /^\/api\/invoices\/([a-f0-9]{64})$/.exec(path);
        if (match) { const invoice = snapshot.invoices.find(item => item.id === match[1]); json(invoice ? 200 : 404, invoice ?? { code: "NOT_FOUND" }); return; }
        if (path === "/login") { response.writeHead(303, { Location: PERSONAL_ORIGIN + "/login" }); response.end(); return; }
      }
      if (request.method === "POST" && path === "/api/dashboard") {
        if (request.headers.origin !== origin) { json(403, { code: "FORBIDDEN" }); return; }
        if (request.headers["content-type"] !== "application/json") { json(422, { code: "INVALID_INPUT" }); return; }
        if (request.headers["content-length"] && (!/^\d+$/.test(request.headers["content-length"]) || Number(request.headers["content-length"]) > 16384)) { json(413, { code: "TOO_LARGE" }); return; }
        const chunks: Buffer[] = []; let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 16384) { json(413, { code: "TOO_LARGE" }); response.once("finish", () => request.destroy()); return; }
          chunks.push(Buffer.from(chunk));
        }
        const filters = dashboardFiltersSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        if (!filters.success) { json(422, { code: "INVALID_INPUT" }); return; }
        json(200, buildDashboard(snapshot.invoices, snapshot.categories, filters.data)); return;
      }
      json(path.startsWith("/api/") ? 403 : 404, { code: "DEMO_READ_ONLY", message: "Demonstração somente para consulta." });
    })().catch(() => { if (!response.writableEnded && !response.destroyed) json(422, { code: "INVALID_INPUT" }); });
  });
  server.requestTimeout = 15_000; server.headersTimeout = 10_000;
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.port ?? 3210, options.origin ? "0.0.0.0" : "127.0.0.1", () => { server.removeListener("error", reject); resolve(); }); });
  const address = server.address(); if (!address || typeof address === "string") throw new Error();
  origin = options.origin ?? `http://127.0.0.1:${address.port}`; authority = new URL(origin).host;
  return { server, url: origin };
}
