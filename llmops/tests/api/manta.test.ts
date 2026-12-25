import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { start } from "../../server";

const manta = Bun.which("manta");
test.skipIf(!manta)(
  "Manta discovers MCP and receives Fin observations through a local scripted model",
  async () => {
    const dir = mkdtempSync(tmpdir() + "/llmops-manta-");
    const token = crypto.randomUUID(),
      name = "mcp__llmops__fin_summary",
      agentName = "mcp__llmops__agent_summary";
    let offered = false,
      received = false,
      requests = 0;
    let agentOffered = false,
      agentReceived = false,
      auditOffered = false;
    const provider = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const body = (await req.json()) as {
          model: string;
          tools?: { function: { name: string } }[];
          messages: { role: string; content: string }[];
        };
        offered ||= !!body.tools?.some((t) => t.function.name === name);
        auditOffered ||= !!body.tools?.some((t) => t.function.name === "mcp__llmops__approval_audit");
        agentOffered ||= !!body.tools?.some((t) => t.function.name === agentName);
        received ||= body.messages.some(
          (m) => m.role === "tool" && m.content.includes('"observed":1') && m.content.includes("missingAlert"),
        );
        agentReceived ||= body.messages.some(
          (m) =>
            m.role === "tool" && m.content.includes('"approvalGapRuns":1') && m.content.includes('"task":"call"'),
        );
        const call = requests++ < 2;
        const tool =
          requests === 1 ? { name, arguments: "{}" } : { name: agentName, arguments: '{"task":"call"}' };
        const frame = (delta: object, finish_reason: string | null = null) =>
          "data: " +
          JSON.stringify({
            model: body.model,
            id: "chatcmpl-test" + requests,
            created: Math.floor(Date.now() / 1000),
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          "\n\n";
        return new Response(
          frame({ role: "assistant" }) +
            frame(
              call
                ? { tool_calls: [{ index: 0, id: "call_test" + requests, type: "function", function: tool }] }
                : { content: "LLMOPS_OK" },
            ) +
            frame({}, call ? "tool_calls" : "stop") +
            "data: [DONE]\n\n",
          { headers: { "Content-Type": "text/event-stream" } },
        );
      },
    });
    const app = start({
      LLMOPS_PORT: "0",
      LLMOPS_TOKEN: token,
      LLMOPS_DATA: dir,
      FIN_RUN_DIR: dir,
      LLMOPS_UPSTREAM: provider.url.origin + "/v1/chat/completions",
    });
    try {
      mkdirSync(dir + "/observations");
      writeFileSync(
        dir + "/progress.jsonl",
        JSON.stringify({ done: 1, at: new Date(), tasks: { call: 1 }, elapsedMs: 14 }) + "\n",
      );
      writeFileSync(
        dir + "/observations/observations.jsonl",
        JSON.stringify({
          id: "case",
          elapsedMs: 14,
          facts: {},
          events: [{ type: "dial" }],
          diagnostic: { reply: "", tools: [], responses: [200] },
        }) + "\n",
      );
      mkdirSync(dir + "/config/rustcode", { recursive: true });
      const url = app.server.url.origin;
      writeFileSync(
        dir + "/config/rustcode/config.toml",
        `
[[permissions]]
tool = "${name}"
pattern = "*"
action = "allow"
[[permissions]]
tool = "${agentName}"
pattern = "*"
action = "allow"
[[mcp_servers]]
name = "llmops"
transport = "http"
url = "${url}/mcp"
`,
      );
      const child = Bun.spawn(
        [
          manta!,
          "--provider",
          "openai",
          "--base-url",
          url + "/v1",
          "--model",
          "local-test",
          "--cwd",
          dir,
          "-p",
          "Read Fin summary",
        ],
        {
          cwd: dir,
          env: {
            HOME: dir,
            PATH: process.env.PATH,
            XDG_CONFIG_HOME: dir + "/config",
            XDG_DATA_HOME: dir + "/data",
            OPENAI_API_KEY: token,
          },
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const timer = setTimeout(() => child.kill(), 10000);
      const [code, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      clearTimeout(timer);
      expect(code, stderr.slice(-500)).toBe(0);
      expect(stdout).toContain("LLMOPS_OK");
      expect(offered).toBe(true);
      expect(received).toBe(true);
      expect(agentOffered).toBe(true);
      expect(auditOffered).toBe(true);
      expect(agentReceived).toBe(true);
      const result = (await (await fetch(url + "/api/overview")).json()) as {
        spans: { result: string; calls: number }[];
      };
      expect(result.spans.map((s) => [s.result, s.calls])).toEqual([
        ["ok", 0],
        ["ok", 1],
        ["ok", 1],
      ]);
    } finally {
      await app.close();
      await provider.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  },
  15000,
);
