import {JsonRpcProvider, getAddress} from 'ethers';
export async function testnetProvider() {
  const provider = new JsonRpcProvider(process.env.MONAD_RPC_URL || 'https://testnet-rpc.monad.xyz');
  try {
    const network = await provider.getNetwork();
    if (network.chainId !== 10143n) throw Error(`Refusing chain ${network.chainId}; expected Monad Testnet 10143`);
    return provider;
  } catch(error) { provider.destroy(); throw error; }
}
export function actors() {
  const names = ['DESIGNER_ADDRESS','OWNER_ADDRESS','SUPERVISOR_ADDRESS','CONTRACTOR_ADDRESS'];
  const addresses = names.map(name => {
    if (!process.env[name]) throw Error(`Missing ${name} in .env`);
    const value = getAddress(process.env[name]);
    if (/^0x0{40}$/i.test(value)) throw Error(`Zero address: ${name}`);
    return value;
  });
  if (new Set(addresses.map(v=>v.toLowerCase())).size !== 4) throw Error('Four roles require four distinct addresses');
  return addresses;
}
