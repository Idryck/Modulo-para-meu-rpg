const MODULE_ID = "diario-rpg";
const log = (...args) => console.info(`[Diário de Aventuras]`, ...args);

function getRoot(html) {
  return html instanceof HTMLElement ? html : html?.[0] ?? null;
}

function escapeHTML(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function plainText(html = "") {
  const doc = new DOMParser().parseFromString(String(html), "text/html");
  return doc.body.textContent ?? "";
}

function textToHTML(text = "") {
  return String(text)
    .split(/\r?\n/)
    .map(line => line.trim() ? `<p>${escapeHTML(line)}</p>` : "<p><br></p>")
    .join("");
}

const LEVEL = { NONE: 0, VIEWER: 1, EDITOR: 2, OWNER: 3 };
const pendingRequests = new Map();

function isDiary(entry) { return entry instanceof DiaryRecord; }
function canRead(entry) { return entry?.permissionFor(game.user.id) >= LEVEL.VIEWER || game.user.isGM; }
function canEdit(entry) { return entry?.permissionFor(game.user.id) >= LEVEL.EDITOR || game.user.isGM; }

async function rpc(action, data = {}) {
  const payload = { action, userId: game.user.id, ...data };
  if (game.user.isGM) return processGMRequest(payload);
  return new Promise((resolve, reject) => {
    const requestId = foundry.utils.randomID();
    const timer = window.setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new Error("O Mestre não respondeu à solicitação."));
    }, 15000);
    pendingRequests.set(requestId, { resolve, reject, timer });
    game.socket.emit(`module.${MODULE_ID}`, { ...payload, requestId });
  });
}

class DiaryPage {
  constructor(record, data) { this.record = record; Object.assign(this, foundry.utils.deepClone(data)); }
  async update(changes) {
    if (changes.name !== undefined) this.name = changes.name;
    if (changes["text.content"] !== undefined) this.text.content = changes["text.content"];
    await this.record.persist();
    return this;
  }
}

class DiaryRecord {
  constructor(data) {
    this.id = data.id; this.name = data.name; this.format = data.format;
    this.creatorId = data.creatorId; this.createdAt = data.createdAt;
    this.ownership = foundry.utils.deepClone(data.ownership ?? {});
    this.pages = { contents: (data.pages ?? []).map(page => new DiaryPage(this, page)) };
    this.pages.size = this.pages.contents.length;
    this.author = game.users.get(this.creatorId) ?? { name: "Desconhecido" };
  }
  getFlag(_scope, key) { return key === "format" ? this.format : key === "isDiary" ? true : undefined; }
  permissionFor(userId) { return Number(this.ownership[userId] ?? LEVEL.NONE); }
  testUserPermission(user, level) { return this.permissionFor(user.id) >= level; }
  toJSON() {
    return { id:this.id, name:this.name, format:this.format, creatorId:this.creatorId,
      createdAt:this.createdAt, ownership:this.ownership,
      pages:this.pages.contents.map(p => ({name:p.name,text:{content:p.text?.content ?? ""}})) };
  }
  async persist() {
    const data = await rpc("save", { diary: this.toJSON() });
    if (data?.diary) this.apply(data.diary);
  }
  apply(data) {
    this.name=data.name; this.format=data.format; this.ownership=foundry.utils.deepClone(data.ownership);
    this.pages.contents=(data.pages ?? []).map(p=>new DiaryPage(this,p)); this.pages.size=this.pages.contents.length;
  }
  async createEmbeddedDocuments(_type, pages) {
    const added=pages.map(p=>new DiaryPage(this,p));
    this.pages.contents.push(...added); this.pages.size=this.pages.contents.length;
    await this.persist(); return added;
  }
  async update(changes) {
    if (changes.ownership) this.ownership=foundry.utils.deepClone(changes.ownership);
    if (changes.name) this.name=changes.name;
    await rpc("permissions", { diaryId:this.id, ownership:this.ownership, name:this.name });
  }
  async delete() { await rpc("delete", { diaryId:this.id }); }
}

function allDiaries() {
  const data=game.settings.get(MODULE_ID,"database") ?? {diaries:{}};
  return Object.values(data.diaries ?? {}).map(d=>new DiaryRecord(d));
}

async function createDiary() {
  const DialogV2 = foundry.applications.api.DialogV2;
  const result = await DialogV2.input({
    window: { title: "Criar novo diário" },
    content: `<div class="diary-create-form">
      <label>Nome do diário<input type="text" name="diaryName" placeholder="Diário de aventuras" required></label>
      <label>Material<select name="format"><option value="stone">Pedra — bloco único</option><option value="paper" selected>Papel — livro com páginas</option><option value="papyrus">Papiro — pergaminho vertical</option></select></label>
      <p class="hint">O diário será criado como privado. Você poderá compartilhar com outros jogadores.</p>
    </div>`,
    ok:{label:"Criar diário",callback:(_event,button)=>({name:button.form.elements.diaryName.value.trim(),format:button.form.elements.format.value})}
  });
  if (!result?.name) return;
  const data=await rpc("create",{name:result.name,format:result.format});
  if (data?.diary) { ui.notifications.info(`Diário "${data.diary.name}" criado.`); new DiaryApplication(new DiaryRecord(data.diary)).render({force:true}); }
}

class DiaryLibraryApplication extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "diario-rpg-library",
    tag: "section",
    window: { title: "Meus diários", icon: "fa-solid fa-book-open", resizable: true },
    position: { width: 520, height: 600 },
    actions: {
      createDiary: this.#createDiary,
      openDiary: this.#openDiary
    }
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/library.hbs` }
  };

  async _prepareContext() {
    const entries = allDiaries().filter(entry => canRead(entry))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .map(entry => ({
        id: entry.id,
        name: entry.name,
        format: entry.format ?? "paper",
        formatLabel: ({stone:"Pedra",paper:"Papel",papyrus:"Papiro"})[entry.format] ?? "Papel",
        creator: entry.author?.name ?? "Desconhecido",
        editable: canEdit(entry)
      }));
    return { entries, isGM: game.user.isGM };
  }

  static async #createDiary() {
    await createDiary();
    this.render({ force: true });
  }

  static async #openDiary(_event, target) {
    const entry = allDiaries().find(item => item.id === target.dataset.entryId);
    if (!entry || !isDiary(entry) || !canRead(entry)) {
      ui.notifications.warn("Você não tem acesso a este diário.");
      return;
    }
    new DiaryApplication(entry).render({ force: true });
  }
}

class DiaryApplication extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  constructor(journal, options = {}) {
    super(options);
    this.journal = journal;
    this.pageIndex = 0;
    this._turning = false;
    this._turnDirection = "next";
    this._turnBusy = false;
  }

  static DEFAULT_OPTIONS = {
    id: "diario-rpg-editor",
    tag: "section",
    window: { title: "Diário", resizable: true },
    position: { width: 820, height: 700 },
    actions: {
      previousPage: function(event, target) { return this.previousPage(event, target); },
      nextPage: function(event, target) { return this.nextPage(event, target); },
      addPage: function(event, target) { return this.addPage(event, target); },
      saveDiary: function(event, target) { return this.saveDiary(event, target); },
      shareDiary: function(event, target) { return this.shareDiary(event, target); },
      deleteDiary: function(event, target) { return this.deleteDiary(event, target); },
      closeDiary: function(event, target) { return this.closeDiary(event, target); },
      insertImage: function(event, target) { return this.insertImage(event, target); },
      toggleDrawing: function(event, target) { return this.toggleDrawing(event, target); },
      toggleEraser: function(event, target) { return this.toggleEraser(event, target); }
    }
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/diary.hbs` }
  };

  async _prepareContext() {
    const pages = this.journal.pages.contents;
    const format = this.journal.format ?? "paper";
    const left = pages[this.pageIndex] ?? null;
    const right = pages[this.pageIndex + 1] ?? null;
    const previousRight = pages[this.pageIndex - 1] ?? null;
    const nextLeft = pages[this.pageIndex + 2] ?? null;
    return {
      title: this.journal.name,
      format,
      formatLabel: ({stone:"Pedra",paper:"Papel",papyrus:"Papiro"})[format] ?? "Papel",
      content: left?.text?.content ?? "",
      pageName: left?.name ?? "Conteúdo",
      leftContent: left?.text?.content ?? "",
      leftName: left?.name ?? "Página 1",
      leftNumber: this.pageIndex + 1,
      rightContent: right?.text?.content ?? "",
      rightName: right?.name ?? `Página ${this.pageIndex + 2}`,
      rightNumber: this.pageIndex + 2,
      pageIndex: this.pageIndex,
      pageNumber: this.pageIndex + 1,
      pageCount: pages.length,
      spreadNumber: Math.floor(this.pageIndex / 2) + 1,
      spreadCount: Math.max(1, Math.ceil(pages.length / 2)),
      hasPrevious: this.pageIndex > 0,
      hasNext: this.pageIndex + 2 < pages.length,
      flipFront: this._turnDirection === "previous"
        ? (left ? plainText(left.text?.content ?? "") : "")
        : (right ? plainText(right.text?.content ?? "") : ""),
      flipBack: this._turnDirection === "previous"
        ? (previousRight ? plainText(previousRight.text?.content ?? "") : "")
        : (nextLeft ? plainText(nextLeft.text?.content ?? "") : ""),
      // Numeração impressa nas duas faces da folha que está sendo virada.
      flipFrontNumber: this._turnDirection === "previous" ? this.pageIndex + 1 : this.pageIndex + 2,
      flipBackNumber: this._turnDirection === "previous" ? this.pageIndex : this.pageIndex + 3,
      turnDirection: this._turnDirection,
      turning: this._turning,
      editable: canEdit(this.journal),
      canShare: game.user.isGM || this.journal.permissionFor(game.user.id) >= LEVEL.OWNER,
      isGM: game.user.isGM,
      ownerName: this.journal.author?.name ?? "Autor desconhecido"
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    this.#bindPageInputs();
    this.#bindRichTools();
    // Polyglot também precisa ser aplicado a leitores sem permissão de edição.
    root?.querySelectorAll(".diary-content").forEach(editor => this.#renderPolyglot(editor));
    if (context.format === "papyrus") {
      this.#animatePapyrus(root);
    }
    if (context.format === "paper" && this._turning) {
      const book = root?.querySelector(".diary-book");
      book?.classList.add("is-turning");
      window.setTimeout(() => book?.classList.remove("is-turning"), 450);
      this._turning = false;
    }
  }

  #animatePapyrus(root) {
    const sheet = root?.querySelector(".diary-papyrus-sheet");
    const canvas = sheet?.querySelector(".diary-papyrus-mesh");
    if (!sheet || !canvas || sheet.dataset.opened === "true") return;
    sheet.dataset.opened = "true";

    const rect = sheet.getBoundingClientRect();
    const width = Math.max(240, Math.round(rect.width));
    const height = Math.max(300, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext("2d");
    const texture = document.createElement("canvas");
    texture.width = width * dpr;
    texture.height = height * dpr;
    const paper = texture.getContext("2d");
    paper.scale(dpr, dpr);

    const gradient = paper.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, "#c8ad77");
    gradient.addColorStop(.07, "#ead7a9");
    gradient.addColorStop(.5, "#f0dfb8");
    gradient.addColorStop(.94, "#e5d09f");
    gradient.addColorStop(1, "#c8ad77");
    paper.fillStyle = gradient;
    paper.fillRect(0, 0, width, height);
    for (let y = 4; y < height; y += 8) {
      paper.fillStyle = "rgba(126,91,42,.10)";
      paper.fillRect(0, y, width, 1.5);
    }
    paper.fillStyle = "#6b4e2c";
    paper.textAlign = "center";
    paper.font = "bold 20px Georgia";
    paper.fillText(this.journal.pages.contents[0]?.name ?? "Papiro", width / 2, 42);
    paper.strokeStyle = "rgba(125,91,47,.5)";
    paper.beginPath(); paper.moveTo(28, 57); paper.lineTo(width - 28, 57); paper.stroke();
    paper.textAlign = "left";
    paper.font = "16px Georgia";
    paper.fillStyle = "#4e3924";
    const words = plainText(this.journal.pages.contents[0]?.text?.content ?? "").split(/\s+/);
    let line = "", y = 88;
    for (const word of words) {
      const candidate = line ? line + " " + word : word;
      if (paper.measureText(candidate).width > width - 60 && line) {
        paper.fillText(line, 30, y);
        line = word;
        y += 27;
        if (y > height - 30) break;
      } else line = candidate;
    }
    if (line && y <= height - 30) paper.fillText(line, 30, y);

    const columns = 28, rows = 30, duration = 850;
    const started = performance.now();
    const ease = t => 1 - Math.pow(1 - t, 3);
    const drawTriangle = (points, source) => {
      const [a,b,c] = points;
      const sx = [a.u * width, b.u * width, c.u * width];
      const sy = [a.v * height, b.v * height, c.v * height];
      const det = sx[0]*(sy[1]-sy[2]) + sx[1]*(sy[2]-sy[0]) + sx[2]*(sy[0]-sy[1]);
      if (Math.abs(det) < .001) return;
      const A = (a.x*(sy[1]-sy[2]) + b.x*(sy[2]-sy[0]) + c.x*(sy[0]-sy[1])) / det;
      const C = (a.x*(sx[2]-sx[1]) + b.x*(sx[0]-sx[2]) + c.x*(sx[1]-sx[0])) / det;
      const E = (a.y*(sy[1]-sy[2]) + b.y*(sy[2]-sy[0]) + c.y*(sy[0]-sy[1])) / det;
      const F = (a.y*(sx[2]-sx[1]) + b.y*(sx[0]-sx[2]) + c.y*(sx[1]-sx[0])) / det;
      const G = a.x - A*sx[0] - C*sy[0], H = a.y - E*sx[0] - F*sy[0];
      ctx.save();
      ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.lineTo(c.x,c.y); ctx.closePath(); ctx.clip();
      ctx.setTransform(dpr*A,dpr*E,dpr*C,dpr*F,dpr*G,dpr*H);
      ctx.drawImage(source,0,0,width,height);
      ctx.restore();
    };

    const frame = now => {
      const progress = ease(Math.min(1,(now-started)/duration));
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.clearRect(0,0,width,height);
      const points = [];
      for (let row=0; row<=rows; row++) {
        const v=row/rows;
        for (let col=0; col<=columns; col++) {
          const u=col/columns;
          const edgeCurl = Math.sin(u*Math.PI) * Math.sin(progress*Math.PI);
          points.push({
            x: u*width + edgeCurl*12,
            y: v*height*progress + edgeCurl*(1-v)*18,
            u,v
          });
        }
      }
      for (let row=0; row<rows; row++) {
        for (let col=0; col<columns; col++) {
          const a=points[row*(columns+1)+col], b=points[row*(columns+1)+col+1];
          const c=points[(row+1)*(columns+1)+col], d=points[(row+1)*(columns+1)+col+1];
          drawTriangle([a,b,c],texture);
          drawTriangle([b,d,c],texture);
        }
      }
      if (progress < 1) requestAnimationFrame(frame);
      else canvas.remove();
    };
    requestAnimationFrame(frame);
  }

  #bindPageInputs() {
    if (!canEdit(this.journal) || this.journal.format !== "paper") return;
    for (const input of this.element?.querySelectorAll(".diary-content-left, .diary-content-right") ?? []) {
      if (input.dataset.autoPageBound) continue;
      input.dataset.autoPageBound = "true";
      input.addEventListener("input", () => {
        if (input._paginationRunning) return;
        input._paginationRunning = true;
        const task = this.#paginateOverflow(input);
        const tracked = task.finally(() => {
          input._paginationRunning = false;
          if (this._paginationPromise === tracked) this._paginationPromise = null;
        });
        this._paginationPromise = tracked;
      });
    }
  }

  #bindRichTools() {
    const root = this.element;
    if (!root || !canEdit(this.journal)) return;
    const color = root.querySelector("[data-diary-color]");
    const size = root.querySelector("[data-diary-size]");
    const language = root.querySelector("[data-diary-language]");
    const runes = root.querySelector("[data-action='applyLanguage']");
    const activeEditor = () => this._activeEditor ?? root.querySelector(".diary-content[contenteditable=true]");
    const savedSelections = new WeakMap();
    root.querySelectorAll(".diary-content[contenteditable=true]").forEach(editor => {
      editor.addEventListener("mouseup", () => {
        const selection=window.getSelection();
        if(selection?.rangeCount && editor.contains(selection.anchorNode)) savedSelections.set(editor, selection.getRangeAt(0).cloneRange());
      });
      editor.addEventListener("keyup", () => {
        const selection=window.getSelection();
        if(selection?.rangeCount && editor.contains(selection.anchorNode)) savedSelections.set(editor, selection.getRangeAt(0).cloneRange());
      });
    });
    color?.addEventListener("input", () => {
      const editor=activeEditor(); if(!editor) return;
      editor.focus();
      const range=savedSelections.get(editor);
      const selection=window.getSelection();
      if(range && selection) { selection.removeAllRanges(); selection.addRange(range); }
      document.execCommand("styleWithCSS", false, true);
      if(!selection?.isCollapsed) document.execCommand("foreColor", false, color.value);
    });
    size?.addEventListener("input", () => {
      const editor = activeEditor();
      const output = size.parentElement?.querySelector("output");
      if (output) output.textContent = `${size.value} px`;
      if (!editor) return;
      editor.focus(); document.execCommand("fontSize", false, "7");
      editor.querySelectorAll('font[size="7"]').forEach(node => {
        node.removeAttribute("size"); node.style.fontSize = `${Math.max(5, Number(size.value))}px`;
      });
      size.title = `Tamanho: ${size.value}px`;
    });
    root.querySelectorAll(".diary-content[contenteditable=true]").forEach(editor => {
      editor.addEventListener("focus", () => { this._activeEditor = editor; });
      editor.addEventListener("keydown", event => {
        if ((event.ctrlKey || event.metaKey) && ["z","y"].includes(event.key.toLowerCase())) {
          event.stopPropagation();
        }
      });
    });
    root.querySelector("[data-format-block]")?.addEventListener("change", event => {
      const editor=activeEditor(), tag=event.currentTarget.value;
      if(!editor || !tag) return;
      editor.focus(); document.execCommand("formatBlock", false, tag);
      event.currentTarget.value="";
    });
    root.querySelectorAll("[data-format-command]").forEach(button => {
      // Keep the caret/selection inside the editable page when toolbar buttons are pressed.
      button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", () => {
        const editor = activeEditor();
        if (!editor) return;
        const command = button.dataset.formatCommand;
        editor.focus();

        if (command === "table") {
          // Insert a reliable starter table without browser prompt dialogs (often blocked
          // inside Foundry's application window). The player can type directly into cells.
          const table = document.createElement("table");
          table.className = "diary-editor-table";
          table.setAttribute("data-diary-table", "true");
          table.style.cssText = "width:100%;border-collapse:collapse;margin:8px 0;table-layout:fixed";
          for (let row = 0; row < 2; row++) {
            const tr = document.createElement("tr");
            for (let col = 0; col < 2; col++) {
              const cell = document.createElement(row === 0 ? "th" : "td");
              cell.style.cssText = "border:1px solid currentColor;padding:6px;min-width:5px;vertical-align:top";
              cell.contentEditable = "true";
              cell.textContent = row === 0 ? `Coluna ${col + 1}` : "";
              tr.append(cell);
            }
            table.append(tr);
          }

          const selection = window.getSelection();
          let range = null;
          if (selection?.rangeCount) {
            const candidate = selection.getRangeAt(0);
            if (editor.contains(candidate.startContainer) || candidate.startContainer === editor) {
              range = candidate.cloneRange();
            }
          }
          if (range) {
            range.deleteContents();
            range.insertNode(table);
          } else {
            editor.append(table);
          }

          const firstCell = table.querySelector("th, td");
          if (firstCell) {
            const caret = document.createRange();
            caret.selectNodeContents(firstCell);
            caret.collapse(false);
            selection?.removeAllRanges();
            selection?.addRange(caret);
          }
          editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
          return;
        }
        if (command === "undo") document.execCommand("undo");
        else if (command === "redo") document.execCommand("redo");
        else if (command.startsWith("justify")) document.execCommand(command, false, null);
        else if (["bold","italic","underline","strikeThrough"].includes(command)) document.execCommand(command);
        else if (command.startsWith("formatBlock")) document.execCommand("formatBlock", false, command.split(":")[1]);
      });
    });
    if (language) {
      const poly = game.polyglot;
      const provider = poly?.provider ?? poly?.languageProvider;
      const langs = provider?.languages ?? {};
      const allowed = game.user.isGM ? Object.keys(langs) : [...(poly?.knownLanguages ?? []), ...(poly?.literateLanguages ?? [])];
      language.replaceChildren(new Option("Idioma do trecho…", ""));
      [...new Set(allowed)].forEach(key => {
        const item=langs[key]; if(item) language.add(new Option(item.label || key, key));
      });
      root.querySelector("[data-action='applyLanguage']")?.addEventListener("click", () => {
        const editor=activeEditor(), lang=language.value;
        if(!editor || !lang) return;
        editor.focus();
        const selection=window.getSelection();
        if(!selection?.rangeCount || selection.isCollapsed) {
          ui.notifications.warn("Selecione primeiro o texto que deseja marcar com o idioma.");
          return;
        }
        const span=document.createElement("span");
        span.className="polyglot-journal"; span.dataset.language=lang;
        span.dataset.tooltip=langs[lang]?.label || lang;
        try { selection.getRangeAt(0).surroundContents(span); }
        catch { const range=selection.getRangeAt(0); span.append(range.extractContents()); range.insertNode(span); }
      });
    }
    root.querySelectorAll(".diary-content").forEach(editor => this.#renderPolyglot(editor));
  }

  #renderPolyglot(editor) {
    const poly = game.polyglot;
    if (!game.modules.get("polyglot")?.active || !poly?.provider || !editor) return;

    editor.querySelectorAll("span.polyglot-journal[data-language]").forEach(span => {
      // Never scramble the GM's view or a language the active player understands.
      if (game.user.isGM) return;
      const lang = span.dataset.language;
      if (!lang || span.dataset.polyglotRendered === "true") return;

      // Use Polyglot's own public language check. The method name is intentionally
      // spelled as in Polyglot's API (knownOrUnderstood has a lowercase "k").
      const understood = typeof poly.isLanguageknownOrUnderstood === "function"
        ? poly.isLanguageknownOrUnderstood(lang)
        : (poly.isLanguageKnown?.(lang) || poly.isLanguageUnderstood?.(lang));

      // Respect provider-specific exceptions such as special/automatic languages.
      const providerAllows = poly.provider.conditions?.(lang) ?? false;
      if (understood || providerAllows) return;

      const original = span.textContent ?? "";
      span.dataset.polyglotOriginal = original;
      span.textContent = poly.scrambleString(original, this.journal.id, lang);
      span.dataset.tooltip = "????";
      span.style.font = poly._getFontStyle(lang);
      span.dataset.polyglotRendered = "true";
    });
  }

  async insertImage() {
    if (!canEdit(this.journal)) return;
    const editor = this._activeEditor ?? this.element?.querySelector(".diary-content");
    if (!editor) return;
    new FilePicker({
      type: "image",
      current: "assets/",
      callback: src => {
        if (!src) return;
        editor.focus();
        document.execCommand("insertImage", false, src);
        editor.querySelectorAll("img").forEach(img => {
          img.style.maxWidth = "100%";
          img.style.height = "auto";
        });
      }
    }).render(true);
  }

  toggleDrawing() {
    if (!canEdit(this.journal)) return;
    const editor = this._activeEditor ?? this.element?.querySelector(".diary-content");
    if (!editor) return;
    let canvas = editor.querySelector(".diary-drawing-layer");
    if (canvas) {
      if (canvas.dataset.active === "true") {
        canvas.dataset.active = "false";
        canvas.style.pointerEvents = "none";
        canvas.style.cursor = "default";
        this.element.querySelector('[data-action="toggleDrawing"]')?.classList.remove("active");
        return;
      }
      canvas.dataset.active = "true";
      canvas.style.pointerEvents = "auto";
      canvas.style.cursor = canvas.dataset.tool === "eraser" ? "cell" : "crosshair";
    } else {
      canvas = document.createElement("canvas");
      canvas.className = "diary-drawing-layer";
      canvas.dataset.active = "true";
      canvas.dataset.tool = "pen";
      const rect = editor.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      canvas.style.pointerEvents = "auto";
      canvas.style.cursor = "crosshair";
      const ctx = canvas.getContext("2d");
      ctx.scale(dpr, dpr);
      let drawing = false;
      const point = event => {
        const box = canvas.getBoundingClientRect();
        return { x: event.clientX - box.left, y: event.clientY - box.top };
      };
      canvas.addEventListener("pointerdown", event => {
        drawing = true; canvas.setPointerCapture(event.pointerId);
        const p = point(event); ctx.beginPath(); ctx.moveTo(p.x,p.y);
      });
      canvas.addEventListener("pointermove", event => {
        if (!drawing) return;
        const p = point(event);
        const erasing = canvas.dataset.tool === "eraser";
        ctx.globalCompositeOperation = erasing ? "destination-out" : "source-over";
        ctx.strokeStyle = this.element.querySelector("[data-diary-color]")?.value ?? "#30271d";
        ctx.lineWidth = Number(this.element.querySelector("[data-diary-size]")?.value ?? 3) * (erasing ? 2.5 : 1);
        ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.lineTo(p.x,p.y); ctx.stroke();
        ctx.globalCompositeOperation = "source-over";
      });
      canvas.addEventListener("pointerup", () => { drawing = false; });
      canvas.addEventListener("pointercancel", () => { drawing = false; });
      editor.append(canvas);
    }
    this.element.querySelector('[data-action="toggleDrawing"]')?.classList.add("active");
  }

  toggleEraser() {
    if (!canEdit(this.journal)) return;
    const editor=this._activeEditor ?? this.element?.querySelector(".diary-content[contenteditable=true]");
    const canvas=editor?.querySelector(".diary-drawing-layer");
    if(!canvas || canvas.dataset.active !== "true") {
      ui.notifications.warn("Ative o desenho antes de usar a borracha.");
      return;
    }
    canvas.dataset.tool = canvas.dataset.tool === "eraser" ? "pen" : "eraser";
    canvas.style.cursor = canvas.dataset.tool === "eraser" ? "cell" : "crosshair";
    this.element.querySelector('[data-action="toggleEraser"]')?.classList.toggle("active", canvas.dataset.tool === "eraser");
  }

  async #paginateOverflow(input) {
    if (!input.isConnected || input.scrollHeight <= input.clientHeight + 2) return;
    const isLeft = input.classList.contains("diary-content-left");
    const pageIndex = this.pageIndex + (isLeft ? 0 : 1);
    const original = input.innerText;
    const words = original.split(/(?<=\s)/);
    let low = 0, high = words.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      input.textContent = words.slice(0, mid).join("");
      if (input.scrollHeight <= input.clientHeight + 2) low = mid;
      else high = mid - 1;
    }
    let keep = words.slice(0, low).join("");
    let overflow = words.slice(low).join("");
    input.textContent = original;
    if (!overflow) return;
    // Evita deixar uma palavra isolada invisível no fim da página.
    const lastBreak = keep.lastIndexOf(" ");
    if (lastBreak > 0 && keep.length - lastBreak < 24) {
      overflow = keep.slice(lastBreak + 1) + overflow;
      keep = keep.slice(0, lastBreak + 1);
    }
    const pages = this.journal.pages.contents;
    let nextPage = pages[pageIndex + 1];
    if (!nextPage) {
      const created = await this.journal.createEmbeddedDocuments("JournalEntryPage", [{
        name: `Página ${pages.length + 1}`,
        type: "text",
        text: { content: "<p></p>", format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML }
      }]);
      nextPage = created[0];
    }
    await pages[pageIndex].update({ "text.content": textToHTML(keep) });
    const nextText = plainText(nextPage.text?.content ?? "");
    await nextPage.update({ "text.content": textToHTML(overflow + nextText) });
    const nextSpreadStart = Math.floor((pageIndex + 1) / 2) * 2;
    this.pageIndex = nextSpreadStart;
    await this.#refresh();
    ui.notifications.info("O texto continuou automaticamente na página seguinte.");
  }

  async saveCurrentPage() {
    if (!canEdit(this.journal)) return;
    const leftInput = this.element?.querySelector(".diary-content-left");
    const rightInput = this.element?.querySelector(".diary-content-right");
    const pages = this.journal.pages.contents;
    const updates = [];
    const prepareContent = input => {
      input.querySelectorAll("span.polyglot-journal[data-polyglot-rendered='true']").forEach(span => {
        span.textContent = span.dataset.polyglotOriginal ?? span.textContent;
        delete span.dataset.polyglotRendered;
        delete span.dataset.polyglotOriginal;
        span.style.font = "";
      });
      input.querySelectorAll("canvas.diary-drawing-layer").forEach(canvas => {
        const image = document.createElement("img");
        image.src = canvas.toDataURL("image/png");
        image.alt = "Desenho";
        image.style.maxWidth = "100%";
        image.style.height = "auto";
        canvas.replaceWith(image);
      });
      return input.innerHTML;
    };
    if (pages[this.pageIndex] && leftInput) pages[this.pageIndex].text.content = prepareContent(leftInput);
    if (pages[this.pageIndex + 1] && rightInput) pages[this.pageIndex + 1].text.content = prepareContent(rightInput);
    if ((pages[this.pageIndex] && leftInput) || (pages[this.pageIndex + 1] && rightInput)) await this.journal.persist();
  }

  async #refresh() {
    await this.render({ force: true });
  }

  async saveDiary() {
    await this.saveCurrentPage();
    ui.notifications.info("Diário salvo.");
  }

  #drawPageTexture(ctx, width, height, text, pageNumber, back = false) {
    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, back ? "#d2bd96" : "#dfd0ae");
    gradient.addColorStop(.12, "#f7eed9");
    gradient.addColorStop(1, back ? "#f6ecd4" : "#eadbb9");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#705333";
    ctx.font = "bold 17px Georgia";
    ctx.fillText(`Página ${pageNumber}`, 24, 34);
    ctx.strokeStyle = "#d4c3a2";
    ctx.beginPath(); ctx.moveTo(22, 45); ctx.lineTo(width - 22, 45); ctx.stroke();
    ctx.fillStyle = "#493820";
    ctx.font = "15px Georgia";
    const words = String(text ?? "").split(/\s+/);
    let line = "", y = 72;
    for (const word of words) {
      const candidate = line ? line + " " + word : word;
      if (ctx.measureText(candidate).width > width - 48 && line) {
        ctx.fillText(line, 24, y); line = word; y += 25;
        if (y > height - 28) break;
      } else line = candidate;
    }
    if (line && y <= height - 28) ctx.fillText(line, 24, y);
    ctx.fillStyle = "#9d8b6e";
    ctx.font = "12px Georgia";
    ctx.fillText(String(pageNumber), width - 34, height - 12);
  }

  #animateMeshPage(book, frontText, backText, frontNumber, backNumber) {
    const canvas = book.querySelector(".diary-flip-canvas");
    if (!canvas) return Promise.resolve();
    const rect = canvas.getBoundingClientRect();
    const spreadWidth = Math.max(320, Math.round(rect.width));
    const pageWidth = spreadWidth / 2;
    const height = Math.max(260, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = spreadWidth * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext("2d");
    const front = document.createElement("canvas");
    const back = document.createElement("canvas");
    front.width = back.width = Math.round(pageWidth * dpr);
    front.height = back.height = height * dpr;
    const fctx = front.getContext("2d"), bctx = back.getContext("2d");
    fctx.scale(dpr, dpr); bctx.scale(dpr, dpr);
    this.#drawPageTexture(fctx, pageWidth, height, frontText, frontNumber);
    this.#drawPageTexture(bctx, pageWidth, height, backText, backNumber, true);

    // Mais subdivisões deixam a curvatura da folha menos facetada durante a virada.
    const columns = 48, rows = 32, duration = 1050;
    const started = performance.now();
    const ease = t => t < .5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;

    return new Promise(resolve => {
      const frame = now => {
        const progress = Math.min(1, (now - started) / duration);
        const angle = ease(progress) * Math.PI;
        const cosine = Math.cos(angle), sine = Math.sin(angle);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, spreadWidth, height);

        // A folha nasce na dobra central e termina sobre a página oposta.
        // A malha é projetada em 3D com uma curvatura que varia por coluna e linha.
        const points = [];
        for (let row = 0; row <= rows; row++) {
          const v = row / rows;
          for (let col = 0; col <= columns; col++) {
            const u = col / columns;
            const curl = Math.sin(u * Math.PI);
            const bend = Math.sin(v * Math.PI);
            points.push({
              x: pageWidth + u * pageWidth * cosine + curl * sine * pageWidth * .19,
              y: v * height + curl * sine * bend * 25,
              u, v
            });
          }
        }

        // O verso é propositalmente branco: evita o efeito de texto espelhado durante a virada.
        const texture = cosine >= 0 ? front : null;
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < columns; col++) {
            const a = points[row * (columns + 1) + col];
            const b = points[row * (columns + 1) + col + 1];
            const c = points[(row + 1) * (columns + 1) + col];
            const d = points[(row + 1) * (columns + 1) + col + 1];
            for (const triangle of [[a, b, c], [b, d, c]]) {
              const [p1, p2, p3] = triangle;
              const sx = [p1.u * pageWidth, p2.u * pageWidth, p3.u * pageWidth];
              const sy = [p1.v * height, p2.v * height, p3.v * height];
              const determinant = sx[0] * (sy[1] - sy[2]) + sx[1] * (sy[2] - sy[0]) + sx[2] * (sy[0] - sy[1]);
              if (Math.abs(determinant) < .001) continue;
              const A = (p1.x * (sy[1] - sy[2]) + p2.x * (sy[2] - sy[0]) + p3.x * (sy[0] - sy[1])) / determinant;
              const C = (p1.x * (sx[2] - sx[1]) + p2.x * (sx[0] - sx[2]) + p3.x * (sx[1] - sx[0])) / determinant;
              const E = (p1.y * (sy[1] - sy[2]) + p2.y * (sy[2] - sy[0]) + p3.y * (sy[0] - sy[1])) / determinant;
              const F = (p1.y * (sx[2] - sx[1]) + p2.y * (sx[0] - sx[2]) + p3.y * (sx[1] - sx[0])) / determinant;
              const G = p1.x - A * sx[0] - C * sy[0];
              const H = p1.y - E * sx[0] - F * sy[0];
              ctx.save();
              ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y); ctx.closePath(); ctx.clip();
              ctx.setTransform(dpr * A, dpr * E, dpr * C, dpr * F, dpr * G, dpr * H);
              if (texture) ctx.drawImage(texture, 0, 0, pageWidth, height);
              else {
                ctx.fillStyle = "#f4ead2";
                ctx.fillRect(0, 0, pageWidth, height);
              }
              ctx.restore();
            }
          }
        }

        const shade = ctx.createLinearGradient(pageWidth - 30, 0, pageWidth + 50, 0);
        shade.addColorStop(0, "rgba(35,22,10,0)");
        shade.addColorStop(.5, `rgba(35,22,10,${.08 + Math.abs(sine) * .24})`);
        shade.addColorStop(1, "rgba(35,22,10,0)");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, spreadWidth, height);

        if (progress < 1) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
  }

  async turnSpread(direction) {
    if (this._turnBusy) return;
    this._turnBusy = true;
    try {
      if (this._paginationPromise) await this._paginationPromise;
      const nextIndex = direction === "next" ? this.pageIndex + 2 : this.pageIndex - 2;
      if (nextIndex < 0 || (direction === "next" && nextIndex >= this.journal.pages.size)) return;
      await this.saveCurrentPage();
      this._turnDirection = direction;
      const book = this.element?.querySelector(".diary-book");
      if (!book) {
        this.pageIndex = nextIndex;
        await this.#refresh();
        return;
      }
      const pages = this.journal.pages.contents;
      const frontPage = direction === "next" ? pages[this.pageIndex + 1] : pages[this.pageIndex];
      const backPage = direction === "next" ? pages[this.pageIndex + 2] : pages[this.pageIndex - 1];
      book.classList.remove("turn-next", "turn-previous");
      book.classList.add(direction === "next" ? "turn-next" : "turn-previous");
      await this.#animateMeshPage(
        book,
        plainText(frontPage?.text?.content ?? ""),
        plainText(backPage?.text?.content ?? ""),
        direction === "next" ? this.pageIndex + 2 : this.pageIndex + 1,
        direction === "next" ? this.pageIndex + 3 : this.pageIndex
      );
      this.pageIndex = nextIndex;
      await this.#refresh();
    } catch (error) {
      console.error("[Diário de Aventuras] Falha ao virar página:", error);
      ui.notifications.error("Não foi possível virar a página. Tente novamente.");
    } finally {
      this._turnBusy = false;
    }
  }

  async previousPage() {
    await this.turnSpread("previous");
  }

  async nextPage() {
    await this.turnSpread("next");
  }

  async addPage() {
    if (!canEdit(this.journal)) return;
    await this.saveCurrentPage();
    const count = this.journal.pages.size;
    const additions = Array.from({ length: 2 }, (_, offset) => ({
      name: `Página ${count + offset + 1}`,
      type: "text",
      text: { content: "<p></p>", format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML }
    }));
    await this.journal.createEmbeddedDocuments("JournalEntryPage", additions);
    await this.#refresh();
  }

  async shareDiary() {
    if (!game.user.isGM && this.journal.permissionFor(game.user.id) < LEVEL.OWNER) return;
    const users = game.users.filter(user => !user.isGM && user.id !== this.journal.creatorId);
    if (!users.length) {
      ui.notifications.info("Não há outros jogadores nesta mesa.");
      return;
    }
    const choices = users.map(user => `<label class="diary-share-user"><input type="checkbox" name="shareUser" value="${user.id}" ${this.journal.permissionFor(user.id) >= LEVEL.VIEWER ? "checked" : ""}><span>${foundry.utils.escapeHTML(user.name)}</span></label>`).join("");
    const DialogV2 = foundry.applications.api.DialogV2;
    const selected = await DialogV2.prompt({
      window: { title: "Compartilhar diário" },
      content: `<div class="diary-share-list">${choices}</div><p class="hint">Jogadores selecionados poderão visualizar este diário. O Mestre sempre poderá acessá-lo.</p>`,
      ok: {
        label: "Salvar compartilhamento",
        callback: (_event, button) => [...button.form.querySelectorAll('input[name="shareUser"]:checked')].map(input => input.value)
      }
    });
    if (selected === null || selected === undefined) return;
    const ownership = { ...this.journal.ownership };
    for (const user of users) {
      ownership[user.id] = selected.includes(user.id) ? LEVEL.VIEWER : LEVEL.NONE;
    }
    ownership[this.journal.creatorId] = LEVEL.OWNER;
    await this.journal.update({ ownership });
    ui.notifications.info("Permissões do diário atualizadas.");
  }

  async deleteDiary() {
    if (!game.user.isGM && this.journal.permissionFor(game.user.id) < LEVEL.OWNER) return;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Excluir diário" },
      content: `<p>Tem certeza de que deseja excluir <strong>${foundry.utils.escapeHTML(this.journal.name)}</strong>? Esta ação não pode ser desfeita.</p>`,
      yes: { label: "Excluir" },
      no: { label: "Cancelar" }
    });
    if (!confirmed) return;
    await this.journal.delete();
    this.close();
    ui.notifications.info("Diário excluído.");
  }

  async closeDiary() {
    const format = this.journal.format;
    if (format === "papyrus") {
      this.element?.querySelector(".diary-papyrus")?.classList.add("is-rolling");
      await new Promise(resolve => window.setTimeout(resolve, 500));
    }
    await this.saveCurrentPage();
    this.close();
  }
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "database", { scope: "world", config: false, type: Object, default: { diaries: {} } });
  log("Módulo inicializado.");
});

Hooks.on("renderJournalDirectory", (_app, html) => {
  const root = getRoot(html);
  if (!root || root.querySelector("[data-diary-library-button]")) return;
  const header = root.querySelector(".directory-header") ?? root.querySelector(".header-actions");
  if (!header) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "diary-directory-button";
  button.dataset.diaryLibraryButton = "true";
  button.innerHTML = '<i class="fa-solid fa-book-open"></i><span>Diários</span>';
  button.addEventListener("click", () => new DiaryLibraryApplication().render({ force: true }));
  header.append(button);
});

async function processGMRequest(payload) {
  const db = foundry.utils.deepClone(game.settings.get(MODULE_ID, "database") ?? { diaries: {} });
  db.diaries ??= {};
  const actor = game.users.get(payload.userId);
  if (!actor) throw new Error("Jogador não encontrado.");
  let diary;
  if (payload.action === "create") {
    if (!String(payload.name ?? "").trim()) throw new Error("Nome inválido.");
    const id = foundry.utils.randomID();
    const format = ["stone", "paper", "papyrus"].includes(payload.format) ? payload.format : "paper";
    diary = {
      id, name: String(payload.name).trim().slice(0, 120), format,
      creatorId: actor.id, createdAt: Date.now(), ownership: { [actor.id]: LEVEL.OWNER },
      pages: format === "paper"
        ? [{ name: "Página 1", text: { content: "<p></p>" } }, { name: "Página 2", text: { content: "<p></p>" } }]
        : [{ name: "Conteúdo", text: { content: "<p></p>" } }]
    };
    db.diaries[id] = diary;
  } else {
    diary = db.diaries[payload.diary?.id ?? payload.diaryId];
    if (!diary) throw new Error("Diário não encontrado.");
    const level = Number(diary.ownership?.[actor.id] ?? LEVEL.NONE);
    if (payload.action === "save") {
      if (!actor.isGM && level < LEVEL.EDITOR) throw new Error("Você não tem permissão para editar este diário.");
      if (payload.diary.creatorId !== diary.creatorId) throw new Error("Proprietário inválido.");
      diary.pages = payload.diary.pages;
      diary.name = payload.diary.name;
      diary.format = payload.diary.format;
    } else if (payload.action === "permissions") {
      if (!actor.isGM && level < LEVEL.OWNER) throw new Error("Somente o proprietário pode alterar permissões.");
      diary.ownership = payload.ownership;
      if (payload.name) diary.name = payload.name;
    } else if (payload.action === "delete") {
      if (!actor.isGM && level < LEVEL.OWNER) throw new Error("Somente o proprietário pode excluir este diário.");
      delete db.diaries[payload.diaryId];
      diary = null;
    } else throw new Error("Operação desconhecida.");
  }
  await game.settings.set(MODULE_ID, "database", db);
  return diary ? { diary } : { deleted: true };
}

Hooks.once("ready", () => {
  game.socket.on(`module.${MODULE_ID}`, async payload => {
    if (payload?.action === "response") {
      if (payload.to !== game.user.id) return;
      const pending = pendingRequests.get(payload.requestId);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      pendingRequests.delete(payload.requestId);
      if (payload.ok) pending.resolve(payload.data);
      else pending.reject(new Error(payload.error ?? "Operação recusada."));
      return;
    }
    if (!game.user.isGM || !payload?.requestId) return;
    try {
      const data = await processGMRequest(payload);
      game.socket.emit(`module.${MODULE_ID}`, {
        action: "response", to: payload.userId, requestId: payload.requestId, ok: true, data
      });
    } catch (error) {
      console.error("[Diário de Aventuras] Operação recusada:", error);
      game.socket.emit(`module.${MODULE_ID}`, {
        action: "response", to: payload.userId, requestId: payload.requestId, ok: false, error: error.message
      });
    }
  });
  game.modules.get(MODULE_ID).api = {
    openLibrary: () => new DiaryLibraryApplication().render({ force: true }),
    createDiary,
    DiaryApplication
  };
  log("Pronto. Biblioteca própria de diários carregada.");
});