import { start } from "./src/api/http";
export { start };

if (import.meta.main) {
  process.umask(0o077);
  const app = start();
  console.log("LLMOps", app.server.url.origin);
  for (const sig of ["SIGINT", "SIGTERM"] as const)
    process.once(sig, async () => {
      await app.close();
      process.exit(0);
    });
}
