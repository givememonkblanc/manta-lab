export async function command(
  cmd: string[],
  cwd: string,
  env: Record<string, string>,
  ms: number,
  stdin?: string,
) {
  const child = Bun.spawn(cmd, {
    cwd,
    env,
    stdin: stdin ? new Blob([stdin]) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: ms,
    killSignal: "SIGKILL",
  });
  async function drain(stream: ReadableStream<Uint8Array>) {
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of stream) text = (text + decoder.decode(chunk, { stream: true })).slice(-100000);
    return text;
  }
  const [code, out, err] = await Promise.all([child.exited, drain(child.stdout), drain(child.stderr)]);
  return { code, out, err };
}
