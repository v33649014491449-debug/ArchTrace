import {BrowserProvider,Contract,JsonRpcProvider,isAddress,id,sha256,toUtf8Bytes} from './vendor/ethers.js';
import {checkWalletBinding} from './wallet-binding.js';
export const NETWORK={chainId:10143,hex:'0x279f',name:'Monad Testnet',rpc:'https://testnet-rpc.monad.xyz',explorer:'https://testnet.monadscan.com'};
const roleNames={1:'设计单位',2:'建设单位',4:'监理单位',8:'施工单位'};
let abiPromise;
const abi=()=>abiPromise??=fetch('/abi.json').then(r=>{if(!r.ok)throw Error('合约接口未加载');return r.json();});
export async function wallet(){
 if(!window.ethereum)throw Error('请在安装兼容 EIP-1193 钱包的浏览器打开。手机可使用钱包内置浏览器。');
 const accounts=await window.ethereum.request({method:'eth_requestAccounts'});
 const chain=await window.ethereum.request({method:'eth_chainId'});
 if(BigInt(chain)!==10143n)throw Error('请先切换 Monad Testnet（10143），再继续。');
 if(!isAddress(accounts[0]))throw Error('钱包未提供有效账户，请重新连接。');
 const provider=new BrowserProvider(window.ethereum,NETWORK.chainId);
 try {
  const signer=await provider.getSigner(accounts[0]);
  await checkWalletBinding(window.ethereum,accounts[0],await signer.getAddress());
  return {address:accounts[0],provider,signer};
 } catch(error) {provider.destroy();throw error;}
}
export async function switchNetwork(){
 if(!window.ethereum)throw Error('未检测到浏览器钱包。');
 const actual=async()=>BigInt(await window.ethereum.request({method:'eth_chainId'}));
 if(await actual()===BigInt(NETWORK.chainId))return;
 const switchToMonad=()=>window.ethereum.request({method:'wallet_switchEthereumChain',params:[{chainId:NETWORK.hex}]});
 try{await switchToMonad();}
 catch(e){
  if(e.code!==4902)throw e;
  await window.ethereum.request({method:'wallet_addEthereumChain',params:[{chainId:NETWORK.hex,chainName:NETWORK.name,nativeCurrency:{name:'MON',symbol:'MON',decimals:18},rpcUrls:[NETWORK.rpc],blockExplorerUrls:[NETWORK.explorer]}]});
  if(await actual()!==BigInt(NETWORK.chainId))await switchToMonad();
 }
 if(await actual()!==BigInt(NETWORK.chainId))throw Error('钱包仍在其他网络，请在钱包内切换后重试。');
}
export async function proveWallet(api){
 const w=await wallet();
 const {message}=await api('/api/wallet/challenge',{address:w.address,chainId:NETWORK.chainId});
 const signature=await w.signer.signMessage(message);
 // Recheck before sending proof: account/network may have changed during the prompt.
 const current=await window.ethereum.request({method:'eth_accounts'});
 if(current[0]?.toLowerCase()!==w.address.toLowerCase()||BigInt(await window.ethereum.request({method:'eth_chainId'}))!==10143n)throw Error('钱包账户或网络已切换，请重新发起绑定。');
 return api('/api/wallet/verify',{message,signature});
}
function validContract(address){if(!isAddress(address))throw Error('请填写真实部署的合约地址。');return address;}
export function walletPagePath({address,scope,encoding='studio'}) {
 const name = scope.trim();
 if (name.length > 80 || /[\u0000-\u001f\u007f]/u.test(scope)) throw Error('请填写不超过 80 个字符的单行工程对象编号。');
 componentKey(name,encoding);
 const query = new URLSearchParams({network:String(NETWORK.chainId),scope:name,encoding});
 const contract = address.trim();
 if (contract) {
  if (!/^0x[0-9a-f]{40}$/i.test(contract)) throw Error('请填写 0x 开头的完整合约地址。');
  query.set('contract',validContract(contract));
 }
 return '/wallet/?' + query;
}
export function componentKey(scopeName, encoding = 'studio') {
 const name = scopeName.trim();
 if (!name) throw Error('请填写工程对象编号。');
 if (encoding === 'studio') return id(name);
 if (encoding === 'wallet') return sha256(toUtf8Bytes('ArchTrace/DEMO-PARK-001/' + name));
 throw Error('请选择已知的构件编号规则。');
}
export async function readProject(address,scopeName,actor,encoding = 'studio'){
 validContract(address);
 const rpc=new JsonRpcProvider(NETWORK.rpc);
 try{
  if((await rpc.getNetwork()).chainId!==10143n)throw Error('RPC网络不符。');
  const block=await rpc.getBlock('latest');if(!block)throw Error('无法读取区块。');
  if(await rpc.getCode(address,block.number)==='0x')throw Error('此地址在Monad测试网没有合约代码。');
  const contract=new Contract(address,await abi(),rpc),scope=componentKey(scopeName,encoding),options={blockTag:block.number};
  const [c,disputed,latestEvidence,role]=await Promise.all([contract.components(scope,options),contract.disputed(scope,options),contract.latestEvidence(scope,options),actor?contract.role(actor,options):0]);
  const evidence=latestEvidence>0n?await contract.evidence(latestEvidence,options):null;
  const stable=await rpc.getBlock(block.number);if(stable?.hash!==block.hash)throw Error('读取期间区块已变化，请重试。');
  const eligible=!!evidence&&evidence.scope===scope&&evidence.revision===c.revision&&!disputed;
  return {address,scope:scopeName,blockNumber:block.number,blockHash:block.hash,revision:c.revision.toString(),contentHash:c.contentHash,disputed,latestEvidence:latestEvidence.toString(),role:roleNames[Number(role)]||'未获链上角色',evidence: evidence?{revision:evidence.revision.toString(),hash:evidence.evidenceHash,currentEligible:eligible,inspected:evidence.inspected,accepted:eligible&&evidence.inspected&&evidence.accepted}:null};
 }finally{rpc.destroy();}
}
export async function receiptStatus(txHash){
 if(!/^0x[0-9a-f]{64}$/i.test(txHash))throw Error('请输入64位十六进制交易哈希。');
 const rpc=new JsonRpcProvider(NETWORK.rpc);
 try{
  if((await rpc.getNetwork()).chainId!==10143n)throw Error('RPC网络不符。');
  const receipt=await rpc.getTransactionReceipt(txHash);
  if(!receipt)return {state:'未获得回执',txHash,finalized:false};
  const block=await rpc.getBlock(receipt.blockNumber);
  if(block?.hash!==receipt.blockHash)throw Error('回执区块不在当前规范链，不能确认。');
  let finalizedBlock=null,safeBlock=null;
  try{[finalizedBlock,safeBlock]=await Promise.all([rpc.getBlock('finalized'),rpc.getBlock('safe')]);}catch{}
  return {txHash,success:receipt.status===1,state:receipt.status===1?'执行成功':'执行失败',blockNumber:receipt.blockNumber,blockHash:receipt.blockHash,gasUsed:receipt.gasUsed.toString(),to:receipt.to,finalized:!!finalizedBlock&&receipt.blockNumber<=finalizedBlock.number,finalizedHeight:finalizedBlock?.number??null,safeHeight:safeBlock?.number??null,finalitySource:'当前公共RPC的finalized标签；不是自建验证节点证明'};
 }finally{rpc.destroy();}
}
export async function sendProjectAction({address,expectedAddress,scopeName,encoding = 'studio',method,recordId,revision,fileBytes,description='',risk=2,onStatus=()=>{},checkIntent=()=>{}}){
 validContract(address);
 const scope=componentKey(scopeName,encoding);
 await checkIntent();
 const w=await wallet(),contract=new Contract(address,await abi(),w.signer);
 const checkBinding=async()=>checkWalletBinding(window.ethereum,expectedAddress,await w.signer.getAddress());
 await checkBinding();
 if(await w.provider.getCode(address)==='0x')throw Error('合约地址没有代码。');
 const validNumber=(raw,minimum=0n)=>{if(!/^\d+$/.test(String(raw)))throw Error('请输入有效的非负整数。');const n=BigInt(raw);if(n<minimum)throw Error('记录ID须大于零。');return n;};
 let args;
 if(method==='propose'||method==='submitEvidence'){
  if(!(fileBytes instanceof Uint8Array)||fileBytes.length>25*1024*1024)throw Error('请先选择不超过25MB的原件。');
  const hash=sha256(fileBytes),rev=validNumber(revision);
  args=method==='propose'?[scope,rev,hash,sha256(toUtf8Bytes(description)),Number(risk)]:[scope,rev,hash];
 }else if(['approve','reject','publish'].includes(method)){
  const n=validNumber(recordId,1n),c=await contract.changes(n);
  if(c.status===0n||c.scope!==scope)throw Error('提案不存在或不属于当前构件。');args=[n];
 }else if(['inspect','accept'].includes(method)){
  const n=validNumber(recordId,1n),e=await contract.evidence(n);
  if(e.revision===0n||e.scope!==scope)throw Error('证据不存在或不属于当前构件。');args=[n];
 }else throw Error('不支持的操作。');
 await contract[method].staticCall(...args);
 await checkBinding();
 await checkIntent();
 onStatus('合约预检通过，请在钱包核对签名交易。');
 const tx=await contract[method](...args,{from:expectedAddress,chainId:NETWORK.chainId});onStatus(`已广播：${tx.hash}`);
 const receipt=await tx.wait(1);if(!receipt||receipt.status!==1)throw Error('交易执行失败。');
 const created=[];for(const log of receipt.logs){try{const parsed=contract.interface.parseLog(log);if(parsed&&['Proposed','Submitted'].includes(parsed.name))created.push({event:parsed.name,id:parsed.args.id.toString()});}catch{}}
 return {txHash:receipt.hash,blockNumber:receipt.blockNumber,created};
}
