import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '@api/modules/auth/auth.module';
import { MailModule } from '@api/infrastructure/mail/mail.module';
import { ReferralsModule } from '@api/modules/referrals/referrals.module';
import { UsersModule } from '@api/modules/users/users.module';
import {
  OrderPaymentController,
  PaymentsController,
} from './controllers/payments.controller';
import { PaymentConfirmationService } from './services/payment-confirmation.service';
import { PaymentRefundsService } from './services/payment-refunds.service';
import { PaymentsService } from './services/payments.service';
import { PaymentInitializationService } from './services/payment-initialization.service';
import { PaystackClientService } from './services/paystack-client.service';
import { WebhookInboxService } from './services/webhook-inbox.service';

@Module({
  imports: [
    forwardRef(() => UsersModule),
    forwardRef(() => AuthModule),
    forwardRef(() => ReferralsModule),
    MailModule,
  ],
  controllers: [PaymentsController, OrderPaymentController],
  providers: [
    PaymentsService,
    PaymentInitializationService,
    PaymentRefundsService,
    PaymentConfirmationService,
    PaystackClientService,
    WebhookInboxService,
  ],
  exports: [
    PaymentsService,
    PaymentRefundsService,
    PaymentConfirmationService,
    WebhookInboxService,
  ],
})
export class PaymentsModule {}
