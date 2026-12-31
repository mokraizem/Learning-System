import { z } from 'zod'
import { webUrl } from '../../common/http.js'
import { email, password } from '../identity/auth.schemas.js'

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
})

const role = z.enum(['institution_admin', 'instructor', 'student'])
const status = z.enum(['active', 'suspended'])

export const institutionListQuery = pageQuery.extend({ status: status.optional() })
export const createInstitutionSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens')
    .min(2)
    .max(60)
    .optional(),
  adminEmail: email,
})
const settingsSchema = z
  .object({
    timezone: z.string().trim().max(60).optional(),
    contactEmail: email.optional(),
    supportUrl: webUrl(300).optional(),
  })
  .strict()
export const updateInstitutionSchema = z.object({ name: z.string().trim().min(2).max(120).optional(), settings: settingsSchema.optional() })

export const memberListQuery = pageQuery.extend({ role: role.optional(), status: status.optional() })
export const updateMemberSchema = z
  .object({ role: role.optional(), status: status.optional(), categoryId: z.string().uuid().nullable().optional() })
  .refine((v) => v.role !== undefined || v.status !== undefined || v.categoryId !== undefined, 'Provide a role, a status or a category')
const categoryId = z.string().uuid().nullable().optional()
export const inviteSchema = z.object({ email, role, categoryId })
export const addMemberSchema = z.object({ email, role, categoryId, name: z.string().trim().min(2).max(100).optional(), password: password.optional() })
export const acceptInvitationSchema = z.object({ token: z.string().min(10).max(200) })
export const previewQuery = z.object({ token: z.string().min(10).max(200) })

export const userListQuery = pageQuery.extend({ status: status.optional() })
export const userStatusSchema = z.object({ status })
export const auditQuery = pageQuery.extend({ institutionId: z.string().uuid().optional() })
