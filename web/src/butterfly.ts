// Both views use the same faceted wings. All paths are static, with no agent data in markup.
export function butterfly(button:HTMLButtonElement,orange:boolean,seed:number){
 const wing=`
  <path d="M0 2 -9 -14 -24 -20 -22 -8 -16 0 -7 4 -1 4Z" fill="currentColor" fill-opacity=".57"/>
  <path d="M-1 3 -10 1 -17 8 -15 16 -10 20 -4 14Z" fill="currentColor" fill-opacity=".7"/>
  <path d="M-23 -19 -13 -7 -22 -8ZM-13 -7 -9 -14 -1 2ZM-10 2 -5 13 -16 8Z" fill="#fff" fill-opacity=".42" stroke="none"/>
  <path d="M-24 -20 -13 -7 -1 3 -16 0M-13 -7 -9 -14M-17 8 -6 6 -10 20M-6 6 -1 3" stroke="#fff" opacity=".72" fill="none" stroke-width=".65"/>
  <path d="M0 -5 Q-1 -11 -6 -12" fill="none"/>`;
 button.innerHTML=`<svg aria-hidden="true" viewBox="-28 -25 56 50" stroke="currentColor" stroke-width="1" stroke-linejoin="round" style="display:block;pointer-events:none;overflow:visible">
  <g>${wing}<g transform="scale(-1 1)">${wing}</g></g>
  <path d="M0 -8Q-3 -5 0 12Q3 -5 0 -8" fill="white" stroke="#fffe"/>
 </svg>`;
 const svg=button.querySelector('svg')!;
 const wings=svg.querySelector('g')!;
 button.dataset.hue=orange?'orange':'blue';
 svg.style.color=orange?'#ff9d43':'#49bcff';
 svg.style.filter='drop-shadow(0 0 5px currentColor)';
 return (time:number,active:boolean)=>{
  const phase=seed*6.28+time*(active?7:2.5)*(1+seed*.35);
  wings.setAttribute('transform','scale('+(0.79+.21*Math.cos(phase))+' 1)');
  svg.style.transform='rotate('+(Math.sin(time*.84+seed*9)*16)+'deg)';
 };
}
