// Script properties: GOOGLE_CLIENT_ID, ADMIN_EMAILS, SPREADSHEET_ID (optional for bound scripts).
// Never enable anonymous note access. All private actions require a verified session.
var ZIP_USER_HEADERS = ['Google ID','이메일','이름','승인상태','최초 로그인','최근 로그인'];
var ZIP_CHECKLIST_HEADERS = ['완료','할 일','날짜','시간','메모','캘린더 이벤트 ID'];
var ZIP_NOTE_HEADERS = ['소분류','제목','주소','내용','이미지','수정일'];
// Configure IMAGE_FOLDER_ID privately in Apps Script project properties.
var ZIP_IMAGE_FOLDER_ID = '';

function doGet(e) {
  var action = e && e.parameter && e.parameter.action;
  if (action === 'config') {
    var p = PropertiesService.getScriptProperties();
    return zipJson_({ok:true, clientId:p.getProperty('GOOGLE_CLIENT_ID') || '', configured:!!(p.getProperty('GOOGLE_CLIENT_ID') && p.getProperty('ADMIN_EMAILS'))});
  }
  return zipJson_({ok:false,code:'AUTH_REQUIRED',error:'Google 로그인이 필요합니다.'});
}

function doPost(e) {
  ZIP_REQUEST_STARTED=Date.now();ZIP_CACHE_HIT=false;
  try {
    var raw = e && e.postData && e.postData.contents || '{}';
    if (raw.length > 8 * 1024 * 1024) throw new Error('요청이 너무 큽니다.');
    var body = JSON.parse(raw), action = body.action;
    if (action === 'challenge') {
      var nonce = Utilities.getUuid() + Utilities.getUuid();
      CacheService.getScriptCache().put('nonce:' + zipHash_(nonce), 'valid', 300);
      return zipJson_({ok:true,nonce:nonce});
    }
    if (action === 'login') return zipJson_(zipLogin_(body.idToken,body.nonce));
    var user = zipSession_(body.sessionToken);
    if (action === 'logout') {
      var outProps = PropertiesService.getScriptProperties();
      outProps.deleteProperty('session:' + zipHash_(body.sessionToken));
      if (/_\d{1,40}_/.test(body.sessionToken)) outProps.setProperty('revoked:' + zipHash_(body.sessionToken), String(Date.now()));   // 서명 토큰은 취소 목록에 올려 다시 살아나지 않게
      return zipJson_({ok:true});
    }
    if (action === 'me') return zipJson_({ok:true,user:user,records:body.includeNotes && user.status==='approved'?zipNotes_():undefined,syncMode:'scheduled'});
    if (user.status !== 'approved') return zipJson_({ok:false,code:'FORBIDDEN',error:'관리자 승인이 필요합니다.'});
    if (action === 'notes') return zipJson_({ok:true,records:zipNotes_(body.force),syncedAt:new Date().toISOString(),syncMode:'scheduled'});
    if (action === 'thumbs') return zipJson_(zipThumbs_(body.fileIds));
    if (action === 'image') {
      if(user.status !== 'approved') return zipJson_({ok:false,code:'FORBIDDEN',error:'접근이 제한되었습니다.'});
      var image=zipImage_(body.fileId);
      return zipJson_(image);
    }
    if (user.role !== 'admin') return zipJson_({ok:false,code:'FORBIDDEN',error:'관리자만 사용할 수 있습니다.'});
    if (action === 'specRegistry') return zipJson_(zipReadCache_('registry',body.force,zipRegistryData_));
    if (action === 'saveSpecRegistry') return zipJson_(zipMutateRead_(['registry','specs'],function(){return zipSaveRegistry_(body);}));
    if (action === 'deleteSpecRegistry') return zipJson_(zipMutateRead_(['registry','specs'],function(){return zipDeleteRegistry_(body);}));
    if (action === 'board') return zipJson_(zipReadCache_('board',body.force,function(){return {ok:true,items:zipBoard_(),artboards:zipArtboards_(),boardMedia:true};}));
    if (action === 'saveBoard') return zipJson_(zipMutateRead_(['board'],function(){return zipSaveBoard_(body);}));
    if (action === 'deleteBoard') return zipJson_(zipMutateRead_(['board'],function(){return zipDeleteBoard_(body.id);}));
    if (action === 'deleteBoards') return zipJson_(zipMutateRead_(['board'],function(){return zipDeleteBoards_(body.ids);}));
    if (action === 'saveArtboard') return zipJson_(zipMutateRead_(['board'],function(){return zipSaveArtboard_(body);}));
    if (action === 'specs') return zipJson_(zipReadCache_('specs',body.force,function(){return {ok:true,siteSchemaVersion:2,items:zipSpecs_()};}));
    if (action === 'saveSpec') return zipJson_(zipMutateRead_(['specs','registry'],function(){return zipSaveSpec_(body);}));
    if (action === 'deleteSpec') return zipJson_(zipMutateRead_(['specs','registry'],function(){return zipDeleteSpec_(body.id);}));
    if (action === 'salesLog') return zipJson_(zipSalesLog_());
    if (action === 'saveSalesLog') return zipJson_(zipSaveSalesLog_(body));
    if (action === 'deleteSalesLog') return zipJson_(zipDeleteSalesLog_(body.id));
    if (action === 'salesImage') return zipJson_(zipSalesImage_(body.fileId));
    if (action === 'sampleBooks') return zipJson_(zipSampleBooks_());
    if (action === 'saveSampleBook') return zipJson_(zipSaveSampleBook_(body));
    if (action === 'deleteSampleBook') return zipJson_(zipDeleteSampleBook_(body.id));
    if (action === 'sampleBookReport') return zipJson_(zipSampleReport_(body));
    if (action === 'geocodeSpec') return zipJson_(zipGeocodeSpec_(body.address));
    if (action === 'specImage') return zipJson_(zipSpecImage_(body.fileId));
    if (action === 'registryImage') return zipJson_(zipRegistryImage_(body.fileId));
    if (action === 'boardImage') return zipJson_(zipBoardImage_(body.fileId));
    if (action === 'users') return zipJson_({ok:true,users:zipUsers_().map(function(row){return {sub:row[0],email:row[1],name:row[2],status:row[3],created:row[4],lastLogin:row[5],admin:zipAdmin_(row[0])};})});
    if (action === 'setStatus') return zipJson_(zipSetStatus_(body.sub,body.status));
    if (action === 'createNote') {body.requestOwner=user.sub;return zipJson_(zipMutateRead_(['notes'],function(){return zipCreateNote_(body);}));}
    if (action === 'updateNote') {body.requestOwner=user.sub;return zipJson_(zipMutateRead_(['notes'],function(){return zipUpdateNote_(body);}));}
    if (action === 'deleteNote') return zipJson_(zipMutateRead_(['notes'],function(){return zipDeleteNote_(body.noteId,body.expectedTitle);}));
    if (action === 'deleteNotes') return zipJson_(zipMutateRead_(['notes'],function(){return zipDeleteNotes_(body.noteIds,body.expectedTitles);}));
    if (action === 'uploadNoteImage') return zipJson_(zipUploadNoteImage_(body));
    if (action === 'checklist') return zipJson_({ok:true,items:zipChecklist_()});
    if (action === 'addChecklist') return zipJson_(zipAddChecklist_(body));
    if (action === 'toggleChecklist') return zipJson_(zipToggleChecklist_(body.row,body.done,body.task));
    if (action === 'deleteChecklist') return zipJson_(zipDeleteChecklist_(body.row,body.task));
    throw new Error('지원하지 않는 요청입니다.');
  } catch (error) {
    // No token, private note, raw upstream error or configuration secrets in public responses.
    var messages={AUTH_REQUIRED:'로그인이 만료됐어요. 다시 로그인해 주세요.',NOTE_CATEGORY:'대분류 이름을 확인해 주세요. 관리용 이름이나 / \\ ? * [ ] : 문자는 사용할 수 없어요.',NOTE_FIELDS:'제목과 입력 길이를 확인해 주세요.',NOTE_HEADERS:'같은 이름의 시트가 있지만 메모 양식이 달라요. 다른 대분류 이름을 사용해 주세요.',NOTE_MOVED:'시트에서 메모 위치가 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.'};
    Object.assign(messages,{SALES_INPUT:'날짜와 업체명을 확인해 주세요. 내용은 4000자까지예요.',SALES_HEADERS:'영업 기록 시트의 제목행이 바뀌었어요. 열 이름을 확인해 주세요.'});
    Object.assign(messages,{SPEC_LOCATION:'주소로 위치를 찾지 못했어요. 주소를 더 자세히 쓰거나 지도에서 위치를 찍어 주세요.'});
    Object.assign(messages,{SAMPLE_INPUT:'날짜, 업체명, 직달/택배, 권수(1~999)를 확인해 주세요.',SAMPLE_HEADERS:'샘플북 시트의 제목행이 바뀌었어요. 열 이름을 확인해 주세요.',SAMPLE_TEMPLATE:'보고서 양식 시트를 열 수 없어요. 양식 시트 공유 권한을 확인해 주세요.',SAMPLE_PDF:'PDF를 만들지 못했어요. 잠시 후 다시 시도해 주세요.'});
    Object.assign(messages,{REGISTRY_SETUP:'컴퍼니 시트의 관리 탭 연결을 확인해 주세요.',REGISTRY_HEADERS:'관리 시트의 제목행이 변경됐어요. 열 이름을 확인해 주세요.',REGISTRY_IDS:'중복된 관리 ID가 있어요. 시트의 ID 열을 확인해 주세요.',REGISTRY_INPUT:'필수 항목과 입력 길이를 확인해 주세요.',REGISTRY_CONFLICT:'시트에서 다른 수정이 확인됐어요. 입력 내용을 복사해 두고 목록을 동기화한 뒤 다시 열어 주세요.',REGISTRY_FORMULA:'수식으로 계산 중인 칸은 앱에서 덮어쓰지 않아요. 시트에서 수정해 주세요.',REGISTRY_VALIDATION:'시트에서 허용한 진행상태를 선택해 주세요.',REGISTRY_LIMIT:'관리 시트는 탭당 10,000개 내역까지 지원해요.'});
    return zipJson_({ok:false,code:error.zipCode || 'REQUEST_FAILED',error:messages[error.zipCode] || '요청을 완료하지 못했어요. 입력 내용은 유지됩니다. 설정과 시트 권한을 확인해 주세요.'});
  }
}

function zipJson_(value) {if(ZIP_REQUEST_STARTED)value.readTiming={serverMs:Date.now()-ZIP_REQUEST_STARTED,cacheHit:ZIP_CACHE_HIT};return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
var ZIP_REQUEST_STARTED,ZIP_CACHE_HIT=false;
function zipHash_(text) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(text))).replace(/=+$/,''); }
// Private, server-side snapshots only. Authentication above is never cached.
// Large snapshots are split across several cache entries (CacheService allows ~100KB per value).
var ZIP_CACHE_CHUNK=90000,ZIP_CACHE_MAX_CHUNKS=40;
// Every write and every direct sheet edit (onEdit) rotates the read version, so snapshots can live for
// the CacheService maximum (6h) instead of expiring every 10 minutes and forcing a slow full sheet read.
var ZIP_READ_CACHE_TTL=21600;
function zipReadCache_(scope,force,loader) {
  var cache=null,key='';
  try {
    cache=CacheService.getScriptCache();
    key='read-v13:'+scope+':'+(PropertiesService.getScriptProperties().getProperty('read-version:'+scope)||'0')+':'+(scope==='notes'?'t'+Math.floor(Date.now()/1800000):zipWorkbookStamp_())+(scope==='registry'&&typeof zipHyosanStamp_==='function'?':'+zipHyosanStamp_():'');   // 메모는 보드·스펙 저장으로 통째로 버려지지 않게: 메모 수정(앱·시트 직접 편집)으로만 새로 읽고, 그 밖의 변경은 30분 안에 반영   // 스펙 목록은 효산 시트가 바뀌어도 새로 읽는다
  }catch(ignore){cache=null;}
  // ungzip needs the gzip content type; without it every read silently failed and fell back to a full sheet read.
  // A broken cache entry must not stop the fresh result from being stored below.
  if(cache&&!force)try{var packed=zipCacheGetChunks_(cache,key);if(packed){var value=JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(packed),'application/x-gzip')).getDataAsString('UTF-8'));ZIP_CACHE_HIT=true;return value;}}catch(ignore){}
  var result=loader();
  if(cache)try{zipCachePutChunks_(cache,key,Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(result),'application/json')).getBytes()),ZIP_READ_CACHE_TTL);}catch(ignore){}
  return result;
}
function zipCacheGetChunks_(cache,key) {
  var count=Number(cache.get(key+':n')||0);
  if(!count||count>ZIP_CACHE_MAX_CHUNKS)return null;
  var keys=[];for(var i=0;i<count;i++)keys.push(key+':'+i);
  var parts=typeof cache.getAll==='function'?cache.getAll(keys):keys.reduce(function(all,k){var v=cache.get(k);if(v!=null)all[k]=v;return all;},{});
  var text='';for(var j=0;j<count;j++){var part=parts[keys[j]];if(part==null)return null;text+=part;}
  return text;
}
function zipCachePutChunks_(cache,key,encoded,ttl) {
  var count=Math.ceil(encoded.length/ZIP_CACHE_CHUNK);
  if(!count||count>ZIP_CACHE_MAX_CHUNKS)return;
  var values={};for(var i=0;i<count;i++)values[key+':'+i]=encoded.slice(i*ZIP_CACHE_CHUNK,(i+1)*ZIP_CACHE_CHUNK);
  if(typeof cache.putAll==='function')cache.putAll(values,ttl);else Object.keys(values).forEach(function(k){cache.put(k,values[k],ttl);});
  // The count is written last so a partially stored snapshot is never read.
  cache.put(key+':n',String(count),ttl);
}
// The workbook's last-modified time is part of every snapshot key, so edits that do not fire onEdit
// (paste from another file, other scripts, formulas, imports) still show up on the next read.
var ZIP_WORKBOOK_STAMP;
function zipWorkbookStamp_() {
  if(ZIP_WORKBOOK_STAMP!==undefined)return ZIP_WORKBOOK_STAMP;
  try{ZIP_WORKBOOK_STAMP=String(DriveApp.getFileById(zipSheet_().getId()).getLastUpdated().getTime());}catch(ignore){ZIP_WORKBOOK_STAMP='';}
  return ZIP_WORKBOOK_STAMP;
}
// Tab names are matched without spaces or case, so '스펙번호관리' and '스펙번호 관리' are the same tab.
function zipNameKey_(value){return String(value||'').normalize('NFKC').replace(/\s+/g,'').toLowerCase();}
var ZIP_RESERVED_SHEETS=['접근관리','체크리스트','샘플북','영업 기록','내 스펙관리','스펙번호 관리','현장별 관리','디자인 보드','디자인 대지'];
function zipReservedSheet_(name){var key=zipNameKey_(name);return key.indexOf('메모_백업')===0||ZIP_RESERVED_SHEETS.some(function(n){return zipNameKey_(n)===key;});}
function zipInvalidateRead_(scopes) {
  if(typeof Utilities==='undefined'||typeof Utilities.getUuid!=='function')return;
  var props=PropertiesService.getScriptProperties();if(typeof props.setProperties!=='function')return;
  var values={},stamp=Utilities.getUuid();scopes.forEach(function(scope){values['read-version:'+scope]=stamp;});props.setProperties(values,false);
}
function zipMutateRead_(scopes,write) {
  zipInvalidateRead_(scopes);
  try{return write();}finally{zipInvalidateRead_(scopes);}
}
function zipInvalidateSheetRead_(name) {
  if(name==='접근관리'){zipInvalidateUsers_();return;}
  if(zipNameKey_(name)===zipNameKey_('샘플북')||zipNameKey_(name)===zipNameKey_('영업 기록'))return;   // 읽기 캐시가 없는 탭   // 샘플북은 읽기 캐시가 없다(메모 캐시를 건드리지 않게)
  var canonical=ZIP_RESERVED_SHEETS.filter(function(n){return zipNameKey_(n)===zipNameKey_(name);})[0];if(canonical)name=canonical;
  var scopes=['내 스펙관리','현장별 관리'].indexOf(name)>=0?['specs','registry']:name==='스펙번호 관리'?['registry']:['디자인 보드','디자인 대지'].indexOf(name)>=0?['board']:name==='체크리스트'?['checklist']:['notes'];
  zipInvalidateRead_(scopes);
}
// Run once in the editor: keeps the 6h snapshots warm so the first visit of the day is not a cold sheet read.
function setupWarmCacheTrigger() {
  ScriptApp.getProjectTriggers().filter(function(t){return t.getHandlerFunction()==='warmAppReadCache';}).forEach(function(t){ScriptApp.deleteTrigger(t);});
  ScriptApp.newTrigger('warmAppReadCache').timeBased().everyHours(4).create();
  warmAppReadCache();
}
function warmAppReadCache() {
  zipNotes_(true);
  zipReadCache_('specs',true,function(){return {ok:true,siteSchemaVersion:2,items:zipSpecs_()};});
  zipReadCache_('registry',true,zipRegistryData_);
  zipReadCache_('board',true,function(){return {ok:true,items:zipBoard_(),artboards:zipArtboards_(),boardMedia:true};});
}
function zipAuthError_() { var e = new Error('Authentication required'); e.zipCode = 'AUTH_REQUIRED'; return e; }
var ZIP_REQUEST_SPREADSHEET;
function zipSheet_() {
  if(ZIP_REQUEST_SPREADSHEET)return ZIP_REQUEST_SPREADSHEET;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  var sheet = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!sheet) throw new Error('No spreadsheet configured');
  ZIP_REQUEST_SPREADSHEET=sheet;return sheet;
}
function zipUserSheet_() {
  var ss = zipSheet_(), sheet = ss.getSheetByName('접근관리');
  if (!sheet) {
    sheet = ss.insertSheet('접근관리');
    sheet.getRange(1,1,1,6).setValues([ZIP_USER_HEADERS]);
    sheet.getRange('A:F').setNumberFormat('@');
    sheet.setFrozenRows(1);
    sheet.getRange(2,4,Math.max(1,sheet.getMaxRows()-1),1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['대기','승인','거절','차단'],true).setAllowInvalid(false).build());
  }
  var headers = sheet.getRange(1,1,1,6).getDisplayValues()[0];
  if (!ZIP_USER_HEADERS.every(function(h,i){return headers[i] === h;})) throw new Error('Invalid access headers');
  return sheet;
}
function zipUsers_() {
  var sh = zipUserSheet_();
  if (sh.getLastRow() < 2) return [];
  var rows = sh.getRange(2,1,sh.getLastRow()-1,6).getDisplayValues().filter(function(r){return r[0];});
  var seen = {};
  rows.forEach(function(r){if(seen[r[0]]) throw new Error('Duplicate identity'); seen[r[0]]=true;});
  return rows;
}
function zipAdmins_() { return (PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS') || '').toLowerCase().split(',').map(function(v){return v.trim();}).filter(Boolean); }
function zipAdmin_(sub,email) {
  var props = PropertiesService.getScriptProperties();
  return zipAdmins_().some(function(admin){
    var bound = props.getProperty('admin:' + zipHash_(admin));
    if (bound) return bound === sub;
    // 연결 기록이 사라졌으면(동시 저장으로 스크립트 속성이 덮인 경우) 로그인 때 확인된 시트의 이메일로 판단하고 다시 기록한다.
    if (email && String(email).toLowerCase() === admin) { try { props.setProperty('admin:' + zipHash_(admin), sub); } catch (ignore) {} return true; }
    return false;
  });
}
function zipPublicUser_(row) {
  var admin = zipAdmin_(row[0],row[1]);
  return {sub:row[0],email:row[1],name:row[2],role:admin?'admin':'member',status:admin||row[3]==='승인'?'approved':row[3]==='거절'||row[3]==='차단'?'rejected':'pending'};
}
// Resolved accounts are cached briefly so every request does not reopen the 접근관리 sheet.
// Any status change (app or direct sheet edit) rotates the generation and drops every cached account.
function zipUserCacheKey_(cache,hash) {
  var generation=cache.get('users-generation');
  if(!generation){generation=Utilities.getUuid();cache.put('users-generation',generation,21600);}
  return 'session-user:'+generation+':'+hash;
}
function zipInvalidateUsers_() {
  try{CacheService.getScriptCache().put('users-generation',Utilities.getUuid(),21600);}catch(ignore){}
}
// 로그인 토큰 = 무작위ID_구글ID_서명. 스크립트 속성의 세션 기록이 동시 저장으로 사라져도
// 서명(비밀키 HMAC)이 맞고 로그아웃으로 취소된 토큰이 아니면 다시 기록해 로그인을 유지한다.
function zipSessionSecret_(props,create){
  var secret=props.getProperty('SESSION_SECRET');
  if(!secret&&create){secret=Utilities.getUuid()+Utilities.getUuid();props.setProperty('SESSION_SECRET',secret);}
  return secret||'';
}
function zipSign_(text,secret){return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text,secret)).replace(/=+$/,'');}
function zipSignedSub_(token,props){
  var m=/^([-a-zA-Z0-9]{72})_(\d{1,40})_([-\w]{20,60})$/.exec(token);if(!m)return '';
  var secret=zipSessionSecret_(props,false);if(!secret)return '';
  if(props.getProperty('revoked:'+zipHash_(token)))return '';
  return zipSign_(m[1]+':'+m[2],secret)===m[3]?m[2]:'';
}
function zipSession_(token) {
  if (typeof token !== 'string' || token.length > 200) throw zipAuthError_();
  var hash = zipHash_(token), key = 'session:' + hash, props = PropertiesService.getScriptProperties();
  var session = JSON.parse(props.getProperty(key) || 'null');
  if (!session && typeof Utilities !== 'undefined') {
    var signed = zipSignedSub_(token, props);
    if (signed) { session = {sub:signed,expires:null}; try { props.setProperty(key, JSON.stringify(session)); } catch (ignore) {} }
  }
  if (!session || !session.sub || (session.expires != null && session.expires <= Date.now())) { props.deleteProperty(key); throw zipAuthError_(); }
  var cache = null, cacheKey = '';
  if (session.expires == null) {
    try { cache = CacheService.getScriptCache(); cacheKey = zipUserCacheKey_(cache,hash); var known = JSON.parse(cache.get(cacheKey) || 'null'); if (known && known.sub === session.sub) return known; } catch (ignore) { cache = null; }
  }
  var row = zipUsers_().find(function(r){return r[0] === session.sub;});
  if (!row) throw zipAuthError_();
  // Upgrade still-valid legacy sessions. Expired credentials must sign in once again.
  if (session.expires != null) props.setProperty(key,JSON.stringify({sub:session.sub,expires:null}));
  var user = zipPublicUser_(row);
  if (cache) try { cache.put(cacheKey,JSON.stringify(user),120); } catch (ignore) {}
  return user;
}
function zipSafeCell_(value) { value = String(value || ''); return /^[=+@-]/.test(value) ? "'" + value : value; }

function zipLogin_(idToken,nonce) {
  if (typeof idToken !== 'string' || idToken.length > 14000 || typeof nonce !== 'string' || nonce.length > 100) throw zipAuthError_();
  var props = PropertiesService.getScriptProperties(), client = props.getProperty('GOOGLE_CLIENT_ID');
  if (!client || !zipAdmins_().length) throw new Error('Login not configured');
  // Google verifies the signature. Validate audience, issuer, expiry, verified email, subject and our nonce too.
  // This endpoint can be rate-limited: deny login on errors, never decode an unverified token as a fallback.
  var response = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),{muteHttpExceptions:true});
  if (response.getResponseCode() !== 200) throw zipAuthError_();
  var identity = JSON.parse(response.getContentText()), now = Math.floor(Date.now()/1000);
  if (identity.aud !== client || ['accounts.google.com','https://accounts.google.com'].indexOf(identity.iss) < 0 ||
      !isFinite(Number(identity.exp)) || Number(identity.exp) <= now || !isFinite(Number(identity.iat)) || Number(identity.iat) > now+60 || !identity.sub ||
      String(identity.email_verified) !== 'true' || !identity.email || identity.nonce !== nonce) throw zipAuthError_();
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var cache = CacheService.getScriptCache(), nonceKey = 'nonce:' + zipHash_(nonce);
    if (cache.get(nonceKey) !== 'valid') throw zipAuthError_();
    cache.remove(nonceKey);
    var email = identity.email.toLowerCase();
    if (zipAdmins_().indexOf(email) >= 0 && (/@gmail\.com$/.test(email) || identity.hd === email.split('@')[1])) {
      var adminKey = 'admin:' + zipHash_(email);
      if (!props.getProperty(adminKey)) props.setProperty(adminKey,identity.sub);
    }
    var sh = zipUserSheet_(), rows = zipUsers_(), row = rows.find(function(r){return r[0] === identity.sub;}), stamp = new Date().toISOString();
    if (!row) {
      row = [identity.sub,email,identity.name || email,'대기',stamp,stamp];
      sh.appendRow(row.map(zipSafeCell_));
    } else {
      var values = sh.getDataRange().getDisplayValues(), index = values.findIndex(function(r){return r[0] === identity.sub;})+1;
      row[1]=email; row[2]=identity.name || email; row[5]=stamp;
      sh.getRange(index,2,1,2).setValues([[zipSafeCell_(row[1]),zipSafeCell_(row[2])]]);
      sh.getRange(index,6).setValue(stamp);
    }
    var all = props.getProperties();
    Object.keys(all).filter(function(k){return k.indexOf('session:')===0;}).forEach(function(k){try{var old=JSON.parse(all[k]);if(!old || (old.expires != null && old.expires <= Date.now()))props.deleteProperty(k);}catch(e){props.deleteProperty(k);}});
    var token = Utilities.getUuid()+Utilities.getUuid();
    if (/^\d{1,40}$/.test(String(identity.sub))) token += '_' + identity.sub + '_' + zipSign_(token + ':' + identity.sub, zipSessionSecret_(props,true));
    props.setProperty('session:'+zipHash_(token),JSON.stringify({sub:identity.sub,expires:null}));
    zipInvalidateUsers_();
    return {ok:true,sessionToken:token,user:zipPublicUser_(row)};
  } finally { lock.releaseLock(); }
}
function zipSetStatus_(sub,status) {
  if (['승인','대기','거절','차단'].indexOf(status)<0 || zipAdmin_(sub)) throw new Error('Invalid status change');
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var sh=zipUserSheet_(), rows=sh.getDataRange().getDisplayValues();
    var i=rows.findIndex(function(r){return r[0]===sub;});
    if(i<1)throw new Error('Unknown user');
    sh.getRange(i+1,4).setValue(status);
    zipInvalidateUsers_();
    return {ok:true};
  } finally {lock.releaseLock();}
}
function zipDriveId_(value) {
  var text = String(value||'').trim();
  var match = text.match(/^https:\/\/drive\.google\.com\/file\/d\/([-\w]{10,200})(?:\/|$)/) || text.match(/^https:\/\/drive\.google\.com\/(?:open|uc|thumbnail)\?id=([-\w]{10,200})(?:&|$)/);
  return match ? match[1] : '';
}
function zipNoteSheets_() {
  var sheets = zipSheet_().getSheets().filter(function(sh){
    return !zipReservedSheet_(sh.getName());
  });
  var categorySheets = sheets.filter(function(sh){return sh.getName() !== '메모';});
  return categorySheets.length ? categorySheets : sheets;
}
function zipNotes_(force) {return zipReadCache_('notes',force,zipNotesUncached_);}
function zipNotesUncached_() {
  return zipNoteSheets_().reduce(function(all,sh){
    var rows=sh.getDataRange().getDisplayValues(), headers=rows.shift()||[];
    if(!['소분류','제목','내용','이미지','수정일'].every(function(h){return headers.indexOf(h)>=0;}))return all;
    return all.concat(rows.map(function(r,index){
      var get=function(h){return r[headers.indexOf(h)]||'';};
      return {noteId:sh.getSheetId()+':'+(index+2),category:headers.indexOf('대분류')>=0?(get('대분류')||'기타'):sh.getName(),subcategory:get('소분류'),title:get('제목'),address:headers.indexOf('주소')>=0?get('주소'):'',content:get('내용'),updatedAt:get('수정일'),imageText:get('이미지'),images:get('이미지').split(/[|\n;]/).map(zipDriveId_).filter(Boolean)};
    }).filter(function(r){return r.title||r.content;}));
  },[]);
}

function zipNoteInput_(body) {
  var category=String(body.category||'').trim(), subcategory=String(body.subcategory||'').trim(), title=String(body.title||'').trim(), address=String(body.address||'').trim(), content=String(body.content||'').trim(), imageText=String(body.imageText||'').trim();
  if(!category||category.length>100||/[\\\/\?\*\[\]:]/.test(category)||zipReservedSheet_(category))throw zipNoteError_('NOTE_CATEGORY');
  if(!title||title.length>200||subcategory.length>100||address.length>300||content.length>8000||imageText.length>2000)throw zipNoteError_('NOTE_FIELDS');
  imageText.split(/[|\n;]/).map(function(v){return v.trim();}).filter(Boolean).forEach(function(v){if(!zipDriveId_(v)&&!/^[-\w]{10,200}$/.test(v))throw new Error('Invalid note image');});
  return {category:category,subcategory:subcategory,title:title,address:address,content:content,imageText:imageText};
}
// Deleting in the app removes the record from the sheet: the record columns below it move up one row
// (bottom-up so earlier row numbers stay valid). Only the record block moves, so notes or reference
// tables kept to the right of it (e.g. the 스펙번호 규칙 table) are never deleted or shifted.
function zipRecordWidth_(sheet) {
  var headers=sheet.getRange(1,1,1,Math.max(1,sheet.getLastColumn())).getDisplayValues()[0],width=0;
  headers.forEach(function(h,i){if(String(h).trim())width=i+1;});return Math.max(1,width);
}
function zipDeleteRows_(sheet,rows,width) {
  width=width||zipRecordWidth_(sheet);
  rows.filter(function(row,i){return row>=2&&rows.indexOf(row)===i;}).sort(function(a,b){return b-a;}).forEach(function(row){
    var last=sheet.getLastRow();if(row>last)return;
    if(row<last)sheet.getRange(row+1,1,last-row,width).moveTo(sheet.getRange(row,1));
    else sheet.getRange(row,1,1,width).clearContent();
  });
}
function zipNoteError_(code){var error=new Error(code);error.zipCode=code;return error;}
var ZIP_NOTE_HEADER_CACHE={};
function zipNoteSheet_(category) {
  var ss=zipSheet_(), sh=ss.getSheetByName(category);
  if(!sh){
    sh=ss.insertSheet(category);
    sh.getRange(1,1,1,ZIP_NOTE_HEADERS.length).setValues([ZIP_NOTE_HEADERS]);
    sh.setFrozenRows(1);
    sh.getRange(1,1,1,ZIP_NOTE_HEADERS.length).setFontWeight('bold').setBackground('#fce8f1');
    sh.setColumnWidths(1,ZIP_NOTE_HEADERS.length,220);
  }
  var headers=sh.getRange(1,1,1,sh.getLastColumn()).getDisplayValues()[0];
  if(headers.indexOf('주소')<0){
    var addressColumn=sh.getLastColumn()+1;
    sh.getRange(1,addressColumn).setValue('주소').setFontWeight('bold').setBackground('#fce8f1');
    sh.setColumnWidth(addressColumn,260);
    headers=sh.getRange(1,1,1,sh.getLastColumn()).getDisplayValues()[0];
  }
  if(!ZIP_NOTE_HEADERS.every(function(h){return headers.indexOf(h)>=0;}))throw zipNoteError_('NOTE_HEADERS');
  ZIP_NOTE_HEADER_CACHE[sh.getSheetId()]=headers;
  return sh;
}
function zipFindNote_(noteId,expectedTitle) {
  var match=String(noteId||'').match(/^(\d+):(\d+)$/);
  if(!match)throw new Error('Invalid note id');
  var sheetId=Number(match[1]), row=Number(match[2]), sh=zipNoteSheets_().find(function(s){return s.getSheetId()===sheetId;});
  if(!sh||row<2||row>sh.getLastRow())throw new Error('Unknown note');
  var headers=sh.getRange(1,1,1,sh.getLastColumn()).getDisplayValues()[0];
  var values=sh.getRange(row,1,1,headers.length).getDisplayValues()[0];
  if(!values[headers.indexOf('제목')]&&!values[headers.indexOf('내용')])throw new Error('Unknown note');
  // Row numbers move after a row is deleted; a stale screen must not change the note that moved into its place.
  if(typeof expectedTitle==='string'&&String(values[headers.indexOf('제목')]||'').trim()!==expectedTitle.trim())throw zipNoteError_('NOTE_MOVED');
  ZIP_NOTE_HEADER_CACHE[sh.getSheetId()]=headers;
  return {sheet:sh,row:row};
}
function zipWriteNote_(sh,row,input) {
  var headers=ZIP_NOTE_HEADER_CACHE[sh.getSheetId()]||sh.getRange(1,1,1,sh.getLastColumn()).getDisplayValues()[0];
  if(headers.indexOf('주소')<0){
    var addressColumn=sh.getLastColumn()+1;
    sh.getRange(1,addressColumn).setValue('주소').setFontWeight('bold').setBackground('#fce8f1');
    sh.setColumnWidth(addressColumn,260);
    headers=sh.getRange(1,1,1,sh.getLastColumn()).getDisplayValues()[0];
  }
  var values=row<=sh.getLastRow()?sh.getRange(row,1,1,headers.length).getValues()[0]:new Array(headers.length).fill('');
  values[headers.indexOf('소분류')]=zipSafeCell_(input.subcategory);
  values[headers.indexOf('제목')]=zipSafeCell_(input.title);
  values[headers.indexOf('주소')]=zipSafeCell_(input.address);
  values[headers.indexOf('내용')]=zipSafeCell_(input.content);
  values[headers.indexOf('이미지')]=zipSafeCell_(input.imageText);
  values[headers.indexOf('수정일')]=new Date();
  zipAllowSubcategory_(sh.getRange(row,headers.indexOf('소분류')+1),input.subcategory);
  sh.getRange(row,1,1,headers.length).setValues([values]);
  sh.getRange(row,headers.indexOf('수정일')+1).setNumberFormat('yyyy-mm-dd');
}
function zipAllowSubcategory_(cell,value) {
  var rule=cell.getDataValidation();
  if(!rule || !value || rule.getCriteriaType()!==SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST)return;
  var criteria=rule.getCriteriaValues(), options=criteria[0].slice();
  if(options.indexOf(value)>=0)return;
  options.push(value);
  cell.setDataValidation(rule.copy().requireValueInList(options,criteria[1]!==false).build());
}
function zipCreateNote_(body) {
  var input=zipNoteInput_(body), lock=LockService.getScriptLock(); lock.waitLock(10000);
  try{var receipt=zipNoteReceipt_(body,'create');if(receipt.result)return receipt.result;var sh=zipNoteSheet_(input.category), row=sh.getLastRow()+1; zipWriteNote_(sh,row,input); SpreadsheetApp.flush();var result={ok:true,noteId:sh.getSheetId()+':'+row};zipRememberNote_(receipt.key,result);return result;}finally{lock.releaseLock();}
}
function zipNoteReceipt_(body,action){
  if(!body.requestId)return {};
  if(!/^[a-zA-Z0-9-]{20,80}$/.test(body.requestId))throw zipNoteError_('NOTE_FIELDS');
  var key='note-write:'+zipHash_(String(body.requestOwner)+':'+action+':'+body.requestId);
  var stored=PropertiesService.getScriptProperties().getProperty(key);
  return {key:key,result:stored?JSON.parse(stored).result:null};
}
function zipRememberNote_(key,result){
  if(!key)return;
  var props=PropertiesService.getScriptProperties(),now=Date.now();
  props.setProperty(key,JSON.stringify({at:now,result:result}));
  if(now-Number(props.getProperty('note-receipt-cleanup-at')||0)<86400000)return;
  var all=props.getProperties();Object.keys(all).filter(function(k){return k.indexOf('note-write:')===0;}).forEach(function(k){try{if(now-JSON.parse(all[k]).at>7*86400000)props.deleteProperty(k);}catch(e){props.deleteProperty(k);}});
  props.setProperty('note-receipt-cleanup-at',String(now));
}
function zipUpdateNote_(body) {
  var input=zipNoteInput_(body), lock=LockService.getScriptLock(); lock.waitLock(10000);
  try{
    var receipt=zipNoteReceipt_(body,'update');if(receipt.result)return receipt.result;
    var found=zipFindNote_(body.noteId,body.expectedTitle);
    var noteId=body.noteId;
    if(found.sheet.getName()===input.category)zipWriteNote_(found.sheet,found.row,input);
    else{var target=zipNoteSheet_(input.category), row=target.getLastRow()+1; zipWriteNote_(target,row,input); zipDeleteRows_(found.sheet,[found.row]);noteId=target.getSheetId()+':'+row;}
    SpreadsheetApp.flush();var result={ok:true,noteId:noteId};zipRememberNote_(receipt.key,result);return result;
  }finally{lock.releaseLock();}
}
function zipDeleteNote_(noteId,expectedTitle) {return zipDeleteNotes_([noteId],typeof expectedTitle==='string'?[expectedTitle]:null);}
function zipDeleteNotes_(ids,titles) {
  if(!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length)throw new Error('Invalid selection');
  if(titles!=null&&(!Array.isArray(titles)||titles.length!==ids.length))throw new Error('Invalid selection');
  var lock=LockService.getScriptLock();lock.waitLock(10000);
  try {
    var found=ids.map(function(id,i){return zipFindNote_(id,titles?titles[i]:undefined);}),bySheet={};
    found.forEach(function(item){var key=item.sheet.getSheetId();(bySheet[key]=bySheet[key]||{sheet:item.sheet,rows:[]}).rows.push(item.row);});
    Object.keys(bySheet).forEach(function(key){zipDeleteRows_(bySheet[key].sheet,bySheet[key].rows);});
    SpreadsheetApp.flush();return {ok:true};
  }finally{lock.releaseLock();}
}
function zipImageFolder_() {
  var folderId=PropertiesService.getScriptProperties().getProperty('IMAGE_FOLDER_ID');
  if(!folderId)throw new Error('IMAGE_FOLDER_ID is not configured');
  return DriveApp.getFolderById(folderId);
}
function zipUploadNoteImage_(body) {
  var mime=String(body.mime||''), base64=String(body.base64||''), name=String(body.name||'메모 사진.jpg').replace(/[\\/:*?"<>|]/g,'_').slice(0,120);
  if(!/^image\/(jpeg|png|webp)$/.test(mime)||!base64||base64.length>6*1024*1024||!/^[A-Za-z0-9+/=]+$/.test(base64))throw new Error('Invalid note image upload');
  var bytes=Utilities.base64Decode(base64);
  if(bytes.length>4*1024*1024)throw new Error('Image too large');
  var file=zipImageFolder_().createFile(Utilities.newBlob(bytes,mime,name));
  return {ok:true,fileId:file.getId()};
}
function zipImage_(fileId) {
  if(!/^[-\w]{10,200}$/.test(String(fileId)))throw new Error('Invalid image');
  if(!zipNotes_().some(function(r){return r.images.indexOf(fileId)>=0;}))throw new Error('Image not in notes');
  var file=DriveApp.getFileById(fileId), type=file.getMimeType();
  if(!/^image\/(png|jpeg|webp|gif)$/.test(type)||file.getSize()>4*1024*1024)throw new Error('Unsupported image');
  return {ok:true,mime:type,base64:Utilities.base64Encode(file.getBlob().getBytes())};
}

// Small previews for note cards: one request for several images instead of one full-size request per card.
// Access is checked against the current notes before any cached preview is returned.
var ZIP_THUMB_TYPES=/^image\/(png|jpeg|webp|gif)$/;
function zipThumbs_(ids) {
  if(!Array.isArray(ids)||!ids.length||ids.length>24)throw new Error('Invalid image list');
  var allowed={};zipNotes_().forEach(function(r){r.images.forEach(function(id){allowed[id]=true;});});
  var cache=null;try{cache=CacheService.getScriptCache();}catch(ignore){}
  var images={};
  ids.forEach(function(id){
    id=String(id);
    if(!/^[-\w]{10,200}$/.test(id)||!allowed[id]||images[id])return;
    var key='thumb-v1:'+id;
    try{var hit=cache&&cache.get(key);if(hit){images[id]=JSON.parse(hit);return;}}catch(ignore){}
    try{
      var file=DriveApp.getFileById(id),type=file.getMimeType();
      if(!ZIP_THUMB_TYPES.test(type))return;
      var blob=file.getThumbnail(),mime=blob&&blob.getContentType();
      if(!blob||!ZIP_THUMB_TYPES.test(mime)){if(file.getSize()>300*1024)return;blob=file.getBlob();mime=type;}
      var value={mime:mime,base64:Utilities.base64Encode(blob.getBytes())};
      images[id]=value;
      if(cache&&value.base64.length<95000)try{cache.put(key,JSON.stringify(value),21600);}catch(ignore){}
    }catch(ignore){}
  });
  return {ok:true,images:images};
}

// Photos taken or picked in the spec editors are uploaded to the private image folder and saved as
// Drive file links. They are only readable by admins and only while a registry row still uses them.
function zipRegistryImage_(id) {
  id=String(id||'');if(!/^[-\w]{10,200}$/.test(id))throw new Error('Invalid image');
  var data=zipReadCache_('registry',false,zipRegistryData_),used={};
  var add=function(urls){(urls||[]).forEach(function(url){var found=zipDriveId_(url);if(found)used[found]=true;});};
  ['numbers','sites'].forEach(function(kind){((data.lists&&data.lists[kind]&&data.lists[kind].items)||[]).forEach(function(item){add(item.imageUrls);});});
  (data.mapItems||[]).forEach(function(item){add(item.imageUrls);});
  if(!used[id])throw new Error('Unknown registry image');
  var file=DriveApp.getFileById(id),type=file.getMimeType();
  // 큰 원본(효산 종이 스캔 등)은 Drive가 만든 미리보기 이미지로 보낸다.
  if(!ZIP_THUMB_TYPES.test(type)||file.getSize()>4*1024*1024){var thumb=zipDrivePreview_(id);if(thumb)return thumb;throw new Error('Unsupported image');}
  return {ok:true,mime:type,base64:Utilities.base64Encode(file.getBlob().getBytes())};
}
function zipDrivePreview_(id){
  try{
    var auth={headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true};
    var meta=JSON.parse(UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?fields=thumbnailLink&supportsAllDrives=true',auth).getContentText()||'{}');
    if(!meta.thumbnailLink)return null;
    var res=UrlFetchApp.fetch(String(meta.thumbnailLink).replace(/=s\d+$/,'=s1600'),auth);if(res.getResponseCode()!==200)return null;
    var blob=res.getBlob(),bytes=blob.getBytes();if(!bytes.length||bytes.length>4*1024*1024)return null;
    return {ok:true,mime:/^image\//.test(blob.getContentType()||'')?blob.getContentType():'image/jpeg',base64:Utilities.base64Encode(bytes)};
  }catch(ignore){return null;}
}

function zipChecklistSheet_() {
  var ss=zipSheet_(), sh=ss.getSheetByName('체크리스트');
  if(!sh){
    sh=ss.insertSheet('체크리스트');
    sh.getRange(1,1,1,ZIP_CHECKLIST_HEADERS.length).setValues([ZIP_CHECKLIST_HEADERS]);
    sh.setFrozenRows(1);
  }
  var headers=sh.getRange(1,1,1,ZIP_CHECKLIST_HEADERS.length).getDisplayValues()[0];
  if(!ZIP_CHECKLIST_HEADERS.every(function(h,i){return headers[i]===h;}))throw new Error('Invalid checklist headers');
  var extra=sh.getRange(1,7,1,2).getDisplayValues()[0];
  if(extra[0] && extra[0]!=='완료일시' || extra[1] && extra[1]!=='삭제일시')throw new Error('Unexpected checklist columns');
  if(!extra[0] || !extra[1]){
    sh.getRange(1,7,1,2).setValues([['완료일시','삭제일시']]);
    // One-time column setup; new rows are formatted individually when added.
    sh.getRange(2,1,Math.max(1,sh.getMaxRows()-1),1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    sh.getRange(2,3,Math.max(1,sh.getMaxRows()-1),1).setNumberFormat('yyyy-mm-dd');
  }
  return sh;
}
// 완료하고 7일이 지난 할 일은 시트에서 줄을 지운다. 구글 캘린더 일정은 그대로 둔다.
// 완료일시가 비어 있는 예전 완료 항목은 지금 시각을 적어 7일 뒤에 지워지게 한다. 하루 한 번만 정리한다.
function zipPurgeChecklist_(force) {
  var props=PropertiesService.getScriptProperties(),today=Utilities.formatDate(new Date(),Session.getScriptTimeZone(),'yyyy-MM-dd');
  if(!force&&props.getProperty('checklist-purged-on')===today)return 0;
  var lock=LockService.getScriptLock();if(!lock.tryLock(5000))return 0;
  try{
    var sh=zipChecklistSheet_(),last=sh.getLastRow();if(last<2){props.setProperty('checklist-purged-on',today);return 0;}
    var values=sh.getRange(2,1,last-1,8).getValues(),now=Date.now(),remove=[];
    values.forEach(function(r,i){
      var row=i+2,task=String(r[1]||'').trim();
      if(!task||r[7]){remove.push(row);return;}                      // 빈 줄, 예전 방식으로 삭제 표시된 줄
      if(r[0]===true&&(!r[6]||!isFinite(new Date(r[6]).getTime()))){sh.getRange(row,7).setValue(new Date());return;}   // 날짜를 못 읽으면 오늘부터 7일
      if(zipChecklistExpired_(r[0]===true,r[6],now))remove.push(row);
    });
    remove.sort(function(a,b){return b-a;}).forEach(function(row){sh.deleteRow(row);});
    SpreadsheetApp.flush();props.setProperty('checklist-purged-on',today);return remove.length;
  }finally{lock.releaseLock();}
}
function zipChecklist_() {
  try{zipPurgeChecklist_(false);}catch(ignore){}
  var sh=zipChecklistSheet_();
  if(sh.getLastRow()<2)return [];
  var values=sh.getRange(2,1,sh.getLastRow()-1,8).getValues();
  var display=sh.getRange(2,1,sh.getLastRow()-1,6).getDisplayValues();
  return values.map(function(row,i){return {row:i+2,done:row[0]===true,task:String(display[i][1]||''),date:String(display[i][2]||''),time:String(display[i][3]||''),note:String(display[i][4]||''),calendar:!!display[i][5]};})
    .filter(function(item){var source=values[item.row-2];return item.task && !source[7] && !zipChecklistExpired_(item.done,source[6],Date.now());})
    .sort(function(a,b){return (a.done-b.done)||((a.date+' '+a.time).localeCompare(b.date+' '+b.time));});
}
function zipChecklistInput_(body) {
  var task=String(body.task||'').trim(), date=String(body.date||'').trim(), time=String(body.time||'').trim(), note=String(body.note||'').trim();
  if(!task||task.length>160||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)||time&&!/^[0-9]{2}:[0-9]{2}$/.test(time)||note.length>1000)throw new Error('Invalid checklist item');
  var when=Utilities.parseDate(date+' '+(time||'09:00'),Session.getScriptTimeZone(),'yyyy-MM-dd HH:mm');
  if(isNaN(when.getTime()))throw new Error('Invalid checklist date');
  return {task:task,date:date,time:time,note:note,when:when};
}
function zipAddChecklist_(body) {
  var item=zipChecklistInput_(body), lock=LockService.getScriptLock(); lock.waitLock(10000);
  try{
    var calendar=CalendarApp.getDefaultCalendar();
    var event=item.time?calendar.createEvent('☐ '+item.task,item.when,new Date(item.when.getTime()+60*60*1000)):calendar.createAllDayEvent('☐ '+item.task,item.when);
    event.setDescription(['CHAE EUN.ZIP 체크리스트',item.note].filter(Boolean).join('\n\n'));
    var sh=zipChecklistSheet_();
    sh.appendRow([false,zipSafeCell_(item.task),item.when,item.time,zipSafeCell_(item.note),event.getId()]);
    var added=sh.getLastRow();
    sh.getRange(added,1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    sh.getRange(added,3).setNumberFormat('yyyy-mm-dd');
    return {ok:true,item:{row:sh.getLastRow(),done:false,task:item.task,date:item.date,time:item.time,note:item.note,calendar:true}};
  }finally{lock.releaseLock();}
}
function zipToggleChecklist_(row,done,expectedTask) {
  row=Number(row);
  if(!Number.isInteger(row)||row<2||typeof done!=='boolean')throw new Error('Invalid checklist update');
  var lock=LockService.getScriptLock(); lock.waitLock(10000);
  try{
    var sh=zipChecklistSheet_();
    if(row>sh.getLastRow())throw new Error('Unknown checklist item');
    var values=sh.getRange(row,1,1,6).getDisplayValues()[0], task=values[1], eventId=values[5];
    if(!task||typeof expectedTask==='string'&&task.trim()!==expectedTask.trim())throw new Error('Unknown checklist item');
    if(sh.getRange(row,8).getValue())throw new Error('Deleted checklist item');
    var wasDone=sh.getRange(row,1).getValue()===true;
    sh.getRange(row,1).setValue(done);
    if(!done)sh.getRange(row,7).clearContent();
    else if(!wasDone || !sh.getRange(row,7).getValue())sh.getRange(row,7).setValue(new Date());
    if(eventId){var event=CalendarApp.getEventById(eventId);if(event)event.setTitle((done?'✓ ':'☐ ')+task);}
    return {ok:true};
  }finally{lock.releaseLock();}
}

function zipChecklistExpired_(done,completedAt,now) {
  if(!done || !completedAt)return false;
  var stamp=new Date(completedAt).getTime();
  return isFinite(stamp) && now-stamp>=7*24*60*60*1000;
}

function zipDeleteChecklist_(row,expectedTask) {
  row=Number(row);
  if(!Number.isInteger(row)||row<2)throw new Error('Invalid checklist row');
  var lock=LockService.getScriptLock();lock.waitLock(10000);
  try {
    var sh=zipChecklistSheet_();
    var task=row>sh.getLastRow()?'':String(sh.getRange(row,2).getDisplayValue()||'');
    if(!task||typeof expectedTask==='string'&&task.trim()!==expectedTask.trim())throw new Error('Unknown checklist item');
    // 체크박스 칸은 내용을 옮겨도 빈 줄에 FALSE로 남아 새 할 일이 그 아래에 쌓였다. 줄 자체를 지운다(옆에 다른 표가 없는 시트).
    sh.deleteRow(row);SpreadsheetApp.flush();
    return {ok:true};
  }finally{lock.releaseLock();}
}

// 예전 버전이 '삭제일'만 적어 두고 남긴 줄과, 체크리스트의 빈 체크박스 줄을 시트에서 실제로 지운다.
// 편집기에서 한 번 실행하면 되고, 매일 동기화 때도 함께 정리한다. 옆에 둔 표(스펙번호 규칙 등)는 건드리지 않는다.
function cleanupDeletedRows() {
  var lock=LockService.getScriptLock(),removed={};lock.waitLock(20000);
  try{
    var ss=zipSheet_();
    ['디자인 보드','디자인 대지','내 스펙관리','현장별 관리','스펙번호 관리'].forEach(function(name){
      var sh=ss.getSheetByName(name);if(!sh||sh.getLastRow()<2)return;
      var width=zipRecordWidth_(sh),headers=sh.getRange(1,1,1,width).getDisplayValues()[0],col=-1;
      headers.forEach(function(h,i){if(col<0&&/^(앱 )?삭제일(시)?$/.test(String(h).trim()))col=i;});if(col<0)return;
      var values=sh.getRange(2,1,sh.getLastRow()-1,width).getDisplayValues(),rows=[];
      values.forEach(function(r,i){if(String(r[col]).trim())rows.push(i+2);});
      if(rows.length){zipDeleteRows_(sh,rows,width);removed[name]=rows.length;}
    });
    SpreadsheetApp.flush();
  }finally{lock.releaseLock();}
  var purged=zipPurgeChecklist_(true);if(purged)removed['체크리스트']=purged;
  ['board','registry','specs','notes'].forEach(function(scope){try{PropertiesService.getScriptProperties().setProperty('read-version:'+scope,String(Date.now()));}catch(ignore){}});
  console.log('정리한 줄: '+JSON.stringify(removed));return removed;
}

// Run once in the editor to create the required tabs and authorize Sheets, Drive and Calendar.
function setupChaeZip() { zipUserSheet_(); zipChecklistSheet_(); zipImageFolder_().getName(); CalendarApp.getDefaultCalendar().getId(); console.log('접근관리·이미지·체크리스트·캘린더 준비 완료'); }

