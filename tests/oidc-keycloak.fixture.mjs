import {randomBytes,createHash,createHmac,createPublicKey,verify} from 'node:crypto';
import {mkdtemp,cp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join,dirname,isAbsolute} from 'node:path';
import {spawn} from 'node:child_process';
import https from 'node:https';
import net from 'node:net';
import {makeTestTLS} from './oidc-tls.fixture.mjs';
const roleNames=['agent','observer','audit','principal'];
const rand=()=>randomBytes(24).toString('hex');
function base32(bytes){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,value=0,out='';
 for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5;}}
 if(bits)out+=alphabet[(value<<(5-bits))&31];return out;
}
function totp(secret,offset=0){
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)+offset));
 const h=createHmac('sha1',secret).update(counter).digest(),i=h[h.length-1]&15;
 return String((h.readUInt32BE(i)&0x7fffffff)%1000000).padStart(6,'0');
}
function wrongTotp(secret){
 const valid=new Set([-1,0,1].map(n=>totp(secret,n)));for(let x=0;x<1000000;x++){const s=String(x).padStart(6,'0');if(!valid.has(s))return s;}throw new Error('impossible otp');
}
export async function req(url,{ca,method='GET',form,json,headers={}}={}){
 return new Promise((resolve,reject)=>{
  const raw=form?Buffer.from(new URLSearchParams(form).toString()):json?Buffer.from(JSON.stringify(json)):null;
  const r=https.request(url,{ca,method,rejectUnauthorized:true,headers:{...(raw?{'Content-Type':form?'application/x-www-form-urlencoded':'application/json','Content-Length':raw.length}:{}),...headers}},res=>{
   const chunks=[];let n=0;res.on('data',d=>{n+=d.length;if(n>1_000_000)r.destroy(new Error('response limit'));else chunks.push(d);});
   res.on('end',()=>{let body;const text=Buffer.concat(chunks).toString();try{body=JSON.parse(text);}catch{body=text;}resolve({status:res.statusCode,body,headers:res.headers});});
  });r.on('error',reject);r.setTimeout(8000,()=>r.destroy(new Error('request timeout')));r.end(raw);
 });
}
async function port(){
 const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const p=server.address().port;await new Promise(r=>server.close(r));return p;
}
function claim(name,value){return {name,protocol:'openid-connect',protocolMapper:'oidc-hardcoded-claim-mapper',config:{'claim.name':name,'claim.value':value,'jsonType.label':'String','access.token.claim':'true','id.token.claim':'false','userinfo.token.claim':'false'}};}
const subjectMapper={name:'pilot-subject',protocol:'openid-connect',protocolMapper:'oidc-sub-mapper',config:{'access.token.claim':'true','introspection.token.claim':'true'}};
function audience(value){return {name:'pilot-resource',protocol:'openid-connect',protocolMapper:'oidc-audience-mapper',config:{'included.custom.audience':value,'access.token.claim':'true','id.token.claim':'false'}};}
export async function startLocalKeycloak(home,{withMfa=false}={}){
 if(!isAbsolute(home)||process.platform!=='linux'||process.getuid?.()===0||!(await readFile(join(home,'version.txt'),'utf8')).includes('26.8.4'))throw new Error('explicit verified Keycloak 26.8.4 required');
 const base=await mkdtemp(join(dirname(home),'oidc-run-')),copy=join(base,'keycloak');await cp(home,copy,{recursive:true});
 const tls=await makeTestTLS(join(base,'tls')),p=await port(),origin='https://127.0.0.1:'+p,realm='synthetic-'+rand().slice(0,12),issuer=origin+'/realms/'+realm;
 const clients=Object.fromEntries(roleNames.map(role=>[role,'pilot-'+role+'-'+rand().slice(0,8)]));
 const secrets=Object.fromEntries(roleNames.map(role=>[role,rand()]));
 const scopes={agent:'pilot:action',observer:'pilot:observe',audit:'pilot:audit',principal:'pilot:approve'};
 const pkceClient='pilot-pkce-'+rand().slice(0,8),pkceSecret=rand(),callback=origin+'/pilot-pkce-callback';
 const otpSecret=withMfa?randomBytes(20):null;
 const resourceSecret=rand(),audienceValue='agent-receipt-pilot',tenant='synthetic-tenant',principalUser='reviewer-'+rand().slice(0,8),principalPassword=rand();
 const altClient='pilot-alternate-'+rand().slice(0,8),altSecret=rand();
 const adminUser='bootstrap-'+rand().slice(0,8),adminPassword=rand();
 const clientProfiles=roleNames.map(role=>({
  clientId:clients[role],enabled:true,protocol:'openid-connect',publicClient:false,secret:secrets[role],standardFlowEnabled:false,
  directAccessGrantsEnabled:role==='principal',serviceAccountsEnabled:role!=='principal',fullScopeAllowed:false,
  attributes:{'access.token.header.type.rfc9068':'true','access.token.signed.response.alg':'ES256','access.token.lifespan':'120'},
  defaultClientScopes:[scopes[role]],optionalClientScopes:[],protocolMappers:[subjectMapper,claim('tenant',tenant),claim('client_id',clients[role]),audience(audienceValue)]
 }));
 clientProfiles.push({...clientProfiles.find(c=>c.clientId===clients.principal),clientId:altClient,secret:altSecret,protocolMappers:[subjectMapper,claim('tenant',tenant),claim('client_id',altClient),audience(audienceValue)]});
 clientProfiles.push({...clientProfiles.find(c=>c.clientId===clients.principal),clientId:pkceClient,secret:pkceSecret,standardFlowEnabled:true,directAccessGrantsEnabled:false,serviceAccountsEnabled:false,redirectUris:[callback],attributes:{'access.token.header.type.rfc9068':'true','access.token.signed.response.alg':'ES256','access.token.lifespan':'120','pkce.code.challenge.method':'S256'},protocolMappers:[subjectMapper,claim('tenant',tenant),claim('client_id',pkceClient),audience(audienceValue)]});
 clientProfiles.push({clientId:audienceValue,enabled:true,protocol:'openid-connect',publicClient:false,secret:resourceSecret,standardFlowEnabled:false,directAccessGrantsEnabled:false,serviceAccountsEnabled:false,fullScopeAllowed:false,defaultClientScopes:[],optionalClientScopes:[]});
 const flowExec=(authenticator,requirement,priority,extra={})=>({authenticator,authenticatorFlow:false,requirement,priority,userSetupAllowed:false,...extra});
 const subExec=(flowAlias,requirement,priority)=>({flowAlias,authenticatorFlow:true,requirement,priority,userSetupAllowed:false});
 const flow=(alias,topLevel,authenticationExecutions)=>({alias,providerId:'basic-flow',topLevel,builtIn:false,authenticationExecutions});
 if(withMfa){
  const pkce=clientProfiles.find(c=>c.clientId===pkceClient);
  pkce.defaultClientScopes=[scopes.principal,'basic'];
  pkce.protocolMappers.push({name:'actual-auth-time',protocol:'openid-connect',protocolMapper:'oidc-usersessionmodel-note-mapper',config:{'user.session.note':'AUTH_TIME','claim.name':'auth_time','jsonType.label':'long','access.token.claim':'true','id.token.claim':'true','userinfo.token.claim':'false','introspection.token.claim':'true'}});
  pkce.protocolMappers.push({name:'actual-achieved-acr',protocol:'openid-connect',protocolMapper:'oidc-acr-mapper',config:{'access.token.claim':'true','id.token.claim':'true','introspection.token.claim':'true'}});
 }
 const profile={
  realm,enabled:true,sslRequired:'all',defaultSignatureAlgorithm:'ES256',accessTokenLifespan:120,registrationAllowed:false,resetPasswordAllowed:false,
  ...(withMfa?{browserFlow:'pilot-step-up',otpPolicyType:'totp',otpPolicyAlgorithm:'HmacSHA1',otpPolicyInitialCounter:0,otpPolicyDigits:6,otpPolicyLookAheadWindow:1,otpPolicyPeriod:30,
   authenticatorConfig:[{alias:'pilot-loa1',config:{'loa-condition-level':'1','loa-max-age':'300'}},{alias:'pilot-loa2',config:{'loa-condition-level':'2','loa-max-age':'0'}}],
   authenticationFlows:[
    flow('pilot-step-up',true,[flowExec('auth-cookie','ALTERNATIVE',10),subExec('pilot-forms','ALTERNATIVE',20)]),
    flow('pilot-forms',false,[subExec('pilot-level1','CONDITIONAL',10),subExec('pilot-level2','CONDITIONAL',20)]),
    flow('pilot-level1',false,[flowExec('conditional-level-of-authentication','REQUIRED',10,{authenticatorConfig:'pilot-loa1'}),flowExec('auth-username-password-form','REQUIRED',20)]),
    flow('pilot-level2',false,[flowExec('conditional-level-of-authentication','REQUIRED',10,{authenticatorConfig:'pilot-loa2'}),flowExec('auth-otp-form','REQUIRED',20)])
   ]}:{}),
  defaultDefaultClientScopes:[],defaultOptionalClientScopes:[],
  clientScopes:roleNames.map(role=>({name:scopes[role],protocol:'openid-connect',attributes:{'include.in.token.scope':'true','display.on.consent.screen':'false'}})),
  clients:clientProfiles,
  users:[{username:principalUser,enabled:true,emailVerified:true,email:'synthetic-reviewer@example.invalid',requiredActions:[],firstName:'Synthetic',lastName:'Reviewer',credentials:[{type:'password',value:principalPassword,temporary:false},...(withMfa?[{type:'otp',userLabel:'synthetic test TOTP',secretData:JSON.stringify({value:base32(otpSecret)}),credentialData:JSON.stringify({subType:'totp',digits:6,counter:0,period:30,algorithm:'HmacSHA1',secretEncoding:'BASE32'})}]:[])]}],
  components:{'org.keycloak.keys.KeyProvider':[{name:'synthetic-es256',providerId:'ecdsa-generated',config:{priority:['1000'],enabled:['true'],active:['true'],algorithm:['ES256'],ecdsaEllipticCurve:['P-256']}}]}
 };
 await mkdir(join(copy,'data','import'),{recursive:true,mode:0o700});
 await writeFile(join(copy,'data','import',realm+'-realm.json'),JSON.stringify(profile),{mode:0o600});
 const child=spawn(join(copy,'bin','kc.sh'),['start-dev','--import-realm','--http-host=127.0.0.1','--http-enabled=false','--https-port='+p,'--https-certificate-file='+tls.certPath,'--https-certificate-key-file='+tls.keyPath,'--hostname='+origin,'--hostname-strict=true'],{cwd:copy,env:{...process.env,KC_BOOTSTRAP_ADMIN_USERNAME:adminUser,KC_BOOTSTRAP_ADMIN_PASSWORD:adminPassword,JAVA_OPTS_APPEND:'-Xms256m -Xmx1g'},stdio:['ignore','pipe','pipe']});
 let exited=false,log='';child.once('exit',()=>exited=true);
 // Keep logs bounded and private. Never emit raw provider logs or credentials.
 for(const s of [child.stdout,child.stderr])s.on('data',b=>{log=(log+b.toString()).slice(-12000);});
 async function shutdown(){if(!exited){child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,5000))]);if(!exited){child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));}}}
 async function stop(){await shutdown();await rm(base,{recursive:true,force:true});}
 try{
  let discovery=null;for(let i=0;i<120&&!exited;i++){try{const r=await req(issuer+'/.well-known/openid-configuration',{ca:tls.ca});if(r.status===200){discovery=r.body;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
  if(!discovery||discovery.issuer!==issuer)throw new Error('Keycloak readiness failed; exit='+exited+'; check disposable provider setup privately.');
  const tokenUrl=issuer+'/protocol/openid-connect/token';
  async function token(role,{scope,alternate=false}={}){
   if(alternate&&role!=='principal')throw new Error('test alternate principal only');
   const form={client_id:alternate?altClient:clients[role],client_secret:alternate?altSecret:secrets[role],grant_type:role==='principal'?'password':'client_credentials',...(role==='principal'?{username:principalUser,password:principalPassword}:{}),...(scope?{scope}:{})};
   const r=await req(tokenUrl,{ca:tls.ca,method:'POST',form});
   if(r.status!==200||!r.body.access_token)throw new Error('provider token request denied '+role+' status '+r.status+' code '+(r.body?.error??'unknown'));
   return r.body;
  }
  async function pkceLogin({wrongVerifier=false,acrLevel=null,wrongOtp=false}={}){
   const verifier=randomBytes(48).toString('base64url'),state=rand(),nonce=rand(),challenge=createHash('sha256').update(verifier).digest('base64url');
   const url=new URL(issuer+'/protocol/openid-connect/auth');
   Object.entries({client_id:pkceClient,redirect_uri:callback,response_type:'code',scope:'openid',state,nonce,code_challenge:challenge,code_challenge_method:'S256'}).forEach(([key,value])=>url.searchParams.set(key,value));
   if(acrLevel!==null)url.searchParams.set('claims',JSON.stringify({id_token:{acr:{essential:true,values:[String(acrLevel)]}}}));
   const page=await req(url.href,{ca:tls.ca});
   if(page.status!==200||typeof page.body!=='string')throw new Error('test login page unavailable');
   const form=page.body.match(/<form[^>]+id="kc-form-login"[^>]+action="([^"]+)"/i)||page.body.match(/<form[^>]+action="([^"]+)"[^>]+id="kc-form-login"/i);
   if(!form)throw new Error('expected Keycloak login form missing');
   const action=new URL(form[1].replaceAll('&amp;','&'),origin);
   if(action.origin!==origin||action.pathname!==('/realms/'+realm+'/login-actions/authenticate'))throw new Error('unexpected login destination');
   const cookies=(page.headers['set-cookie']??[]).map(c=>c.split(';')[0]).join('; ');
   let login=await req(action.href,{ca:tls.ca,method:'POST',headers:{Cookie:cookies},form:{username:principalUser,password:principalPassword}});
   if(acrLevel==='2'){
    if(login.status!==200||typeof login.body!=='string')throw new Error('expected OTP challenge not presented');
    const otpForm=login.body.match(/<form[^>]+id="kc-otp-login-form"[^>]+action="([^"]+)"/i)||login.body.match(/<form[^>]+action="([^"]+)"[^>]+id="kc-otp-login-form"/i);
    if(!otpForm)throw new Error('expected Keycloak OTP form missing');
    const otpUrl=new URL(otpForm[1].replaceAll('&amp;','&'),origin);
    if(otpUrl.origin!==origin||otpUrl.pathname!==('/realms/'+realm+'/login-actions/authenticate'))throw new Error('unexpected OTP destination');
    const updated=new Map(cookies.split('; ').filter(Boolean).map(c=>[c.split('=')[0],c]));
    for(const c of login.headers['set-cookie']??[]){const pair=c.split(';')[0];updated.set(pair.split('=')[0],pair);}
    login=await req(otpUrl.href,{ca:tls.ca,method:'POST',headers:{Cookie:[...updated.values()].join('; ')},form:{otp:wrongOtp?wrongTotp(otpSecret):totp(otpSecret)}});
    if(wrongOtp){if(login.status===302)throw new Error('wrong OTP unexpectedly redirected');return {wrongOtpDenied:true};}
   }
   if(login.status!==302||!login.headers.location)throw new Error('synthetic authorization code login failed status '+login.status);
   const redirect=new URL(login.headers.location);
   if(redirect.origin+redirect.pathname!==callback||redirect.searchParams.get('state')!==state||!redirect.searchParams.get('code'))throw new Error('unexpected code callback/state');
   const result=await req(tokenUrl,{ca:tls.ca,method:'POST',form:{grant_type:'authorization_code',client_id:pkceClient,client_secret:pkceSecret,redirect_uri:callback,code:redirect.searchParams.get('code'),code_verifier:wrongVerifier?rand():verifier}});
   if(wrongVerifier){if(result.status!==400||result.body?.error!=='invalid_grant')throw new Error('wrong PKCE verifier not denied');return {wrongVerifierDenied:true};}
   if(result.status!==200||!result.body.access_token||!result.body.id_token)throw new Error('PKCE token exchange denied status '+result.status);
   const [ah,ap,as]=result.body.id_token.split('.'),header=JSON.parse(Buffer.from(ah,'base64url')),payload=JSON.parse(Buffer.from(ap,'base64url'));const signingKey=(await jwks()).find(k=>k.kid===header.kid);
   if(header.alg!=='ES256'||!signingKey||payload.iss!==issuer||payload.aud!==pkceClient||payload.exp<=Math.floor(Date.now()/1000)||!verify('sha256',Buffer.from(ah+'.'+ap),{key:createPublicKey({key:signingKey,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(as,'base64url')))throw new Error('test ID token invalid');
   const checked={payload};
   if(checked.payload.nonce!==nonce)throw new Error('OIDC nonce mismatch');
   if(acrLevel!==null&&checked.payload.acr!==acrLevel)throw new Error('achieved ACR mismatch');
   return {access_token:result.body.access_token,id_token:result.body.id_token,clientId:pkceClient};
  }
  async function adminToken(){
   const r=await req(origin+'/realms/master/protocol/openid-connect/token',{ca:tls.ca,method:'POST',form:{client_id:'admin-cli',grant_type:'password',username:adminUser,password:adminPassword}});
   if(r.status!==200)throw new Error('synthetic admin authentication failed');return r.body.access_token;
  }
  async function admin(path,{method='GET',json}={}){return req(origin+'/admin/realms/'+realm+path,{ca:tls.ca,method,json,headers:{Authorization:'Bearer '+await adminToken()}});}
  async function jwks(){const r=await req(issuer+'/protocol/openid-connect/certs',{ca:tls.ca});if(r.status!==200)throw new Error('JWKS unavailable');return r.body.keys.filter(k=>k.kty==='EC'&&k.crv==='P-256'&&k.alg==='ES256'&&k.use==='sig').map(({kty,crv,x,y,kid,alg,use})=>({kty,crv,x,y,kid,alg,use}));}
  async function clientInfo(role){const r=await admin('/clients?clientId='+encodeURIComponent(clients[role]));if(r.status!==200||r.body.length!==1)throw new Error('synthetic client not found');return r.body[0];}
  async function updateClient(role,change){const c=await clientInfo(role),r=await admin('/clients/'+c.id,{method:'PUT',json:{...c,...change(c)}});if(r.status!==204)throw new Error('synthetic client update denied '+r.status);}
  async function rotate(){
   const info=await admin('');if(info.status!==200)throw new Error('synthetic realm read denied');
   const r=await admin('/components',{method:'POST',json:{name:'synthetic-rotation-'+rand().slice(0,8),parentId:info.body.id,providerId:'ecdsa-generated',providerType:'org.keycloak.keys.KeyProvider',config:{priority:['2000'],enabled:['true'],active:['true'],algorithm:['ES256'],ecdsaEllipticCurve:['P-256']}}});
   if(r.status!==201)throw new Error('synthetic key rotation denied '+r.status);
  }
  async function revoke(role,accessToken){
   const r=await req(issuer+'/protocol/openid-connect/revoke',{ca:tls.ca,method:'POST',form:{client_id:clients[role],client_secret:secrets[role],token:accessToken,token_type_hint:'access_token'}});
   return r.status;
  }
  async function introspect(role,accessToken){
   const r=await req(issuer+'/protocol/openid-connect/token/introspect',{ca:tls.ca,method:'POST',form:{client_id:audienceValue,client_secret:resourceSecret,token:accessToken}});
   return {status:r.status,active:r.body?.active===true,claims:r.body};
  }
  async function provisionIntrospection(dir){
   await mkdir(dir,{mode:0o700});const credentialsPath=join(dir,'introspection-client.json'),caPath=join(dir,'idp-ca.crt');
   await writeFile(credentialsPath,JSON.stringify({clientId:audienceValue,clientSecret:resourceSecret}),{mode:0o600});
   await writeFile(caPath,tls.ca,{mode:0o600});
   return {endpoint:issuer+'/protocol/openid-connect/token/introspect',caPath,credentialsPath};
  }
  return {base,tls,origin,issuer,realm,clients,scopes,tenant,audience:audienceValue,token,jwks,admin,updateClient,rotate,revoke,introspect,provisionIntrospection,pkceLogin,shutdown,stop};
 }catch(e){await stop();throw e;}
}
