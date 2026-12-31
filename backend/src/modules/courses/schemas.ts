import { z } from 'zod'
import { webUrl } from '../../common/http.js'
import { pageQuery } from '../institutions/schemas.js'

const text = (max: number) => z.string().trim().max(max)
const optId = z.string().uuid().nullable().optional()

export const categorySchema = z.object({ name: z.string().trim().min(2).max(80) })

export const courseListQuery = pageQuery.extend({
  status: z.enum(['draft', 'published', 'archived']).optional(),
  categoryId: z.string().uuid().optional(),
  mine: z.enum(['true', 'false']).optional(),
})
export const createCourseSchema = z.object({
  title: z.string().trim().min(3).max(150),
  summary: text(300).default(''),
  description: text(10000).default(''),
  level: z.enum(['beginner', 'intermediate', 'advanced']).default('beginner'),
  categoryId: optId,
  instructorId: optId,
})
export const updateCourseSchema = z
  .object({
    title: z.string().trim().min(3).max(150),
    summary: text(300),
    description: text(10000),
    level: z.enum(['beginner', 'intermediate', 'advanced']),
    categoryId: optId,
    instructorId: optId,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field')
export const courseStatusSchema = z.object({ status: z.enum(['draft', 'published', 'archived']) })

export const sectionSchema = z.object({ title: z.string().trim().min(1).max(150) })
const lessonBase = z.object({
  title: z.string().trim().min(1).max(150),
  type: z.enum(['text', 'video', 'link']),
  content: text(50000),
  url: webUrl(500).nullable(),
  durationMinutes: z.number().int().min(0).max(1000).nullable(),
})
export const createLessonSchema = lessonBase.partial({ content: true, url: true, durationMinutes: true, type: true })
export const updateLessonSchema = lessonBase.partial().refine((v) => Object.keys(v).length > 0, 'Provide at least one field')
export const reorderSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) })
