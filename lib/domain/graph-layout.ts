import type { CausalNode,CausalEdge } from "./types";

/** Deterministic breadth-first topological layout. Invalid/cyclic graphs remain
 * inspectable without implying that they passed DAG validation. */
export function layoutCausalGraph(nodes: CausalNode[],edges:CausalEdge[]) {
 const byId=new Map(nodes.map((node)=>[node.id,node]));
 const validEdges=edges.filter((edge)=>byId.has(edge.from)&&byId.has(edge.to));
 const outgoing=new Map<string,CausalEdge[]>(), indegree=new Map(nodes.map((node)=>[node.id,0]));
 for(const edge of validEdges){outgoing.set(edge.from,[...(outgoing.get(edge.from)??[]),edge]);indegree.set(edge.to,(indegree.get(edge.to)??0)+1);}
 const rank=new Map(nodes.map((node)=>[node.id,0]));
 const queue=nodes.filter((node)=>indegree.get(node.id)===0).map((node)=>node.id);
 for(let i=0;i<queue.length;i++){
  const id=queue[i];for(const edge of outgoing.get(id)??[]){
   rank.set(edge.to,Math.max(rank.get(edge.to)??0,(rank.get(id)??0)+1));const degree=(indegree.get(edge.to)??1)-1;
   indegree.set(edge.to,degree);if(degree===0)queue.push(edge.to);
  }
 }
 const rowByRank=new Map<number,number>();let maxRows=1,maxRank=0;
 const positioned=nodes.map((node)=>{const column=rank.get(node.id)??0;const row=rowByRank.get(column)??0;rowByRank.set(column,row+1);maxRows=Math.max(maxRows,row+1);maxRank=Math.max(maxRank,column);return {...node,x:30+column*230,y:30+row*115};});
 const positionById=new Map(positioned.map((node)=>[node.id,node]));
 const connections=validEdges.map((edge)=>{const from=positionById.get(edge.from)!,to=positionById.get(edge.to)!;const x1=from.x+180,y1=from.y+38,x2=to.x,y2=to.y+38;const mid=(x1+x2)/2;return {...edge,path:`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`};});
 return {nodes:positioned,edges:connections,width:Math.max(260,260+maxRank*230),height:Math.max(130,maxRows*115+30)};
}
