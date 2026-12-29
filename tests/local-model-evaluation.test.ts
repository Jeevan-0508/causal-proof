import { describe, expect, it } from "vitest";
import { createServer, request } from "node:http";
import type { RequestOptions, RequestListener, IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { syntheticCases, buildPrompt, scoreModelOutput, requestLocalModel, evaluateSyntheticModel, parseModelArgs } from "../lib/copilot/local-model-evaluation";

describe("synthetic model validation", () => {
  it("uses independent domains with expected labels and withholds post-cutoff evidence", () => {
    expect(new Set(syntheticCases.map(c => c.domain)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(syntheticCases.map(c => c.expectedLabel)).size).toBe(3);
    const c = syntheticCases.find(c => c.evidence.some(e => e.availableAt > c.cutoff))!;
    const later = c.evidence.find(e => e.availableAt > c.cutoff)!;
    expect(buildPrompt(c)).not.toContain(later.id);
    expect(buildPrompt(c)).not.toContain(later.text);
    expect(buildPrompt(c)).not.toContain("expectedLabel");
  });
  it("maps citations to trusted source metadata, not content supplied by the model", () => {
    const c = syntheticCases[0];
    const r = scoreModelOutput(c, JSON.stringify({label:c.expectedLabel,evidence_ids:c.expectedIds}));
    expect(r.status).toBe("pass");
    expect(r.citations).toEqual(c.expectedIds.map(id => c.evidence.find(e => e.id === id)).map(e => ({id:e!.id, source:e!.source, availableAt:e!.availableAt})));
  });
  it("rejects malformed, unauthorized, duplicated, metadata-injecting and hindsight citations", () => {
    const c = syntheticCases.find(c => c.evidence.some(e => e.availableAt > c.cutoff))!;
    const later = c.evidence.find(e => e.availableAt > c.cutoff)!;
    for (const raw of ['{"label":"SUPPORTED","label":"INSUFFICIENT","evidence_ids":[]}', "not json", JSON.stringify({label:"SUPPORTED", evidence_ids:["forged"]}), JSON.stringify({label:"SUPPORTED", evidence_ids:[later.id]}), JSON.stringify({label:"SUPPORTED", evidence_ids:[c.expectedIds[0],c.expectedIds[0]]}), JSON.stringify({label:"SUPPORTED",evidence_ids:c.expectedIds,source:"forged"})]) {
      expect(scoreModelOutput(c, raw).status).toBe("invalid");
    }
    expect(scoreModelOutput(c, JSON.stringify({label:"SUPPORTED",evidence_ids:[]})).status).toBe("incorrect");
  });
  it("does not equate syntactically valid wrong labels with a pass", () => {
    const c = syntheticCases[0];
    expect(scoreModelOutput(c, JSON.stringify({label:"INSUFFICIENT",evidence_ids:c.expectedIds})).status).toBe("incorrect");
  });
  it("requires explicit synthetic-only activation and one allowlisted model", () => {
    expect(parseModelArgs(["--synthetic-only","--model","qwen2.5:0.5b"])).toBe("qwen2.5:0.5b");
    for (const args of [[], ["--model","qwen2.5:0.5b"], ["--synthetic-only","--model","remote"], ["--synthetic-only","--model","llama3.2:3b","--endpoint","http://example.test"], ["--synthetic-only","--model","qwen2.5:0.5b","--synthetic-only"]]) expect(() => parseModelArgs(args)).toThrow();
  });
  it("invokes once for each case and keeps transport errors separate from wrong answers", async () => {
    let calls=0;
    const r=await evaluateSyntheticModel("qwen2.5:0.5b",async (_model,c) => {
      if (++calls===2) throw Error("opaque failure");
      return JSON.stringify({label:c.expectedLabel,evidence_ids:c.expectedIds});
    });
    expect(calls).toBe(syntheticCases.length);
    expect(r.passed).toBe(syntheticCases.length-1);
    expect(r.transportErrors).toBe(1);
    expect(r.allPassed).toBe(false);
    expect(JSON.stringify(r)).not.toContain("opaque failure");
  });
});

async function protocolTest(handler: RequestListener, run: (port:number) => Promise<void>) {
  const s=createServer(handler);
  await new Promise<void>((resolve,reject) => { s.once("error",reject); s.listen(0,"127.0.0.1",resolve); });
  try { await run((s.address() as AddressInfo).port); }
  finally { s.closeAllConnections(); await new Promise<void>(resolve => s.close(()=>resolve())); }
}
function redirectToTestPort(port:number) {
  return (options:RequestOptions, cb: (response: IncomingMessage) => void) => {
    expect(options.hostname).toBe("127.0.0.1");
    expect(options.port).toBe(11434);
    expect(options.path).toBe("/api/chat");
    expect(options.method).toBe("POST");
    return request({...options,port}, cb);
  };
}
describe("local HTTP protocol", () => {
  it("sends a bounded nonstreaming Ollama chat and decodes an exact final assistant envelope", async () => {
    await protocolTest((req,res) => {
      let body="";
      req.on("data", chunk=>body+=chunk);
      req.on("end",()=>{
        const p=JSON.parse(body);
        expect(p.model).toBe("qwen2.5:0.5b");
        expect(p.stream).toBe(false);
        expect(p.format).toBe("json");
        expect(p.options.num_predict).toBeLessThanOrEqual(256);
        expect(p.messages[1].content).toContain(syntheticCases[0].id);
        res.setHeader("Content-Type","application/json");
        res.end(JSON.stringify({model:p.model,done:true,message:{role:"assistant",content:'{"label":"SUPPORTED","evidence_ids":["L1"]}'}}));
      });
    },async port=>{
      await expect(requestLocalModel("qwen2.5:0.5b",syntheticCases[0],1000,redirectToTestPort(port))).resolves.toContain('"SUPPORTED"');
    });
  });
  it("rejects redirects, unfinished/wrong-model envelopes, wrong content type, oversized or stalled responses", async () => {
    for (const handler of [
      (_req:import("node:http").IncomingMessage,res:import("node:http").ServerResponse)=>{res.statusCode=302;res.setHeader("Location","http://example.test");res.end();},
      (_req:import("node:http").IncomingMessage,res:import("node:http").ServerResponse)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify({model:"wrong",done:true,message:{role:"assistant",content:"{}"}}));},
      (_req:import("node:http").IncomingMessage,res:import("node:http").ServerResponse)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify({model:"qwen2.5:0.5b",done:false,message:{role:"assistant",content:"{}"}}));},
      (_req:import("node:http").IncomingMessage,res:import("node:http").ServerResponse)=>{res.setHeader("Content-Type","text/html");res.end("{}");},
      (_req:import("node:http").IncomingMessage,res:import("node:http").ServerResponse)=>{res.setHeader("Content-Type","application/json");res.end("x".repeat(65_536));},
      (_req:import("node:http").IncomingMessage,_res:import("node:http").ServerResponse)=>{},
    ]) {
      await protocolTest(handler,async port=> {
        await expect(requestLocalModel("qwen2.5:0.5b",syntheticCases[0],200,redirectToTestPort(port))).rejects.toThrow();
      });
    }
  });
});
