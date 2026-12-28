import {invalid,ok,reverse,type Parsed,type Placement} from "./board.mts";
import {recorder,type View} from "./recorder.mts";
import {centre,type Declaration} from "./result.mts";
import {pgn,type Players} from "./score.mts";
import {control,header,maxChars,maxEvents,validTime,type Control,type Event,type Ruling,type Sample,type Start,type Trace} from "./trace.mts";

export type Status=Readonly<{
  game:View;decision:Declaration|null;revision:number;events:number;at:number;rejected:number;
  cuts:number;latest:Placement|null;format:Sample["format"]|null;reports:number;
}>;
function basis(view:View,cmd:Control){
  const line=view.lines[cmd.action==="choose"?cmd.index:0];
  return (view.board??"-")+"|"+(line?.plies.map(p=>p.step.uci).join(" ")??"?");
}
export function session(config:Start){
  const game=recorder(config.start);
  const events:Event[]=[];
  let total=header(config).length+1;
  let status:Status=Object.freeze({game:game.view(),decision:null,revision:0,at:0,events:0,latest:null,format:null,cuts:0,rejected:0,reports:0});
  function apply(e:Event):Parsed<Status>{
    const bytes=JSON.stringify(e).length+1;
    if(events.length>=maxEvents||total+bytes>maxChars)
      return invalid("The recording is full. Export the trace and continue from the last agreed FEN in a new recording.");
    if(!validTime(e.at)||e.at<status.at)
      return invalid("The report clock moved backwards or exceeded a day. The last score is intact. Reconnect or start another segment.");
    let {decision,format,cuts,rejected,latest,reports}=status;
    if(e.kind==="sample"){
      if(format!==null&&format!==e.format)
        return invalid("This recording started with "+format+" reports. Received "+e.format+". Check the board or open a new recording.");
      format=e.format;
      latest=config.bottom==="white"?e.board:reverse(e.board);
      if(!decision){
        const result=game.observe(latest,e.at);
        if(result.kind==="invalid")return result;
      }
      reports++;
    }else if(e.kind==="break"){
      cuts++;latest=null;
      if(!decision)game.interrupt();
    }else if(e.kind==="rejected"){
      rejected++;
    }else if(e.kind==="decision"){
      const cmd=e.command;
      if(e.revision!==status.revision||e.basis!==basis(status.game,cmd))
        return invalid("The reviewed position changed. The score is intact. Review the current moves and try again.");
      if(config.mode==="tournament"&&e.actor!=="arbiter")
        return invalid("In tournament mode record a decision only after an arbiter has confirmed it. Play can continue.");
      if(cmd.action==="reopen"){
        if(!decision)return invalid("This game is already open.");
        decision=null;
        game.interrupt();
      }else if(decision){
        return invalid("This score has a declared result. Reopen it before making another decision.");
      }else if(cmd.action==="end"){
        const d=cmd.declaration;
        if(status.game.stage==="waiting"||d.through>status.game.common)
          return invalid("First match the start and resolve the disputed moves, or select a shorter agreed score.");
        if(d.reason==="kings"&&centre(status.game.board)!==d.result)
          return invalid("The kings do not show that result. Check the centre or choose a declared outcome.");
        if((d.reason==="agreement"&&d.result!=="1/2-1/2")||(d.reason==="resignation"&&d.result==="1/2-1/2"))
          return invalid("A draw agreement needs a draw. A resignation needs a winner. Check the result and reason.");
        decision=d;
      }else{
        const resolved=game.resolve(status.game.version,cmd);
        if(resolved.kind==="invalid")return resolved;
      }
    }
    events.push(e);
    total+=bytes;
    const versionChanged=game.view().version!==status.game.version||e.kind==="decision";
    status=Object.freeze({game:game.view(),decision,at:e.at,events:events.length,revision:status.revision+Number(versionChanged),
      latest,format,cuts,rejected,reports});
    return ok(status);
  }
  function decide(revision:number,command:Control,actor:Ruling["actor"]="player",at=status.at){
    const c=control(command);
    if(c.kind==="invalid")return c;
    if(actor!=="player"&&actor!=="arbiter")return invalid("Record whether this was a player or arbiter decision.");
    return apply(Object.freeze({kind:"decision",command:c.value,revision,basis:basis(status.game,c.value),at,actor}));
  }
  function sample(board:Placement,at:number,format:Sample["format"]){
    return apply(Object.freeze({kind:"sample",board,at,format}));
  }
  return Object.freeze({
    config,view:()=>status,sample,decide,
    interrupt:(at=status.at)=>apply(Object.freeze({kind:"break",at})),
    reject:(at=status.at)=>apply(Object.freeze({kind:"rejected",at})),
    trace:():Trace=>Object.freeze({config,events:Object.freeze([...events])}),
    event:(index:number)=>events[index],
    replay:(e:Event)=>{
      // Events are parsed snapshots. Re-evaluate every conclusion, including a person's choice of line.
      if(e.kind==="decision"){
        if(e.basis!==basis(status.game,e.command))return invalid("The saved decision applies to a different line. Keep the original recording.");
        return decide(e.revision,e.command,e.actor,e.at);
      }
      if(e.kind==="sample")return sample(e.board,e.at,e.format);
      return apply(Object.freeze({kind:e.kind,at:e.at}));
    },
    pgn:(which:"live"|"confirmed"="confirmed",players?:Players)=>pgn(status.game,which,players,status.decision),
  });
}
export type Session=ReturnType<typeof session>;
// Build a replacement before publishing it. An incompatible decision cannot alter an open game.
export function replay(trace:Trace):Parsed<Session>{
  const result=session(trace.config);
  for(const [i,v]of trace.events.entries()){
    const out=result.replay(v);
    if(out.kind==="invalid")return invalid("Cannot replay entry "+(i+1)+". "+out.reason);
  }
  return ok(result);
}
