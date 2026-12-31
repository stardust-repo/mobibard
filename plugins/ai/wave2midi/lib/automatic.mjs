import {decodeNotes,decodeStates,finishNotes,DRUM} from "./w2m_web.mjs";
const limits = [0.25, 0.4, 0.45];
export function automatic(pr,meta){
  if (!pr.state || pr.state.length!==pr.T*88*3) throw Error("State output missing");
  const byPitch = new Map();
  for (const n of decodeStates(pr,meta,0)){
    if(n[1]===DRUM) continue;
    if(!byPitch.has(n[0])) byPitch.set(n[0],[]);
    byPitch.get(n[0]).push(n);
  }
  const thresholds={...meta.thresholds,onset:.12,state_agree:0,chord_snap:0,min_note:0};
  const peaks=decodeNotes(pr,{...meta,thresholds});
  const kept=peaks.filter(([p,instrument,t,end,confidence])=>{
    if(instrument===DRUM) return true;
    const b=byPitch.get(p)||[];
    let lo=0,hi=b.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(b[mid][2]<t)lo=mid+1;else hi=mid;}
    const prev=b[lo-1],next=b[lo];
    const match=(prev && t-prev[2]<=.05)||(next && next[2]-t<=.05);
    const ringing=prev && prev[3]>t;
    return confidence>=limits[match?0:ringing?1:2];
  });
  return finishNotes(kept,meta.thresholds);
}
