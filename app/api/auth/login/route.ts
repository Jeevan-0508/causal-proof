import { NextResponse } from "next/server";
import { AuthError, enforceRequestSize, setSessionCookie } from "@/lib/security/auth";
import { openSecurityStore, verifyPassword } from "@/lib/security/store";

export const runtime = "nodejs";

const MAX_BODY_BYTES=50_000;
async function readLoginBody(request:Request):Promise<Record<string,unknown>> {
  enforceRequestSize(request,MAX_BODY_BYTES);
  if(!request.body)throw new AuthError("Login JSON required.",400);
  const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let bytes=0,text="";
  try {
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BODY_BYTES){void reader.cancel().catch(()=>{});throw new AuthError("Request is too large",413);}text+=decoder.decode(value,{stream:true});}
    text+=decoder.decode();
    const parsed:unknown=JSON.parse(text);
    if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error();
    return parsed as Record<string,unknown>;
  }catch(error){if(error instanceof AuthError)throw error;throw new AuthError("Invalid login request.",400);}
  finally{reader.releaseLock();}
}

export async function POST(request: Request) {
  const security = openSecurityStore();
  try {
    const body=await readLoginBody(request);
    if(typeof body.username!=="string"||typeof body.password!=="string"||body.username.length>128||Buffer.byteLength(body.password)>1024)throw new AuthError("Invalid login request.",400);
    const username=body.username.trim().toLowerCase(),password=body.password;
    const found=/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username)?security.getUserByUsername(username):null;
    // Inbound forwarding headers have no established trust boundary. Rate-limit
    // by the server's canonical existing account ID. All unknown names share one
    // bounded bucket, so untrusted usernames cannot create unbounded limiter rows.
    const key=found?`login:account:${found.user.id}`:"login:unknown";
    const limit=security.rateLimit(key);
    if (!limit.allowed) return NextResponse.json({ error: "Too many login attempts. Try again later.", retryAfterSeconds: limit.retryAfterSeconds }, { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } });
    const valid = Boolean(found && !found.user.disabled && await verifyPassword(password, found.passwordHash));
    if (!valid) { security.appendSecurity("login.failure", null, null, { account:found?found.user.id:"unknown" }); return NextResponse.json({ error: "Invalid credentials." }, { status: 401 }); }
    security.resetRateLimit(key); const created = security.createSession(found!.user.id); security.appendSecurity("login.success", found!.user.id, null, { sessionId: created.session.id });
    const response = NextResponse.json({ user: found!.user, session: created.session, csrfToken: created.csrfToken }); setSessionCookie(response, created.token); response.cookies.set({ name: "causal_proof_csrf", value: created.csrfToken, httpOnly: false, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 480 * 60 }); return response;
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Login failed." }, { status: error instanceof AuthError ? error.status : 400 }); }
  finally { security.close(); }
}
