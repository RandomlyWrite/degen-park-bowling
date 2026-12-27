(() => {
  'use strict';

  let ethersPromise;

  function loadEthers() {
    if (!ethersPromise) ethersPromise = import('https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm').then((module) => module);
    return ethersPromise;
  }

  function meta(name) {
    return document.querySelector(`meta[name="${name}"]`)?.content?.trim() || '';
  }

  function configFromMeta() {
    const address = meta('pot-contract-address');
    const chainId = meta('pot-chain-id');
    const rpcUrl = meta('pot-rpc-url');
    return { address, chainId: chainId ? BigInt(chainId) : null, rpcUrl };
  }

  function isConfigured() {
    return Boolean(configFromMeta().address);
  }

  async function connectWallet() {
    const { address: contractAddress, chainId: expectedChainId, rpcUrl } = configFromMeta();
    const ethers = await loadEthers();
    if (!window.ethereum) throw new Error('injected_provider_unavailable');
    const provider = new ethers.BrowserProvider(window.ethereum);
    await provider.send('eth_requestAccounts', []);
    const signer = await provider.getSigner();
    const network = await provider.getNetwork();
    if (expectedChainId && network.chainId !== expectedChainId) {
      const error = new Error('wrong_network');
      error.expectedChainId = expectedChainId;
      error.actualChainId = network.chainId;
      throw error;
    }
    const address = await signer.getAddress();
    const contract = contractAddress ? new ethers.Contract(contractAddress, window.DEGEN_POT_ABI || [], signer) : null;
    return { ethers, provider, signer, contract, address, chainId: network.chainId, rpcUrl };
  }

  async function createReadClient(abi = window.DEGEN_POT_ABI || []) {
    const { address, rpcUrl } = configFromMeta();
    if (!address) throw new Error('pot_contract_not_configured');
    const ethers = await loadEthers();
    const provider = rpcUrl ? new ethers.JsonRpcProvider(rpcUrl) : window.ethereum ? new ethers.BrowserProvider(window.ethereum) : null;
    if (!provider) throw new Error('read_provider_unavailable');
    return { ethers, provider, contract: new ethers.Contract(address, abi, provider) };
  }

  async function donateNative(amount, abi = window.DEGEN_POT_ABI || []) {
    const client = await connectWallet();
    if (!client.contract) throw new Error('pot_contract_not_configured');
    const value = client.ethers.parseEther(String(amount));
    const tx = await client.contract.donate({ value });
    const receipt = await tx.wait();
    return { hash: receipt.hash || tx.hash, receipt, address: client.address };
  }

  async function claimReward(rewardId, merkleProof = [], abi = window.DEGEN_POT_ABI || []) {
    const client = await connectWallet();
    if (!client.contract) throw new Error('pot_contract_not_configured');
    const tx = await client.contract.claimReward(rewardId, merkleProof);
    const receipt = await tx.wait();
    return { hash: receipt.hash || tx.hash, receipt, address: client.address };
  }

  async function readPot(method = 'potBalance', args = [], abi = window.DEGEN_POT_ABI || []) {
    const client = await createReadClient(abi);
    return client.contract[method](...args);
  }

  window.DegenPotChain = { loadEthers, configFromMeta, isConfigured, connectWallet, createReadClient, donateNative, claimReward, readPot };
})();
