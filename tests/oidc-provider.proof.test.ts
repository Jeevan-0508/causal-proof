import { test, expect } from 'vitest';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
// @ts-expect-error isolated JavaScript synthetic provider fixture (no production import)
import { startLocalKeycloak } from './oidc-keycloak.fixture.mjs';
import { POST } from '../app/api/auth/oidc/route';
import { requireAuth, requirePermission } from '../lib/security/auth';
import { openSecurityStore, hashPassword } from '../lib/security/store';
import { openInvestigationRepository } from '../lib/persistence/sqlite';
import { demoInvestigation } from '../lib/domain/demo';
const decode=(token:string)=>JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
const call=(token:string)=>POST(new Request('http://127.0.0.1/api/auth/oidc',{method:'POST',headers:{authorization:'Bearer '+token}}));
test.skipIf(!process.env.CAUSAL_PROOF_KEYCLOAK_HOME)('actual isolated Keycloak ES256 PKCE-issued token, introspection and local RBAC',async()=>{
 const k=await startLocalKeycloak(process.env.CAUSAL_PROOF_KEYCLOAK_HOME);
 try{
  const {access_token:token,id_token:idToken,clientId}=await k.pkceLogin();const claims=decode(token);
  expect((await k.pkceLogin({wrongVerifier:true})).wrongVerifierDenied).toBe(true);
  const directory=join(k.base,'causal-proof');await mkdir(directory,{mode:0o700});
  process.env.CAUSAL_PROOF_DB_PATH=join(directory,'db.sqlite');
  const repo=openInvestigationRepository();repo.createInvestigation(demoInvestigation);repo.createInvestigation({...demoInvestigation,id:'INV-PROOF-OTHER'});repo.close();
  const store=openSecurityStore();const user=store.createUser({username:'synthetic-oidc-auditor',displayName:'Synthetic auditor',role:'read_only_auditor',passwordHash:await hashPassword('synthetic-proof-only-password')});store.addMembership(demoInvestigation.id,user.id,'read_only_auditor',null);store.close();
  const provision=await k.provisionIntrospection(join(directory,'idp'));
  const config={issuer:k.issuer,audience:k.audience,clientId,tenant:k.tenant,scope:claims.scope,jwks:{keys:await k.jwks()},subjects:{[claims.sub]:user.id},caPath:provision.caPath,credentialsPath:provision.credentialsPath};
  const configPath=join(directory,'config.json');await writeFile(configPath,JSON.stringify(config),{mode:0o600});process.env.CAUSAL_PROOF_OIDC_CONFIG=configPath;
  expect((await call(idToken)).status).toBe(401);
  expect((await call((await k.token('agent')).access_token)).status).toBe(401);
  const before=Date.now(),result=await call(token);expect(result.status).toBe(200);const payload=await result.json();expect(payload.user.id).toBe(user.id);expect(payload.user.role).toBe('read_only_auditor');expect(Date.parse(payload.session.expiresAt)).toBeLessThanOrEqual(Math.min(before+60000,claims.exp*1000));
  const cookie=result.headers.get('set-cookie')?.match(/causal_proof_session=([^;]+)/)?.[0];expect(cookie).toBeTruthy();
  const auth=requireAuth(new Request('http://127.0.0.1/api/investigations',{headers:{cookie:cookie!}}));try{requirePermission(auth,'investigation.read',demoInvestigation.id);expect(()=>requirePermission(auth,'investigation.read','INV-PROOF-OTHER')).toThrow();expect(()=>requirePermission(auth,'evidence.mutate',demoInvestigation.id)).toThrow();}finally{auth.security.close();}
  // Revoke the actual token through the issuing PKCE client using its own synthetic credentials.
  const sessionId=claims.sid;expect(typeof sessionId).toBe('string');
  const loggedOut=await k.admin('/sessions/'+sessionId,{method:'DELETE'});expect(loggedOut.status).toBe(204);
  expect((await k.introspect('principal',token)).active).toBe(false);expect((await call(token)).status).toBe(401);
  // Already-issued local session remains valid only until the explicitly short expiry.
  const residual=requireAuth(new Request('http://127.0.0.1/api/investigations',{headers:{cookie:cookie!}}));residual.security.close();
  const fresh=(await k.pkceLogin()).access_token;const sec=openSecurityStore();sec.setUserDisabled(user.id,true,user.id);sec.close();expect((await call(fresh)).status).toBe(401);
  await k.shutdown();expect((await call(fresh)).status).toBe(503);
 }finally{delete process.env.CAUSAL_PROOF_OIDC_CONFIG;delete process.env.CAUSAL_PROOF_DB_PATH;await k.stop();}
},150_000);
