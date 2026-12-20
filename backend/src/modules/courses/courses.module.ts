import { Module } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module.js'
import { CoursesController } from './courses.controller.js'
import { CoursesService } from './courses.service.js'

@Module({ imports: [IdentityModule], controllers: [CoursesController], providers: [CoursesService] })
export class CoursesModule {}
