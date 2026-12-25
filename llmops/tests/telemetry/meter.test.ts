import { test, expect } from "bun:test";
import { Meter } from "../../src/telemetry/meter";
const line = (obj: unknown) => JSON.stringify(obj) + "\n";
test("SSE split across UTF-8 boundaries counts a fragmented tool only once", () => {
  const m = new Meter(true, () => 7);
  const frame = (delta: object) => "data: " + line({ choices: [{ delta }] }) + "\n";
  const raw =
    frame({ role: "assistant" }) +
    frame({ content: "한글" }) +
    frame({ tool_calls: [{ index: 0 }] }) +
    frame({ tool_calls: [{ index: 0 }] }) +
    'data: {"usage":{"prompt_tokens":2,"completion_tokens":4}}\r\n\r\ndata: [DONE]';
  for (const byte of new TextEncoder().encode(raw)) m.feed(Uint8Array.of(byte));
  m.feed();
  expect([m.result(), m.firstMs, m.input, m.output, m.calls.size]).toEqual(["ok", 7, 2, 4, 1]);
});
test("separates partial streams, empty messages, malformed JSON and length stops", () => {
  for (const [raw, expected] of [
    ['data: {"choices":[{"delta":{"content":"x"}}]}', "truncated"],
    ['{"choices":[{"message":{}}]}', "empty"],
    ["not json", "invalid"],
    ['{"choices":[{"finish_reason":"length"}]}', "truncated"],
  ]) {
    const m = new Meter(raw.startsWith("data:"), () => 1);
    m.feed(new TextEncoder().encode(raw));
    m.feed();
    expect(m.result()).toBe(expected);
  }
});
