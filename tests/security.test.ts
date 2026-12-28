import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDashboard } from "../src/server.ts";
import { folder, run } from "./helpers.ts";

let server: ReturnType<typeof createDashboard>;
let port: number;

const call = (path: string, method = "GET", host?: string) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: host ? { host } : {} }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });

beforeAll(async () => {
  server = createDashboard((await run(folder())).outDir);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());

it.each(["/../package.json", "/%2e%2e/vault/key.hex", "/out/clean.duckdb", "/clean.duckdb", "/vault/key.hex", "/reject_log.csv"])(
  "does not serve %s", async (path) => expect((await call(path)).status).toBe(404));

it("lists the log with closed filters only", async () => {
  expect(JSON.parse((await call("/api/rejects")).body)).toEqual({ total: 0, page: 1, pages: 1, rows: [] });
  for (const query of ["file=../x", "rule=R1%27", "page=0", "page=abc"]) {
    expect((await call(`/api/rejects?${query}`)).status).toBe(400);
  }
});

it("is read-only", async () => {
  for (const method of ["POST", "PUT", "DELETE"]) expect((await call("/api/query", method)).status).toBe(405);
});

it("answers only to local host names (DNS rebinding)", async () => {
  expect((await call("/snapshot.json", "GET", "evil.example")).status).toBe(403);
  expect((await call("/snapshot.json", "GET", `localhost:${port}`)).status).toBe(200);
});

it("does not echo parameters or internal errors", async () => {
  const { body } = await call("/api/query?type=diagnosis&code=%3Cscript%3E");
  expect(body).toBe('{"error":"Invalid code"}');
});
