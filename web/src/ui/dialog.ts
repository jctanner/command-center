import {dialogClose} from '../dialog-close';
import './tokens.css';

export function button(text:string, action?:()=>void, variant:'secondary'|'primary'|'danger'='secondary'){
  const b=document.createElement('button');
  b.textContent=text;
  b.type='button';
  b.className='ui-button ui-'+variant;
  if(action)b.onclick=action;
  return b;
}

export function field(label:string, control:HTMLElement){
  const wrap=document.createElement('label');
  const check=control instanceof HTMLInputElement && control.type==='checkbox';
  wrap.className=check?'ui-check':'ui-field';
  if(check)wrap.append(control,label);
  else wrap.append(label,control);
  return wrap;
}

export function disclosure(title:string,...contents:HTMLElement[]){
  const details=document.createElement('details'), summary=document.createElement('summary');
  details.className='ui-fold';
  summary.textContent=title;
  details.append(summary,...contents);
  return details;
}

export function actionBar(...items:HTMLElement[]){
  const bar=document.createElement('div');
  bar.className='ui-actions';
  bar.append(...items);
  return bar;
}

export function heading(title:string, dismiss:()=>void){
  const head=document.createElement('div'), h=document.createElement('h2');
  head.className='ui-heading';
  h.textContent=title;
  head.append(h,dialogClose(dismiss));
  return head;
}

// Keep one native form around all three zones so Enter and constraint
// validation work even when the body scrolls independently.
export function dialogShell(dialog:HTMLDialogElement, title:string, size:'compact'|'form'|'workspace',
                            form:HTMLFormElement, body:HTMLElement, actions:HTMLElement, dismiss:()=>void){
  dialog.classList.add('ui-dialog');
  dialog.dataset.size=size;
  dialog.setAttribute('aria-label',title);
  const head=heading(title,dismiss);
  body.classList.add('ui-body');
  form.classList.add('ui-shell');
  form.replaceChildren(head,body,actions);
  dialog.replaceChildren(form);
  dialog.oncancel=e=>{e.preventDefault();dismiss()};
  return head.querySelector('button')!;
}

function snapshot(root:HTMLElement){
  return JSON.stringify(Array.from(root.querySelectorAll('input,textarea,select'),n=>
    n instanceof HTMLInputElement && n.type==='checkbox'?n.checked:(n as HTMLInputElement).value));
}

export function editor(dialog:HTMLDialogElement,title:string,form:HTMLFormElement,save:HTMLButtonElement,status:HTMLElement){
  const body=document.createElement('div');
  body.className='ui-fields';
  body.append(...Array.from(form.childNodes));
  const initial=snapshot(body);
  let asking=false;
  const dismiss=async()=>{
    if(save.disabled||asking)return;
    if(snapshot(body)!==initial){
      asking=true;
      const discard=await confirmAction('Your edits will be lost.', 'Discard changes', 'Discard unsaved changes?',true);
      asking=false;
      if(!discard||save.disabled)return;
    }
    dialog.close();
  };
  const cancel=button('Cancel',dismiss);
  save.className='ui-button ui-primary';
  save.type='submit';
  status.classList.add('ui-feedback');
  const close=dialogShell(dialog,title,'form',form,body,actionBar(status,cancel,save),dismiss);
  body.addEventListener('invalid',e=>{
    const target=e.target as HTMLElement;
    target.closest('details')?.setAttribute('open','');
  },true);
  dialog.showModal();
  body.querySelector<HTMLElement>('input,select,textarea')?.focus({preventScroll:true});
  return (busy:boolean)=>{
    body.inert=busy;
    save.disabled=cancel.disabled=close.disabled=busy;
  };
}

export function confirmAction(message:string,action='Continue',title='Confirm action',danger=false){
  return ask(title,message,action,undefined,danger).then(value=>value!==null);
}
let sequence=0;
export function ask(title:string,message:string,action:string,initial?:string,danger=false,notice=false){
  return new Promise<string|null>(resolve=>{
    const dialog=document.createElement('dialog'),form=document.createElement('form'),body=document.createElement('div');
    const text=document.createElement('p');
    text.id='ui-description-'+(++sequence);
    dialog.setAttribute('aria-describedby',text.id);
    text.textContent=message;
    body.append(text);
    const input=document.createElement('input');
    if(initial!==undefined){
      input.value=initial;
      input.setAttribute('aria-label',title);
      body.append(input);
    }
    let answer:string|null=null;
    const cancel=button('Cancel',()=>dialog.close());
    cancel.hidden=notice;
    const submit=button(action,undefined,danger?'danger':'primary');
    submit.type='submit';
    dialogShell(dialog,title,'compact',form,body,actionBar(cancel,submit),()=>dialog.close());
    form.onsubmit=e=>{e.preventDefault();answer=input.value;dialog.close()};
    dialog.onclose=()=>{dialog.remove();resolve(answer)};
    document.body.append(dialog);
    (initial!==undefined?input:notice?submit:cancel).autofocus=true;
    dialog.showModal();
    if(initial!==undefined)input.select();
  });
}
export function notify(message:string){return ask('Command Center',message,'OK',undefined,false,true)}

// For existing tools that own their focus, cancel and busy handlers. Reuse
// their buttons so the shell cannot bypass a guarded action or its receipt.
export function panel(dialog:HTMLDialogElement, title:HTMLElement, contents:HTMLElement[],
                      cancel:HTMLButtonElement, actions:HTMLElement[], size:'compact'|'form'|'workspace'='form',
                      shell:HTMLElement=document.createElement('div')){
  dialog.classList.add('ui-dialog');
  dialog.dataset.size=size;
  const body=document.createElement('div');
  shell.className='ui-shell';
  body.className='ui-body';
  body.append(...contents);
  const head=heading('',()=>cancel.click());
  head.firstElementChild!.replaceWith(title);
  shell.replaceChildren(head,body,actionBar(...actions));
  dialog.replaceChildren(shell);
}

export function sourceSettings(dialog:HTMLDialogElement,title:string,host:HTMLSelectElement,
                               project:HTMLInputElement,status:HTMLElement,save:HTMLButtonElement,
                               explanation?:HTMLElement,closeLabel='Cancel'){
  const body=document.createElement('div'),form=document.createElement('form');
  const dismiss=()=>dialog.close();
  body.className='ui-fields';
  if(explanation)body.append(explanation);
  body.append(field('Machine',host),field('Personal-assistant project directory',project));
  status.className='ui-feedback';
  status.setAttribute('role','status');
  save.classList.add('ui-primary');
  dialogShell(dialog,title,'form',form,body,actionBar(status,button(closeLabel,dismiss),save),dismiss);
  form.onsubmit=e=>e.preventDefault();
  return form;
}
