import {cells,differences,side,type Placement,type Position,type Step} from "./board.mts";
import type {Engine,Route,SearchLimits} from "./search.mts";

const near=(i:number,j:number)=>Math.abs(i%8-j%8)<=1&&Math.abs((i>>3)-(j>>3))<=1;

// The first packet on a new connection can arrive in the middle of a
// capture, or during a repair and a lift. Restore only observed origins,
// never a guessed piece on a new square. Keep the literal board as well.
function targets(board:Placement,frame:Placement){
  const changed=differences(board,frame);
  const found=new Set<Placement>([frame]);
  if(changed.length>12)return Object.freeze([...found]);
  const lifted=changed.filter(i=>frame[i]===".");
  for(const from of lifted){
    const options=changed.filter(i=>frame[i]===board[from]&&
      near(i,from));
    for(const to of [from,...options]){
      const pair=frame.split("");
      pair[from]=board[from]!;
      // The neighbouring cell may have been vacated in the blackout.
      // Restoring its previous occupant would erase a genuine capture.
      const behind=to===from||board[to]==="."?[board[to]!]:[board[to]!,"."];
      for(const piece of behind)for(const other of lifted){
        const copy=pair.slice();
        copy[to]=piece;
        copy[other]=board[other]!;
        const fixed=cells(copy.join(""));
        if(fixed.kind==="ok")found.add(fixed.value);
      }
    }
  }
  return Object.freeze([...found]);
}

type Context=Readonly<{beforeBreak:Placement|null;openingLift:boolean;checkReturn:boolean}>;
type Choices=Readonly<{paths:readonly Route[];visits:number;limited:boolean}>;
// Each path has a legal end position. A zero-length path represents
// continued handling. The caller keeps distinct rights and move orders.
export function continuationsAfterBreak(p:Position,frame:Placement,previous:Placement|null,
    solver:Engine,limits:SearchLimits,context:Context):Choices{
  const {beforeBreak,openingLift}=context;
  let visits=0;
  const paths:Route[]=[];
  const finish=(limited:boolean):Choices=>Object.freeze({paths:Object.freeze(paths),visits,limited});
  const fresh=previous===null;
  // One to three moves by distinct pieces can be visible together on
  // reconnect. One of the landings may be missing or a sensor away, even
  // if the literal board is also legal. Check the whole position after
  // every candidate route. A lift alone is not a new move.
  function arrivals(diff:readonly number[],returned?:number){
    const arrived=diff.filter(i=>frame[i]!==".");
    const origins=diff.filter(i=>p.board[i]!=="."&&frame[i]===".");
    if(returned!==undefined){origins.push(returned);arrived.push(returned)}
    if(arrived.length<1||arrived.length>3||origins.length===0||origins.length>6)return true;
    const max=Math.min(3,limits.plies,origins.length);
    const missing=origins.length>arrived.length;
    function search(pos:Position,path:Route,hidden:Step|null):boolean{
      for(const from of origins){
        if(side(pos.board[from]!)!==pos.turn||pos.board[from]!==p.board[from]||path.some(m=>m.from===from))continue;
        if(visits>=limits.nodes)return false;
        visits++;
        for(const m of solver.moves(pos,from)){
          if(m.castle||m.promotion||path.some(prev=>prev.to===m.to))continue;
          const piece=m.after.board[m.to]!;
          let suspect=hidden;
          if(frame[m.to]!==piece){
            if(hidden!==null||frame[m.to]!=="."||
              !(missing||arrived.some(i=>frame[i]===piece&&near(i,m.to))))continue;
            suspect=m;
          }else if(!arrived.includes(m.to))continue;
          const length=path.length+1;
          if(suspect!==null&&(length>=2||m.capture)&&length>=arrived.length){
            const changed=differences(m.after.board,frame);
            const to=suspect.to;
            const other=changed.find(i=>i!==to);
            // The last piece lifted might not have landed yet. Only
            // infer a missing arrival with evidence from a capture,
            // a reply or a pre-break lift followed by further play.
            const witnessed=suspect.capture||suspect!==m&&(length===2||beforeBreak?.[suspect.from]===".");
            const offset=changed.length===2&&other!==undefined&&near(to,other)&&
              m.after.board[other]==="."&&frame[other]===m.after.board[to];
            if(changed.includes(to)&&(offset||changed.length===1&&witnessed)){
              paths.push(Object.freeze([...path,m]));
              if(paths.length>limits.branches)return false;
            }
          }
          if(length<max&&length<arrived.length+Number(missing)&&
              !search(m.after,Object.freeze([...path,m]),suspect))return false;
        }
      }
      return true;
    }
    return search(p,Object.freeze([]),null);
  }
  const diff=differences(p.board,frame);
  if(limits.plies>=2&&(fresh||openingLift)){
    if(!arrivals(diff))return finish(true);
    // If only the opponent moved, our piece may have been bumped back
    // onto its own sensor. Keep quiet adjacent landings until a repair.
    // The visible reply alone cannot prove an unseen out-and-back.
    const dest=diff.find(i=>frame[i]!==".");
    if(fresh&&diff.length===2&&dest!==undefined&&p.board[dest]==="."&&side(frame[dest]!)!==p.turn&&
       diff.some(i=>p.board[i]===frame[dest]&&frame[i]===".")){
      const lifted=beforeBreak?differences(p.board,beforeBreak):[];
      const witness=lifted.length===1&&beforeBreak?.[lifted[0]!]==="."&&side(p.board[lifted[0]!]!)===p.turn?lifted[0]:undefined;
      for(let i=0;i<64;i++)if((witness===undefined||i===witness)&&side(p.board[i]!)===p.turn&&
         !arrivals(diff,i))return finish(true);
    }
  }
  if(fresh){
    // A long move may have landed next to the first reported destination.
    // Demand the original lift and exact piece identity. Its actual arrival
    // or a conflicting move must distinguish a slip from the literal route.
    const from=diff.find(i=>frame[i]==="."),to=diff.find(i=>p.board[i]===".");
    if(diff.length===2&&from!==undefined&&to!==undefined&&frame[to]===p.board[from]&&
        "bBrRqQ".includes(frame[to]!)){
      for(const m of solver.moves(p,from)){
        if(m.to!==to&&p.board[m.to]==="."&&near(m.to,to))
          paths.push(Object.freeze([m]));
      }
    }
  }
  for(const board of targets(p.board,frame)){
    if(board===p.board){
      paths.push(Object.freeze([]));
    }else{
      // A piece which stayed on the wrong square is not a new landing.
      if(previous&&differences(p.board,board).some(i=>board[i]!=="."&&previous[i]===frame[i]))continue;
      const direct=solver.direct(p,board);
      for(const step of direct)paths.push(Object.freeze([step]));
      if(!fresh&&direct.length)continue;
      // Do not erase the only visible move of the side to play and then
      // invent an unseen out-and-back to explain the other side's move.
      // Keep literal positions and exchanges, even of identical pieces.
      const roundTrip=board!==frame && paths.some(path=>{
        const [first,reply]=path;
        if(path.length!==2||!first||!reply||reply.after.board!==frame||
           first.castle||first.promotion||p.board[first.to]!==".")return false;
        const erased=differences(frame,board);
        return erased.length===2&&erased.includes(first.from)&&erased.includes(first.to)&&
          erased.every(i=>board[i]===p.board[i])&&p.board[reply.to]===".";
      });
      for(let depth=2;depth<=Math.min(limits.plies,fresh&&!roundTrip?3:2);depth++){
        const attempt=solver.gap(p,board,depth,{...limits,nodes:limits.nodes-visits});
        visits+=attempt.visits;
        if(attempt.limited)return finish(true);
        paths.push(...attempt.routes);
      }
    }
    if(paths.length>limits.branches)return finish(true);
  }
  // A piece lifted just before the outage and back on its old sensor
  // can be the first and last move around a three-ply interval. Only
  // open that fifth ply against a four-ply explanation of the whole
  // board. Check both legs, including checks, pins and changed rights.
  if(fresh&&context.checkReturn&&beforeBreak){
    const lifted=differences(p.board,beforeBreak),from=lifted[0];
    if(lifted.length===1&&from!==undefined&&beforeBreak[from]==="."&&p.board[from]===frame[from]&&
        side(frame[from]!)===p.turn&&frame[from]!.toLowerCase()!=="p"){
      if(++visits>limits.nodes)return finish(true);
      for(const out of solver.moves(p,from)){
        if(out.castle||out.capture||frame[out.to]!==".")continue;
        const copy=frame.split("");
        copy[out.to]=frame[from]!;copy[from]=".";
        const prior=cells(copy.join(""));
        if(prior.kind!=="ok")return finish(true);
        const middle=solver.gap(out.after,prior.value,3,{...limits,nodes:limits.nodes-visits});
        visits+=middle.visits;
        if(middle.limited)return finish(true);
        for(const route of middle.routes){
          if(++visits>limits.nodes)return finish(true);
          for(const back of solver.direct(route.at(-1)!.after,frame)){
            if(back.from===out.to&&back.to===from)paths.push(Object.freeze([out,...route,back]));
            if(paths.length>limits.branches)return finish(true);
          }
        }
      }
    }
  }
  const checked=new Set<string>();
  if(fresh)for(const route of paths.slice()){
    const [first,reply,last]=route;
    if(route.length!==3||!first||!reply||!last||last.after.board!==frame||
       first.to!==last.from||first.before.board[first.to]!=="."||last.before.board[last.to]!==".")continue;
    // A slider passing through a corner in two separate moves can also
    // be one misplaced landing plus a reply. Preserve both until repair.
    // A rook can visit many intermediate squares on the same file. Each
    // three-ply history is distinct, but its shorter repair depends only
    // on the original square, the reply and the observed final square.
    const key=first.from+" "+reply.uci+" "+last.to;
    if(checked.has(key))continue;
    checked.add(key);
    if(++visits>limits.nodes)return finish(true);
    for(const m of solver.moves(p,first.from)){
      if(p.board[m.to]!=="."||m.to===last.to||
         !near(m.to,last.to))continue;
      if(++visits>limits.nodes)return finish(true);
      for(const answer of solver.moves(m.after,reply.from)){
        if(answer.uci===reply.uci&&answer.after.board[m.to]===frame[last.to]&&
           differences(answer.after.board,frame).length===2){
          paths.push(Object.freeze([m,answer]));
          if(paths.length>limits.branches)return finish(true);
        }
      }
    }
  }
  return finish(paths.length>limits.branches);
}
