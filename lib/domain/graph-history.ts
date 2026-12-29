import { hashCanonical } from "./canonical";
import { demoInvestigation } from "./demo";
import { eventKnowledgeTime } from "./knowledge";
import { GraphStateSchema, graphState, type GraphState } from "./workbench";
import type { Investigation } from "./types";

export type StoredGraphVersion = {version:number;graphHash:string;graph:unknown;createdAt:string};
export type HistoricalGraph = {version:number|null;graphHash:string;graph:GraphState;status:"recorded"|"unavailable"|"synthetic_model"};

export function selectHistoricalGraph(investigation:Investigation,versions:StoredGraphVersion[],cutoff:string):HistoricalGraph {
  const cutoffTime=Date.parse(cutoff);
  if(!Number.isFinite(cutoffTime)) throw new Error("Invalid graph cutoff.");
  const baseline=graphState(demoInvestigation);
  const baselineHash=hashCanonical(baseline);
  const sorted=[...versions].sort((a,b)=>a.version-b.version);
  const candidate=sorted.filter((version)=>Date.parse(version.createdAt)<=cutoffTime).at(-1);
  if(candidate) {
    const graph=GraphStateSchema.parse(candidate.graph);
    if(hashCanonical(graph)!==candidate.graphHash)throw new Error("Historical graph integrity mismatch.");
    return {version:candidate.version,graphHash:candidate.graphHash,graph,status:"recorded"};
  }
  // An explicitly synthetic, immutable baseline is a declared model, not an
  // assertion it was actually recorded at the fictional decision time.
  const first=sorted[0];
  if(investigation.id===demoInvestigation.id && hashCanonical(investigation.events.slice(0,demoInvestigation.events.length))===hashCanonical(demoInvestigation.events) &&
    first?.graphHash===baselineHash && hashCanonical(first.graph)===baselineHash) {
    return {version:first.version,graphHash:baselineHash,graph:baseline,status:"synthetic_model"};
  }
  const graph:GraphState={causalNodes:[],causalEdges:[],controls:[]};
  return {version:null,graphHash:hashCanonical(graph),graph,status:"unavailable"};
}

export function investigationAtDecisionGraph(investigation:Investigation,versions:StoredGraphVersion[],decisionPointId:string):{investigation:Investigation;selection:HistoricalGraph} {
  const event=investigation.events.find((event)=>event.kind==="decision"&&`decision-${event.id}`===decisionPointId);
  if(!event)throw new Error("Unknown decision point.");
  const selection=selectHistoricalGraph(investigation,versions,eventKnowledgeTime(event));
  return {investigation:{...investigation,...selection.graph},selection};
}
