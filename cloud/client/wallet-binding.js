export async function checkWalletBinding(provider,expectedAddress,signerAddress){
 const accounts=await provider.request({method:'eth_accounts'});
 const chain=await provider.request({method:'eth_chainId'});
 if(!/^0x[0-9a-f]{40}$/i.test(expectedAddress||'')||signerAddress?.toLowerCase()!==expectedAddress.toLowerCase()||accounts[0]?.toLowerCase()!==expectedAddress.toLowerCase())throw Error('钱包与账号绑定不一致，已停止发送，请重新核对。');
 if(BigInt(chain)!==10143n)throw Error('钱包网络已经变化，已停止发送，请重新核对。');
}
