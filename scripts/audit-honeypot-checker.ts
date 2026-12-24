// scripts/audit-honeypot-checker.ts
//
// Read-only on-chain audit of the deployed ETH HoneypotChecker contract.
// Reports bytecode presence + hash, contract-creator address (via Etherscan
// API), nonce/balance for the deploy wallet, and chainRegistry literal match.
//
// Usage: node scripts/audit-honeypot-checker.ts
//
// No private key needed — read-only.

import { initConfig } from '../src/config/loadEnv.ts';
// Phase 25 plan 25-16 (CLEAN-04, D-03, D-11) and Phase 27 plan 27-19 (D-08, AC-30): runCli() calls the
// config init first (src/config/loadEnv.ts initConfig), which loads .env once, before anything reads a
// setting; every module imported here is inert when it loads. It honors a LOG_LEVEL set only in .env, as
// the old first import of dotenv's config entry did (the logger loads later, through the chain registry).
// Under Vitest the file is skipped (the loader's VITEST gate; the old import here was unguarded, and only
// test processes see the difference).
import { ethers } from 'ethers';
import { readEnvText, resolveEthRpcUrl } from '../src/config/envNumber.ts';
import { mayBeMissing } from '../src/infra/guardReads.ts';

const CHECKER_ADDR = '0x8243dBeA5caD296B9e72a6ed557D7E0fEBee13eD';
const ETHERSCAN_V2 = 'https://api.etherscan.io/v2/api?chainid=1';

/** One row of Etherscan's txlist result. Etherscan sends every field as a string; `to` is '' for a contract creation. */
interface EtherscanTx {
    hash: string;
    from: string;
    to: string | null;
    blockNumber: string;
    timeStamp: string;
    functionName?: string;
    methodId?: string;
    isError: string;
    gasUsed: string;
}

/** Etherscan's txlist reply: `result` is the row list when status is '1', and an error text otherwise. */
interface EtherscanTxList {
    status: string;
    message: string;
    result: EtherscanTx[] | string;
}

async function main() {
    // ETH_RPC_URL, or its alias ALCHEMY_URL, through the one resolver (AC-28, OD-63; T-27-34).
    const rpcUrl = resolveEthRpcUrl();
    const apiKey = process.env.ETHERSCAN_API_KEY;

    if (!rpcUrl) {
        console.error('ETH_RPC_URL (or its alias ALCHEMY_URL) not set');
        process.exit(1);
    }

    const provider = new ethers.JsonRpcProvider(rpcUrl);

    console.log('=== HoneypotChecker on-chain audit ===');
    console.log(`Address: ${CHECKER_ADDR}`);
    console.log('');

    // ----- 1. Bytecode check -----
    const code = await provider.getCode(CHECKER_ADDR);
    const codeLen = (code.length - 2) / 2;
    const codeHash = ethers.keccak256(code);
    console.log('--- Bytecode ---');
    console.log(`Length:    ${codeLen} bytes`);
    console.log(`Hash:      ${codeHash}`);
    console.log(`Present:   ${code !== '0x' ? 'YES (contract exists)' : 'NO — empty bytecode (anomaly!)'}`);
    console.log('');

    // ----- 2. Contract activity (via Etherscan API) -----
    if (apiKey) {
        console.log('--- Transaction activity (Etherscan API) ---');
        try {
            const txUrl = `${ETHERSCAN_V2}&module=account&action=txlist&address=${CHECKER_ADDR}&startblock=0&endblock=99999999&sort=asc&apikey=${apiKey}`;
            const resp = await fetch(txUrl);
            const data = (await resp.json()) as EtherscanTxList;
            if (data.status === '1' && Array.isArray(data.result)) {
                const txs = data.result;
                console.log(`Total normal transactions: ${txs.length}`);
                console.log(`Expected: 1 (the deploy tx). Anything beyond 1 deserves a look.`);
                console.log('');
                for (const [i, tx] of txs.entries()) {
                    console.log(`  Tx ${i + 1}:`);
                    console.log(`    Hash:    ${tx.hash}`);
                    console.log(`    From:    ${tx.from}`);
                    console.log(`    To:      ${tx.to || '(contract creation)'}`);
                    console.log(`    Block:   ${tx.blockNumber} (${new Date(Number(tx.timeStamp) * 1000).toISOString()})`);
                    console.log(`    Method:  ${tx.functionName || tx.methodId || '(none)'}`);
                    console.log(`    Status:  ${tx.isError === '1' ? 'FAILED' : 'success'}`);
                    console.log(`    Gas:     ${tx.gasUsed} used`);
                    console.log('');
                }

                // Find the deploy tx (contract creation) and report creator
                const deployTx = txs.find((t) => t.to === '' || t.to === null);
                if (deployTx) {
                    console.log(`Contract Creator (deploy wallet): ${deployTx.from}`);
                    console.log('');

                    // ----- 3. Deploy wallet activity -----
                    console.log('--- Deploy wallet activity ---');
                    const walletUrl = `${ETHERSCAN_V2}&module=account&action=txlist&address=${deployTx.from}&startblock=0&endblock=99999999&sort=desc&apikey=${apiKey}`;
                    const wresp = await fetch(walletUrl);
                    const wdata = (await wresp.json()) as EtherscanTxList;
                    if (wdata.status === '1' && Array.isArray(wdata.result)) {
                        console.log(`Total outgoing transactions: ${wdata.result.length}`);
                        console.log(`Most recent transactions (last 5):`);
                        for (const tx of wdata.result.slice(0, 5)) {
                            console.log(
                                `  ${new Date(Number(tx.timeStamp) * 1000).toISOString()} -> ${tx.to || '(contract creation)'} (${tx.isError === '1' ? 'FAILED' : 'ok'})  tx: ${tx.hash}`,
                            );
                        }
                    } else {
                        console.log(`(Etherscan returned: ${wdata.message || 'unknown'})`);
                    }

                    const balance = await provider.getBalance(deployTx.from);
                    const nonce = await provider.getTransactionCount(deployTx.from);
                    console.log('');
                    console.log(`Wallet balance: ${ethers.formatEther(balance)} ETH`);
                    console.log(`Wallet nonce:   ${nonce} (= number of txs sent)`);
                }
            } else {
                console.log(`Etherscan API responded: status=${data.status} message=${data.message}`);
            }
        } catch (e: unknown) {
            console.log(`Etherscan API call failed: ${(e as Error).message}`);
        }
    } else {
        console.log('--- Transaction activity ---');
        console.log('ETHERSCAN_API_KEY not set — skipping. Check on Etherscan UI instead.');
    }
    console.log('');

    // ----- 4. chainRegistry literal cross-check -----
    console.log('--- chainRegistry literal match ---');
    try {
        const { buildChainRegistry } = await import('../src/chain/index.ts');
        // Plan 27-18 (D-15): the registry logs a misconfigured chain; the logger is initialized as it loads, at
        // the level it read from LOG_LEVEL then.
        const { initLogger, logger } = await import('../src/infra/logger.ts');
        initLogger({ level: readEnvText('LOG_LEVEL') });
        // Plan 27-19 (D-08, AC-21): the boot's settings validation, which ran as the registry loaded (it reaches
        // its module), now right after it loads and the logger is initialized: on a refusal one fatal line on the
        // root logger and exit 1, as before plan 27-18 initialized the logger after this import.
        (await import('../src/config/requiredEnv.ts')).validateEnvVars(logger);
        const reg = buildChainRegistry();
        const ethCfg = reg.get('eth');
        const regAddr = mayBeMissing(ethCfg?.honeypotChecker)?.deployedAddress;
        console.log(`chainRegistry ETH literal:  ${String(regAddr)}`);
        console.log(`Live deployed address:      ${CHECKER_ADDR}`);
        const match = regAddr && regAddr.toLowerCase() === CHECKER_ADDR.toLowerCase();
        console.log(`Match: ${match ? 'YES' : 'NO — DRIFT (anomaly!)'}`);
    } catch (e: unknown) {
        console.log(`chainRegistry load failed: ${(e as Error).message}`);
    }

    console.log('');
    console.log('=== Audit complete ===');
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    // Plan 27-19 (D-08, AC-30): the config init first: .env into process.env once, before anything reads a setting.
    initConfig();
    main().catch((e: unknown) => {
        console.error('Audit failed:', e);
        process.exit(1);
    });
}

if (import.meta.main) runCli();
