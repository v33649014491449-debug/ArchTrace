import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../workflow-engine.cjs';
import {createRehearsal,replaceFile,approveStep,verifyOriginal,attachDiscussionFile,discussionFileId} from '../workflow.js';

test('one byte of a replaced drawing invalidates its confirmation and every downstream handoff',async()=>{
  let project=await createRehearsal();
  for(let i=0;i<4;i++) if(project.modules[i].status!=='approved') project=await approveStep(project,i,project.modules[i].requiredRoles[0]);
  assert.equal(project.modules.filter(m=>m.status==='approved').length,4);
  const historical=project.modules[0].files[0].hash;
  const bytes=new TextEncoder().encode('a');
  project=await replaceFile(project,0,{name:'changed.txt',bytes,type:'text/plain'});
  assert.equal(project.modules[0].files[0].hash,'0xca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  assert.notEqual(project.modules[0].files[0].hash,historical);
  assert.equal(project.modules.filter(m=>m.approvals.length).length,0);
  await assert.rejects(()=>approveStep(project,1,'监理单位'),/前一个模块/);
  assert.equal((await verifyOriginal(project.modules[0].files[0],new TextEncoder().encode('b'))).matches,false);
  assert.equal((await globalThis.ArchTraceV4.verifyExport(project)).ok,true);
});

test('a shared original can be used in two steps, a retry keeps approvals, and a one-byte mismatch stops adoption',async()=>{
  const file={id:'12345678-1234-4123-8123-123456789abc',name:'说明.txt',size:3,mime:'text/plain',sha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'};
  const original=new TextEncoder().encode('abc');
  const modified=new TextEncoder().encode('abd');
  let project=await createRehearsal();
  project=await attachDiscussionFile(project,0,file,original);
  assert.equal(discussionFileId(project.modules[0].files[0]),file.id);
  project=await approveStep(project,0,'设计单位');
  project=await attachDiscussionFile(project,1,file,original);
  assert.equal(discussionFileId(project.modules[1].files[0]),file.id);
  project=await approveStep(project,1,'监理单位');
  assert.equal(await attachDiscussionFile(project,0,file,original),project);
  await assert.rejects(()=>attachDiscussionFile(project,0,file,modified),/原件.*不一致/);
  assert.equal(project.modules[1].status,'approved');
  const revised={...file,id:'23456789-2345-4234-8234-23456789abcd',sha256:'a52d159f262b2c6ddb724a61840befc36eb30c88877a4030b65cbe86298449c9'};
  project=await attachDiscussionFile(project,0,revised,modified);
  assert.equal(project.modules[0].files[0].hash,'0x'+revised.sha256);
  assert.equal(project.modules[1].approvals.length,0);
  await assert.rejects(()=>approveStep(project,1,'监理单位'),/前一个模块/);
  assert.equal((await globalThis.ArchTraceV4.verifyExport(project)).ok,true);
});
