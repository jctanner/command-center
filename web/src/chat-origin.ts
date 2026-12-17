export type Origin={
 wake?:{events:{kind:string;worker?:string;decision?:string;schedule_id?:string;scheduled_launch?:string;reply_cursor?:string}[];acknowledged:boolean};
 sender?:{name?:string;host:string;instance:string};
};
export function automatedRow(row:HTMLElement,{wake,sender}:Origin,text:string,when?:string){
 if(!wake&&!sender)return;
 const key=JSON.stringify([wake,sender,when]);
 if(row.dataset.origin===key&&row.querySelector('details'))return;
 const details=document.createElement('details'),summary=document.createElement('summary');
 details.open=row.querySelector('details')?.open??!wake;
 if(wake){
  const parts=wake.events.map(e=>e.kind==='workflow.exception'?'Markov watch needs review':e.kind==='decision.answered'?e.decision+' answered':
    (e.worker||'Worker')+({'approval.requested':' needs approval','worker.completed':' completed','worker.stalled':' may be stalled','worker.reply':' replied'}[e.kind]||' updated'));
  summary.textContent=['⚡ Command Center wake',parts.length+(parts.length===1?' event':' events'),parts.slice(0,3).join(', '),parts.length>3?'+'+(parts.length-3):'',wake.acknowledged?'Acknowledged':''].filter(Boolean).join(' · ');
  for(const event of wake.events){
   const {schedule_id,scheduled_launch,reply_cursor}=event;
   if(event.kind!=='worker.reply'||!schedule_id||!scheduled_launch||!reply_cursor)continue;
   const report=document.createElement('details'),title=document.createElement('summary'),content=document.createElement('pre');
   title.textContent=(event.worker||'Scheduled worker')+' · Final reply';
   report.className='schedule-report';report.append(title,content);details.append(report);
   let loaded=false,busy=false;
   report.ontoggle=async()=>{
    if(!report.open||loaded||busy)return;
    busy=true;content.textContent='Loading saved reply…';
    try{
     const res=await fetch('/api/v1/schedules/'+encodeURIComponent(schedule_id)+'/runs?launch_id='+encodeURIComponent(scheduled_launch),{cache:'no-store'});
     if(!res.ok)throw Error();
     const [run]=await res.json(),reply=run?.final_reply;
     if(run?.launch_id!==scheduled_launch||reply?.cursor!==reply_cursor){
      content.textContent='No saved reply for this event yet. Check the live agent or reopen to refresh.';return;
     }
     content.textContent=reply.text+(reply.truncated?'\n[Excerpt · see native history]':'');loaded=true;
    }catch{content.textContent='Could not load the report. Reopen to retry.'}
    finally{busy=false}
   };
  }
  if(parts.length>3){const rest=document.createElement('div');rest.textContent=parts.slice(3).join(', ');details.append(rest);}
 }else summary.textContent='↳ '+(sender!.name||'Agent message')+' · '+sender!.host+' · '+sender!.instance.slice(0,8);
 const body=document.createElement('div');body.textContent=text;
 if(when){const time=document.createElement('small');time.textContent=when;details.append(time);}
 details.prepend(summary);details.append(body);
 row.classList.remove('user');row.classList.add('automated-turn');row.dataset.origin=key;
 row.replaceChildren(details);
}
