import { NextResponse } from 'next/server';
import { exchangeIdentity, remainingSessionSeconds } from '@/lib/security/oidc-bridge';
import { openSecurityStore } from '@/lib/security/store';
export const runtime='nodejs';
let inFlight=0;
const json=(status:number,error:string)=>NextResponse.json({error},{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
 const path=process.env.CAUSAL_PROOF_OIDC_CONFIG;if(!path)return json(404,'OIDC bridge disabled.');
 const url=new URL(request.url);
 if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.search||request.headers.has('origin')||request.headers.has('cookie')||request.body!==null||request.headers.has('transfer-encoding')||(request.headers.get('content-length')??'0')!=='0')return json(400,'Use an empty local API request with a bearer access token, without browser cookies.');
 if(inFlight>=8)return json(503,'OIDC bridge unavailable.');
 inFlight++;
 try{
  const identity=await exchangeIdentity(path,request.headers.get('authorization'));
  const security=openSecurityStore();
  try{
   const user=security.getUserById(identity.userId);
   // Explicitly prevent upstream identities exercising global admin privileges.
   if(!user||user.disabled||user.role==='administrator')return json(401,'OIDC exchange denied.');
   const result=security.transaction(()=>{
    const current=security.getUserById(user.id);if(!current||current.disabled||current.role==='administrator')throw new Error('oidc_denied');
    const ttl=remainingSessionSeconds(identity.exp);
    // Reserve one further second for store time between calculation and insertion.
    if(ttl<2)throw new Error('oidc_denied');
    const created=security.createSession(current.id,(ttl-1)/60);if(Date.parse(created.session.expiresAt)>identity.exp*1000)throw new Error('oidc_denied');
    security.appendSecurity('login.oidc_exchange',current.id,null,{sessionId:created.session.id});return {current,created,ttl:ttl-1};
   });
   const response=NextResponse.json({user:result.current,session:result.created.session,csrfToken:result.created.csrfToken},{headers:{'Cache-Control':'no-store'}});
   const options={secure:process.env.NODE_ENV==='production',sameSite:'strict' as const,path:'/',maxAge:result.ttl};
   response.cookies.set({name:'causal_proof_session',value:result.created.token,httpOnly:true,...options});response.cookies.set({name:'causal_proof_csrf',value:result.created.csrfToken,httpOnly:false,...options});return response;
  }finally{security.close();}
 }catch(e){return e instanceof Error&&e.message==='oidc_denied'?json(401,'OIDC exchange denied.'):json(503,'OIDC bridge unavailable.');}finally{inFlight--;}
}
