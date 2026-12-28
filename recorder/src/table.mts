import {invalid,ok,reverse,type Parsed} from "./board.mts";
import type {Frame} from "./chessnut.mts";
import {session,type Session,type Status} from "./session.mts";
import {validTime,type Start,type Control,type Ruling} from "./trace.mts";

export type Input=Frame|Readonly<{kind:"disconnect"|"rejected"|"tick"}>;
export type Ticket=Readonly<{game:number;revision:number}>;

// A table outlives individual games. Relative times restart when the players set up
// again. A decision from a preceding game is stale even if revision numbers coincide.
export function table(config:Start,resume?:Session){
  let live=resume??session(config),number=1,origin=-live.view().at,clock=0,connected=false;
  function offer(input:Input,elapsed:number):Parsed<Status>{
    if(!Number.isFinite(elapsed)||elapsed<clock||elapsed>Number.MAX_SAFE_INTEGER)
      return invalid("The stream clock moved backwards. The saved score has not changed. Reconnect the board.");
    const at=elapsed-origin;
    // A valid change can arrive just after the hold deadline and before the
    // scheduled clock tick. Finish the previous slip before consuming a reset.
    const prior=live.view(),due=prior.signal?.due;
    if("board" in input&&connected&&prior.format===input.format&&due!=null&&at>=due&&validTime(at)){
      const signed=live.advance(due);
      if(signed.kind==="invalid")return signed;
    }
    if("board" in input&&live.view().decision&&input.board===(config.bottom==="white"?config.start.board:reverse(config.start.board))){
      const next=session(config);
      const res=next.sample(input.board,0,input.format);
      if(res.kind==="invalid")return res;
      live=next;number++;origin=elapsed;connected=true;clock=elapsed;
      return res;
    }
    if(!validTime(at))return invalid("This segment has been open for a day. Export the trace and continue in a new recording.");
    let result:Parsed<Status>;
    if("board" in input){
      result=live.sample(input.board,at,input.format);
      if(result.kind==="ok")connected=true;
    }else if(input.kind==="disconnect"){
      result=connected?live.interrupt(at):ok(live.view());connected=false;
    }else if(input.kind==="rejected"){
      result=live.reject(at);
    }else result=connected?live.advance(at):ok(live.view());
    if(result.kind==="ok")clock=elapsed;
    return result;
  }
  function decide(ticket:Ticket,command:Control,actor:Ruling["actor"]="player"){
    return ticket.game===number?live.decide(ticket.revision,command,actor,clock-origin):
      invalid("A new game started. Review its score before signing.");
  }
  return Object.freeze({offer,decide,current:()=>live,connected:()=>connected,
    elapsed:()=>clock-origin,ticket:():Ticket=>Object.freeze({game:number,revision:live.view().revision})});
}
export type Table=ReturnType<typeof table>;
