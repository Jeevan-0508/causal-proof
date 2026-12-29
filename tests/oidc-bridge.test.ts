import { afterEach, describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyAccessToken, validateConfig, validateIntrospection, remainingSessionSeconds } from '../lib/security/oidc-bridge';
import { POST } from '../app/api/auth/oidc/route';
const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const jwk={...pair.publicKey.export({format:'jwk'}),kid:'k1',alg:'ES256',use:'sig'};
const issuer='https://127.0.0.1:9443/realms/synthetic';
const input={issuer,audience:'causal-proof',clientId:'client',tenant:'tenant',scope:'openid investigation',jwks:{keys:[jwk]},subjects:{subject:'usr-local'},caPath:'/tmp/operator-ca',credentialsPath:'/tmp/operator-credentials'};
const seconds=Math.floor(Date.now()/1000);
const claims={iss:issuer,aud:'causal-proof',sub:'subject',client_id:'client',azp:'client',tenant:'tenant',scope:'openid investigation',typ:'Bearer',jti:'token-id',iat:seconds-1,exp:seconds+120};
function jwt(p:object=claims,h:object={alg:'ES256',typ:'at+jwt',kid:'k1'}){const b=(value:object)=>Buffer.from(JSON.stringify(value)).toString('base64url');const msg=b(h)+'.'+b(p);return 'Bearer '+msg+'.'+sign('sha256',Buffer.from(msg),{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');}
afterEach(()=>{delete process.env.CAUSAL_PROOF_OIDC_CONFIG;});
describe('scoped OIDC bridge',()=>{
 it('rejects disabled endpoint by default',async()=>{expect((await POST(new Request('http://127.0.0.1/api/auth/oidc',{method:'POST'}))).status).toBe(404);});
 it('verifies exact signed access claims, pinned key and local subject',()=>{const cfg=validateConfig(input);expect(verifyAccessToken(jwt(),cfg,seconds).userId).toBe('usr-local');for(const patch of [{aud:['causal-proof']},{iss:'https://another.invalid'},{tenant:'other'},{client_id:'other'},{azp:'other'},{scope:'openid'},{sub:'unknown'},{typ:'ID'},{iat:seconds+1},{nbf:seconds+1},{exp:seconds}])expect(()=>verifyAccessToken(jwt({...claims,...patch}),cfg,seconds)).toThrow();for(const header of [{alg:'ES256',kid:'unknown',typ:'at+jwt'},{alg:'ES256',kid:'k1',typ:'JWT'},{alg:'none',kid:'k1',typ:'at+jwt'},{alg:'ES256',kid:'k1',typ:'at+jwt',jku:'https://untrusted.invalid'}])expect(()=>verifyAccessToken(jwt(claims,header),cfg,seconds)).toThrow();});
 it('binds introspection exactly and denies inactive or missing claims',()=>{const cfg=validateConfig(input),v=verifyAccessToken(jwt(),cfg,seconds);expect(()=>validateIntrospection({...claims,active:true},v.claims,seconds)).not.toThrow();for(const patch of [{active:false},{scope:'wrong'},{sub:'other'},{exp:undefined},{jti:'other'},{active:'true'}])expect(()=>validateIntrospection({...claims,active:true,...patch},v.claims,seconds)).toThrow();});
 it('rejects unsafe configuration and bounds session to token remaining lifetime',()=>{for(const patch of [{issuer:'http://127.0.0.1:9443/realms/synthetic'},{issuer:'https://localhost:9443/realms/synthetic'},{issuer:'https://127.0.0.1:9443/realms/synthetic?x=1'},{subjects:{}},{caPath:'relative'},{jwks:{keys:[{...jwk,d:'private'}]}}])expect(()=>validateConfig({...input,...patch})).toThrow();expect(remainingSessionSeconds(seconds+120,seconds*1000)).toBe(60);expect(remainingSessionSeconds(seconds+5,seconds*1000+100)).toBe(4);expect(()=>remainingSessionSeconds(seconds,seconds*1000)).toThrow();});
 it('rejects insecure config and browser/mixed requests before network',async()=>{const d=mkdtempSync(join(tmpdir(),'oidc-test-'));try{const cfgPath=join(d,'config.json');writeFileSync(cfgPath,JSON.stringify(input),{mode:0o644});process.env.CAUSAL_PROOF_OIDC_CONFIG=cfgPath;expect((await POST(new Request('http://127.0.0.1/api/auth/oidc',{method:'POST',headers:{authorization:jwt()}}))).status).toBe(503);for(const headers of [new Headers({authorization:jwt(),origin:'https://other.invalid'}),new Headers({authorization:jwt(),cookie:'existing=abc'})])expect((await POST(new Request('http://127.0.0.1/api/auth/oidc',{method:'POST',headers}))).status).toBe(400);}finally{rmSync(d,{recursive:true,force:true});}});
});
