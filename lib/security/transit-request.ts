import { AuthError } from "./auth";

/** Small operator action body, including a streaming size bound if no Content-Length. */
export async function readCheckpointRequest(request:Request,allowEmpty=false):Promise<Record<string,unknown>> {
  const maxBytes=20_000;
  const length=request.headers.get("content-length");
  if(length!==null) {
    if(!/^\d+$/.test(length))throw new AuthError("Invalid request length.",400);
    if(Number(length)>maxBytes)throw new AuthError("Request is too large.",413);
  }
  if(!request.body){if(allowEmpty)return {};throw new AuthError("JSON object required.",400);}
  const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>maxBytes){void reader.cancel().catch(()=>{});throw new AuthError("Request is too large.",413);}
      chunks.push(value);
    }
    if(size===0&&allowEmpty)return {};
    const parsed:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
    if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error();
    return parsed as Record<string,unknown>;
  }catch(error){if(error instanceof AuthError)throw error;throw new AuthError("Valid JSON object required.",400);}
  finally{reader.releaseLock();}
}
