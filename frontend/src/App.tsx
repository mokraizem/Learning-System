import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AppLayout, HomeRedirect, InstitutionRoute, RequireAuth, RequireSuperAdmin } from './components/AppLayout'
import { ToastProvider } from './components/ui'
import { AuthProvider } from './lib/auth'
import { AcceptInvitationPage, ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from './pages/auth/AuthPages'
import { AssignmentPage, ExamPage } from './pages/assessments/AssessmentsPages'
import { PlatformAnalyticsPage } from './pages/analytics/PlatformAnalyticsPage'
import { AnalyticsPage } from './pages/analytics/AnalyticsPage'
import { BillingPage, PlatformBillingPage } from './pages/billing/BillingPages'
import { CertificatePage, MyCertificatesPage, VerifyPage } from './pages/certificates/CertificatesPages'
import { CourseDetailPage, CoursesPage, MyLearningPage } from './pages/courses/CoursesPages'
import { InstitutionDashboardPage, InstitutionMembersPage, InstitutionSettingsPage } from './pages/institution/InstitutionPages'
import { NotFoundPage, ProfilePage, WelcomePage } from './pages/Misc'
import { PlatformAuditPage, PlatformDashboardPage, PlatformInstitutionsPage, PlatformUsersPage } from './pages/platform/PlatformPages'
import { StatusPage } from './pages/StatusPage'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
})

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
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
                    <Route path="members" element={<InstitutionMembersPage />} />
                    <Route path="analytics" element={<AnalyticsPage />} />
                    <Route path="billing" element={<BillingPage />} />
                    <Route path="settings" element={<InstitutionSettingsPage />} />
                  </Route>
                </Route>
              </Route>

              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}
