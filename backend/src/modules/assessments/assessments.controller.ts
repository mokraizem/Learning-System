import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import type { z } from 'zod'
import { ZodPipe } from '../../common/http.js'
import type { users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { CurrentUser, Tenant, TenantAccess } from '../identity/access.js'
import { AssignmentsService } from './assignments.service.js'
import { ExamsService } from './exams.service.js'
import {
  createAssignmentSchema, createExamSchema, gradeSchema, questionSchema, statusSchema, submissionSchema, submitAttemptSchema, updateAssignmentSchema, updateExamSchema,
} from './schemas.js'

type User = typeof users.$inferSelect
type In<T extends z.ZodType> = z.infer<T>
const uuid = new ParseUUIDPipe({ version: undefined })
const ctx = (t: TenantContext, u: User, r: FastifyRequest) => ({ t, userId: u.id, ip: r.ip })
const STAFF = ['institution_admin', 'instructor'] as const

@Controller('institutions/:institutionId')
export class AssessmentsController {
  constructor(
    private readonly exams: ExamsService,
    private readonly assignments: AssignmentsService,
  ) {}

  // ---- exams
  @TenantAccess() @Get('courses/:id/exams')
  listExams(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.exams.list(ctx(t, u, r), id) }
  @TenantAccess(...STAFF) @Post('courses/:id/exams')
  createExam(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(createExamSchema)) b: In<typeof createExamSchema>) { return this.exams.create(ctx(t, u, r), id, b) }
  @TenantAccess() @Get('exams/:id')
  exam(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.exams.detail(ctx(t, u, r), id) }
  @TenantAccess(...STAFF) @Patch('exams/:id')
  updateExam(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(updateExamSchema)) b: In<typeof updateExamSchema>) { return this.exams.update(ctx(t, u, r), id, b) }
  @TenantAccess(...STAFF) @HttpCode(200) @Post('exams/:id/status')
  examStatus(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(statusSchema)) b: In<typeof statusSchema>) { return this.exams.setStatus(ctx(t, u, r), id, b.status) }
  @TenantAccess(...STAFF) @HttpCode(204) @Delete('exams/:id')
  deleteExam(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.exams.remove(ctx(t, u, r), id) }
  @TenantAccess(...STAFF) @Post('exams/:id/questions')
  addQuestion(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(questionSchema)) b: In<typeof questionSchema>) { return this.exams.addQuestion(ctx(t, u, r), id, b) }
  @TenantAccess(...STAFF) @Patch('questions/:id')
  updateQuestion(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(questionSchema)) b: In<typeof questionSchema>) { return this.exams.updateQuestion(ctx(t, u, r), id, b) }
  @TenantAccess(...STAFF) @HttpCode(204) @Delete('questions/:id')
  deleteQuestion(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.exams.deleteQuestion(ctx(t, u, r), id) }

  // ---- attempts
  @TenantAccess('student') @Post('exams/:id/attempts')
  start(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.exams.start(ctx(t, u, r), id) }
  @TenantAccess() @Get('exams/:id/attempts')
  attempts(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.exams.attempts(ctx(t, u, r), id) }
  @TenantAccess('student') @HttpCode(200) @Post('attempts/:id/submit')
  submit(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(submitAttemptSchema)) b: In<typeof submitAttemptSchema>) { return this.exams.submit(ctx(t, u, r), id, b) }
  @TenantAccess() @Get('attempts/:id')
  attempt(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.exams.result(ctx(t, u, r), id) }

  // ---- assignments
  @TenantAccess() @Get('courses/:id/assignments')
  listAssignments(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.assignments.list(ctx(t, u, r), id) }
  @TenantAccess(...STAFF) @Post('courses/:id/assignments')
  createAssignment(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(createAssignmentSchema)) b: In<typeof createAssignmentSchema>) { return this.assignments.create(ctx(t, u, r), id, b) }
  @TenantAccess() @Get('assignments/:id')
  assignment(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.assignments.detail(ctx(t, u, r), id) }
  @TenantAccess(...STAFF) @Patch('assignments/:id')
  updateAssignment(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(updateAssignmentSchema)) b: In<typeof updateAssignmentSchema>) { return this.assignments.update(ctx(t, u, r), id, b) }
  @TenantAccess(...STAFF) @HttpCode(200) @Post('assignments/:id/status')
  assignmentStatus(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(statusSchema)) b: In<typeof statusSchema>) { return this.assignments.setStatus(ctx(t, u, r), id, b.status) }
  @TenantAccess(...STAFF) @HttpCode(204) @Delete('assignments/:id')
  deleteAssignment(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.assignments.remove(ctx(t, u, r), id) }
  @TenantAccess('student') @HttpCode(200) @Post('assignments/:id/submission')
  submitWork(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(submissionSchema)) b: In<typeof submissionSchema>) { return this.assignments.submit(ctx(t, u, r), id, b) }
  @TenantAccess(...STAFF) @Get('assignments/:id/submissions')
  submissions(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.assignments.submissionsFor(ctx(t, u, r), id) }
  @TenantAccess(...STAFF) @HttpCode(200) @Post('submissions/:id/grade')
  grade(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(gradeSchema)) b: In<typeof gradeSchema>) { return this.assignments.grade(ctx(t, u, r), id, b) }
}
