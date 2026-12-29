import {cells,differences,side,type Placement,type Position} from "./board.mts";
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

// In a two-move blackout the first arrival can be missing entirely
// or sit on a neighbouring sensor. Seeing it on its old sensor only
// counts if the board reported that piece lifted before the break.
function quietPair(p:Position,frame:Placement,diff:readonly number[],beforeBreak:Placement|null){
  if(diff.length<2||diff.length>4)return null;
  const other=diff.find(i=>frame[i]==="."&&side(p.board[i]!)!==p.turn);
  const reply=diff.find(i=>p.board[i]==="."&&side(frame[i]!)!==p.turn);
  if(other===undefined||reply===undefined||p.board[other]!==frame[reply])return null;
  if(diff.length===2){
    if(!beforeBreak)return null;
    const lifted=differences(p.board,beforeBreak),from=lifted[0];
    if(lifted.length!==1||from===undefined||beforeBreak[from]!=="."||side(p.board[from]!)!==p.turn)return null;
    return Object.freeze({from,landing:from,other,reply});
  }
  const from=diff.find(i=>frame[i]==="."&&side(p.board[i]!)===p.turn);
  if(from===undefined)return null;
  const landing=diff.find(i=>p.board[i]==="."&&side(frame[i]!)===p.turn);
  if(diff.length===4&&(landing===undefined||frame[landing]!==p.board[from]))return null;
  return Object.freeze({from,landing,other,reply});
}

type Choices=Readonly<{paths:readonly Route[];visits:number;limited:boolean}>;
// Each path has a legal end position. A zero-length path represents
// continued handling. The caller keeps distinct rights and move orders.
export function continuationsAfterBreak(p:Position,frame:Placement,previous:Placement|null,
    solver:Engine,limits:SearchLimits,beforeBreak:Placement|null):Choices{
  let visits=0;
  const paths:Route[]=[];
  const finish=(limited:boolean):Choices=>Object.freeze({paths:Object.freeze(paths),visits,limited});
  const fresh=previous===null;
  if(fresh){
    // A long move may have landed next to the first reported destination.
    // Demand the original lift and exact piece identity. Its actual arrival
    // or a conflicting move must distinguish a slip from the literal route.
    const diff=differences(p.board,frame);
    const from=diff.find(i=>frame[i]==="."),to=diff.find(i=>p.board[i]===".");
    if(diff.length===2&&from!==undefined&&to!==undefined&&frame[to]===p.board[from]&&
        "bBrRqQ".includes(frame[to]!)){
      for(const m of solver.moves(p,from)){
        if(m.to!==to&&p.board[m.to]==="."&&near(m.to,to))
          paths.push(Object.freeze([m]));
      }
    }
    const pair=limits.plies>=2?quietPair(p,frame,diff,beforeBreak):null;
    if(pair){
      const {from,landing,other,reply}=pair;
      if(++visits>limits.nodes)return finish(true);
      const moves=solver.moves(p,from);
      // A literal pair already has its own path and landing watcher.
      // A missing piece could have been captured by the reply. Also
      // keep quiet landings until the piece reappears or play rules out
      // the alternatives.
      if(!moves.some(m=>m.to===landing))for(const step of moves){
        if(step.castle||step.promotion||step.capture||frame[step.to]!==".")continue;
        if(landing!==undefined&&!near(step.to,landing))continue;
        if(++visits>limits.nodes)return finish(true);
        for(const answer of solver.moves(step.after,other)){
          if(answer.to!==reply||answer.capture||answer.castle||answer.promotion||
              differences(answer.after.board,frame).length!==(landing===undefined?1:2))continue;
          paths.push(Object.freeze([step,answer]));
          if(paths.length>limits.branches)return finish(true);
        }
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
