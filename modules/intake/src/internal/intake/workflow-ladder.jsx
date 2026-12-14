import React,{useCallback,useEffect,useState} from "react";
import { C, M } from "@aegis/ui";

// ── W-C · Workflow ladder card ───────────────────────────────────────
//
// Renders the ticket's approval-ladder instance (if its request type
// binds one): RAG dots per step, the current step's name + assigned
// role, and act buttons (Approve / Send back / Reject). Reads
// GET /api/workflows/instances?entityType=intake_ticket&entityId=…;
// actions POST to /act with the optimistic version so stale
// double-approvals 409 (surfaced inline, refresh re-syncs).
//
// A ticket whose type binds a ladder shows its running instance. A
// ticket without one shows a compact "Start a governance ladder"
// control (pick a definition + start it on this ticket) so any ticket
// can be put on a workflow on the spot — no seed→bind→new-ticket dance
// required. When the library is empty the card renders nothing.

const RAG_COLORS={green:C.gn,amber:C.am,red:C.rd,grey:C.br,skipped:C.t3};

// Mirror of the server's DEFAULT_LADDER_RULES (workflow-bridge) so the dispatch
// picker pre-selects the RIGHT ladder for the ticket's type — an NDA defaults to
// NDA Fast-Track, not whatever happens to be first in the list. Order matters
// (NDA before board/contract) so a "mutual NDA" never lands on board approval.
const SUGGEST_LADDER_RULES=[
  [/nda|non.?disclosure|confidential/i,"nda_fasttrack"],
  [/data.?breach|dpdp|privacy incident|personal data breach/i,"data_breach"],
  [/privacy|dpia/i,"data_breach"],
  [/litigation|dispute|lawsuit|subpoena|para.?iv|patent/i,"patent_litigation"],
  [/notice/i,"legal_notice"],
  [/regulator|usfda|\bfda\b|nppa|483|warning letter/i,"regulatory_response"],
  [/vendor|supplier|due diligence|onboarding/i,"vendor_onboarding"],
  [/investigation|whistleblow|ucpmp|bribery|compliance/i,"compliance_investigation"],
  [/employment|posh|harassment|termination|disciplinary/i,"employment_matter"],
  [/board|secretarial|resolution|power of attorney/i,"board_approval"],
  [/contract|\bmsa\b|\bsow\b|agreement|licens|supply/i,"clm_contract_approval"],
];
function suggestLadderKey(type){const t=String(type||"");for(const[re,k]of SUGGEST_LADDER_RULES)if(re.test(t))return k;return "";}

// One workflow, one ladder: some governed resources run their OWN authoritative
// module ladder (contracts route for approval on an entityType="Contract"
// workflow — real stages + AI risk review). For those the Cockpit shows THAT
// instance (read-only, "Open in Contracts →") instead of a parallel skeleton on
// the intake ticket. Keep in sync with the server's RESOURCE_OWNS_MODULE_LADDER.
const RESOURCE_LADDER_ENTITY={ Contract:"Contract", ContractReview:"Contract" };

export function WorkflowLadderCard({ticket,onInstance,hideActions,refreshKey}){
  const[instance,setInstance]=useState(null);
  const[definitions,setDefinitions]=useState([]);
  const[pickKey,setPickKey]=useState("");
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState(null);
  const[sendBackTo,setSendBackTo]=useState("");
  const[changing,setChanging]=useState(false);
  const[changeKey,setChangeKey]=useState("");
  // Set when the rendered instance belongs to a resource's own module ladder
  // (not this intake ticket), so the card renders read-only + a deep link.
  const[foreign,setForeign]=useState(false);

  // Does this ticket link a governed resource that owns its own ladder?
  const gov=ticket?.aiTriage&&ticket.aiTriage.governed?ticket.aiTriage:null;
  const resEntityType=gov&&RESOURCE_LADDER_ENTITY[gov.resourceType]&&gov.resourceId?RESOURCE_LADDER_ENTITY[gov.resourceType]:null;
  const resEntityId=resEntityType?gov.resourceId:null;
  const contractHref=resEntityType==="Contract"&&resEntityId?`/?view=contracts&contract=${encodeURIComponent(resEntityId)}`:null;

  const load=useCallback(async()=>{
    if(!ticket?.id) return;
    try{
      // 1) The resource's own module ladder is authoritative — prefer it.
      if(resEntityType&&resEntityId){
        const r=await fetch(`/api/workflows/instances?entityType=${encodeURIComponent(resEntityType)}&entityId=${encodeURIComponent(resEntityId)}`);
        if(r.ok){
          const d=await r.json();
          const inst=(d.instances&&d.instances[0])||null;
          // Render the resource's ladder read-only, but DON'T lift it to the
          // Cockpit's act-panel: advancing a Contract-entity instance through
          // the generic workflow endpoint would skip the contracts module's
          // side effects (status transition, AI risk review). Approvals happen
          // in Contracts (deep link); here it's a mirror. So onInstance(null).
          if(inst){setInstance(inst);setForeign(true);if(onInstance) onInstance(null);return;}
        }
        // Resource owns the ladder but hasn't been routed for approval yet.
        // Don't offer to start a duplicate on the ticket — the module owns it.
        setInstance(null);setForeign(false);if(onInstance) onInstance(null);return;
      }
      // 2) Otherwise the ladder runs on the intake ticket itself.
      const [instResp,defResp]=await Promise.all([
        fetch(`/api/workflows/instances?entityType=intake_ticket&entityId=${encodeURIComponent(ticket.id)}`),
        fetch(`/api/workflows/definitions`),
      ]);
      if(instResp.ok){
        const data=await instResp.json();
        const inst=(data.instances&&data.instances[0])||null;
        setInstance(inst);setForeign(false);
        if(onInstance) onInstance(inst);
      }
      if(defResp.ok){
        const d=await defResp.json();
        const defs=d.definitions||[];
        setDefinitions(defs);
        // Pre-select the ladder that matches this ticket's type, so dispatching
        // is one click and always correct (an NDA → NDA Fast-Track). Only sets a
        // default — the user can still change it in the dropdown.
        const sug=suggestLadderKey(ticket?.type);
        if(sug&&defs.some(x=>x.key===sug)) setPickKey(prev=>prev||sug);
      }
    }catch{/* card is best-effort — no ladder, no noise */}
  },[ticket?.id,resEntityType,resEntityId]);

  useEffect(()=>{setInstance(null);setForeign(false);setError(null);setSendBackTo("");setPickKey("");load();},[load,refreshKey]);

  const startLadder=async()=>{
    if(!pickKey) return;
    setBusy(true);setError(null);
    try{
      const resp=await fetch(`/api/workflows/instances`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({definitionKey:pickKey,entityType:"intake_ticket",entityId:ticket.id}),
      });
      const data=await resp.json();
      if(!resp.ok) setError(data.error||`${resp.status}`);
      await load();
    }catch(e){setError(String(e));}
    finally{setBusy(false);}
  };

  // No running ladder, but the resource owns the ladder (contract not yet
  // routed for approval): point to Contracts rather than offer a duplicate.
  if(!instance&&resEntityType){
    return <div style={{padding:"11px 14px",marginBottom:10,background:C.s1,border:`1px dashed ${C.br}`,borderRadius:4}}>
      <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:6}}>Governance ladder · managed in Contracts</div>
      <div style={{fontSize:10.5,fontFamily:M,color:C.t2,lineHeight:1.5}}>The approval ladder for this contract starts when it is routed for approval.{contractHref&&<> <a href={contractHref} style={{color:C.pp,textDecoration:"underline"}}>Open in Contracts →</a></>}</div>
    </div>;
  }
  // No running ladder — offer to start one (when the library exists).
  if(!instance){
    if(definitions.length===0) return null;
    return <div style={{padding:"11px 14px",marginBottom:10,background:C.s1,border:`1px dashed ${C.br}`,borderRadius:4}}>
      <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:7}}>Governance ladder · none running{(()=>{const sug=suggestLadderKey(ticket?.type);const d=sug&&definitions.find(x=>x.key===sug);return d?<span style={{color:C.tl,marginLeft:8}}>· suggested: {d.name}</span>:null;})()}</div>
      <div style={{display:"flex",gap:7,alignItems:"center",flexWrap:"wrap"}}>
        <select value={pickKey} onChange={e=>setPickKey(e.target.value)} style={{background:C.s1,border:`1px solid ${C.br}`,color:C.t2,fontSize:10.5,fontFamily:M,padding:"4px 6px",borderRadius:3,maxWidth:260}}>
          <option value="">Put this ticket on a ladder…</option>
          {definitions.map(d=><option key={d.key} value={d.key}>{d.name} ({d.steps?.length??0} steps)</option>)}
        </select>
        <div onClick={pickKey&&!busy?startLadder:undefined} style={{padding:"4px 11px",border:`1px solid ${C.pp}`,color:pickKey&&!busy?C.pp:C.t3,borderRadius:3,cursor:pickKey&&!busy?"pointer":"default",fontSize:9,fontFamily:M,letterSpacing:1,textTransform:"uppercase",fontWeight:700,opacity:pickKey&&!busy?1:.5}}>{busy?"Starting…":"▸ Start ladder"}</div>
      </div>
      {error&&<div style={{marginTop:7,fontSize:10,fontFamily:M,color:C.rd}}>⚠ {error}</div>}
    </div>;
  }
  const rag=instance.rag||[];
  const currentStep=rag.find(r=>r.stepOrder===instance.currentStepOrder);
  const stepMeta=(instance.definition?.steps||[]).find(s=>s.stepOrder===instance.currentStepOrder);
  const done=instance.status!=="IN_PROGRESS";
  const previousSteps=rag.filter(r=>r.stepOrder<instance.currentStepOrder&&r.color!=="skipped");

  const act=async(action,extra={})=>{
    setBusy(true);setError(null);
    try{
      const resp=await fetch(`/api/workflows/instances/${instance.id}/act`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,expectedVersion:instance.version,...extra}),
      });
      const data=await resp.json();
      if(!resp.ok){setError(data.error||`${resp.status}`);}
      await load();
    }catch(e){setError(String(e));}
    finally{setBusy(false);}
  };

  // Change the ladder on this ticket: cancel the current instance and
  // start the chosen one. History (the cancelled instance) is kept.
  const changeLadder=async()=>{
    if(!changeKey) return;
    setBusy(true);setError(null);
    try{
      await fetch(`/api/workflows/instances/${instance.id}/act`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"cancel",expectedVersion:instance.version,comment:"Ladder changed"}),
      });
      const resp=await fetch(`/api/workflows/instances`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({definitionKey:changeKey,entityType:"intake_ticket",entityId:ticket.id}),
      });
      const data=await resp.json();
      if(!resp.ok) setError(data.error||`${resp.status}`);
      setChanging(false);setChangeKey("");
      await load();
    }catch(e){setError(String(e));}
    finally{setBusy(false);}
  };

  const btn=(label,color,onClick,disabled)=><div onClick={disabled?undefined:onClick} style={{padding:"4px 9px",border:`1px solid ${color}`,color:disabled?C.t3:color,borderRadius:3,cursor:disabled?"default":"pointer",fontSize:9,fontFamily:M,letterSpacing:1,textTransform:"uppercase",fontWeight:700,opacity:disabled?.5:1}}>{label}</div>;

  return <div style={{padding:"12px 14px",marginBottom:10,background:C.s1,border:`1px solid ${C.br}`,borderRadius:4}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8,flexWrap:"wrap",gap:6}}>
      <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600}}>
        Governance ladder · {instance.definition?.name||instance.definitionId}
      </div>
      <div style={{display:"flex",alignItems:"center",gap:8}}>
        <div style={{fontSize:9,fontFamily:M,letterSpacing:1,textTransform:"uppercase",color:done?(instance.status==="COMPLETED"?C.gn:C.t3):C.am}}>
          {done?instance.status:`Step ${instance.currentStepOrder} · ${currentStep?.name||""}`}
        </div>
        {foreign&&contractHref&&<a href={contractHref} title="This ladder runs in the Contracts module — approve stages there" style={{fontSize:9,fontFamily:M,color:C.pp,letterSpacing:.5,textTransform:"uppercase",textDecoration:"none"}}>Open in Contracts →</a>}
        {!foreign&&definitions.length>0&&<span onClick={()=>setChanging(c=>!c)} title="Change the ladder assigned to this ticket" style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:.5,cursor:"pointer",textTransform:"uppercase"}}>⟳ change</span>}
      </div>
    </div>
    {foreign&&<div style={{fontSize:9,fontFamily:M,color:C.t4,letterSpacing:.3,marginTop:-2,marginBottom:8}}>Same ladder shown in Contracts — approve each stage there.</div>}

    {changing&&<div style={{display:"flex",gap:7,alignItems:"center",flexWrap:"wrap",marginBottom:10,padding:"7px 8px",background:C.s2,borderRadius:3}}>
      <select value={changeKey} onChange={e=>setChangeKey(e.target.value)} style={{background:C.s1,border:`1px solid ${C.br}`,color:C.t2,fontSize:9.5,fontFamily:M,padding:"3px 5px",borderRadius:3,maxWidth:220}}>
        <option value="">change to ladder…</option>
        {definitions.filter(d=>d.key!==instance.definition?.key).map(d=><option key={d.key} value={d.key}>{d.name} ({d.steps?.length??0} steps)</option>)}
      </select>
      {btn("Apply change",C.pp,changeLadder,busy||!changeKey)}
      <span style={{fontSize:9,fontFamily:M,color:C.t4}}>cancels the current ladder and starts the new one</span>
    </div>}

    {/* RAG strip */}
    <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:done?0:10}}>
      {rag.map(r=><div key={r.stepOrder} title={`${r.stepOrder}. ${r.name}${r.overdue?" — SLA breached":""}${r.color==="skipped"?" — skipped":""}`} style={{display:"flex",alignItems:"center",gap:4}}>
        <span style={{width:9,height:9,borderRadius:"50%",display:"inline-block",background:r.color==="skipped"?"transparent":RAG_COLORS[r.color],border:`1.5px solid ${RAG_COLORS[r.color]||C.br}`}}/>
        <span style={{fontSize:9.5,fontFamily:M,color:r.stepOrder===instance.currentStepOrder&&!done?C.t1:C.t3}}>{r.name}{r.kind==="AGENT"?" ◉":""}</span>
        {r.stepOrder<rag.length&&<span style={{color:C.br,fontSize:9}}>—</span>}
      </div>)}
    </div>

    {!hideActions&&!foreign&&!done&&<div style={{display:"flex",gap:7,alignItems:"center",flexWrap:"wrap"}}>
      {btn("✓ Approve step",C.gn,()=>act("approve"),busy)}
      {previousSteps.length>0&&<>
        <select value={sendBackTo} onChange={e=>setSendBackTo(e.target.value)} style={{background:C.s1,border:`1px solid ${C.br}`,color:C.t2,fontSize:9.5,fontFamily:M,padding:"3px 5px",borderRadius:3}}>
          <option value="">send back to…</option>
          {previousSteps.map(s=><option key={s.stepOrder} value={s.stepOrder}>{s.stepOrder}. {s.name}</option>)}
        </select>
        {btn("↩ Send back",C.am,()=>sendBackTo&&act("send_back",{targetStep:Number(sendBackTo)}),busy||!sendBackTo)}
      </>}
      {btn("✕ Reject to start",C.rd,()=>act("reject"),busy)}
      {stepMeta?.approverRole&&<span style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:.5}}>role: {stepMeta.approverRole}</span>}
    </div>}
    {error&&<div style={{marginTop:7,fontSize:10,fontFamily:M,color:C.rd}}>⚠ {error}</div>}
  </div>;
}
