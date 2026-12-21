import { Module } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module.js'
import { BillingController, PlatformBillingController } from './billing.controller.js'
import { BillingService } from './billing.service.js'
import { PayPalService } from './paypal.service.js'

@Module({ imports: [IdentityModule], controllers: [BillingController, PlatformBillingController], providers: [BillingService, PayPalService], exports: [BillingService] })
export class BillingModule {}
