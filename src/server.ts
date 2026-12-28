import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dashboardData } from "./dashboard-data.ts";
import { PipelineError } from "./db.ts";
import { listRejects } from "./rejects.ts";
import { runQuery, type Operator, type Query } from "./query.ts";

const PAGE = fileURLToPath(new URL("../web/public/index.html", import.meta.url));
const STYLES = fileURLToPath(new URL("../web/public/simple.min.css", import.meta.url));

function toQuery(p: URLSearchParams): Query {
  const text = (name: string) => p.get(name)?.trim() ?? "";
  const num = (name: string) => (text(name) ? Number(text(name)) : NaN);
  const operator = text("op") as Operator;
  switch (text("type")) {
    case "diagnosis": return { type: "diagnosis", code: text("code") };
    case "lab": return { type: "lab", code: text("code"), operator, value: num("value") };
    case "drug": return { type: "drug", drug: text("drug") };
    case "cohort": return { type: "cohort", diagnosis: text("diagnosis"), drug: text("drug"),
      minAge: num("min-age"), lab: text("lab"), operator, value: num("value") };
    default: throw new PipelineError("Unknown query");
  }
}

/** Local dashboard with live queries. Listens on this machine only. */
export function createDashboard(outDir: string) {
  return createServer(async (request, response) => {
    const send = (status: number, type: string, body: string) => {
      response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
      response.end(body);
    };
    const json = (status: number, body: unknown) => send(status, "application/json", JSON.stringify(body));
    const host = (request.headers.host ?? "").replace(/:\d+$/, "");
    if (host !== "localhost" && host !== "127.0.0.1") return json(403, { error: "Forbidden" });
    if (request.method !== "GET") return json(405, { error: "Read-only" });
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname === "/") return send(200, "text/html; charset=utf-8", readFileSync(PAGE, "utf8"));
      if (url.pathname === "/simple.min.css") return send(200, "text/css; charset=utf-8", readFileSync(STYLES, "utf8"));
      if (url.pathname === "/snapshot.json") return json(200, await dashboardData(outDir, true));
      if (url.pathname === "/api/query") {
        return json(200, await runQuery(join(outDir, "clean.duckdb"), toQuery(url.searchParams)));
      }
      if (url.pathname === "/api/rejects") {
        const p = url.searchParams;
        return json(200, await listRejects(outDir, { file: p.get("file") ?? "", rule: p.get("rule") ?? "",
          show: p.get("show") ?? "discarded", page: Number(p.get("page") ?? 1) }));
      }
      json(404, { error: "Not found" });
    } catch (error) {
      json(400, { error: error instanceof PipelineError ? error.message : "Request failed" });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: "string", default: "out" }, port: { type: "string", default: "8787" } } });
  createDashboard(values.out).listen(Number(values.port), "127.0.0.1", () =>
    console.log(`Dashboard: http://localhost:${values.port}`));
}
