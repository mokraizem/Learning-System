import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout, HomeRedirect, InstitutionRoute, useInstitution, RequireAuth, RequireSuperAdmin } from './components/AppLayout'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Loading, ToastProvider } from './components/ui'
import { AuthProvider } from './lib/auth'

/** Each page is its own download, so the first screen stays small. */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })))
const AcceptInvitationPage = page(() => import('./pages/auth/AuthPages'), 'AcceptInvitationPage')
const ForgotPasswordPage = page(() => import('./pages/auth/AuthPages'), 'ForgotPasswordPage')
const LoginPage = page(() => import('./pages/auth/AuthPages'), 'LoginPage')
const RegisterPage = page(() => import('./pages/auth/AuthPages'), 'RegisterPage')
const ResetPasswordPage = page(() => import('./pages/auth/AuthPages'), 'ResetPasswordPage')
const VerifyEmailPage = page(() => import('./pages/auth/AuthPages'), 'VerifyEmailPage')
const AssignmentPage = page(() => import('./pages/assessments/AssessmentsPages'), 'AssignmentPage')
const ExamPage = page(() => import('./pages/assessments/AssessmentsPages'), 'ExamPage')
const PlatformAnalyticsPage = page(() => import('./pages/analytics/PlatformAnalyticsPage'), 'PlatformAnalyticsPage')
const AnalyticsPage = page(() => import('./pages/analytics/AnalyticsPage'), 'AnalyticsPage')
const BillingPage = page(() => import('./pages/billing/BillingPages'), 'BillingPage')
const PlatformBillingPage = page(() => import('./pages/billing/BillingPages'), 'PlatformBillingPage')
const CertificatePage = page(() => import('./pages/certificates/CertificatesPages'), 'CertificatePage')
const MyCertificatesPage = page(() => import('./pages/certificates/CertificatesPages'), 'MyCertificatesPage')
const VerifyPage = page(() => import('./pages/certificates/CertificatesPages'), 'VerifyPage')
const CourseDetailPage = page(() => import('./pages/courses/CoursesPages'), 'CourseDetailPage')
const CoursesPage = page(() => import('./pages/courses/CoursesPages'), 'CoursesPage')
const MyLearningPage = page(() => import('./pages/courses/CoursesPages'), 'MyLearningPage')
const InstitutionDashboardPage = page(() => import('./pages/institution/InstitutionPages'), 'InstitutionDashboardPage')
const InstitutionMembersPage = page(() => import('./pages/institution/InstitutionPages'), 'InstitutionMembersPage')
const InstitutionSettingsPage = page(() => import('./pages/institution/InstitutionPages'), 'InstitutionSettingsPage')
const NotFoundPage = page(() => import('./pages/Misc'), 'NotFoundPage')
const ProfilePage = page(() => import('./pages/Misc'), 'ProfilePage')
const WelcomePage = page(() => import('./pages/Misc'), 'WelcomePage')
const PlatformAuditPage = page(() => import('./pages/platform/PlatformPages'), 'PlatformAuditPage')
const PlatformDashboardPage = page(() => import('./pages/platform/PlatformPages'), 'PlatformDashboardPage')
const PlatformInstitutionsPage = page(() => import('./pages/platform/PlatformPages'), 'PlatformInstitutionsPage')
const PlatformInstitutionPage = page(() => import('./pages/platform/PlatformInstitutionPage'), 'PlatformInstitutionPage')
const PlatformUsersPage = page(() => import('./pages/platform/PlatformPages'), 'PlatformUsersPage')
const StatusPage = page(() => import('./pages/StatusPage'), 'StatusPage')

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
})

function AdminOnly({ children }: { children: ReactNode }) {
  const m = useInstitution()
  return m.role === 'institution_admin' ? <>{children}</> : <Navigate to=".." relative="path" replace />
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <ErrorBoundary>
            <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/status" element={<StatusPage />} />
              <Route path="/verify" element={<VerifyPage />} />
              <Route path="/verify/:code" element={<VerifyPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/accept-invitation" element={<AcceptInvitationPage />} />

              <Route element={<RequireAuth />}>
                <Route element={<AppLayout />}>
                  <Route index element={<HomeRedirect />} />
                  <Route path="welcome" element={<WelcomePage />} />
                  <Route path="profile" element={<ProfilePage />} />

                  <Route path="platform" element={<RequireSuperAdmin />}>
                    <Route index element={<PlatformDashboardPage />} />
                    <Route path="institutions" element={<PlatformInstitutionsPage />} />
                    <Route path="institutions/:institutionId" element={<PlatformInstitutionPage />} />
                    <Route path="users" element={<PlatformUsersPage />} />
                    <Route path="audit" element={<PlatformAuditPage />} />
                    <Route path="analytics" element={<PlatformAnalyticsPage />} />
                    <Route path="billing" element={<PlatformBillingPage />} />
                  </Route>

                  <Route path="i/:institutionId" element={<InstitutionRoute />}>
                    <Route index element={<InstitutionDashboardPage />} />
                    <Route path="learning" element={<MyLearningPage />} />
                    <Route path="certificates" element={<MyCertificatesPage />} />
                    <Route path="certificates/:certificateId" element={<CertificatePage />} />
                    <Route path="courses" element={<CoursesPage />} />
                    <Route path="courses/:courseId" element={<CourseDetailPage />} />
                    <Route path="exams/:examId" element={<ExamPage />} />
                    <Route path="assignments/:assignmentId" element={<AssignmentPage />} />
                    <Route path="members" element={<AdminOnly><InstitutionMembersPage /></AdminOnly>} />
                    <Route path="analytics" element={<AnalyticsPage />} />
                    <Route path="billing" element={<AdminOnly><BillingPage /></AdminOnly>} />
                    <Route path="settings" element={<AdminOnly><InstitutionSettingsPage /></AdminOnly>} />
                  </Route>
                </Route>
              </Route>

              <Route path="*" element={<NotFoundPage />} />
            </Routes>
            </Suspense>
            </ErrorBoundary>
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}
