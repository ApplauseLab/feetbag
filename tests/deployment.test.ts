import { expect, it } from "bun:test";

it("enforces publication and proxy contracts without AWS access", async () => {
  const result = Bun.spawn(["python3", "-B", "-m", "unittest", "discover", "-s", "tests/deployment", "-v"], {
    cwd: new URL("../", import.meta.url).pathname,
    stdout: "pipe", stderr: "pipe",
  });
  const [status, output, errors] = await Promise.all([
    result.exited, new Response(result.stdout).text(), new Response(result.stderr).text(),
  ]);
  if (status !== 0) throw new Error(output + errors);
  expect(status).toBe(0);
}, 120_000);
