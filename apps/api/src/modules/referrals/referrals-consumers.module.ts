import { Module } from '@nestjs/common';
import { ReferralsModule } from './referrals.module';
import { ReferralRewardConsumer } from './consumers/referral-reward.consumer';

/**
 * Consumer wiring for the events program (group `orders`): this domain's queue consumers, and nothing else.
 * Feature modules never provide consumers, so the api process does not load them
 * (see bootstrap/events.module.ts).
 */
@Module({
  imports: [ReferralsModule],
  providers: [ReferralRewardConsumer],
})
export class ReferralsConsumersModule {}
