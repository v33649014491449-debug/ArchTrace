// Rehearsal only. Real authorization is always read from the deployed contract.
const engine=()=>globalThis.ArchTraceV4;
const copy=value=>structuredClone(value);
export const people=[
 {name:'林 · 设计负责人',role:'设计单位',initial:'林',tone:'lavender'},
 {name:'许 · 专业监理',role:'监理单位',initial:'许',tone:'mint'},
 {name:'周 · 现场负责人',role:'施工单位',initial:'周',tone:'peach'},
 {name:'陈 · 建设负责人',role:'建设单位',initial:'陈',tone:''}
];
export async function createRehearsal(){
 const e=engine(),project=e.createProject('custom','河畔公园 · TREE-17');
 const names=['提交设计修订','复核同一版本','提交现场证据','建设确认接收'];
 const descriptions=['设计人员确认图纸原件、变更内容与适用对象。','监理核对上一步已确认的同一资料版本。','施工人员提交与当前依据对应的照片或记录。','建设方核对资料链和签审范围后确认接收。'];
 for(let i=0;i<4;i++){
   await e.insertModule(project,{name:names[i],description:descriptions[i],requiredRoles:[people[i].role],requiredFiles:1},i,'演练初始化');
   const text=`ArchTrace fictional sample\nTREE-17 / R1\nStep ${i+1}: ${names[i]}\nNot a real construction document.\n`;
   await e.addFile(project,i,{name:`TREE-17-R1-step${i+1}.txt`,size:new TextEncoder().encode(text).length,type:'text/plain',hash:await e.digest(text)},'演练初始化');
 }
 await e.approve(project,0,'设计单位');
 return project;
}
async function fileDigest(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength>25*1024*1024)throw Error('请选择不超过25MB的文件。');
 return engine().digest(bytes);
}
async function replaceStepOriginal(project,index,file){
 const next=copy(project),e=engine();
 for(const previous of [...next.modules[index].files]) await e.removeFile(next,index,previous.id,'本地演练');
 await e.addFile(next,index,file,'本地演练');
 return next;
}
export async function replaceFile(project,index,{name,bytes,type='',id}){
 const hash=await fileDigest(bytes);
 return replaceStepOriginal(project,index,{name,size:bytes.byteLength,type,hash,id});
}
// A workflow file ID is unique project-wide, even when two steps cite the same discussion original.
export function discussionFileId(file){
 return file.id.startsWith('chat:') ? file.id.split(':')[1] : file.id;
}
export async function attachDiscussionFile(project,index,file,bytes){
 const hash=await fileDigest(bytes);
 if(hash!=='0x'+file.sha256||bytes.byteLength!==file.size)throw Error('原件字节与讨论中保存的摘要或大小不一致，已停止关联。');
 const step=project.modules[index];
 if(!step)throw Error('这个步骤已被移除，请重新选择。');
 const previous=step.files[0];
 if(step.files.length===1&&discussionFileId(previous)===file.id&&previous.hash===hash)return project;
 return replaceStepOriginal(project,index,{id:`chat:${file.id}:${step.id}`,name:file.name,size:file.size,type:file.mime,hash});
}
export async function approveStep(project,index,role){const next=copy(project);await engine().approve(next,index,role);return next;}
export async function verifyOriginal(file,bytes){const actual=await engine().digest(bytes);return {matches:actual===file.hash,expected:file.hash,actual};}
export async function moveStep(project,from,to){const next=copy(project);await engine().moveModule(next,from,to,'本地演练');return next;}
export async function addStep(project,{name,role}){const next=copy(project);await engine().insertModule(next,{name,description:'自定义责任范围，确认绑定该步骤与前序资料指纹。',requiredRoles:[role],requiredFiles:1},next.modules.length,'本地演练');return next;}
export async function rejectStep(project,index,role,reason){const next=copy(project);await engine().reject(next,index,role,reason);return next;}
