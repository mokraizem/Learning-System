import { Module } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module.js'
import { AssessmentsController } from './assessments.controller.js'
import { AssignmentsService } from './assignments.service.js'
import { ExamsService } from './exams.service.js'

@Module({ imports: [IdentityModule], controllers: [AssessmentsController], providers: [ExamsService, AssignmentsService] })
export class AssessmentsModule {}
