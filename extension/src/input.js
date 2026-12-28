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
  function listen(board,canvas,layer,initial,exitRotation,fail,offer,lastFrame) {
    const lifetime=new AbortController();
    const on=(target,type,fn)=>target.addEventListener(type,fn,{signal:lifetime.signal});
    let state=model.initial(initial), marks=initial.marks, painted=lastFrame, paintMarks, paintSelection, paintTarget;
    let grip, selected, cursor, hover, timer, delivery, proposal;
    let latestMarks=marks, feedback="";
    const narrow=matchMedia("(pointer: coarse), (max-width: 900px)");
    let orbit=board.parentElement.hasAttribute("data-rook-turn");
    function render(next=state) {
      const scene=model.visible(next);
      const attempt=next.pending;
      let colours=marks;
      if (attempt) colours=tint(tint(colours,attempt.from,"73b688"),attempt.to,"7bc683");
      if (!proposal) colours=tint(colours,hover||cursor,"95d9de");
      const move=model.motion(state,next);
      state=next;
      if (lifetime.signal.aborted) return false;
      const changed=!model.same(painted,scene);
      const target=proposal?.to;
      const redraw=paintMarks!==colours || paintSelection!==selected || paintTarget!==target;
      const ok=changed ? layer.show(scene.raw,scene.side,move,colours) :
        !redraw || layer.annotate(colours,selected??null,target??null);
      if (!ok) { fail(); return false; }
      painted=scene; paintMarks=colours; paintSelection=selected; paintTarget=target;
      offer(proposal,decline);
      canvas.dataset.rookInput=orbit?"rotate":grip?.drag?"drag":proposal?"confirm":attempt?"answer":selected?"selected":"ready";
      const label=orbit ? "Rotate GM3 with the arrow keys. Escape to play." :
        "GM3. "+(scene.side==="white"?"White":"Black")+" at bottom. "+
        (proposal?"Tap "+proposal.to+" again to play "+proposal.name+". ":
          selected?describe(scene,selected)+" selected. ":feedback)+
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
      selected=cursor=proposal=undefined;
    }
    function cancel(message="") {
      if (typeof message==="string" && message) feedback=message+" ";
      reset(); render();
    }
    function clearTimers() {
      clearTimeout(timer); clearTimeout(delivery);
      timer=delivery=undefined;
    }
    function accept(view) {
      const next=model.observe(state,view);
      if (next!==state) {
        const move=model.motion(state,next) ?? (model.same(state.pending?.preview,next.host)?state.pending.move:null);
        feedback=move?"Last move "+move.replace(" "," to ")+". ":"";
        clearTimers(); reset();
      }
      // Selection flashes between the two native activations are internal
      // to the lesson. Publish the marks of the resulting position together.
      latestMarks=view.marks;
      if (!next.pending) marks=latestMarks;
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
      grid.activate(square);
      return true;
    }
    function rollback(attempt) {
      if (state.pending!==attempt) return;
      clearTimers();
      marks=latestMarks;
      feedback="Returned to "+attempt.from+". ";
      render(model.expire(state,attempt));
    }
    function submit(from,to,confirm=false) {
      const next=model.propose(state,from,to);
      if (!next || !current()) { cancel(from?"Cancelled from "+from+".":""); return false; }
      reset();
      if (confirm) {
        selected=from;
        proposal=Object.freeze({host:state.host,from,to,name:layer.name(from,to) || from+"–"+to});
        return render();
      }
      const attempt=next.pending;
      feedback="Playing "+from+" to "+to+". ";
      if (!render(next) || !click(from)) { rollback(attempt); return false; }
      // Separate tasks let the lesson finish selecting before the destination.
      delivery=setTimeout(()=>{
        if (state.pending!==attempt) return;
        if (!click(to)) { rollback(attempt); return; }
        // No change, invalid answer, or a move undone within a single
        // observer turn. This retracts only our preview. Never retry input.
        timer=setTimeout(()=>rollback(attempt),answerMs);
      },80);
      return true;
    }
    function decline(move) {
      if (!move || proposal!==move || move.host!==state.host) return;
      reset();
      selected=move.from;
      render();
      canvas.focus({preventScroll:true});
    }
    function tap(key,confirm) {
      if (state.pending) return;
      if (!current()) { cancel(); return; }
      if (proposal) {
        if (key===proposal.to && proposal.host===state.host) submit(proposal.from,proposal.to);
        else decline(proposal);
        return;
      }
      const man=model.piece(state.host,key);
      if (!key || key===selected) selected=undefined;
      else if (!selected || model.friendly(man,model.piece(state.host,selected)))
        selected=man==="." ? undefined : key;
      else { submit(selected,key,confirm); return; }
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
      const key=orbit?null:layer.pick(p.x,p.y,!proposal);
      canvas.dataset.rookPointing="";
      canvas.focus({preventScroll:true});
      canvas.setPointerCapture(e.pointerId);
      cursor=undefined;
      grip={id:e.pointerId,key,orbit,x:p.x,y:p.y,clientX:e.clientX,clientY:e.clientY,drag:false,proposal,
        confirm:e.pointerType==="touch" || e.pointerType==="pen" || narrow.matches};
    }
    function move(e) {
      e.stopPropagation();
      if (!grip || e.pointerId!==grip.id || !e.isTrusted) return;
      e.preventDefault();
      const p=xy(e);
      if (!p) { cancel(); return; }
      if (grip.orbit) {
        layer.turn((grip.x-p.x)*180,(grip.y-p.y)*72);
        grip.x=p.x; grip.y=p.y;
        return;
      }
      if (grip.proposal) {
        if (layer.pick(p.x,p.y,false)!==grip.key) grip.left=true;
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
      if (!p || !current()) { cancel("Position changed."); return; }
      // Only a fresh press AND release on the same proposal can play it.
      if (held.proposal) {
        if (held.proposal!==proposal) return;
        const key=layer.pick(p.x,p.y,false);
        if (held.left || held.key!==key) decline(proposal);
        else tap(key,false);
        return;
      }
      const moved=Math.hypot(e.clientX-held.clientX,e.clientY-held.clientY)>=5;
      if (held.drag || moved) {
        const key=layer.pick(p.x,p.y,false);
        if (key && key!==held.key) submit(held.key,key,held.confirm);
        else cancel(key?"Returned to "+key+".":"Dropped outside the board.");
      } else tap(held.key,held.confirm);
    }
    function interrupt(e) {
      if (grip && grip.id===e.pointerId) cancel("Drag cancelled.");
    }
    function keyboard(e) {
      if (!e.isTrusted || e.ctrlKey || e.metaKey || e.altKey) return;
      const dx=Number(e.key==="ArrowRight")-Number(e.key==="ArrowLeft");
      const dy=Number(e.key==="ArrowDown")-Number(e.key==="ArrowUp");
      if (!dx && !dy && !["Escape","Enter"," "].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key==="Escape") {
        if (orbit) exitRotation();
        else if (proposal) decline(proposal);
        else cancel();
        return;
      }
      if (grip) return;
      canvas.removeAttribute("data-rook-pointing");
      if (orbit) { if (dx||dy) layer.turn(-dx*10,-dy*5); return; }
      if (state.pending) return;
      const dir=state.host.side==="white"?1:-1;
      const clamp=n=>Math.max(0,Math.min(7,n));
      if (proposal && !dx && !dy && !e.repeat) { tap(proposal.to,false); return; }
      if (!cursor) cursor=selected || (dir===1?"e1":"e8");
      else if (dx||dy) {
        const i=grid.indexOf(cursor);
        cursor=grid.keyAt(8*clamp((i>>3)+dy*dir)+clamp(i%8+dx*dir));
      } else { if (!e.repeat) tap(cursor,narrow.matches); return; }
      render();
    }
    on(canvas,"pointerdown",down); on(canvas,"pointermove",move); on(canvas,"pointerup",up);
    on(canvas,"pointercancel",interrupt); on(canvas,"lostpointercapture",interrupt);
    on(canvas,"keydown",keyboard);
    for (const name of ["click","dblclick","dragstart","contextmenu"])
      on(canvas,name,e=>{ e.preventDefault(); e.stopPropagation(); });
    on(window,"blur",cancel);
    on(window,"hashchange",cancel);
    on(window,"popstate",cancel);
    on(window,"pagehide",cancel);
    on(document,"visibilitychange",()=>{ if (document.hidden) cancel(); });
    on(canvas,"blur",e=>{
      canvas.removeAttribute("data-rook-pointing");
      if (proposal && e.relatedTarget?.closest?.("[data-rook-decision]")) return;
      if (grip || cursor || selected) cancel();
    });
    canvas.tabIndex=0;
    canvas.setAttribute("role","application");
    active.set(board,(from,to)=>!grip && !proposal && !state.pending && submit(from,to));
    function dispose() {
      lifetime.abort();
      clearTimers();
      active.delete(board);
      release();
      // Only the rendered placement can outlive the input binding. The next
      // lesson supplies its own authority, even if it looks identical.
      return painted;
    }
    function mode(value) { reset(); orbit=value; render(); }
    return Object.freeze({accept,mode,cancel,dispose});
  }
  const physical=(board,from,to)=>active.get(board)?.(from,to) ??
    (board.hasAttribute("data-rook-plane") ? false : undefined);
  Object.defineProperty(globalThis,slot,{value:Object.freeze({listen,physical,modal})});
})();
