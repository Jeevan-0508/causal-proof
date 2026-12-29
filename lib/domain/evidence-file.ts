import { createHash } from "node:crypto";
import { z } from "zod";
import { hashEvidencePayload } from "./canonical";
import type { EvidenceRecord } from "./types";
export const MAX_SOURCE_FILE_BYTES=64*1024;
const fileTypes:Record<string,string>={txt:"text/plain",log:"text/plain",csv:"text/csv",json:"application/json"};
export const SourceFileSchema=z.strictObject({
 filename:z.string().min(1).max(120).regex(/^[A-Za-z0-9][A-Za-z0-9._ -]*\.(?:txt|log|csv|json)$/i),
 mediaType:z.enum(["text/plain","text/csv","application/json"]),
 base64:z.string().min(4).max(Math.ceil(MAX_SOURCE_FILE_BYTES/3)*4),
});
export type SourceFile=z.infer<typeof SourceFileSchema>;
const fileKeys=["rawBytesBase64","rawByteHash","rawByteSize","sourceFileName","sourceMediaType"];
function sha(bytes:Buffer){return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;}
/** Selected file name and media type are declarations, not detected authenticity
 * or safety. No format parser/evaluator, network or filesystem reads. */
export function sourceFilePayload(input:unknown):Record<string,string>{
 const file=SourceFileSchema.parse(input);
 const extension=file.filename.split(".").at(-1)!.toLowerCase();
 if(fileTypes[extension]!==file.mediaType)throw new Error("Declared file type does not match the permitted extension.");
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(file.base64)||file.base64.length%4!==0)throw new Error("Canonical base64 file bytes are required.");
 const bytes=Buffer.from(file.base64,"base64");
 if(bytes.length<1||bytes.length>MAX_SOURCE_FILE_BYTES||bytes.toString("base64")!==file.base64)throw new Error("Invalid or oversized source file bytes.");
 let text:string;
 try{text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);}catch{throw new Error("Only UTF-8 source text is supported.");}
 if(!text.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))throw new Error("Binary or control-character source files are not supported.");
 return {text,rawBytesBase64:file.base64,rawByteHash:sha(bytes),rawByteSize:String(bytes.length),sourceFileName:file.filename,sourceMediaType:file.mediaType};
}
export function hasSourceFileProof(payload:Record<string,string>):boolean{return fileKeys.some((key)=>Object.hasOwn(payload,key));}
export function verifySourceFileEvidence(record:EvidenceRecord):boolean {
 const original=record.originalPayload,current=record.payload;
 if(!hasSourceFileProof(original)&&!hasSourceFileProof(current))return true;
 try{
  const expected=sourceFilePayload({filename:original.sourceFileName,mediaType:original.sourceMediaType,base64:original.rawBytesBase64});
  return hashEvidencePayload(original)===hashEvidencePayload(expected)&&hashEvidencePayload(current)===hashEvidencePayload(expected);
 }catch{return false;}
}
