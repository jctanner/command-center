// Signing stays in the browser. Enrollment requires an operator to pin the public key.
type Side={host:string;path:string;connection_revision:string};
export type CopyPreview={
 source_name:string;destination_name:string;create:string[];expires:number;challenge:string;
 request:{id:string;source:Side;destination:Side;sha256:string;size:number;route:string};
};
type Identity={privateKey:CryptoKey;publicKey:string};
const base64=(data:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(data)));

function database():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('cc-transfer-key',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('keys');
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
 });
}
async function store(value?:Identity):Promise<Identity|undefined>{
 const db=await database();
 try{
  return await new Promise<Identity|undefined>((resolve,reject)=>{
   const tx=db.transaction('keys',value?'readwrite':'readonly');
   const keys=tx.objectStore('keys');
   const req=value?keys.add(value,'approver'):keys.get('approver');
   tx.oncomplete=()=>resolve(value??req.result);
   tx.onabort=()=>reject(tx.error);
  });
 }finally{db.close()}
}
function action(label:string,run:()=>void){
 const b=document.createElement('button');b.type='button';b.textContent=label;
 b.onclick=e=>{
  if(e.isTrusted&&window.top===window&&navigator.userActivation.isActive)run();
 };
 return b;
}
function message(copy:CopyPreview,choice:string){
 const r=copy.request,a=r.source,b=r.destination;
 return new TextEncoder().encode(JSON.stringify([
  'cc-file-copy-v1',choice,copy.challenge,copy.expires,r.id,r.route,
  copy.source_name,a.host,a.connection_revision,a.path,
  copy.destination_name,b.host,b.connection_revision,b.path,r.size,r.sha256,copy.create
 ]));
}
export function transferControls(copy?:CopyPreview,changed?:()=>void){
 const node=document.createElement('div');node.className='cmd-transfer-controls';
 const info=document.createElement('p');info.setAttribute('role','status');
 const controls=document.createElement('div');controls.className='cmd-actions';
 node.append(info,controls);
 if(!isSecureContext||!crypto.subtle||window.top!==window){
  info.textContent='Open CC directly on HTTPS or localhost to manage file copies.';return node;
 }
 const failed=()=>{info.textContent='Browser key unavailable. Check Ed25519 support, storage and connection.'};
 async function showKey(){
  const key=await store();
  if(!key){
   info.textContent='Set up a signing key once in this browser. The private key stays here.';
   const setup=action('Create browser key',async()=>{
    setup.disabled=true;
    try{
     const pair=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']) as CryptoKeyPair;
     await store({privateKey:pair.privateKey,publicKey:base64(await crypto.subtle.exportKey('raw',pair.publicKey))});
     controls.replaceChildren();await showKey();
    }catch{failed()}
   });
   controls.append(setup);return;
  }
  const result=await fetch('/api/v1/transfers/browser-keys',{cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!result.ok)throw Error();
  const trusted=(await result.json() as string[]).includes(key.publicKey);
  if(!trusted||!copy){
   const code=document.createElement('code');code.textContent=key.publicKey;
   info.textContent=trusted?'Trusted browser · public key':'Pin this public key on the CC host, then restart CC and reopen Decisions.';
   controls.append(code);return;
  }
  const request=copy;
  if(key.privateKey.extractable)throw Error();
  info.textContent='Signed by this browser when you choose. One file only.';
  let submitted=false;
  async function send(choice:'confirm'|'decline'){
   if(submitted||!node.isConnected||!node.getClientRects().length)return;
   if(Date.now()>=request.expires*1000){info.textContent='Preview expired.';controls.replaceChildren();return}
   submitted=true;controls.replaceChildren();info.textContent='Signing…';
   const url='/api/v1/transfers/'+request.request.id;
   try{
    const signature=base64(await crypto.subtle.sign('Ed25519',key!.privateKey,message(request,choice)));
    const response=await fetch(url+'/start',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({action:choice,public_key:key!.publicKey,signature}),signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error();
    let receipt=await response.json();
    changed?.();
    while(receipt.state==='copying'&&node.isConnected&&node.getClientRects().length){
     info.textContent='Copying… Checking the receipt.';
     await new Promise(resolve=>setTimeout(resolve,1000));
     const check=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(10000)});
     if(!check.ok)throw Error();
     receipt=await check.json();
    }
    info.textContent=({verified:'Copied and verified.',declined:'Copy declined.',expired:'Preview expired.',not_published:'File was not published. Check the receipt.'} as Record<string,string>)[receipt.state]??'Inspect the receipt before any further action.';
   }catch{
    info.textContent='Confirmation could not be verified. Check the original receipt. Do not retry.';
   }
  }
  const confirm=action('Confirm one copy',()=>void send('confirm'));confirm.className='cmd-primary';
  controls.append(confirm,action('Decline',()=>void send('decline')));
 }
 void showKey().catch(failed);
 return node;
}
