import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import https from 'node:https';
const exec=promisify(execFile);
async function openssl(args){await exec('/usr/bin/openssl',args,{maxBuffer:128000});}
export async function makeTestTLS(dir,{wrongName=false}={}){
 await mkdir(dir,{mode:0o700});
 const caKey=join(dir,'ca.key'),caCert=join(dir,'ca.crt'),key=join(dir,'server.key'),cert=join(dir,'server.crt'),csr=join(dir,'server.csr'),ext=join(dir,'ext.conf');
 await openssl(['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','1','-keyout',caKey,'-out',caCert,'-subj','/CN=Synthetic Pilot CA','-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign']);
 await openssl(['req','-new','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-keyout',key,'-out',csr,'-subj','/CN=Synthetic Pilot']);
 await writeFile(ext,'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName='+ (wrongName?'DNS:wrong.invalid':'IP:127.0.0.1')+'\n');
 await openssl(['x509','-req','-in',csr,'-CA',caCert,'-CAkey',caKey,'-CAcreateserial','-out',cert,'-days','1','-extfile',ext]);await chmod(key,0o600);
 return {certPath:cert,keyPath:key,ca:await readFile(caCert)};
}
export function tlsRequest(url,{ca,method='POST',headers={},body={}}={}){
 return new Promise((resolve,reject)=>{
  const raw=method==='GET'?null:Buffer.from(JSON.stringify(body));
  const req=https.request(url,{ca,method,rejectUnauthorized:true,headers:{...(raw?{'Content-Type':'application/json','Content-Length':raw.length}:{}),...headers}},res=>{
   const chunks=[];res.on('data',d=>chunks.push(d));res.on('end',()=>{try{resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString())});}catch(e){reject(e);}});
  });
  req.on('error',reject);req.setTimeout(5000,()=>req.destroy(new Error('timeout')));req.end(raw);
 });
}
