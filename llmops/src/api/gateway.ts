import { uuid, type Sample } from "../telemetry/events";
import { Meter } from "../telemetry/meter";

export interface Gateway {
  endpoint: string;
  key?: string;
  timeoutMs: number;
  save: (sample: Sample) => void;
}
export async function forward(req: Request, opts: Gateway): Promise<Response> {
  const body = (await req.json().catch(() => null)) as {
    model?: string;
    messages?: unknown[];
    tools?: unknown[];
  } | null;
  if (typeof body?.model !== "string" || !body.model.trim() || !Array.isArray(body.messages))
    return new Response("Invalid request", { status: 400 });
  const id = req.headers.get("x-trace-id") ?? crypto.randomUUID();
  if (!uuid(id)) return new Response("Expected a UUID", { status: 400 });
  const trace = id.toLowerCase();
  const headers = { "X-Trace-Id": trace, "Cache-Control": "no-store" };
  const start = performance.now(),
    elapsed = () => Math.round(performance.now() - start);
  const sample: Sample = {
    trace,
    phase: "model",
    at: Date.now(),
    ms: 0,
    result: "pending",
    model: /^[A-Za-z0-9_.:/-]{1,100}$/.test(body.model) ? body.model : "other",
    available: Array.isArray(body.tools) ? body.tools.length : 0,
  };
  let saved = false;
  const controller = new AbortController();
  const finish = (result: string) => {
    if (saved) return;
    saved = true;
    clearTimeout(timer);
    req.signal.removeEventListener("abort", cancel);
    sample.ms = elapsed();
    sample.result = result;
    try {
      opts.save(sample);
    } catch {
      console.error("Telemetry write failed");
    }
  };
  const cancel = () => {
    finish("cancelled");
    controller.abort();
  };
  const timer = setTimeout(() => {
    finish("timeout");
    controller.abort();
  }, opts.timeoutMs);
  req.signal.addEventListener("abort", cancel, { once: true });
  if (req.signal.aborted) cancel();
  try {
    const upstream = await fetch(opts.endpoint, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(opts.key ? { Authorization: "Bearer " + opts.key } : {}),
      },
      body: JSON.stringify(body),
    });
    sample.http = upstream.status;
    sample.headersMs = elapsed();
    if (!upstream.ok || !upstream.body) {
      finish("http_error");
      await upstream.body?.cancel().catch(() => {});
      return Response.json(
        { error: "Upstream request failed" },
        { status: upstream.status >= 400 ? upstream.status : 502, headers },
      );
    }
    const reader = upstream.body.getReader();
    const stream = upstream.headers.get("content-type")?.includes("text/event-stream") ?? false;
    const meter = new Meter(stream, elapsed);
    const output = new ReadableStream<Uint8Array>({
      async pull(out) {
        try {
          const { value, done } = await reader.read();
          if (done) {
            meter.feed();
            Object.assign(sample, {
              firstMs: meter.firstMs,
              input: meter.input,
              output: meter.output,
              calls: meter.calls.size,
              finish: meter.finish,
            });
            finish(meter.result());
            out.close();
          } else {
            meter.feed(value);
            sample.firstMs = meter.firstMs;
            out.enqueue(value);
          }
        } catch {
          finish("transport");
          out.error(new Error("Upstream interrupted"));
        }
      },
      cancel() {
        cancel();
        return reader.cancel().catch(() => {});
      },
    });
    return new Response(output, {
      headers: { ...headers, "Content-Type": stream ? "text/event-stream" : "application/json" },
    });
  } catch {
    finish("transport");
    return Response.json({ error: sample.result }, { status: sample.result === "timeout" ? 504 : 502, headers });
  }
}
