import { Module } from '@nestjs/common'
import { BillingModule } from '../billing/billing.module.js'
import { IdentityModule } from '../identity/identity.module.js'
import { InstitutionsService } from './institutions.service.js'
import { InvitationsController, PlatformController, TenantController } from './institutions.controller.js'
import { PlatformService } from './platform.service.js'

@Module({
  imports: [IdentityModule, BillingModule],
  controllers: [PlatformController, TenantController, InvitationsController],
  providers: [InstitutionsService, PlatformService],
  exports: [InstitutionsService],
})
export class InstitutionsModule {}
