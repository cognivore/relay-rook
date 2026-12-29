import {cells} from "./board.mts";
import {scans,type Scans} from "./faults.mts";
import {maxEvents,validTime,type Sample} from "./trace.mts";

// Synthetic firmware. Each rank is sampled once per cycle after the ordinary
// per-square lift/landing delay. The notification goes out after all eight
// samples, so it can contain both ends of a move or neither. The initial
// position has settled before the players start. No move list reaches here.
export function sweep(frames:readonly Sample[],period:number,place:number,clear:number,seed:number):Scans{
  const first=frames[0],cycle=period===0?80:period;
  if(!first)throw new RangeError("A firmware sweep needs an initial position. The physical schedule was empty.");
  if(!Number.isSafeInteger(cycle)||cycle<1)
    throw new RangeError("A firmware sweep must advance by whole milliseconds. Choose a positive interval or zero for 80 ms.");
  const events=scans(frames,0,place,clear);
  // Finish one whole sweep after the last tag settles, even when it changed
  // one millisecond after its rank was sampled. Bound generated heartbeats.
  const cycles=Math.ceil((events.at(-1)!.at-first.at)/cycle)+1;
  if(cycles>=maxEvents||!validTime(first.at+cycles*cycle))
    throw new RangeError("The sweep would exceed the recording limit. Shorten the simulation or increase the scan interval.");
  const reports:Scans[number][]=[Object.freeze({at:first.at,index:0,board:first.board,visible:true})];
  const ranks=Array<string>(8);
  let cursor=0,changed=true;
  for(let n=0;n<cycles;n++){
    const start=first.at+n*cycle,previous=reports[n]!;
    // The seed fixes which rank the scanner starts on and its direction for
    // this entire game. A tag settling exactly at sampling time is readable.
    for(let slot=0;slot<8;slot++){
      const at=start+Math.floor(slot*cycle/8);
      while(cursor+1<events.length&&events[cursor+1]!.at<=at)cursor++;
      const row=(seed+((seed&8)?-slot:slot))&7;
      ranks[row]=events[cursor]!.board.slice(row*8,row*8+8);
    }
    const result=cells(ranks.join(""));
    if(result.kind==="invalid")throw new Error("The firmware sweep could not assemble its eight ranks. "+result.reason);
    const board=result.value,index=events[cursor]!.index;
    const visible=changed||board!==previous.board||index!==previous.index||n===cycles-1;
    changed=board!==previous.board;
    reports.push(Object.freeze({at:start+cycle,index,board,visible}));
  }
  return Object.freeze(reports);
}
