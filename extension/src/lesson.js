"use strict";

(() => {
  const slot = Symbol.for("relay-rook.lesson");
  if (globalThis[slot]) return;
  const grid = globalThis[Symbol.for("relay-rook.grid")];
  const input = globalThis[Symbol.for("relay-rook.input")];
  const ns = "http://www.w3.org/2000/svg";
  const views = Object.freeze(["perspective","overhead","isometric"]);

  function colour(css) {
    const raw = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(css);
    if (!raw || Number(raw[4]) === 0) return "";
    return raw.slice(1,4).map(x => Number(x).toString(16).padStart(2,"0")).join("");
  }

  // Chessable themes differ. Determine each plain square colour by parity
  // from this board and pass only deviations to the wooden playing surface.
  function marks(squares) {
    const groups = [new Map(), new Map()], cells = [];
    for (const square of squares) {
      const key = square.dataset.square;
      const parity = (key.charCodeAt(0) + Number(key[1])) % 2;
      const style = getComputedStyle(square);
      const base = colour(style.backgroundColor);
      const group = groups[parity];
      group.set(base, (group.get(base) || 0) + 1);
      let extra = style.boxShadow.includes("inset") ? colour(style.boxShadow) : "";
      for (const child of square.children) {
        if (child.hasAttribute("data-piece") || child instanceof SVGElement) continue;
        const paint = getComputedStyle(child);
        if (paint.opacity !== "0" && paint.display !== "none")
          extra ||= colour(paint.backgroundColor) || colour(paint.boxShadow);
      }
      cells.push({key,parity,base,extra});
    }
    const plain = groups.map(group => [...group].sort((a,b) => b[1]-a[1])[0][0]);
    let result = "";
    for (const {key,parity,base,extra} of cells) {
      const tint = extra || (base !== plain[parity] ? base : "");
      if (tint) result += key + tint;
    }
    return result;
  }

  function read(board) {
    const squares = board.querySelectorAll("[data-square]");
    const position = grid.position(board,squares);
    if (!position) return null;
    const a = board.querySelector('[data-square="a1"]').getBoundingClientRect();
    const h = board.querySelector('[data-square="h8"]').getBoundingClientRect();
    const box = board.getBoundingClientRect();
    const left = Math.min(a.left,h.left), top = Math.min(a.top,h.top);
    const width = Math.max(a.right,h.right)-left, height = Math.max(a.bottom,h.bottom)-top;
    if (!a.width || !a.height || Math.abs(width-a.width*8)>3 || Math.abs(height-a.height*8)>3 ||
        (a.top>h.top)!==(a.left<h.left) || !box.width || !box.height) return null;
    const parent = board.parentElement;
    if (!parent) return null;
    const outer = parent.getBoundingClientRect();
    const sx = outer.width / parent.offsetWidth, sy = outer.height / parent.offsetHeight;
    if (!(sx>0 && sy>0 && Number.isFinite(sx) && Number.isFinite(sy))) return null;
    const geometry = Object.freeze({
      x:(box.left-outer.left)/sx-parent.clientLeft+parent.scrollLeft,
      y:(box.top-outer.top)/sy-parent.clientTop+parent.scrollTop,
      width:box.width/sx,height:box.height/sy,
      gridX:(left-box.left)/sx,gridY:(top-box.top)/sy,gridWidth:width/sx,gridHeight:height/sy
    });
    return Object.freeze({...position,marks:marks(squares),geometry});
  }

  function element(tag, label) {
    const el = document.createElement(tag);
    if (label) el.textContent = label;
    if (tag === "button") el.type = "button";
    return el;
  }

  // Reference the actual annotation artwork. No HTML, scripts, links or
  // style strings are copied from the page into the extension.
  function annotations(host, overlay) {
    const refs = new Map();
    function forget(source, entry) {
      if (entry.owned && source.id === entry.id) source.removeAttribute("id");
      entry.svg.remove();
      refs.delete(source);
    }
    function dispose() { for (const [source,entry] of refs) forget(source,entry); }
    function update() {
      for (const [source,entry] of refs) {
        if (!host.contains(source) || entry.id !== source.id) forget(source,entry);
      }
      const box = host.getBoundingClientRect();
      for (const source of host.querySelectorAll("svg")) {
        if (source.ownerSVGElement) continue;
        const rect = source.getBoundingClientRect();
        // A moving piece may no longer be inside its data-piece wrapper.
        // Whole-board arrows and circles are ink. A square-sized multi-path
        // sprite must never be reprojected onto the wood as an annotation.
        const small=rect.width<=box.width*.16 && rect.height<=box.height*.16;
        const outline=source.querySelector("circle,ellipse,line,polyline") &&
          !source.querySelector("path,image,use,foreignObject");
        if (source.closest("[data-piece],button,a") || (small && !outline) ||
            rect.width < 1 || rect.height < 1 || getComputedStyle(source).visibility === "hidden") {
          const stale = refs.get(source);
          if (stale) forget(source,stale);
          continue;
        }
        let entry = refs.get(source);
        if (!entry) {
          if (refs.size >= 64) break;
          const owned = !source.id;
          if (owned) source.id = "rook-" + crypto.randomUUID();
          if (document.getElementById(source.id) !== source) continue;
          const svg = document.createElementNS(ns,"svg");
          const use = document.createElementNS(ns,"use");
          use.setAttribute("href","#"+encodeURIComponent(source.id));
          svg.appendChild(use);
          overlay.appendChild(svg);
          entry = {owned,id:source.id,svg};
          refs.set(source,entry);
        }
        const style = entry.svg.style;
        style.left = (rect.left-box.left)+"px"; style.top = (rect.top-box.top)+"px";
        style.width = rect.width+"px"; style.height = rect.height+"px";
      }
    }
    return Object.freeze({update,dispose});
  }

  function create(board, initial, camera, fail, saved) {
    const parent = board.parentElement;
    const stage = element("div"), canvas = element("canvas"), overlay = element("div");
    stage.dataset.rookStage = "";
    canvas.dataset.rookLayer = "";
    overlay.dataset.rookInk = "";
    overlay.setAttribute("aria-hidden","true");
    const controls = element("div"), left = element("div"), right = element("div");
    controls.dataset.rookControls = "";
    const decision=element("div");
    decision.dataset.rookDecision="";
    decision.setAttribute("role","status");
    let offered;
    function offer(move,cancel) {
      if (offered===move) return;
      offered=move;
      decision.replaceChildren();
      if (!move) { stage.removeAttribute("data-rook-proposal"); return; }
      stage.dataset.rookProposal=move.to;
      const hint=element("span","Tap "+move.to+" again to play "+move.name);
      const button=element("button","Cancel");
      button.title="Cancel or tap another square";
      button.onpointerdown=e=>e.preventDefault();
      button.onclick=()=>{ if (offered===move) cancel(move); };
      decision.append(hint,button);
    }
    const gm = element("button","GM3"), flat = element("button","2D");
    gm.setAttribute("aria-pressed","true"); gm.title = "Reset GM3 view";
    flat.title = "Show the original Chessable board";
    const select = element("select"), rotate = element("button","Rotate");
    select.setAttribute("aria-label","GM3 camera");
    for (const name of views) {
      const option = element("option",name[0].toUpperCase()+name.slice(1));
      option.value = name;
      select.appendChild(option);
    }
    select.value = views.includes(camera) ? camera : "perspective";
    rotate.setAttribute("aria-pressed","false");
    const facing=element("select"),axis=element("select");
    facing.setAttribute("aria-label","GM3 bottom side");
    axis.setAttribute("aria-label","GM3 drag axis");
    function choices(el, names) {
      for(const [key,label] of Object.entries(names)) {
        const option=element("option",label);
        option.value=key;
        el.appendChild(option);
      }
    }
    choices(facing,{auto:"Auto",white:"White",black:"Black"});
    choices(axis,{tilt:"Tilt",orbit:"Orbit",pan:"Pan"});
    const smaller=element("button","−"),larger=element("button","+");
    smaller.setAttribute("aria-label","Zoom out");
    larger.setAttribute("aria-label","Zoom in");
    const warning=element("span","View could not be saved. Try again with Done.");
    warning.dataset.rookSave="";
    warning.setAttribute("role","status");
    warning.hidden=true;
    stage.append(warning);
    left.append(gm,flat); right.append(select,rotate);
    controls.append(left,right,decision);
    stage.append(canvas,overlay,controls);
    // Chessable may animate a copy under document.body after the second
    // square is activated. Isolate the whole playing surface in the browser
    // top layer. Its anchor stays in the lesson, including during scrolling.
    // This is non-modal. The page controls remain interactive.
    const anchored=typeof stage.showPopover==="function" &&
      CSS.supports("top","anchor(top)") && CSS.supports("width","anchor-size(width)");
    if (anchored) {
      stage.popover="manual";
      board.dataset.rookBase="";
    } else if (getComputedStyle(parent).position==="static") parent.dataset.rookAnchor="";
    board.after(stage);
    let vectors = annotations(board,overlay);
    let geometry, lens, matrix, layer, controlsInput, lastFrame;
    function align(plane) {
      lens = plane;
      const g = geometry;
      if (!g) return;
      const m = new DOMMatrix().translate(0,canvas.offsetTop).scale(canvas.clientWidth,canvas.clientHeight)
        .multiply(new DOMMatrix(plane)).scale(1/g.gridWidth,1/g.gridHeight).translate(-g.gridX,-g.gridY);
      const next = m.toString();
      if (next !== matrix) {
        matrix = next;
        overlay.style.setProperty("--rook-plane",matrix);
      }
    }
    function layout(view) {
      const g = view.geometry;
      if (!geometry || Object.keys(g).some(key => g[key]!==geometry[key])) {
        geometry = g;
        if (!anchored) {
          const style = stage.style;
          style.left=g.x+"px"; style.top=g.y+"px";
          style.width=g.width+"px"; style.height=g.height+"px";
        }
        if (lens) align(lens);
      }
      vectors.update();
    }
    function unmark() {
      board.removeAttribute("data-rook-plane");
      board.removeAttribute("data-rook-base");
      board.removeAttribute("data-rook-gm3");
    }
    // A React grid can be replaced in place while a drop is animating.
    // Keep the camera and WebGL surface, retire all input and ink tied to
    // the old element, then wait for 64 valid squares before rebinding.
    function retarget(next) {
      if (!stage.isConnected || next.parentElement!==parent || next.nextElementSibling!==stage) return false;
      if (controlsInput) lastFrame=controlsInput.dispose();
      controlsInput=undefined;
      offer(undefined);
      canvas.dataset.rookInput="waiting";
      canvas.setAttribute("aria-label","GM3. Waiting for the new Chessable position.");
      vectors.dispose();
      unmark();
      board=next;
      if (anchored) board.dataset.rookBase="";
      board.dataset.rookPlane="";
      vectors=annotations(board,overlay);
      return true;
    }
    function accept(view) {
      if (!controlsInput) {
        controlsInput=input.listen(board,canvas,layer,view,()=>{
          rotating(false);
          rotate.focus({preventScroll:true});
        },fail,offer,lastFrame);
        lastFrame=undefined;
      }
      return controlsInput.accept(view);
    }
    function dispose() {
      controlsInput?.dispose();
      vectors.dispose();
      if (stage.parentNode === parent || !parent.querySelector(":scope > [data-rook-stage]")) {
        unmark();
        parent.removeAttribute("data-rook-anchor");
        parent.removeAttribute("data-rook-turn");
      }
      stage.remove();
      layer?.dispose();
    }
    function reflect() {
      const {bottom,axis:mode,pose}=layer.settings();
      select.value=pose.projection; facing.value=bottom;axis.value=mode;
      smaller.disabled=pose.zoom<=.7;larger.disabled=pose.zoom>=2;
      smaller.title=larger.title="Board zoom "+Math.round(pose.zoom*100)+"%";
      axis.querySelector('[value="pan"]').disabled=pose.zoom<=1;
    }
    function restore(value) {
      if (!value || parent.hasAttribute("data-rook-turn") ||
          (canvas.dataset.rookInput && canvas.dataset.rookInput!=="ready")) return;
      if (layer.restore(value)) {
        reflect();
        controlsInput?.cancel();
      }
    }
    let revision=0;
    function remember() {
      const id=++revision;
      const view=layer.settings();
      chrome.storage.local.set({rookCamera:view.pose.projection,rookView:view}).then(()=>{
        if(id===revision) warning.hidden=true;
      },()=>{
        if(id===revision) warning.hidden=false;
      });
    }
    function angle(home=false) {
      if (!layer.view(select.value,parent.hasAttribute("data-rook-turn"),home)) { fail();return; }
      reflect();
    }
    function apply(change) {
      if(layer.restore({...layer.settings(),...change}))reflect();
    }
    function rotating(value) {
      controlsInput?.mode(value);
      parent.toggleAttribute("data-rook-turn",value);
      rotate.setAttribute("aria-pressed",String(value));
      rotate.textContent = value ? "Done" : "Rotate";
      if(value) {
        left.replaceChildren(facing);
        right.replaceChildren(axis,smaller,larger,rotate);
        canvas.focus({preventScroll:true});
      } else {
        left.replaceChildren(gm,flat);
        right.replaceChildren(select,rotate);
      }
      angle();
      if(!value)remember();
    }
    try {
      if (anchored) stage.showPopover();
      layout(initial);
      layer = globalThis[Symbol.for("gm3.lesson")](canvas,fail,align);
      if (!layer || !layer.view(select.value,false)) { dispose(); return null; }
      if (saved) layer.restore(saved);
      reflect();
    } catch (error) { dispose(); throw error; }
    rotate.onclick = () => rotating(!parent.hasAttribute("data-rook-turn"));
    gm.onclick = () => { controlsInput?.cancel(); angle(true); remember(); };
    facing.onchange=()=>apply({bottom:facing.value});
    axis.onchange=()=>apply({axis:axis.value});
    function magnify(delta) {
      const {pose}=layer.settings();
      if (!layer.zoom(Math.round((pose.zoom+delta)*10)/10)) return;
      reflect();
    }
    smaller.onclick=()=>magnify(-.1);
    larger.onclick=()=>magnify(.1);
    flat.onclick = () => chrome.storage.local.set({chessmen:"native"});
    select.onchange = () => {
      controlsInput?.cancel();angle();
      remember();
    };
    return Object.freeze({stage,layout,dispose,accept,retarget,restore});
  }

  Object.defineProperty(globalThis,slot,{value:Object.freeze({read,create})});
})();
