import { Module } from '@nestjs/common';
import { WalletsModule } from './wallets.module';
import { WalletLedgerConsumer } from './consumers/wallet-ledger.consumer';

/**
 * Consumer wiring for the events program (group `payments`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  imports: [WalletsModule],
  providers: [WalletLedgerConsumer],
})
export class WalletsConsumersModule {}
