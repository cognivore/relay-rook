import type {Square} from "chess.js";
import {squares,type Placement} from "../src/board.mts";
import {destinations,diagram,label,type Style} from "../src/diagram.mts";

// The signed package may also ship without WebGL. Camera parsing and
// persistence are provided by the optional, pinned board bundle.
type Saved=Readonly<{bottom:"black"|"white";flat:boolean;pose:Readonly<{projection:string}>}>;
type Preferences=Readonly<{
  value:Saved;save:(change:Partial<Saved>,moving?:boolean)=>boolean;flush:()=>void;
  listen:(adopt:(v:Saved)=>void,blocked:()=>void)=>void;
}>;
type BoardStyle=Style & Readonly<{line?:string}>;
type Model=HTMLElement&{readonly cameraView?:Saved["pose"];setCamera?:(v:unknown)=>boolean};
type Renderer=CustomElementConstructor&{
  siteView?:()=>Preferences;
  boardAspect?:(pose:unknown)=>number|null;
  targets?:(board:Placement,from:Square,fen:string)=>readonly Square[];
};

// Presentation only. Board gestures have no access to recorder commands or the radio.
export function display(find:(id:string)=>HTMLElement) {
  const host=find("board");
  const camera=find("projection");
  if(!(camera instanceof HTMLSelectElement))throw new Error("The camera view menu is missing. Reopen a complete app package.");
  const lens=camera;
  const gm3:Renderer|undefined=window.customElements?.get("gm3-board");
  const enabled=!!gm3;
  let prefs:Preferences|undefined;
  let flipped=false,solid=enabled,rotating=false,revision=0;
  let surface:Model|undefined,selected:Square|undefined;
  let position:Placement|undefined,options:BoardStyle=Object.freeze({});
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
  function select(raw:unknown){
    const key=squares.find(k=>k===raw);
    if(!key||!position||rotating)return;
    selected=selected===key?undefined:key;paint();
  }
  host.addEventListener("click",e=>{
    if(!solid&&e.target instanceof Element)select(e.target.closest("[data-square]")?.getAttribute("data-square"));
  });
  function paint(){
    controls();
    if(!position||!solid){
      surface=undefined;
      host.style.removeProperty("aspect-ratio");
      if(position)host.innerHTML=diagram(position,{...options,selected,flip:flipped});
      else host.replaceChildren();
      return;
    }
    if(!surface){
      const node:Model=document.createElement("gm3-board");
      surface=node;
      if(prefs)node.setCamera?.(prefs.value.pose);
      node.addEventListener("gm3-view",()=>{
        if(surface===node&&node.cameraView)prefs?.save({pose:node.cameraView},true);
      });
      node.addEventListener("gm3-square",e=>{
        if(surface!==node||rotating||!(e instanceof CustomEvent))return;
        select(e.detail);
      });
      node.addEventListener("gm3-unavailable",e=>{
        if(surface!==node)return;
        const problem:unknown=e instanceof CustomEvent?e.detail:null;
        const message=problem==="position"?"The 3D board could not read this position.":"The 3D graphics view is unavailable.";
        find("boardFailure").textContent=message+" Switched to 2D. Recording continues. Choose GM3 to retry.";
        find("boardFailure").hidden=false;mode(false,false);
      });
      host.replaceChildren(node);
    }
    const step=options.step;
    surface.setAttribute("position",position);
    if(options.line===undefined)surface.removeAttribute("line");
    else surface.setAttribute("line",options.line);
    surface.setAttribute("orientation",flipped?"black":"white");
    const choice=lens.value;
    surface.setAttribute("projection",choice==="perspective"||choice==="isometric"?choice:"overhead");
    surface.setAttribute("last",step?[squares[step.from],squares[step.to]].join(" "):options.mark?.map(i=>squares[i]).join(" ")??"");
    surface.setAttribute("selected",selected??"");
    const targets=selected&&options.review?.board===position?
      gm3?.targets?.(position,selected,options.review.fen)??destinations(position,{...options,selected}):[];
    surface.setAttribute("targets",targets.join(" "));
    if(!rotating)host.style.aspectRatio=String(gm3?.boardAspect?.(surface.cameraView)??1);
    const compare=options.compare;
    surface.setAttribute("alerts",compare?squares.filter((_,i)=>compare[i]!==position?.[i]).join(" "):"");
    surface.toggleAttribute("rotating",rotating);
  }
  function mode(next:boolean,explicit=true){
    if(next===solid||!enabled||!position)return;
    if(explicit)prefs?.save({flat:!next});
    rotating=false;solid=next;
    if(next)find("boardFailure").hidden=true;
    paint();
  }
  find("flat").onclick=()=>mode(false);
  find("solid").onclick=()=>mode(true);
  lens.onchange=()=>{if(surface){paint();prefs?.flush()}};
  find("rotate").onclick=()=>{if(surface){rotating=!rotating;if(!rotating)prefs?.flush();paint()}};
  find("homeView").onclick=()=>{surface?.setAttribute("reset",String(++revision));prefs?.flush();rotating=false;paint()};
  function adopt(next:Saved){
    flipped=next.bottom==="black";solid=enabled&&!next.flat;rotating=false;
    lens.value=next.pose.projection;
    surface?.setCamera?.(next.pose);
    if(position)paint();
  }
  function connectPreferences(){
    if(prefs)return;
    prefs=gm3?.siteView?.();
    if(!prefs)return;
    adopt(prefs.value);
    prefs.listen(adopt,()=>{
      find("boardFailure").textContent="View settings apply only in this window. Recording continues. Allow storage to save this view.";
      find("boardFailure").hidden=false;
    });
  }
  function flip(){
    if(!position)return;
    flipped=!flipped;prefs?.save({bottom:flipped?"black":"white"});paint();
  }
  function render(board:Placement|undefined,style:BoardStyle){
    if(board!==position||style.review?.fen!==options.review?.fen)selected=undefined;
    if(!board){
      rotating=false;
      find("boardFailure").hidden=true;
    }
    position=board;options=Object.freeze({...style,...(style.mark?{mark:Object.freeze([...style.mark])}:{})});paint();
  }
  return Object.freeze({render,flip,connectPreferences});
}
