import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkWalletBinding} from '../wallet-binding.js';
test('sending uses the bound signer and rejects an account or network changed during preparation',async()=>{
 const bound='0x1111111111111111111111111111111111111111',other='0x2222222222222222222222222222222222222222';
 let account=bound,chain='0x279f';
 const provider={request:async({method})=>method==='eth_accounts'?[account]:chain};
 await checkWalletBinding(provider,bound,bound);
 account=other;await assert.rejects(()=>checkWalletBinding(provider,bound,bound),/绑定/);
 account=bound;await assert.rejects(()=>checkWalletBinding(provider,bound,other),/绑定/);
 chain='0x1';await assert.rejects(()=>checkWalletBinding(provider,bound,bound),/网络/);
});
