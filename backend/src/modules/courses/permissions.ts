import type { TenantContext } from '../../types/fastify.js'

/**
 * Who may manage a course: administrators, the instructor it is assigned to, and any instructor whose own
 * category is the course's category. (Category rules also decide who may author exams and assignments.)
 */
export function canManageCourse(t: TenantContext, userId: string, course: { instructorId: string | null; categoryId: string | null }) {
  if (t.membership.role === 'institution_admin') return true
  if (t.membership.role !== 'instructor') return false
  if (course.instructorId === userId) return true
  const mine = t.membership.categoryId
  return !!mine && mine === course.categoryId
}
