import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// Use the same reviewed TypeScript verifier as the server. Compile only
// repository-owned source in memory; do not evaluate anything from the package.
const require = createRequire(import.meta.url);
const ts = require("typescript");
const trustedRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../lib");
const previous = require.extensions[".ts"];
require.extensions[".ts"] = (module, filename) => {
  const resolved=path.resolve(filename);
  if(!resolved.startsWith(trustedRoot+path.sep))throw new Error("Untrusted TypeScript source path.");
  const source=fs.readFileSync(resolved,"utf8");
  module._compile(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,resolved);
};
let verifyPackage, verifyCheckpoint;
try {
  ({verifyInvestigationPackage:verifyPackage}=require("../lib/persistence/package.ts"));
  ({verifyCheckpointEnvelope:verifyCheckpoint}=require("../lib/security/checkpoint-verification.ts"));
} finally { if(previous)require.extensions[".ts"]=previous;else delete require.extensions[".ts"]; }

const args=process.argv.slice(2);
const filename=args.shift();
let checkpointFile,publicKeyFile;
while(args.length) {
  const flag=args.shift(),value=args.shift();
  if(!value||value.startsWith("--")||!["--checkpoint","--public-key"].includes(flag)||(flag==="--checkpoint"?checkpointFile:publicKeyFile)){console.error("Invalid verifier arguments.");process.exit(2);}
  if(flag==="--checkpoint")checkpointFile=value;else publicKeyFile=value;
}
if(!filename||filename.startsWith("--")||Boolean(checkpointFile)!==Boolean(publicKeyFile)){
 console.error("Usage: npm run verify:package -- package.json [--checkpoint checkpoint.json --public-key public.pem]");process.exit(2);
}
function boundedFile(filename,max){const full=path.resolve(filename);const info=fs.statSync(full);if(!info.isFile()||info.size>max)throw new Error("File is not a bounded regular file.");return fs.readFileSync(full,"utf8");}
try{
 const pack=JSON.parse(boundedFile(filename,10_000_000));
 const result=verifyPackage(pack);
 if(!result.valid){console.error(`INVALID PACKAGE: ${result.issues.join("; ")}`);process.exit(1);}
 let anchor={valid:false,anchoredCount:0,unanchoredCount:pack.auditEvents.length};
 if(checkpointFile){
  anchor=verifyCheckpoint(JSON.parse(boundedFile(checkpointFile,100_000)),pack.investigation.id,pack.auditEvents,boundedFile(publicKeyFile,20_000));
  if(!anchor.valid){console.error(`INVALID CHECKPOINT: ${anchor.issues.join("; ")}`);process.exit(1);}
 }
 console.log(JSON.stringify({valid:true,structuralValid:result.structuralValid,semanticValid:result.semanticValid,trust:anchor.valid?"trusted_checkpoint_prefix":"untrusted_self_consistent",authenticity:"not_established",investigationId:pack.investigation.id,auditEvents:pack.auditEvents.length,head:result.integrity.headHash,anchoredCount:anchor.anchoredCount,unanchoredCount:anchor.unanchoredCount}));
}catch(error){console.error("INVALID PACKAGE: PACKAGE_READ_FAILED or malformed input.");process.exit(1);}
