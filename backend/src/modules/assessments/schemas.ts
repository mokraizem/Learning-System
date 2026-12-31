import { z } from 'zod'
import { webUrl } from '../../common/http.js'

const state = z.enum(['draft', 'published'])
export const statusSchema = z.object({ status: state })

export const createExamSchema = z.object({
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().max(2000).default(''),
  timeLimitMinutes: z.number().int().min(1).max(600).nullable().default(null),
  passScore: z.number().int().min(0).max(100).default(60),
  maxAttempts: z.number().int().min(1).max(20).nullable().default(1),
})
export const updateExamSchema = createExamSchema.partial().refine((v) => Object.keys(v).length > 0, 'Provide at least one field')

export const questionSchema = z
  .object({
    type: z.enum(['single', 'multiple', 'true_false']),
    prompt: z.string().trim().min(3).max(1000),
    points: z.number().int().min(1).max(100).default(1),
    options: z.array(z.object({ text: z.string().trim().min(1).max(300), isCorrect: z.boolean() })).max(8),
  })
  .superRefine((q, ctx) => {
    const correct = q.options.filter((o) => o.isCorrect).length
    if (q.type === 'true_false') {
      if (q.options.length !== 2) ctx.addIssue({ code: 'custom', path: ['options'], message: 'True/false needs exactly two options' })
      if (correct !== 1) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Mark exactly one option as correct' })
      return
    }
    if (q.options.length < 2) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Add at least two options' })
    if (q.type === 'single' && correct !== 1) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Mark exactly one option as correct' })
    if (q.type === 'multiple' && correct < 1) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Mark at least one option as correct' })
  })

export const submitAttemptSchema = z.object({ answers: z.record(z.string().uuid(), z.array(z.string().uuid()).max(8)) })

export const createAssignmentSchema = z.object({
  title: z.string().trim().min(3).max(150),
  instructions: z.string().trim().max(10000).default(''),
  dueAt: z.string().datetime().nullable().default(null),
  maxPoints: z.number().int().min(1).max(1000).default(100),
})
export const updateAssignmentSchema = createAssignmentSchema.partial().refine((v) => Object.keys(v).length > 0, 'Provide at least one field')
export const submissionSchema = z
  .object({ text: z.string().trim().max(20000).default(''), linkUrl: webUrl(500).nullable().default(null) })
  .refine((v) => v.text.length > 0 || v.linkUrl, 'Write an answer or add a link')
export const gradeSchema = z.object({ grade: z.number().int().min(0), feedback: z.string().trim().max(5000).default('') })
