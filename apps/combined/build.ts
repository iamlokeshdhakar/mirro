// Packs the services and their libraries into one file. Everywhere else Node runs the TypeScript
// as it is. Here it pays off: a small host has a tenth of a processor, and finding, reading and
// compiling some thousand files takes most of the start.
import { cp, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

await rm("dist", { recursive: true, force: true });
const result = await build({
  entryPoints: ["src/main.ts"],
  outdir: "dist",
  // Parts that are loaded on demand, like the AI providers' libraries, get files of their own.
  splitting: true,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  minifySyntax: true,
  keepNames: true,
  metafile: true,
  // Some libraries still use require(), which doesn't exist in ES modules.
  banner: {
    js: 'import{createRequire}from"node:module";import{fileURLToPath as __f}from"node:url";import{dirname as __d}from"node:path";const require=createRequire(import.meta.url),__filename=__f(import.meta.url),__dirname=__d(__filename);',
  },
});
// The worker reads its prompts from files next to the code.
await cp("../worker/src/prompts", "dist", {
  recursive: true,
  filter: (path) => !path.endsWith(".ts"),
});
await cp("../../packages/database/prisma/migrations", "dist/migrations", { recursive: true });
// Says that the files are ES modules, so dist/ also runs on its own, without the repository.
await writeFile("dist/package.json", '{ "type": "module" }\n');
for (const [file, { bytes }] of Object.entries(result.metafile.outputs)) {
  console.log(`${file}: ${Math.round(bytes / 1024)} KB`);
}
if (process.argv.includes("--analyze")) {
  const { analyzeMetafile } = await import("esbuild");
  console.log((await analyzeMetafile(result.metafile)).split("\n").slice(0, 40).join("\n"));
}
