import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const within=(parent,child)=>parent===child||child.startsWith(parent+path.sep);
function privateDirectory(value,name){
 if(!value||!path.isAbsolute(value))throw new Error(`${name} must be an explicit absolute private directory.`);
 const info=fs.lstatSync(value);if(!info.isDirectory()||info.isSymbolicLink())throw new Error(`${name} must be an existing regular directory.`);
 if(process.platform!=="win32"&&((info.mode&0o077)!==0||(typeof process.getuid==="function"&&info.uid!==process.getuid())))throw new Error(`${name} must be owned by the service identity and mode 0700 or stricter.`);
 const real=fs.realpathSync(value);
 if(within(root,real)||within(real,root))throw new Error(`${name} must be separate from the source checkout.`);
 return real;
}
function privateFile(value,name,allowMissing=true){
 if(!value||!path.isAbsolute(value))throw new Error(`${name} must be an absolute file path.`);
 const parent=privateDirectory(path.dirname(value),name+" parent");
 const resolved=path.join(parent,path.basename(value));
 try{
  const info=fs.lstatSync(resolved);if(!info.isFile()||info.isSymbolicLink())throw new Error(`${name} must be a regular file, not a link.`);
  if(process.platform!=="win32"&&((info.mode&0o077)!==0||(typeof process.getuid==="function"&&info.uid!==process.getuid())))throw new Error(`${name} must be private and service-owned.`);
 }catch(error){if(!allowMissing||error.code!=="ENOENT")throw error;}
 return resolved;
}
try{
 if(process.argv.slice(2).some((arg)=>arg!=="--validate-only")||process.argv.slice(2).length>1)throw new Error("Only --validate-only is accepted.");
 const [major,minor]=process.versions.node.split(".").map(Number);
 if(major!==24&&(major!==22||minor<12))throw new Error("Use Node.js 22.12+ or 24.");
 if(process.env.CAUSAL_PROOF_DEMO_MODE==="true")throw new Error("The private deployment launcher refuses demo mode.");
 const port=Number(process.env.CAUSAL_PROOF_PORT??"3000");if(!Number.isInteger(port)||port<1024||port>65535)throw new Error("Choose an unprivileged loopback port 1024–65535.");
 const db=privateFile(process.env.CAUSAL_PROOF_DB_PATH,"CAUSAL_PROOF_DB_PATH");
 if(!fs.existsSync(db)&&(process.env.CAUSAL_PROOF_BOOTSTRAP_TOKEN?.length??0)<32)throw new Error("New database requires an explicit operator-generated bootstrap token of at least 32 characters.");
 const keys=privateDirectory(process.env.CAUSAL_PROOF_KEY_DIR,"CAUSAL_PROOF_KEY_DIR");
 const anchors=privateDirectory(process.env.CAUSAL_PROOF_ANCHOR_DIR,"CAUSAL_PROOF_ANCHOR_DIR");
 const directories=[path.dirname(db),keys,anchors];
 for(let i=0;i<directories.length;i++)for(let j=i+1;j<directories.length;j++)if(within(directories[i],directories[j])||within(directories[j],directories[i]))throw new Error("Database, key and anchor directories must be distinct and non-nested.");
 let restore;
 if(process.env.CAUSAL_PROOF_RESTORE_PATH){
  restore=privateFile(process.env.CAUSAL_PROOF_RESTORE_PATH,"CAUSAL_PROOF_RESTORE_PATH");
  if(fs.existsSync(restore)||directories.some((dir)=>within(dir,path.dirname(restore))||within(path.dirname(restore),dir)))throw new Error("Restore requires a separate private, clean target directory.");
 }
 if(process.argv.includes("--validate-only")){console.log("Private loopback configuration validated; no service launched.");process.exit(0);}
 if(!fs.existsSync(path.join(root,".next","BUILD_ID")))throw new Error("Run npm run build before starting the private service.");
 if(process.platform!=="win32")process.umask(0o077);
 const env={...process.env,NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",CAUSAL_PROOF_DEMO_MODE:"false",CAUSAL_PROOF_DB_PATH:db,CAUSAL_PROOF_KEY_DIR:keys,CAUSAL_PROOF_ANCHOR_DIR:anchors,...(restore?{CAUSAL_PROOF_RESTORE_PATH:restore}:{})};
 const child=spawn(process.execPath,[path.join(root,"node_modules/next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{cwd:root,env,stdio:"inherit"});
 for(const signal of ["SIGTERM","SIGINT"])process.once(signal,()=>child.kill(signal));
 child.on("error",()=>{console.error("Local server failed to launch.");process.exitCode=1;});
 child.on("exit",(code)=>{process.exitCode=code??1;});
}catch(error){console.error(`Local deployment rejected: ${error.message}`);process.exit(1);}
