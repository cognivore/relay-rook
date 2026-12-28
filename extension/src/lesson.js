"use strict";

(() => {
  const slot = Symbol.for("relay-rook.lesson");
  if (globalThis[slot]) return;
  const grid = globalThis[Symbol.for("relay-rook.grid")];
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
    return grid.measure(board, () => {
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
    });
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
      grid.measure(host, () => {
        const box = host.getBoundingClientRect();
        for (const source of host.querySelectorAll("svg")) {
          if (source.closest("[data-piece],button,a") || source.ownerSVGElement) continue;
          const rect = source.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1 || getComputedStyle(source).visibility === "hidden") {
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
      });
    }
    return Object.freeze({update,dispose});
  }

  function create(board, initial, camera, fail) {
    const parent = board.parentElement;
    const stage = element("div"), canvas = element("canvas"), overlay = element("div");
    stage.dataset.rookStage = "";
    canvas.dataset.rookLayer = "";
    canvas.setAttribute("aria-hidden","true");
    overlay.dataset.rookInk = "";
    overlay.setAttribute("aria-hidden","true");
    const controls = element("div"), left = element("div"), right = element("div");
    controls.dataset.rookControls = "";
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
    left.append(gm,flat); right.append(select,rotate);
    controls.append(left,right);
    stage.append(canvas,overlay,controls);
    if (getComputedStyle(parent).position === "static") parent.dataset.rookAnchor = "";
    board.before(stage);
    const vectors = annotations(board,overlay);
    let geometry, lens, matrix, layer, orbit;
    function align(plane) {
      lens = plane;
      const g = geometry;
      if (!g) return;
      const m = new DOMMatrix().translate(0,canvas.offsetTop).scale(canvas.clientWidth,canvas.clientHeight)
        .multiply(new DOMMatrix(plane)).scale(1/g.gridWidth,1/g.gridHeight).translate(-g.gridX,-g.gridY);
      const next = m.toString();
      if (next !== matrix) {
        matrix = next;
        parent.style.setProperty("--rook-plane",matrix);
      }
    }
    function layout(view) {
      const g = view.geometry;
      if (!geometry || Object.keys(g).some(key => g[key]!==geometry[key])) {
        geometry = g;
        const style = stage.style;
        style.left=g.x+"px"; style.top=g.y+"px";
        style.width=g.width+"px"; style.height=g.height+"px";
        if (lens) align(lens);
      }
      vectors.update();
    }
    function dispose() {
      vectors.dispose();
      if (stage.parentNode === parent || !parent.querySelector(":scope > [data-rook-stage]")) {
        board.removeAttribute("data-rook-plane");
        board.removeAttribute("data-rook-gm3");
        parent.removeAttribute("data-rook-anchor");
        parent.style.removeProperty("--rook-plane");
        parent.removeAttribute("data-rook-turn");
      }
      stage.remove();
      layer?.dispose();
    }
    function angle(home=false) {
      if (!layer.view(select.value,parent.hasAttribute("data-rook-turn"),home)) fail();
    }
    function rotating(value) {
      orbit = undefined;
      parent.toggleAttribute("data-rook-turn",value);
      rotate.setAttribute("aria-pressed",String(value));
      rotate.textContent = value ? "Done" : "Rotate";
      canvas.tabIndex = value ? 0 : -1;
      if (value) {
        canvas.removeAttribute("aria-hidden");
        canvas.setAttribute("aria-label","Rotate GM3 with the arrow keys. Escape to play.");
        canvas.focus({preventScroll:true});
      } else canvas.setAttribute("aria-hidden","true");
      angle();
    }
    try {
      layout(initial);
      layer = globalThis[Symbol.for("gm3.lesson")](canvas,fail,align);
      if (!layer || !layer.view(select.value,false)) { dispose(); return null; }
    } catch (error) { dispose(); throw error; }
    rotate.onclick = () => rotating(!parent.hasAttribute("data-rook-turn"));
    gm.onclick = () => angle(true);
    flat.onclick = () => chrome.storage.local.set({chessmen:"native"});
    select.onchange = () => { angle(); chrome.storage.local.set({rookCamera:select.value}); };
    canvas.onpointerdown = e => {
      if (!e.isPrimary || e.button!==0 || !parent.hasAttribute("data-rook-turn")) return;
      canvas.setPointerCapture(e.pointerId);
      orbit={id:e.pointerId,x:e.clientX,y:e.clientY};
    };
    canvas.onpointermove = e => {
      if (!orbit || orbit.id!==e.pointerId) return;
      const dx = orbit.x-e.clientX, dy = orbit.y-e.clientY;
      layer.turn(dx*180/canvas.clientWidth,dy*72/canvas.clientHeight);
      orbit.x=e.clientX; orbit.y=e.clientY;
    };
    canvas.onlostpointercapture = () => { orbit=undefined; };
    canvas.onkeydown = e => {
      if (e.key==="Escape") { rotating(false); rotate.focus(); return; }
      const dx=Number(e.key==="ArrowLeft")-Number(e.key==="ArrowRight");
      const dy=Number(e.key==="ArrowUp")-Number(e.key==="ArrowDown");
      if (dx || dy) { e.stopPropagation(); e.preventDefault(); layer.turn(dx*10,dy*5); }
    };
    return Object.freeze({stage,canvas,layout,dispose,show:layer.show,annotate:layer.annotate,drag:layer.drag});
  }

  Object.defineProperty(globalThis,slot,{value:Object.freeze({read,create})});
})();
