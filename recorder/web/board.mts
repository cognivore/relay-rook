import {squares,type Placement} from "../src/board.mts";
import {diagram,label,type Style} from "../src/diagram.mts";

// Presentation only. Board gestures have no access to recorder commands or the radio.
export function display(find:(id:string)=>HTMLElement) {
  const host=find("board");
  const camera=find("projection");
  if(!(camera instanceof HTMLSelectElement))throw new Error("The camera view menu is missing. Reopen a complete app package.");
  const lens=camera;
  const enabled=!!window.customElements?.get("gm3-board");
  let solid=enabled,rotating=false,revision=0;
  let surface:HTMLElement|undefined,selected:string|undefined;
  let position:Placement|undefined,options:Style=Object.freeze({});
  const pressed=(id:string,value:boolean)=>find(id).setAttribute("aria-pressed",String(value));
  function controls(){
    const visible=!!position&&solid;
    find("boardMode").hidden=!enabled||!position;
    find("camera").hidden=!visible;
    find("homeView").hidden=!rotating;
    find("rotate").textContent=rotating?"Done":"Rotate";
    pressed("rotate",rotating);pressed("flat",!solid);pressed("solid",solid);
    const square=squares.find(s=>s===selected);
    find("squareDetail").textContent=!visible?"":rotating?"Drag to rotate":square&&position?
      square+" · "+label(position.charAt(squares.indexOf(square))):"Tap a square";
  }
  function paint(){
    controls();
    if(!position||!solid){
      surface=undefined;
      if(position)host.innerHTML=diagram(position,options);
      else host.replaceChildren();
      return;
    }
    if(!surface){
      const node=document.createElement("gm3-board");
      surface=node;
      node.addEventListener("gm3-square",e=>{
        if(surface!==node||rotating||!(e instanceof CustomEvent))return;
        const raw:unknown=e.detail;
        const key=squares.find(k=>k===raw);
        if(!key)return;
        selected=selected===key?undefined:key;paint();
      });
      node.addEventListener("gm3-unavailable",e=>{
        if(surface!==node)return;
        const problem:unknown=e instanceof CustomEvent?e.detail:null;
        const message=problem==="position"?"The 3D board could not read this position.":"The 3D graphics view is unavailable.";
        find("boardFailure").textContent=message+" Switched to 2D. Recording continues. Choose GM3 to retry.";
        find("boardFailure").hidden=false;mode(false);
      });
      host.replaceChildren(node);
    }
    const step=options.step;
    surface.setAttribute("position",position);
    surface.setAttribute("orientation",options.flip?"black":"white");
    const choice=lens.value;
    surface.setAttribute("projection",choice==="perspective"||choice==="isometric"?choice:"overhead");
    surface.setAttribute("last",step?[squares[step.from],squares[step.to]].join(" "):options.mark?.map(i=>squares[i]).join(" ")??"");
    surface.setAttribute("selected",selected??"");
    const compare=options.compare;
    surface.setAttribute("alerts",compare?squares.filter((_,i)=>compare[i]!==position?.[i]).join(" "):"");
    surface.toggleAttribute("rotating",rotating);
  }
  function mode(next:boolean){
    if(next===solid||!enabled||!position)return;
    rotating=false;solid=next;
    if(next)find("boardFailure").hidden=true;
    else selected=undefined;
    paint();
  }
  find("flat").onclick=()=>mode(false);
  find("solid").onclick=()=>mode(true);
  lens.onchange=()=>{if(surface)paint()};
  find("rotate").onclick=()=>{if(surface){rotating=!rotating;paint()}};
  find("homeView").onclick=()=>{surface?.setAttribute("reset",String(++revision));rotating=false;paint()};
  return (board:Placement|undefined,style:Style)=>{
    if(board!==position)selected=undefined;
    if(!board){
      rotating=false;
      find("boardFailure").hidden=true;
    }
    position=board;options=Object.freeze({...style,...(style.mark?{mark:Object.freeze([...style.mark])}:{})});paint();
  };
}
