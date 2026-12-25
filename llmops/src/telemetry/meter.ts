// Inspect only protocol fields in memory. Never persist chunks, arguments, IDs from the provider or prompts.
export class Meter {
  firstMs?: number;
  input?: number;
  output?: number;
  finish?: string;
  calls = new Set<string>();
  done = false;
  parsed = false;
  invalid = false;
  private buffer = "";
  private decoder = new TextDecoder();
  constructor(
    private stream: boolean,
    private elapsed: () => number,
  ) {}
  private frame(raw: string) {
    if (!raw.trim()) return;
    if (raw.trim() === "[DONE]") {
      this.done = true;
      return;
    }
    try {
      const f = JSON.parse(raw);
      if (f.error) this.invalid = true;
      if (Number.isSafeInteger(f.usage?.prompt_tokens)) this.input = f.usage.prompt_tokens;
      if (Number.isSafeInteger(f.usage?.completion_tokens)) this.output = f.usage.completion_tokens;
      for (const c of f.choices ?? []) {
        this.parsed = true;
        const m = c.delta ?? c.message ?? {};
        if (m.content || m.tool_calls?.length) this.firstMs ??= this.elapsed();
        for (const [i, t] of (m.tool_calls ?? []).entries()) this.calls.add((c.index ?? 0) + "/" + (t.index ?? i));
        if (c.finish_reason)
          this.finish = ["stop", "tool_calls", "length", "content_filter", "function_call"].includes(
            c.finish_reason,
          )
            ? c.finish_reason
            : "other";
      }
    } catch {
      this.invalid = true;
    }
  }
  feed(bytes?: Uint8Array) {
    if (this.invalid) return;
    this.buffer += this.decoder.decode(bytes, { stream: !!bytes });
    if (this.stream) {
      const lines = this.buffer.split("\n");
      this.buffer = lines.pop()!;
      if (!bytes) {
        lines.push(this.buffer);
        this.buffer = "";
      }
      for (const line of lines) if (line.startsWith("data:")) this.frame(line.slice(5));
    }
    if (this.buffer.length > 2_000_000) {
      this.buffer = "";
      this.invalid = true;
    }
    if (!this.stream && !bytes) this.frame(this.buffer);
  }
  result() {
    if (this.invalid || !this.parsed) return "invalid";
    if (this.stream && !this.done && !this.finish) return "truncated";
    if (this.finish === "length" || this.finish === "content_filter") return "truncated";
    if (this.firstMs === undefined) return "empty";
    return "ok";
  }
}
