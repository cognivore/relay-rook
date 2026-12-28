"use strict";

(() => {
  const slot=Symbol.for("relay-rook.input");
  if (globalThis[slot]) return;
  const grid=globalThis[Symbol.for("relay-rook.grid")];
  const model=globalThis[Symbol.for("relay-rook.broker")];
  const active=new WeakMap();
  const answerMs=340;
  const roles=Object.freeze({k:"king",q:"queen",r:"rook",n:"knight",b:"bishop",p:"pawn"});
  const modal='[role="dialog"],[data-testid*="promotion" i],[data-promotion]';

  // Keep one colour per square. Local selection is ephemeral, independent
  // of Chessable's last move, coaching marks and wrong-answer feedback.
  function tint(marks,key,colour) {
    if (!key) return marks;
    for (let i=0;i<marks.length;i+=8)
      if (marks.startsWith(key,i)) return marks.slice(0,i)+key+colour+marks.slice(i+8);
    return marks+key+colour;
  }
  function describe(position,key) {
    const man=model.piece(position,key);
    if (man===".") return key+" empty";
    return key+" "+(man===man.toLowerCase()?"black ":"white ")+roles[man.toLowerCase()];
  }
  function listen(board,canvas,layer,initial,exitRotation,fail) {
    const lifetime=new AbortController();
    const on=(target,type,fn)=>target.addEventListener(type,fn,{signal:lifetime.signal});
    let state=model.initial(initial), marks=initial.marks, painted, paintMarks, paintSelection;
    let grip, selected, cursor, hover, timer, delivery;
    let orbit=false;
    function render(next=state) {
      const scene=model.visible(next);
      const attempt=next.pending;
      let colours=marks;
      if (attempt) colours=tint(tint(colours,attempt.from,"73b688"),attempt.to,"7bc683");
      colours=tint(colours,hover||cursor,"95d9de");
      const move=model.motion(state,next);
      state=next;
      if (lifetime.signal.aborted) return false;
      const changed=!model.same(painted,scene);
      const ok=changed ? layer.show(scene.raw,scene.side,move,colours) :
        paintMarks===colours || layer.annotate(colours);
      if (changed) paintSelection=undefined;
      if (!ok || (paintSelection!==selected && !layer.select(selected??null))) { fail(); return false; }
      painted=scene; paintMarks=colours; paintSelection=selected;
      canvas.dataset.rookInput=orbit?"rotate":grip?.drag?"drag":attempt?"answer":selected?"selected":"ready";
      const label=orbit ? "Rotate GM3 with the arrow keys. Escape to play." :
        "GM3. "+(scene.side==="white"?"White":"Black")+" at bottom. "+
        (selected?describe(scene,selected)+" selected. ":"")+
        (cursor?describe(scene,cursor)+". ":"")+"Arrow keys to explore. Enter to select. Escape to cancel.";
      if (canvas.getAttribute("aria-label")!==label) canvas.setAttribute("aria-label",label);
      return true;
    }
    function release() {
      const held=grip;
      grip=hover=undefined;
      if (!held) return;
      if (held.drag && !held.orbit) layer.drag(null);
      if (canvas.hasPointerCapture(held.id)) canvas.releasePointerCapture(held.id);
    }
    function reset() {
      release();
      selected=cursor=undefined;
    }
    function cancel() { reset(); render(); }
    function clearTimers() {
      clearTimeout(timer); clearTimeout(delivery);
      timer=delivery=undefined;
    }
    function accept(view) {
      const next=model.observe(state,view);
      if (next!==state) { clearTimers(); reset(); }
      marks=view.marks;
      return render(next);
    }

    // Recheck the live host before BOTH effects. A React render can
    // replace a square, the entire lesson or the position after click one.
    function current() {
      return !lifetime.signal.aborted && chrome.runtime?.id && !document.hidden &&
        canvas.isConnected && board.isConnected && grid.find()===board &&
        !board.querySelector(modal) && model.same(state.host,grid.position(board));
    }
    function click(key) {
      if (!current()) return false;
      const square=board.querySelector('[data-square="'+key+'"]');
      if (!square) return false;
      const r=square.getBoundingClientRect();
      if (!(r.width && r.height)) return false;
      // Dispatch the square action only. Never arm the native drag sensor
      // with a press, clone a sprite or synthesize a pointer trajectory.
      square.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,view:window,
        detail:1,button:0,clientX:r.left+r.width/2,clientY:r.top+r.height/2}));
      return true;
    }
    function rollback(attempt) {
      if (state.pending!==attempt) return;
      clearTimers();
      render(model.expire(state,attempt));
    }
    function submit(from,to) {
      const next=model.propose(state,from,to);
      if (!next || !current()) { cancel(); return false; }
      reset();
      const attempt=next.pending;
      if (!render(next) || !click(from)) { rollback(attempt); return false; }
      // Separate tasks let the lesson finish selecting before the destination.
      delivery=setTimeout(()=>{
        if (state.pending!==attempt) return;
        if (!click(to)) { rollback(attempt); return; }
        // No change, invalid answer, or a move undone within a single
        // observer turn. This retracts only our preview. Never retry input.
        timer=setTimeout(()=>rollback(attempt),answerMs);
      },0);
      return true;
    }
    function tap(key) {
      if (state.pending || !current()) return;
      const man=model.piece(state.host,key);
      if (!key || key===selected) selected=undefined;
      else if (!selected || model.friendly(man,model.piece(state.host,selected)))
        selected=man==="." ? undefined : key;
      else { submit(selected,key); return; }
      render();
    }

    function xy(e) {
      const r=canvas.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return {x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height};
    }
    function down(e) {
      e.stopPropagation();
      if (!e.isTrusted || !e.isPrimary || e.button!==0 || grip) return;
      e.preventDefault();
      if (!orbit && (state.pending || !current())) return;
      const p=xy(e);
      if (!p) return;
      const key=orbit?null:layer.pick(p.x,p.y,true);
      canvas.dataset.rookPointing="";
      canvas.focus({preventScroll:true});
      canvas.setPointerCapture(e.pointerId);
      cursor=undefined;
      grip={id:e.pointerId,key,orbit,x:p.x,y:p.y,clientX:e.clientX,clientY:e.clientY,drag:false};
    }
    function move(e) {
      e.stopPropagation();
      if (!grip || e.pointerId!==grip.id || !e.isTrusted) return;
      e.preventDefault();
      if (!(e.buttons&1)) { cancel(); return; }
      const p=xy(e);
      if (!p) { cancel(); return; }
      if (grip.orbit) {
        layer.turn((grip.x-p.x)*180,(grip.y-p.y)*72);
        grip.x=p.x; grip.y=p.y;
        return;
      }
      if (!grip.drag) {
        if (Math.hypot(e.clientX-grip.clientX,e.clientY-grip.clientY)<5) return;
        if (model.piece(state.host,grip.key)===".") { cancel(); return; }
        selected=grip.key; grip.drag=true;
      }
      const key=layer.pick(p.x,p.y,false);
      layer.drag(grip.key,p.x,p.y);
      if (key!==hover) { hover=key; render(); }
    }
    function up(e) {
      e.stopPropagation();
      if (!grip || e.pointerId!==grip.id || !e.isTrusted) return;
      e.preventDefault();
      const held=grip, p=xy(e);
      release();
      if (held.orbit) return;
      if (!p || !current()) { cancel(); return; }
      const moved=Math.hypot(e.clientX-held.clientX,e.clientY-held.clientY)>=5;
      if (held.drag || moved) {
        const key=layer.pick(p.x,p.y,false);
        if (key && key!==held.key) submit(held.key,key);
        else cancel();
      } else tap(held.key);
    }
    function interrupt(e) {
      if (grip && grip.id===e.pointerId) cancel();
    }
    function keyboard(e) {
      if (!e.isTrusted || e.ctrlKey || e.metaKey || e.altKey) return;
      const dx=Number(e.key==="ArrowRight")-Number(e.key==="ArrowLeft");
      const dy=Number(e.key==="ArrowDown")-Number(e.key==="ArrowUp");
      if (!dx && !dy && !["Escape","Enter"," "].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key==="Escape") { if (orbit) exitRotation(); else cancel(); return; }
      if (grip) return;
      canvas.removeAttribute("data-rook-pointing");
      if (orbit) { if (dx||dy) layer.turn(-dx*10,-dy*5); return; }
      if (state.pending) return;
      const dir=state.host.side==="white"?1:-1;
      const clamp=n=>Math.max(0,Math.min(7,n));
      if (!cursor) cursor=selected || (dir===1?"e1":"e8");
      else if (dx||dy) {
        const i=grid.indexOf(cursor);
        cursor=grid.keyAt(8*clamp((i>>3)+dy*dir)+clamp(i%8+dx*dir));
      } else { if (!e.repeat) tap(cursor); return; }
      render();
    }
    on(canvas,"pointerdown",down); on(canvas,"pointermove",move); on(canvas,"pointerup",up);
    on(canvas,"pointercancel",interrupt); on(canvas,"lostpointercapture",interrupt);
    on(canvas,"keydown",keyboard);
    for (const name of ["click","dblclick","dragstart","contextmenu"])
      on(canvas,name,e=>{ e.preventDefault(); e.stopPropagation(); });
    on(window,"blur",cancel);
    on(window,"pagehide",cancel);
    on(document,"visibilitychange",()=>{ if (document.hidden) cancel(); });
    on(canvas,"blur",()=>{
      canvas.removeAttribute("data-rook-pointing");
      if (grip || cursor || selected) cancel();
    });
    canvas.tabIndex=0;
    canvas.setAttribute("role","application");
    active.set(board,(from,to)=>!grip && !state.pending && submit(from,to));
    function dispose() {
      lifetime.abort();
      clearTimers();
      active.delete(board);
      release();
    }
    function mode(value) { reset(); orbit=value; render(); }
    return Object.freeze({accept,mode,cancel,dispose});
  }
  const physical=(board,from,to)=>active.get(board)?.(from,to);
  Object.defineProperty(globalThis,slot,{value:Object.freeze({listen,physical,modal})});
})();
