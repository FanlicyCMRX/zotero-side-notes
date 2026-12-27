import { build } from "esbuild";
import { mkdir, mkdtemp, readdir, rm, rmdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const names = (await readdir("tests")).filter(name => name.endsWith(".test.ts"));
if (!names.length) throw Error("No tests found");
const created = await mkdir(".test-dist", { recursive: true });
const outdir = await mkdtemp(join(".test-dist", "run-"));
try {
  await build({
    entryPoints: names.map(name => join("tests", name)), outdir,
    bundle: true, platform: "node", format: "esm", target: "node18",
    outExtension: { ".js": ".mjs" }
  });
  const files = names.map(name => join(outdir, name.slice(0, -3) + ".mjs"));
  const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(outdir, { recursive: true, force: true });
  if (created) await rmdir(".test-dist").catch(error => {
    if (error.code !== "ENOTEMPTY") throw error;
  });
}
