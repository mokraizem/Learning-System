import { Module } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module.js'
import { EnrollmentsController } from './enrollments.controller.js'
import { EnrollmentsService } from './enrollments.service.js'

@Module({ imports: [IdentityModule], controllers: [EnrollmentsController], providers: [EnrollmentsService] })
export class EnrollmentsModule {}
