import {cells,invalid,ok,type Parsed,type Placement} from "./board.mts";

export const service="1b7e8261-2877-41c3-b46e-cf057c562023";
export const notify="1b7e8262-2877-41c3-b46e-cf057c562023";
export const command="1b7e8271-2877-41c3-b46e-cf057c562023";
export const write="1b7e8272-2877-41c3-b46e-cf057c562023";
export const enable=Object.freeze([0x21,0x01,0x00] as const);
const alphabet=".qkbpnRPrBNQK";
export type Format="relay38"|"pro36"|"pro36-length36";
export type Frame=Readonly<{format:Format;board:Placement}>;
export function decode(view:DataView,locked?:Format):Parsed<Frame>{
  const n=view.byteLength;
  if(n!==38&&n!==36)return invalid("Expected a complete 36 or 38 byte position notification. Received "+n+" bytes. Check notification size before continuing.");
  const type=view.getUint8(0),length=view.getUint8(1);
  if(type!==1||!(length===36||(n===36&&length===34)))
    return invalid("The notification is not a supported board report. Type "+type+", length field "+length+", bytes "+n+".");
  const format=n===38?"relay38":length===34?"pro36":"pro36-length36";
  if(locked&&format!==locked)return invalid("The position format changed mid-session. Expected "+locked+" and received "+format+". Recheck the device.");
  let out="";
  // Physical report order starts at h8, low nibble first. Sync commands are different.
  for(let row=0;row<8;row++)for(let byte=3;byte>=0;byte--){
    const at=2+4*row+byte,pair=view.getUint8(at),a=pair>>>4,b=pair&15;
    if(a>12||b>12)return invalid("Unknown piece code in board report byte "+at+". Keep the previous placement and inspect the next report.");
    out+=alphabet.charAt(a)+alphabet.charAt(b);
  }
  const value=cells(out);
  return value.kind==="ok"?ok(Object.freeze({format,board:value.value})):value;
}
export type Relay=Readonly<{event:"frame";frame:Frame}|{event:"disconnect"|"idle"|"ignore"|"fault"}>;
export function relay(line:string):Parsed<Relay>{
  if(line.length>2048||line.length===0)return invalid("Expected a Relay Rook JSON event of 1 to 2048 characters.");
  let entry:unknown;
  try{entry=JSON.parse(line)}catch(cause){
    if(!(cause instanceof SyntaxError))throw cause;
    return invalid("Incomplete JSON from the local BLE relay. Check the selected socket or replay file.");
  }
  if(!entry||typeof entry!=="object"||!("event" in entry))return invalid("A board relay record requires an event field.");
  if(entry.event==="disconnected")return ok(Object.freeze({event:"disconnect" as const}));
  if(entry.event==="error")return ok(Object.freeze({event:"fault" as const}));
  if(entry.event==="status"&&"connected" in entry&&entry.connected===false)return ok(Object.freeze({event:"idle" as const}));
  if(entry.event!=="notification")return ok(Object.freeze({event:"ignore" as const}));
  if(!("characteristic" in entry))return invalid("The relay notification has no characteristic.");
  if(entry.characteristic!=="fen")return ok(Object.freeze({event:"ignore" as const}));
  const f=packet("data" in entry?entry.data:null);
  return f.kind==="ok"?ok(Object.freeze({event:"frame" as const,frame:f.value})):f;
}
export function packet(data:unknown):Parsed<Frame>{
  if(typeof data!=="string"||!/^(?:[A-Za-z0-9+/]{48}|[A-Za-z0-9+/]{51}=)$/.test(data))
    return invalid("A live FEN notification needs 36 or 38 complete bytes in standard base64.");
  const raw=atob(data);
  if(btoa(raw)!==data)return invalid("Invalid padding in a live position report.");
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  return decode(new DataView(bytes.buffer));
}
