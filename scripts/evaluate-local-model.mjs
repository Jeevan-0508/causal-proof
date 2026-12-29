// Only runs the included synthetic benchmark. No live Copilot provider, file input,
// network destination, prompt input, or download feature is exposed.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const file = fileURLToPath(new URL("../lib/copilot/local-model-evaluation.ts", import.meta.url));
// Compile exactly this checked-in TypeScript source using existing dev dependency.
// Scope the loader to the exact file; no user-supplied path can enter the loader.
const previous = require.extensions[".ts"];
require.extensions[".ts"] = (module, filename) => {
  if (filename !== file) throw new Error("Unexpected TypeScript module.");
  const output = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  module._compile(output, filename);
};
let adapter;
try {
  adapter = require(file);
} finally {
  if (previous) require.extensions[".ts"] = previous;
  else delete require.extensions[".ts"];
}
let model;
try { model = adapter.parseModelArgs(process.argv.slice(2)); }
catch { console.error("Usage: node scripts/evaluate-local-model.mjs --synthetic-only --model <qwen2.5:0.5b|qwen2.5:1.5b|llama3.2:3b>"); process.exit(2); }
const report = await adapter.evaluateSyntheticModel(model);
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.allPassed ? 0 : 1;
