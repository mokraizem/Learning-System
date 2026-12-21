import { Module } from '@nestjs/common'
import { BillingModule } from '../billing/billing.module.js'
import { IdentityModule } from '../identity/identity.module.js'
import { CoursesController } from './courses.controller.js'
import { CoursesService } from './courses.service.js'

@Module({ imports: [IdentityModule, BillingModule], controllers: [CoursesController], providers: [CoursesService] })
export class CoursesModule {}
