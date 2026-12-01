import {people,createRehearsal,replaceFile,approveStep,verifyOriginal,moveStep,addStep,rejectStep,attachDiscussionFile,discussionFileId} from './workflow.js';
import {saveOriginal,getOriginal} from './files.js';
import * as Chain from './chain.js';
const $=id=>document.getElementById(id),E=globalThis.ArchTraceV4;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const short=value=>value?`${String(value).slice(0,9)}…${String(value).slice(-5)}`:'未绑定';
const readable=bytes=>bytes<1024?`${bytes} B`:bytes<1048576?`${(bytes/1024).toFixed(1)} KB`:`${(bytes/1048576).toFixed(1)} MB`;
const state={user:null,project:null,messages:[],attachments:[],reply:null,register:false,source:null,activeStep:0,busy:false,view:'chat',chain:{address:'',scope:'TREE-17',encoding:'studio'},drawerDrafts:{},drawerKind:'',guestMessages:[],walletSnapshot:null};
let toastTimer,lastFocus,drawerRequest=0;
const fileDrafts=new Map();
function retainDrawerDraft(){if(!$('drawer').open)return;const values={};for(const form of $('drawerBody').querySelectorAll('form'))for(const input of form.elements){if(!input.name&&input.type!=='file')continue;const k=`${form.id}:${input.name||input.id}`;if(input.type==='file'){if(input.files[0])fileDrafts.set(`${state.drawerKind}:${k}`,input.files[0]);}else values[k]=input.value;}state.drawerDrafts[state.drawerKind]=values;}
function retainedFile(id){const input=$(id);return input?.files[0]||fileDrafts.get(`${state.drawerKind}:${input?.form?.id}:${id}`);}
function toast(message,error=false){$('toast').textContent=message;$('toast').className=`toast glass show${error?' error':''}`;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),4200);}
function currentAccountHeaders(){return state.user ? {'X-Expected-User':state.user.id} : {};}
async function api(path,body,method){const response=await fetch(path,{method:method||(body===undefined?'GET':'POST'),headers:{...currentAccountHeaders(),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Error(data.error?.message||'操作未完成');return data;}
async function action(button,task,errorTarget){if(state.busy)return;state.busy=true;const label=button?.textContent;if(button){button.disabled=true;button.classList.add('loading');}if(errorTarget)errorTarget.textContent='';try{return await task();}catch(e){const message=e.shortMessage||e.message||'操作未完成';if(errorTarget)errorTarget.textContent=message;else toast(message,true);}finally{state.busy=false;if(button?.isConnected){button.disabled=false;button.classList.remove('loading');}}}
function key(){return `archtrace-v5-rehearsal:${state.user?.id||'guest'}`;}
function saveProject(){try{localStorage.setItem(key(),JSON.stringify(state.project));}catch{toast('本机存储已满，当前流程仅在本次页面保留，请导出凭据。',true);}}
async function loadProject(){try{const raw=localStorage.getItem(key());if(raw){const p=JSON.parse(raw);if((await E.verifyExport(p)).ok){state.project=p;return;}toast('保存的流程校验不通过，已新建演练；原存储没有被删除。',true);}}catch{}state.project=await createRehearsal();}
function person(role){return people.find(p=>p.role===role)||{name:role,role,initial:role[0],tone:''};}
function badge(label,kind=''){return `<span class="status-badge ${kind}">${esc(label)}</span>`;}
function requireAccount(){if(state.user)return true;toast('请先注册或登录，再向工作组发言或绑定钱包。');showAuth();return false;}
function showAuth(){if(state.busy)return;$('drawer').close();$('workspace').hidden=true;$('authScreen').hidden=false;}
async function enter(){
  const params = new URLSearchParams(location.search);
  if (params.get('return') === 'classic') {
    location.replace(params.get('mobile') === '1' ? '/classic/?mobile=1' : '/classic/');
    return;
  }
  await loadProject();
  $('authScreen').hidden=true;
  $('workspace').hidden=false;
  renderIdentity();
  renderFlow();
  renderMessages();
  if (state.user) {
    await loadMessages();
    startEvents();
    const attachment = params.get('attachment') || '';
    if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attachment)) {
      await showAttachment(attachment);
    }
  } else {
    state.source?.close();
  }
}
function renderIdentity(){const u=state.user;$('profileButton').innerHTML=`<span class="avatar">${esc((u?.name||'访')[0])}</span><span class="profile-name">${esc(u?.name||'访客')}</span>`;$('sessionMode').textContent=u?'已登录 · 本地演练':'访客 · 本地演练';$('chatScope').textContent=u?'消息和附件发送后，所有注册成员可见。':'访客可体验。登录后可向全体注册成员发言。';$('peopleList').innerHTML=people.map(p=>`<div class="person-row"><span class="avatar ${p.tone}">${p.initial}</span><div>${p.name}<small>${p.role}</small></div><span>演练</span></div>`).join('');}
function renderFlow(){if(!state.project)return;const modules=state.project.modules,done=modules.filter(m=>m.status==='approved').length;$('progressText').textContent=`${done} / ${modules.length}`;$('progressFill').style.width=`${done/modules.length*100}%`;$('flowList').innerHTML=modules.map((m,i)=>{const p=person(m.requiredRoles[0]);const blocked=i>0&&modules[i-1].status!=='approved';return `<button class="flow-card ${m.status==='approved'?'approved':blocked?'blocked':''}" draggable="true" data-step="${i}"><span class="flow-number">${m.status==='approved'?'✓':String(i+1).padStart(2,'0')}</span><div class="flow-card-header"><b>${esc(m.name)}</b><span class="status">${m.status==='approved'?'已确认':m.rejection?'已退回':blocked?'等前序':m.files.length?'待确认':'待资料'}</span></div><div class="flow-owner"><span class="avatar ${p.tone}">${esc(p.initial)}</span>${esc(p.name)}</div><div class="flow-hash"><span>${short(m.inHash)} → ${short(m.outHash)}</span><span>▱ ${m.files.length}</span></div></button>`;}).join('');$('proofStatus').textContent=done===modules.length?'资料接力已完成 · 本地演练':`${done} 步已确认，后续逐步接力`;$('flowList').querySelectorAll('[data-step]').forEach(b=>{b.onclick=()=>showStep(Number(b.dataset.step));b.ondragstart=e=>e.dataTransfer.setData('text/plain',b.dataset.step);b.ondragover=e=>e.preventDefault();b.ondrop=e=>{e.preventDefault();const from=Number(e.dataTransfer.getData('text/plain')),to=Number(b.dataset.step);if(!Number.isInteger(from)||from===to)return;action(b,async()=>{state.project=await moveStep(state.project,from,to);saveProject();renderFlow();toast('顺序已调整，受影响的旧确认已失效。');});};});}
const seeds=[{id:'seed1',author:{name:'林 · 设计负责人',id:'sample'},text:'树池调整会影响景观和排水。我们先确认同一份 R1 图纸，再交给下一位负责人。',createdAt:new Date().toISOString(),sample:true},{id:'seed2',author:{name:'许 · 专业监理',id:'sample2'},text:matchMedia('(max-width:680px)').matches?'打开「接力」里的「复核同一版本」，可以看到前序指纹、原件与需要确认的责任范围。':'点开右侧的「复核同一版本」，可以看到前序指纹、原件与需要确认的责任范围。',createdAt:new Date().toISOString(),sample:true}];
function messageAuthor(m){return m.author?.name||m.user?.name||m.name||'工作组成员';}
function renderMessages(){const list=[...seeds,...(state.user?state.messages:state.guestMessages)];$('messageList').innerHTML=list.map(m=>{const name=messageAuthor(m),own=state.user&&m.author?.id===state.user.id;const attachments=m.attachments||[];return `<article class="message ${own?'own':''}" data-message="${esc(m.id)}"><span class="avatar ${m.sample?'lavender':'mint'}">${esc(name[0])}</span><div class="message-main"><div class="message-label"><span>${esc(name)}${m.sample?' · 虚构示例':''}</span><time>${new Date(m.createdAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</time></div><div class="message-bubble">${m.replyTo?`<div class="message-reply">↳ 回复讨论 ${esc(short(m.replyTo))}</div>`:''}${esc(m.text||'')}${attachments.map(f=>fileCard(f)).join('')}</div>${!m.sample?`<div class="message-tools"><button data-reply="${esc(m.id)}">回复</button><button data-copy="${esc(m.id)}">复制</button></div>`:''}</div></article>`;}).join('');$('messageList').querySelectorAll('[data-file]').forEach(b=>b.onclick=()=>showAttachment(b.dataset.file));$('messageList').querySelectorAll('[data-reply]').forEach(b=>b.onclick=()=>{state.reply=b.dataset.reply;renderComposer();$('messageInput').focus();});$('messageList').querySelectorAll('[data-copy]').forEach(b=>b.onclick=()=>copy(list.find(m=>m.id===b.dataset.copy)?.text||''));}
function fileCard(f){const photo=/^image\/(png|jpeg|webp|gif)$/.test(f.mime);return `${photo?`<img class="message-photo" src="/api/files/${encodeURIComponent(f.id)}" alt="${esc(f.name)}" loading="lazy" data-file="${esc(f.id)}">`:''}<div class="message-file"><span class="file-icon">${photo?'▧':'▱'}</span><div><b>${esc(f.name)}</b><small>${readable(f.size)} · ${short(f.sha256)}</small></div><button data-file="${esc(f.id)}">核对 ↗</button></div>`;}
let historyRequest=0;
async function loadMessages(){
  const actor=state.user?.id, request=++historyRequest;
  const data=await api('/api/messages');
  if(actor && state.user?.id===actor && request===historyRequest){state.messages=data.messages;renderMessages();}
}
function startEvents(){
  state.source?.close();
  const source=state.source=new EventSource('/api/events');
  let lastOpen=Date.now();
  const refresh=()=>loadMessages().catch(()=>{});
  source.addEventListener('ready',refresh);
  source.addEventListener('message',refresh);
  source.onopen=()=>{lastOpen=Date.now();$('chatScope').textContent='消息和附件发送后，所有注册成员可见。';};
  source.onerror=()=>{
    if(state.source===source && (!navigator.onLine || Date.now()-lastOpen>12000)) $('chatScope').textContent='连接中断，正在重连；输入已保留';
  };
}
function renderComposer(){$('attachmentTray').innerHTML=state.attachments.map(f=>`<span>▱ ${esc(f.name)} <button type="button" data-remove-attachment="${esc(f.id)}" aria-label="移除待发送附件">×</button></span>`).join('');$('attachmentTray').querySelectorAll('button').forEach(b=>b.onclick=()=>{state.attachments=state.attachments.filter(f=>f.id!==b.dataset.removeAttachment);renderComposer();});$('replyBar').hidden=!state.reply;$('replyBar').innerHTML=state.reply?`<span>回复讨论 ${esc(short(state.reply))}</span><button type="button" id="cancelReply">取消回复</button>`:'';if($('cancelReply'))$('cancelReply').onclick=()=>{state.reply=null;renderComposer();};}
async function upload(file){if(file.size>25*1024*1024)throw Error('单个附件上限25MB。');const response=await fetch('/api/files',{method:'POST',headers:{...currentAccountHeaders(),'Content-Type':file.type||'application/octet-stream','X-File-Name':encodeURIComponent(file.name)},body:file});const data=await response.json();if(!response.ok)throw Error(data.error?.message||'上传失败');const bytes=new Uint8Array(await file.arrayBuffer());if((await E.digest(bytes)).slice(2)!==data.file.sha256)throw Error('浏览器与服务器摘要不一致，已停止采用此附件。');return data.file;}
async function copy(text){try{await navigator.clipboard.writeText(text);toast('已复制。');}catch{toast('浏览器未允许剪贴板，请展开指纹后手动复制。',true);}}
function openDrawer(kind,title,html){retainDrawerDraft();drawerRequest++;state.drawerKind=kind;lastFocus=document.activeElement;$('drawerEyebrow').textContent=title;$('drawerBody').innerHTML=html;if(!$('drawer').open)$('drawer').showModal();$('drawerBody').scrollTop=0;bindCommon($('drawerBody'));const draft=state.drawerDrafts[kind]||{};for(const form of $('drawerBody').querySelectorAll('form'))for(const input of form.elements){const key=`${form.id}:${input.name||input.id}`;if(input.type==='file'){const f=fileDrafts.get(`${kind}:${key}`);if(f){const hint=document.createElement('small');hint.textContent=`已保留原件：${f.name}（重新选择可替换）`;input.after(hint);}}else if(key in draft)input.value=draft[key];}}
function closeDrawer(){if(state.busy){toast('当前操作尚在处理，请等待结果。');return;}retainDrawerDraft();drawerRequest++;$('drawer').close();lastFocus?.focus();}
function bindCommon(root){root.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>open(b.dataset.open));root.querySelectorAll('[data-provider]').forEach(b=>b.onclick=()=>showProvider(b.dataset.provider));root.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));}
function setView(view){state.view=view;$('workspace').dataset.view=view;document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('selected',b.dataset.view===view));}
function showStep(index){state.activeStep=index;const m=state.project.modules[index],blocked=index>0&&state.project.modules[index-1].status!=='approved',p=person(m.requiredRoles[0]);openDrawer(`step-${m.id}`,'FILE → FINGERPRINT → HANDOFF',`<h2>${esc(m.name)}</h2><p class="subtitle">${esc(m.description)}</p><div class="notice ${blocked?'error-notice':''}">${blocked?'前一步未完成，当前资料可以准备，确认暂不可继续。':'前序资料已就绪。确认将绑定当前资料指纹。'} 此流程为本机角色演练。</div><h3>01 / 原件与版本</h3><button id="stepUpload" class="upload-zone"><b>＋ 选择或替换资料</b><small>文件原始字节计算 SHA-256 · 最大25MB</small></button><div id="stepFiles">${m.files.map(f=>`<div class="file-item"><span>▱</span><div><b>${esc(f.name)}</b><small>${readable(f.size)} · ${short(f.hash)}</small></div><button data-verify-original="${esc(f.id)}">核对</button><button data-download-original="${esc(f.id)}">下载</button></div>`).join('')||'<p class="empty-state">还没有原件。</p>'}</div><h3>02 / 明确谁来确认</h3><div class="status-row"><span><b>${esc(p.name)}</b><small>${esc(m.requiredRoles.join('、'))} · 虚构角色演练</small></span>${badge(m.status==='approved'?'已确认当前指纹':'待确认',m.status==='approved'?'ok':'pending')}</div><label style="margin-top:15px">演练角色<select id="reviewRole">${[...new Set([...people.map(p=>p.role),...m.requiredRoles])].map(r=>`<option${r===m.requiredRoles[0]?' selected':''}>${esc(r)}</option>`).join('')}</select></label><div class="action-row"><button id="approveStep" class="primary" ${blocked||m.status==='approved'?'disabled':''}>确认这份资料 →</button><button id="rejectStep" ${blocked?'disabled':''}>退回补充</button><button id="shareStep">发到讨论</button></div><p id="stepError" class="inline-error" role="alert"></p><h3>03 / 哈希怎样传递</h3><div class="hash-box"><span>来自上一步 · 输入指纹</span><code>${m.inHash}</code></div><div class="hash-arrow">＋ 本步骤、对象、职责、原件指纹 ↓</div><div class="hash-box"><span>交给下一步 · 当前资料指纹</span><code>${m.outHash}</code></div><details><summary>调整顺序与查看完整原件指纹</summary>${m.files.map(f=>`<p>${esc(f.name)}<br><code>${f.hash}</code></p>`).join('')}<div class="action-row"><button id="moveUp" ${index===0?'disabled':''}>↑ 前移一步</button><button id="moveDown" ${index===state.project.modules.length-1?'disabled':''}>↓ 后移一步</button></div><p>文件或顺序改变会清除本步及受影响后续步骤的旧确认。历史确认仍保留在审计事件中。</p></details>`);
 $('stepUpload').onclick=()=>$('stepFilePicker').click();
 $('approveStep').onclick=e=>action(e.currentTarget,async()=>{state.project=await approveStep(state.project,index,$('reviewRole').value);saveProject();renderFlow();showStep(index);toast('已确认本机资料指纹；未发送链上交易。');},$('stepError'));
 $('rejectStep').onclick=()=>{const reason=document.createElement('div');reason.innerHTML='<label>退回理由<input id="rejectionReason" placeholder="说明需要补充什么资料" maxlength="300"></label><button id="confirmReject" class="outline full">记录退回理由</button>';$('stepError').after(reason);$('rejectStep').disabled=true;$('confirmReject').onclick=e=>action(e.currentTarget,async()=>{state.project=await rejectStep(state.project,index,$('reviewRole').value,$('rejectionReason').value);saveProject();renderFlow();showStep(index);},$('stepError'));};
 $('shareStep').onclick=()=>{closeDrawer();setView('chat');$('messageInput').value=($('messageInput').value.trim()?$('messageInput').value+'\n\n':'')+`请讨论「${m.name}」：${m.files[0]?.name||'待补资料'}，资料指纹 ${m.outHash}。这是本地演练记录。`;$('messageInput').focus();};
 $('moveUp').onclick=e=>move(index,index-1,e.currentTarget);$('moveDown').onclick=e=>move(index,index+1,e.currentTarget);
 $('drawerBody').querySelectorAll('[data-verify-original]').forEach(b=>b.onclick=()=>{state.verifyTarget=m.files.find(f=>f.id===b.dataset.verifyOriginal);$('verifyFilePicker').click();});
 $('drawerBody').querySelectorAll('[data-download-original]').forEach(b=>b.onclick=()=>downloadOriginal(m.files.find(f=>f.id===b.dataset.downloadOriginal)));
}
async function move(from,to,button){await action(button,async()=>{state.project=await moveStep(state.project,from,to);saveProject();renderFlow();showStep(to);toast('顺序已修改，受影响确认已失效。');});}
async function downloadOriginal(file){
 try{
   const sourceId=discussionFileId(file);
   let blob=sourceId===file.id?await getOriginal(file.id):null;
   if(!blob&&file.name.startsWith('TREE-17-R1-step')){
     const n=Number(file.name.match(/step(\d+)/)?.[1]);
     const names=['提交设计修订','复核同一版本','提交现场证据','建设确认接收'];
     const text=`ArchTrace fictional sample\nTREE-17 / R1\nStep ${n}: ${names[n-1]}\nNot a real construction document.\n`;
     if(await E.digest(text)===file.hash)blob=new Blob([text]);
   }
   if(!blob&&state.user){
     const response=await fetch(`/api/files/${encodeURIComponent(sourceId)}?download=1`,{headers:currentAccountHeaders()});
     if(response.ok)blob=await response.blob();
     else if(response.status!==404)throw Error('无法读取已登记的原件，请核对账号和附件完整性。');
   }
   if(!blob)throw Error('这台浏览器没有该原件，请从来源重新取得。');
   if(!(await verifyOriginal(file,new Uint8Array(await blob.arrayBuffer()))).matches)throw Error('原件与本步骤保存的指纹不一致，已停止下载。');
   download(blob,file.name);
 }catch(e){toast(e.message,true);}
}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function showTrust(){const u=state.user,w=u?.wallet;openDrawer('trust','IDENTITY / FOUR LAYERS',`<h2>名字背后，有凭据。</h2><p>先认识负责人，再查看他以什么身份、对哪份资料负责。</p><div class="card"><div class="person-row"><span class="avatar lavender">${esc((u?.name||'访')[0])}</span><div><b>${esc(u?.name||'访客')}</b><small>${esc(u?.organization||'尚未填写组织')} · ${esc(u?.roleRequested||'尚未声明岗位')}</small></div></div></div><div class="trust-level"><span class="level-number">01</span><div><b>账号登录</b>${badge(u?'工作室账号':'未登录',u?'ok':'')}<p>注册登录证明此服务的账号访问权；当前邮箱未经过邮件验证。</p></div></div><div class="trust-level"><span class="level-number">02</span><div><b>钱包控制证明</b>${badge(w?'签名已验证':'尚未绑定',w?'ok':'')}<p>${w?`${esc(short(w.address))} · Monad Testnet<br>签名时间 ${esc(new Date(w.verifiedAt).toLocaleString('zh-CN'))}`:'通过一次性挑战签名证明你控制这个地址。绑定本身不花Gas。'}</p></div></div><div class="trust-level"><span class="level-number">03</span><div><b>机构与项目授权</b>${badge('待机构核验','pending')}<p>岗位自述不授予签审权。此版真实签审角色由项目合约固定地址决定。</p></div></div><div class="trust-level"><span class="level-number">04</span><div><b>职业资质</b>${badge('未接入','pending')}<p>由授权机构核验资质、有效期及撤销状态。社交平台图标不是执业证明。</p></div></div><div class="action-row"><button id="bindWallet" class="primary">${w?'重新验证钱包':'连接并签名绑定'} ↗</button><button id="switchChain">切换测试网</button>${w?'<button id="unlinkWallet">解绑钱包</button>':''}</div><p id="trustError" class="inline-error" role="alert"></p><details><summary>编辑我的资料（自述）</summary><form id="profileForm"><label>称呼<input name="name" value="${esc(u?.name||'')}" maxlength="50" required></label><label>组织名称<input name="organization" value="${esc(u?.organization||'')}" maxlength="120" placeholder="例如：河畔景观设计工作室"></label><label>项目岗位<select name="roleRequested"><option value="">请选择</option>${people.map(p=>`<option${u?.roleRequested===p.role?' selected':''}>${p.role}</option>`).join('')}</select></label><button class="outline full">保存自述资料</button></form></details><h3>连接已有平台</h3><div class="provider-grid"><button data-provider="github">⌘ GitHub<small>OAuth · 待配置开发者应用</small></button><button data-provider="google">G Google<small>OIDC · 待配置开发者应用</small></button><button data-provider="linkedin">in LinkedIn<small>OIDC · 不能代替身份核验</small></button><button data-provider="boss">BOSS 直聘<small>公开通用接口尚未核实</small></button></div><p class="subtle">解绑只解除工作室账号映射，不会撤销已经存在的链上角色或历史签名。</p><div class="action-row"><button id="sessionAction">${u?'退出当前账号':'注册 / 登录'}</button><button data-open="chain">核对链上角色 ↗</button></div>`);
 $('bindWallet').onclick=e=>{if(!requireAccount())return;action(e.currentTarget,async()=>{const data=await Chain.proveWallet(api);state.user=data.user;renderIdentity();showTrust();toast('控钥签名已验证。机构与项目授权仍需单独核验。');},$('trustError'));};
 $('switchChain').onclick=e=>action(e.currentTarget,Chain.switchNetwork,$('trustError'));
 if($('unlinkWallet'))$('unlinkWallet').onclick=e=>action(e.currentTarget,async()=>{const data=await api('/api/wallet',undefined,'DELETE');state.user=data.user;showTrust();toast('已解除账号映射；链上角色不受影响。');},$('trustError'));
 $('profileForm').onsubmit=e=>{e.preventDefault();if(!requireAccount())return;action(e.submitter,async()=>{const data=await api('/api/profile',Object.fromEntries(new FormData(e.target)));state.user=data.user;delete state.drawerDrafts.trust;renderIdentity();showTrust();toast('自述资料已保存。');},$('trustError'));};
 $('sessionAction').onclick=e=>{if(!u){showAuth();return;}action(e.currentTarget,async()=>{await api('/api/logout',{});state.user=null;state.source?.close();state.attachments=[];state.reply=null;state.messages=[];$('messageInput').value='';state.drawerDrafts={};state.delivery=null;fileDrafts.clear();state.undo=null;state.verifyTarget=null;state.walletSnapshot=null;state.chain={address:'',scope:'TREE-17',encoding:'studio'};drawerRequest++;renderComposer();$('chainSummary').textContent='尚未连接项目合约';$('chatError').textContent='';$('drawerBody').replaceChildren();$('drawer').close();$('workspace').hidden=true;$('authScreen').hidden=false;});};
}
function showProvider(provider){const map={github:['GitHub','OAuth授权码流程：后端换取访问令牌，读取稳定用户ID；需要服务端Client ID/Secret与精确回调地址。','https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps'],google:['Google','OpenID Connect：校验issuer、audience、nonce、有效期及回调state；只使用明确许可的资料。','https://developers.google.com/identity/openid-connect/openid-connect'],linkedin:['LinkedIn','Sign In with LinkedIn using OIDC只登录账号；官方明确它不验证真实身份，不据此授予项目岗位。','https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2'],boss:['BOSS 直聘','尚未找到可公开接入的通用第三方登录/职业资质核验API。先采用机构邀请、授权书与人工核验，不采集平台密码或抓取私密简历。','https://www.zhipin.com/']};const [name,description,url]=map[provider];openDrawer('provider','CONNECTION / CONFIGURATION',`<h2>连接 ${name}</h2><p>${description}</p><div class="notice">当前入口尚未配置，因此不会显示“登录成功”或“平台已背书”。你可以使用工作室账号登录。</div><h3>上线接入顺序</h3><ol><li>申请官方开发者应用与必要权限。</li><li>在服务端保存密钥并配置HTTPS回调。</li><li>验证返回身份，绑定本系统稳定用户编号。</li><li>另行完成钱包签名与机构项目授权。</li></ol><p><a class="chain-link" href="${url}" target="_blank" rel="noopener noreferrer">官方接入说明 ↗</a></p><div class="action-row"><button id="providerBack">返回工作室</button></div>`);$('providerBack').onclick=closeDrawer;}
function showProof(){const project=state.project;if(!project)return;openDrawer('proof','EVIDENCE / CONTENT & HISTORY',`<h2>改一个字，也有回响。</h2><p>原件变动 → 指纹改变 → 旧确认失效。后续负责人需要面对新版本重新确认。</p><div class="explainer-lane"><div><strong>▱</strong>原始文件<small>读取真实字节</small></div><div><strong>◈</strong>内容指纹<small>SHA-256</small></div><div><strong>↝</strong>责任接力<small>前序 + 当前资料</small></div><div><strong>▣</strong>链上锚定<small>独立部署后生效</small></div></div><div class="card"><h3>亲手试一次</h3><p>修改第一步虚构样例的一个字符，观察哪些确认必须重做。操作仅影响当前本机演练，可以撤销。</p><button id="tamperDemo" class="outline full">把样例 R1 改为 R2 <span>↗</span></button><div id="tamperResult"></div></div><h3>本次接力状态</h3><div id="proofRows">${project.modules.map((m,i)=>`<div class="status-row"><span>${i+1}. ${esc(m.name)}<small>${short(m.outHash)}</small></span>${badge(m.status==='approved'?'当前确认有效':'需要确认',m.status==='approved'?'ok':'pending')}</div>`).join('')}</div><div class="action-row"><button id="verifyExport" class="primary">独立校验当前记录</button><button id="proofExport">导出证据 JSON ↗</button></div><div id="proofResult"></div><details><summary>历史确认发生过，是否还能用于当前验收？</summary><p>曾经确认的事实保留在事件历史中；当前有效性还要检查资料版本、最新证据和争议冻结。本地记录可被拥有设备的人整体重写，需结合外部链上锚定独立核验。</p><pre>${esc(JSON.stringify(project.audit.slice(-4).map(e=>({action:e.action,actor:e.actor,time:e.timestamp,hash:e.hash})),null,2))}</pre></details><div class="notice">哈希核对文件是否相同，不证明照片真实或工程合格。当前这条本机接力尚未上链。</div>`);
 $('tamperDemo').onclick=e=>action(e.currentTarget,async()=>{state.undo=structuredClone(state.project);const original='ArchTrace fictional sample\nTREE-17 / R1\nStep 1: 提交设计修订\nNot a real construction document.\n';if(state.project.modules[0].files[0]?.hash!==await E.digest(original))throw Error('此快捷演练只适用初始虚构样例。当前自有资料请在对应步骤替换原件。');const bytes=new TextEncoder().encode(original.replace(' / R1',' / R2'));state.project=await replaceFile(state.project,0,{name:'TREE-17-R2-demo.txt',bytes,type:'text/plain'});const f=state.project.modules[0].files[0];await saveOriginal(f.id,new Blob([bytes],{type:'text/plain'}));saveProject();renderFlow();$('tamperDemo').disabled=true;$('proofRows').querySelectorAll('.status-badge').forEach(b=>{b.className='status-badge pending';b.textContent='需要重新确认';});$('proofRows').querySelectorAll('small').forEach((b,i)=>b.textContent=short(state.project.modules[i].outHash));$('tamperResult').innerHTML='<p class="danger-text">第一步指纹已改变。受影响的旧确认全部失效，后续确认会被拦截。</p><button id="undoTamper" class="outline full">撤销这次演练变更</button>';$('undoTamper').onclick=()=>{state.project=state.undo;state.undo=null;saveProject();renderFlow();showProof();toast('已恢复变更前的本机流程。');};});
 $('verifyExport').onclick=e=>action(e.currentTarget,async()=>{const result=await E.verifyExport(state.project);$('proofResult').innerHTML=`<p class="notice ${result.ok?'success-notice':'error-notice'}">${esc(result.reason)} 这是本地一致性核验。</p>`;});$('proofExport').onclick=exportProof;
}
function exportProof(){download(new Blob([JSON.stringify({notice:'Local rehearsal; not an on-chain receipt or organization credential.',project:state.project},null,2)],{type:'application/json'}),'ArchTrace-local-evidence.json');toast('已导出本地记录；包内不包含原件字节。');}
function showMechanism(){openDrawer('mechanism','SYSTEM / TWO KINDS OF AGREEMENT',`<h2>业务确认，与链共识。</h2><p>它们解决不同的问题，也使用不同的参与者。</p><h3>上层：四方工程签审</h3><div class="node-map">${people.map(p=>`<div class="node"><span>${p.initial}</span>${p.role}<small>对具体版本负责</small></div>`).join('')}</div><p>设计、监理、施工、建设是项目责任人。钱包签名证明哪个地址发起了操作；角色来自项目授权规则。</p><h3>底层：验证网络共同排序</h3><div class="node-map"><div class="node"><span>◇</span>提议区块<small>Proposed</small></div><div class="node"><span>⌁</span>加权投票<small>Voted</small></div><div class="node"><span>▣</span>最终确认<small>Finalized</small></div></div><p>上图是协议原理示意，不是实时验证节点列表。MonadBFT共识由网络验证者完成，工程四方不参与投票决定全网区块。</p><div class="notice">界面不编造“节点在线数量”。真实交易查询展示回执、区块哈希和RPC的finalized高度；读取不到时就显示未知。</div><h3>EVM 在哪里？</h3><div class="explainer-lane"><div><strong>◎</strong>钱包<small>签名交易</small></div><div><strong>↗</strong>RPC<small>广播与读取</small></div><div><strong>⟐</strong>EVM<small>执行Solidity规则</small></div><div><strong>▣</strong>区块<small>回执与事件</small></div></div><p>网页不保管私钥。EVM执行合约中的权限、版本和批准条件；数据库保管可访问的原件及聊天，链上保存摘要与状态。</p><div class="action-row"><button data-open="chain" class="primary">用一笔真实交易核对 ↗</button><button data-open="trust">查看身份四层</button><a class="outline" href="/classic/" target="_blank" rel="noopener">打开原版共建工作台 ↗</a></div>`);}
function showChain(){const config=state.chain;openDrawer('chain','MONAD / LIVE CHAIN INSPECTOR',`<h2>链上核验</h2><p>这里读取 Monad 测试网上的项目角色和工程记录。</p><a id="walletHandoff" role="link" tabindex="0" target="_blank" rel="noopener noreferrer" class="outline full">打开多网络工作台 <span aria-hidden="true">↗</span></a><details><summary>两个页面如何选择</summary><p>独立工作台会带入下方合约地址、工程对象和编号规则，可直接读取。已有工作室记录选「原工作室」，在独立工作台创建的旧记录选「多网络钱包」。签审需另行连接有权限的钱包。</p></details><div class="chain-tabs"><button class="selected">Monad · EVM</button><button id="solanaTab">Solana · Devnet</button></div><form id="chainConfig"><label>项目合约地址<input name="address" value="${esc(config.address)}" placeholder="0x… 部署后填写" autocomplete="off"></label><label>工程对象<input name="scope" value="${esc(config.scope)}" maxlength="80" required></label><label>构件编号规则<select name="encoding"><option value="studio" ${config.encoding==='wallet'?'':'selected'}>原工作室 · Keccak-256</option><option value="wallet" ${config.encoding==='wallet'?'selected':''}>多网络钱包 · 项目内 SHA-256</option></select></label><button class="primary full">读取同一区块的项目状态 <span>↗</span></button></form><p id="chainError" class="inline-error" role="alert"></p><div id="chainSnapshot"></div><label>独立核对图纸原件<input id="chainVerifyFile" type="file"></label><button id="verifyChainOriginal" class="outline full">核对当前链上图纸承诺 ↗</button><div id="chainOriginalResult"></div><h3>查询一笔交易</h3><label>交易哈希<input id="txHash" placeholder="0x… 真实交易回执哈希" autocomplete="off"></label><button id="lookupTx" class="outline full">查看执行与最终确认 <span>↗</span></button><div id="txResult"></div><details><summary>发起真实项目操作（需要已绑定的钱包）</summary><p>本机演练没有自动上传。这里会调用真实合约，并由你的钱包单独确认交易与Gas费用。</p><form id="chainActionForm"><label>操作<select name="method"><option value="propose">设计：提出修订</option><option value="approve">当前角色：批准提案</option><option value="reject">当前角色：驳回提案</option><option value="publish">建设：发布修订</option><option value="submitEvidence">施工：提交证据</option><option value="inspect">监理：复核证据</option><option value="accept">建设：验收证据</option></select></label><label>提案 / 证据 ID<input name="recordId" inputmode="numeric" placeholder="从真实创建回执中取得"></label><label>当前基础 / 证据版本<input name="revision" inputmode="numeric" value="0"></label><label>图纸或证据原件<input id="chainFile" type="file"></label><label>变更说明<textarea name="description" rows="2" style="padding:10px;border:1px solid white;border-radius:12px;background:#ffffff40">TREE-17 资料修订，需要四方签审。</textarea></label><p class="subtle">固定使用四方签审风险等级2；不自动降低所需批准数量。</p><button class="primary full">预检并请求钱包确认 <span>↗</span></button></form><div id="chainActionResult"></div></details><div class="notice">Monad Testnet · 10143。原件、聊天与个人身份资料不写入公链。真实项目操作与本机演练是两个明确独立的状态。</div>`);
 const context=()=>{const form=$('chainConfig');return {address:form.address.value.trim(),scope:form.scope.value.trim(),encoding:form.elements.namedItem('encoding').value};};
 const sameContext=(form,c)=>form.isConnected&&form.address.value.trim()===c.address&&form.scope.value.trim()===c.scope&&form.elements.namedItem('encoding').value===c.encoding;
 const handoff=$('walletHandoff');
 function updateWalletLink(){
  try{
   handoff.href=Chain.walletPagePath(context());
   handoff.removeAttribute('aria-disabled');
   return true;
  }catch(error){
   handoff.removeAttribute('href');
   handoff.setAttribute('aria-disabled','true');
   $('chainError').textContent=error.message;
   return false;
  }
 }
 updateWalletLink();
 handoff.onclick=event=>{if(!updateWalletLink())event.preventDefault();};
 $('chainConfig').oninput=()=>{state.walletSnapshot=null;$('chainSummary').textContent='工程或编号规则已变更，请重新读取。';for(const id of ['chainSnapshot','chainOriginalResult','chainActionResult','chainError'])$(id).replaceChildren();updateWalletLink();};
 $('chainConfig').onchange=updateWalletLink;
 $('chainConfig').onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{const form=e.target,c=context();state.chain=c;const actor=state.user?.wallet?.address;const snapshot=await Chain.readProject(c.address,c.scope,actor,c.encoding);if(!sameContext(form,c)||actor!==state.user?.wallet?.address)return;state.walletSnapshot=snapshot;$('chainSummary').textContent=`R${snapshot.revision} · 区块 ${snapshot.blockNumber}`;$('chainSnapshot').innerHTML=`<div class="card"><h3>链上角色：${esc(snapshot.role)}</h3><div class="status-row"><span>当前资料</span>${badge(`R${snapshot.revision}`)}</div><div class="status-row"><span>争议冻结</span>${badge(snapshot.disputed?'已冻结':'未冻结',snapshot.disputed?'pending':'ok')}</div><div class="hash-box"><span>同一区块 ${snapshot.blockNumber} · ${short(snapshot.blockHash)}</span><code>${snapshot.contentHash}</code></div>${snapshot.evidence?`<p>最新证据 #${snapshot.latestEvidence} · ${snapshot.evidence.currentEligible?'版本适用':'不适用于当前版本'} · ${snapshot.evidence.accepted?'已有效验收':'尚未有效验收'}</p>`:'<p>当前没有现场证据。</p>'}<a class="chain-link" href="${Chain.NETWORK.explorer}/address/${snapshot.address}" target="_blank" rel="noopener noreferrer">在浏览器独立核对合约 ↗</a></div>`;},$('chainError'));};
 $('verifyChainOriginal').onclick=e=>action(e.currentTarget,async()=>{const file=$('chainVerifyFile').files[0];if(!file||file.size>25*1024*1024)throw Error('请选择不超过25MB的图纸原件。');const form=$('chainConfig'),c=context(),fileInput=$('chainVerifyFile');const hash=await E.digest(new Uint8Array(await file.arrayBuffer()));const snapshot=await Chain.readProject(c.address,c.scope,state.user?.wallet?.address,c.encoding);if(!sameContext(form,c)||fileInput.files[0]!==file)return;const matches=BigInt(snapshot.revision)>0n&&snapshot.contentHash.toLowerCase()===hash.toLowerCase();$('chainOriginalResult').innerHTML=`<p class="notice ${matches?'success-notice':'error-notice'}">${matches?'原件与当前图纸承诺一致。':'原件与当前图纸承诺不一致，不能沿用该版本确认。'} R${snapshot.revision} · 区块 ${snapshot.blockNumber}。此项仅核对图纸内容，不替代现场证据适用性判断。</p><code>${hash}</code>`;},$('chainError'));
 $('lookupTx').onclick=e=>action(e.currentTarget,async()=>{const result=await Chain.receiptStatus($('txHash').value.trim());$('txResult').innerHTML=`<div class="stage-list"><div class="stage verified"><span>1</span><div>查询真实交易<small>${esc(short(result.txHash))}</small></div></div><div class="stage ${result.blockNumber?'verified':''}"><span>2</span><div>${esc(result.state)}<small>${result.blockNumber?`区块 ${result.blockNumber} · gasUsed ${result.gasUsed}`:'RPC尚未返回回执；可能未广播或仍在等待'}</small></div></div><div class="stage ${result.finalized?'verified':''}"><span>3</span><div>${result.finalized?'已达到该RPC的最终确认高度':'最终确认待核验'}<small>${result.finalizedHeight===null?'RPC未返回finalized信息':`Finalized height: ${result.finalizedHeight??'未知'}`}</small></div></div></div><a class="chain-link" href="${Chain.NETWORK.explorer}/tx/${result.txHash}" target="_blank" rel="noopener noreferrer">在区块浏览器查看原始回执 ↗</a>`;},$('chainError'));
 $('chainActionForm').onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{
  if(!state.user?.wallet)throw Error('请先登录并签名绑定钱包，再发起项目操作。');
  const form=$('chainConfig'),c=context(),values=Object.fromEntries(new FormData(e.target)),file=retainedFile('chainFile');
  const userId=state.user.id,boundAddress=state.user.wallet.address;
  const checkIntent=async()=>{
   let user;
   try{({user}=await api('/api/session'));}catch{throw Error('未能核对登录账号与绑定钱包，请恢复连接后重试。');}
   if(user?.id!==userId||user?.wallet?.address?.toLowerCase()!==boundAddress.toLowerCase()||
      state.user?.id!==userId||state.user?.wallet?.address?.toLowerCase()!==boundAddress.toLowerCase()){
    throw Error('当前登录账号或绑定钱包已变更，请刷新工作室后重试。');
   }
   if(!sameContext(form,c))throw Error('当前工程或编号规则已修改，请重新预检。');
  };
  state.chain=c;
  if(file?.size>25*1024*1024)throw Error('原件上限25MB。');
  const result=await Chain.sendProjectAction({...values,expectedAddress:boundAddress,address:c.address,
   scopeName:c.scope,encoding:c.encoding,checkIntent,fileBytes:file?new Uint8Array(await file.arrayBuffer()):null,
   onStatus:message=>{if(sameContext(form,c))$('chainActionResult').textContent=message;}});
  if(!sameContext(form,c)){toast('原操作已确认：'+result.txHash);return;}$('txHash').value=result.txHash;$('chainActionResult').innerHTML=`<p class="notice success-notice">交易执行成功。${result.created.map(x=>`${esc(x.event)} ID：${x.id}`).join('；')} 请继续查询最终确认状态。</p><code>${result.txHash}</code>`;},$('chainError'));};
 $('solanaTab').onclick=()=>openDrawer('solana','CHAIN ADAPTER / DIFFERENT EXECUTION',`<h2>Solana 是另一条实现路径。</h2><p>本项目目前使用Solidity、EVM地址与ethers连接Monad。Solana的账户模型、程序部署、交易指令和签名适配均不同，不能只替换RPC。</p><div class="card"><h3>可以复用</h3><p>人员名片、机构授权业务模型、文件摘要、版本规则、聊天和界面。</p></div><div class="card"><h3>需要独立实现</h3><p>Solana钱包适配、Ed25519控钥证明、Rust/Anchor 程序和工程账户数据。Devnet 观察页可核对网络并读取已最终确认的时隙。</p></div><div class="notice">当前没有Solana部署或交易入口，避免误把EVM合约地址用于Solana网络。</div><div class="action-row"><a href="/wallet/solana.html" target="_blank" rel="noopener" class="outline">查看 Solana Devnet ↗</a><button data-open="chain">返回 Monad 核验</button></div>`);
}
async function showAttachment(id){openDrawer('attachment','FILE / INDEPENDENT CHECK','<h2>核对这份原件。</h2><p>正在读取工作组附件…</p>');const request=drawerRequest;try{const {analysis:a}=await api(`/api/files/${encodeURIComponent(id)}/analyze`);if(request!==drawerRequest||!$('drawer').open)return;const f=state.messages.flatMap(m=>m.attachments||[]).concat(state.attachments).find(x=>x.id===id)||a.file;const picture=/^image\/(png|jpeg|webp|gif)$/.test(f.mime||'');$('drawerBody').innerHTML=`<h2>${esc(f.name||'附件核验')}</h2><p>基础文件分析 · 本地结构解析，不是AI审图或资质鉴定。</p>${picture?`<img src="/api/files/${encodeURIComponent(id)}" class="attachment-preview" alt="${esc(f.name)}">`:''}<div class="status-row"><span>原件完整性</span>${badge(a.integrity==='match'?'服务端摘要匹配':'摘要不匹配',a.integrity==='match'?'ok':'pending')}</div><div class="hash-box"><span>重新读取文件字节计算 SHA-256</span><code>${esc(a.sha256)}</code></div><div class="card"><h3>文件结构</h3><p>类型：${esc(f.mime||a.mime||'未知')}<br>大小：${readable(f.size||a.size||0)}</p>${a.text?`<pre>${esc(a.text)}</pre>`:`<p>${esc(a.notice||'此格式仅做字节摘要与元数据核验；专业内容需人工或专用解析器检查。')}</p>`}</div><a class="outline full" href="/api/files/${encodeURIComponent(id)}?download=1">下载原件，独立核对 <span>↓</span></a><p class="subtle">未发送的附件仅上传者可见。发送到工作组后，所有注册成员都能下载。</p>`;if(a.integrity==='match'&&state.user)addAttachmentActions(a.file,request);}catch(e){if(request!==drawerRequest||!$('drawer').open)return;$('drawerBody').innerHTML=`<h2>暂时无法核对。</h2><p class="inline-error">${esc(e.message)}</p>`;}}
function addAttachmentActions(file,request){
 const options=state.project.modules.map((step,index)=>`<option value="${esc(step.id)}">${index+1} · ${esc(step.name)}</option>`).join('');
 $('drawerBody').insertAdjacentHTML('beforeend',`<details><summary>用于责任接力</summary><form id="attachToStep"><label>目标步骤<select name="step" required><option value="">选择一个步骤</option>${options}</select></label><p>替换该步骤的资料后，本步及后续步骤需要重新确认。此操作保存在当前账号的本机演练中。</p><button class="outline full">将这份原件用于所选步骤</button><p id="attachmentStepError" role="alert" class="inline-error"></p></form></details><button type="button" id="inspectAttachmentOnChain" class="outline full">带原件去链上核对 ↗</button><p id="attachmentChainError" role="alert" class="inline-error"></p>`);
 const userId=state.user.id;
 const isCurrent=()=>request===drawerRequest&&$('drawer').open&&state.user?.id===userId;
 const readOriginalBytes=async()=>{
   const response=await fetch(`/api/files/${encodeURIComponent(file.id)}?download=1`,{headers:currentAccountHeaders()});
   if(!response.ok)throw Error('暂时无法取得已登记的原件，请重新核对附件。');
   return new Uint8Array(await response.arrayBuffer());
 };
 $('attachToStep').onsubmit=event=>{
   event.preventDefault();
   const selected=new FormData(event.currentTarget).get('step');
   action(event.submitter,async()=>{
     const project=state.project;
     const index=project.modules.findIndex(step=>step.id===selected);
     const next=await attachDiscussionFile(project,index,file,await readOriginalBytes());
     if(!isCurrent()||state.project!==project)return;
     if(next!==project){state.project=next;saveProject();renderFlow();}
     showStep(index);
     toast(next===project?'本步骤已关联这份原件，已保留当前确认。':'已关联讨论原件，请按新指纹复核本机接力。');
   },$('attachmentStepError'));
 };
 $('inspectAttachmentOnChain').onclick=event=>action(event.currentTarget,async()=>{
   const bytes=await readOriginalBytes();
   const result=await verifyOriginal({hash:'0x'+file.sha256},bytes);
   if(!result.matches||bytes.byteLength!==file.size)throw Error('取回的原件与讨论中的指纹不一致，请检查文件版本。');
   if(!isCurrent())return;
   const transfer=new DataTransfer();
   transfer.items.add(new File([bytes],file.name,{type:file.mime}));
   showChain();
   const input=$('chainVerifyFile');
   input.files=transfer.files;
   input.focus();
   toast('已带入图纸原件。核对合约与构件后，点击「核对当前链上图纸承诺」。');
 },$('attachmentChainError'));
}
function showAddStep(){openDrawer('add-step','WORKFLOW / NEW RESPONSIBILITY',`<h2>添加一个责任步骤。</h2><p>先明确需要谁确认，再放入对应的资料。</p><form id="addStepForm"><label>步骤名称<input name="name" required maxlength="60" placeholder="例如：养护资料移交"></label><label>演练责任角色<select name="role">${people.map(p=>`<option>${p.role}</option>`).join('')}</select></label><button class="primary full">添加到流程末尾 <span>＋</span></button></form><p id="addError" class="inline-error"></p>`);$('addStepForm').onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{state.project=await addStep(state.project,Object.fromEntries(new FormData(e.target)));saveProject();delete state.drawerDrafts['add-step'];renderFlow();showStep(state.project.modules.length-1);},$('addError'));};}
function open(kind){({trust:showTrust,proof:showProof,chain:showChain,mechanism:showMechanism})[kind]?.();}
bindCommon(document);
$('authToggle').onclick=()=>{state.register=!state.register;$('nameField').hidden=!state.register;$('authForm').elements.namedItem('name').required=state.register;$('authTitle').textContent=state.register?'A place for you.':'Welcome back.';$('authSubtitle').textContent=state.register?'创建账号，加入公开演示工作组。':'登录你的共建工作室。';$('authSubmit').innerHTML=state.register?'创建并进入工作室 <span>↗</span>':'进入工作室 <span>↗</span>';$('authToggle').textContent=state.register?'登录已有账号 ↗':'创建账号 ↗';$('switchLabel').textContent=state.register?'已经有账号？':'第一次来？';$('authForm').password.autocomplete=state.register?'new-password':'current-password';$('authError').textContent='';};
$('authForm').onsubmit=e=>{e.preventDefault();action(e.submitter,async()=>{const data=await api(state.register?'/api/register':'/api/login',Object.fromEntries(new FormData(e.target)));state.user=data.user;$('authForm').password.value='';await enter();},$('authError'));};
$('guestButton').onclick=e=>action(e.currentTarget,enter,$('authError'));
$('profileButton').onclick=showTrust;$('helpButton').onclick=showMechanism;$('glassToggle').onclick=()=>{document.body.classList.toggle('contrast');toast(document.body.classList.contains('contrast')?'已切换高对比阅读。':'已恢复标准阅读。');};
$('drawerClose').onclick=closeDrawer;$('drawer').addEventListener('cancel',e=>{e.preventDefault();closeDrawer();});
$('addStepButton').onclick=showAddStep;$('exportButton').onclick=exportProof;$('demoStart').onclick=()=>{setView('flow');showStep(state.project.modules.findIndex(m=>m.status!=='approved')<0?0:state.project.modules.findIndex(m=>m.status!=='approved'));};
$('attachButton').onclick=()=>{if(requireAccount())$('chatFilePicker').click();};$('emojiButton').onclick=()=>{$('messageInput').value+=' 👍 ';$('messageInput').focus();};
$('chatFilePicker').onchange=e=>action($('attachButton'),async()=>{const files=[...e.target.files];if(state.attachments.length+files.length>6)throw Error('每条消息最多6个附件。');for(const file of files){state.attachments.push(await upload(file));renderComposer();}$('chatScope').textContent='待发附件仅自己可见。发送后，所有注册成员可见。';},$('chatError')).finally(()=>{e.target.value='';});
$('chatForm').onsubmit=e=>{
  e.preventDefault();
  if(!requireAccount())return;
  const input=$('messageInput'), draft=input.value, text=draft.trim();
  if(!text&&!state.attachments.length)return;
  action(e.submitter,async()=>{
    const attachmentIds=state.attachments.map(f=>f.id), replyTo=state.reply;
    const payload={text,attachmentIds,replyTo:replyTo||undefined};
    const key=JSON.stringify(payload);
    if(state.delivery?.key!==key)state.delivery={key,id:crypto.randomUUID()};
    await api('/api/messages',{...payload,clientMessageId:state.delivery.id});
    state.delivery=null;
    if(input.value===draft)input.value='';
    state.attachments=state.attachments.filter(f=>!attachmentIds.includes(f.id));
    if(state.reply===replyTo)state.reply=null;
    renderComposer();
    await loadMessages();
    $('chatScroll').scrollTop=$('chatScroll').scrollHeight;
  },$('chatError'));
};
$('messageInput').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('chatForm').requestSubmit($('chatForm').querySelector('[type=submit]')||$('chatForm').querySelector('.send-button'));}};
$('stepFilePicker').onchange=e=>{const file=e.target.files[0],index=state.activeStep;e.target.value='';if(!file)return;action($('stepUpload'),async()=>{if(file.size>25*1024*1024)throw Error('文件上限25MB。');const bytes=new Uint8Array(await file.arrayBuffer());const uploaded=state.user?await upload(file):null;const project=await replaceFile(state.project,index,{name:file.name,bytes,type:file.type,id:uploaded?.id});await saveOriginal(project.modules[index].files[0].id,file);state.project=project;saveProject();renderFlow();showStep(index);toast('新原件已保存。此步骤及后续旧确认已失效。');},$('stepError'));};
$('verifyFilePicker').onchange=e=>{const file=e.target.files[0],target=state.verifyTarget;e.target.value='';if(!file||!target)return;action(null,async()=>{if(file.size>25*1024*1024)throw Error('核验文件上限25MB。');const result=await verifyOriginal(target,new Uint8Array(await file.arrayBuffer()));const box=document.createElement('div');box.className=`notice ${result.matches?'success-notice':'error-notice'}`;box.textContent=result.matches?'原件指纹相同，字节内容匹配。':'原件指纹不同，不能当作同一份已确认资料。';$('stepFiles')?.after(box);toast(result.matches?'原件核对通过。':'原件不一致，已提示停止沿用旧确认。',!result.matches);});};
if(window.ethereum?.on){const changed=()=>{state.walletSnapshot=null;$('chainSummary').textContent='钱包或网络已变更，请重新核对链上角色。';};window.ethereum.on('accountsChanged',changed);window.ethereum.on('chainChanged',changed);}
window.addEventListener('beforeunload',e=>{if(state.busy||$('messageInput').value.trim()||state.attachments.length){e.preventDefault();e.returnValue='';}});
try {
  const session = await api('/api/session');
  state.user = session.user;
  if (state.user || new URLSearchParams(location.search).get('view') === 'journal') await enter();
} catch {
  $('authError').textContent = '暂时无法连接工作室。可点「先体验工作室」进入访客演练，或刷新后重试登录。';
}
