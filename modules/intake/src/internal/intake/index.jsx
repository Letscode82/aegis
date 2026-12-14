import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { C, F, M, SR, Pill, Dot, Bar, Card, SH, WorkflowSteps, pc, inputStyle, FormField, PanelBoundary, useToast, useIsNarrow, pressable } from "@aegis/ui";
import { classifyIntakeRegex } from "@aegis/ai";
import { useCurrentUser } from "@aegis/auth/react";
import { Kbd, ConfidenceBadge, AgentBadge, TypingDots, ChatBubble, CapacityMeter, SimilarMatterCard } from "../intake-ui";
import { SELF_SERVE_ARTICLES, SELF_SERVE_CATEGORIES } from "../intake-kb";
import { AGENTS_BY_ID, ALL_AGENTS } from "../agents";
import { COPILOT_INITIAL_STATE, initialAssistantMessage, copilotTurn, mergeState, createCopilotTicket } from "../copilot/engine";
import { findSimilarMatters } from "../copilot/similar-matters";
import { saveConversation } from "../storage/conversations";
import { useTicketStore } from "../hooks/use-ticket-store";
import { useAgentSettings } from "../hooks/use-agent-settings";
import { useCockpitState } from "../hooks/use-cockpit-state";
import { useAgentLog } from "../hooks/use-agent-log";
import { useKeyboardShortcuts } from "../hooks/use-keyboard-shortcuts";
import { TicketSummaryButton } from "../ai-features";
import { isAwaitingTriage } from "./triage-filter";
import { splitTicketDescription } from "./ticket-desc";
import { WorkflowsTab } from "./workflows-tab";
import { WorkflowSlaPanel } from "./workflow-sla";
import { ViewAsSwitcher } from "./view-as-switcher";
import { AgentsConsoleTab } from "./agents-console";
import { TeamsTab } from "./teams-admin";
import { HandoffDialog } from "./handoff-dialog";
import { RfiComposeDialog } from "./rfi-dialog";
import { WorkPanel } from "./work-panel";
import { PartiesPanel } from "./parties-panel";
import { LitigationSummaryCard } from "./litigation-view";
import { WorkflowLadderCard } from "./workflow-ladder";
import { CockpitStepPanel } from "./cockpit-step-panel";
import { MyWorkTab } from "./my-work";
import { MyRequestsTab } from "./my-requests";
import { PoolOpsTab } from "./pool-ops";
import { OperationsTab } from "./operations-tab.jsx";
import { DynamicFields, missingRequiredFields, fieldValuesToLines, RequestFieldValues } from "./request-fields";
import { SignoffWorkspace } from "./signoff-workspace";
import { upload as blobUpload } from "@vercel/blob/client";
import { TicketTimelinePanel } from "./timeline-panel";
import { SlaLegsPanel } from "./sla-legs-panel";

// Type picker gate — shown at top of New Request tab
// Splits simple vs complex request types into Form path vs Copilot path.
const SIMPLE_TYPES=[
  {id:"NDA Request",icon:"◉",hint:"Standard NDA — template fit"},
  {id:"Contract Review",icon:"◐",hint:"Review a contract against playbook"},
  {id:"Contract Question",icon:"◈",hint:"FAQ-style lookup"},
  {id:"Vendor Due Diligence",icon:"⬡",hint:"Standard vendor onboarding"},
  {id:"Trademark Check",icon:"◑",hint:"Clearance / brand search"},
  {id:"Marketing Review",icon:"◒",hint:"Ad copy / campaign / claims"},
  {id:"Privacy Assessment",icon:"◓",hint:"DPIA / new data processing"},
  {id:"Privacy Question",icon:"◎",hint:"DPIA / GDPR question"},
  {id:"Notice / Deadline",icon:"◔",hint:"Legal notice / cure period"},
  {id:"IP Question",icon:"◇",hint:"Trademark / OSS / patent"},
];
const COMPLEX_TYPES=[
  {id:"Employment Issue",icon:"⚠",hint:"Sensitive — HR / Employment matter",sensitive:true},
  {id:"Regulatory",icon:"§",hint:"Novel or evolving regulatory question"},
  {id:"Litigation / Dispute",icon:"⚡",hint:"Potential dispute or claim"},
  {id:"Other",icon:"◌",hint:"Doesn't fit above"},
  {id:"I'm not sure",icon:"?",hint:"Talk it through with me"},
];

function TypePickerGate({onPickSimple,onPickComplex}){
  return <div style={{maxWidth:920,margin:"0 auto"}}>
    <div style={{fontSize:11,fontWeight:600,color:C.cy,letterSpacing:1.8,textTransform:"uppercase",fontFamily:M,marginBottom:8}}>How would you like to file this?</div>
    <div style={{fontSize:16,fontFamily:SR,color:C.t1,lineHeight:1.4,marginBottom:20}}>Pick a <em style={{color:C.cy,fontStyle:"italic"}}>simple request type</em> for the fast structured form, or start a <em style={{color:C.cy,fontStyle:"italic"}}>conversation with the Copilot</em> for complex or ambiguous matters.</div>

    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:16,marginBottom:8}}>
      <div style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.tl}`,borderRadius:6,padding:16}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:12}}>
          <div>
            <div style={{fontSize:10,fontFamily:M,color:C.tl,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:3}}>FAST PATH · STRUCTURED FORM</div>
            <div style={{fontSize:14,color:C.t1,fontFamily:SR,lineHeight:1.3}}>When you know exactly what you need</div>
          </div>
        </div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7}}>
          {SIMPLE_TYPES.map(t=><div key={t.id} onClick={()=>onPickSimple(t.id)} style={{padding:10,border:`1px solid ${C.br}`,borderRadius:4,cursor:"pointer",transition:"all .12s",background:C.s1}} onMouseEnter={e=>{e.currentTarget.style.borderColor=C.tl;e.currentTarget.style.background=C.tlG}} onMouseLeave={e=>{e.currentTarget.style.borderColor=C.br;e.currentTarget.style.background=C.s1}}>
            <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:3}}><span style={{fontSize:13,color:C.tl}}>{t.icon}</span><span style={{fontSize:11.5,color:C.t1,fontWeight:600}}>{t.id}</span></div>
            <div style={{fontSize:9.5,color:C.t3,fontFamily:M}}>{t.hint}</div>
          </div>)}
        </div>
      </div>

      <div style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.em}`,borderRadius:6,padding:16}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:12}}>
          <div>
            <div style={{fontSize:10,fontFamily:M,color:C.em,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:3}}>SMART PATH · COPILOT CHAT</div>
            <div style={{fontSize:14,color:C.t1,fontFamily:SR,lineHeight:1.3}}>When you're not sure what you need</div>
          </div>
        </div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7}}>
          {COMPLEX_TYPES.map(t=><div key={t.id} onClick={()=>onPickComplex(t.id)} style={{padding:10,border:`1px solid ${t.sensitive?C.am+"66":C.br}`,borderRadius:4,cursor:"pointer",transition:"all .12s",background:C.s1}} onMouseEnter={e=>{e.currentTarget.style.borderColor=C.em;e.currentTarget.style.background=C.emG}} onMouseLeave={e=>{e.currentTarget.style.borderColor=t.sensitive?C.am+"66":C.br;e.currentTarget.style.background=C.s1}}>
            <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:3}}><span style={{fontSize:13,color:t.sensitive?C.am:C.em}}>{t.icon}</span><span style={{fontSize:11.5,color:C.t1,fontWeight:600}}>{t.id}</span></div>
            <div style={{fontSize:9.5,color:C.t3,fontFamily:M}}>{t.hint}</div>
          </div>)}
        </div>
      </div>
    </div>

    <div style={{padding:12,background:C.s1,borderRadius:5,borderLeft:`2px solid ${C.cy}`,fontSize:10.5,color:C.t2,fontFamily:M,lineHeight:1.55,letterSpacing:.2}}>
      <span style={{color:C.cy,fontWeight:600}}>Either path works.</span> You can switch between form and chat at any time — we'll carry your progress across.
    </div>
  </div>;
}

// ══════════════════════════════════════════════════
// CopilotChat — the conversational intake UI
// ══════════════════════════════════════════════════
function CopilotChat({initialType,onFiled,onSwitchToForm,store,settings}){
  // Session-resolved defaults (Phase 1a). The requester name pre-fills
  // from the Auth0-resolved user; the field stays editable so a user
  // filing on behalf of someone else can override.
  const{user:sessionUser}=useCurrentUser();
  const toast=useToast();
  const phone=useIsNarrow(760); // W4-3 — sidebar stacks under the chat
  const[state,setState]=useState(()=>({...COPILOT_INITIAL_STATE(),requestType:initialType}));
  const[history,setHistory]=useState(()=>[{role:"assistant",content:initialAssistantMessage(initialType),ts:Date.now()}]);
  const[input,setInput]=useState("");
  const[thinking,setThinking]=useState(false);
  const[ready,setReady]=useState(false);
  const[readyReason,setReadyReason]=useState("");
  const[topicSwitchPending,setTopicSwitchPending]=useState(null);
  const[apiError,setApiError]=useState(null);
  const[submitting,setSubmitting]=useState(false);
  const[filedTicket,setFiledTicket]=useState(null);
  const[requesterName,setRequesterName]=useState("");
  const[requesterDept,setRequesterDept]=useState("Product");
  // Backfill requesterName once the session user resolves. Only sets
  // when the field is still empty — user edits stay intact.
  useEffect(()=>{
    if(sessionUser?.name&&!requesterName) setRequesterName(sessionUser.name);
  },[sessionUser,requesterName]);
  const scrollRef=useRef(null);
  const inputRef=useRef(null);

  useEffect(()=>{
    if(scrollRef.current){ scrollRef.current.scrollTop=scrollRef.current.scrollHeight; }
  },[history,thinking]);

  useEffect(()=>{
    if(inputRef.current&&!filedTicket) inputRef.current.focus();
  },[filedTicket,thinking]);

  const send=async()=>{
    if(!input.trim()||thinking||submitting) return;
    const userMsg={role:"user",content:input.trim(),ts:Date.now()};
    const nextHistory=[...history,userMsg];
    setHistory(nextHistory);
    setInput("");
    setThinking(true);
    setApiError(null);

    const result=await copilotTurn({
      history:nextHistory,state,ticketType:initialType,
      requester:requesterName||"(not provided)",
    });

    if(result._error){ setApiError(result._error); }

    const nextState=mergeState(state,result.fieldsExtracted||{});
    // Stamp topic-switch flag into state
    if(result.topicSwitchDetected&&result.topicSwitchTo){ nextState.topicSwitchDetected=true; }
    setState(nextState);

    const assistantMsg={role:"assistant",content:result.message,ts:Date.now(),fieldsExtracted:result.fieldsExtracted};
    setHistory([...nextHistory,assistantMsg]);
    setReady(result.ready);
    setReadyReason(result.readyReason||"");
    if(result.topicSwitchDetected&&result.topicSwitchTo){
      setTopicSwitchPending(result.topicSwitchTo);
    }
    setThinking(false);
  };

  const confirmTopicSwitch=(acceptSwitch)=>{
    if(acceptSwitch){
      // Reset: new conversation around the new topic
      const newType=topicSwitchPending;
      setState({...COPILOT_INITIAL_STATE(),requestType:newType});
      setHistory([{role:"assistant",content:`Got it — switching this over. ${initialAssistantMessage(newType)}`,ts:Date.now()}]);
      setReady(false);setReadyReason("");
    } else {
      // Stay on current topic
      setHistory(h=>[...h,{role:"assistant",content:"Understood — sticking with the original topic. Continue.",ts:Date.now()}]);
    }
    setTopicSwitchPending(null);
  };

  const submit=async(overrideReady)=>{
    if(submitting) return;
    if(!requesterName.trim()){ toast.error("Please enter your name before submitting."); return; }
    setSubmitting(true);
    try{
      const transcript=history.map(m=>({role:m.role,content:m.content,ts:m.ts,...(m.fieldsExtracted?{fieldsExtracted:m.fieldsExtracted}:{})}));
      const ticket=createCopilotTicket({
        state,transcript,type:initialType,
        requester:requesterName,dept:requesterDept,
        priority:state.urgency==="Emergency"?"Critical":state.urgency==="Urgent"?"High":null,
      });
      const {ticket:saved,agent,recommendation}=await store.addTicketAndRunAgent(ticket);
      await saveConversation(saved.id,transcript);
      setFiledTicket({...saved,_agent:agent,_rec:recommendation});
      if(onFiled) onFiled(saved);
    }catch(e){
      setApiError("Failed to file: "+e.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Extracted fields to display in the sidebar (filtering out nulls and meta)
  const visibleFields=Object.entries(state).filter(([k,v])=>v!==null&&v!==""&&!["topicSwitchDetected","sensitiveFlags"].includes(k)&&!(Array.isArray(v)&&v.length===0));

  if(filedTicket){
    return <div style={{maxWidth:820,margin:"0 auto"}}>
      <div style={{background:C.gnG,border:`1px solid ${C.gn}`,borderLeft:`4px solid ${C.gn}`,padding:20,marginBottom:14,animation:"fu .4s ease"}}>
        <div style={{fontSize:11,fontFamily:M,color:C.gn,letterSpacing:2,textTransform:"uppercase",marginBottom:6}}>✓ COPILOT INTAKE FILED · PERSISTED</div>
        <div style={{fontSize:20,fontFamily:SR,color:C.t1,marginBottom:4}}>Ticket <span style={{color:C.gn,fontFamily:M}}>{filedTicket.id}</span> filed from conversation</div>
        <div style={{fontSize:12,color:C.t2,lineHeight:1.6}}>
          {filedTicket._agent?<>Routed to <span style={{color:C.pp,fontWeight:600}}>{filedTicket._agent.name}</span> · Recommendation generated ({Math.round((filedTicket._rec?.confidence||0)*100)}% confidence) · </>:<>No matching agent — will land in Cockpit for manual triage · </>}
          Full transcript ({filedTicket.conversation?.length||0} messages) attached to ticket.
        </div>
      </div>
      <Card>
        <div style={{fontSize:11,fontWeight:600,color:C.cy,letterSpacing:1.2,textTransform:"uppercase",fontFamily:M,marginBottom:10}}>What happens next</div>
        <div style={{fontSize:12,color:C.t2,lineHeight:1.7}}>
          Your conversation has been filed as a structured ticket. An attorney will review the agent's recommendation in the Triage Cockpit — every close is a human decision. You'll hear back within your SLA window ({filedTicket.sla}).
        </div>
        <div style={{display:"flex",gap:8,marginTop:14}}>
          <div onClick={()=>window.location.reload()} style={{padding:"9px 16px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase"}}>File Another</div>
        </div>
      </Card>
    </div>;
  }

  return <div style={{display:"grid",gridTemplateColumns:phone?"1fr":"2fr 1fr",gap:14,maxWidth:1100,margin:"0 auto"}}>
    {/* Left: chat */}
    <div>
      <div style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.em}`,borderRadius:6,padding:12,marginBottom:10}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap"}}>
          <div style={{display:"flex",alignItems:"center",gap:7}}>
            <Dot c={C.em} p/>
            <span style={{fontSize:10,fontFamily:M,color:C.em,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600}}>INTAKE COPILOT</span>
            <span style={{fontSize:10,color:C.t3,fontFamily:M}}>· Initial type: {initialType}</span>
          </div>
          <div onClick={onSwitchToForm} style={{padding:"4px 10px",border:`1px solid ${C.br}`,color:C.t3,fontSize:9.5,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase"}} onMouseEnter={e=>{e.currentTarget.style.borderColor=C.tl;e.currentTarget.style.color=C.tl}} onMouseLeave={e=>{e.currentTarget.style.borderColor=C.br;e.currentTarget.style.color=C.t3}}>⇄ Switch to form</div>
        </div>
      </div>

      {/* Requester identity — required before submission */}
      <div style={{display:"grid",gridTemplateColumns:"2fr 1fr",gap:8,marginBottom:10}}>
        <input value={requesterName} onChange={e=>setRequesterName(e.target.value)} placeholder="Your name (required)" style={{...inputStyle,fontSize:11}}/>
        <select value={requesterDept} onChange={e=>setRequesterDept(e.target.value)} style={{...inputStyle,fontSize:11}}>
          {["Product","Engineering","Sales","HR","Finance","Procurement","Marketing","Operations","Legal","Executive"].map(d=><option key={d} value={d} style={{background:C.s1}}>{d}</option>)}
        </select>
      </div>

      <div ref={scrollRef} style={{background:C.cd,border:`1px solid ${C.br}`,borderRadius:6,padding:14,height:440,overflowY:"auto"}}>
        {history.map((m,i)=><ChatBubble key={i} role={m.role} d={i*30} meta={m.fieldsExtracted?`+ extracted: ${Object.keys(m.fieldsExtracted).join(", ")}`:null}>{m.content}</ChatBubble>)}
        {thinking&&<div style={{display:"flex",justifyContent:"flex-start",marginBottom:10}}>
          <div style={{padding:"10px 13px",background:C.cd,border:`1px solid ${C.br}`,borderLeft:`2px solid ${C.cy}`,borderRadius:"2px 8px 8px 8px"}}>
            <div style={{fontSize:8.5,fontFamily:M,color:C.cy,letterSpacing:1.5,textTransform:"uppercase",marginBottom:3,fontWeight:600}}>◎ COPILOT · THINKING</div>
            <TypingDots/>
          </div>
        </div>}
      </div>

      {topicSwitchPending&&<div style={{marginTop:10,padding:12,background:C.amG,border:`1px solid ${C.am}`,borderLeft:`3px solid ${C.am}`,borderRadius:5}}>
        <div style={{fontSize:10,fontFamily:M,color:C.am,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:5}}>⚠ TOPIC SWITCH DETECTED</div>
        <div style={{fontSize:11.5,color:C.t1,lineHeight:1.5,marginBottom:8}}>It looks like the conversation has shifted to <span style={{color:C.am,fontWeight:600}}>{topicSwitchPending}</span>. Want me to file this as a new ticket on that topic instead, or stick with the original?</div>
        <div style={{display:"flex",gap:8}}>
          <div onClick={()=>confirmTopicSwitch(true)} style={{padding:"6px 12px",background:C.am+"22",border:`1px solid ${C.am}`,color:C.am,fontSize:10,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase",fontWeight:600}}>Switch topic · Reset</div>
          <div onClick={()=>confirmTopicSwitch(false)} style={{padding:"6px 12px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase"}}>Stay on topic</div>
        </div>
      </div>}

      {apiError&&<div style={{marginTop:10,padding:10,background:C.rdG,borderLeft:`2px solid ${C.rd}`,fontSize:10.5,color:C.t2,fontFamily:M}}>API: {apiError}</div>}

      <div style={{marginTop:10,display:"flex",gap:8,alignItems:"stretch"}}>
        <textarea ref={inputRef} value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}}} placeholder="Type your message — press Enter to send, Shift+Enter for newline" rows={2} style={{...inputStyle,resize:"none",fontFamily:F,minHeight:52,flex:1}}/>
        <div onClick={send} style={{padding:"0 18px",background:input.trim()&&!thinking?C.cy:C.br,color:input.trim()&&!thinking?C.bg:C.t4,fontSize:11,fontFamily:M,letterSpacing:1.5,cursor:input.trim()&&!thinking?"pointer":"not-allowed",textTransform:"uppercase",fontWeight:600,display:"flex",alignItems:"center",whiteSpace:"nowrap"}}>{thinking?"…":"↵ Send"}</div>
      </div>

      {ready&&!filedTicket&&<div style={{marginTop:12,padding:12,background:C.gnG,border:`1px solid ${C.gn}`,borderLeft:`3px solid ${C.gn}`,borderRadius:5}}>
        <div style={{fontSize:10,fontFamily:M,color:C.gn,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:5}}>✓ COPILOT READY TO FILE</div>
        <div style={{fontSize:11.5,color:C.t2,lineHeight:1.5,marginBottom:8}}>{readyReason||"Enough information captured to file this as a structured ticket."}</div>
        <div style={{display:"flex",gap:8}}>
          <div onClick={()=>submit(true)} style={{padding:"7px 14px",background:C.gn,color:C.bg,fontSize:10.5,fontFamily:M,letterSpacing:1.5,cursor:submitting?"wait":"pointer",textTransform:"uppercase",fontWeight:700}}>{submitting?"Filing…":"→ File Ticket"}</div>
          <div onClick={()=>setReady(false)} style={{padding:"7px 12px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase"}}>Keep chatting</div>
        </div>
      </div>}

      {/* Always-available escape hatch */}
      {!ready&&history.length>2&&!filedTicket&&<div style={{marginTop:10,textAlign:"center"}}>
        <span onClick={()=>submit(false)} style={{fontSize:9.5,fontFamily:M,color:C.t4,letterSpacing:1,cursor:"pointer",textTransform:"uppercase",borderBottom:`1px dashed ${C.t4}`,paddingBottom:1}} onMouseEnter={e=>{e.currentTarget.style.color=C.t2;e.currentTarget.style.borderBottomColor=C.t2}} onMouseLeave={e=>{e.currentTarget.style.color=C.t4;e.currentTarget.style.borderBottomColor=C.t4}}>↳ Submit anyway</span>
      </div>}
    </div>

    {/* Right: state panel */}
    <div>
      <Card style={{position:"sticky",top:12}}>
        <div style={{fontSize:10,fontFamily:M,color:C.cy,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:10,display:"flex",alignItems:"center",gap:6}}><Dot c={C.cy} p/>Conversation State</div>

        {visibleFields.length===0?<div style={{fontSize:10.5,color:C.t4,fontFamily:M,lineHeight:1.55,padding:"10px 0"}}>Fields will appear here as the Copilot extracts them from your messages.</div>:<div style={{display:"flex",flexDirection:"column",gap:7}}>
          {visibleFields.map(([k,v])=>{
            const dispKey=k.replace(/([A-Z])/g," $1").replace(/^./,s=>s.toUpperCase());
            const dispVal=Array.isArray(v)?v.join(", "):String(v);
            return <div key={k} style={{display:"grid",gridTemplateColumns:"1fr 1.4fr",gap:8,padding:"5px 0",borderBottom:`1px solid ${C.br}33`}}>
              <div style={{fontSize:9,color:C.t3,fontFamily:M,letterSpacing:.5,textTransform:"uppercase",fontWeight:600}}>{dispKey}</div>
              <div style={{fontSize:11,color:C.t1,fontFamily:F,wordBreak:"break-word",animation:"flash .8s ease"}}>{dispVal}</div>
            </div>;
          })}
        </div>}

        <div style={{marginTop:14,padding:9,background:C.s1,borderRadius:4,borderLeft:`2px solid ${C.tl}`,fontSize:10,color:C.t3,lineHeight:1.5,fontFamily:M}}>
          <div style={{color:C.tl,fontWeight:600,letterSpacing:.8,marginBottom:3}}>ON SUBMIT</div>
          Full transcript ({history.filter(m=>m.role==="user").length} user msgs) + extracted fields will be filed as a Copilot-sourced ticket. Agent Layer will route it.
        </div>
      </Card>

      <div style={{marginTop:10,padding:10,background:C.s1,borderRadius:4,borderLeft:`2px solid ${C.am}`,fontSize:9.5,color:C.t3,lineHeight:1.55,fontFamily:M}}>
        <div style={{color:C.am,fontWeight:600,marginBottom:3,letterSpacing:.5}}>💡 COPILOT vs FORM</div>
        Copilot is ideal for complex or uncertain intake. For known request types (standard NDA, FAQ), the form is faster. Switch anytime.
      </div>
    </div>
  </div>;
}

// ══════════════════════════════════════════════════
// NewRequestV8 — the wrapper that gates form vs copilot
// ══════════════════════════════════════════════════
// Note: in the standalone demo file, we ship a compact v7-form-compatible version here so the file
// runs alone. On splice, this replaces the existing NewRequestTab — the legacy form body moves
// from v7 (lines 1512–1712) into <LegacyFormInner/> verbatim.
export function NewRequestV8({store,goToInbox,goToCockpit,goToMyRequests,settings,prefillDesc}){
  // If we arrive with a pre-filled description (from "File a ticket" in
  // Ask Aurora), skip the picker and go straight to the legacy form so
  // the user sees their question already in the description box.
  const[mode,setMode]=useState(prefillDesc?"form":"picker");
  const[initialType,setInitialType]=useState(prefillDesc?"Other":null);

  const pickSimple=(type)=>{ setInitialType(type); setMode("form"); };
  const pickComplex=(type)=>{ setInitialType(type); setMode("copilot"); };

  if(mode==="picker"){
    return <TypePickerGate onPickSimple={pickSimple} onPickComplex={pickComplex}/>;
  }

  if(mode==="copilot"){
    return <div>
      <div style={{marginBottom:10}}>
        <span onClick={()=>setMode("picker")} style={{display:"inline-flex",alignItems:"center",gap:4,cursor:"pointer",fontSize:10.5,color:C.cy,padding:"3px 6px",fontFamily:M,letterSpacing:1,textTransform:"uppercase"}}>← Change path</span>
      </div>
      <CopilotChat initialType={initialType} onFiled={(t)=>{/* stays on confirmation */}} onSwitchToForm={()=>{setMode("form");}} store={store} settings={settings}/>
    </div>;
  }

  // mode === "form" — standalone v7-compatible form for the demo file.
  // On splice, this entire function body is replaced by the existing v7 NewRequestTab with the
  // picker + switch wrapped around it.
  return <div>
    <div style={{marginBottom:10}}>
      <span onClick={()=>setMode("picker")} style={{display:"inline-flex",alignItems:"center",gap:4,cursor:"pointer",fontSize:10.5,color:C.cy,padding:"3px 6px",fontFamily:M,letterSpacing:1,textTransform:"uppercase"}}>← Change path</span>
      <span onClick={()=>setMode("copilot")} style={{marginLeft:14,display:"inline-flex",alignItems:"center",gap:4,cursor:"pointer",fontSize:10.5,color:C.em,padding:"3px 6px",fontFamily:M,letterSpacing:1,textTransform:"uppercase"}}>⇄ Switch to Copilot</span>
    </div>
    <LegacyFormInner store={store} initialType={initialType} initialDesc={prefillDesc} goToInbox={goToInbox} goToMyRequests={goToMyRequests} settings={settings}/>
  </div>;
}

// ── Compact v7-compatible form for the standalone demo.
//    On integration with aegis-v7-aurora.jsx, this is replaced by the real v7.2 NewRequestTab
//    (lines 1512–1712 in v7), just re-routed through the v8 addTicketAndRunAgent path.
// Honest client-side upload ceiling. Mirrors MAX_DOCUMENT_BYTES on the
// server (documents/server.ts): ~3 MB decoded keeps the base64 JSON body
// under the 4.5 MB serverless request cap. Keep the two in sync.
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;

// Read a File as bare base64 (strips the data: URL prefix).
function fileToBase64(file){
  return new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>{ const s=String(r.result); const i=s.indexOf(","); resolve(i>=0?s.slice(i+1):s); };
    r.onerror=()=>reject(new Error("Could not read file"));
    r.readAsDataURL(file);
  });
}

function LegacyFormInner({store,initialType,initialDesc,goToInbox,goToMyRequests,settings}){
  const phone=useIsNarrow(640); // W4-3 — single-column form on phones
  // W4-6 — upload path capability: "direct" (Vercel Blob connected,
  // 25 MB, original bytes retained) or "inline" (base64 JSON, 3 MB).
  const[uploadMode,setUploadMode]=useState({mode:"inline",maxBytes:MAX_UPLOAD_BYTES});
  useEffect(()=>{
    let on=true;
    fetch("/api/intake/documents/upload-mode").then(r=>r.ok?r.json():null)
      .then(d=>{ if(on&&d?.ok&&d.mode) setUploadMode({mode:d.mode,maxBytes:d.maxBytes}); }).catch(()=>{});
    return()=>{ on=false; };
  },[]);
  // Session-resolved default for the requester `from` field. Same
  // pattern as CopilotChat: pre-fill, leave editable. Phase 1a.
  const{user:sessionUser}=useCurrentUser();
  const[form,setForm]=useState({from:"",dept:"Product",type:initialType||"Contract Review",desc:initialDesc||"",attach:0,urgency:"Standard"});
  useEffect(()=>{
    if(sessionUser?.name&&!form.from) setForm(f=>f.from?f:{...f,from:sessionUser.name});
  },[sessionUser,form.from]);
  const[submitted,setSubmitted]=useState(false);
  const[createdTicket,setCreatedTicket]=useState(null);
  const[busy,setBusy]=useState(false);

  // Stable ticket id for this form session so uploaded documents attach
  // to the ticket that submit() will create with the same id.
  const[ticketId]=useState(()=>"REQ-"+(3700+Math.floor(Math.random()*300)));
  // Uploaded documents (.docx / .txt). Each carries the server-extracted
  // text, which is folded into the description so the agent reads it.
  const[docs,setDocs]=useState([]);
  const[docBusy,setDocBusy]=useState(false);
  const[docErr,setDocErr]=useState(null);
  // Task 10 — structured fields the server detected from an attached document
  // (type / counterparty / value / governing law / summary). Advisory: shown as
  // a suggestion the user Applies; never auto-written, never blocks the flow.
  const[prefill,setPrefill]=useState(null);

  // Item-1 wiring — ACTIVE configured request types (admin-defined
  // workstreams). They merge into the type grid below; picking one
  // stamps requestTypeId on the ticket and previews its stage workflow.
  // Empty/unreachable → the built-in list alone (demo-safe fallback).
  const[reqTypes,setReqTypes]=useState([]);
  useEffect(()=>{
    let on=true;
    fetch("/api/intake/request-types").then(r=>r.json())
      .then(d=>{ if(on&&d.ok) setReqTypes(d.types||[]); }).catch(()=>{});
    return()=>{on=false;};
  },[]);
  const selectedReqType=reqTypes.find(rt=>rt.name===form.type)||null;
  // W3-3 — structured answers for the selected type's configured
  // fields. Reset when the type changes (different fields, clean slate).
  const[fieldValues,setFieldValues]=useState({});
  const selectedReqTypeId=selectedReqType?selectedReqType.id:null;
  useEffect(()=>{ setFieldValues({}); },[selectedReqTypeId]);
  // Review-before-file step: the final per-step gate. Clicking "Review" shows a
  // read-back of everything captured; "Confirm & file" actually submits.
  const[reviewing,setReviewing]=useState(false);

  // Extract-and-confirm — AI reads the free-text description and pre-fills the
  // structured fields it can recover; the requester confirms/corrects before
  // filing. Never overwrites a field the requester already filled.
  const[autofilling,setAutofilling]=useState(false);
  const[autofillNote,setAutofillNote]=useState(null);
  useEffect(()=>{ setAutofillNote(null); },[selectedReqTypeId]);
  const autofillFields=useCallback(async()=>{
    if(!selectedReqType||!form.desc.trim())return;
    setAutofilling(true);setAutofillNote(null);
    try{
      const r=await fetch("/api/intake/extract-fields",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text:form.desc,requestTypeId:selectedReqType.id})});
      const d=await r.json().catch(()=>({}));
      const vals=(d&&d.ok&&d.values)||{};
      const next={...fieldValues};let filled=0;
      for(const[k,v] of Object.entries(vals)){const cur=next[k];if((cur===undefined||cur===null||String(cur).trim()==="")&&v){next[k]=v;filled++;}}
      setFieldValues(next);
      setAutofillNote(filled>0?`✓ Pre-filled ${filled} field${filled===1?"":"s"} from your description — review & confirm.`:"Nothing new to pull from the description — fill the fields in.");
    }catch{setAutofillNote("Couldn't auto-fill just now — fill the fields in manually.");}
    finally{setAutofilling(false);}
  },[selectedReqType,form.desc,fieldValues]);

  const onPickFile=async(e)=>{
    const file=e.target.files&&e.target.files[0];
    e.target.value=""; // allow re-picking the same filename
    if(!file) return;
    setDocErr(null);
    // Pre-flight size guard against the active path's honest ceiling:
    // inline rides base64 through a JSON body (serverless caps the
    // request at 4.5 MB → ~3 MB decoded); direct streams the original
    // bytes to blob storage (25 MB). Reject before the network call so
    // the user gets an instant, clear message, never a platform 413.
    if(file.size>uploadMode.maxBytes){
      setDocErr(`"${file.name}" is ${(file.size/1024/1024).toFixed(1)} MB — max ${Math.round(uploadMode.maxBytes/1024/1024)} MB. Upload a smaller file or paste the text into the description.`);
      return;
    }
    setDocBusy(true);
    try{
      let data;
      if(uploadMode.mode==="direct"){
        // W4-6 — original bytes go straight to blob storage (the token
        // broker gates + constrains the upload), then finalize extracts
        // the text server-side and writes the Document row.
        const blob=await blobUpload(file.name,file,{access:"public",handleUploadUrl:"/api/intake/documents/blob-upload"});
        const resp=await fetch("/api/intake/documents/finalize",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url:blob.url,filename:file.name,mimeType:file.type,ticketId})});
        data=await resp.json().catch(()=>({}));
        if(!resp.ok||!data.ok) throw new Error(data.error||`Upload failed (HTTP ${resp.status}).`);
      }else{
        const contentBase64=await fileToBase64(file);
        const resp=await fetch("/api/intake/documents/upload",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({filename:file.name,mimeType:file.type,contentBase64,ticketId})});
        // A 413 from the platform/framework may not carry a JSON body.
        if(resp.status===413){
          throw new Error(`"${file.name}" is too large to upload. Max ${MAX_UPLOAD_BYTES/1024/1024} MB — upload a smaller file or paste the text.`);
        }
        data=await resp.json().catch(()=>({}));
        if(!resp.ok||!data.ok) throw new Error(data.error||`Upload failed (HTTP ${resp.status}).`);
      }
      setDocs(d=>[...d,{documentId:data.documentId,name:data.name,charCount:data.charCount,text:data.text||"",format:data.format}]);
      // Task 10 — document-first pre-fill: ask the server for structured intake
      // fields from the extracted text and offer them as a suggestion. Isolated
      // try/catch + degrade-safe endpoint → a failure here never affects the
      // upload or the form.
      if(data.text){
        try{
          const pf=await fetch("/api/intake/documents/prefill",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text:data.text})}).then(r=>r.json()).catch(()=>null);
          if(pf&&pf.ok&&pf.fields) setPrefill(pf.fields);
        }catch{/* advisory only — ignore */}
      }
    }catch(err){ setDocErr(String(err.message||err)); }
    finally{ setDocBusy(false); }
  };
  const removeDoc=(id)=>setDocs(d=>d.filter(x=>x.documentId!==id));

  // The text the classifier + agent see: typed description plus the
  // structured field answers (W3-3) plus the extracted text of every
  // attached document.
  const fieldLines=selectedReqType?fieldValuesToLines(selectedReqType.fields,fieldValues):[];
  const descWithFields=fieldLines.length?`${form.desc.trim()}\n\n[Request details]\n${fieldLines.join("\n")}`:form.desc;
  const effectiveDesc=docs.length
    ? [descWithFields.trim(),...docs.map(d=>`--- Attached document: ${d.name} ---\n${d.text}`)].filter(Boolean).join("\n\n")
    : descWithFields;
  const missingFields=selectedReqType?missingRequiredFields(selectedReqType.fields,fieldValues):[];
  const canSubmit=!!form.from&&(form.desc.length>=10||docs.length>0)&&missingFields.length===0&&!busy&&!docBusy;
  // Drop back out of review if an edit makes the form invalid again.
  useEffect(()=>{ if(!canSubmit) setReviewing(false); },[canSubmit]);

  // Triage classification reads the ticket TYPE + the human-authored
  // description + only the TITLE/preamble of each attached document —
  // never the deep document body, whose incidental keywords ("breach"
  // in a clause, "trademark" in a definitions list) misroute the
  // ticket (e.g. a CDA classified as IP/Trademark). The agent still
  // receives the full text: effectiveDesc → ticket.desc.
  const classifyText=useMemo(()=>[
    form.type,
    descWithFields.trim(),
    // The document TITLE only (first non-empty line) — the
    // classification-relevant part. Deep clauses ("breach",
    // "trademark") are for the agent to read, not the triage router.
    ...docs.map(d=>(String(d.text||"").split(/\r?\n/).map(l=>l.trim()).find(Boolean)||"").slice(0,160)),
  ].filter(Boolean).join("\n"),[form.type,descWithFields,docs]);
  const regexTriage=useMemo(()=>classifyIntakeRegex(classifyText,form.dept),[classifyText,form.dept]);

  const submit=async()=>{
    if(!canSubmit) return;
    setBusy(true);
    const triage=regexTriage||{cat:"General Inquiry",priority:"Medium",team:"Routing Triage",sla:"24 hrs",slaHours:24,rule:"default",conf:55,risk:"Low",note:"Manual triage",hrs:2,source:"fallback"};
    const now=new Date();
    const id=ticketId;
    const priority=form.urgency==="Emergency — deal blocker"?"Critical":form.urgency==="Urgent — deadline this week"?"High":triage.priority;
    const ticket={
      id,_source:"form",from:form.from,dept:form.dept,type:form.type,priority,
      submitted:now.toISOString().slice(0,16).replace("T"," "),submittedTs:now.getTime(),
      sla:triage.sla,slaHours:triage.slaHours,slaStatus:"On Track",desc:effectiveDesc,
      assigned:"Cockpit Queue",status:"Awaiting Triage",stage:"new",
      seeded:false,attach:docs.length,
      requestTypeId:selectedReqType?selectedReqType.id:null,
      // W3-3 — structured answers, keyed by IntakeRequestField.key.
      requestFieldValues:selectedReqType&&Object.keys(fieldValues).length>0?fieldValues:null,
      // A configured type's stage workflow becomes the ticket's visible
      // steps ("Submitted" first, "Close" last stay implicit book-ends).
      workflow:selectedReqType&&selectedReqType.stages.length>0
        ?[{label:"Submitted",done:true},...selectedReqType.stages.map((s,i)=>({label:s,...(i===0?{active:true}:{})})),{label:"Close"}]
        :[{label:"Submitted",done:true},{label:"Agent Analysis",active:true},{label:"Attorney Review"},{label:"Close"}],
      aiTriage:{category:triage.cat,riskFlag:`${triage.risk} — ${triage.note}`,suggestedAssignee:triage.team,estimatedHours:triage.hrs,similarMatters:Math.floor(Math.random()*40)+5,confidence:triage.conf,routingRule:`${triage.rule}: ${triage.cat}`,source:triage.source||"regex"},
      conversation:null,agentRecommendation:null,triagedBy:null,triagedAt:null,triagedAction:null,
      // Triage-first: remember the request-type's bound agent so the
      // deferred Cockpit run honors it; the agent does NOT run at submit.
      preferredAgentId:selectedReqType?.resolvedAgentId||selectedReqType?.preferredAgentId||null,
    };
    // Triage-first — save and return immediately (no ~30s agent wait at
    // submit). The reviewer confirms/changes the ladder + agent in the
    // Cockpit, then runs the agent there ("▶ Run agent"). Nothing about the
    // human approval gate changes — the agent still can't auto-send.
    const saved=await store.addTicket(ticket);
    setCreatedTicket({...saved,_agent:null,_rec:null});
    setSubmitted(true);
    setBusy(false);
  };

  // Task 10 — apply the detected fields into the form. Non-destructive: sets the
  // request type (when it's a known one) and, only when the description is still
  // empty, seeds it from the detected summary + a structured one-liner. Never
  // overwrites anything the user already typed.
  const applyPrefill=()=>{
    if(!prefill) return;
    setForm(f=>{
      const next={...f};
      if(prefill.type&&prefill.type!=="Other") next.type=prefill.type;
      if(!f.desc.trim()){
        const parts=[];
        if(prefill.counterparty) parts.push(`Counterparty: ${prefill.counterparty}`);
        if(prefill.value!=null) parts.push(`Value: ${prefill.currency?prefill.currency+" ":""}${Number(prefill.value).toLocaleString()}`);
        if(prefill.governingLaw) parts.push(`Governing law: ${prefill.governingLaw}`);
        next.desc=[prefill.summary||"",parts.join(" · ")].filter(Boolean).join("\n\n");
      }
      return next;
    });
    setPrefill(null);
  };

  if(submitted&&createdTicket) return <div style={{maxWidth:780,margin:"0 auto"}}>
    <div style={{background:C.gnG,border:`1px solid ${C.gn}`,borderLeft:`4px solid ${C.gn}`,padding:20,marginBottom:14,animation:"fu .4s ease"}}>
      <div style={{fontSize:11,fontFamily:M,color:C.gn,letterSpacing:2,textTransform:"uppercase",marginBottom:6}}>✓ REQUEST SUBMITTED · PERSISTED · AWAITING TRIAGE</div>
      <div style={{fontSize:20,fontFamily:SR,color:C.t1,marginBottom:4}}>Ticket <span style={{color:C.gn,fontFamily:M}}>{createdTicket.id}</span> filed</div>
      <div style={{fontSize:12,color:C.t2,lineHeight:1.6}}>
        Landed in the Triage Cockpit (press g+c from anywhere). An attorney confirms the workflow ladder + agent, then runs the agent there — the recommendation is generated on demand, never before you&apos;ve set the routing.
      </div>
    </div>
    <div style={{display:"flex",gap:8}}>
      <div onClick={()=>window.location.reload()} style={{padding:"9px 16px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase"}}>File Another</div>
      <div onClick={goToInbox} style={{padding:"9px 16px",background:C.cy,color:C.bg,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:600}}>→ Inbox</div>
      {goToMyRequests&&<div onClick={goToMyRequests} style={{padding:"9px 16px",border:`1px solid ${C.gn}`,color:C.gn,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:600}}>Track it · My Requests</div>}
    </div>
  </div>;

  return <div style={{maxWidth:780,margin:"0 auto"}}>
    <Card>
      <FormField label="Your Name" required>
        <input value={form.from} onChange={e=>setForm({...form,from:e.target.value})} placeholder="Jane Smith" style={inputStyle}/>
      </FormField>
      <div style={{display:"grid",gridTemplateColumns:phone?"1fr":"1fr 1fr",gap:12}}>
        <FormField label="Department" required>
          <select value={form.dept} onChange={e=>setForm({...form,dept:e.target.value})} style={inputStyle}>
            {["Product","Engineering","Sales","HR","Finance","Procurement","Marketing","Operations","Legal","Executive"].map(d=><option key={d} value={d} style={{background:C.s1}}>{d}</option>)}
          </select>
        </FormField>
        <FormField label="Urgency">
          <select value={form.urgency} onChange={e=>setForm({...form,urgency:e.target.value})} style={inputStyle}>
            {["Standard","Priority","Urgent — deadline this week","Emergency — deal blocker"].map(d=><option key={d} value={d} style={{background:C.s1}}>{d}</option>)}
          </select>
        </FormField>
      </div>
      <FormField label="Request Type" required>
        <div style={{display:"grid",gridTemplateColumns:phone?"repeat(2,1fr)":"repeat(3,1fr)",gap:6}}>
          {(()=>{
            const builtIn=["Contract Review","NDA Request","IP Question","Privacy Question","Trademark Check","Vendor Due Diligence","Contract Question","Legal Question — General","Other"];
            // Configured workstreams merge in (deduped by name); they
            // carry a ▣ marker so the demo can point at "that one is
            // config, not code".
            const configured=reqTypes.filter(rt=>!builtIn.includes(rt.name)).map(rt=>rt.name);
            return [...builtIn,...configured].map(t=>{
              const active=form.type===t;
              const isConfigured=configured.includes(t);
              return <div key={t} {...pressable(()=>setForm({...form,type:t}),`Request type: ${t}`)} aria-pressed={active} title={isConfigured?"Configured workstream (Request Types)":undefined} style={{padding:"7px 8px",border:`1px solid ${active?C.cy:C.br}`,background:active?C.cy+"22":"transparent",cursor:"pointer",fontSize:10,fontFamily:M,letterSpacing:.5,color:active?C.cy:isConfigured?C.tl:C.t2,textAlign:"center",transition:"all .12s"}}>{isConfigured?"▣ ":""}{t}</div>;
            });
          })()}
        </div>
        {selectedReqType&&selectedReqType.stages.length>0&&<div style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:5,marginTop:7}}>
          <span style={{fontSize:9,fontFamily:M,color:C.t4,letterSpacing:1,textTransform:"uppercase"}}>Workflow:</span>
          {selectedReqType.stages.map((s,i)=><span key={i} style={{fontSize:9.5,fontFamily:M,color:C.t2,background:C.s2,borderRadius:3,padding:"2px 7px"}}>{i+1}. {s}</span>)}
        </div>}
      </FormField>

      {/* W3-3 — the selected type's configured fields render here;
          answers persist structured AND feed the agent as context.
          Extract-and-confirm: AI pre-fills from the description below. */}
      {selectedReqType&&<div>
        <div style={{display:"flex",justifyContent:"flex-end",marginBottom:4}}>
          <button type="button" onClick={autofilling?undefined:autofillFields} disabled={autofilling||!form.desc.trim()}
            title={form.desc.trim()?"Pre-fill these fields from your description":"Type a description first, then auto-fill"}
            style={{padding:"4px 10px",background:"transparent",border:`1px solid ${form.desc.trim()?C.tl:C.br}`,color:form.desc.trim()?C.tl:C.t4,borderRadius:3,fontSize:9.5,fontFamily:M,letterSpacing:.5,textTransform:"uppercase",fontWeight:700,cursor:autofilling||!form.desc.trim()?"default":"pointer"}}>
            {autofilling?"Reading…":"✨ Auto-fill from description"}
          </button>
        </div>
        {autofillNote&&<div style={{fontSize:10,fontFamily:M,color:/^✓/.test(autofillNote)?C.gn:C.t3,marginBottom:4}}>{autofillNote}</div>}
        <DynamicFields typeName={selectedReqType.name} fields={selectedReqType.fields} values={fieldValues} onChange={(k,v)=>setFieldValues(fv=>({...fv,[k]:v}))}/>
      </div>}
      <FormField label="Describe your request" required sub="Be specific — regex + Claude triage and agent routing use this">
        <textarea value={form.desc} onChange={e=>setForm({...form,desc:e.target.value})} placeholder="E.g. Mutual NDA for discussions with Acme Corp — 2-year term, Delaware law." rows={5} style={{...inputStyle,resize:"vertical",fontFamily:F,minHeight:100}}/>
      </FormField>

      {/* Document attach — .docx / .txt / .pdf. Text is extracted
          server-side and folded into the description so the agent reads it. */}
      <FormField label="Attach a document" sub="Word (.docx), text (.txt), or PDF — e.g. an NDA / MSA to review. The agent reads the extracted text. (Scanned/image-only PDFs can't be read — paste the text instead.)">
        <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
          <label style={{padding:"8px 14px",border:`1px dashed ${C.br}`,borderRadius:5,cursor:docBusy?"wait":"pointer",fontSize:10.5,fontFamily:M,letterSpacing:1,color:C.cy,textTransform:"uppercase",background:C.s1}}>
            {docBusy?"◎ Extracting…":"📎 Choose file"}
            <input type="file" accept=".docx,.txt,.text,.md,.pdf,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={onPickFile} disabled={docBusy} style={{display:"none"}}/>
          </label>
          <span style={{fontSize:10,color:C.t4,fontFamily:M}}>Max {Math.round(uploadMode.maxBytes/1024/1024)} MB{uploadMode.mode==="direct"?" · original file retained":""}</span>
        </div>
        {docErr&&<div style={{marginTop:8,padding:8,background:C.rdG||C.s1,borderLeft:`2px solid ${C.rd}`,borderRadius:3,fontSize:10.5,color:C.rd,fontFamily:M}}>⚠ {docErr}</div>}
        {docs.length>0&&<div style={{display:"flex",flexDirection:"column",gap:5,marginTop:10}}>
          {docs.map(d=><div key={d.documentId} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"7px 10px",background:C.gnG,borderLeft:`2px solid ${C.gn}`,borderRadius:3}}>
            <span style={{fontSize:11,color:C.t1,fontFamily:M}}>📄 {d.name} <span style={{color:C.t4}}>· {d.charCount.toLocaleString()} chars extracted</span></span>
            <span onClick={()=>removeDoc(d.documentId)} style={{fontSize:12,color:C.t4,cursor:"pointer",padding:"0 4px"}}>✕</span>
          </div>)}
        </div>}
      </FormField>

      {/* Task 10 — document-first pre-fill: structured fields the server detected
          from an attached document. Advisory; the user Applies them (never
          auto-written), and it only appears when extraction succeeded. */}
      {prefill&&<div style={{marginTop:4,marginBottom:4,padding:12,background:C.s1,border:`1px solid ${C.em}`,borderRadius:6}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,marginBottom:8}}>
          <span style={{fontSize:10,fontFamily:M,letterSpacing:1,textTransform:"uppercase",color:C.em}}>✨ Detected from document · review before filing</span>
          <span onClick={()=>setPrefill(null)} style={{fontSize:12,color:C.t4,cursor:"pointer",padding:"0 4px"}}>✕</span>
        </div>
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:prefill.summary?8:10}}>
          {[["Type",prefill.type],["Counterparty",prefill.counterparty],["Value",prefill.value!=null?`${prefill.currency?prefill.currency+" ":""}${Number(prefill.value).toLocaleString()}`:null],["Governing law",prefill.governingLaw]].filter(([,v])=>v).map(([k,v])=>(
            <span key={k} style={{fontSize:10,fontFamily:M,color:C.t2,background:C.s2,border:`1px solid ${C.br}`,borderRadius:3,padding:"3px 8px"}}><span style={{color:C.t4}}>{k}:</span> {v}</span>
          ))}
        </div>
        {prefill.summary&&<div style={{fontSize:11,color:C.t2,lineHeight:1.5,marginBottom:10}}>{prefill.summary}</div>}
        <div style={{display:"flex",gap:8}}>
          <div {...pressable(applyPrefill,"Apply detected fields to the form")} style={{padding:"6px 12px",background:C.em,color:C.bg,fontSize:10,fontFamily:M,letterSpacing:1,textTransform:"uppercase",cursor:"pointer",fontWeight:600}}>Apply to form</div>
          <div {...pressable(()=>setPrefill(null),"Dismiss suggestions")} style={{padding:"6px 12px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10,fontFamily:M,letterSpacing:1,textTransform:"uppercase",cursor:"pointer"}}>Dismiss</div>
        </div>
      </div>}

      {/* Review step — a read-back of everything captured before filing. */}
      {reviewing&&<div style={{marginTop:16,padding:14,background:C.s1,border:`1px solid ${C.cy}55`,borderLeft:`3px solid ${C.cy}`,borderRadius:6}}>
        <div style={{fontSize:10,fontFamily:M,color:C.cy,letterSpacing:1.5,textTransform:"uppercase",fontWeight:700,marginBottom:8}}>Review &amp; confirm</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"6px 16px",fontSize:11.5}}>
          <div><span style={{color:C.t4,fontFamily:M,fontSize:9.5,textTransform:"uppercase",letterSpacing:.8}}>Type</span><div style={{color:C.t1}}>{form.type}</div></div>
          <div><span style={{color:C.t4,fontFamily:M,fontSize:9.5,textTransform:"uppercase",letterSpacing:.8}}>Requester · Dept</span><div style={{color:C.t1}}>{form.from} · {form.dept}</div></div>
        </div>
        {selectedReqType&&fieldValuesToLines(selectedReqType.fields,fieldValues).length>0&&<div style={{marginTop:8}}>
          <div style={{color:C.t4,fontFamily:M,fontSize:9.5,textTransform:"uppercase",letterSpacing:.8,marginBottom:3}}>Details</div>
          {fieldValuesToLines(selectedReqType.fields,fieldValues).map((l,i)=><div key={i} style={{fontSize:11,color:C.t2}}>{l}</div>)}
        </div>}
        <div style={{marginTop:8}}>
          <div style={{color:C.t4,fontFamily:M,fontSize:9.5,textTransform:"uppercase",letterSpacing:.8,marginBottom:3}}>Description</div>
          <div style={{fontSize:11,color:C.t2,lineHeight:1.5,whiteSpace:"pre-wrap",maxHeight:90,overflow:"auto"}}>{form.desc}</div>
        </div>
        {docs.length>0&&<div style={{marginTop:6,fontSize:10.5,color:C.t3,fontFamily:M}}>📎 {docs.length} attachment{docs.length===1?"":"s"}</div>}
      </div>}

      <div style={{display:"flex",gap:10,marginTop:16,flexWrap:"wrap"}}>
        {reviewing
          ?<>
            <div {...pressable(submit,"Confirm and file the request")} style={{padding:"11px 22px",background:C.cy,color:C.bg,fontSize:11,fontFamily:M,letterSpacing:1.8,cursor:"pointer",textTransform:"uppercase",fontWeight:600}}>{busy?"◎ Filing…":"✓ Confirm & file"}</div>
            <div {...pressable(()=>setReviewing(false),"Go back and edit")} style={{padding:"11px 22px",border:`1px solid ${C.br}`,color:C.t2,fontSize:11,fontFamily:M,letterSpacing:1.8,cursor:"pointer",textTransform:"uppercase",fontWeight:600}}>← Edit</div>
          </>
          :<div {...(canSubmit?pressable(()=>setReviewing(true),"Review before filing"):{"aria-disabled":true,role:"button",tabIndex:0})} style={{padding:"11px 22px",background:canSubmit?C.cy:C.br,color:canSubmit?C.bg:C.t4,fontSize:11,fontFamily:M,letterSpacing:1.8,cursor:canSubmit?"pointer":"not-allowed",textTransform:"uppercase",fontWeight:600}}>Review request →</div>}
      </div>
      {missingFields.length>0&&<div style={{marginTop:8,fontSize:10,color:C.am,fontFamily:M}}>⚠ Required for {selectedReqType.name}: {missingFields.join(", ")}</div>}
      <div style={{marginTop:14,padding:11,background:C.s1,borderRadius:5,borderLeft:`2px solid ${C.em}`,fontSize:10.5,color:C.t2,fontFamily:M,lineHeight:1.55}}>
        <div style={{color:C.em,fontWeight:600,marginBottom:3,letterSpacing:.5}}>FLOW</div>
        On submit: regex triage runs → ticket saved → lands in the Cockpit for attorney review. The attorney confirms the workflow ladder + agent, then runs the agent on demand. <span style={{color:C.am}}>Agents never run before you set the routing, and never auto-close.</span>
      </div>
    </Card>
  </div>;
}


// ═════════════ s9_cockpit.jsx ═════════════
// ══════════════════════════════════════════════════
// TRIAGE COCKPIT (System 2)
// ══════════════════════════════════════════════════
// Keyboard-first single-ticket focus view. The attorney's home screen.
// Core mental model: one ticket at a time, agent recommendation front-and-center,
// decide in seconds, move on. All shortcuts mirror Gmail/Linear conventions.

// Agent recommendation panel — the right-side card attorneys spend most time on
function AgentRecommendationPanel({ticket,rec,agent,agentRunning,agentElapsed,editing,draftEdit,onDraftEdit,onApprove,onEdit,onReject,onEscalate,onSaveEdit,onCancelEdit,onOpenWorkspace}){
  if(!rec){
    // The stage-one gate PARKED this request: an open information request is
    // awaiting the requester. Surface that clearly — it is not "running" and it
    // did not "fail to respond"; it is deliberately waiting on a missing fact.
    if(ticket?.openRfi){
      const byAI=ticket.openRfi.askedByType==="AGENT"||ticket.openRfi.askedByType==="SYSTEM";
      return <Card style={{background:C.cd,borderLeft:`3px solid ${C.am}`}}>
        <SH icon="⏸" title="PARKED — AWAITING INFO" sub={byAI?"The AI needs one more detail before it can draft":"Awaiting the requester's reply"} c={C.am}/>
        <div style={{fontSize:11.5,color:C.t1,lineHeight:1.6,marginTop:12,padding:"9px 12px",background:C.amG,border:`1px solid ${C.am}44`,borderRadius:5}}>{ticket.openRfi.question}</div>
        <div style={{fontSize:10.5,color:C.t3,lineHeight:1.6,marginTop:10}}>The requester answers from <b style={{color:C.t2}}>My requests</b>; the agent then resumes automatically and the draft appears here for your approval. Nothing was sent and the human approval gate is unchanged.</div>
      </Card>;
    }
    // The ladder is dispatched and sitting on its AI step — the agent is
    // running its pass server-side right now. Show a live working state that
    // resolves itself (the Cockpit polls until the recommendation lands).
    if(agentRunning){
      // Terminal "stalled" state: once polling has capped (~60s) with no
      // recommendation, stop showing a live spinner that spins forever — the
      // agent run did not land a result. Present a clear, non-spinning state
      // with the next step so the Cockpit never looks perpetually "running".
      if(agentElapsed>=60){
        return <Card style={{background:C.cd,borderLeft:`3px solid ${C.am}`}}>
          <SH icon="⚠" title="AGENT DIDN'T RESPOND" sub="The AI step didn't return a recommendation in time" c={C.am}/>
          <div style={{fontSize:11,color:C.t2,lineHeight:1.6,marginTop:12}}>
            No recommendation landed for this run. Re-dispatch the ladder&apos;s AI step from the workflow card below to run the agent again, or route the ticket manually. Nothing was sent and the human approval gate is unchanged.
          </div>
        </Card>;
      }
      return <Card style={{background:C.cd,borderLeft:`3px solid ${C.pp}`}}>
        <SH icon="🤖" title="AGENT RUNNING" sub="The AI step is processing this request — its recommendation will appear here" c={C.pp}/>
        <div style={{display:"flex",alignItems:"center",gap:10,marginTop:12}}>
          <span style={{display:"inline-block",width:14,height:14,borderRadius:"50%",border:`2px solid ${C.pp}44`,borderTopColor:C.pp,animation:"sp 0.7s linear infinite"}}/>
          <span style={{fontSize:12,fontFamily:M,color:C.t1}}>Working{agentElapsed?` · ${agentElapsed}s`:""}…</span>
        </div>
        <div style={{marginTop:10,height:3,background:C.s1,borderRadius:2,overflow:"hidden"}}>
          <div style={{height:"100%",width:`${Math.min(95,(agentElapsed/45)*100)}%`,background:C.pp,transition:"width 1s linear"}}/>
        </div>
        <div style={{fontSize:10.5,color:C.t3,lineHeight:1.6,marginTop:12}}>
          {agentElapsed>=20
            ?<>Taking a little longer than usual — still processing. This updates automatically; no need to refresh.</>
            :<>This updates automatically — no need to refresh. When the agent finishes, its recommendation and deliverable appear here for your approval. The human approval gate is unchanged.</>}
        </div>
      </Card>;
    }
    // Human-dispatch-first: the agent runs AUTOMATICALLY when the ladder
    // reaches its AI step — no "run" button. A ticket that hasn't been
    // dispatched yet shows the awaiting-triage note; one that was processed
    // but matched no agent shows the manual-triage message.
    const notTriaged=!ticket?.agentProcessedAt;
    if(notTriaged){
      return <Card style={{background:C.s1,borderLeft:`3px solid ${C.t4}`}}>
        <SH icon="◌" title="AWAITING TRIAGE" sub="Dispatch this request; the agent runs automatically at the ladder's AI step" c={C.t3}/>
        <div style={{fontSize:11,color:C.t3,lineHeight:1.6,marginTop:10}}>No recommendation yet. Give the request direction on the <b style={{color:C.t2}}>Inbox</b> — start a governance ladder or assign an owner. When the ladder reaches an AI step the agent runs on its own and its recommendation appears here; you then approve. The human approval gate is unchanged.</div>
      </Card>;
    }
    return <Card style={{background:C.s1,borderLeft:`3px solid ${C.t4}`}}>
      <SH icon="◌" title="NO AGENT RECOMMENDATION" sub="This ticket has no matching agent — manual triage required" c={C.t3}/>
      <div style={{fontSize:11,color:C.t3,lineHeight:1.6,marginTop:10}}>No agent in the registry could handle this ticket. Review the description and route manually via Reassign <Kbd k="r"/>.</div>
    </Card>;
  }

  const action=rec.suggestedAction;
  const actionColor=action==="approve-and-send"?C.gn:action==="escalate"?C.rd:action==="flag-for-review"?C.am:C.cy;
  const actionLabel=action==="approve-and-send"?"APPROVE & SEND":action==="escalate"?"ESCALATE":action==="flag-for-review"?"FLAG FOR REVIEW":action.toUpperCase();

  return <Card style={{background:C.cd,borderLeft:`3px solid ${actionColor}`}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10,gap:10}}>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:10,fontFamily:M,color:C.pp,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:5,display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}>
          <Dot c={C.pp} p/> AGENT RECOMMENDATION
          {agent&&<AgentBadge agent={agent}/>}
        </div>
        <div style={{fontSize:16,fontFamily:SR,color:C.t1,lineHeight:1.3}}>Recommends <em style={{color:actionColor,fontStyle:"italic"}}>{actionLabel.toLowerCase()}</em></div>
      </div>
      <ConfidenceBadge conf={rec.confidence}/>
    </div>

    {/* Drafted response */}
    <div style={{marginTop:14}}>
      <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:5,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <span>Drafted Response</span>
        {!editing&&rec.draftedResponse&&<span onClick={onEdit} style={{cursor:"pointer",color:C.cy,fontSize:9,letterSpacing:1}}><Kbd k="e"/> edit</span>}
      </div>
      {editing?<>
        <textarea value={draftEdit} onChange={e=>onDraftEdit(e.target.value)} rows={Math.min(Math.max((draftEdit.match(/\n/g)||[]).length+3,5),18)} style={{...inputStyle,width:"100%",fontFamily:SR,fontSize:12,lineHeight:1.55,resize:"vertical",background:C.s2,borderColor:C.cy}}/>
        <div style={{display:"flex",gap:8,marginTop:8}}>
          <div onClick={onSaveEdit} style={{padding:"6px 14px",background:C.gn,color:C.bg,fontSize:9.5,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:700}}>Save + Approve</div>
          <div onClick={onCancelEdit} style={{padding:"6px 12px",border:`1px solid ${C.br}`,color:C.t2,fontSize:9.5,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase"}}>Cancel</div>
        </div>
      </>:<div style={{background:C.s1,padding:12,borderRadius:4,border:`1px solid ${C.br}`,fontSize:12,color:C.t1,fontFamily:SR,lineHeight:1.6,whiteSpace:"pre-wrap",maxHeight:280,overflowY:"auto"}}>
        {rec.draftedResponse||<span style={{color:C.t4,fontStyle:"italic",fontFamily:M}}>(No drafted response — agent requested escalation or manual routing)</span>}
      </div>}
    </div>

    {/* Reasoning */}
    <div style={{marginTop:12,padding:10,background:C.blG,borderLeft:`2px solid ${C.bl}`,borderRadius:3}}>
      <div style={{fontSize:9,fontFamily:M,color:C.bl,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:4}}>AGENT REASONING</div>
      <div style={{fontSize:11,color:C.t2,lineHeight:1.5,fontFamily:F}}>{rec.reasoning}</div>
    </div>

    {/* Concerns */}
    {/* GC Suite contract — the standard/version this agent applied */}
    {rec.playbook&&rec.playbook.id&&<div style={{marginTop:8,display:"inline-flex",alignItems:"center",gap:6,padding:"3px 9px",background:C.s1,border:`1px solid ${C.br}`,borderRadius:3}}>
      <span style={{fontSize:8.5,fontFamily:M,color:C.t4,letterSpacing:1,textTransform:"uppercase"}}>Playbook</span>
      <span style={{fontSize:10,fontFamily:M,color:C.tl}}>{rec.playbook.id}{rec.playbook.version?` · ${rec.playbook.version}`:""}</span>
    </div>}

    {rec.concerns&&rec.concerns.length>0&&<div style={{marginTop:10,padding:10,background:C.amG,borderLeft:`2px solid ${C.am}`,borderRadius:3}}>
      <div style={{fontSize:9,fontFamily:M,color:C.am,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:5}}>⚠ CONCERNS ({rec.concerns.length})</div>
      {rec.concerns.map((c,i)=><div key={i} style={{fontSize:11,color:C.t2,lineHeight:1.5,marginBottom:i<rec.concerns.length-1?4:0}}>• {c}</div>)}
    </div>}

    {/* Precedent / source links */}
    {rec.precedentLinks&&rec.precedentLinks.length>0&&<div style={{marginTop:10}}>
      <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:5}}>SOURCES & PRECEDENTS</div>
      <div style={{display:"flex",flexDirection:"column",gap:4}}>
        {rec.precedentLinks.map((p,i)=><div key={i} style={{display:"flex",alignItems:"center",gap:7,padding:"5px 9px",background:C.s1,borderRadius:3,fontSize:10.5,fontFamily:M,color:C.t2}}>
          <span style={{fontSize:11,color:C.cy}}>◎</span>
          <span style={{color:C.cy,fontWeight:600,letterSpacing:.3}}>{p.id}</span>
          <span style={{color:C.t3}}>—</span>
          <span>{p.title}</span>
        </div>)}
      </div>
    </div>}

    {/* GC Suite contract — approver checklist from the agent's profile.
        These are the standing limits of this agent class (what it
        cannot see), distinct from per-ticket concerns above. */}
    {rec.risks&&rec.risks.length>0&&<details style={{marginTop:10}}>
      <summary style={{cursor:"pointer",fontSize:9,fontFamily:M,color:C.tl,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,padding:"6px 0"}}>⚖ Risks to weigh before approving ({rec.risks.length})</summary>
      <div style={{padding:10,background:C.s1,borderLeft:`2px solid ${C.tl}`,borderRadius:3,marginTop:4}}>
        {rec.risks.map((r,i)=><div key={i} style={{fontSize:10.5,color:C.t2,lineHeight:1.55,marginBottom:i<rec.risks.length-1?6:0}}>{i+1}. {r}</div>)}
      </div>
    </details>}

    {/* Alternative tone */}
    {rec.alternativeTone&&<div style={{marginTop:10,padding:9,background:C.s2,borderLeft:`2px solid ${C.t3}`,borderRadius:3}}>
      <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:3}}>ALTERNATIVE TONE</div>
      <div style={{fontSize:11,color:C.t2,lineHeight:1.5,fontFamily:SR,fontStyle:"italic"}}>"{rec.alternativeTone}"</div>
    </div>}

    {/* Action buttons — disabled during edit mode */}
    {!editing&&<div style={{display:"flex",gap:7,marginTop:14,flexWrap:"wrap"}}>
      {action==="approve-and-send"&&<div {...pressable(onApprove,"Approve and send")} style={{padding:"9px 14px",background:C.gn,color:C.bg,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:700,display:"flex",alignItems:"center",gap:7}}><Kbd k="a" active/> Approve + Send</div>}
      {action==="flag-for-review"&&<div {...pressable(onApprove,"Approve as-is")} style={{padding:"9px 14px",background:C.am,color:C.bg,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:700,display:"flex",alignItems:"center",gap:7}}><Kbd k="a" active/> Approve as-is</div>}
      {action==="escalate"&&<div onClick={onEscalate} style={{padding:"9px 14px",background:C.rd,color:C.bone,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:700,display:"flex",alignItems:"center",gap:7}}><Kbd k="a" active/> Escalate</div>}
      {rec.draftedResponse&&<div onClick={onEdit} style={{padding:"9px 14px",border:`1px solid ${C.cy}`,color:C.cy,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:600,display:"flex",alignItems:"center",gap:7}}><Kbd k="e"/> Edit Draft</div>}
      {rec.draftedResponse&&onOpenWorkspace&&<div onClick={onOpenWorkspace} title="Open the document to edit, fill placeholders, and export a client-ready Word file" style={{padding:"9px 14px",border:`1px solid ${C.tl}`,color:C.tl,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:600,display:"flex",alignItems:"center",gap:7}}>✎ Edit &amp; sign off</div>}
      <div onClick={onReject} style={{padding:"9px 14px",border:`1px solid ${C.rd}`,color:C.rd,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:600,display:"flex",alignItems:"center",gap:7}}><Kbd k="x"/> Reject</div>
      {/* Word deliverable — the agent's work packaged as a .docx to
          download and (after approval) share with the client. */}
      <a href={`/api/intake/tickets/${encodeURIComponent(ticket.id)}/deliverable`} title="Download this agent's work as a Word (.docx) deliverable" style={{textDecoration:"none",padding:"9px 14px",border:`1px solid ${C.pp}`,color:C.pp,fontSize:10,fontFamily:M,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,display:"flex",alignItems:"center",gap:7}}>⬇ Deliverable (.docx)</a>
    </div>}
  </Card>;
}

// Re-exported (imported at top) so existing importers + the
// ticket-description test keep resolving it from index.jsx.
export { splitTicketDescription };

// Renders the typed request in full and collapses each attached document
// behind a click-to-expand, scrollable block (keeps the Cockpit clean
// even for a 20-page MSA).
function TicketDescription({ticket}){
  const {lead,docs}=useMemo(()=>splitTicketDescription(ticket?.desc),[ticket?.desc]);
  return <div style={{marginBottom:8}}>
    <div style={{fontSize:16,fontFamily:SR,color:C.t1,lineHeight:1.35,marginBottom:docs.length?10:0}}>{lead||"(no description provided)"}</div>
    {docs.map((d,i)=><details key={i} style={{marginBottom:7,border:`1px solid ${C.br}`,borderRadius:4,background:C.s1,overflow:"hidden"}}>
      <summary style={{cursor:"pointer",padding:"7px 10px",fontSize:11,fontFamily:M,color:C.t2,display:"flex",alignItems:"center",gap:7,listStyle:"none"}}>
        <span>📄</span>
        <span style={{color:C.t1}}>{d.name}</span>
        <span style={{color:C.t4}}>· {d.text.length.toLocaleString()} chars extracted</span>
        <span style={{marginLeft:"auto",color:C.t3,fontSize:9,letterSpacing:1,textTransform:"uppercase"}}>▸ view text</span>
      </summary>
      <div style={{maxHeight:300,overflowY:"auto",padding:"10px 12px",borderTop:`1px solid ${C.br}`,fontSize:11.5,lineHeight:1.6,color:C.t2,fontFamily:F,whiteSpace:"pre-wrap"}}>{d.text}</div>
    </details>)}
  </div>;
}

// Ticket detail panel — the left side
// A governed ONE Legal action links its tracking ticket to the durable record
// it created in a module (Contract, DSAR, Incident, …) via the aiTriage fields.
// Resolve that to a click-through: Matter has a dedicated detail page; the other
// modules open to their module view (deep-link-by-id is a follow-up).
function governedResourceHref(tr){
  if(!tr||!tr.navigate) return null;
  if(tr.resourceType==="Matter"&&tr.resourceId) return `/matter/${tr.resourceId}`;
  // Contracts deep-link to the specific contract (the repo reads ?contract=<id>
  // on mount), so the Cockpit pill lands on the graded-review panel, not the
  // contracts list.
  const contractDeepLink=(tr.resourceType==="Contract"||tr.resourceType==="ContractReview")&&tr.resourceId?tr.resourceId:null;
  try{
    const u=new URL(window.location.href);
    u.searchParams.set("view",tr.navigate);
    if(contractDeepLink) u.searchParams.set("contract",contractDeepLink); else u.searchParams.delete("contract");
    return u.pathname+u.search;
  }
  catch{ return `/?view=${encodeURIComponent(tr.navigate)}${contractDeepLink?`&contract=${encodeURIComponent(contractDeepLink)}`:""}`; }
}

// The finished work product a governed ONE Legal workflow produced (e.g. a
// trademark clearance memo), surfaced on the REQ so the deliverable is findable
// from Intake — the request's durable home — long after the workflow window is
// gone. View it inline or download it as Word.
function GovernedDeliverable({deliverable}){
  const[open,setOpen]=useState(false);
  const[body,setBody]=useState(null);
  const[loading,setLoading]=useState(false);
  const fetchBody=async()=>{
    if(body!=null||!deliverable?.documentId) return body||"";
    const r=await fetch(`/api/one-legal/deliverable?documentId=${encodeURIComponent(deliverable.documentId)}`);
    const d=await r.json().catch(()=>({}));
    const md=d&&d.ok?(d.markdown||""):"";
    setBody(md);
    return md;
  };
  const toggle=async()=>{
    if(open){setOpen(false);return;}
    setLoading(true);
    try{await fetchBody();setOpen(true);}catch{/* best-effort */}finally{setLoading(false);}
  };
  const download=async()=>{
    try{
      const content=await fetchBody();
      const resp=await fetch("/api/one-legal/artifact-docx",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({title:deliverable.title,content})});
      if(!resp.ok) return;
      const blob=await resp.blob();const url=URL.createObjectURL(blob);
      const a=document.createElement("a");a.href=url;
      a.download=`${(deliverable.title||"deliverable").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60)||"deliverable"}.docx`;
      document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch{/* ignore */}
  };
  const btn={padding:"4px 10px",border:`1px solid ${C.br}`,borderRadius:4,background:"transparent",color:C.t2,fontSize:10,fontFamily:M,letterSpacing:.5,textTransform:"uppercase",cursor:"pointer"};
  return <div style={{padding:10,background:C.s1,borderRadius:4,borderLeft:`2px solid ${C.em}`,marginBottom:10}}>
    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
      <span style={{fontSize:9,fontFamily:M,color:C.em,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600}}>📄 Deliverable</span>
      <span style={{fontSize:11,color:C.t1,flex:1,minWidth:60,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{deliverable.title}</span>
      {deliverable.documentId&&<button type="button" onClick={toggle} style={btn}>{loading?"…":open?"Hide":"View"}</button>}
      {deliverable.documentId&&<button type="button" onClick={download} style={{...btn,color:C.em,borderColor:C.em}}>Download .docx</button>}
    </div>
    {open&&body!=null&&<div style={{marginTop:8,maxHeight:320,overflowY:"auto",background:C.bg,border:`1px solid ${C.br}`,borderRadius:4,padding:"10px 12px",fontSize:12,lineHeight:1.6,color:C.t1,whiteSpace:"pre-wrap",fontFamily:SR}}>{body}</div>}
  </div>;
}

export function TicketDetailPanel({ticket,compact}){
  const[convExpanded,setConvExpanded]=useState(false);
  if(!ticket) return null;
  const conv=ticket.conversation;
  const fromCopilot=ticket._source==="copilot";
  const gov=ticket.aiTriage&&ticket.aiTriage.governed?ticket.aiTriage:null;
  const govHref=gov?governedResourceHref(gov):null;

  return <div>
    <Card>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,marginBottom:12}}>
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:"flex",gap:7,alignItems:"center",flexWrap:"wrap",marginBottom:6}}>
            <span style={{fontSize:10,fontFamily:M,color:C.cy,letterSpacing:1.5,fontWeight:600}}>{ticket.id}</span>
            <Pill t={ticket.type} c={C.t2} g={C.s2}/>
            <Pill t={ticket.priority?.toUpperCase()} c={pc(ticket.priority)}/>
            <Pill t={gov?"VIA ONE LEGAL":ticket._source==="copilot"?"VIA COPILOT":"VIA FORM"} c={gov||ticket._source==="copilot"?C.em:C.tl}/>
            {ticket.triagedBy&&<Pill t={`TRIAGED → ${ticket.triagedAction?.toUpperCase()}`} c={C.gn}/>}
            {ticket.matterId&&<a href={`/matter/${ticket.matterId}`} style={{textDecoration:"none"}}><Pill t="↗ MATTER LINKED" c={C.cy}/></a>}
            {gov&&govHref&&<a href={govHref} style={{textDecoration:"none"}} title={`Open the ${gov.resourceType} this request created`}><Pill t={`↗ ${String(gov.resourceLabel||gov.resourceType||"RECORD").toUpperCase()}`.slice(0,42)} c={C.cy}/></a>}
          </div>
          <TicketDescription ticket={ticket}/>
        </div>
      </div>

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10,marginBottom:12}}>
        <div><div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.2,textTransform:"uppercase",fontWeight:600,marginBottom:2}}>Requester</div><div style={{fontSize:11,color:C.t1}}>{ticket.from}</div><div style={{fontSize:9.5,color:C.t3,fontFamily:M}}>{ticket.dept}</div></div>
        <div><div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.2,textTransform:"uppercase",fontWeight:600,marginBottom:2}}>Submitted</div><div style={{fontSize:11,color:C.t1,fontFamily:M}}>{ticket.age||"—"} ago</div><div style={{fontSize:9.5,color:C.t3,fontFamily:M}}>{ticket.submitted}</div></div>
        <div><div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.2,textTransform:"uppercase",fontWeight:600,marginBottom:2}}>SLA</div><div style={{fontSize:11,color:ticket.slaStatus==="Overdue"?C.rd:ticket.slaStatus==="At Risk"?C.am:C.gn,fontFamily:M,fontWeight:600}}>{ticket.slaStatus} · {ticket.sla}</div><Bar pct={ticket.slaPct||0} c={ticket.slaStatus==="Overdue"?C.rd:ticket.slaStatus==="At Risk"?C.am:C.gn} h={3}/></div>
      </div>

      {/* Triage + routing + stages. In Focus mode these collapse behind
          one accordion so the description leads (UX review U1). */}
      {(() => {
        const detail = <>
          {gov&&<div style={{padding:10,background:C.s1,borderRadius:4,borderLeft:`2px solid ${C.em}`,marginBottom:10}}>
                <div style={{fontSize:9,fontFamily:M,color:C.em,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:4}}>GOVERNED · ONE LEGAL</div>
                <div style={{fontSize:11,color:C.t1,lineHeight:1.5}}><span style={{color:C.t3}}>Action:</span> {gov.toolId}</div>
                <div style={{fontSize:11,color:C.t1,lineHeight:1.5}}><span style={{color:C.t3}}>Created:</span> {gov.resourceType}{gov.resourceLabel?` · ${gov.resourceLabel}`:""}</div>
                <div style={{fontSize:10,color:C.t3,fontFamily:M,marginTop:3}}>Human-approved in ONE Legal · PENDING→APPROVED AgentDecision · chain-sealed audit</div>
              </div>}
          {gov&&gov.deliverable&&<GovernedDeliverable deliverable={gov.deliverable}/>}
          {!gov&&ticket.aiTriage&&<div style={{padding:10,background:C.s1,borderRadius:4,borderLeft:`2px solid ${C.cy}`,marginBottom:10}}>
                <div style={{fontSize:9,fontFamily:M,color:C.cy,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:4}}>TRIAGE · {ticket.aiTriage.source?.toUpperCase()}</div>
                <div style={{fontSize:11,color:C.t1,lineHeight:1.5}}><span style={{color:C.t3}}>Category:</span> {ticket.aiTriage.category}</div>
                <div style={{fontSize:11,color:C.t1,lineHeight:1.5}}><span style={{color:C.t3}}>Risk:</span> {ticket.aiTriage.riskFlag}</div>
                <div style={{fontSize:11,color:C.t1,lineHeight:1.5}}><span style={{color:C.t3}}>Suggested:</span> {ticket.aiTriage.suggestedAssignee}</div>
                <div style={{fontSize:10,color:C.t3,fontFamily:M,marginTop:3}}>Confidence {ticket.aiTriage.confidence}% · {ticket.aiTriage.similarMatters} similar matters · {ticket.aiTriage.routingRule}</div>
              </div>}
          {ticket.firedRules?.summaries?.length>0&&<div style={{padding:10,background:C.s1,borderRadius:4,borderLeft:`2px solid ${C.am}`,marginBottom:10}}>
            <div style={{fontSize:9,fontFamily:M,color:C.am,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:4}}>⚡ ROUTED BY {ticket.firedRules.summaries.length} RULE{ticket.firedRules.summaries.length===1?"":"S"}</div>
            {ticket.firedRules.summaries.map(s=><div key={s.id} style={{fontSize:11,color:C.t1,lineHeight:1.6}}>
              <span style={{fontWeight:600}}>{s.name}</span>
              <span style={{color:C.t3,fontFamily:M,fontSize:10}}> — {(s.actions||[]).join(" · ")}</span>
            </div>)}
            <div style={{fontSize:9.5,color:C.t4,fontFamily:M,marginTop:3}}>Server-side · each firing is a chain-sealed audit row</div>
          </div>}
          {ticket.workflow&&<WorkflowSteps steps={ticket.workflow}/>}
        </>;
        return compact
          ? <details style={{marginBottom:10}}><summary style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1,textTransform:"uppercase",cursor:"pointer",padding:"2px 0"}}>▸ Triage · routing · stages</summary><div style={{marginTop:8}}>{detail}</div></details>
          : detail;
      })()}

      {/* Copilot conversation — collapsible */}
      {fromCopilot&&conv&&conv.length>0&&<div style={{marginTop:14,borderTop:`1px solid ${C.br}`,paddingTop:12}}>
        <div onClick={()=>setConvExpanded(!convExpanded)} style={{display:"flex",justifyContent:"space-between",alignItems:"center",cursor:"pointer",padding:"4px 0"}}>
          <div style={{fontSize:10,fontFamily:M,color:C.em,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,display:"flex",alignItems:"center",gap:6}}><Dot c={C.em}/>COPILOT TRANSCRIPT ({conv.length} messages)</div>
          <span style={{fontSize:11,color:C.t3,fontFamily:M}}>{convExpanded?"▾ collapse":"▸ expand"}</span>
        </div>
        {convExpanded&&<div style={{marginTop:10,maxHeight:360,overflowY:"auto",padding:8,background:C.s1,borderRadius:4}}>
          {conv.map((m,i)=><ChatBubble key={i} role={m.role} d={i*15} meta={m.fieldsExtracted?`+ extracted: ${Object.keys(m.fieldsExtracted).join(", ")}`:null}>{m.content}</ChatBubble>)}
        </div>}
      </div>}

      {/* AI: Summarize for me */}
      <TicketSummaryButton ticket={ticket}/>
    </Card>
  </div>;
}

// Similar matters panel
function SimilarMattersPanel({currentTicket,allTickets}){
  const matters=useMemo(()=>findSimilarMatters(currentTicket,allTickets,3),[currentTicket,allTickets]);
  return <Card>
    <SH icon="◊" title="Similar Resolved Matters" sub={matters.length?`Top ${matters.length} closest matches`:"No prior matches — fresh territory"} c={C.tl}/>
    {matters.length===0?<div style={{fontSize:11,color:C.t3,padding:"6px 0",fontStyle:"italic",fontFamily:F}}>No resolved matters match this closely. Agent reasoning + manual discretion apply.</div>:
     <div style={{display:"flex",flexDirection:"column",gap:7}}>
      {matters.map(m=><SimilarMatterCard key={m.id} m={m} onClick={()=>{}}/>)}
    </div>}
  </Card>;
}

// Capacity panel
function CapacityPanel({allTickets,attorney}){
  // Current user's open load: tickets assigned to them or in Cockpit queue
  const myLoad=allTickets.filter(t=>t.stage!=="complete"&&t.status!=="Completed"&&t.status!=="Auto-Completed"&&(t.assigned===attorney||t.assigned==="Cockpit Queue"||t.triagedBy===attorney)).length;
  const totalOpen=allTickets.filter(t=>t.stage!=="complete"&&t.status!=="Completed"&&t.status!=="Auto-Completed").length;
  const teamAvg=Math.round(totalOpen/5); // assume 5-attorney team
  return <Card>
    <SH icon="◇" title="Your Capacity" sub="vs team average" c={C.gn}/>
    <CapacityMeter current={myLoad} avg={teamAvg||4} cap={20} label="Open matters"/>
    <div style={{marginTop:10,padding:8,background:C.s1,borderRadius:3,fontSize:10,color:C.t3,lineHeight:1.5,fontFamily:M}}>
      <div style={{color:C.t2,fontWeight:600,marginBottom:2,letterSpacing:.5}}>Suggested assignee</div>
      <div style={{fontSize:10.5,color:C.t1,fontFamily:F}}>{attorney}</div>
    </div>
  </Card>;
}

// Shortcut cheatsheet overlay — shown when user presses ?
function ShortcutCheatsheet({onClose}){
  const groups=[
    {label:"Navigation",items:[
      {k:"j",sub:"/↓",desc:"Next ticket"},{k:"k",sub:"/↑",desc:"Previous ticket"},
      {k:"/",desc:"Focus search"},{k:"Esc",desc:"Close overlay / deselect"},
    ]},
    {label:"Triage Actions",items:[
      {k:"a",desc:"Approve recommendation · send"},
      {k:"e",desc:"Edit drafted response inline"},
      {k:"r",desc:"Reassign to a teammate"},
      {k:"x",desc:"Reject recommendation"},
      {k:"c",desc:"Manual close (no send)"},
      {k:"s",desc:"Snooze (re-surface later)"},
    ]},
    {label:"Bulk",items:[
      {k:"b",desc:"Toggle bulk mode"},
      {k:"Space",desc:"Select/deselect in bulk mode"},
      {k:"a",desc:"(in bulk) Approve all selected — confirmation first"},
    ]},
    {label:"Help",items:[
      {k:"?",desc:"Show/hide this cheatsheet"},
    ]},
  ];
  return <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(11,16,32,.88)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",animation:"fu .2s ease"}}>
    <div onClick={e=>e.stopPropagation()} style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.cy}`,borderRadius:8,padding:28,maxWidth:640,width:"90%",maxHeight:"82vh",overflowY:"auto"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:18}}>
        <div>
          <div style={{fontSize:10,fontFamily:M,color:C.cy,letterSpacing:2,textTransform:"uppercase",fontWeight:600,marginBottom:4}}>KEYBOARD SHORTCUTS</div>
          <div style={{fontSize:18,fontFamily:SR,color:C.t1}}>Triage at keyboard speed</div>
        </div>
        <div onClick={onClose} style={{fontSize:18,color:C.t3,cursor:"pointer",padding:"0 8px"}}>✕</div>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:18}}>
        {groups.map(g=><div key={g.label}>
          <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:6,borderBottom:`1px solid ${C.br}`,paddingBottom:4}}>{g.label}</div>
          {g.items.map((it,i)=><div key={i} style={{display:"flex",alignItems:"center",gap:10,padding:"5px 0"}}>
            <Kbd k={it.k} sub={it.sub}/>
            <span style={{fontSize:11,color:C.t2,lineHeight:1.4}}>{it.desc}</span>
          </div>)}
        </div>)}
      </div>
      <div style={{marginTop:18,padding:10,background:C.s1,borderLeft:`2px solid ${C.am}`,borderRadius:3,fontSize:10.5,color:C.t2,fontFamily:M,lineHeight:1.55}}>
        <span style={{color:C.am,fontWeight:600}}>Remember:</span> Every action is logged. Agents never auto-close. Your decision is final.
      </div>
    </div>
  </div>;
}

// Bulk confirmation card — shown when attorney presses 'a' in bulk mode
function BulkConfirmCard({selected,tickets,onConfirm,onCancel}){
  const selectedTickets=tickets.filter(t=>selected.includes(t.id));
  const[listExpanded,setListExpanded]=useState(false);
  const byAgent={};
  selectedTickets.forEach(t=>{
    const aid=t.agentRecommendation?.agentId||"no-agent";
    byAgent[aid]=(byAgent[aid]||0)+1;
  });
  return <div style={{position:"fixed",inset:0,background:"rgba(11,16,32,.9)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",animation:"fu .2s ease",padding:20}}>
    <Card style={{maxWidth:560,width:"100%",borderLeft:`4px solid ${C.am}`,background:C.cd}}>
      <div style={{fontSize:10,fontFamily:M,color:C.am,letterSpacing:2,textTransform:"uppercase",fontWeight:600,marginBottom:6}}>⚠ CONFIRM BULK APPROVAL</div>
      <div style={{fontSize:22,fontFamily:SR,color:C.t1,marginBottom:12}}>Approve <span style={{color:C.am}}>{selected.length}</span> recommendation{selected.length===1?"":"s"}?</div>
      <div style={{padding:12,background:C.amG,borderRadius:4,borderLeft:`2px solid ${C.am}`,fontSize:11.5,color:C.t2,lineHeight:1.55,marginBottom:14,fontFamily:F}}>
        You're about to bulk-send responses for all selected tickets. Each will be marked as approved by you, with the agent's drafted response sent to the requester. This action is logged.
      </div>
      <div style={{marginBottom:14}}>
        <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.2,textTransform:"uppercase",fontWeight:600,marginBottom:6}}>Breakdown by agent</div>
        {Object.entries(byAgent).map(([aid,count])=>{
          const agent=AGENTS_BY_ID[aid];
          return <div key={aid} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"4px 0",fontSize:11,color:C.t1}}>
            <span style={{display:"flex",alignItems:"center",gap:6}}>{agent?<AgentBadge agent={agent}/>:<span style={{color:C.t3,fontFamily:M,fontSize:10}}>No agent</span>}</span>
            <span style={{fontFamily:M,color:C.t2}}>{count}</span>
          </div>;
        })}
      </div>
      <div onClick={()=>setListExpanded(!listExpanded)} style={{cursor:"pointer",display:"flex",justifyContent:"space-between",padding:"6px 0",borderTop:`1px solid ${C.br}`,borderBottom:`1px solid ${C.br}`,marginBottom:10,fontSize:10,fontFamily:M,color:C.t3,letterSpacing:1,textTransform:"uppercase"}}>
        <span>List of tickets ({selectedTickets.length})</span>
        <span>{listExpanded?"▾ collapse":"▸ expand"}</span>
      </div>
      {listExpanded&&<div style={{maxHeight:200,overflowY:"auto",marginBottom:12}}>
        {selectedTickets.map(t=><div key={t.id} style={{padding:"5px 0",fontSize:10.5,color:C.t2,fontFamily:M,borderBottom:`1px solid ${C.br}33`}}>
          <span style={{color:C.cy}}>{t.id}</span> · {t.from} · <span style={{color:C.t3}}>{(t.desc||"").slice(0,60)}…</span>
        </div>)}
      </div>}
      <div style={{display:"flex",gap:8}}>
        <div onClick={onConfirm} style={{padding:"10px 18px",background:C.gn,color:C.bg,fontSize:10.5,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",fontWeight:700,flex:1,textAlign:"center"}}>✓ Approve All {selected.length}</div>
        <div onClick={onCancel} style={{padding:"10px 18px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10.5,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase"}}>Cancel · Esc</div>
      </div>
    </Card>
  </div>;
}

// Reassign picker — typed assignment (P1b). Lists the org's
// assignable legal-team users from /api/intake/assignees; picking one
// sets the `assignedToUserId` FK (the server fires the
// `intake.ticket.assigned` audit row on the transition). Replaces the
// demo-era window.prompt free-text team name.
function ReassignPicker({ticket,onPick,onCancel}){
  const[assignees,setAssignees]=useState(null);
  const[error,setError]=useState(null);
  useEffect(()=>{
    let mounted=true;
    fetch("/api/intake/assignees")
      .then(r=>{ if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d=>{ if(mounted) setAssignees(d.assignees||[]); })
      .catch(()=>{ if(mounted) setError("Couldn't load the team list. Check your connection and try again."); });
    return()=>{ mounted=false; };
  },[]);
  return <div onClick={onCancel} style={{position:"fixed",inset:0,background:"rgba(11,16,32,.9)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",animation:"fu .2s ease",padding:20}}>
    <div onClick={e=>e.stopPropagation()} style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.bl}`,borderRadius:8,padding:24,maxWidth:440,width:"100%",maxHeight:"78vh",overflowY:"auto"}}>
      <div style={{fontSize:10,fontFamily:M,color:C.bl,letterSpacing:2,textTransform:"uppercase",fontWeight:600,marginBottom:6}}>→ REASSIGN {ticket.id}</div>
      <div style={{fontSize:17,fontFamily:SR,color:C.t1,marginBottom:4}}>Hand this ticket to a teammate</div>
      <div style={{fontSize:10.5,color:C.t3,fontFamily:M,marginBottom:14}}>Currently: {ticket.assigned||"Unassigned"}</div>
      {error&&<div style={{padding:10,background:C.rdG,borderLeft:`2px solid ${C.rd}`,borderRadius:3,fontSize:11,color:C.t2,fontFamily:F,marginBottom:10}}>{error}</div>}
      {!error&&assignees===null&&<div style={{padding:"22px 0",textAlign:"center",color:C.t3,fontSize:11,fontFamily:M,letterSpacing:1}}>◎ Loading team…</div>}
      {assignees&&assignees.length===0&&<div style={{padding:"22px 0",textAlign:"center",color:C.t3,fontSize:11,fontFamily:M}}>No assignable users in this organization.</div>}
      {assignees&&assignees.map(u=>{
        const isCurrent=ticket.assignedToUserId===u.id;
        return <div key={u.id} onClick={()=>!isCurrent&&onPick(u)} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"9px 10px",border:`1px solid ${isCurrent?C.bl:C.br}`,background:isCurrent?C.bl+"14":"transparent",borderRadius:4,marginBottom:6,cursor:isCurrent?"default":"pointer",transition:"all .12s",opacity:isCurrent?.6:1}}
          onMouseEnter={e=>{if(!isCurrent)e.currentTarget.style.borderColor=C.bl}} onMouseLeave={e=>{if(!isCurrent)e.currentTarget.style.borderColor=C.br}}>
          <div>
            <div style={{fontSize:12,color:C.t1,fontWeight:500}}>{u.name}</div>
            <div style={{fontSize:9.5,color:C.t4,fontFamily:M}}>{u.email}</div>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:8}}>
            {isCurrent&&<span style={{fontSize:9,color:C.bl,fontFamily:M,letterSpacing:1,fontWeight:600}}>CURRENT</span>}
            {u.roleName&&<Pill t={u.roleName.replace("_"," ")} c={C.pp}/>}
          </div>
        </div>;
      })}
      <div onClick={onCancel} style={{marginTop:10,padding:"9px 14px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10,fontFamily:M,letterSpacing:1.5,cursor:"pointer",textTransform:"uppercase",textAlign:"center",borderRadius:3}}>Cancel · Esc</div>
    </div>
  </div>;
}

// ══════════════════════════════════════════════════
// CockpitTab — the main component
// ══════════════════════════════════════════════════
function CockpitTab({store,cockpit}){
  const stacked=useIsNarrow(1024); // W4-3 — tablet: panels stack
  // Session-resolved attribution (Phase 1a). cockpit.state.attorney
  // is null on a fresh load; we fall back to the Auth0-resolved
  // user. The server is still authoritative on persisted audit rows
  // (saveTicketsV8 overwrites triagedBy from the session) — this
  // value is for the Cockpit's header + optimistic display.
  const{user:sessionUser}=useCurrentUser();
  const attorney=cockpit.state.attorney||sessionUser?.name||"—";
  const allTickets=store.tickets;

  // Queue: awaiting-triage tickets first (newest first), then already-triaged below
  // Snoozed tickets are hidden by default (that's what snooze means)
  // but never invisible — the header chip shows the count and toggles
  // them back into the queue so a snoozed ticket is always reachable.
  const[showSnoozed,setShowSnoozed]=useState(false);
  const snoozedCount=useMemo(()=>allTickets.filter(t=>t.status==="Snoozed"&&t.stage!=="complete").length,[allTickets]);

  const queue=useMemo(()=>{
    const awaiting=allTickets.filter(t=>isAwaitingTriage(t)||(showSnoozed&&t.status==="Snoozed"&&t.stage!=="complete")).sort((a,b)=>b.submittedTs-a.submittedTs);
    const already=allTickets.filter(t=>t.triagedBy&&t.stage!=="complete"&&t.status!=="Snoozed").sort((a,b)=>(b.triagedAt||0)-(a.triagedAt||0));
    return [...awaiting,...already];
  },[allTickets,showSnoozed]);

  const[pos,setPos]=useState(0);
  const[editing,setEditing]=useState(false);
  const[draftEdit,setDraftEdit]=useState("");
  const[workspaceOpen,setWorkspaceOpen]=useState(false);
  const[showCheatsheet,setShowCheatsheet]=useState(false);
  // Program #7 — Focus mode (UX review U1+U2): collapse the secondary
  // panels to on-demand drill-ins so the request + the agent's
  // recommendation + the action bar dominate. Persisted so a reviewer's
  // preference sticks; defaults OFF so the demo looks unchanged until
  // toggled.
  const[compact,setCompact]=useState(()=>{try{return typeof window!=="undefined"&&window.localStorage.getItem("aegis:cockpit:focus")==="1";}catch{return false;}});
  const toggleCompact=useCallback(()=>setCompact(c=>{const n=!c;try{window.localStorage.setItem("aegis:cockpit:focus",n?"1":"0");}catch{/* ignore */}return n;}),[]);
  const[bulkMode,setBulkMode]=useState(false);
  const[selected,setSelected]=useState([]);
  const[showBulkConfirm,setShowBulkConfirm]=useState(false);
  const[showReassign,setShowReassign]=useState(false);
  const[showHandoff,setShowHandoff]=useState(false);
  const[showRfi,setShowRfi]=useState(false);
  const[search,setSearch]=useState("");
  const[showSearch,setShowSearch]=useState(false);
  const[toast,setToast]=useState(null);
  const searchRef=useRef(null);
  // PR-C — adaptive Cockpit. The running ladder's current step decides
  // what the Cockpit leads with (agent output / approval / deep work).
  // The instance is lifted from WorkflowLadderCard's onInstance so the
  // step panel + the act buttons share one source of truth.
  const[ladderInstance,setLadderInstance]=useState(null);
  const[ladderBusy,setLadderBusy]=useState(false);
  const[ladderSendBack,setLadderSendBack]=useState("");
  const[ladderRefresh,setLadderRefresh]=useState(0);
  // PR-C3 — live agent progress. When the ladder sits on an AGENT step whose
  // recommendation hasn't landed yet, the agent is running server-side (a
  // Claude pass). The Cockpit polls until it lands and shows an animated
  // "working" state + elapsed seconds, so the result surfaces on its own
  // instead of only on the next manual action.
  const[agentElapsed,setAgentElapsed]=useState(0);
  // PR-C2 — dispatch gate. A request is "dispatched" once it has
  // direction: a running ladder OR a named owner OR it's already been
  // worked. `laddered` is the set of ticket ids with an IN_PROGRESS
  // ladder (one bulk fetch, no N+1). The gate is OPT-IN (default off)
  // so the demo is unchanged until a reviewer turns it on; when on, the
  // working queue shows dispatched work only and undispatched requests
  // move behind a header chip.
  const[laddered,setLaddered]=useState(()=>new Set());
  // Default ON now the workflow library is seeded + existing tickets can
  // be backfilled: a request needs direction (ladder or owner) before it
  // enters the working queue. A reviewer can still turn it off (persists
  // "0"); only an explicit off disables it.
  const[enforceDispatch,setEnforceDispatch]=useState(()=>{try{return typeof window==="undefined"?true:window.localStorage.getItem("aegis:cockpit:gate")!=="0";}catch{return true;}});
  const[showUndispatched,setShowUndispatched]=useState(false);
  useEffect(()=>{
    let on=true;
    fetch("/api/workflows/running-entities?entityType=intake_ticket")
      .then(r=>r.ok?r.json():null)
      .then(d=>{ if(on&&d&&Array.isArray(d.entityIds)) setLaddered(new Set(d.entityIds)); })
      .catch(()=>{/* dispatch signal is best-effort — gate stays permissive */});
    return()=>{on=false;};
  },[ladderRefresh]);
  const isDispatched=useCallback((t)=>!!t&&(laddered.has(t.id)||!!t.assignedToUserId||!!t.triagedBy),[laddered]);
  const toggleEnforce=useCallback(()=>setEnforceDispatch(v=>{const n=!v;try{window.localStorage.setItem("aegis:cockpit:gate",n?"1":"0");}catch{/* ignore */}return n;}),[]);

  // Undispatched awaiting requests — no direction yet (no ladder, no
  // owner, not worked). Surfaced as a header count; hidden from the
  // working queue only when the gate is enforced.
  const undispatchedCount=useMemo(()=>queue.filter(t=>isAwaitingTriage(t)&&!isDispatched(t)).length,[queue,isDispatched]);

  // Filter by search + (when enforced) by dispatch state. Already-triaged
  // tickets always stay; only *awaiting* undispatched ones are gated.
  const visibleQueue=useMemo(()=>{
    let list=queue;
    if(enforceDispatch&&!showUndispatched) list=list.filter(t=>!isAwaitingTriage(t)||isDispatched(t));
    if(search.trim()){
      const q=search.toLowerCase();
      list=list.filter(t=>
        t.id.toLowerCase().includes(q)||
        (t.from||"").toLowerCase().includes(q)||
        (t.desc||"").toLowerCase().includes(q)||
        (t.type||"").toLowerCase().includes(q)||
        (t.aiTriage?.category||"").toLowerCase().includes(q));
    }
    return list;
  },[queue,search,enforceDispatch,showUndispatched,isDispatched]);

  // Keep pos in range as queue changes
  useEffect(()=>{
    if(pos>=visibleQueue.length) setPos(Math.max(0,visibleQueue.length-1));
  },[visibleQueue.length,pos]);

  const current=visibleQueue[pos];

  // Clear the lifted ladder instance when the focused ticket changes so
  // a stale step panel never flashes before WorkflowLadderCard reloads.
  useEffect(()=>{setLadderInstance(null);setLadderSendBack("");},[current?.id]);

  // The ladder's current step, and whether its agent is mid-pass: a running
  // ladder, sitting on an AGENT step, with no recommendation on the ticket yet.
  const curLadderStep=ladderInstance?.definition?.steps?.find(s=>s.stepOrder===ladderInstance.currentStepOrder)||null;
  const agentStepRunning=!!(ladderInstance&&ladderInstance.status==="IN_PROGRESS"&&curLadderStep?.kind==="AGENT"&&current&&!current.agentRecommendation);

  // Poll for the agent result while it's mid-pass (every 2s, capped ~45s).
  // store.refresh pulls the recommendation onto the ticket; the ladder-refresh
  // bump re-emits the instance so the step panel tracks the advance. The
  // effect tears down the moment the rec lands (agentStepRunning → false).
  useEffect(()=>{
    if(!agentStepRunning){setAgentElapsed(0);return;}
    let secs=0;
    const iv=setInterval(()=>{
      secs+=1;setAgentElapsed(secs);
      if(secs%2===0){store.refresh?.();setLadderRefresh(x=>x+1);}
      if(secs>=60)clearInterval(iv);// cap polling so a dead agent doesn't loop forever
    },1000);
    return()=>clearInterval(iv);
  },[agentStepRunning,current?.id]);// eslint-disable-line react-hooks/exhaustive-deps

  const showToast=useCallback((msg,tone="gn",durationMs=2400)=>{
    setToast({msg,tone});
    setTimeout(()=>setToast(null),durationMs);
  },[]);

  const next=useCallback(()=>setPos(p=>Math.min(p+1,visibleQueue.length-1)),[visibleQueue.length]);
  const prev=useCallback(()=>setPos(p=>Math.max(p-1,0)),[]);

  // Act on the running ladder's current step (approve / send back /
  // reject). Posts to the workflow act endpoint with the optimistic
  // version, then bumps a refresh key so WorkflowLadderCard reloads and
  // re-emits the fresh instance via onInstance.
  const actOnLadder=useCallback(async(action,extra={})=>{
    if(!ladderInstance) return;
    setLadderBusy(true);
    try{
      const resp=await fetch(`/api/workflows/instances/${ladderInstance.id}/act`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,expectedVersion:ladderInstance.version,...extra}),
      });
      const data=await resp.json().catch(()=>({}));
      if(!resp.ok){ showToast(data.error||`Ladder action failed (${resp.status})`,"rd"); }
      else {
        showToast(`Ladder · ${String(action).replace(/_/g," ")}`,"gn"); setLadderSendBack(""); setLadderRefresh(x=>x+1);
        // Advancing onto an AI step runs the agent server-side and writes its
        // recommendation onto the ticket — pull the store so the rec shows
        // without a manual reload.
        store.refresh?.();
      }
    }catch(e){ showToast(String(e.message||e),"rd"); }
    finally{ setLadderBusy(false); }
  },[ladderInstance,showToast]);

  const approve=useCallback(async()=>{
    if(editing||showReassign||!current||!current.agentRecommendation) return;
    const result=await store.recordTriageAction(current.id,"approved",{attorney,confidence:current.agentRecommendation.confidence});
    await cockpit.incrementTriaged();
    // P2b — if the approval spawned a Matter, the toast becomes the
    // "one brain" moment of the demo: a clickable link to the new
    // matter, not just "approved + sent". Falls back to the legacy
    // text when nothing spawned (Q&A-shaped intake types).
    const spawn=result?.spawnedMatters?.find(s=>s.ticketId===current.id);
    const spawnC=result?.spawnedContracts?.find(s=>s.ticketId===current.id);
    if(spawn||spawnC){
      const num=spawn?.matterNumber||"DRAFT";
      // Linger 6s so the user has time to click through to the new
      // matter / contract — the "one brain" moment of the demo.
      showToast(<>✓ {current.id} approved{spawn&&<> · <a href={`/matter/${spawn.matterId}`} style={{color:C.cy,textDecoration:"underline"}} onClick={e=>e.stopPropagation()}>Matter {num} created</a></>}{spawnC&&<> · <a href={`/?contract=${spawnC.contractId}`} style={{color:C.cy,textDecoration:"underline"}} onClick={e=>e.stopPropagation()}>{spawnC.reviewId?"AI redline ready — review & sign off →":"Draft created — open →"}</a></>}</>,"gn",6000);
    } else {
      showToast(`✓ ${current.id} approved + sent`,"gn");
    }
    setTimeout(next,200);
  },[current,editing,showReassign,attorney,store,cockpit,next,showToast]);

  const reject=useCallback(async()=>{
    if(editing||showReassign||!current) return;
    await store.recordTriageAction(current.id,"rejected",{attorney,confidence:current.agentRecommendation?.confidence,reason:"Attorney rejected recommendation"});
    await cockpit.incrementTriaged();
    showToast(`✕ ${current.id} rejected — queued for manual`,"rd");
    setTimeout(next,200);
  },[current,editing,showReassign,attorney,store,cockpit,next,showToast]);

  const manualClose=useCallback(async()=>{
    if(editing||showReassign||!current) return;
    await store.recordTriageAction(current.id,"manual-close",{attorney,reason:"Manual close — no agent draft sent"});
    await cockpit.incrementTriaged();
    showToast(`✓ ${current.id} manually closed`,"gn");
    setTimeout(next,200);
  },[current,editing,showReassign,attorney,store,cockpit,next,showToast]);

  const snooze=useCallback(async()=>{
    if(editing||showReassign||!current) return;
    await store.recordTriageAction(current.id,"snoozed",{attorney});
    showToast(`⏲ ${current.id} snoozed`,"am");
    setTimeout(next,200);
  },[current,editing,showReassign,attorney,store,next,showToast]);

  // Typed reassignment (P1b) — opens the assignee picker; the pick
  // writes the `assignedToUserId` FK and mirrors `assigned` to the
  // user's display name. Server-side, the FK transition fires the
  // `intake.ticket.assigned` audit row.
  const reassign=useCallback(()=>{
    if(editing||showReassign||!current) return;
    setShowReassign(true);
  },[current,editing,showReassign]);
  const pickAssignee=useCallback(async(user)=>{
    if(!current) return;
    await store.recordTriageAction(current.id,"reassigned",{attorney,patch:{assigned:user.name,assignedToUserId:user.id,status:"Reassigned"}});
    await cockpit.incrementTriaged();
    setShowReassign(false);
    showToast(`→ ${current.id} reassigned to ${user.name}`,"bl");
    setTimeout(next,200);
  },[current,attorney,store,cockpit,next,showToast]);

  const startEdit=useCallback(()=>{
    if(showReassign||!current?.agentRecommendation?.draftedResponse) return;
    setDraftEdit(current.agentRecommendation.draftedResponse);
    setEditing(true);
  },[current,showReassign]);
  const cancelEdit=useCallback(()=>{ setEditing(false); setDraftEdit(""); },[]);
  const saveEdit=useCallback(async()=>{
    if(!current) return;
    await store.updateTicket(current.id,{
      agentRecommendation:{...current.agentRecommendation,draftedResponse:draftEdit,edited:true,editedAt:Date.now(),editedBy:attorney},
    });
    const result=await store.recordTriageAction(current.id,"edited-approved",{attorney,confidence:current.agentRecommendation?.confidence});
    await cockpit.incrementTriaged();
    setEditing(false);setDraftEdit("");
    const spawn=result?.spawnedMatters?.find(s=>s.ticketId===current.id);
    const spawnC=result?.spawnedContracts?.find(s=>s.ticketId===current.id);
    if(spawn||spawnC){
      const num=spawn?.matterNumber||"DRAFT";
      showToast(<>✓ {current.id} edited{spawn&&<> · <a href={`/matter/${spawn.matterId}`} style={{color:C.cy,textDecoration:"underline"}} onClick={e=>e.stopPropagation()}>Matter {num} created</a></>}{spawnC&&<> · <a href="/?view=contracts" style={{color:C.cy,textDecoration:"underline"}} onClick={e=>e.stopPropagation()}>Contract created</a></>}</>,"gn",6000);
    } else {
      showToast(`✓ ${current.id} edited + sent`,"gn");
    }
    setTimeout(next,200);
  },[current,draftEdit,attorney,store,cockpit,next,showToast]);

  // Bulk mode
  const toggleBulk=useCallback(()=>{ setBulkMode(b=>!b); setSelected([]); },[]);
  const toggleSelected=useCallback((id)=>{
    setSelected(s=>s.includes(id)?s.filter(x=>x!==id):[...s,id]);
  },[]);
  const bulkApprove=useCallback(async()=>{
    if(selected.length===0) return;
    setShowBulkConfirm(true);
  },[selected]);
  const confirmBulkApprove=useCallback(async()=>{
    await store.bulkApprove(selected,attorney);
    // increment triaged counter per ticket
    for(let i=0;i<selected.length;i++) await cockpit.incrementTriaged();
    showToast(`✓ ${selected.length} tickets bulk-approved`,"gn");
    setShowBulkConfirm(false);setSelected([]);setBulkMode(false);
  },[selected,attorney,store,cockpit,showToast]);

  // Search
  const focusSearch=useCallback(()=>{
    setShowSearch(true);
    setTimeout(()=>searchRef.current?.focus(),30);
  },[]);

  // Keyboard handlers
  useKeyboardShortcuts({
    j:next,ArrowDown:next,
    k:prev,ArrowUp:prev,
    a:bulkMode?bulkApprove:approve,
    e:startEdit,
    r:reassign,
    x:reject,
    c:manualClose,
    s:snooze,
    b:toggleBulk,
    "?":()=>setShowCheatsheet(x=>!x),
    "/":focusSearch,
    Escape:()=>{
      if(showCheatsheet) setShowCheatsheet(false);
      else if(showReassign) setShowReassign(false);
      else if(showBulkConfirm) setShowBulkConfirm(false);
      else if(editing) cancelEdit();
      else if(bulkMode){ setBulkMode(false); setSelected([]); }
      else if(showSearch){ setShowSearch(false); setSearch(""); }
    },
    " ":bulkMode&&current?()=>toggleSelected(current.id):null,
  },!showHandoff&&!showRfi); // suspend shortcuts while the hand-off / RFI dialog is open

  const recAgent=current?.agentRecommendation?AGENTS_BY_ID[current.agentRecommendation.agentId]:null;

  return <div style={{position:"relative"}}>
    {showCheatsheet&&<ShortcutCheatsheet onClose={()=>setShowCheatsheet(false)}/>}
    {showReassign&&current&&<ReassignPicker ticket={current} onPick={pickAssignee} onCancel={()=>setShowReassign(false)}/>}
    {showHandoff&&current&&<HandoffDialog ticket={current} onClose={()=>setShowHandoff(false)} onDone={(msg,tone)=>showToast(msg,tone)}/>}
    {showRfi&&current&&<RfiComposeDialog ticket={current} onClose={()=>setShowRfi(false)} onDone={(msg,tone)=>showToast(msg,tone)}/>}
    {showBulkConfirm&&<BulkConfirmCard selected={selected} tickets={visibleQueue} onConfirm={confirmBulkApprove} onCancel={()=>setShowBulkConfirm(false)}/>}

    {/* Cockpit header — status bar */}
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,padding:"10px 14px",background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.cy}`,borderRadius:6,gap:10,flexWrap:"wrap"}}>
      <div style={{display:"flex",gap:14,alignItems:"center",flexWrap:"wrap"}}>
        <div>
          <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600}}>Queue</div>
          <div style={{fontSize:14,color:C.t1,fontFamily:SR}}>{visibleQueue.length>0?<><span style={{color:C.cy,fontFamily:M,fontWeight:600}}>{pos+1}</span> of {visibleQueue.length}</>:<span style={{color:C.t3}}>Empty</span>}</div>
        </div>
        <div style={{width:1,height:28,background:C.br}}/>
        <div>
          <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600}}>Triaged today</div>
          <div style={{fontSize:14,color:C.gn,fontFamily:SR,fontWeight:500}}>{cockpit.state.triagedToday}</div>
        </div>
        <div style={{width:1,height:28,background:C.br}}/>
        <div>
          <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600}}>Attorney</div>
          <div style={{fontSize:12,color:C.t1,fontFamily:M}}>{attorney}</div>
        </div>
        {snoozedCount>0&&<>
          <div style={{width:1,height:28,background:C.br}}/>
          <div onClick={()=>setShowSnoozed(s=>!s)} title={showSnoozed?"Hide snoozed tickets":"Show snoozed tickets in the queue"} style={{padding:"4px 9px",border:`1px solid ${showSnoozed?C.am:C.br}`,background:showSnoozed?C.am+"18":"transparent",borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:showSnoozed?C.am:C.t3,letterSpacing:.8,display:"flex",alignItems:"center",gap:5,transition:"all .12s"}}>
            ⏲ {snoozedCount} snoozed {showSnoozed?"· shown":""}
          </div>
        </>}
        {undispatchedCount>0&&<>
          <div style={{width:1,height:28,background:C.br}}/>
          <div onClick={()=>setShowUndispatched(s=>!s)} title={enforceDispatch?(showUndispatched?"Hide undispatched requests":"Show undispatched requests — they need a ladder or an owner"):"Requests without direction yet — assign a ladder or owner on the Inbox dispatch desk"} style={{padding:"4px 9px",border:`1px solid ${showUndispatched?C.am:C.am+"66"}`,background:showUndispatched?C.am+"18":C.amG,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:C.am,letterSpacing:.8,display:"flex",alignItems:"center",gap:5,transition:"all .12s"}}>
            ⚠ {undispatchedCount} need dispatch {enforceDispatch&&showUndispatched?"· shown":""}
          </div>
        </>}
      </div>
      <div style={{display:"flex",gap:7,alignItems:"center",flexWrap:"wrap"}}>
        {bulkMode&&<div style={{display:"flex",gap:7,alignItems:"center"}}>
          <Pill t={`BULK · ${selected.length} SELECTED`} c={C.am}/>
          {selected.length>0&&<div onClick={bulkApprove} style={{padding:"5px 10px",background:C.gn,color:C.bg,fontSize:9.5,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase",fontWeight:700}}>→ Approve {selected.length}</div>}
        </div>}
        {showSearch&&<input ref={searchRef} value={search} onChange={e=>setSearch(e.target.value)} placeholder="search id / requester / text" style={{...inputStyle,width:260,fontSize:10.5}}/>}
        <div onClick={toggleEnforce} title={enforceDispatch?"Dispatch gate ON — the queue shows dispatched work only (ladder running or owner assigned). Undispatched requests wait behind the ⚠ chip.":"Dispatch gate OFF — every request shows. Turn on to require direction (a ladder or an owner) before a request enters the working queue."} style={{padding:"4px 8px",border:`1px solid ${enforceDispatch?C.cy:C.br}`,background:enforceDispatch?C.cy+"18":"transparent",borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:enforceDispatch?C.cy:C.t3,letterSpacing:.5,display:"flex",alignItems:"center",gap:5}}>{enforceDispatch?"⊘ Gate on":"⊘ Gate"}</div>
        <div onClick={toggleCompact} title="Focus mode — collapse secondary panels so the request + recommendation lead" style={{padding:"4px 8px",border:`1px solid ${compact?C.pp:C.br}`,background:compact?C.pp+"18":"transparent",borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:compact?C.pp:C.t3,letterSpacing:.5,display:"flex",alignItems:"center",gap:5}}>{compact?"⊟ Focus on":"⊞ Focus"}</div>
        <div onClick={()=>setShowCheatsheet(true)} style={{padding:"4px 8px",border:`1px solid ${C.br}`,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:C.t3,letterSpacing:.5,display:"flex",alignItems:"center",gap:5}}>{bulkMode?<Kbd k="a"/>:<Kbd k="?"/>} {bulkMode?"bulk approve":"help"}</div>
      </div>
    </div>

    {/* Main view: ticket + right panels */}
    {current?<div style={{display:"grid",gridTemplateColumns:stacked?"1fr":"1.4fr 1fr",gap:14}}>
      <div>
        {bulkMode&&<div onClick={()=>toggleSelected(current.id)} style={{padding:"8px 12px",marginBottom:10,background:selected.includes(current.id)?C.gnG:C.s1,border:`1px solid ${selected.includes(current.id)?C.gn:C.br}`,borderRadius:4,cursor:"pointer",display:"flex",alignItems:"center",gap:10,fontSize:11,fontFamily:M,color:selected.includes(current.id)?C.gn:C.t2,letterSpacing:1,textTransform:"uppercase",fontWeight:600}}>
          <span style={{fontSize:14}}>{selected.includes(current.id)?"☑":"☐"}</span>
          <span>{selected.includes(current.id)?"selected for bulk":"press space to select"}</span>
        </div>}
        {!isDispatched(current)&&<div style={{display:"flex",alignItems:"flex-start",gap:9,padding:"10px 13px",marginBottom:12,borderRadius:6,background:C.amG,border:`1px solid ${C.am}55`,borderLeft:`3px solid ${C.am}`}}>
          <span style={{fontSize:14}}>⚠</span>
          <div style={{flex:1}}>
            <div style={{fontSize:10.5,fontFamily:M,letterSpacing:1,textTransform:"uppercase",fontWeight:700,color:C.am}}>Not dispatched yet</div>
            <div style={{fontSize:11,color:C.t2,marginTop:2,lineHeight:1.5}}>This request has no direction — start a governance ladder below, or assign an owner (⌨ <Kbd k="r"/> reassign). Until then it isn&apos;t part of anyone&apos;s working queue.</div>
          </div>
        </div>}
        <CockpitStepPanel ticket={current} instance={ladderInstance} busy={ladderBusy} sendBackTo={ladderSendBack} onSendBackToChange={setLadderSendBack} onAct={actOnLadder} agentElapsed={agentStepRunning?agentElapsed:0}/>
        <LitigationSummaryCard ticket={current}/>
        <WorkflowLadderCard ticket={current} hideActions refreshKey={ladderRefresh} onInstance={setLadderInstance}/>
        <TicketDetailPanel ticket={current} compact={compact}/>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:12}}>
        <AgentRecommendationPanel
          ticket={current}
          rec={current.agentRecommendation}
          agent={recAgent}
          agentRunning={agentStepRunning}
          agentElapsed={agentElapsed}
          editing={editing}
          draftEdit={draftEdit}
          onDraftEdit={setDraftEdit}
          onApprove={approve}
          onEdit={startEdit}
          onReject={reject}
          onEscalate={approve} /* escalate also records as triaged */
          onSaveEdit={saveEdit}
          onCancelEdit={cancelEdit}
          onOpenWorkspace={()=>setWorkspaceOpen(true)}
        />
        {workspaceOpen&&current?.agentRecommendation?.draftedResponse&&(
          <SignoffWorkspace ticket={current} store={store} onClose={()=>setWorkspaceOpen(false)} onSaved={()=>{}}/>
        )}
        {compact?(
          <details style={{background:C.s1,border:`1px solid ${C.br}`,borderRadius:4,padding:"8px 12px"}}>
            <summary style={{fontSize:10,fontFamily:M,color:C.t2,letterSpacing:1,textTransform:"uppercase",cursor:"pointer"}}>▸ More context — similar matters · work · parties · capacity</summary>
            <div style={{display:"flex",flexDirection:"column",gap:12,marginTop:10}}>
              <SimilarMattersPanel currentTicket={current} allTickets={allTickets}/>
              <PanelBoundary label="Work panel" compact><WorkPanel ticket={current}/></PanelBoundary>
              <PanelBoundary label="Parties panel" compact><PartiesPanel ticket={current}/></PanelBoundary>
              <CapacityPanel allTickets={allTickets} attorney={attorney}/>
            </div>
          </details>
        ):(<>
          <SimilarMattersPanel currentTicket={current} allTickets={allTickets}/>
          <PanelBoundary label="Work panel" compact><WorkPanel ticket={current}/></PanelBoundary>
          <PanelBoundary label="Parties panel" compact><PartiesPanel ticket={current}/></PanelBoundary>
          <CapacityPanel allTickets={allTickets} attorney={attorney}/>
        </>)}

        {/* Secondary actions */}
        <Card style={{background:C.s1}}>
          <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:8}}>Other Actions</div>
          <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
            <div onClick={reassign} style={{padding:"6px 10px",background:C.s2,border:`1px solid ${C.br}`,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:C.t2,letterSpacing:.8,display:"flex",alignItems:"center",gap:6}}><Kbd k="r"/> Reassign</div>
            <div onClick={()=>setShowHandoff(true)} title="Pass this ticket's baton — to a person, back to the agent, or to the queue" style={{padding:"6px 10px",background:C.s2,border:`1px solid ${C.br}`,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:C.t2,letterSpacing:.8,display:"flex",alignItems:"center",gap:6}}>⇄ Hand off</div>
            <div onClick={()=>setShowRfi(true)} title="Ask the requester for more information — they answer from My Requests and triage resumes" style={{padding:"6px 10px",background:C.s2,border:`1px solid ${C.br}`,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:C.t2,letterSpacing:.8,display:"flex",alignItems:"center",gap:6}}>⤷ Request info</div>
            <div onClick={manualClose} style={{padding:"6px 10px",background:C.s2,border:`1px solid ${C.br}`,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:C.t2,letterSpacing:.8,display:"flex",alignItems:"center",gap:6}}><Kbd k="c"/> Manual Close</div>
            <div onClick={snooze} style={{padding:"6px 10px",background:C.s2,border:`1px solid ${C.br}`,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:C.t2,letterSpacing:.8,display:"flex",alignItems:"center",gap:6}}><Kbd k="s"/> Snooze</div>
            <div onClick={toggleBulk} style={{padding:"6px 10px",background:bulkMode?C.am+"22":C.s2,border:`1px solid ${bulkMode?C.am:C.br}`,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:bulkMode?C.am:C.t2,letterSpacing:.8,display:"flex",alignItems:"center",gap:6,fontWeight:bulkMode?600:400}}><Kbd k="b" active={bulkMode}/> Bulk</div>
            <div onClick={focusSearch} style={{padding:"6px 10px",background:C.s2,border:`1px solid ${C.br}`,borderRadius:3,cursor:"pointer",fontSize:10,fontFamily:M,color:C.t2,letterSpacing:.8,display:"flex",alignItems:"center",gap:6}}><Kbd k="/"/> Search</div>
          </div>
        </Card>
      </div>
    </div>:<Card style={{background:enforceDispatch&&undispatchedCount>0?C.amG:C.gnG,borderLeft:`3px solid ${enforceDispatch&&undispatchedCount>0?C.am:C.gn}`,padding:32,textAlign:"center"}}>
      <div style={{fontSize:26,fontFamily:SR,color:C.t1,marginBottom:6}}>{search?"No matches":enforceDispatch&&undispatchedCount>0?"Nothing dispatched":"Queue empty"}</div>
      <div style={{fontSize:12,color:C.t2,lineHeight:1.55,fontFamily:F,marginBottom:8}}>{search?"Try a different search term.":enforceDispatch&&undispatchedCount>0?`${undispatchedCount} request${undispatchedCount===1?"":"s"} awaiting dispatch — assign a ladder or an owner on the Inbox to bring them into the working queue.`:"No tickets awaiting triage. Inbox zero."}</div>
      {enforceDispatch&&undispatchedCount>0&&<div onClick={()=>setShowUndispatched(true)} style={{display:"inline-block",padding:"6px 13px",border:`1px solid ${C.am}`,color:C.am,borderRadius:3,cursor:"pointer",fontSize:9.5,fontFamily:M,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:8}}>⚠ Show {undispatchedCount} undispatched</div>}
      <div style={{fontSize:10,color:C.t3,fontFamily:M,letterSpacing:.8}}>Triaged today: <span style={{color:C.gn,fontWeight:600}}>{cockpit.state.triagedToday}</span></div>
    </Card>}

    {/* Navigation hint bar — sticky bottom */}
    {current&&<div style={{marginTop:14,padding:"9px 14px",background:C.s1,borderRadius:4,border:`1px solid ${C.br}`,display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:10,fontSize:10,fontFamily:M,color:C.t3,letterSpacing:.5}}>
      <div style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
        <span style={{display:"flex",gap:5,alignItems:"center"}}><Kbd k="j"/><Kbd k="k"/> navigate</span>
        <span style={{display:"flex",gap:5,alignItems:"center"}}><Kbd k="a"/> approve</span>
        <span style={{display:"flex",gap:5,alignItems:"center"}}><Kbd k="e"/> edit</span>
        <span style={{display:"flex",gap:5,alignItems:"center"}}><Kbd k="x"/> reject</span>
        <span style={{display:"flex",gap:5,alignItems:"center"}}><Kbd k="b"/> bulk</span>
        <span style={{display:"flex",gap:5,alignItems:"center"}}><Kbd k="?"/> all shortcuts</span>
      </div>
      <div>keyboard-first · press <Kbd k="?"/> anytime</div>
    </div>}

    {/* Toast */}
    {toast&&<div style={{position:"fixed",bottom:28,right:28,padding:"12px 18px",background:C.cd,border:`1px solid ${C[toast.tone]}`,borderLeft:`3px solid ${C[toast.tone]}`,borderRadius:5,fontSize:11.5,color:C.t1,fontFamily:M,letterSpacing:.3,zIndex:90,animation:"fu .2s ease",boxShadow:`0 4px 20px rgba(0,0,0,.4)`}}>{toast.msg}</div>}
  </div>;
}


// ═════════════ s10_agent_settings.jsx ═════════════
// ══════════════════════════════════════════════════
// AGENT SETTINGS PANEL
// ══════════════════════════════════════════════════
// Modal that shows: per-agent on/off toggle, today's activity stats, audit log viewer.

function AgentSettingsPanel({onClose,settings,toggle,log}){
  const[tab,setTab]=useState("agents"); // "agents" | "log"

  // W3-2 — the session user's outbound email notification toggles.
  const[notifyPrefs,setNotifyPrefs]=useState(null);
  useEffect(()=>{
    let on=true;
    fetch("/api/intake/notification-prefs").then(r=>r.ok?r.json():null)
      .then(d=>{ if(on&&d?.prefs) setNotifyPrefs(d.prefs); }).catch(()=>{});
    return()=>{ on=false; };
  },[]);
  const toggleNotify=(k)=>{
    if(!notifyPrefs) return;
    const next={...notifyPrefs,[k]:!notifyPrefs[k]};
    setNotifyPrefs(next); // optimistic — the PUT is fire-and-forget
    fetch("/api/intake/notification-prefs",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({prefs:next})}).catch(()=>{});
  };

  // P2b — per-agent health metrics (produced / accept-rate / avg-conf /
  // degraded-rate, 7-day window) from /api/intake/agent-metrics. Keyed
  // by agentId for the per-card render. Best-effort: a fetch failure
  // just hides the metrics row, never breaks the panel.
  const[metricsById,setMetricsById]=useState(null);
  useEffect(()=>{
    let mounted=true;
    fetch("/api/intake/agent-metrics?days=7")
      .then(r=>r.ok?r.json():null)
      .then(d=>{ if(mounted&&d?.agents) setMetricsById(Object.fromEntries(d.agents.map(a=>[a.agentId,a]))); })
      .catch(()=>{});
    return()=>{ mounted=false; };
  },[]);

  // Derive today's stats from the agent log.
  //
  // Phase 1a unified the log surface: `loadAgentLogV8` now reads from
  // the canonical `AuditLog` table and emits entries shaped as
  // `{ type, ticketId, attorney, actorType, timestamp, ... }` where
  // `type` is the AuditLog action with the `intake.` prefix stripped
  // (e.g. `recommendation.approved`, `ticket.created`).
  //
  // Each AuditLog row carries `timestamp` (ms after Phase 1a). The
  // legacy client-side log used `ts`; we accept either for back-compat
  // with any pre-cutover data still in localStorage.
  const stats=useMemo(()=>{
    const todayStart=new Date();todayStart.setHours(0,0,0,0);
    const cutoff=todayStart.getTime();
    const ts=(e)=>e.timestamp ?? e.ts ?? 0;
    const todayLog=log.filter(e=>ts(e)>=cutoff);
    return {
      // A "recommendation" in the new world = a ticket creation event
      // (the agent runs as part of every classification path).
      recs:todayLog.filter(e=>e.type==="ticket.created").length,
      approved:todayLog.filter(e=>e.type==="recommendation.approved"||e.type==="recommendation.edited_approved").length,
      rejected:todayLog.filter(e=>e.type==="recommendation.rejected").length,
      // Bulk-approve audit rows have a `count` field in metadata.
      bulk:todayLog.filter(e=>e.type==="recommendation.bulk_approved").reduce((n,e)=>n+(e.count||0),0),
      errors:0, // agent errors aren't audit events; tracked via Sentry/logs
      autoClosed:0, // v8 rule: agents never auto-close
    };
  },[log]);

  return <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(11,16,32,.88)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",animation:"fu .2s ease",padding:20}}>
    <div onClick={e=>e.stopPropagation()} style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.pp}`,borderRadius:8,maxWidth:820,width:"100%",maxHeight:"88vh",display:"flex",flexDirection:"column"}}>
      {/* Header */}
      <div style={{padding:"18px 22px",borderBottom:`1px solid ${C.br}`,display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
        <div>
          <div style={{fontSize:10,fontFamily:M,color:C.pp,letterSpacing:2,textTransform:"uppercase",fontWeight:600,marginBottom:4}}>AGENT LAYER</div>
          <div style={{fontSize:20,fontFamily:SR,color:C.t1}}>Agent settings &amp; audit</div>
        </div>
        <div onClick={onClose} style={{fontSize:18,color:C.t3,cursor:"pointer",padding:"0 8px"}}>✕</div>
      </div>

      {/* Tabs */}
      <div style={{display:"flex",borderBottom:`1px solid ${C.br}`,padding:"0 22px"}}>
        {[["agents","Agents"],["log","Audit Log"]].map(([id,label])=>{
          const active=tab===id;
          return <div key={id} onClick={()=>setTab(id)} style={{padding:"10px 14px",fontSize:10,fontFamily:M,letterSpacing:1.5,textTransform:"uppercase",cursor:"pointer",color:active?C.pp:C.t3,borderBottom:`2px solid ${active?C.pp:"transparent"}`,fontWeight:600,marginBottom:-1}}>{label}</div>;
        })}
      </div>

      {/* Body */}
      <div style={{padding:"18px 22px",overflowY:"auto",flex:1}}>
        {tab==="agents"?<>
          {/* Today's activity */}
          <div style={{marginBottom:18}}>
            <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:8}}>Today's activity</div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10}}>
              {[
                {l:"Recommendations",v:stats.recs,c:C.pp},
                {l:"Approved",v:stats.approved+stats.bulk,c:C.gn},
                {l:"Rejected",v:stats.rejected,c:C.rd},
                {l:"Auto-Closed",v:stats.autoClosed,c:C.t3,note:"by design"},
              ].map((s,i)=><div key={i} style={{padding:10,background:C.s1,borderRadius:4,borderLeft:`2px solid ${s.c}`}}>
                <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.2,textTransform:"uppercase",fontWeight:600,marginBottom:3}}>{s.l}</div>
                <div style={{fontSize:24,fontFamily:SR,color:s.c,fontWeight:400,lineHeight:1}}>{s.v}</div>
                {s.note&&<div style={{fontSize:8.5,color:C.t4,fontFamily:M,marginTop:2,fontStyle:"italic"}}>{s.note}</div>}
              </div>)}
            </div>
            {stats.errors>0&&<div style={{marginTop:8,padding:8,background:C.rdG,borderLeft:`2px solid ${C.rd}`,fontSize:10.5,color:C.t2,fontFamily:M}}>⚠ {stats.errors} agent error{stats.errors===1?"":"s"} today — check audit log.</div>}
          </div>

          {/* Agent toggles */}
          <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:10}}>Agents</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
            {ALL_AGENTS.map(agent=>{
              const enabled=settings[agent.id]?.enabled!==false;
              return <div key={agent.id} style={{padding:12,background:C.s1,border:`1px solid ${C.br}`,borderLeft:`2px solid ${enabled?C.gn:C.t4}`,borderRadius:4}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8,marginBottom:6}}>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:3,flexWrap:"wrap"}}>
                      <span style={{fontSize:14,color:C.pp}}>{agent.icon}</span>
                      <div style={{fontSize:12,color:C.t1,fontWeight:600,fontFamily:F}}>{agent.name}</div>
                      {agent.productionReady===false&&<span title={`Preview — pending ${agent.requiresBackend||"real backend"}. Visible because demo mode is on.`} style={{fontSize:8,fontFamily:M,letterSpacing:1,textTransform:"uppercase",fontWeight:700,color:C.am,background:C.amG,border:`1px solid ${C.am}`,borderRadius:2,padding:"1px 5px"}}>Preview</span>}
                    </div>
                    <div style={{fontSize:10,color:C.t3,lineHeight:1.4,fontFamily:F}}>{agent.description}</div>
                    {agent.productionReady===false&&<div style={{fontSize:9,color:C.am,fontFamily:M,marginTop:3,lineHeight:1.4}}>⚠ Demo-only — produces placeholder output until {agent.requiresBackend||"backend"} ships.</div>}
                  </div>
                  <div onClick={()=>toggle(agent.id)} style={{width:36,height:20,background:enabled?C.gn:C.br,borderRadius:10,position:"relative",cursor:"pointer",transition:"background .15s",flexShrink:0}}>
                    <div style={{width:16,height:16,background:enabled?C.bg:C.t3,borderRadius:"50%",position:"absolute",top:2,left:enabled?18:2,transition:"left .15s"}}/>
                  </div>
                </div>
                <div style={{fontSize:9,fontFamily:M,color:enabled?C.gn:C.t4,letterSpacing:1,textTransform:"uppercase",fontWeight:600,marginTop:6}}>{enabled?"● ENABLED":"○ DISABLED"}</div>
                {/* P2b — per-agent health (7-day window) */}
                {(()=>{ const m=metricsById?.[agent.id]; if(!m) return null;
                  const pct=v=>v==null?"—":`${Math.round(v*100)}%`;
                  const degradedBad=m.degradedRate!=null&&m.degradedRate>=0.2;
                  return <div style={{marginTop:8,paddingTop:8,borderTop:`1px solid ${C.br}`,display:"flex",flexWrap:"wrap",gap:"4px 12px"}}>
                    <span style={{fontSize:9.5,fontFamily:M,color:C.t2}} title="Recommendations produced (7d)"><span style={{color:C.t4}}>made</span> {m.produced}</span>
                    <span style={{fontSize:9.5,fontFamily:M,color:C.t2}} title="Attorney accept rate"><span style={{color:C.t4}}>accept</span> <span style={{color:m.acceptRate!=null&&m.acceptRate<0.5?C.am:C.gn}}>{pct(m.acceptRate)}</span></span>
                    <span style={{fontSize:9.5,fontFamily:M,color:C.t2}} title="Average confidence"><span style={{color:C.t4}}>conf</span> {pct(m.avgConfidence)}</span>
                    <span style={{fontSize:9.5,fontFamily:M,color:C.t2}} title="Degraded (Claude-unavailable) rate"><span style={{color:C.t4}}>degraded</span> <span style={{color:degradedBad?C.rd:C.t2}}>{pct(m.degradedRate)}</span></span>
                  </div>;
                })()}
              </div>;
            })}
          </div>

          {/* W3-2 — outbound email notification toggles (per user) */}
          {notifyPrefs&&<div style={{marginTop:18}}>
            <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:10}}>🔔 Email notifications (yours)</div>
            {[
              {k:"enabled",l:"Email notifications",d:"Master switch — off silences everything below."},
              {k:"assignment",l:"Assigned to me",d:"A ticket lands on your plate (routing or reassignment)."},
              {k:"stage",l:"My request moved forward",d:"A request you filed advanced a stage."},
              {k:"breach",l:"SLA breach on my ticket",d:"A ticket assigned to you blew its SLA window."},
              {k:"closure",l:"My request resolved",d:"A request you filed was closed."},
            ].map(row=>{
              const on=!!notifyPrefs[row.k];
              const dimmed=row.k!=="enabled"&&!notifyPrefs.enabled;
              return <div key={row.k} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 12px",background:C.s1,border:`1px solid ${C.br}`,borderRadius:4,marginBottom:5,opacity:dimmed?.45:1}}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:11.5,color:C.t1,fontWeight:row.k==="enabled"?600:400}}>{row.l}</div>
                  <div style={{fontSize:9.5,color:C.t3,fontFamily:M,marginTop:1}}>{row.d}</div>
                </div>
                <div onClick={()=>dimmed?null:toggleNotify(row.k)} style={{width:36,height:20,background:on&&!dimmed?C.gn:C.br,borderRadius:10,position:"relative",cursor:dimmed?"not-allowed":"pointer",transition:"background .15s",flexShrink:0}}>
                  <div style={{width:16,height:16,background:on&&!dimmed?C.bg:C.t3,borderRadius:"50%",position:"absolute",top:2,left:on?18:2,transition:"left .15s"}}/>
                </div>
              </div>;
            })}
            <div style={{fontSize:9.5,color:C.t4,fontFamily:M,lineHeight:1.5}}>Delivery uses the org's intake mailbox (Admin → Mailboxes). Without one configured, notifications are recorded on the audit ledger but not emailed.</div>
          </div>}

          <div style={{marginTop:16,padding:11,background:C.amG,borderLeft:`2px solid ${C.am}`,borderRadius:3,fontSize:10.5,color:C.t2,lineHeight:1.6,fontFamily:M}}>
            <span style={{color:C.am,fontWeight:600,letterSpacing:.5}}>SAFETY RULE:</span> Agents <span style={{color:C.am,fontWeight:600}}>never auto-close tickets</span>. They produce recommendations. Every close is attorney-initiated, logged, and reversible.
          </div>
        </>:<>
          {/* Audit log viewer */}
          <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:10}}>Recent activity ({log.length} total)</div>
          {log.length===0?<div style={{fontSize:11,color:C.t3,fontStyle:"italic",padding:"20px 0",textAlign:"center"}}>No agent activity yet.</div>:<div style={{display:"flex",flexDirection:"column",gap:4,maxHeight:420,overflowY:"auto"}}>
            {log.slice(0,50).map((e,i)=><LogRow key={i} e={e}/>)}
          </div>}
        </>}
      </div>
    </div>
  </div>;
}

function LogRow({e}){
  const when=new Date(e.ts);
  const whenStr=when.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:"2-digit"});
  const types={
    "recommendation-generated":{icon:"◉",c:C.pp,label:"Agent generated recommendation"},
    "attorney-approved":{icon:"✓",c:C.gn,label:"Attorney approved"},
    "attorney-edited-approved":{icon:"✎",c:C.cy,label:"Attorney edited + approved"},
    "attorney-rejected":{icon:"✕",c:C.rd,label:"Attorney rejected"},
    "attorney-reassigned":{icon:"→",c:C.bl,label:"Attorney reassigned"},
    "attorney-manual-close":{icon:"✓",c:C.gn,label:"Attorney manual-closed"},
    "attorney-snoozed":{icon:"⏲",c:C.am,label:"Attorney snoozed"},
    "attorney-bulk-approve":{icon:"✓✓",c:C.gn,label:`Bulk-approved (${e.count||0})`},
    "no-agent-match":{icon:"◌",c:C.t3,label:"No agent matched"},
    "agent-error":{icon:"⚠",c:C.rd,label:"Agent error"},
  };
  const style=types[e.type]||{icon:"·",c:C.t3,label:e.type};
  return <div style={{display:"flex",alignItems:"flex-start",gap:10,padding:"7px 9px",background:C.s1,borderRadius:3,fontSize:10.5,fontFamily:M,color:C.t2,borderLeft:`2px solid ${style.c}`}}>
    <span style={{fontSize:11,color:style.c,fontFamily:M,width:18,textAlign:"center",flexShrink:0}}>{style.icon}</span>
    <div style={{flex:1,minWidth:0}}>
      <div style={{color:C.t1}}>{style.label}{e.ticketId?<> · <span style={{color:C.cy}}>{e.ticketId}</span></>:null}{e.ticketIds?<> · {e.ticketIds.length} tickets</>:null}{e.agentId?<> · <span style={{color:C.pp}}>{AGENTS_BY_ID[e.agentId]?.shortName||e.agentId}</span></>:null}</div>
      {(e.confidence!=null||e.reason||e.error)&&<div style={{fontSize:9.5,color:C.t3,marginTop:2}}>{e.confidence!=null&&<>conf {Math.round(e.confidence*100)}% · </>}{e.attorney&&<>by {e.attorney} · </>}{e.reason&&<>{e.reason}</>}{e.error&&<span style={{color:C.rd}}>{e.error}</span>}</div>}
    </div>
    <span style={{color:C.t4,fontSize:9.5,flexShrink:0}}>{whenStr}</span>
  </div>;
}



// ══════════════════════════════════════════════════
// v7.2 Preserved Sub-tabs: Inbox + Detail
// (Operate on v8 store — agent fields render gracefully when present)
// ══════════════════════════════════════════════════
const INBOX_PAGE_SIZE=60;
function InboxTab({store,sel,setSel}){
  const phone=useIsNarrow(640); // W4-3 — stat tiles reflow; table scrolls sideways
  const[flt,setFlt]=useState("all");
  // W4-2 — windowed list render: rows mount in pages of 60 so a
  // many-hundreds inbox stays instant. Filters reset the window.
  const[visibleCount,setVisibleCount]=useState(INBOX_PAGE_SIZE);
  // "My Queue" (P1b) — tickets whose typed assignee FK is the
  // session user. The FK is set by the Cockpit's reassign picker and
  // the seed; free-text `assigned` doesn't count (it's display-only
  // during the migration).
  const{user:sessionUser}=useCurrentUser();
  const myUserId=sessionUser?.id||null;
  const tickets=store.tickets;
  const req=sel!==null?tickets.find(t=>t.id===sel):null;

  const FILTER_PREDICATES={
    all:()=>true,
    mine:r=>!!myUserId&&r.assignedToUserId===myUserId,
    overdue:r=>r.slaStatus==="Overdue",
    risk:r=>r.slaStatus==="At Risk",
    review:r=>r.stage==="review",
    auto:r=>r.status==="Auto-Completed",
    new:r=>!r.seeded,
  };
  const filters=[
    {id:"all",l:"All",n:tickets.length,c:C.bl},
    {id:"mine",l:"My Queue",n:tickets.filter(FILTER_PREDICATES.mine).length,c:C.cy},
    {id:"overdue",l:"SLA Breached",n:tickets.filter(FILTER_PREDICATES.overdue).length,c:C.rd},
    {id:"risk",l:"At Risk",n:tickets.filter(FILTER_PREDICATES.risk).length,c:C.am},
    {id:"review",l:"In Review",n:tickets.filter(FILTER_PREDICATES.review).length,c:C.tl},
    {id:"auto",l:"Auto-Completed",n:tickets.filter(FILTER_PREDICATES.auto).length,c:C.gn},
    {id:"new",l:"New (You)",n:tickets.filter(FILTER_PREDICATES.new).length,c:C.pp},
  ];
  const filtered=tickets.filter(FILTER_PREDICATES[flt]||FILTER_PREDICATES.all);
  const visible=filtered.slice(0,visibleCount);

  if(req) return <IntakeDetail req={req} store={store} onBack={()=>setSel(null)}/>;

  return <div>
    <div style={{display:"grid",gridTemplateColumns:phone?"repeat(2,1fr)":"repeat(5,1fr)",gap:10,marginBottom:14}}>
      {[{l:"Today's Requests",v:tickets.length,c:C.bl},
        {l:"Auto-Resolved",v:tickets.filter(r=>r.status==="Auto-Completed").length,c:C.gn,sub:tickets.length?Math.round(tickets.filter(r=>r.status==="Auto-Completed").length/tickets.length*100)+"% deflection":"—"},
        {l:"In Flight",v:tickets.filter(r=>r.stage==="review"||r.stage==="assigned").length,c:C.tl},
        {l:"SLA Breached",v:tickets.filter(r=>r.slaStatus==="Overdue").length,c:C.rd,sub:"Auto-escalated"},
        {l:"Avg Response",v:"3.2h",c:C.am,sub:"↓ 18% MoM"}].map((s,i)=>
        <div key={i} style={{padding:14,background:C.cd,border:`1px solid ${C.br}`,animation:`fu .25s ease ${i*40}ms both`}}>
          <div style={{fontSize:10,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",marginBottom:4}}>{s.l}</div>
          <div style={{fontSize:28,fontFamily:SR,fontWeight:400,color:s.c,lineHeight:1}}>{s.v}</div>
          {s.sub&&<div style={{fontSize:9.5,color:C.t4,marginTop:3,fontFamily:M}}>{s.sub}</div>}
        </div>)}
    </div>

    <div style={{display:"flex",gap:6,marginBottom:12,flexWrap:"wrap"}}>
      {filters.map(f=>{
        const active=flt===f.id;
        return <div key={f.id} {...pressable(()=>{setFlt(f.id);setVisibleCount(INBOX_PAGE_SIZE);},`Filter: ${f.l}`)} aria-pressed={active} style={{padding:"5px 11px",border:`1px solid ${active?f.c:C.br}`,background:active?f.c+"18":"transparent",cursor:"pointer",transition:"all .15s",fontFamily:M,fontSize:10,letterSpacing:1,textTransform:"uppercase",color:active?f.c:C.t2}}>{f.l} <span style={{color:C.t3,marginLeft:4}}>{f.n}</span></div>;
      })}
    </div>

    <Card>
      {/* W4-3 — the table keeps its columns and scrolls sideways inside
          its own container on narrow screens (never squishes). */}
      <div style={{overflowX:"auto"}}><div style={{minWidth:860}}>
      <div style={{display:"grid",gridTemplateColumns:"75px 115px 95px 1fr 70px 130px 85px 95px",padding:"8px 10px",fontSize:9,fontWeight:600,color:C.t3,letterSpacing:1.2,textTransform:"uppercase",fontFamily:M,borderBottom:`1px solid ${C.br}`}}>
        <span>ID</span><span>Requester</span><span>Type</span><span>Description</span><span>Priority</span><span>SLA</span><span>Status</span><span>Assignee</span>
      </div>
      {filtered.length===0?<div style={{padding:"40px 10px",textAlign:"center",color:C.t4,fontSize:11,fontFamily:M}}>No tickets match this filter.</div>:visible.map((r,i)=><div key={r.id} {...pressable(()=>setSel(r.id),`Open ticket ${r.id}: ${r.type}, ${r.priority} priority, ${r.slaStatus}`)} style={{display:"grid",gridTemplateColumns:"75px 115px 95px 1fr 70px 130px 85px 95px",padding:"10px 10px",borderBottom:`1px solid ${C.br}22`,cursor:"pointer",animation:`fu .25s ease ${Math.min(i*25,500)}ms both`,fontSize:11,alignItems:"center",background:r.slaStatus==="Overdue"?C.rdG:r.slaStatus==="At Risk"?C.amG:"transparent",transition:"background .12s"}} onMouseEnter={e=>e.currentTarget.style.background=C.cdH} onMouseLeave={e=>e.currentTarget.style.background=r.slaStatus==="Overdue"?C.rdG:r.slaStatus==="At Risk"?C.amG:"transparent"}>
        <span style={{fontFamily:M,color:r.seeded?C.cy:C.pp,fontWeight:600,fontSize:10}}>{r.id}</span>
        <div><div style={{color:C.t1,fontWeight:500,fontSize:11}}>{r.from}</div><div style={{color:C.t4,fontSize:9}}>{r.dept}</div></div>
        <Pill t={r.type} c={C.pp}/>
        <span style={{color:C.t2,fontSize:10.5,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.desc.substring(0,70)}{r.desc.length>70?"…":""}</span>
        <Pill t={r.priority} c={pc(r.priority)}/>
        <div><div style={{display:"flex",alignItems:"center",gap:6}}><span style={{fontSize:10,color:r.slaStatus==="Overdue"?C.rd:r.slaStatus==="At Risk"?C.am:C.gn,fontWeight:600,fontFamily:M,minWidth:40}}>{r.age}</span><div style={{flex:1,height:3,background:C.br,borderRadius:2,overflow:"hidden"}}><div style={{width:`${Math.min(r.slaPct,100)}%`,height:"100%",background:r.slaPct>100?C.rd:r.slaPct>70?C.am:C.gn}}/></div></div><div style={{fontSize:8.5,color:C.t4,marginTop:2,fontFamily:M}}>of {r.sla}</div></div>
        <Pill t={r.status} c={r.status==="Auto-Completed"?C.gn:r.status.includes("Escalated")?C.rd:r.status==="Triage"?C.am:C.tl}/>
        <span style={{fontSize:9.5,color:C.t3}}>{r.assigned}</span>
      </div>)}
      {filtered.length>visibleCount&&<div {...pressable(()=>setVisibleCount(c=>c+INBOX_PAGE_SIZE),"Show more tickets")} style={{padding:"12px 10px",textAlign:"center",cursor:"pointer",fontSize:10,fontFamily:M,letterSpacing:1.2,color:C.cy,textTransform:"uppercase",borderTop:`1px solid ${C.br}`}} onMouseEnter={e=>e.currentTarget.style.background=C.cdH} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>▾ Show more · {filtered.length-visibleCount} remaining</div>}
      </div></div>
    </Card>
  </div>;
}

// ── Detail view (with working quick-actions) ─────────
// IntakeDetail — the DISPATCH desk.
//
// One job at this stage: give the request direction. A request cannot
// move to the Cockpit until it has *either* a governance ladder running
// on it *or* a named owner. Until then it sits here "awaiting dispatch".
// The actual work (AI triage output, agent deliverables, approvals) all
// happens in the Cockpit — so this screen deliberately drops the AI
// Triage card, the hardcoded workflow stepper, and the Quick Actions
// grid that used to live here. What stays: the request header, the
// ladder + assignment controls (the dispatch decision), and the audit
// trail (timeline + SLA custody).
// ── Deliverable block (request detail) ──────────────────────────────
// Once a ladder's sign-offs are done, opening the request surfaces the
// finished document right here — a preview plus client-ready and full
// (annotated) Word downloads. Mirrors the Cockpit download affordance so
// the deliverable is reachable from the request view, not only mid-triage.
function DeliverableBlock({req}){
  const rec=req.agentRecommendation;
  const draft=(rec&&rec.draftedResponse||"").trim();
  if(!draft) return null;
  const signedOff=req.status==="Completed"||req.status==="Auto-Completed";
  const edited=!!(rec&&rec.edited);
  const preview=draft.length>1600?draft.slice(0,1600)+"…":draft;
  const title=draft.split(/\r?\n/).map(s=>s.trim()).find(Boolean)||req.type;
  const base=`/api/intake/tickets/${encodeURIComponent(req.id)}/deliverable`;
  const linkStyle=(primary)=>({padding:"8px 14px",border:`1px solid ${primary?C.tl:C.br}`,color:primary?C.tl:C.t2,background:primary?C.tl+"14":"transparent",borderRadius:3,fontSize:10,fontFamily:M,letterSpacing:1.2,textTransform:"uppercase",fontWeight:700,textDecoration:"none",display:"inline-flex",alignItems:"center",gap:6,whiteSpace:"nowrap"});
  return <div style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${signedOff?C.gn:C.tl}`,padding:16,marginBottom:14}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap",marginBottom:10}}>
      <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
        <span style={{fontSize:11,fontWeight:600,color:signedOff?C.gn:C.tl,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>📄 Deliverable</span>
        <Pill t={signedOff?"✓ SIGNED OFF · READY TO SHARE":"DRAFT · PENDING SIGN-OFF"} c={signedOff?C.gn:C.am}/>
        {edited&&<Pill t="EDITED AT SIGN-OFF" c={C.pp}/>}
      </div>
      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
        <a href={`${base}?variant=client`} target="_blank" rel="noopener noreferrer" style={linkStyle(true)}>⬇ Client-ready .docx</a>
        <a href={base} target="_blank" rel="noopener noreferrer" style={linkStyle(false)}>⬇ Full (annotated)</a>
      </div>
    </div>
    <div style={{fontSize:11,color:C.t3,fontFamily:M,marginBottom:8}}>
      {signedOff
        ?"All ladder sign-offs complete. The client-ready file contains only the finished instrument — no internal AI reasoning, concerns, or DRAFT banner."
        :"This is the current draft. The client-ready file strips internal sections; sign-off and edits happen in the Triage Cockpit (✎ Edit & sign off)."}
    </div>
    <div style={{maxHeight:260,overflow:"auto",background:C.s1,border:`1px solid ${C.br}`,borderRadius:4,padding:"12px 16px"}}>
      <div style={{fontFamily:SR,fontSize:12.5,lineHeight:1.65,color:C.t1,whiteSpace:"pre-wrap"}}>{preview}</div>
    </div>
    <div style={{fontSize:9.5,color:C.t4,fontFamily:M,marginTop:6}}>Preview of “{title.slice(0,70)}{title.length>70?"…":""}” · downloads render the full document</div>
  </div>;
}

function IntakeDetail({req,store,onBack}){
  const toast=useToast();
  const[showAssign,setShowAssign]=useState(false);
  const[ladderRunning,setLadderRunning]=useState(false);

  const hasOwner=!!req.assignedToUserId;
  const dispatched=hasOwner||ladderRunning;

  const pickAssignee=async(user)=>{
    try{
      await store.recordTriageAction(req.id,"reassigned",{patch:{assigned:user.name,assignedToUserId:user.id,status:"Assigned"}});
      setShowAssign(false);
      if(toast.success) toast.success(`Assigned ${req.id} to ${user.name}`);
    }catch(e){ toast.error(String(e.message||e)); }
  };

  return <div>
    {showAssign&&<ReassignPicker ticket={req} onPick={pickAssignee} onCancel={()=>setShowAssign(false)}/>}
    <div {...pressable(onBack,"Back to inbox")} style={{display:"inline-flex",alignItems:"center",gap:4,cursor:"pointer",fontSize:11,color:C.cy,marginBottom:12,padding:"3px 6px",fontFamily:M,letterSpacing:1}} onMouseEnter={e=>e.currentTarget.style.background=C.cy+"18"} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>← Back to Inbox</div>

    <div style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${pc(req.priority)}`,padding:18,marginBottom:14}}>
      <div style={{display:"flex",justifyContent:"space-between",gap:20}}>
        <div style={{flex:1}}>
          <div style={{display:"flex",gap:6,marginBottom:8,flexWrap:"wrap"}}>
            <span style={{fontFamily:M,fontSize:11,color:C.cy,fontWeight:600,letterSpacing:.5}}>{req.id}</span>
            <Pill t={req.priority} c={pc(req.priority)}/>
            <Pill t={req.type} c={C.pp}/>
            <Pill t={req.status} c={req.status==="Auto-Completed"||req.status==="Completed"?C.gn:req.status.includes("Escalated")?C.rd:C.tl}/>
            {req.handoffHolder&&<Pill t={req.handoffHolder==="agent"?"🤖 WITH AGENT":req.handoffHolder==="human"?"HELD · HUMAN":"IN QUEUE"} c={req.handoffHolder==="agent"?C.pp:req.handoffHolder==="human"?C.cy:C.t3}/>}
            {req.approvalGateUserId&&<span title={`Only ${req.approvalGateUserName||"the designated approver"} can approve agent recommendations on this ticket (routing-rule approval gate).`}><Pill t={`🔒 APPROVAL: ${(req.approvalGateUserName||"designated approver").toUpperCase()}`} c={C.am}/></span>}
            {!req.seeded&&<Pill t="YOU CREATED" c={C.pp}/>}
          </div>
          <TicketDescription ticket={req}/>
          <div style={{fontSize:11,color:C.t3,fontFamily:M}}>From <span style={{color:C.t1}}>{req.from}</span> · {req.dept} · Submitted {req.submitted} · Owner <span style={{color:hasOwner?C.tl:C.t4}}>{hasOwner?req.assigned:"— unassigned"}</span></div>
          <RequestFieldValues values={req.requestFieldValues}/>
        </div>
        <div style={{textAlign:"right",minWidth:130}}>
          <div style={{fontSize:9,color:C.t3,textTransform:"uppercase",letterSpacing:1.5,fontFamily:M,marginBottom:4}}>SLA {req.slaStatus}</div>
          <div style={{fontSize:22,fontWeight:400,color:req.slaStatus==="Overdue"?C.rd:req.slaStatus==="At Risk"?C.am:C.gn,fontFamily:SR,lineHeight:1}}>{req.age}</div>
          <div style={{fontSize:10,color:C.t4,marginTop:2,fontFamily:M}}>of {req.sla} window</div>
          <div style={{marginTop:8}}><Bar pct={req.slaPct} c={req.slaPct>100?C.rd:req.slaPct>70?C.am:C.gn} h={5}/></div>
          <div style={{fontSize:9.5,color:C.t4,marginTop:3,fontFamily:M}}>{req.slaPct}% elapsed</div>
        </div>
      </div>
    </div>

    {/* Deliverable — the finished document, surfaced once a draft exists / sign-offs are done */}
    <DeliverableBlock req={req}/>

    {/* Dispatch gate — the request needs direction before it reaches the Cockpit */}
    <div style={{display:"flex",alignItems:"center",gap:10,padding:"10px 14px",marginBottom:14,borderRadius:5,background:dispatched?C.gnG:C.amG,border:`1px solid ${dispatched?C.gn:C.am}55`,borderLeft:`3px solid ${dispatched?C.gn:C.am}`}}>
      <span style={{fontSize:14}}>{dispatched?"✓":"⚠"}</span>
      <div style={{flex:1}}>
        <div style={{fontSize:11,fontWeight:600,color:dispatched?C.gn:C.am,fontFamily:M,letterSpacing:.5,textTransform:"uppercase"}}>{dispatched?"Dispatched → in the Cockpit queue":"Awaiting dispatch"}</div>
        <div style={{fontSize:11,color:C.t2,marginTop:2}}>{dispatched
          ?(ladderRunning?"A governance ladder is running — it advances through the Cockpit.":"Assigned to a named owner — it now appears in their Cockpit queue.")
          :"Give this request direction: start / confirm a governance ladder below, or assign it to an owner. Until then it stays here."}</div>
      </div>
    </div>

    {/* Dispatch controls — ladder + assignment */}
    <div style={{fontSize:11,fontWeight:600,color:C.cy,marginBottom:8,letterSpacing:1,textTransform:"uppercase",fontFamily:M}}>Dispatch · direction &amp; ownership</div>
    <WorkflowLadderCard ticket={req} onInstance={inst=>setLadderRunning(!!inst&&inst.status==="IN_PROGRESS")}/>

    <div style={{padding:"11px 14px",marginBottom:14,background:C.s1,border:`1px solid ${C.br}`,borderRadius:4}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap"}}>
        <div>
          <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:4}}>Assignment · owner</div>
          <div style={{fontSize:12,color:hasOwner?C.t1:C.t3}}>{hasOwner?<>Owned by <span style={{color:C.tl,fontWeight:600}}>{req.assigned}</span></>:"No owner yet — assign a person to route this directly (skips the ladder)."}</div>
        </div>
        <div onClick={()=>setShowAssign(true)} {...pressable(()=>setShowAssign(true),"Assign owner")} style={{padding:"6px 13px",border:`1px solid ${C.bl}`,color:C.bl,borderRadius:3,cursor:"pointer",fontSize:9,fontFamily:M,letterSpacing:1,textTransform:"uppercase",fontWeight:700,whiteSpace:"nowrap"}}>{hasOwner?"⟳ Reassign":"→ Assign owner"}</div>
      </div>
    </div>

    {/* Audit trail — kept for tracking who did what, when (chain-sealed) */}
    <PanelBoundary label="SLA custody legs" compact><SlaLegsPanel ticketId={req.id}/></PanelBoundary>
    <PanelBoundary label="Ticket timeline" compact><TicketTimelinePanel ticketId={req.id}/></PanelBoundary>
  </div>;
}

// ── New Request Form (wired with real AI + persistence) ──

// ══════════════════════════════════════════════════
// Preserved Sub-tabs: SLA · Routing · Self-Service
// ══════════════════════════════════════════════════
// ── SLA Operations panel (P3-lite — server-aggregated) ──────────────
// Executive read over /api/intake/sla-ops: queue health computed
// server-side from submittedAt + slaHours (not the lagging client
// slaStatus), attorney workload by typed assignee, routing-rule
// effectiveness. Plus the admin breach-scan trigger (P1c-lite).
function SlaOpsPanel({store}){
  const[summary,setSummary]=useState(null);
  const[error,setError]=useState(null);
  const[scanState,setScanState]=useState(null); // null | "running" | {breached, scanned} | {error}

  const load=useCallback(async()=>{
    try{
      const r=await fetch("/api/intake/sla-ops");
      if(!r.ok) throw new Error(`HTTP ${r.status}`);
      setSummary(await r.json());
      setError(null);
    }catch(e){ setError(String(e.message||e)); }
  },[]);
  useEffect(()=>{ load(); },[load]);

  const runScan=useCallback(async()=>{
    setScanState("running");
    try{
      const r=await fetch("/api/admin/jobs/intake-sla-scan",{method:"POST"});
      if(r.status===403){ setScanState({error:"Admin permission required to run the scan."}); return; }
      if(!r.ok) throw new Error(`HTTP ${r.status}`);
      const result=await r.json();
      setScanState({breached:result.breached,scanned:result.scanned});
      await load();           // refresh the ops numbers
      await store.refresh();  // pull escalated statuses into the live store
    }catch(e){ setScanState({error:String(e.message||e)}); }
  },[load,store]);

  if(error) return <Card style={{marginBottom:14,borderLeft:`3px solid ${C.rd}`}}><div style={{fontSize:11,color:C.t2,fontFamily:F}}>SLA Operations unavailable: {error}</div></Card>;
  if(!summary) return <Card style={{marginBottom:14}}><div style={{padding:10,textAlign:"center",color:C.t3,fontFamily:M,fontSize:11,letterSpacing:1}}>◎ Loading operations summary…</div></Card>;

  const q=summary.queue;
  return <Card d={0} style={{marginBottom:14,borderLeft:`3px solid ${C.cy}`}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12,flexWrap:"wrap",gap:8}}>
      <div style={{fontSize:11,fontWeight:600,color:C.cy,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>◎ Operations · Server-side</div>
      <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
        {scanState&&scanState!=="running"&&!scanState.error&&<span style={{fontSize:10,fontFamily:M,color:scanState.breached>0?C.rd:C.gn}}>Scan: {scanState.breached} breach{scanState.breached===1?"":"es"} found · {scanState.scanned} open scanned</span>}
        {scanState?.error&&<span style={{fontSize:10,fontFamily:M,color:C.rd}}>{scanState.error}</span>}
        <div onClick={scanState==="running"?undefined:runScan} style={{padding:"5px 11px",border:`1px solid ${C.am}`,color:C.am,fontSize:9.5,fontFamily:M,letterSpacing:1,cursor:scanState==="running"?"default":"pointer",textTransform:"uppercase",borderRadius:3,opacity:scanState==="running"?.5:1}}>
          {scanState==="running"?"⟳ Scanning…":"⟳ Run breach scan"}
        </div>
      </div>
    </div>

    <div style={{display:"grid",gridTemplateColumns:"repeat(5,1fr)",gap:10,marginBottom:14}}>
      {[
        {l:"Open Tickets",v:q.open,c:C.bl},
        {l:"Awaiting Triage",v:q.awaitingTriage,c:C.cy},
        {l:"Escalated",v:q.escalated,c:q.escalated>0?C.rd:C.t4},
        {l:"Past SLA",v:q.overdue,c:q.overdue>0?C.rd:C.gn},
        {l:"At Risk",v:q.atRisk,c:q.atRisk>0?C.am:C.gn},
      ].map((s,i)=><div key={i} style={{padding:"10px 12px",background:C.s1,borderRadius:4,textAlign:"center"}}>
        <div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.2,textTransform:"uppercase",marginBottom:3}}>{s.l}</div>
        <div style={{fontSize:24,fontFamily:SR,color:s.c,lineHeight:1}}>{s.v}</div>
      </div>)}
    </div>

    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
      <div>
        <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:6}}>Attorney Workload · typed assignments</div>
        {summary.attorneyWorkload.length===0?<div style={{fontSize:10.5,color:C.t4,fontFamily:M,padding:"8px 0"}}>No tickets carry a typed assignee yet — use Reassign in the Cockpit.</div>:
          summary.attorneyWorkload.map(w=><div key={w.userId} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"6px 8px",background:C.s1,borderRadius:3,marginBottom:4}}>
            <span style={{fontSize:11,color:C.t1,fontWeight:500}}>{w.name}</span>
            <span style={{fontSize:10,fontFamily:M}}>
              <span style={{color:C.bl,fontWeight:600}}>{w.open} open</span>
              {w.atRisk>0&&<span style={{color:C.am}}> · {w.atRisk} at risk</span>}
              {w.overdue>0&&<span style={{color:C.rd,fontWeight:700}}> · {w.overdue} past SLA</span>}
            </span>
          </div>)}
        {summary.unassignedOpen>0&&<div style={{fontSize:10,color:C.t4,fontFamily:M,marginTop:4}}>+ {summary.unassignedOpen} open without a typed assignee</div>}
      </div>
      <div>
        <div style={{fontSize:9.5,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:6}}>Routing Rule Effectiveness</div>
        {summary.ruleEffectiveness.length===0?<div style={{fontSize:10.5,color:C.t4,fontFamily:M,padding:"8px 0"}}>No routing rules configured.</div>:
          summary.ruleEffectiveness.map(r=><div key={r.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"6px 8px",background:C.s1,borderRadius:3,marginBottom:4,opacity:r.enabled?1:.55}}>
            <span style={{fontSize:11,color:C.t1}}>{r.name}{!r.enabled&&<span style={{color:C.t4,fontFamily:M,fontSize:9}}> · PAUSED</span>}</span>
            <span style={{fontSize:10,fontFamily:M,color:C.cy,fontWeight:600}}>{r.timesFired} fired</span>
          </div>)}
      </div>
    </div>
  </Card>;
}

// ── SLA Dashboard (computed live from store) ─────────
function SLATab({store}){
  const tickets=store.tickets;
  const totalActive=tickets.length;
  const onTrack=tickets.filter(t=>t.slaStatus==="On Track").length;
  const atRisk=tickets.filter(t=>t.slaStatus==="At Risk").length;
  const breached=tickets.filter(t=>t.slaStatus==="Overdue").length;
  const overallSla=totalActive?Math.round(onTrack/totalActive*100):100;

  // Compute per-team from live tickets
  const teamMap={};
  tickets.forEach(t=>{
    const team=t.assigned.split(",")[0].replace(/AI Auto-.*/,"AI Auto-Resolve");
    if(!teamMap[team]) teamMap[team]={team,active:0,onTrack:0,atRisk:0,breached:0,totalHours:0};
    teamMap[team].active++;
    teamMap[team].totalHours+=t.slaPct/100*t.slaHours;
    if(t.slaStatus==="Overdue") teamMap[team].breached++;
    else if(t.slaStatus==="At Risk") teamMap[team].atRisk++;
    else teamMap[team].onTrack++;
  });
  const teams=Object.values(teamMap).map(t=>({
    ...t,
    avgResp:t.active?(t.totalHours/t.active).toFixed(1)+"h":"—",
    slaMet:t.active?Math.round(t.onTrack/t.active*100):100,
  })).sort((a,b)=>b.active-a.active);

  // Mock 24h burndown (could be persisted separately in future)
  const burndown=[95,94,92,88,85,89,93,96,94,91,88,85,89,92,94,93,91,89,87,88,90,92,94,overallSla];

  return <div>
    <SlaOpsPanel store={store}/>
    <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginBottom:14}}>
      {[
        {l:"Overall SLA Met",v:overallSla+"%",c:overallSla>=95?C.gn:overallSla>=90?C.am:C.rd,sub:"Target: 95%"},
        {l:"Active Matters",v:totalActive,c:C.bl,sub:`Across ${teams.length} teams`},
        {l:"At-Risk Count",v:atRisk,c:C.am,sub:">70% SLA elapsed"},
        {l:"Breached",v:breached,c:C.rd,sub:"Auto-escalated"},
      ].map((s,i)=><div key={i} style={{padding:14,background:C.cd,border:`1px solid ${C.br}`,animation:`fu .25s ease ${i*40}ms both`}}>
        <div style={{fontSize:10,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",marginBottom:4}}>{s.l}</div>
        <div style={{fontSize:32,fontFamily:SR,fontWeight:400,color:s.c,lineHeight:1}}>{s.v}</div>
        <div style={{fontSize:10,color:C.t4,marginTop:4,fontFamily:M}}>{s.sub}</div>
      </div>)}
    </div>

    <Card d={50} style={{marginBottom:14}}>
      <div style={{fontSize:11,fontWeight:600,color:C.tl,marginBottom:10,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase",display:"flex",justifyContent:"space-between"}}>
        <span>◷ SLA Compliance — Last 24 Hours</span>
        <span style={{fontSize:10,color:C.t4}}>Rolling · updates with store</span>
      </div>
      <div style={{display:"flex",alignItems:"flex-end",gap:3,height:120,marginBottom:8}}>
        {burndown.map((v,i)=>{
          const color=v>=95?C.gn:v>=90?C.am:C.rd;
          return <div key={i} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:3}}>
            <div style={{width:"100%",height:`${v}%`,background:color,borderRadius:"2px 2px 0 0",animation:`bi .6s ease ${i*25}ms both`,"--w":`${v}%`,opacity:.85}}/>
            <div style={{fontSize:8,color:C.t4,fontFamily:M}}>{i%4===0?(i<10?"0"+i:i)+"h":""}</div>
          </div>;
        })}
      </div>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:9.5,color:C.t4,fontFamily:M,letterSpacing:.5,borderTop:`1px solid ${C.br}33`,paddingTop:8}}>
        <span>24h ago</span><span style={{color:C.gn}}>▬ SLA Target 95%</span><span>Now ({overallSla}%)</span>
      </div>
    </Card>

    <Card d={100}>
      <div style={{fontSize:11,fontWeight:600,color:C.bl,marginBottom:12,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>▤ SLA by Team · Live from store</div>
      <div style={{display:"grid",gridTemplateColumns:"1.4fr 70px 70px 70px 70px 90px 1fr",padding:"8px 10px",fontSize:9,fontWeight:600,color:C.t3,letterSpacing:1.2,textTransform:"uppercase",fontFamily:M,borderBottom:`1px solid ${C.br}`,marginBottom:4}}>
        <span>Team</span><span>Active</span><span style={{color:C.gn}}>On Track</span><span style={{color:C.am}}>At Risk</span><span style={{color:C.rd}}>Breached</span><span>Avg Resp</span><span>SLA Met</span>
      </div>
      {teams.length===0?<div style={{padding:"30px 10px",textAlign:"center",color:C.t4,fontSize:11,fontFamily:M}}>No tickets in store.</div>:teams.map((t,i)=><div key={t.team} style={{display:"grid",gridTemplateColumns:"1.4fr 70px 70px 70px 70px 90px 1fr",padding:"10px 10px",borderBottom:`1px solid ${C.br}22`,fontSize:11,alignItems:"center",animation:`fu .25s ease ${i*25}ms both`}}>
        <span style={{color:C.t1,fontWeight:500}}>{t.team}</span>
        <span style={{fontFamily:M,color:C.bl,fontWeight:600}}>{t.active}</span>
        <span style={{fontFamily:M,color:C.gn}}>{t.onTrack}</span>
        <span style={{fontFamily:M,color:t.atRisk>0?C.am:C.t4}}>{t.atRisk}</span>
        <span style={{fontFamily:M,color:t.breached>0?C.rd:C.t4,fontWeight:t.breached>0?700:400}}>{t.breached}</span>
        <span style={{fontFamily:M,color:C.t2,fontSize:10.5}}>{t.avgResp}</span>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <div style={{flex:1,height:5,background:C.br,borderRadius:3,overflow:"hidden"}}><div style={{width:`${t.slaMet}%`,height:"100%",background:t.slaMet>=95?C.gn:t.slaMet>=90?C.am:C.rd,animation:"bi .8s ease both","--w":`${t.slaMet}%`}}/></div>
          <span style={{fontSize:10,fontFamily:M,color:t.slaMet>=95?C.gn:t.slaMet>=90?C.am:C.rd,fontWeight:600,minWidth:30}}>{t.slaMet}%</span>
        </div>
      </div>)}
    </Card>

    {(atRisk>0||breached>0)&&<Card d={150} style={{marginTop:14}}>
      <div style={{fontSize:11,fontWeight:600,color:C.rd,marginBottom:10,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>⚠ Active Breaches & At-Risk Matters</div>
      {tickets.filter(r=>r.slaStatus==="Overdue"||r.slaStatus==="At Risk").map((r,i)=><div key={r.id} style={{padding:"10px 12px",background:r.slaStatus==="Overdue"?C.rdG:C.amG,borderRadius:4,marginBottom:6,borderLeft:`3px solid ${r.slaStatus==="Overdue"?C.rd:C.am}`,animation:`fu .25s ease ${i*40}ms both`}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
          <div style={{display:"flex",gap:6,alignItems:"center"}}>
            <span style={{fontFamily:M,fontSize:10,color:C.cy,fontWeight:600}}>{r.id}</span>
            <Pill t={r.priority} c={pc(r.priority)}/>
            <span style={{fontSize:11,color:C.t1,fontWeight:500}}>{r.type}</span>
          </div>
          <div style={{fontSize:11,color:r.slaStatus==="Overdue"?C.rd:C.am,fontFamily:M,fontWeight:700}}>{r.slaPct}% of SLA · {r.age}</div>
        </div>
        <div style={{fontSize:10.5,color:C.t2,lineHeight:1.5}}>{r.desc.substring(0,110)}{r.desc.length>110?"…":""}</div>
        <div style={{fontSize:9.5,color:C.t4,marginTop:4,fontFamily:M}}>Assigned: {r.assigned} · From: {r.from} ({r.dept})</div>
      </div>)}
    </Card>}

    {/* Program #3 — governance-workflow SLA: where each matter is stopped */}
    <WorkflowSlaPanel/>
  </div>;
}

// ── Smart Routing (DB-backed — P2a demo-lite) ─────────────────────

// Intake types available as match-conditions and as setPriority option
// in the editor. Source of truth: the form's TYPE_PICKER_GATE list +
// the bare "Other" type. Keep this aligned with NewRequestV8.
const ROUTING_EDITOR_INTAKE_TYPES=[
  "NDA Request","Contract Question","Vendor Due Diligence","IP Question",
  "Privacy Question","Contract Review","Trademark Check","Marketing Review",
  "Privacy Assessment","Notice / Deadline","Employment Issue","Regulatory",
  "Litigation / Dispute","Legal Question — General","Other",
];
const ROUTING_EDITOR_PRIORITIES=["Critical","High","Medium","Low"];

function RoutingRuleEditor({initial,assignees,onCancel,onSaved}){
  // initial=null → create mode; otherwise edit mode for that rule.
  const isCreate=!initial;
  const[name,setName]=useState(initial?.name||"");
  const[description,setDescription]=useState(initial?.description||"");
  const[evalOrder,setEvalOrder]=useState(initial?.evalOrder??100);
  const[matchType,setMatchType]=useState(initial?.matchType||"");
  const[matchPriority,setMatchPriority]=useState(initial?.matchPriority||"");
  const[matchDepartment,setMatchDepartment]=useState(initial?.matchDepartment||"");
  const[matchKeyword,setMatchKeyword]=useState(initial?.matchKeyword||"");
  const[matchComplexity,setMatchComplexity]=useState(initial?.matchComplexity||"");
  const[setAssigneeUserId,setSetAssigneeUserId]=useState(initial?.setAssigneeUserId||"");
  const[setPriority,setSetPriority]=useState(initial?.setPriority||"");
  const[setSlaHours,setSetSlaHours]=useState(initial?.setSlaHours??"");
  const[setTeamId,setSetTeamId]=useState(initial?.setTeamId||"");
  const[escalateToUserId,setEscalateToUserId]=useState(initial?.escalateToUserId||"");
  const[requireApprovalFromUserId,setRequireApprovalFromUserId]=useState(initial?.requireApprovalFromUserId||"");
  const[pools,setPools]=useState([]);
  const[saving,setSaving]=useState(false);
  const[error,setError]=useState(null);

  // Route-to-pool option (item 5). Active pools only.
  useEffect(()=>{
    let on=true;
    fetch("/api/admin/intake/teams").then(r=>r.json()).then(d=>{ if(on) setPools((d.teams||[]).filter(t=>t.active)); }).catch(()=>{});
    return()=>{on=false;};
  },[]);

  const hasCondition=matchType||matchPriority||matchDepartment||matchKeyword||matchComplexity;
  const hasAction=setAssigneeUserId||setPriority||setSlaHours!==""||setTeamId||escalateToUserId||requireApprovalFromUserId;
  const canSave=name.trim().length>0&&hasCondition&&hasAction&&!saving;

  const submit=async()=>{
    if(!canSave) return;
    setSaving(true); setError(null);
    const body={
      name:name.trim(),
      description:description.trim()||null,
      evalOrder:Number(evalOrder)||100,
      matchType:matchType||null,
      matchPriority:matchPriority||null,
      matchDepartment:matchDepartment.trim()||null,
      matchKeyword:matchKeyword.trim()||null,
      matchComplexity:matchComplexity||null,
      setAssigneeUserId:setAssigneeUserId||null,
      setPriority:setPriority||null,
      setSlaHours:setSlaHours===""?null:Number(setSlaHours),
      setTeamId:setTeamId||null,
      escalateToUserId:escalateToUserId||null,
      requireApprovalFromUserId:requireApprovalFromUserId||null,
    };
    try{
      const resp=await fetch(isCreate?"/api/intake/routing-rules":`/api/intake/routing-rules/${initial.id}`,{
        method:isCreate?"POST":"PUT",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(body),
      });
      if(!resp.ok){
        const data=await resp.json().catch(()=>({}));
        if(resp.status===403) setError("You need platform-admin rights to manage rules.");
        else setError(data.error||`Save failed (HTTP ${resp.status})`);
        setSaving(false);
        return;
      }
      const{rule}=await resp.json();
      onSaved(rule,isCreate);
    }catch{
      setError("Save failed — check your connection.");
      setSaving(false);
    }
  };

  const sectionLabel=(t)=><div style={{fontSize:9,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",fontWeight:600,marginBottom:6,marginTop:8}}>{t}</div>;
  const fieldLabel=(t)=><div style={{fontSize:9.5,fontFamily:M,color:C.t4,letterSpacing:.8,marginBottom:3}}>{t}</div>;
  const select=(value,onChange,options,placeholder="(any)")=><select value={value} onChange={e=>onChange(e.target.value)} style={{...inputStyle,width:"100%",fontSize:11}}>
    <option value="">{placeholder}</option>
    {options.map(o=>typeof o==="string"?<option key={o} value={o}>{o}</option>:<option key={o.value} value={o.value}>{o.label}</option>)}
  </select>;

  return <div onClick={onCancel} style={{position:"fixed",inset:0,background:"rgba(11,16,32,.9)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",animation:"fu .2s ease",padding:20,overflowY:"auto"}}>
    <div onClick={e=>e.stopPropagation()} style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.cy}`,borderRadius:8,padding:24,maxWidth:580,width:"100%",maxHeight:"90vh",overflowY:"auto"}}>
      <div style={{fontSize:10,fontFamily:M,color:C.cy,letterSpacing:2,textTransform:"uppercase",fontWeight:600,marginBottom:6}}>⚯ {isCreate?"NEW ROUTING RULE":"EDIT ROUTING RULE"}</div>
      <div style={{fontSize:17,fontFamily:SR,color:C.t1,marginBottom:4}}>{isCreate?"Tell the engine when and what":"Refine an existing rule"}</div>
      <div style={{fontSize:10.5,color:C.t3,fontFamily:M,marginBottom:12}}>Every save is chain-sealed in the audit log.</div>

      {error&&<div style={{padding:"8px 12px",marginBottom:10,background:C.rdG,borderLeft:`3px solid ${C.rd}`,borderRadius:4,fontSize:11,color:C.t1,fontFamily:M}}>{error}</div>}

      {sectionLabel("Rule")}
      {fieldLabel("Name")}
      <input value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. EU privacy questions → privacy team" style={{...inputStyle,width:"100%",marginBottom:8,fontSize:11}}/>
      {fieldLabel("Description (optional)")}
      <input value={description} onChange={e=>setDescription(e.target.value)} placeholder="Why this rule exists, for the audit reviewer" style={{...inputStyle,width:"100%",marginBottom:8,fontSize:11}}/>
      {fieldLabel("Eval order (lower runs first)")}
      <input type="number" value={evalOrder} onChange={e=>setEvalOrder(e.target.value)} style={{...inputStyle,width:120,marginBottom:8,fontSize:11}}/>

      {sectionLabel("When ALL of these match")}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:8}}>
        <div>
          {fieldLabel("Ticket type")}
          {select(matchType,setMatchType,ROUTING_EDITOR_INTAKE_TYPES)}
        </div>
        <div>
          {fieldLabel("Priority")}
          {select(matchPriority,setMatchPriority,ROUTING_EDITOR_PRIORITIES)}
        </div>
        <div>
          {fieldLabel("Department contains")}
          <input value={matchDepartment} onChange={e=>setMatchDepartment(e.target.value)} placeholder="(any)" style={{...inputStyle,width:"100%",fontSize:11}}/>
        </div>
        <div>
          {fieldLabel("Keyword in description")}
          <input value={matchKeyword} onChange={e=>setMatchKeyword(e.target.value)} placeholder="(any)" style={{...inputStyle,width:"100%",fontSize:11}}/>
        </div>
        <div>
          {fieldLabel("Complexity (from AI triage)")}
          {select(matchComplexity,setMatchComplexity,[{value:"simple",label:"Simple — template-fit, low risk"},{value:"standard",label:"Standard"},{value:"complex",label:"Complex — high risk / heavy effort"}])}
        </div>
      </div>
      {!hasCondition&&<div style={{fontSize:10,color:C.am,fontFamily:M,marginBottom:8}}>⚠ Set at least one condition or the rule would match everything.</div>}

      {sectionLabel("Then do ANY of these")}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:8}}>
        <div style={{gridColumn:"1 / span 2"}}>
          {fieldLabel("Reassign to")}
          {select(setAssigneeUserId,setSetAssigneeUserId,(assignees||[]).map(a=>({value:a.id,label:`${a.name} · ${a.roleName||"user"}`})),"(don't reassign)")}
        </div>
        <div style={{gridColumn:"1 / span 2"}}>
          {fieldLabel("Or route to pool (load-balanced)")}
          {select(setTeamId,setSetTeamId,pools.map(p=>({value:p.id,label:`${p.name} · ${p.strategy==="round_robin"?"round robin":"least loaded"} · ${p.members.length} member${p.members.length===1?"":"s"}`})),"(don't route to a pool)")}
          {setAssigneeUserId&&setTeamId&&<div style={{fontSize:9.5,color:C.am,fontFamily:M,marginTop:3}}>⚠ A direct assignee wins over the pool — clear one.</div>}
        </div>
        <div>
          {fieldLabel("Set priority to")}
          {select(setPriority,setSetPriority,ROUTING_EDITOR_PRIORITIES,"(don't change)")}
        </div>
        <div>
          {fieldLabel("Set SLA (hours)")}
          <input type="number" min="1" value={setSlaHours} onChange={e=>setSetSlaHours(e.target.value)} placeholder="(don't change)" style={{...inputStyle,width:"100%",fontSize:11}}/>
        </div>
        <div style={{gridColumn:"1 / span 2"}}>
          {fieldLabel("Escalate to (assign + raise to Critical + mark Escalated)")}
          {select(escalateToUserId,setEscalateToUserId,(assignees||[]).map(a=>({value:a.id,label:`${a.name} · ${a.roleName||"user"}`})),"(don't escalate)")}
        </div>
        <div style={{gridColumn:"1 / span 2"}}>
          {fieldLabel("Require approval from (only they can approve agent output)")}
          {select(requireApprovalFromUserId,setRequireApprovalFromUserId,(assignees||[]).map(a=>({value:a.id,label:`${a.name} · ${a.roleName||"user"}`})),"(no approval gate)")}
        </div>
      </div>
      {!hasAction&&<div style={{fontSize:10,color:C.am,fontFamily:M,marginBottom:8}}>⚠ Set at least one action or the rule will be a no-op.</div>}

      <div style={{display:"flex",gap:8,marginTop:14}}>
        <div onClick={canSave?submit:undefined} style={{flex:1,padding:"10px 14px",background:canSave?C.cy:C.s2,color:canSave?C.bg:C.t4,fontSize:10.5,fontFamily:M,letterSpacing:1.2,cursor:canSave?"pointer":"not-allowed",textTransform:"uppercase",fontWeight:700,textAlign:"center",borderRadius:3}}>
          {saving?"Saving…":isCreate?"✓ Create rule":"✓ Save changes"}
        </div>
        <div onClick={onCancel} style={{padding:"10px 14px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase",borderRadius:3}}>Cancel · Esc</div>
      </div>
    </div>
  </div>;
}

function RoutingRuleDeleteConfirm({rule,onCancel,onConfirmed}){
  const[confirmText,setConfirmText]=useState("");
  const[deleting,setDeleting]=useState(false);
  const[error,setError]=useState(null);
  const ready=confirmText===rule.name;
  const run=async()=>{
    if(!ready) return;
    setDeleting(true); setError(null);
    try{
      const resp=await fetch(`/api/intake/routing-rules/${rule.id}`,{method:"DELETE"});
      if(!resp.ok&&resp.status!==204){
        if(resp.status===403) setError("You need platform-admin rights to delete rules.");
        else setError(`Delete failed (HTTP ${resp.status})`);
        setDeleting(false);
        return;
      }
      onConfirmed(rule.id);
    }catch{
      setError("Delete failed — check your connection.");
      setDeleting(false);
    }
  };
  return <div onClick={onCancel} style={{position:"fixed",inset:0,background:"rgba(11,16,32,.9)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",animation:"fu .2s ease",padding:20}}>
    <div onClick={e=>e.stopPropagation()} style={{background:C.cd,border:`1px solid ${C.br}`,borderLeft:`3px solid ${C.rd}`,borderRadius:8,padding:24,maxWidth:440,width:"100%"}}>
      <div style={{fontSize:10,fontFamily:M,color:C.rd,letterSpacing:2,textTransform:"uppercase",fontWeight:600,marginBottom:6}}>⚠ DELETE ROUTING RULE</div>
      <div style={{fontSize:16,fontFamily:SR,color:C.t1,marginBottom:10}}>Permanently delete <span style={{color:C.rd,fontWeight:600}}>{rule.name}</span>?</div>
      <div style={{fontSize:11.5,color:C.t2,lineHeight:1.55,marginBottom:14,fontFamily:F}}>
        Future incoming tickets won't be routed by this rule. Audit history (which tickets it fired on, when) is preserved — this only removes the rule itself, attributed in the chain as a SYSTEM-recorded delete event.
      </div>
      <div style={{fontSize:10,color:C.t3,fontFamily:M,marginBottom:5,letterSpacing:.5}}>Type <span style={{color:C.rd,fontFamily:M}}>{rule.name}</span> to confirm:</div>
      <input value={confirmText} onChange={e=>setConfirmText(e.target.value)} autoFocus style={{...inputStyle,width:"100%",marginBottom:10,fontSize:11}}/>
      {error&&<div style={{padding:"6px 10px",marginBottom:10,background:C.rdG,borderRadius:3,fontSize:10.5,color:C.t1,fontFamily:M}}>{error}</div>}
      <div style={{display:"flex",gap:8}}>
        <div onClick={ready?run:undefined} style={{flex:1,padding:"9px 14px",background:ready?C.rd:C.s2,color:ready?"white":C.t4,fontSize:10.5,fontFamily:M,letterSpacing:1.2,cursor:ready?"pointer":"not-allowed",textTransform:"uppercase",fontWeight:700,textAlign:"center"}}>
          {deleting?"Deleting…":"⚠ Delete permanently"}
        </div>
        <div onClick={onCancel} style={{padding:"9px 14px",border:`1px solid ${C.br}`,color:C.t2,fontSize:10,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase"}}>Cancel</div>
      </div>
    </div>
  </div>;
}

// Humanize a rule's conditions / actions for display.
function ruleConditionText(r){
  const conds=[];
  if(r.matchType) conds.push(`type = ${r.matchType}`);
  if(r.matchPriority) conds.push(`priority = ${r.matchPriority}`);
  if(r.matchDepartment) conds.push(`department = ${r.matchDepartment}`);
  if(r.matchKeyword) conds.push(`description contains "${r.matchKeyword}"`);
  if(r.matchComplexity) conds.push(`complexity = ${r.matchComplexity}`);
  return conds.length?conds.join(" AND "):"(matches everything)";
}
function ruleActionText(r){
  const acts=[];
  if(r.setPriority) acts.push(`priority → ${r.setPriority}`);
  if(r.setSlaHours!=null) acts.push(`SLA → ${r.setSlaHours}h`);
  if(r.escalateToUserId) acts.push(`escalate → ${r.escalateToName||"(user)"}`);
  if(r.setAssigneeUserId) acts.push(`assign → ${r.assigneeName||"(user)"}`);
  else if(r.setTeamId) acts.push(`route to pool → ${r.teamName||"(pool)"}`);
  if(r.requireApprovalFromUserId) acts.push(`approval gate → ${r.approverName||"(user)"}`);
  return acts.join(" · ")||"(no actions)";
}

function RoutingTab({rules,loading,error,onRuleUpdated,onRuleCreated,onRuleDeleted,assignees,canManage}){
  const[selRule,setSelRule]=useState(null);
  const[toggleError,setToggleError]=useState(null);
  const[editorOpen,setEditorOpen]=useState(false);
  const[editorInitial,setEditorInitial]=useState(null);
  const[deleteTarget,setDeleteTarget]=useState(null);
  const list=rules||[];
  const totalFired=list.reduce((a,r)=>a+(r.timesFired||0),0);
  const lastFired=list.reduce((a,r)=>r.lastFiredAt&&(!a||r.lastFiredAt>a)?r.lastFiredAt:a,null);

  const toggleRule=async(r,e)=>{
    e.stopPropagation();
    setToggleError(null);
    try{
      const resp=await fetch(`/api/intake/routing-rules/${r.id}`,{
        method:"PUT",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({enabled:!r.enabled}),
      });
      if(!resp.ok){
        setToggleError(resp.status===403?"You need platform-admin rights to toggle rules.":"Toggle failed — try again.");
        return;
      }
      const{rule}=await resp.json();
      onRuleUpdated(rule);
      if(selRule?.id===rule.id) setSelRule(rule);
    }catch{
      setToggleError("Toggle failed — check your connection.");
    }
  };

  const openCreate=()=>{ setEditorInitial(null); setEditorOpen(true); };
  const openEdit=(r,e)=>{ e?.stopPropagation(); setEditorInitial(r); setEditorOpen(true); };
  const openDelete=(r,e)=>{ e?.stopPropagation(); setDeleteTarget(r); };
  const onEditorSaved=(rule,wasCreate)=>{
    setEditorOpen(false); setEditorInitial(null);
    if(wasCreate) onRuleCreated(rule); else onRuleUpdated(rule);
    setSelRule(rule);
  };
  const onDeleteConfirmed=(id)=>{
    setDeleteTarget(null);
    onRuleDeleted(id);
    if(selRule?.id===id) setSelRule(null);
  };

  if(loading) return <div style={{padding:40,textAlign:"center",color:C.t3,fontFamily:M,fontSize:12,letterSpacing:1}}>◎ Loading routing rules…</div>;
  if(error) return <Card style={{borderLeft:`3px solid ${C.rd}`}}><div style={{fontSize:12,color:C.t2,fontFamily:F}}>Couldn't load routing rules: {error}</div></Card>;

  return <div>
    <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginBottom:14}}>
      {[
        {l:"Active Rules",v:list.filter(r=>r.enabled).length,c:C.cy,sub:`of ${list.length} total`},
        {l:"Total Firings",v:totalFired,c:C.bl,sub:"Audit-backed count"},
        {l:"Last Fired",v:lastFired?new Date(lastFired).toLocaleDateString():"—",c:C.gn,sub:lastFired?new Date(lastFired).toLocaleTimeString():"No firings yet"},
        {l:"Engine",v:"LIVE",c:C.tl,sub:"Server-side · every fire audited"},
      ].map((s,i)=><div key={i} style={{padding:14,background:C.cd,border:`1px solid ${C.br}`,animation:`fu .25s ease ${i*40}ms both`}}>
        <div style={{fontSize:10,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",marginBottom:4}}>{s.l}</div>
        <div style={{fontSize:32,fontFamily:SR,fontWeight:400,color:s.c,lineHeight:1}}>{s.v}</div>
        <div style={{fontSize:10,color:C.t4,marginTop:4,fontFamily:M}}>{s.sub}</div>
      </div>)}
    </div>

    {toggleError&&<div style={{padding:"8px 12px",marginBottom:10,background:C.rdG,borderLeft:`3px solid ${C.rd}`,borderRadius:4,fontSize:11,color:C.t1,fontFamily:M}}>{toggleError}</div>}

    {editorOpen&&<RoutingRuleEditor initial={editorInitial} assignees={assignees} onCancel={()=>setEditorOpen(false)} onSaved={onEditorSaved}/>}
    {deleteTarget&&<RoutingRuleDeleteConfirm rule={deleteTarget} onCancel={()=>setDeleteTarget(null)} onConfirmed={onDeleteConfirmed}/>}

    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
      <Card>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
          <div style={{fontSize:11,fontWeight:600,color:C.cy,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>◈ Routing Rules</div>
          {canManage&&<div onClick={openCreate} title="Create a new routing rule" style={{padding:"5px 11px",background:C.cy,color:C.bg,fontSize:9.5,fontFamily:M,letterSpacing:1.2,cursor:"pointer",textTransform:"uppercase",fontWeight:700,borderRadius:3}}>+ New rule</div>}
        </div>
        {list.length===0&&<div style={{padding:"24px 0",textAlign:"center",color:C.t4,fontSize:11,fontFamily:M}}>No routing rules configured yet.{canManage&&<> Click <span style={{color:C.cy,fontWeight:600}}>+ NEW RULE</span> to add the first.</>}</div>}
        {list.map((r,i)=><div key={r.id} onClick={()=>setSelRule(r)} style={{padding:"10px 12px",background:selRule?.id===r.id?C.cdH:C.s1,border:`1px solid ${selRule?.id===r.id?C.cy:C.br}`,borderLeft:`3px solid ${r.enabled?C.gn:C.t4}`,borderRadius:4,marginBottom:6,cursor:"pointer",animation:`fu .2s ease ${i*25}ms both`,transition:"all .15s",opacity:r.enabled?1:.65}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
            <div style={{display:"flex",gap:8,alignItems:"center"}}>
              <span style={{fontFamily:M,fontSize:10,color:C.cy,fontWeight:700,letterSpacing:.5}}>#{r.evalOrder}</span>
              <span style={{fontSize:11,color:C.t1,fontWeight:600}}>{r.name}</span>
            </div>
            <div style={{display:"flex",gap:8,alignItems:"center"}}>
              <span style={{fontSize:9.5,color:C.t4,fontFamily:M}}>{r.timesFired} fired</span>
              {canManage&&<>
                <span onClick={(e)=>openEdit(r,e)} title="Edit rule" style={{fontSize:11,color:C.t3,cursor:"pointer",padding:"0 3px"}}>✎</span>
                <span onClick={(e)=>openDelete(r,e)} title="Delete rule" style={{fontSize:12,color:C.t3,cursor:"pointer",padding:"0 3px"}}>✕</span>
              </>}
              <div onClick={(e)=>toggleRule(r,e)} title={r.enabled?"Disable rule":"Enable rule"} style={{width:30,height:16,borderRadius:9,background:r.enabled?C.gn:C.br,position:"relative",cursor:"pointer",transition:"background .15s",flexShrink:0}}>
                <div style={{position:"absolute",top:2,left:r.enabled?16:2,width:12,height:12,borderRadius:"50%",background:C.bg,transition:"left .15s"}}/>
              </div>
            </div>
          </div>
          <div style={{fontSize:11,color:C.t1,fontWeight:500,lineHeight:1.4,marginBottom:3}}>WHEN {ruleConditionText(r)}</div>
          <div style={{fontSize:10,color:C.t3,fontFamily:M}}>→ {ruleActionText(r)}</div>
        </div>)}
      </Card>

      <div>
        {selRule?<Card d={0} style={{borderLeft:`3px solid ${C.cy}`}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10}}>
            <div style={{fontSize:11,fontWeight:600,color:C.cy,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>Rule Detail · #{selRule.evalOrder}</div>
            {canManage&&<div style={{display:"flex",gap:6}}>
              <div onClick={(e)=>openEdit(selRule,e)} style={{padding:"3px 9px",border:`1px solid ${C.br}`,color:C.t2,fontSize:9.5,fontFamily:M,letterSpacing:1,cursor:"pointer",textTransform:"uppercase",borderRadius:3}}>✎ Edit</div>
              <div onClick={(e)=>openDelete(selRule,e)} style={{padding:"3px 9px",border:`1px solid ${C.br}`,color:C.t3,fontSize:9.5,fontFamily:M,letterSpacing:1,cursor:"pointer",textTransform:"uppercase",borderRadius:3}}>✕ Delete</div>
            </div>}
          </div>
          <div style={{fontSize:14,color:C.t1,fontFamily:SR,marginBottom:8}}>{selRule.name}</div>
          {selRule.description&&<div style={{fontSize:11,color:C.t2,lineHeight:1.5,marginBottom:10,fontFamily:F}}>{selRule.description}</div>}
          <div style={{padding:12,background:C.s1,borderRadius:4,marginBottom:10}}>
            <div style={{fontSize:9,color:C.t3,textTransform:"uppercase",letterSpacing:1,fontFamily:M,marginBottom:4}}>When</div>
            <div style={{fontSize:12,color:C.t1,fontFamily:M,lineHeight:1.5}}>{ruleConditionText(selRule)}</div>
          </div>
          <div style={{padding:12,background:C.tlG,borderRadius:4,marginBottom:10,borderLeft:`2px solid ${C.tl}`}}>
            <div style={{fontSize:9,color:C.t3,textTransform:"uppercase",letterSpacing:1,fontFamily:M,marginBottom:4}}>Then</div>
            <div style={{fontSize:12,color:C.t1,fontWeight:600}}>{ruleActionText(selRule)}</div>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
            <div style={{padding:10,background:C.s1,borderRadius:4,textAlign:"center"}}><div style={{fontSize:9,color:C.t3,textTransform:"uppercase",letterSpacing:1,fontFamily:M,marginBottom:3}}>Fired</div><div style={{fontSize:20,color:C.bl,fontFamily:SR,fontWeight:400}}>{selRule.timesFired}</div></div>
            <div style={{padding:10,background:C.s1,borderRadius:4,textAlign:"center"}}><div style={{fontSize:9,color:C.t3,textTransform:"uppercase",letterSpacing:1,fontFamily:M,marginBottom:3}}>Last Fired</div><div style={{fontSize:11,color:C.gn,fontFamily:M,paddingTop:5}}>{selRule.lastFiredAt?new Date(selRule.lastFiredAt).toLocaleDateString():"—"}</div></div>
            <div style={{padding:10,background:C.s1,borderRadius:4,textAlign:"center"}}><div style={{fontSize:9,color:C.t3,textTransform:"uppercase",letterSpacing:1,fontFamily:M,marginBottom:3}}>Status</div><div style={{fontSize:14,color:selRule.enabled?C.gn:C.t4,fontFamily:M,fontWeight:700,paddingTop:3}}>{selRule.enabled?"ACTIVE":"PAUSED"}</div></div>
          </div>
        </Card>:<Card>
          <div style={{fontSize:11,fontWeight:600,color:C.tl,marginBottom:12,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>◉ Routing Flow</div>
          <div style={{padding:14,background:C.s1,borderRadius:5}}>
            {[
              {l:"Request arrives",desc:"Form submission",c:C.bl},
              {l:"Regex Classifier",desc:"Instant · free · covers 60% with ≥90% confidence",c:C.tl},
              {l:"Claude Fallback",desc:"When regex confidence < 90%, real LLM classifies",c:C.em},
              {l:"Deflection Check",desc:"KB hit? → auto-answer, no ticket",c:C.gn},
              {l:"Routing Decision",desc:"Auto-resolve · team assign · escalate",c:C.am},
              {l:"Persist + SLA Start",desc:"Ticket saved to window.storage · clock starts",c:C.pp},
            ].map((s,i)=><div key={i} style={{display:"flex",gap:12,alignItems:"flex-start",paddingBottom:i<5?12:0,position:"relative"}}>
              <div style={{width:24,height:24,borderRadius:"50%",background:s.c+"22",border:`1px solid ${s.c}`,color:s.c,display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,fontWeight:700,fontFamily:M,flexShrink:0,position:"relative",zIndex:1}}>{i+1}</div>
              {i<5&&<div style={{position:"absolute",left:12,top:24,bottom:0,width:1,background:C.br}}/>}
              <div style={{flex:1,paddingTop:2}}>
                <div style={{fontSize:12,color:C.t1,fontWeight:600}}>{s.l}</div>
                <div style={{fontSize:10.5,color:C.t3,marginTop:2}}>{s.desc}</div>
              </div>
            </div>)}
          </div>
          <div style={{fontSize:10,color:C.t4,marginTop:10,fontFamily:M,letterSpacing:.5,textAlign:"center"}}>Select a rule from the left to see details</div>
        </Card>}
      </div>
    </div>
  </div>;
}

// ── Self-Service (real KB — derived from AGENT_KB) ───────────────────
// Reads the same knowledge base the FAQ agent answers from (one source
// of truth). Stats are real: article/category counts come from the KB
// itself; FAQ activity comes from /api/intake/agent-metrics. No
// fabricated resolution / deflection numbers.
function SelfServeTab({onFileTicket}){
  const phone=useIsNarrow(640); // W4-3 — tiles reflow on phones
  const[q,setQ]=useState("");
  const[catFilter,setCatFilter]=useState(null);
  const[sel,setSel]=useState(null);
  const[faqMetric,setFaqMetric]=useState(undefined); // undefined=loading, null=no data

  // Real FAQ-agent activity over the last 7 days (deflection-eligible
  // answers the agent produced + its average confidence).
  useEffect(()=>{
    let mounted=true;
    fetch("/api/intake/agent-metrics?days=7")
      .then(r=>r.ok?r.json():null)
      .then(d=>{ if(!mounted) return;
        const m=d&&Array.isArray(d.agents)?d.agents.find(a=>a.agentId==="faq-agent"):null;
        setFaqMetric(m||null);
      })
      .catch(()=>{ if(mounted) setFaqMetric(null); });
    return()=>{ mounted=false; };
  },[]);

  const results=useMemo(()=>{
    let list=SELF_SERVE_ARTICLES;
    if(catFilter) list=list.filter(t=>t.cat===catFilter);
    if(q){
      const qq=q.toLowerCase();
      list=list.filter(t=>t.q.toLowerCase().includes(qq)||t.cat.toLowerCase().includes(qq)||t.answer.toLowerCase().includes(qq)||t.source.toLowerCase().includes(qq));
    }
    return list;
  },[q,catFilter]);

  const faqAnswers=faqMetric&&typeof faqMetric.produced==="number"?faqMetric.produced:null;
  const faqConf=faqMetric&&typeof faqMetric.avgConfidence==="number"?Math.round(faqMetric.avgConfidence*100):null;
  const fmt=v=>faqMetric===undefined?"…":(v==null?"—":v);

  return <div>
    <div style={{display:"grid",gridTemplateColumns:phone?"repeat(2,1fr)":"repeat(4,1fr)",gap:10,marginBottom:14}}>
      {[
        {l:"KB Articles",v:SELF_SERVE_ARTICLES.length,c:C.tl,sub:"From the legal playbook"},
        {l:"Categories",v:SELF_SERVE_CATEGORIES.length,c:C.pp,sub:"Coverage areas"},
        {l:"FAQ Answers · 7d",v:fmt(faqAnswers),c:C.gn,sub:"Drafted by the FAQ agent"},
        {l:"FAQ Confidence",v:faqConf==null?fmt(null):faqConf+"%",c:C.cy,sub:"Avg · last 7 days"},
      ].map((s,i)=><div key={i} style={{padding:14,background:C.cd,border:`1px solid ${C.br}`,animation:`fu .25s ease ${i*40}ms both`}}>
        <div style={{fontSize:10,fontFamily:M,color:C.t3,letterSpacing:1.5,textTransform:"uppercase",marginBottom:4}}>{s.l}</div>
        <div style={{fontSize:32,fontFamily:SR,fontWeight:400,color:s.c,lineHeight:1}}>{s.v}</div>
        <div style={{fontSize:10,color:C.t4,marginTop:4,fontFamily:M}}>{s.sub}</div>
      </div>)}
    </div>

    {/* Quick legal questions now live in ONE Legal — the AI command bar at the
        top of every screen — so there's a single AI front door instead of a
        panel duplicated per module. */}
    <div style={{
      border: `1px solid ${C.cy}55`,
      background: `linear-gradient(180deg, ${C.cy}0a, transparent)`,
      borderRadius: 6, padding: "12px 16px", marginBottom: 14,
      display: "flex", alignItems: "center", gap: 10,
    }}>
      <span style={{
        fontSize: 8.5, fontFamily: M, letterSpacing: 1.5, color: C.cy,
        padding: "2px 6px", border: `1px solid ${C.cy}55`, borderRadius: 3,
        textTransform: "uppercase", fontWeight: 700, whiteSpace: "nowrap",
      }}>◎ AI</span>
      <span style={{ fontSize: 12.5, fontFamily: SR, color: C.t1, lineHeight: 1.5 }}>
        Have a quick legal question? Ask <em style={{ color: C.cy, fontStyle: "italic" }}>ONE Legal</em> in
        the command bar at the top of any screen — it answers from the same playbook and
        can hand off to a ticket when an attorney should weigh in.
      </span>
    </div>

    <Card style={{marginBottom:14}}>
      <div style={{fontSize:11,fontWeight:600,color:C.tl,marginBottom:10,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>◎ Ask Before You Ticket</div>
      <div style={{position:"relative"}}>
        <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search the legal knowledge base — try 'nda', 'sanctions', 'payment terms'..." style={{...inputStyle,fontSize:13,padding:"12px 14px 12px 38px"}}/>
        <span style={{position:"absolute",left:12,top:"50%",transform:"translateY(-50%)",fontSize:15,color:C.t4}}>🔍</span>
      </div>
      <div style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:10}}>
        <span onClick={()=>setCatFilter(null)} style={{fontSize:10,fontFamily:M,padding:"4px 10px",borderRadius:12,cursor:"pointer",border:`1px solid ${catFilter===null?C.tl:C.br}`,background:catFilter===null?C.tl+"22":"transparent",color:catFilter===null?C.tl:C.t3}}>All</span>
        {SELF_SERVE_CATEGORIES.map(cat=><span key={cat} onClick={()=>setCatFilter(cat===catFilter?null:cat)} style={{fontSize:10,fontFamily:M,padding:"4px 10px",borderRadius:12,cursor:"pointer",border:`1px solid ${catFilter===cat?C.pp:C.br}`,background:catFilter===cat?C.pp+"22":"transparent",color:catFilter===cat?C.pp:C.t3}}>{cat}</span>)}
      </div>
      <div style={{fontSize:10,color:C.t4,marginTop:8,fontFamily:M,letterSpacing:.5}}>{results.length} article{results.length===1?"":"s"} · Aurora AI reads your query and returns the best match</div>
    </Card>

    <div style={{display:"grid",gridTemplateColumns:sel?"1fr 1.3fr":"1fr",gap:14}}>
      <Card>
        <div style={{fontSize:11,fontWeight:600,color:C.cy,marginBottom:12,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>▤ Knowledge Base Articles</div>
        {results.length===0?<div style={{padding:"30px 10px",textAlign:"center",color:C.t4,fontSize:11,fontFamily:M}}>No matches — submit a legal ticket instead →</div>:results.map((t,i)=><div key={i} onClick={()=>setSel(t)} style={{padding:"11px 12px",background:sel===t?C.cdH:C.s1,border:`1px solid ${sel===t?C.tl:C.br}`,borderRadius:4,marginBottom:6,cursor:"pointer",animation:`fu .2s ease ${i*30}ms both`,transition:"all .15s"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
            <Pill t={t.cat} c={C.pp}/>
            <span style={{fontSize:9.5,color:C.t4,fontFamily:M,fontWeight:600}}>{t.source}</span>
          </div>
          <div style={{fontSize:12,color:C.t1,fontWeight:600,marginBottom:3,lineHeight:1.4}}>{t.q}</div>
          <div style={{fontSize:10,color:C.t4,lineHeight:1.4,overflow:"hidden",textOverflow:"ellipsis",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical"}}>{t.answer}</div>
        </div>)}
      </Card>

      {sel&&<Card d={0} style={{borderLeft:`3px solid ${C.tl}`}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
          <div style={{fontSize:11,fontWeight:600,color:C.tl,letterSpacing:1.2,fontFamily:M,textTransform:"uppercase"}}>◎ Article Detail</div>
          <span onClick={()=>setSel(null)} style={{fontSize:14,color:C.t4,cursor:"pointer"}}>✕</span>
        </div>
        <Pill t={sel.cat} c={C.pp}/>
        <div style={{fontSize:17,color:C.t1,fontWeight:400,fontFamily:SR,marginTop:8,marginBottom:12,lineHeight:1.3}}>{sel.q}</div>
        <div style={{padding:14,background:C.gnG,borderRadius:4,borderLeft:`3px solid ${C.gn}`,marginBottom:12}}>
          <div style={{fontSize:9,color:C.gn,textTransform:"uppercase",letterSpacing:1.5,fontFamily:M,marginBottom:5,fontWeight:600}}>Answer</div>
          <div style={{fontSize:12,color:C.t1,lineHeight:1.65}}>{sel.answer}</div>
        </div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:12}}>
          <div style={{padding:10,background:C.s1,borderRadius:4,textAlign:"center"}}><div style={{fontSize:9,color:C.t3,textTransform:"uppercase",letterSpacing:1,fontFamily:M,marginBottom:3}}>Category</div><div style={{fontSize:12,color:C.pp,fontFamily:M,paddingTop:4,lineHeight:1.3}}>{sel.cat}</div></div>
          <div style={{padding:10,background:C.s1,borderRadius:4,textAlign:"center"}}><div style={{fontSize:9,color:C.t3,textTransform:"uppercase",letterSpacing:1,fontFamily:M,marginBottom:3}}>Source</div><div style={{fontSize:11,color:C.t1,fontFamily:M,paddingTop:4,lineHeight:1.3}}>{sel.source}</div></div>
        </div>
        <div style={{fontSize:10,color:C.t4,fontFamily:M,lineHeight:1.5}}>Still need help? <span onClick={()=>onFileTicket&&onFileTicket(sel.q)} style={{color:C.tl,cursor:"pointer",textDecoration:"underline"}}>File a ticket</span> — the FAQ agent will answer from this same playbook entry.</div>
      </Card>}
    </div>
  </div>;
}

// ══════════════════════════════════════════════════
// MAIN MODULE — IntakeView
// Tabs: My Work, Inbox, Triage Cockpit, New Request, SLA, Routing,
// Self-Service, Agents
// ══════════════════════════════════════════════════
export function IntakeView(){
  const[tab,setTab]=useState("cockpit"); // default to Cockpit — v8 showcase
  const[sel,setSel]=useState(null);      // used by Inbox tab for drill-in
  const[showSettings,setShowSettings]=useState(false);
  const[prefillDesc,setPrefillDesc]=useState(""); // pre-fill from Ask Aurora "File a ticket"

  const agentSettingsHook=useAgentSettings();
  const store=useTicketStore(agentSettingsHook.settings);
  const cockpit=useCockpitState();
  const log=useAgentLog();

  // P2a — DB-backed routing rules, fetched once here so the tab
  // count badge and the RoutingTab share one request.
  const[routingRules,setRoutingRules]=useState(null);
  const[routingError,setRoutingError]=useState(null);
  // Editor-mode dependencies: the assignee directory (shared with the
  // Cockpit's reassign picker) and the session permission gate so the
  // editor + delete affordances only render for admins.
  const[routingAssignees,setRoutingAssignees]=useState([]);
  const routingSession=useCurrentUser();
  const canManageRouting=routingSession?.has?.("admin:manage_users")||false;

  // W1-1 — staff land on My Work by default (one screen per persona).
  // Applies once, after the session resolves, and only if the user
  // hasn't already navigated away from the initial default.
  const defaultTabApplied=useRef(false);
  useEffect(()=>{
    if(defaultTabApplied.current||!routingSession?.user) return;
    defaultTabApplied.current=true;
    const staff=routingSession.has?.("intake:read_all_tickets");
    const requesterTabs=["new","myrequests","selfserve"];
    setTab(t=>{
      if(t==="cockpit") return staff?"mywork":"myrequests"; // untouched default
      if(!staff&&!requesterTabs.includes(t)) return "myrequests"; // hidden for this role
      return t;
    });
  },[routingSession]);

  // Deep link from My Work rows into the ticket (Inbox drill-in).
  const openTicketById=useCallback((id)=>{
    setSel(id); // Inbox sel is the ticket ID; IntakeDetail resolves it.
    setTab("inbox");
  },[]);

  // Deep link from the Command Console: ?intakeTicket=<id> opens that filed
  // ticket's detail on mount (the console navigates here after routing a
  // request), then strips the param so a refresh doesn't reopen it.
  useEffect(()=>{
    try{
      const p=new URLSearchParams(window.location.search);
      const tid=p.get("intakeTicket");
      if(tid){
        openTicketById(tid);
        const u=new URL(window.location.href);
        u.searchParams.delete("intakeTicket");
        window.history.replaceState({},"",u);
      }
    }catch{ /* URL API unavailable — no deep link */ }
  },[openTicketById]);
  useEffect(()=>{
    let mounted=true;
    fetch("/api/intake/routing-rules")
      .then(r=>{ if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d=>{ if(mounted) setRoutingRules(d.rules||[]); })
      .catch(e=>{ if(mounted) setRoutingError(String(e.message||e)); });
    fetch("/api/intake/assignees")
      .then(r=>r.ok?r.json():{assignees:[]})
      .then(d=>{ if(mounted) setRoutingAssignees(d.assignees||[]); })
      .catch(()=>{ /* editor still usable without an assignee list */ });
    return()=>{ mounted=false; };
  },[]);
  const onRuleUpdated=useCallback((rule)=>{
    setRoutingRules(prev=>prev?prev.map(r=>r.id===rule.id?rule:r):prev);
  },[]);
  const onRuleCreated=useCallback((rule)=>{
    setRoutingRules(prev=>prev?[...prev,rule].sort((a,b)=>(a.evalOrder??100)-(b.evalOrder??100)):[rule]);
  },[]);
  const onRuleDeleted=useCallback((id)=>{
    setRoutingRules(prev=>prev?prev.filter(r=>r.id!==id):prev);
  },[]);

  // W1-4 — role-shaped navigation (issue #106). Requesters see only
  // their three surfaces; staff see Work | File | Insights groups
  // (thin dividers); admin config appends behind its own divider.
  // While the session resolves we show the staff set (sans admin) so
  // the majority persona never sees a layout flash.
  const isStaffNav=routingSession?.user?routingSession.has?.("intake:read_all_tickets"):true;
  const tabs=isStaffNav?[
    {id:"mywork",label:"My Work",icon:"☰"},
    {id:"inbox",label:"Inbox",icon:"◉"},
    {id:"cockpit",label:"Triage Cockpit",icon:"⌘"},
    {divider:true},
    {id:"new",label:"New Request",icon:"＋"},
    {id:"myrequests",label:"My Requests",icon:"◍"},
    {id:"selfserve",label:"Self-Service",icon:"◈",count:SELF_SERVE_ARTICLES.length},
    {divider:true},
    {id:"sla",label:"SLA Dashboard",icon:"◔"},
    {id:"operations",label:"Time & Motion",icon:"⧗"},
    {id:"poolops",label:"Pool Ops",icon:"⛁"},
    // Smart Routing tab retired from the nav — the governance ladder
    // (Workflow Designer) is the routing brain now: it owns which agent
    // runs at which step, per-step SLA, and per-step approver. The rule
    // engine stays dormant behind the scenes (schema + admin API kept)
    // so it can be re-surfaced if a tenant ever needs org-policy rules;
    // it no longer fires spuriously on document text (see rules.ts).
    ...(canManageRouting?[
      {divider:true},
      {id:"teams",label:"Teams",icon:"◪"},
      {id:"pipelines",label:"Workflows",icon:"⛓"},
      {id:"agents-console",label:"Agents",icon:"◉"},
    ]:[]),
  ]:[
    {id:"new",label:"New Request",icon:"＋"},
    {id:"myrequests",label:"My Requests",icon:"◍"},
    {id:"selfserve",label:"Self-Service",icon:"◈",count:SELF_SERVE_ARTICLES.length},
  ];

  const awaiting=store.tickets.filter(isAwaitingTriage).length;

  if(store.loading) return <div style={{padding:40,textAlign:"center",color:C.t3,fontFamily:M,fontSize:12,letterSpacing:1}}>
    ◎ LOADING OneLegal LEGAL INTAKE …
  </div>;

  return <div>
    {showSettings&&<AgentSettingsPanel onClose={()=>setShowSettings(false)} settings={agentSettingsHook.settings} toggle={agentSettingsHook.toggle} log={log}/>}

    {/* Aurora eyebrow + title */}
    <div style={{marginBottom:16,display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:20,flexWrap:"wrap"}}>
      <div>
        <div style={{fontSize:10,fontFamily:M,letterSpacing:2,color:C.cy,textTransform:"uppercase",marginBottom:4}}>OPERATIONS · LEGAL · INTAKE</div>
        <div style={{fontSize:24,fontFamily:SR,color:C.t1,fontWeight:400,lineHeight:1.2}}>Mission control for every legal request — <em style={{color:C.cy,fontStyle:"italic"}}>triaged, drafted, resolved</em></div>
        <div style={{fontSize:11,color:C.t3,marginTop:4,fontFamily:M}}>Intake Copilot · Triage Cockpit · Agent Layer · persistent store · hybrid AI triage</div>
      </div>
      <div style={{display:"flex",gap:8,alignItems:"center",flexShrink:0}}>
        {awaiting>0&&<Pill t={`${awaiting} AWAITING TRIAGE`} c={C.am}/>}
        <ViewAsSwitcher/>
        <div style={{fontSize:9.5,fontFamily:M,color:C.gn,letterSpacing:1,textTransform:"uppercase",display:"flex",alignItems:"center",gap:5}}><Dot c={C.gn} p/>Storage · Synced</div>
        <div onClick={()=>setShowSettings(true)} title="Agent settings" style={{padding:"5px 10px",border:`1px solid ${C.br}`,color:C.t2,fontSize:9,fontFamily:M,letterSpacing:1,cursor:"pointer",textTransform:"uppercase",display:"flex",alignItems:"center",gap:5,transition:"all .12s"}} onMouseEnter={e=>{e.currentTarget.style.borderColor=C.pp;e.currentTarget.style.color=C.pp}} onMouseLeave={e=>{e.currentTarget.style.borderColor=C.br;e.currentTarget.style.color=C.t2}}>⚙ Agents</div>
        <div onClick={()=>{if(window.confirm("Reset all intake data (tickets, agent log, cockpit state, Copilot transcripts)?"))store.resetToSeed()}} style={{padding:"5px 10px",border:`1px solid ${C.br}`,color:C.t3,fontSize:9,fontFamily:M,letterSpacing:1,cursor:"pointer",textTransform:"uppercase"}} onMouseEnter={e=>{e.currentTarget.style.borderColor=C.am;e.currentTarget.style.color=C.am}} onMouseLeave={e=>{e.currentTarget.style.borderColor=C.br;e.currentTarget.style.color=C.t3}}>↻ Reset Demo</div>
      </div>
    </div>

    {/* Tab bar — W4-4: a nav landmark; every tab is focusable and
        Enter/Space-operable; the active one carries aria-current. */}
    <nav aria-label="Intake sections" style={{display:"flex",gap:2,marginBottom:14,borderBottom:`1px solid ${C.br}`,overflowX:"auto",flexWrap:"wrap"}}>
      {tabs.map((t,ti)=>{
        if(t.divider) return <div key={`div-${ti}`} aria-hidden="true" style={{width:1,alignSelf:"stretch",background:C.br,margin:"7px 5px"}}/>;
        const active=tab===t.id;
        return <div key={t.id} {...pressable(()=>{setTab(t.id);setSel(null)},`${t.label} section`)} aria-current={active?"page":undefined} style={{padding:"8px 14px",borderBottom:`2px solid ${active?C.cy:"transparent"}`,cursor:"pointer",transition:"all .15s",fontFamily:M,fontSize:10.5,letterSpacing:1.2,textTransform:"uppercase",color:active?C.cy:C.t3,fontWeight:active?600:400,display:"flex",alignItems:"center",gap:6,marginBottom:-1,whiteSpace:"nowrap"}} onMouseEnter={e=>{if(!active)e.currentTarget.style.color=C.t1}} onMouseLeave={e=>{if(!active)e.currentTarget.style.color=C.t3}}>
          <span style={{fontSize:12}}>{t.icon}</span>{t.label}
          {t.count!==undefined&&<span style={{fontSize:9,padding:"1px 5px",background:active?C.cy+"22":C.br+"44",color:active?C.cy:C.t3,borderRadius:2,fontFamily:M}}>{t.count}</span>}
          {t.id==="cockpit"&&awaiting>0&&<span style={{fontSize:9,color:C.am,fontFamily:M,fontWeight:700}}>·{awaiting}</span>}
        </div>;
      })}
    </nav>

    {/* v8 tabs — one boundary around the whole region (key resets it
        on tab switch) so a crashed tab degrades to a contained fallback
        while the nav + header keep working (W4-1). */}
    <PanelBoundary key={tab} label={`The ${tab} view`}>
    {tab==="mywork"&&<MyWorkTab onOpenTicket={openTicketById} userName={routingSession?.user?.name}/>}
    {tab==="myrequests"&&<MyRequestsTab onFileNew={()=>setTab("new")}/>}
    {tab==="cockpit"&&<CockpitTab store={store} cockpit={cockpit}/>}
    {tab==="new"&&<NewRequestV8 store={store} goToInbox={()=>setTab("inbox")} goToCockpit={()=>setTab("cockpit")} goToMyRequests={()=>setTab("myrequests")} settings={agentSettingsHook.settings} prefillDesc={prefillDesc}/>}

    {/* v7.2 preserved tabs */}
    {tab==="inbox"&&<InboxTab store={store} sel={sel} setSel={setSel}/>}
    {tab==="sla"&&<SLATab store={store}/>}
    {tab==="operations"&&<OperationsTab/>}
    {tab==="poolops"&&<PoolOpsTab/>}
    {tab==="routing"&&<RoutingTab rules={routingRules} loading={routingRules===null&&!routingError} error={routingError} onRuleUpdated={onRuleUpdated} onRuleCreated={onRuleCreated} onRuleDeleted={onRuleDeleted} assignees={routingAssignees} canManage={canManageRouting}/>}
    {tab==="teams"&&<TeamsTab canManage={canManageRouting}/>}
    {tab==="pipelines"&&<WorkflowsTab canManage={canManageRouting}/>}
    {tab==="agents-console"&&<AgentsConsoleTab canManage={canManageRouting} settings={agentSettingsHook.settings} toggle={agentSettingsHook.toggle}/>}
    {tab==="selfserve"&&<SelfServeTab onFileTicket={(draft)=>{setPrefillDesc(draft||"");setTab("new");}}/>}
    </PanelBoundary>
  </div>;
}


// ══════════════════════════════════════════════════
