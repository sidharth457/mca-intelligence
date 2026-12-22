// Runs the built app for real, with local stand-ins for the model providers.
// Usage: npm run build && npm run test:e2e
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { ProgressEvent } from "@/lib/progress";
import { addScanPage, REPLY, textPdf } from "./fixtures";

const KEYS = { a: "test-anthropic-key-aaaaaaaa", b: "test-anthropic-key-bbbbbbbb", c: "test-anthropic-key-cccccccc", d: "test-anthropic-key-dddddddd", bad: "test-anthropic-key-rejected" };
const OPENAI = "test-openai-key-aaaaaaaaaaa";
const calls: { provider: string; body: string }[] = [];
let mode: "good" | "wrong-first" | "down" | "no-credit" = "good";
let slow = 0;
let app: ChildProcess;
let models: Server;
let base: string;
let log = "";

const PAGE = "https://lender.example/terms";
let opusReply: "good" | "bad-option" = "good";
/** Stands in for the research model, with its web tools. */
function answerAsOpus(request: { system: { text: string }[]; tools?: unknown[]; messages: { content: unknown }[] }, res: import("node:http").ServerResponse) {
  const system = request.system[0].text;
  const said = String(request.messages[0].content);
  const blocks: object[] = [];
  let answer: object;
  if (system.includes("You read payee names")) {
    answer = { payees: JSON.parse(said).map((p: { key: string }) => (p.key.includes("ALPHA") ? { key: p.key, role: "lender", lender: "Alpha", sure: true } : { key: p.key, role: "other", sure: true })) };
  } else if (system.includes("You research one business funder")) {
    blocks.push(
      { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "alpha funding terms" }, caller: { type: "direct" } },
      { type: "web_search_tool_result", tool_use_id: "s1", caller: { type: "direct" }, content: [{ type: "web_search_result", url: PAGE, title: "Terms", encrypted_content: "x", page_age: null }] },
      { type: "text", text: "Notes with a stray {brace}." },
      { type: "server_tool_use", id: "s2", name: "web_search", input: { query: "alpha funding stacking" }, caller: { type: "direct" } },
      { type: "web_search_tool_result", tool_use_id: "s2", caller: { type: "direct" }, content: [] },
    );
    answer = {
      found: true, kind: "mca_funder", factor: { low: 1.2, high: 1.4, source: PAGE, basis: "published" }, term_months: null, not_found: ["Lien name."],
      facts: [
        { topic: "stacking", claim: "Forbids a second advance.", basis: "contract", sources: [PAGE], as_of: "2026" },
        { topic: "pricing", claim: "Made up.", basis: "lender", sources: ["https://nowhere.example/"] },
      ],
    };
  } else if (system.includes("You brief")) {
    answer = { summary: "Alpha buys receivables.", on_stacking: "prohibits", pattern: [], funding_behind_them: ["Get consent."] };
  } else {
    answer = { option: opusReply === "good" ? "add" : "invented", headline: "Fund a smaller amount.", why: ["It fits."], structure: [], lenders: [], before_funding: [], walk_away_if: [] };
  }
  blocks.push({ type: "text", text: JSON.stringify(answer) });
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (event: { type: string; [k: string]: unknown }) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  send({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  blocks.forEach((block, index) => {
    const b = block as { type: string; text?: string; input?: unknown };
    send({ type: "content_block_start", index, content_block: b.type === "text" ? { type: "text", text: "" } : b.type === "server_tool_use" ? { ...b, input: {} } : b });
    if (b.type === "text") send({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } });
    if (b.type === "server_tool_use") send({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    send({ type: "content_block_stop", index });
  });
  send({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } });
  send({ type: "message_stop" });
  res.end();
}

const send = (path: string, body: unknown, key?: string) =>
  api(path, { method: "POST", key, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

beforeAll(async () => {
  models = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const sent = String(req.headers.authorization).replace("Bearer ", "");
    if (sent.includes("rejected")) return void res.writeHead(401, { "content-type": "application/json" }).end("{}");
    if (req.url!.includes("/models")) return void res.writeHead(200, { "content-type": "application/json" }).end('{"data":[],"has_more":false}');
    const claude = req.url!.includes("/messages");
    if (!(claude ? [KEYS.a, KEYS.c, KEYS.d] : [OPENAI]).includes(sent)) return void res.writeHead(400).end("wrong key");
    calls.push({ provider: claude ? "claude" : "openai", body });
    if (mode === "down") return void res.writeHead(500, { "content-type": "application/json" }).end("{}");
    if (mode === "no-credit") {
      const error = { type: "invalid_request_error", message: "Your credit balance is too low" };
      return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error }));
    }
    if (body.includes("claude-opus-5-6")) return void answerAsOpus(JSON.parse(body), res);
    const reply = structuredClone(REPLY);
    if (mode === "wrong-first" && !claude) reply.accounts[0].transactions.pop();
    const text = JSON.stringify(reply);
    res.writeHead(200, { "content-type": "text/event-stream" });
    // Slow enough for the page to see rows arrive.
    const pieces = text.match(/[^]{1,60}/g)!;
    const pause = () => new Promise((r) => setTimeout(r, slow));
    if (!claude) {
      const send = (chunk: object) => res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      for (const content of pieces) {
        send({ choices: [{ index: 0, delta: { content }, finish_reason: null }] });
        await pause();
      }
      send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
      send({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 20 } });
      return void res.end("data: [DONE]\n\n");
    }
    for (const event of [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      ...pieces.map((text) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })),
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } },
      { type: "message_stop" },
    ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  }).listen(0, "127.0.0.1");
  await new Promise((r) => models.once("listening", r));
  const provider = `http://127.0.0.1:${(models.address() as AddressInfo).port}`;

  const port = 4300 + Math.floor(Math.random() * 500);
  base = `http://localhost:${port}`;
  app = spawn("node_modules/.bin/next", ["start", "-p", String(port)], {
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", PORT: String(port),
      WORKFLOW_TARGET_WORLD: "local", WORKFLOW_LOCAL_DATA_DIR: ".data/e2e-workflow",
      APP_SECRET: "test-secret-test-secret-test-secret", CRON_SECRET: "cron-test",
      OPENAI_BASE_URL: `${provider}/v1`, ANTHROPIC_BASE_URL: provider,
    },
  });
  for (const out of [app.stdout, app.stderr]) out!.on("data", (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`app did not start:\n${log}`);
}, 30_000);

afterAll(() => {
  app?.kill();
  models?.close();
  rmSync(".data/e2e-workflow", { recursive: true, force: true });
});

const api = (path: string, init: RequestInit & { key?: string; openai?: string } = {}) =>
  fetch(base + path, {
    ...init,
    headers: { ...init.headers, ...(init.key && { "x-anthropic-key": init.key }), ...(init.openai && { "x-openai-key": init.openai }) },
  });
const submit = (bytes: Uint8Array, key = KEYS.a, openai: string | undefined = OPENAI) =>
  api("/api/v1/parse", { method: "POST", key, openai, headers: { "content-type": "application/pdf" }, body: Buffer.from(bytes) });
async function finish(bytes: Uint8Array, submitted = submit(bytes), key = KEYS.a) {
  calls.length = 0;
  const response = await submitted;
  expect(response.status).toBe(202);
  const { jobId } = await response.json();
  for (let i = 0; i < 200; i++) {
    const job = await (await api(`/api/v1/jobs/${jobId}`, { key })).json();
    if (job.status !== "processing") return job;
    await new Promise((r) => setTimeout(r, 600));
  }
  throw new Error(`job did not finish:\n${log}`);
}
const storedFiles = () =>
  existsSync(".data/uploads") ? readdirSync(".data/uploads", { recursive: true }).filter((f) => String(f).endsWith(".pdf")) : [];

it("does nothing without a working AI key", async () => {
  const pdf = await (await textPdf()).save();
  const noKey = await fetch(`${base}/api/v1/parse`, { method: "POST", body: Buffer.from(pdf) });
  expect(noKey.status).toBe(401);
  expect((await submit(pdf, KEYS.bad)).status).toBe(401);
  expect((await submit(pdf, KEYS.a, "test-openai-key-rejected")).status).toBe(401);
  expect(storedFiles()).toEqual([]);
  expect((await api("/api/v1/uploads", { method: "POST" })).status).toBe(401);
  expect((await api("/api/v1/jobs/anything")).status).toBe(401);
  expect((await api("/api/cron/cleanup")).status).toBe(401);
  expect((await api("/api/cron/cleanup", { headers: { authorization: "Bearer cron-test" } })).status).toBe(200);
  expect(calls).toHaveLength(0);
});

it("rejects bad input", async () => {
  expect((await submit(Buffer.from("hello"))).status).toBe(400);
  const other = await api("/api/v1/parse", {
    method: "POST", key: KEYS.a, headers: { "content-type": "application/json" },
    body: JSON.stringify({ fileId: "uploads/someone-else/x.pdf" }),
  });
  expect(other.status).toBe(400);
});

it("parses a statement, hides it from other keys, and deletes the file", async () => {
  mode = "good";
  const job = await finish(await (await textPdf()).save());
  expect(job).toMatchObject({ status: "completed", result: { status: "RECONCILED", meta: { modality: "TEXT" } } });
  expect(job.result.accounts[0].transactions).toHaveLength(3);
  expect(calls.map((c) => c.provider)).toEqual(["openai"]);
  expect((await api(`/api/v1/jobs/${job.jobId}`, { key: KEYS.b })).status).toBe(404);
  expect(storedFiles()).toEqual([]);
});

it("reports live progress, including rows as they are read", async () => {
  mode = "good";
  slow = 500;
  const { jobId } = await (await submit(await (await textPdf()).save())).json();
  const events: ProgressEvent[] = [];
  for (let i = 0; i < 60; i++) {
    const job = await (await api(`/api/v1/jobs/${jobId}?after=${events.length}`, { key: KEYS.a })).json();
    if (job.status !== "processing") break;
    events.push(...job.events);
    await new Promise((r) => setTimeout(r, 300));
  }
  slow = 0;
  expect(events.slice(0, 2).map((e) => e.type)).toEqual(["opened", "reading"]);
  expect(events.flatMap((e) => (e.type === "rows" ? e.rows : []))[0]).toEqual(REPLY.accounts[0].transactions[0]);
  const plain = await (await api(`/api/v1/jobs/${jobId}`, { key: KEYS.a })).json();
  expect(plain).toMatchObject({ status: "completed", result: { status: "RECONCILED" } });
});

it("moves to the stronger model when balances do not add up", async () => {
  mode = "wrong-first";
  const job = await finish(await (await textPdf()).save());
  expect(job.result).toMatchObject({ status: "RECONCILED", meta: { model: "claude-sonnet-5" } });
  expect(calls.map((c) => c.provider)).toEqual(["openai", "claude"]);
});

it("runs on an Anthropic key alone", async () => {
  mode = "good";
  const pdf = await (await textPdf()).save();
  const job = await finish(pdf, api("/api/v1/parse", {
    method: "POST", key: KEYS.a, headers: { "content-type": "application/pdf" }, body: Buffer.from(pdf),
  }));
  expect(job.result.status).toBe("RECONCILED");
  expect(calls.map((c) => c.provider)).toEqual(["claude"]);
});

it("tells the user when their AI account is out of credit", async () => {
  mode = "no-credit";
  expect(await finish(await (await textPdf()).save())).toMatchObject({ status: "failed", error: "AI_NO_CREDIT" });
});

it("sends scans as page images", async () => {
  mode = "good";
  const job = await finish(await (await addScanPage(await PDFDocument.create())).save());
  expect(job.result.meta.modality).toBe("IMAGES");
  expect(calls.map((c) => c.provider)).toEqual(["claude"]);
  expect(JSON.parse(calls[0].body).messages[0].content[0].type).toBe("image");
});

it("reports a broken PDF without calling a model", async () => {
  const job = await finish(Buffer.from("%PDF-1.7 broken"));
  expect(job).toMatchObject({ status: "failed", error: "INVALID_PDF" });
  expect(calls).toHaveLength(0);
});

it("fails cleanly and still deletes the file when providers are down", async () => {
  mode = "down";
  const pdf = await (await textPdf()).save();
  const job = await finish(pdf, submit(pdf, KEYS.c), KEYS.c); // KEYS.a is near its rate limit
  expect(job).toMatchObject({ status: "failed", error: "EXTRACTION_FAILED" });
  expect(storedFiles()).toEqual([]);
  expect(log).not.toContain("Sample Bakery");
});

const PAYEES = ["ALPHA FUNDING", "OFFICE RENT"].map((key) => ({ key, example: key, debits: 5, usualDebit: 100, cadence: "daily", credits: 0, largestCredit: 0 }));
const DEAL = { positions: [], offer: {}, options: [{ id: "add" }], lenders: [] };

it("asks for a key before any lender work", async () => {
  calls.length = 0;
  for (const [path, body] of [["identify", { payees: PAYEES }], ["research", { lender: "Alpha" }], ["advice", DEAL]] as const) {
    expect((await send(`/api/v1/${path}`, body)).status).toBe(401);
    expect((await send(`/api/v1/${path}`, body, KEYS.bad)).status).toBe(401);
    expect((await send(`/api/v1/${path}`, {}, KEYS.d)).status).toBe(400);
  }
  expect(calls).toHaveLength(0);
});

it("names lenders", async () => {
  mode = "good";
  const out = await (await send("/api/v1/identify", { payees: PAYEES }, KEYS.d)).json();
  expect(out).toEqual({ roles: { "ALPHA FUNDING": { role: "lender", lender: "Alpha" }, "OFFICE RENT": { role: "other" } }, unsure: [] });
});

it("researches a lender, shows its searches, and drops unsourced claims", async () => {
  mode = "good";
  calls.length = 0;
  const { jobId } = await (await send("/api/v1/research", { lender: "Alpha" }, KEYS.d)).json();
  expect((await api(`/api/v1/jobs/${jobId}`, { key: KEYS.b })).status).toBe(404);
  const events: { type: string }[] = [];
  let job;
  for (let i = 0; i < 100; i++) {
    job = await (await api(`/api/v1/jobs/${jobId}?after=${events.length}`, { key: KEYS.d })).json();
    if (job.status !== "processing") break;
    events.push(...(job.events ?? []));
    await new Promise((r) => setTimeout(r, 60));
  }
  expect(job).toMatchObject({
    status: "completed",
    result: { name: "Alpha", on_stacking: "prohibits", factor: { low: 1.2, high: 1.4 }, dropped: 2, sources: [{ url: PAGE }] },
  });
  expect(job.result.facts.map((f: { claim: string }) => f.claim)).toEqual(["Forbids a second advance.", "Forbids a second advance."]);
  expect(calls).toHaveLength(3); // two passes and a write-up
  expect(events.map((e) => e.type)).toContain("search");
});

it("advises only on options it was given", async () => {
  mode = "good";
  expect(await (await send("/api/v1/advice", DEAL, KEYS.d)).json()).toMatchObject({ option: "add", headline: "Fund a smaller amount." });
  opusReply = "bad-option";
  const refused = await send("/api/v1/advice", DEAL, KEYS.d);
  expect([refused.status, (await refused.json()).error]).toEqual([502, "BAD_REPLY"]);
  mode = "no-credit";
  expect((await send("/api/v1/advice", DEAL, KEYS.d)).status).toBe(402);
});

it("never stores or logs a readable AI key", () => {
  const files = readdirSync(".data/e2e-workflow", { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const content = readFileSync(`${file.parentPath}/${file.name}`, "latin1");
    for (const key of [KEYS.a, KEYS.c, KEYS.d, OPENAI]) expect(content.includes(key)).toBe(false);
  }
  for (const key of [KEYS.a, KEYS.d, KEYS.bad, OPENAI]) expect(log).not.toContain(key);
});
