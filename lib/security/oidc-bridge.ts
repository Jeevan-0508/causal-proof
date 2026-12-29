import { createHash, createPublicKey, verify } from 'node:crypto';
import { constants, openSync, fstatSync, lstatSync, closeSync, readSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import https from 'node:https';
import { z } from 'zod';
const label=z.string().min(1).max(200).regex(/^[^\x00-\x20\x7f]+$/);
const b64point=z.string().regex(/^[A-Za-z0-9_-]{43}$/).refine(v=>Buffer.from(v,'base64url').toString('base64url')===v);
const jwk=z.strictObject({kty:z.literal('EC'),crv:z.literal('P-256'),x:b64point,y:b64point,kid:label,alg:z.literal('ES256'),use:z.literal('sig')});
const schema=z.strictObject({issuer:z.string().max(512),audience:label,clientId:label,tenant:label,scope:z.string().min(1).max(200).refine(s=>s.split(' ').every(v=>label.safeParse(v).success)&&new Set(s.split(' ')).size===s.split(' ').length),jwks:z.strictObject({keys:z.array(jwk).min(1).max(4)}),subjects:z.record(label,z.string().regex(/^usr-[A-Za-z0-9-]{1,100}$/)),caPath:z.string().refine(isAbsolute),credentialsPath:z.string().refine(isAbsolute)});
export type OidcConfig=z.infer<typeof schema>;
type Claims=Record<string,unknown>;
const exact=(o:object,keys:string[])=>Object.keys(o).sort().join(',')===[...keys].sort().join(',');
const parse=(bytes:Buffer)=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
function denied():never {throw new Error('oidc_denied');}
function unavailable():never {throw new Error('oidc_unavailable');}
export function validateConfig(input:unknown):OidcConfig {
 const c=schema.parse(input),url=new URL(c.issuer);
 if(url.protocol!=='https:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.search||url.hash||!/^\/realms\/[A-Za-z0-9._-]+$/.test(url.pathname)||url.href!==c.issuer||new Set(c.jwks.keys.map(k=>k.kid)).size!==c.jwks.keys.length||Object.keys(c.subjects).length<1||Object.keys(c.subjects).length>100||new Set(Object.values(c.subjects)).size!==Object.keys(c.subjects).length)unavailable();
 for(const k of c.jwks.keys)createPublicKey({key:k,format:'jwk'});
 return c;
}
function decode(segment:string){const bytes=Buffer.from(segment,'base64url');if(bytes.toString('base64url')!==segment)denied();return bytes;}
export function verifyAccessToken(authorization:string|null,c:OidcConfig,now=Math.floor(Date.now()/1000)):{userId:string;claims:Claims}{
 try{
  if(!authorization||authorization.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))denied();
  const [a,b,s]=authorization.slice(7).split('.'),h=parse(decode(a)),claim=parse(decode(b));
  if(!h||typeof h!=='object'||Array.isArray(h)||!exact(h,['alg','kid','typ'])||h.alg!=='ES256'||h.typ!=='at+jwt')denied();
  const key=c.jwks.keys.find(k=>k.kid===h.kid);if(!key)denied();
  const signature=decode(s);if(signature.length!==64||!verify('sha256',Buffer.from(a+'.'+b),{key:createPublicKey({key,format:'jwk'}),dsaEncoding:'ieee-p1363'},signature))denied();
  if(!claim||typeof claim!=='object'||Array.isArray(claim)||claim.iss!==c.issuer||claim.aud!==c.audience||claim.client_id!==c.clientId||claim.azp!==c.clientId||claim.tenant!==c.tenant||claim.scope!==c.scope||claim.typ!=='Bearer'||!label.safeParse(claim.sub).success||!label.safeParse(claim.jti).success||!Object.hasOwn(c.subjects,claim.sub))denied();
  const nbf=claim.nbf===undefined?claim.iat:claim.nbf;
  if(![claim.iat,nbf,claim.exp].every(Number.isSafeInteger)||claim.iat<0||claim.iat>now||nbf<claim.iat||nbf>now||claim.exp<=now||claim.exp<=nbf||claim.exp-claim.iat>300)denied();
  return {userId:c.subjects[claim.sub],claims:Object.freeze(Object.fromEntries(['iss','aud','sub','client_id','azp','tenant','scope','typ','jti','iat','nbf','exp'].map(k=>[k,claim[k]])))};
 }catch{denied();}
}
export function validateIntrospection(value:unknown,claims:Claims,now=Math.floor(Date.now()/1000)):void {
 if(!value||typeof value!=='object'||Array.isArray(value))unavailable();
 const r=value as Claims;if(r.active!==true)denied();
 for(const k of ['iss','aud','sub','client_id','azp','scope','tenant','exp','iat','jti','typ'])if(r[k]===undefined||r[k]!==claims[k])denied();
 if(r.nbf!==claims.nbf||typeof r.exp!=='number'||r.exp<=now)denied();
}
export function remainingSessionSeconds(exp:number,nowMs=Date.now()):number{const ttl=Math.min(60,Math.floor((exp*1000-nowMs)/1000));if(!Number.isSafeInteger(ttl)||ttl<1)denied();return ttl;}
function protectedRead(path:string,max:number):Buffer {
 // This profile deliberately requires POSIX ownership/permission verification;
 // it does not pretend to validate Windows ACLs.
 const uid=process.getuid?.();if(process.platform!=='linux'||uid===undefined||uid===0||!isAbsolute(path))unavailable();
 const before=lstatSync(path);if(!before.isFile()||before.isSymbolicLink()||before.uid!==uid||(before.mode&0o077)!==0||before.size<1||before.size>max)unavailable();
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const st=fstatSync(fd);if(!st.isFile()||st.ino!==before.ino||st.dev!==before.dev||st.uid!==uid||(st.mode&0o077)!==0||st.size<1||st.size>max)unavailable();const bytes=Buffer.alloc(max+1);let n=0;while(n<bytes.length){const got=readSync(fd,bytes,n,bytes.length-n,null);if(!got)break;n+=got;}const after=fstatSync(fd);if(n!==st.size||n>max||after.size!==st.size||after.mtimeMs!==st.mtimeMs||after.ctimeMs!==st.ctimeMs)unavailable();return bytes.subarray(0,n);}finally{closeSync(fd);}
}
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const credential=z.strictObject({clientId:label,clientSecret:z.string().min(16).max(512).regex(/^[^\x00-\x1f\x7f]+$/)});
function introspect(c:OidcConfig,authorization:string,ca:Buffer,creds:z.infer<typeof credential>):Promise<unknown>{
 const data=Buffer.from(new URLSearchParams({client_id:creds.clientId,client_secret:creds.clientSecret,token:authorization.slice(7),token_type_hint:'access_token'}).toString());
 return new Promise((resolve,reject)=>{
  let done=false;const finish=(error:boolean,result?:unknown)=>{if(done)return;done=true;clearTimeout(timer);error?reject(new Error('oidc_unavailable')):resolve(result);};
  const req=https.request(c.issuer+'/protocol/openid-connect/token/introspect',{ca,method:'POST',rejectUnauthorized:true,minVersion:'TLSv1.3',agent:false,headers:{'Content-Type':'application/x-www-form-urlencoded','Content-Length':data.length,Accept:'application/json','Cache-Control':'no-store'}},res=>{
   if(res.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']??'')){res.destroy();finish(true);return;}
   const chunks:Buffer[]=[];let size=0;res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>16384){res.destroy();finish(true);}else chunks.push(chunk);});res.on('aborted',()=>finish(true));res.on('error',()=>finish(true));res.on('end',()=>{try{finish(false,parse(Buffer.concat(chunks)));}catch{finish(true);}});
  });const timer=setTimeout(()=>{req.destroy();finish(true);},3000);timer.unref();req.on('error',()=>finish(true));req.end(data);
 });
}
export async function exchangeIdentity(configPath:string,authorization:string|null){
 let configBytes:Buffer,ca:Buffer,secret:Buffer,c:OidcConfig,creds:z.infer<typeof credential>;
 try{configBytes=protectedRead(configPath,32768);c=validateConfig(parse(configBytes));ca=protectedRead(c.caPath,65536);secret=protectedRead(c.credentialsPath,4096);creds=credential.parse(parse(secret));if(creds.clientId!==c.audience)unavailable();}catch{unavailable();}
 const start=Date.now(),v=verifyAccessToken(authorization,c);
 const response=await introspect(c,authorization!,ca,creds);validateIntrospection(response,v.claims);
 if(Date.now()<start)unavailable();
 try{if(digest(protectedRead(configPath,32768))!==digest(configBytes)||digest(protectedRead(c.caPath,65536))!==digest(ca)||digest(protectedRead(c.credentialsPath,4096))!==digest(secret))unavailable();}catch{unavailable();}
 return {userId:v.userId,exp:v.claims.exp as number};
}
