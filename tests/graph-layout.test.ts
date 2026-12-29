import { expect,test } from "vitest";
import { layoutCausalGraph } from "../lib/domain/graph-layout";
import { demoInvestigation } from "../lib/domain/demo";
test("layout displays the actual case nodes and directed edges rather than a synthetic illustration",()=>{
 const nodes=[{id:"actual-source",label:"Actual reported outage",kind:"condition" as const,temporalAnchor:null},{id:"actual-target",label:"Actual service state",kind:"outcome" as const,temporalAnchor:null}];
 const edges=[{...demoInvestigation.causalEdges[0],id:"actual-edge",from:"actual-source",to:"actual-target"}];
 const result=layoutCausalGraph(nodes,edges);
 expect(result.nodes.map((node)=>node.id)).toEqual(nodes.map((node)=>node.id));
 expect(result.edges.map((edge)=>edge.id)).toEqual(["actual-edge"]);
 expect(result.nodes[0].x).toBeLessThan(result.nodes[1].x);
 expect(layoutCausalGraph(nodes,edges)).toEqual(result);
 expect(JSON.stringify(result)).not.toContain("Coordinated account use");
});
test("layout safely handles empty and cyclic malformed graph without unbounded loop",()=>{
 expect(layoutCausalGraph([],[]).nodes).toEqual([]);
 const nodes=demoInvestigation.causalNodes.slice(0,2);
 const edge=demoInvestigation.causalEdges[0];
 const malformed=[{...edge,id:"a",from:nodes[0].id,to:nodes[1].id},{...edge,id:"b",from:nodes[1].id,to:nodes[0].id},{...edge,id:"missing",from:"unknown",to:nodes[1].id}];
 const result=layoutCausalGraph(nodes,malformed);
 expect(result.nodes).toHaveLength(2);expect(result.edges.map((item)=>item.id)).toEqual(["a","b"]);
});
