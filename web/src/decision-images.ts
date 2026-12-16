export type DecisionImage={
 title:string;alt:string;host?:string;path?:string;export_id?:string;
 snapshot:{sha256:string;source_sha256:string;width:number;height:number};
};

function control(label:string){
 const button=document.createElement('button');
 button.type='button';button.textContent=label;return button;
}

function enlarge(image:DecisionImage,url:string,parent:HTMLDialogElement){
 const dialog=document.createElement('dialog'),bar=document.createElement('header');
 const title=document.createElement('strong'),close=control('Close'),zoom=control('Actual size');
 const view=document.createElement('div'),picture=document.createElement('img'),caption=document.createElement('footer');
 dialog.className='decision-lightbox';
 dialog.setAttribute('aria-label',image.title);
 title.textContent=image.title;
 picture.alt=image.alt;picture.src=url;
 picture.onerror=()=>{view.textContent='Full image unavailable. '+image.alt;zoom.disabled=true};
 caption.textContent=image.alt+' · '+image.snapshot.width+' × '+image.snapshot.height+' · '+
   (image.export_id?'Whiteboard export '+image.export_id:image.host+' · '+image.path);
 const toggle=()=>{
  const actual=view.classList.toggle('actual');
  zoom.textContent=actual?'Fit image':'Actual size';
  view.scrollTo(0,0);
 };
 zoom.onclick=toggle;picture.onclick=toggle;
 const dismiss=()=>dialog.close();
 close.onclick=dismiss;
 dialog.onclick=e=>{if(e.target===dialog)dismiss()};
 parent.addEventListener('close',dismiss);
 dialog.onclose=()=>{parent.removeEventListener('close',dismiss);dialog.remove()};
 bar.append(title,zoom,close);view.append(picture);dialog.append(bar,view,caption);
 document.body.append(dialog);dialog.showModal();close.focus();
}

export function previews(container:HTMLElement,parent:HTMLDialogElement,id:string,images?:DecisionImage[]){
 if(!images?.length)return;
 const grid=document.createElement('div');grid.className='decision-previews';
 for(const image of images){
  const hash=image.snapshot.sha256;
  if(!/^[a-f0-9]{64}$/.test(hash))continue;
  const url='/api/v1/decisions/'+encodeURIComponent(id)+'/images/'+hash;
  const button=control(''),thumb=document.createElement('img'),title=document.createElement('span');
  title.textContent=image.title;
  thumb.alt=image.alt;thumb.loading='lazy';thumb.decoding='async';
  thumb.onerror=()=>{thumb.remove();title.textContent=image.title+' · Preview unavailable'};
  thumb.src=url+'?thumbnail=true';
  button.setAttribute('aria-label','Enlarge '+image.title);
  button.onclick=()=>enlarge(image,url,parent);
  button.append(thumb,title);grid.append(button);
 }
 container.append(grid);
}
