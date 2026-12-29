// Open audio synchronously on Connect or a Settings gesture. Never queue a
// tone for an interrupted output device, or change the system volume.
export function sound(notice:(message:string)=>void){
  let audio:AudioContext|undefined,attempt=0;
  function unavailable(cause:unknown){
    const code=cause instanceof DOMException&&/^[A-Za-z]+$/.test(cause.name)?cause.name:
      audio?.state??"unavailable";
    notice("No warning sound. Visual alerts still work. Try Test sound in Settings. ("+code+")");
  }
  function beep(){
    const ctx=audio;
    if(ctx?.state!=="running"){unavailable(null);return}
    try{
      const t=ctx.currentTime,osc=ctx.createOscillator(),level=ctx.createGain();
      osc.type="sine";osc.frequency.value=740;
      level.gain.setValueAtTime(0,t);
      level.gain.linearRampToValueAtTime(0.15,t+0.009);
      level.gain.setValueAtTime(0.15,t+0.12);
      level.gain.linearRampToValueAtTime(0,t+0.17);
      osc.connect(level);level.connect(ctx.destination);
      osc.onended=()=>{osc.disconnect();level.disconnect()};
      osc.start(t);osc.stop(t+0.18);
    }catch(e){unavailable(e)}
  }
  function enable(test=false){
    const id=++attempt,now=performance.now();
    try{
      if(!audio||audio.state==="closed")audio=new AudioContext();
      if(audio.state==="running"){if(test)beep();return}
      void audio.resume().then(()=>{
        if(test&&id===attempt&&performance.now()-now<500)beep();
      },(e:unknown)=>{if(id===attempt)unavailable(e)});
    }catch(e){unavailable(e)}
  }
  return Object.freeze({enable,beep,cancel:()=>{attempt++}});
}
