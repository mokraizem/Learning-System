import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import type { z } from 'zod'
import { ZodPipe } from '../../common/http.js'
import type { users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { CurrentUser, Tenant, TenantAccess } from '../identity/access.js'
import { CoursesService } from './courses.service.js'
import {
  categorySchema,
  courseListQuery,
  courseStatusSchema,
  createCourseSchema,
  createLessonSchema,
  reorderSchema,
  sectionSchema,
  updateCourseSchema,
  updateLessonSchema,
} from './schemas.js'

type User = typeof users.$inferSelect
const uuid = new ParseUUIDPipe({ version: undefined })
type In<T extends z.ZodType> = z.infer<T>
const ctx = (t: TenantContext, u: User, req: FastifyRequest) => ({ t, userId: u.id, ip: req.ip })

@Controller('institutions/:institutionId')
export class CoursesController {
  constructor(private readonly svc: CoursesService) {}

  // categories
  @TenantAccess() @Get('categories')
  categories(@Tenant() t: TenantContext) {
    return this.svc.listCategories(t)
  }
  @TenantAccess('institution_admin') @Post('categories')
  createCategory(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Body(new ZodPipe(categorySchema)) b: In<typeof categorySchema>) {
    return this.svc.createCategory(ctx(t, u, r), b)
  }
  @TenantAccess('institution_admin') @Patch('categories/:id')
  updateCategory(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(categorySchema)) b: In<typeof categorySchema>) {
    return this.svc.updateCategory(ctx(t, u, r), id, b)
  }
  @TenantAccess('institution_admin') @HttpCode(204) @Delete('categories/:id')
  deleteCategory(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) {
    return this.svc.deleteCategory(ctx(t, u, r), id)
  }

  // courses
  @TenantAccess() @Get('courses')
  list(@Tenant() t: TenantContext, @CurrentUser() u: User, @Query(new ZodPipe(courseListQuery)) q: In<typeof courseListQuery>) {
    return this.svc.list({ t, userId: u.id }, q)
  }
  @TenantAccess('institution_admin', 'instructor') @Post('courses')
  create(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Body(new ZodPipe(createCourseSchema)) b: In<typeof createCourseSchema>) {
    return this.svc.create(ctx(t, u, r), b)
  }
  @TenantAccess() @Get('courses/:id')
  get(@Tenant() t: TenantContext, @CurrentUser() u: User, @Param('id', uuid) id: string) {
    return this.svc.get({ t, userId: u.id }, id)
  }
  @TenantAccess('institution_admin', 'instructor') @Patch('courses/:id')
  update(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(updateCourseSchema)) b: In<typeof updateCourseSchema>) {
    return this.svc.update(ctx(t, u, r), id, b)
  }
  @TenantAccess('institution_admin', 'instructor') @HttpCode(200) @Post('courses/:id/status')
  status(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(courseStatusSchema)) b: In<typeof courseStatusSchema>) {
    return this.svc.setStatus(ctx(t, u, r), id, b.status)
  }
  @TenantAccess('institution_admin') @HttpCode(204) @Delete('courses/:id')
  remove(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) {
    return this.svc.remove(ctx(t, u, r), id)
  }

  // sections
  @TenantAccess('institution_admin', 'instructor') @Post('courses/:id/sections')
  addSection(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(sectionSchema)) b: In<typeof sectionSchema>) {
    return this.svc.addSection(ctx(t, u, r), id, b.title)
  }
  @TenantAccess('institution_admin', 'instructor') @HttpCode(204) @Post('courses/:id/sections/reorder')
  reorderSections(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(reorderSchema)) b: In<typeof reorderSchema>) {
    return this.svc.reorderSections(ctx(t, u, r), id, b.ids)
  }
  @TenantAccess('institution_admin', 'instructor') @Patch('sections/:id')
  updateSection(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(sectionSchema)) b: In<typeof sectionSchema>) {
    return this.svc.updateSection(ctx(t, u, r), id, b.title)
  }
  @TenantAccess('institution_admin', 'instructor') @HttpCode(204) @Delete('sections/:id')
  deleteSection(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) {
    return this.svc.deleteSection(ctx(t, u, r), id)
  }

  // lessons
  @TenantAccess('institution_admin', 'instructor') @Post('sections/:id/lessons')
  addLesson(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(createLessonSchema)) b: In<typeof createLessonSchema>) {
    return this.svc.addLesson(ctx(t, u, r), id, b)
  }
  @TenantAccess('institution_admin', 'instructor') @HttpCode(204) @Post('sections/:id/lessons/reorder')
  reorderLessons(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(reorderSchema)) b: In<typeof reorderSchema>) {
    return this.svc.reorderLessons(ctx(t, u, r), id, b.ids)
  }
  @TenantAccess('institution_admin', 'instructor') @Patch('lessons/:id')
  updateLesson(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(updateLessonSchema)) b: In<typeof updateLessonSchema>) {
    return this.svc.updateLesson(ctx(t, u, r), id, b)
  }
  @TenantAccess('institution_admin', 'instructor') @HttpCode(204) @Delete('lessons/:id')
  deleteLesson(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) {
    return this.svc.deleteLesson(ctx(t, u, r), id)
  }
}
