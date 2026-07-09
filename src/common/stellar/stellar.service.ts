import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Networks, SorobanRpc, Contract,
  TransactionBuilder, BASE_FEE, Keypair,
  scValToNative, xdr,
} from '@stellar/stellar-sdk';

/**
 * StellarService
 * Provides read-only access to the Inventra contract and the event stream.
 * Does NOT submit write transactions — those are signed by users via Freighter.
 */
@Injectable()
export class StellarService implements OnModuleInit {
  private readonly logger = new Logger(StellarService.name);
  private rpcClient: SorobanRpc.Server;
  private networkPassphrase: string;
  private contractId: string;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit() {
    const rpcUrl     = this.config.get<string>('STELLAR_RPC_URL');
    const networkName = this.config.get<string>('STELLAR_NETWORK', 'testnet');

    this.rpcClient = new SorobanRpc.Server(rpcUrl, { allowHttp: true });
    this.contractId = this.config.get<string>('INVENTRA_CONTRACT_ID');
    this.networkPassphrase =
      networkName === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;

    this.logger.log(`Stellar connected to ${networkName}`);
    this.logger.log(`Inventra contract: ${this.contractId}`);
  }

  getClient():             SorobanRpc.Server { return this.rpcClient; }
  getNetworkPassphrase():  string             { return this.networkPassphrase; }
  getContractId():         string             { return this.contractId; }

  async getLatestLedger(): Promise<number> {
    const info = await this.rpcClient.getLatestLedger();
    return info.sequence;
  }

  // ----------------------------------------------------------
  // EVENT FETCHING
  // ----------------------------------------------------------

  async fetchContractEvents(startLedger: number): Promise<SorobanRpc.Api.EventResponse[]> {
    try {
      const result = await this.rpcClient.getEvents({
        startLedger,
        filters: [{ type: 'contract', contractIds: [this.contractId] }],
        limit: 100,
      });
      return result.events ?? [];
    } catch (error) {
      this.logger.error(`Failed to fetch events from ledger ${startLedger}`, error.message);
      return [];
    }
  }

  // ----------------------------------------------------------
  // READ-ONLY CONTRACT SIMULATION
  // ----------------------------------------------------------

  async simulateCall(method: string, args: xdr.ScVal[]): Promise<any> {
    try {
      const contract    = new Contract(this.contractId);
      const dummyKeypair = Keypair.random();
      const dummyAccount = {
        accountId: () => dummyKeypair.publicKey(),
        sequenceNumber: () => '0',
        incrementSequenceNumber: () => {},
      } as any;

      const tx = new TransactionBuilder(dummyAccount, {
        fee: BASE_FEE,
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(contract.call(method, ...args))
        .setTimeout(30)
        .build();

      const simulation = await this.rpcClient.simulateTransaction(tx);
      if (SorobanRpc.Api.isSimulationError(simulation)) {
        throw new Error(`Simulation error: ${simulation.error}`);
      }
      if (SorobanRpc.Api.isSimulationSuccess(simulation) && simulation.result) {
        return scValToNative(simulation.result.retval);
      }
      return null;
    } catch (error) {
      this.logger.error(`simulateCall(${method}) failed`, error.message);
      throw error;
    }
  }

  /** Verify on-chain ownership of an item */
  async verifyOwnershipOnChain(itemId: string, address: string): Promise<boolean> {
    try {
      const { nativeToScVal, Address } = await import('@stellar/stellar-sdk');
      const result = await this.simulateCall('verify_ownership', [
        nativeToScVal(itemId, { type: 'string' }),
        new Address(address).toScVal(),
      ]);
      return Boolean(result);
    } catch { return false; }
  }

  /** Get on-chain stock quantity for an item */
  async getOnChainQuantity(itemId: string): Promise<number> {
    try {
      const { nativeToScVal } = await import('@stellar/stellar-sdk');
      const result = await this.simulateCall('get_stock_quantity', [
        nativeToScVal(itemId, { type: 'string' }),
      ]);
      return Number(result ?? 0);
    } catch { return 0; }
  }

  /** Get platform stats from chain */
  async getOnChainStats(): Promise<{ items: number; warehouses: number; transfers: number }> {
    try {
      const result = await this.simulateCall('get_stats', []);
      if (Array.isArray(result)) {
        return { items: Number(result[0]), warehouses: Number(result[1]), transfers: Number(result[2]) };
      }
      return { items: 0, warehouses: 0, transfers: 0 };
    } catch { return { items: 0, warehouses: 0, transfers: 0 }; }
  }
}
