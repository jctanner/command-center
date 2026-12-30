import '../style.css';
import {currentTheme, setTheme, themes} from '../themes';
import {actionBar,button,confirmAction,dialogShell,disclosure,editor,field} from './dialog';

const picker=document.querySelector<HTMLSelectElement>('#themes')!;
picker.replaceChildren(...themes.map(t=>new Option(t.name,t.id)));
picker.value=document.documentElement.dataset.theme||currentTheme().id;
picker.onchange=()=>setTheme(picker.value,false);
const examples=document.querySelector('#examples')!;
const result=document.querySelector('#result')!;

function example(large=false){
  const dialog=document.createElement('dialog'), form=document.createElement('form');
  const name=document.createElement('input'), body=document.createElement('textarea');
  const enabled=document.createElement('input'), kind=document.createElement('select');
  const status=document.createElement('p');
  name.required=true;
  kind.add(new Option('Note'));
  kind.add(new Option('Observation'));
  body.rows=large?18:4;
  enabled.type='checkbox';
  const save=button('Save example',undefined,'primary');
  save.type='submit';
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  const fields=[field('Title',name),field('Type',kind),field('Notes',body),disclosure('Options',field('Pin example',enabled))];
  if(large){
    const container=document.createElement('div');
    container.className='ui-fields';
    container.append(...fields);
    dialogShell(dialog,'Workspace example','workspace',form,container,actionBar(button('Cancel',()=>dialog.close()),save),()=>dialog.close());
    dialog.showModal();
  }else{
    form.append(...fields);
    editor(dialog,'Form example',form,save,status);
  }
  form.onsubmit=e=>{e.preventDefault();result.textContent='Saved for preview only.';dialog.close()};
}
examples.append(button('Confirmation',async()=>{
  result.textContent=await confirmAction('This will clear your sample.','Clear example','Clear sample?',true)?'Cleared':'Cancelled';
}),button('Form',()=>example()),button('Workspace',()=>example(true)));
