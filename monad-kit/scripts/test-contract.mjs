import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createEVM,hash,scopeKey} from './evm.mjs';
const e = await createEVM(); const [designer,owner,supervisor,contractor,stranger]=e.signers;
const c=e.contract; const outcomes=[]; const receipts=[];
async function tx(p){const receipt=await(await p).wait(); receipts.push({hash:receipt.hash,block:receipt.blockNumber,gas:receipt.gasUsed.toString()});return receipt;}
async function check(name,fn){await fn();outcomes.push({name,passed:true});console.log('PASS '+name);}
// staticCall still executes real deployed bytecode; check the exact custom error selector.
async function rejects(fn,error){let caught;try{await fn();}catch(err){caught=err;}assert.ok(caught,'Expected rejection '+error);const data=caught.data||caught.info?.error?.data?.result;assert.ok(data,'Expected custom error data');assert.equal(data.slice(0,10),c.interface.getError(error).selector);}
async function propose(scope,risk=0){await tx(c.propose(scope,Number((await c.components(scope)).revision),hash('drawing-'+Date.now()),hash('difference'),risk));return Number(await c.changeCount());}
async function approveAll(id,risk){for(const [bit,actor] of [[1,designer],[2,owner],[4,supervisor],[8,contractor]])if((Number(await c.requiredRoles(risk))&bit)!==0)await tx(c.connect(actor).approve(id));}
const s=scopeKey('RAIN-01');let a,b,ev;
try {
await check('Unknown caller cannot propose',()=>rejects(()=>c.connect(stranger).propose.staticCall(s,0,hash('x'),hash('d'),0),'Forbidden'));
await check('Zero commitment is rejected',()=>rejects(()=>c.propose.staticCall(s,0,e.zero,hash('d'),0),'InvalidInput'));
await check('Risk policy requires the appropriate organizations',async()=>{assert.equal(await c.requiredRoles(0),3n);assert.equal(await c.requiredRoles(1),7n);assert.equal(await c.requiredRoles(2),15n);await rejects(()=>c.requiredRoles(4),'InvalidInput');});
a=await propose(s,1);b=await propose(s,1);
await check('Missing signatures prevent publication',()=>rejects(()=>c.connect(owner).publish.staticCall(a),'MissingApproval'));
await tx(c.approve(a));
await check('Repeated signature cannot inflate approval',()=>rejects(()=>c.approve.staticCall(a),'DuplicateApproval'));
await check('Contractor cannot sign a technical-only proposal',()=>rejects(()=>c.connect(contractor).approve.staticCall(a),'Forbidden'));
await tx(c.connect(owner).approve(a));await tx(c.connect(supervisor).approve(a));
await check('Fully signed proposal advances the component revision',async()=>{const r=await tx(c.connect(owner).publish(a));assert.equal((await c.components(s)).revision,1n);assert.ok(r.logs.some(l=>{try{return c.interface.parseLog(l)?.name==='Published';}catch{return false;}}));});
await check('Competing proposal on old parent is rejected',()=>rejects(()=>c.connect(owner).publish.staticCall(b),'StaleRevision'));
await check('Old revision cannot be submitted as current work',()=>rejects(()=>c.connect(contractor).submitEvidence.staticCall(s,0,hash('photo')),'StaleRevision'));
await tx(c.connect(contractor).submitEvidence(s,1,hash('photo-v1')));ev=Number(await c.evidenceCount());
await check('Owner cannot accept work before supervisor inspection',()=>rejects(()=>c.connect(owner).accept.staticCall(ev),'WrongState'));
await check('Contractor cannot verify their own evidence',()=>rejects(()=>c.connect(contractor).inspect.staticCall(ev),'Forbidden'));
await tx(c.connect(supervisor).inspect(ev));await tx(c.connect(owner).accept(ev));
await check('Dispute freezes previously inspected work',async()=>{await tx(c.connect(supervisor).raiseDispute(s,hash('inconsistent species')));await rejects(()=>c.connect(owner).accept.staticCall(ev),'Frozen');});
await check('One organization cannot clear dispute alone',async()=>{await tx(c.connect(owner).resolveDispute(s));assert.equal(await c.disputed(s),true);await rejects(()=>c.connect(owner).resolveDispute.staticCall(s),'DuplicateApproval');});
await check('Two-party resolution revokes inspection and requires new review',async()=>{await tx(c.connect(supervisor).resolveDispute(s));assert.equal(await c.disputed(s),false);assert.equal((await c.evidence(ev)).inspected,false);await rejects(()=>c.connect(owner).accept.staticCall(ev),'WrongState');});
const next=await propose(s,1);await approveAll(next,1);await tx(c.connect(owner).publish(next));
await check('Publishing new drawing invalidates old inspection eligibility',()=>rejects(()=>c.connect(supervisor).inspect.staticCall(ev),'StaleRevision'));
await tx(c.connect(contractor).submitEvidence(s,2,hash('new-photo-1')));const oldLatest=Number(await c.evidenceCount());
await tx(c.connect(contractor).submitEvidence(s,2,hash('new-photo-2')));
await check('Superseded evidence cannot be approved',()=>rejects(()=>c.connect(supervisor).inspect.staticCall(oldLatest),'NotLatestEvidence'));
const tree=scopeKey('TREE-17');const treeId=await propose(tree,2);await approveAll(treeId,2);await tx(c.connect(owner).publish(treeId));
await check('Landscape substitution executes four-party review',async()=>assert.equal((await c.components(tree)).revision,1n));
const rejectId=await propose(tree,2);await tx(c.connect(supervisor).reject(rejectId));
await check('Rejected proposal cannot return to approval',()=>rejects(()=>c.approve.staticCall(rejectId),'WrongState'));
await check('Policy-mask invariant across all supported risk values',async()=>{for(let risk=0;risk<4;risk++){const mask=Number(await c.requiredRoles(risk));assert.equal(mask&3,3);if(risk&2)assert.equal(mask,15);}});
const report={date:new Date().toISOString(),compiler:e.compiler,evm:'Hardhat EDR Ethereum Osaka, chainId 31337 (not Monad gas model)',contract:await c.getAddress(),tests:outcomes,transactions:receipts,limits:['No production security audit','No formal verification or fuzzing campaign','Physical data truth is not verified','No wallet or public-testnet deployment in these tests']};
await fs.mkdir(new URL('../validation/',import.meta.url),{recursive:true});await fs.writeFile(new URL('../validation/contract-test-results.json',import.meta.url),JSON.stringify(report,null,2));
console.log(`${outcomes.length} checks passed; ${receipts.length} real local EVM transactions.`);
} finally {await e.chain.disconnect();}

