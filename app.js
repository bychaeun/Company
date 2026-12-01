(function () {
  "use strict";

  const config = window.COMPANY_CONFIG || {};
  const syncMinutes = Number(config.SYNC_INTERVAL_MINUTES) || 30;
  const pageSize = 24;   // 2·3·4열 어디서든 줄이 꽉 차게

  const state = {
    records: [],
    query: "",
    category: "",
    subcategory: "",
    page: 1,
    sort: readSort(),
    currentRecordId: null
  };
  function readSort(){try{const v=localStorage.getItem('chae-note-sort');return ['sheet','recent','title'].includes(v)?v:'sheet';}catch{return 'sheet';}}

  const el = {
    list: document.querySelector("#knowledge-list"),
    empty: document.querySelector("#empty-state"),
    count: document.querySelector("#result-count"),
    search: document.querySelector("#search-input"),
    subcategory: document.querySelector("#subcategory-select"),
    pagination: document.querySelector("#pagination"),
    categories: document.querySelector("#category-nav"),
    syncDot: document.querySelector("#sync-dot"),
    syncLabel: document.querySelector("#sync-label"),
    refresh: document.querySelector("#refresh-button"),
    banner: document.querySelector("#connection-banner"),
    dialog: document.querySelector("#detail-dialog"),
    dialogContent: document.querySelector("#dialog-content"),
    install: document.querySelector("#install-button"),
    installDialog: document.querySelector("#install-dialog"),
    addNote: document.querySelector("#add-note-button"),
    noteEditor: document.querySelector("#note-editor-dialog"),
    noteEditorForm: document.querySelector("#note-editor-form"),
    noteEditorMessage: document.querySelector("#note-editor-message"),
    noteDelete: document.querySelector("#note-delete-button"),
    noteCategory: document.querySelector("#note-category"),
    noteCategoryNew: document.querySelector("#note-category-new"),
    noteSubcategory: document.querySelector("#note-subcategory"),
    noteSubcategoryNew: document.querySelector("#note-subcategory-new"),
    noteAddress: document.querySelector("#note-address"),
    noteImages: document.querySelector("#note-images"),
    noteImageIds: document.querySelector("#note-image-ids"),
    noteImagePreview: document.querySelector("#note-image-preview"),
    toast: document.querySelector("#toast")
  };
  let pendingImages = [];
  let noteSaving=false;
  let noteRequest=null;
  let editingTitle=null;
  let notesLoading=false, notesRevision=0, selecting=false, selectionBusy=false, suppressClickUntil=0;
  const selectedNotes=new Set();
  const categoryFilters=document.createElement('section');categoryFilters.className='note-filters';categoryFilters.setAttribute('aria-label','메모 분류');
  const categoryDialog=document.createElement('dialog');categoryDialog.className='note-category-dialog';categoryDialog.setAttribute('aria-labelledby','category-dialog-title');categoryDialog.innerHTML='<header><h2 id="category-dialog-title">메모 카테고리</h2><button type="button" class="install-button" data-category-close aria-label="카테고리 닫기">×</button></header>';
  document.body.append(categoryDialog);categoryDialog.append(categoryFilters);categoryFilters.append(el.categories);
  const categoryDone=document.createElement('button');categoryDone.type='button';categoryDone.className='install-button category-done';categoryDone.textContent='선택 완료';categoryDialog.append(categoryDone);categoryDone.onclick=()=>categoryDialog.close();categoryDialog.querySelector('[data-category-close]').onclick=()=>categoryDialog.close();
  const categorySummary=document.createElement('button');categorySummary.type='button';categorySummary.className='category-summary';categorySummary.hidden=true;document.querySelector('.search-panel').after(categorySummary);categorySummary.onclick=()=>categoryDialog.showModal();
  const subcategoryButtons=document.createElement('div');subcategoryButtons.className='subcategory-buttons';subcategoryButtons.setAttribute('aria-label','소분류');categoryFilters.append(subcategoryButtons);el.subcategory.closest('.select-box')?.setAttribute('hidden','');el.subcategory.hidden=true;
  const notesMenu=document.createElement('button');notesMenu.type='button';notesMenu.className='category-button';notesMenu.textContent='전체 메모';notesMenu.onclick=()=>document.querySelector('.brand').click();document.querySelector('.sidebar').prepend(notesMenu);
  subcategoryButtons.onclick=event=>{const b=event.target.closest('[data-subcategory]');if(!b)return;state.subcategory=b.dataset.subcategory;state.page=1;renderSubcategories();renderCards();};
  const deleteDialog=document.createElement('dialog');deleteDialog.className='detail-dialog note-delete-confirm';
  deleteDialog.innerHTML='<h2>선택한 메모 삭제</h2><p></p><form method="dialog"><button class="install-button" value="cancel">취소</button><button class="install-button" value="delete">삭제하기</button></form>';
  document.body.append(deleteDialog);
  function confirmSelectionDelete(count){
    deleteDialog.querySelector('p').textContent=`메모 ${count}개를 시트에서도 삭제합니다. 되돌릴 수 없어요.`;
    deleteDialog.returnValue='cancel';deleteDialog.showModal();
    return new Promise(resolve=>deleteDialog.addEventListener('close',()=>resolve(deleteDialog.returnValue==='delete'),{once:true}));
  }
  const selectionBar=document.createElement('div');
  selectionBar.className='note-selection-bar';selectionBar.hidden=true;
  selectionBar.innerHTML='<span aria-live="polite"></span><button type="button" class="install-button" data-selection-delete>선택 삭제</button><button type="button" class="install-button" data-selection-cancel>취소</button>';
  el.list.before(selectionBar);
  function updateSelection() {
    selectionBar.hidden=!selecting;
    selectionBar.querySelector('span').textContent=`${selectedNotes.size}개 선택`;
    selectionBar.querySelector('[data-selection-delete]').disabled=selectionBusy||!selectedNotes.size;
    selectionBar.querySelector('[data-selection-cancel]').disabled=selectionBusy;
  }
  selectionBar.querySelector('[data-selection-cancel]').onclick=()=>{selecting=false;selectedNotes.clear();renderCards();};
  selectionBar.querySelector('[data-selection-delete]').onclick=async()=>{
    if(selectionBusy||!selectedNotes.size||window.CHAE_AUTH?.user?.role!=='admin')return;
    if(deleteDialog.open||!await confirmSelectionDelete(selectedNotes.size))return;
    selectionBusy=true;updateSelection();
    const ids=[...selectedNotes];
    try {
      const titles=ids.map(id=>state.records.find(r=>r.noteId===id)?.title??'');
      await window.ZIP_API.request('deleteNotes',{noteIds:ids,expectedTitles:titles});
      notesRevision++;state.records=state.records.filter(r=>!ids.includes(r.noteId));
      selectedNotes.clear();selecting=false;render();showToast('선택한 메모를 시트에서도 삭제했어요');loadData(true);
    }catch(error){showToast(error.message);}
    finally{selectionBusy=false;updateSelection();}
  };
  let holdTimer,holdStart,holdTriggered=false;
  const cancelHold=()=>{clearTimeout(holdTimer);if(holdTriggered)suppressClickUntil=Date.now()+800;};
  el.list.addEventListener('pointerdown',event=>{
    if(event.button!==0||window.CHAE_AUTH?.user?.role!=='admin')return;
    const card=event.target.closest('[data-id]');if(!card)return;
    holdTriggered=false;
    holdStart={x:event.clientX,y:event.clientY};
    holdTimer=setTimeout(()=>{
      const record=state.records.find(r=>r.id===Number(card.dataset.id));if(!record?.noteId)return;
      if(selectedNotes.size>=100&&!selectedNotes.has(record.noteId))return;
      holdTriggered=true;selecting=true;selectedNotes.add(record.noteId);suppressClickUntil=Date.now()+800;renderCards();
    },500);
  });
  el.list.addEventListener('pointermove',event=>{if(holdStart&&Math.hypot(event.clientX-holdStart.x,event.clientY-holdStart.y)>10)cancelHold();});
  ['pointerup','pointercancel','pointerleave'].forEach(type=>el.list.addEventListener(type,cancelHold));
  el.list.addEventListener('contextmenu',event=>{if(event.target.closest('[data-id]')&&window.CHAE_AUTH?.user?.role==='admin')event.preventDefault();});

  function jsonToRecords(data) {
    const rows = Array.isArray(data) ? data : data.records;
    if (!Array.isArray(rows)) return [];
    return rows.map((record, index) => ({
      id: index,
      noteId: String(record.noteId || ""),
      category: String(record.category || record["대분류"] || "기타").trim(),
      subcategory: String(record.subcategory || record["소분류"] || "").trim(),
      title: String(record.title || record["제목"] || "제목 없음").trim(),
      address: String(record.address || record["주소"] || "").trim(),
      content: String(record.content || record["내용"] || "").trim(),
      images: Array.isArray(record.images) ? record.images.map(normalizeImageUrl).filter(Boolean) : splitImages(String(record.images || record["이미지"] || "")),
      imageText: String(record.imageText || record["이미지"] || "").trim(),
      updatedAt: String(record.updatedAt || record["수정일"] || "").trim()
    })).filter((record) => record.title !== "제목 없음" || record.content).map(record => Object.assign(record, {search: searchable(record)}));
  }

  function splitImages(value) {
    return value.split(/\s*[|\n;]\s*/).map(normalizeImageUrl).filter(Boolean);
  }

  function normalizeImageUrl(url) {
    const value = url.trim();
    if (!value) return "";
    if (/^[-\w]{10,200}$/.test(value)) return value;
    return "";
  }

  function escapeHTML(value) {
    const node = document.createElement("div");
    node.textContent = String(value || "");
    return node.innerHTML;
  }

  function searchable(record) {
    return [record.category, record.subcategory, record.title, record.address, record.content]
      .join(" ")
      .toLocaleLowerCase("ko");
  }

  // Every word must match somewhere ("서초 3층" finds notes containing both words in any field).
  const sorters = {
    recent: (a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "") || a.id - b.id,
    title: (a, b) => a.title.localeCompare(b.title, "ko") || a.id - b.id
  };
  function visibleRecords() {
    const words = state.query.trim().toLocaleLowerCase("ko").split(/\s+/).filter(Boolean);
    const records = state.records.filter((record) => {
      if (state.category && record.category !== state.category) return false;
      if (state.subcategory && record.subcategory !== state.subcategory) return false;
      const text = record.search ?? searchable(record);
      return words.every((word) => text.includes(word));
    });
    return sorters[state.sort] ? records.sort(sorters[state.sort]) : records;
  }
  function pageButtons(current, count) {
    if (count <= 9) return Array.from({ length: count }, (_, index) => index + 1);
    const pages = new Set([1, count, current - 1, current, current + 1]);
    if (current <= 4) [2, 3, 4, 5].forEach((page) => pages.add(page));
    if (current >= count - 3) [count - 4, count - 3, count - 2, count - 1].forEach((page) => pages.add(page));
    const sorted = [...pages].filter((page) => page >= 1 && page <= count).sort((a, b) => a - b);
    return sorted.flatMap((page, index) => index && page - sorted[index - 1] > 1 ? ["gap", page] : [page]);
  }

  function renderCategories() {
    const counts = new Map();
    state.records.forEach((record) => counts.set(record.category, (counts.get(record.category) || 0) + 1));
    const categoryButtons = Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0], "ko"))
      .map(([category, count]) => [category, category, count]);
    const buttons = [["", "전체", state.records.length],...categoryButtons];
    const markup = entries=>entries.map(([value, label, count]) => `
      <button class="category-button ${state.category === value ? "active" : ""}" type="button" data-category="${escapeHTML(value)}">
        <span>${escapeHTML(label)}</span><span>${count}</span>
      </button>`).join('');
    el.categories.innerHTML=markup(buttons);
  }

  function renderSubcategories() {
    const values = Array.from(new Set(state.records
      .filter((record) => !state.category || record.category === state.category)
      .map((record) => record.subcategory)
      .filter(Boolean))).sort((a, b) => a.localeCompare(b, "ko"));
    if (state.subcategory && !values.includes(state.subcategory)) state.subcategory = "";
    el.subcategory.innerHTML = `<option value="">모든 소분류</option>${values.map((value) => `<option value="${escapeHTML(value)}">${escapeHTML(value)}</option>`).join("")}`;
    el.subcategory.value = state.subcategory;
    categorySummary.hidden=!state.category;categorySummary.textContent=[state.category,state.subcategory].filter(Boolean).join(' / ')+' · 변경';
    subcategoryButtons.hidden=!state.category||!values.length;
    subcategoryButtons.innerHTML=[['','전체 소분류'],...values.map(v=>[v,v])].map(([value,label])=>`<button type="button" data-subcategory="${escapeHTML(value)}" aria-pressed="${state.subcategory===value}" class="filter-chip ${state.subcategory===value?'active':''}">${escapeHTML(label)}</button>`).join('');
  }

  function renderCards() {
    updateSelection();
    const records = visibleRecords();
    const canEdit = window.CHAE_AUTH?.user?.role === "admin";
    const pageCount = Math.max(1, Math.ceil(records.length / pageSize));
    state.page = Math.min(Math.max(1, state.page), pageCount);
    const pageRecords = records.slice((state.page - 1) * pageSize, state.page * pageSize);
    el.count.textContent = records.length.toLocaleString("ko-KR");
    el.empty.hidden = records.length > 0;
    el.list.hidden = records.length === 0;
    const mk = (v) => state.query.trim() && window.ZIP_MARK ? window.ZIP_MARK(v, state.query) : escapeHTML(v);
    el.list.innerHTML = pageRecords.map((record) => {
      const image = record.images[0];
      return `<article class="knowledge-card ${selectedNotes.has(record.noteId)?'is-selected':''} ${image ? "has-image" : ""}">
        <button class="card-button" type="button" data-id="${record.id}" aria-label="${escapeHTML(record.title)} ${selecting?'선택':'자세히 보기'}" ${selecting?`aria-pressed="${selectedNotes.has(record.noteId)}"`:''}>
          ${selectedNotes.has(record.noteId)?'<span class="note-selected-mark" aria-label="선택됨">✓</span>':''}
          <div>
            <div class="card-category"><span>${mk(record.category)}</span>${record.subcategory ? `<span>${mk(record.subcategory)}</span>` : ""}</div>
            <h2 class="card-title">${mk(record.title)}</h2>
            ${record.address ? `<p class="card-address"><span aria-hidden="true">⌖</span>${mk(record.address)}</p>` : ""}
            <p class="card-preview">${state.query.trim()&&window.ZIP_SNIPPET?window.ZIP_SNIPPET(record.content,state.query):escapeHTML(record.content)}</p>
          </div>
          ${image ? `<img class="card-image" data-private-image="${escapeHTML(image)}" data-thumb alt="메모 참고 이미지" loading="lazy" decoding="async" />` : ""}
        </button>
        ${canEdit && record.noteId ? `<button class="card-edit-icon" type="button" data-edit-id="${record.id}" aria-label="${escapeHTML(record.title)} 수정" title="메모 수정"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16v4Zm9.5-13.5 4 4" /></svg></button>` : ""}
      </article>`;
    }).join("");
    el.pagination.hidden = records.length <= pageSize;
    el.pagination.innerHTML = records.length <= pageSize ? "" : `
      <button class="page-arrow" type="button" data-page="${state.page - 1}" ${state.page === 1 ? "disabled" : ""} aria-label="이전 페이지">‹</button>

      ${pageButtons(state.page, pageCount).map((page) => page === "gap" ? '<span class="page-gap" aria-hidden="true">…</span>' : `<button type="button" data-page="${page}" class="page-number ${page === state.page ? "active" : ""}" ${page === state.page ? 'aria-current="page"' : ""}>${page}</button>`).join("")}
      <button class="page-arrow" type="button" data-page="${state.page + 1}" ${state.page === pageCount ? "disabled" : ""} aria-label="다음 페이지">›</button>`;
    hydrateImages(el.list);
  }

  function render() {
    renderCategories();
    renderSubcategories();
    renderCards();
  }

  function openDetail(id) {
    const record = state.records.find((item) => item.id === Number(id));
    if (!record) return;
    state.currentRecordId = record.id;
    el.dialogContent.innerHTML = `<article class="dialog-body">
      <p class="dialog-category">${escapeHTML(record.category)}${record.subcategory ? ` · ${escapeHTML(record.subcategory)}` : ""}</p>
      <h2>${escapeHTML(record.title)}</h2>
      ${record.address ? `<div class="dialog-address"><span aria-hidden="true">⌖</span><span class="dialog-address-text">${escapeHTML(record.address)}</span><button class="address-copy-button" type="button" data-copy-address aria-label="주소 복사" title="주소 복사"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="3"/><path d="M15 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg></button><span class="address-copy-status" role="status" aria-live="polite"></span></div>` : ""}
      <div class="dialog-copy">${escapeHTML(record.content)}</div>
      ${record.images.length ? `<div class="dialog-images">${record.images.map((url, index) => `<img data-private-image="${escapeHTML(url)}" alt="${escapeHTML(record.title)} 참고 이미지 ${index + 1}" decoding="async" />`).join("")}</div>` : ""}
      ${record.updatedAt ? `<p class="dialog-updated">마지막 수정 ${escapeHTML(record.updatedAt)}</p>` : ""}
      <button class="dialog-save" type="button" data-dialog-save>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0 4-4m-4 4-4-4M5 19h14" /></svg>
        이 메모를 이미지로 저장
      </button>
    </article>`;
    document.querySelector("#dialog-edit-button").hidden = !(window.CHAE_AUTH?.user?.role === "admin" && record.noteId);
    el.dialog.showModal();
    hydrateImages(el.dialogContent);
  }

  async function copyAddress(button) {
    const record = state.records.find((item) => item.id === state.currentRecordId);
    if (!record?.address || button.disabled) return;
    const status = button.parentElement.querySelector(".address-copy-status");
    button.disabled = true;
    status.textContent = "";
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(record.address);
      } else {
        const input = document.createElement("textarea");
        input.value = record.address;
        input.className = "address-copy-fallback";
        input.readOnly = true;
        el.dialog.append(input);
        try {
          input.select();
          if (!document.execCommand("copy")) throw new Error("Copy failed");
        } finally {
          input.remove();
          button.focus({ preventScroll: true });
        }
      }
      status.textContent = "복사했어요!";
    } catch {
      status.textContent = "복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.";
    } finally {
      button.disabled = false;
    }
  }

  function editorValue(select, input) {
    return select.value === "__new__" ? input.value.trim() : select.value.trim();
  }

  function renderEditorSubcategories(category, selected = "") {
    const values = Array.from(new Set(state.records.filter((item) => item.category === category).map((item) => item.subcategory).filter(Boolean))).sort((a, b) => a.localeCompare(b, "ko"));
    if (selected && !values.includes(selected)) values.unshift(selected);
    el.noteSubcategory.innerHTML = `<option value="">소분류 없음</option>${values.map((value) => `<option value="${escapeHTML(value)}">${escapeHTML(value)}</option>`).join("")}<option value="__new__">＋ 새 소분류 추가</option>`;
    el.noteSubcategory.value = selected || "";
    el.noteSubcategoryNew.hidden = true;
    el.noteSubcategoryNew.value = "";
  }

  function renderImagePreview() {
    const saved = el.noteImageIds.value.split(/[|\n;]/).map((value) => value.trim()).filter(Boolean);
    const rows = [
      ...saved.map((id, index) => `<span>기존 사진 ${index + 1}<button type="button" data-remove-saved="${index}" aria-label="기존 사진 ${index + 1} 제외">×</button></span>`),
      ...pendingImages.map((file, index) => `<span>${escapeHTML(file.name)}<button type="button" data-remove-pending="${index}" aria-label="${escapeHTML(file.name)} 제외">×</button></span>`)
    ];
    el.noteImagePreview.innerHTML = rows.join("");
  }

  function openNoteEditor(record = null) {
    if(noteSaving)return;
    if(String(record?.noteId||'').startsWith('pending:')){showToast('아직 시트에 저장하는 중이에요. 잠시 후 다시 열어 주세요.');return;}
    editorOpenToken++;
    noteRequest=null;
    if (window.CHAE_AUTH?.user?.role !== "admin") return;
    const categories = Array.from(new Set(state.records.map((item) => item.category).filter(Boolean))).sort((a, b) => a.localeCompare(b, "ko"));
    const selectedCategory = record?.category || state.category || categories[0] || "";
    if (selectedCategory && !categories.includes(selectedCategory)) categories.unshift(selectedCategory);
    el.noteCategory.innerHTML = `${categories.map((value) => `<option value="${escapeHTML(value)}">${escapeHTML(value)}</option>`).join("")}<option value="__new__">＋ 새 대분류 추가</option>`;
    el.noteCategory.value = selectedCategory || "__new__";
    el.noteCategoryNew.hidden = el.noteCategory.value !== "__new__";
    el.noteCategoryNew.value = "";
    renderEditorSubcategories(selectedCategory, record?.subcategory || "");
    document.querySelector("#note-editor-title").textContent = record ? "메모 수정" : "새 메모 작성";
    document.querySelector("#note-editor-id").value = record?.noteId || "";
    editingTitle = record?.title ?? null;
    document.querySelector("#note-title").value = record?.title || "";
    el.noteAddress.value = record?.address || "";
    document.querySelector("#note-content").value = record?.content || "";
    el.noteImageIds.value = record?.imageText || "";
    el.noteImages.value = "";
    pendingImages = [];
    renderImagePreview();
    el.noteDelete.hidden = !record;
    el.noteEditorMessage.textContent = "저장하면 Google 시트와 앱에 바로 반영돼요.";
    el.noteEditor.showModal();
    document.querySelector(record ? "#note-title" : "#note-category").focus();
  }

  async function imagePayload(file) {
    if (window.ZIP_PHOTO) return (await window.ZIP_PHOTO.prepare(file, { fallbackName: '메모 사진', maxMB: 20 })).payload;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 20 * 1024 * 1024) throw new Error("PNG·JPG·WebP 사진은 장당 20MB까지 첨부할 수 있어요.");
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d", { alpha: false });
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", .84));
      if (!blob) throw new Error("사진을 처리하지 못했어요.");
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
      return { name: file.name.replace(/\.[^.]+$/, "") + ".jpg", mime: "image/jpeg", base64: String(dataUrl).split(",")[1] };
    } finally { URL.revokeObjectURL(url); }
  }

  let editorOpenToken=0;
  // 뒤에서 저장 중일 때 창을 닫으려 하면 한 번 묻는다.
  window.addEventListener('beforeunload',event=>{if((window.ZIP_PENDING_SAVES||0)>0){event.preventDefault();event.returnValue='';}});
  async function saveNote(event) {
    event.preventDefault();
    if(noteSaving)return;
    if (window.CHAE_AUTH?.user?.role !== "admin") return;
    const submit = el.noteEditorForm.querySelector('button[type="submit"]');
    const noteId = document.querySelector("#note-editor-id").value;
    const payload = {
      noteId,
      category: editorValue(el.noteCategory, el.noteCategoryNew),
      subcategory: editorValue(el.noteSubcategory, el.noteSubcategoryNew),
      title: document.querySelector("#note-title").value.trim(),
      address: el.noteAddress.value.trim(),
      content: document.querySelector("#note-content").value.trim(),
      imageText: el.noteImageIds.value.trim()
    };
    if(!payload.category){el.noteEditorMessage.textContent='새 대분류 이름을 입력해 주세요.';el.noteCategoryNew.focus();return;}
    if(/[\\/\?\*\[\]:]/.test(payload.category)||['접근관리','체크리스트','내 스펙관리','디자인 보드','디자인 대지','샘플북','영업 기록'].includes(payload.category)||payload.category.startsWith('메모_백업')){
      el.noteEditorMessage.textContent='대분류에는 / \\ ? * [ ] : 문자를 쓸 수 없고, 관리용 시트 이름은 사용할 수 없어요.';return;
    }
    if(el.noteSubcategory.value==='__new__'&&!payload.subcategory){el.noteEditorMessage.textContent='새 소분류 이름을 입력해 주세요.';el.noteSubcategoryNew.focus();return;}
    noteSaving=true;
    submit.disabled = true;
    el.noteEditorMessage.textContent = "Google 시트에 저장하고 있어요.";
    try {
      if (pendingImages.length) {
        const queue = [...pendingImages], uploaded = new Map();
        const progress = () => { el.noteEditorMessage.textContent = `사진을 올리고 있어요. 남은 사진 ${pendingImages.length - uploaded.size}장`; };
        progress();
        const worker = async () => { while (queue.length) { const file = queue.shift(); const result = await window.ZIP_API.request("uploadNoteImage", await imagePayload(file)); uploaded.set(file, result.fileId); progress(); } };
        try { const failed = (await Promise.allSettled([worker(), worker()])).find((result) => result.status === "rejected"); if (failed) throw failed.reason; }
        finally {
          // Keep the original order and remember finished uploads even when another photo failed.
          const ids = pendingImages.filter((file) => uploaded.has(file)).map((file) => uploaded.get(file));
          el.noteImageIds.value = [el.noteImageIds.value, ...ids].filter(Boolean).join('|');
          pendingImages = pendingImages.filter((file) => !uploaded.has(file)); renderImagePreview();
        }
      }
      payload.imageText = el.noteImageIds.value;
      const signature=JSON.stringify(payload);
      if(!noteRequest||noteRequest.signature!==signature)noteRequest={signature,id:crypto.randomUUID()};
      payload.requestId=noteRequest.id;
      if(noteId&&typeof editingTitle==='string')payload.expectedTitle=editingTitle;
      // 기다리지 않고 바로 반영: 목록에 먼저 넣고 창을 닫은 뒤, 시트 저장은 뒤에서 한다. 실패하면 되돌리고 입력한 그대로 창을 다시 연다.
      const before=state.records,tempId=noteId||`pending:${payload.requestId}`,openToken=++editorOpenToken;
      const optimistic={...payload,noteId:tempId,images:splitImages(payload.imageText),updatedAt:new Date().toLocaleDateString('sv-SE')};
      notesRevision++;
      state.records=jsonToRecords({records:[...state.records.filter(r=>r.noteId!==noteId),optimistic]});
      state.query='';el.search.value='';state.category='';state.subcategory='';state.page=1;render();
      el.noteEditor.close();noteSaving=false;submit.disabled=false;
      showToast('저장하고 있어요…');window.ZIP_PENDING_SAVES=(window.ZIP_PENDING_SAVES||0)+1;
      (async()=>{
        try{
          const result=await window.ZIP_API.request(noteId ? "updateNote" : "createNote", payload);
          notesRevision++;
          if(result.noteId){
            const saved={...optimistic,noteId:result.noteId};
            state.records=jsonToRecords({records:[...state.records.filter(r=>r.noteId!==tempId),saved]});render();
          }
          // Moving a note to another category deletes its old row, so row-based IDs below it change.
          if(!result.noteId||(noteId&&!noteId.startsWith(String(result.noteId).split(':')[0]+':')))loadData(true);
          showToast(noteId ? "메모와 시트를 수정했어요" : "새 메모를 시트에 저장했어요");
        }catch(error){
          notesRevision++;state.records=before;render();
          const message=error.name==='TimeoutError'||error.name==='AbortError'?'저장 응답이 늦어요. 시트에 이미 저장됐을 수 있으니 같은 내용으로 다시 저장해 확인해 주세요.':error.message;
          // 그 사이 다른 메모를 열지 않았으면 입력한 내용 그대로 창을 다시 연다.
          if(openToken===editorOpenToken&&!el.noteEditor.open){el.noteEditor.showModal();el.noteEditorMessage.textContent='저장하지 못했어요: '+message;}
          else showToast('메모를 저장하지 못했어요: '+message);
        }finally{window.ZIP_PENDING_SAVES--;}
      })();
      return;
    } catch (error) {
      el.noteEditorMessage.textContent = error.name==='TimeoutError'||error.name==='AbortError'?'저장 응답이 늦어요. 입력 내용은 유지했어요. 시트에 이미 저장됐을 수 있으니 같은 내용으로 다시 저장해 확인해 주세요.':error.message;
    } finally {
      noteSaving=false;
      submit.disabled = false;
    }
  }

  async function deleteNote() {
    const noteId = document.querySelector("#note-editor-id").value;
    if (!noteId || window.CHAE_AUTH?.user?.role !== "admin") return;
    if (!window.confirm("이 메모를 Google 시트에서도 삭제할까요? 삭제한 내용은 되돌릴 수 없어요.")) return;
    el.noteDelete.disabled = true;
    el.noteEditorMessage.textContent = "Google 시트에서 메모를 삭제하고 있어요.";
    try {
      await window.ZIP_API.request("deleteNote", { noteId, expectedTitle: editingTitle });
      notesRevision++;state.records=state.records.filter(r=>r.noteId!==noteId);render();
      el.noteEditor.close();
      showToast("메모를 시트에서도 삭제했어요");loadData(true);
    } catch (error) {
      el.noteEditorMessage.textContent = error.message;
    } finally {
      el.noteDelete.disabled = false;
    }
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("show");
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => el.toast.classList.remove("show"), 2600);
  }

  function wrapCanvasText(context, text, maxWidth) {
    const lines = [];
    String(text || "").split("\n").forEach((paragraph) => {
      if (!paragraph) {
        lines.push("");
        return;
      }
      let line = "";
      Array.from(paragraph).forEach((character) => {
        const next = line + character;
        if (line && context.measureText(next).width > maxWidth) {
          lines.push(line.trimEnd());
          line = character.trimStart();
        } else {
          line = next;
        }
      });
      if (line) lines.push(line.trimEnd());
    });
    return lines;
  }

  async function loadCanvasImage(fileId) {
    const url = await window.ZIP_API.image(fileId);
    return new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = url;
    });
  }

  const imageObserver = new IntersectionObserver(entries => {
    entries.filter(entry => entry.isIntersecting).forEach(entry => {
      imageObserver.unobserve(entry.target);
      const target = entry.target, fileId = target.dataset.privateImage, thumb = target.hasAttribute('data-thumb');
      let sharp = false;
      // Popup: show the card preview at once (softly blurred) and swap in the full-quality image when it arrives.
      if (!thumb) window.ZIP_API.image(fileId, {thumb: true, cachedOnly: true}).then(url => {
        if (url && !sharp && target.isConnected && !target.getAttribute('src')) { target.src = url; target.classList.add('is-preview'); }
      }).catch(() => {});
      window.ZIP_API.image(fileId, {thumb}).then(url => {
        sharp = true;
        if (url && target.isConnected && window.CHAE_AUTH.user?.status === 'approved') { target.src = url; target.classList.remove('is-preview'); }
      }).catch(() => { target.classList.remove('is-preview'); target.alt = '이미지를 불러오지 못했어요'; });
    });
  }, {rootMargin:'100px'});
  // Start downloading full-quality photos while the mouse rests on a card, so the popup opens sharp.
  let prefetchTimer = 0;
  el.list.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return;
    const card = event.target.closest('[data-id]'); clearTimeout(prefetchTimer); if (!card) return;
    prefetchTimer = setTimeout(() => { const record = state.records.find(r => r.id === Number(card.dataset.id)); record?.images.slice(0, 4).forEach(id => window.ZIP_API.image(id).catch(() => {})); }, 150);
  });
  el.list.addEventListener('pointerout', () => clearTimeout(prefetchTimer));
  function hydrateImages(container) { container.querySelectorAll('[data-private-image]').forEach(img=>imageObserver.observe(img)); }

  function roundedRect(context, x, y, width, height, radius) {
    context.beginPath();
    context.roundRect(x, y, width, height, radius);
    context.closePath();
  }

  async function saveRecordAsImage(record) {
    if (!record) return;
    showToast("메모 이미지를 만들고 있어요…");
    try {
      const loadedImages = (await Promise.all(record.images.map(loadCanvasImage))).filter(Boolean);
      if (window.CHAE_AUTH.user?.status !== 'approved') return;
      const width = 1200;
      const padding = 86;
      const contentWidth = width - padding * 2;
      const measureCanvas = document.createElement("canvas");
      const measure = measureCanvas.getContext("2d");
      measure.font = "800 58px Pretendard, Arial, sans-serif";
      const titleLines = wrapCanvasText(measure, record.title, contentWidth);
      measure.font = "400 31px Pretendard, Arial, sans-serif";
      const contentLines = wrapCanvasText(measure, record.content, contentWidth);
      const addressLines = record.address ? wrapCanvasText(measure, `주소  ${record.address}`, contentWidth) : [];
      const imageSizes = loadedImages.map((image) => {
        const ratio = Math.min(contentWidth / image.width, 620 / image.height, 1);
        return { image, width: image.width * ratio, height: image.height * ratio };
      });
      const imageHeight = imageSizes.reduce((sum, size) => sum + size.height + 24, 0);
      const height = Math.max(720, 190 + titleLines.length * 72 + addressLines.length * 44 + contentLines.length * 48 + imageHeight + 180);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      roundedRect(context, 42, 42, width - 84, height - 84, 14);
      context.strokeStyle = "#e2e5e8";
      context.lineWidth = 2;
      context.stroke();

      let y = 104;
      context.fillStyle = "#426d79";
      context.font = "800 24px Pretendard, Arial, sans-serif";
      context.fillText("CHAE EUN.ZIP  ·  채은 지식 저장소", padding, y);
      y += 58;
      context.fillStyle = "#68727c";
      context.font = "700 24px Pretendard, Arial, sans-serif";
      context.fillText(`${record.category}${record.subcategory ? `  ·  ${record.subcategory}` : ""}`, padding, y);
      y += 68;
      context.fillStyle = "#252b32";
      context.font = "800 58px Pretendard, Arial, sans-serif";
      titleLines.forEach((line) => { context.fillText(line, padding, y); y += 72; });
      y += 14;
      if (addressLines.length) {
        context.fillStyle = "#68727c";
        context.font = "700 27px Pretendard, Arial, sans-serif";
        addressLines.forEach((line) => { context.fillText(line, padding, y); y += 44; });
        y += 8;
      }
      context.strokeStyle = "#e2e5e8";
      context.lineWidth = 2;
      context.beginPath(); context.moveTo(padding, y); context.lineTo(width - padding, y); context.stroke();
      y += 58;
      context.fillStyle = "#35424c";
      context.font = "400 31px Pretendard, Arial, sans-serif";
      contentLines.forEach((line) => { context.fillText(line, padding, y); y += 48; });
      y += 28;

      imageSizes.forEach((size) => {
        roundedRect(context, padding, y, size.width, size.height, 26);
        context.save();
        context.clip();
        context.drawImage(size.image, padding, y, size.width, size.height);
        context.restore();
        y += size.height + 24;
      });

      context.fillStyle = "#89939c";
      context.font = "500 22px Pretendard, Arial, sans-serif";
      context.fillText(record.updatedAt ? `마지막 수정  ${record.updatedAt}` : "CHAE EUN.ZIP · 채은 지식 저장소", padding, height - 92);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("PNG 생성 실패");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${record.title.replace(/[\\/:*?\"<>|]/g, "_")}.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("메모 이미지를 저장했어요");
    } catch (error) {
      console.error("Image export failed:", error);
      showToast("이미지 저장에 실패했어요");
    }
  }

  async function loadData(manual) {
    if(window.ZIP_AUTH_PENDING&&!window.ZIP_BOOTSTRAP)return;
    if(notesLoading)return;
    if(!manual&&!state.records.length){const cached=window.ZIP_API.cached?.('notes');if(cached){state.records=jsonToRecords(cached);render();el.syncLabel.dataset.cache='snapshot';el.syncLabel.textContent='저장된 자료 표시 · 최신 자료 확인 중';}}
    notesLoading=true;
    const revision=notesRevision;
    el.syncDot.className = "sync-dot loading";
    el.syncLabel.textContent = manual ? "새 자료를 확인하는 중" : "동기화 중";
    el.refresh.disabled = true;
    try {
      if (!window.CHAE_AUTH?.user || window.CHAE_AUTH.user.status !== 'approved') return;
      const payload = (!manual&&window.ZIP_BOOTSTRAP) || await window.ZIP_API.request('notes',{force:!!manual});
      window.ZIP_BOOTSTRAP=null;
      if(revision!==notesRevision)return;
      if (window.CHAE_AUTH?.user?.status !== 'approved') return;
      const nextRecords = jsonToRecords(payload);
      el.syncLabel.dataset.serverMs=String(payload.readTiming?.serverMs??'');
      el.syncLabel.dataset.cache=payload.clientCacheHit?'memory':payload.readTiming?.cacheHit?'server':'fresh';
      state.records = nextRecords;
      render();
      const time = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit" }).format(new Date());
      el.syncDot.className = "sync-dot ready";
      el.syncLabel.textContent = window.ZIP_LOCAL_PREVIEW
        ? '로컬 미리보기 · 실제 저장 안 됨'
        : payload?.syncedAt
        ? `시트 반영 ${new Date(payload.syncedAt).toLocaleString("ko-KR")}`
        : `${time} 저장된 자료 로드`;
      el.banner.hidden = payload?.syncMode === "scheduled" || payload?.syncMode === "preview";
      el.refresh.title = "Google 시트에서 최신 자료 가져오기";
      el.refresh.setAttribute("aria-label", "지금 시트 동기화");
    } catch (error) {
      console.error("Sheet sync failed:", error);
      el.syncDot.className = "sync-dot error";
      el.syncLabel.textContent = state.records.length ? "동기화 지연 · 기존 자료 표시 중" : "자료를 불러오지 못했어요";
      if (!state.records.length) {
        el.list.innerHTML = `<div class="load-error"><strong>자료를 불러오지 못했습니다.</strong><br>Google Sheet 게시 주소와 인터넷 연결을 확인해 주세요.</div>`;
      }
    } finally {
      notesLoading=false;
      el.refresh.disabled = false;
    }
  }

  let searchTimer = 0;
  el.search.addEventListener("input", (event) => {
    state.query = event.target.value;
    state.page = 1;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderCards, state.records.length > 300 ? 140 : 60);
  });
  const sortBox = document.createElement("div");
  sortBox.className = "select-box note-sort";
  sortBox.innerHTML = '<label class="sr-only" for="note-sort">메모 정렬</label><select id="note-sort" aria-label="메모 정렬"><option value="sheet">시트 순서</option><option value="recent">최근 수정순</option><option value="title">제목순</option></select><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>';
  document.querySelector(".search-panel").append(sortBox);
  const sortSelect = sortBox.querySelector("select");
  sortSelect.value = state.sort;
  sortSelect.addEventListener("change", () => {
    state.sort = sortSelect.value; state.page = 1;
    try { localStorage.setItem("chae-note-sort", state.sort); } catch {}
    renderCards();
  });

  el.subcategory.addEventListener("change", (event) => {
    state.subcategory = event.target.value;
    state.page = 1;
    renderCards();
  });

  el.categories.addEventListener("click", (event) => {
    const button = event.target.closest("[data-category]");
    if (!button) return;
    state.category = button.dataset.category;
    state.subcategory = "";
    state.page = 1;
    render();
    window.dispatchEvent(new Event("show-notes"));
    document.body.classList.remove("sidebar-open");
  });

  el.list.addEventListener("click", (event) => {
    if(Date.now()<suppressClickUntil||selectionBusy)return;
    const selectionTarget=event.target.closest('[data-select-id]') || (selecting&&event.target.closest('[data-id]'));
    if(selectionTarget){
      const record=state.records.find(r=>r.id===Number(selectionTarget.dataset.selectId??selectionTarget.dataset.id));
      if(record?.noteId&&window.CHAE_AUTH?.user?.role==='admin'){
        selecting=true;if(selectedNotes.has(record.noteId))selectedNotes.delete(record.noteId);else if(selectedNotes.size<100)selectedNotes.add(record.noteId);renderCards();
      }return;
    }
    const editButton = event.target.closest("[data-edit-id]");
    if (editButton) {
      event.stopPropagation();
      openNoteEditor(state.records.find((item) => item.id === Number(editButton.dataset.editId)));
      return;
    }
    const saveButton = event.target.closest("[data-save-id]");
    if (saveButton) {
      event.stopPropagation();
      saveRecordAsImage(state.records.find((item) => item.id === Number(saveButton.dataset.saveId)));
      return;
    }
    const button = event.target.closest("[data-id]");
    if (button) openDetail(button.dataset.id);
  });

  el.pagination.addEventListener("click", (event) => {
    const button = event.target.closest("[data-page]");
    if (!button || button.disabled) return;
    state.page = Number(button.dataset.page) || 1;
    renderCards();
    document.querySelector("#notes-view").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  document.querySelector("#clear-filters").addEventListener("click", () => {
    state.query = "";
    state.category = "";
    state.subcategory = "";
    state.page = 1;
    el.search.value = "";
    render();
  });

  const topbarMenuButton = document.querySelector("#topbar-menu-button");
  document.querySelector('#topbar-actions').prepend(document.querySelector('.sidebar'));
  const closeTopbarMenu = () => {
    document.body.classList.remove("topbar-menu-open");
    topbarMenuButton.setAttribute("aria-expanded", "false");
    topbarMenuButton.setAttribute("aria-label", "상단 메뉴 열기");
  };
  topbarMenuButton.addEventListener("click", () => {
    const open = !document.body.classList.contains("topbar-menu-open");
    document.body.classList.toggle("topbar-menu-open", open);
    topbarMenuButton.setAttribute("aria-expanded", String(open));
    topbarMenuButton.setAttribute("aria-label", open ? "상단 메뉴 닫기" : "상단 메뉴 열기");
  });
  document.querySelector("#topbar-actions").addEventListener("click", (event) => {
    if (event.target.closest("button")&&!event.target.closest('[data-category=""]')) closeTopbarMenu();
  });
  document.addEventListener("click", (event) => {
    if (!event.composedPath().includes(document.querySelector('.topbar'))) closeTopbarMenu();
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth > 680) closeTopbarMenu();
  });

  document.querySelector("#open-sidebar").addEventListener("click", () => {
    closeTopbarMenu();if(window.CHAE_AUTH?.user?.status==='approved')categoryDialog.showModal();
  });
  document.querySelector('.brand').addEventListener('click',()=>{
    state.query='';state.category='';state.subcategory='';state.page=1;el.search.value='';render();window.dispatchEvent(new Event('show-notes'));closeTopbarMenu();
  });
  el.list.addEventListener('keydown',event=>{
    if(event.key===' '&&event.shiftKey&&window.CHAE_AUTH?.user?.role==='admin'){
      const button=event.target.closest('[data-id]'),record=state.records.find(r=>r.id===Number(button?.dataset.id));
      if(record){event.preventDefault();selecting=true;selectedNotes.has(record.noteId)?selectedNotes.delete(record.noteId):selectedNotes.add(record.noteId);renderCards();}
    }
  });
  document.querySelector("#close-sidebar").addEventListener("click", () => document.body.classList.remove("sidebar-open"));
  document.querySelector("#sidebar-backdrop").addEventListener("click", () => document.body.classList.remove("sidebar-open"));
  document.querySelector("#dialog-close").addEventListener("click", () => el.dialog.close());
  el.dialog.addEventListener("click", (event) => {
    const copyButton = event.target.closest("[data-copy-address]");
    if (copyButton) {
      void copyAddress(copyButton);
      return;
    }
    if (event.target.closest("[data-dialog-edit]")) {
      const record = state.records.find((item) => item.id === state.currentRecordId);
      el.dialog.close();
      openNoteEditor(record);
      return;
    }
    if (event.target.closest("[data-dialog-save]")) {
      saveRecordAsImage(state.records.find((item) => item.id === state.currentRecordId));
      return;
    }
    if (event.target === el.dialog) el.dialog.close();
  });
  el.addNote.addEventListener("click", () => openNoteEditor());
  el.noteCategory.addEventListener("change", () => {
    const isNew = el.noteCategory.value === "__new__";
    el.noteCategoryNew.hidden = !isNew;
    if (isNew) el.noteCategoryNew.focus();
    renderEditorSubcategories(isNew ? "" : el.noteCategory.value);
  });
  el.noteSubcategory.addEventListener("change", () => {
    const isNew = el.noteSubcategory.value === "__new__";
    el.noteSubcategoryNew.hidden = !isNew;
    if (isNew) el.noteSubcategoryNew.focus();
  });
  el.noteImages.addEventListener("change", () => {
    const savedCount = el.noteImageIds.value.split(/[|\n;]/).map((value) => value.trim()).filter(Boolean).length;
    const available = Math.max(0, 4 - savedCount);
    pendingImages = Array.from(el.noteImages.files || []).slice(0, available);
    if ((el.noteImages.files?.length || 0) > available) el.noteEditorMessage.textContent = `사진은 기존 사진을 포함해 최대 4장까지 첨부할 수 있어요.`;
    renderImagePreview();
  });
  el.noteImagePreview.addEventListener("click", (event) => {
    const savedButton = event.target.closest("[data-remove-saved]");
    const pendingButton = event.target.closest("[data-remove-pending]");
    if (savedButton) {
      const saved = el.noteImageIds.value.split(/[|\n;]/).map((value) => value.trim()).filter(Boolean);
      saved.splice(Number(savedButton.dataset.removeSaved), 1);
      el.noteImageIds.value = saved.join("|");
    }
    if (pendingButton) pendingImages.splice(Number(pendingButton.dataset.removePending), 1);
    renderImagePreview();
  });
  el.noteEditorForm.addEventListener("submit", saveNote);
  el.noteEditorForm.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&(event.isComposing||event.target===el.noteCategoryNew||event.target===el.noteSubcategoryNew))event.preventDefault();
  });
  el.noteEditor.addEventListener('cancel',event=>{if(noteSaving)event.preventDefault();});
  el.noteDelete.addEventListener("click", deleteNote);
  document.querySelector("#note-editor-close").addEventListener("click", () => {if(!noteSaving)el.noteEditor.close();});
  el.noteEditor.addEventListener("click", (event) => { if (event.target === el.noteEditor) el.noteEditor.close(); });
  el.refresh.addEventListener("click", () => {if(!document.getElementById('specs-view').hidden)window.dispatchEvent(new Event('spec-registry-refresh'));else loadData(true);});

  let deferredInstallPrompt = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    el.install.classList.add("ready");
  });
  el.install.addEventListener("click", async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (choice.outcome === "accepted") showToast("웹앱 설치를 시작했어요");
    } else {
      el.installDialog.showModal();
    }
  });
  document.querySelector("#install-dialog-close").addEventListener("click", () => el.installDialog.close());
  el.installDialog.addEventListener("click", (event) => { if (event.target === el.installDialog) el.installDialog.close(); });
  window.addEventListener("appinstalled", () => {
    el.install.innerHTML = "<span>설치 완료</span>";
    el.install.disabled = true;
    showToast("CHAE EUN.ZIP 웹앱이 설치됐어요");
  });

  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      el.search.focus();
    }
  });

  window.addEventListener('access-change', event => {
    if(event.detail?.status!=='approved')categoryDialog.close();
    document.querySelector('.sidebar').hidden=event.detail?.status!=='approved';
    el.addNote.hidden = event.detail?.role !== 'admin';
    if (event.detail?.status === 'approved') { if (!state.records.length) loadData(false); }
    else { notesRevision++;window.ZIP_BOOTSTRAP=null;selectedNotes.clear();selecting=false;imageObserver.disconnect(); state.records = []; state.currentRecordId = null; el.dialogContent.replaceChildren(); el.noteEditor.close(); render(); }
  });
  window.addEventListener('notes-refresh', () => loadData(true));
  window.addEventListener('notes-bootstrap-ready',()=>loadData(false));
  document.querySelector('.sidebar').hidden=window.CHAE_AUTH?.user?.status!=='approved';
  el.addNote.hidden=window.CHAE_AUTH?.user?.role!=='admin';
  if(window.CHAE_AUTH?.user?.status==='approved')loadData(false);
  if (document.modelContext?.registerTool) {
    Promise.resolve(document.modelContext.registerTool({name:'search_notes',description:'승인된 사용자의 화면에서 메모를 검색합니다.',inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:true},execute:async input=>{
      if (!input || typeof input.query !== 'string' || input.query.length > 300) throw new Error('검색어를 300자 이하로 입력하세요.');
      if (window.CHAE_AUTH.user?.status !== 'approved') throw new Error('로그인 및 승인이 필요합니다.');
      await window.CHAE_AUTH.check();
      if (window.CHAE_AUTH.user?.status !== 'approved') throw new Error('접근이 제한되었습니다.');
      state.query=input.query;el.search.value=input.query;renderCards();
      return {count:visibleRecords().length};
    }})).catch(()=>{});
  }
  window.setInterval(() => loadData(false), syncMinutes * 60 * 1000);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("service-worker.js").catch((error) => console.error("Service worker:", error));
})();




