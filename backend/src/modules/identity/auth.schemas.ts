import { z } from 'zod'

export const email = z.string().trim().toLowerCase().email().max(254)
export const password = z.string().min(10, 'Use at least 10 characters').max(128)
const name = z.string().trim().min(2).max(100)

export const registerSchema = z.object({ name, email, password })
export const loginSchema = z.object({ email, password: z.string().min(1).max(128) })
export const tokenSchema = z.object({ token: z.string().min(10).max(200) })
export const forgotSchema = z.object({ email })
export const resetSchema = z.object({ token: z.string().min(10).max(200), password })
export const profileSchema = z.object({ name })
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password })
