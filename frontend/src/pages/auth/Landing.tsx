import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { Button, Field, FormError, Input } from '../../components/ui'

/** Where the contact form sends messages. The access key is public by design (it can only deliver to its owner's inbox). */
const WEB3FORMS_KEY = (import.meta.env.VITE_WEB3FORMS_ACCESS_KEY as string | undefined)?.trim()

const SECTIONS = [
  { id: 'about', label: 'About' },
  { id: 'certificates', label: 'Certificates' },
  { id: 'faculties', label: 'Faculties' },
  { id: 'roles', label: 'Roles' },
  { id: 'contact', label: 'Contact' },
] as const

function goTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
}

/** Fixed glass bar at the top of the sign-in page. Every item scrolls to a section of the same page. */
export function LandingNav() {
  return (
    <header className="fixed inset-x-0 top-0 z-30 px-3 pt-3 sm:px-6">
      <nav aria-label="Sections" className="glass mx-auto flex max-w-5xl items-center justify-between gap-2 rounded-full px-4 py-2 sm:px-6">
        <button type="button" onClick={() => goTo('signin')} className="text-base font-semibold tracking-tight text-navy-900">EduSphere</button>
        <ul className="flex items-center gap-0.5 overflow-x-auto sm:gap-1">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => goTo(s.id)} className="rounded-full px-2.5 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-white/70 hover:text-navy-900 sm:px-3.5">{s.label}</button>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  )
}

function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="relative mx-auto max-w-5xl scroll-mt-24 px-4 py-16 sm:px-6">
      <h2 id={`${id}-title`} className="reveal text-4xl font-semibold tracking-tight text-navy-900 sm:text-5xl">{title}</h2>
      {intro && <p className="reveal mt-4 max-w-2xl text-lg text-slate-600">{intro}</p>}
      <div className="mt-10">{children}</div>
    </section>
  )
}

/* ------------------------------------------------------------------- about */

function About() {
  const points = [
    { t: 'Courses and lessons', d: 'Teachers build courses from sections and lessons with text, video or links, and publish them when ready.' },
    { t: 'Exams and assignments', d: 'Timed exams are graded automatically. Assignments are handed in online and graded with feedback.' },
    { t: 'Progress you can see', d: 'Students follow their progress lesson by lesson. Teachers see who is learning and who has gone quiet.' },
    { t: 'Verifiable certificates', d: 'Finish every lesson and pass every exam to earn a certificate anyone can check with its code.' },
    { t: 'Built for institutions', d: 'Each institution has its own private space, people, categories and billing. Nothing leaks between them.' },
    { t: 'Made for Palestine', d: 'Payments work with PalPay and bank transfer, because the usual online services are not available to everyone here.' },
  ]
  return (
    <Section id="about" title="About EduSphere" intro="EduSphere is a learning system for universities, schools and training centres. It brings courses, exams, progress and certificates into one calm place.">
      <ul className="stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {points.map((p) => (
          <li key={p.t} className="glass rounded-3xl p-6">
            <h3 className="text-base font-semibold text-slate-900">{p.t}</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{p.d}</p>
          </li>
        ))}
      </ul>
    </Section>
  )
}

/* ------------------------------------------------------------ certificates */

function SampleCertificate({ course, name, date, code, accent }: { course: string; name: string; date: string; code: string; accent: string }) {
  return (
    <figure className="glass relative h-full overflow-hidden rounded-3xl p-1.5">
      <div className="h-full rounded-[22px] border border-white/70 bg-white/80 px-7 py-8 text-center">
        <div className={`mx-auto h-1.5 w-16 rounded-full ${accent}`} />
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.25em] text-slate-500">Certificate of completion</p>
        <p className="mt-5 text-sm text-slate-500">This certifies that</p>
        <p className="mt-1 text-2xl font-semibold tracking-tight text-navy-900">{name}</p>
        <p className="mt-3 text-sm text-slate-500">has successfully completed</p>
        <p className="mt-1 text-lg font-semibold text-slate-900">{course}</p>
        <div className="mt-6 flex items-end justify-between text-left text-xs text-slate-500">
          <div><p className="font-medium text-slate-700">{date}</p><p>Date issued</p></div>
          <div className="text-right"><p className="font-mono font-medium text-slate-700">{code}</p><p>Verification code</p></div>
        </div>
      </div>
      <figcaption className="absolute right-4 top-4 rounded-full bg-navy-900/90 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">Sample</figcaption>
    </figure>
  )
}

function Certificates() {
  return (
    <Section id="certificates" title="Certificates" intro="Students earn a certificate when they finish every lesson and pass every published exam. Each one has a code that anyone can verify.">
      <div className="stagger grid gap-5 md:grid-cols-3">
        <SampleCertificate course="Introduction to Web Development" name="Sample Student" date="12 January 2027" code="K7QM-2XPD-9TRB" accent="bg-gradient-to-r from-sky-400 to-indigo-500" />
        <SampleCertificate course="Business Administration Basics" name="Sample Student" date="3 March 2027" code="B4NW-8HJC-5VZA" accent="bg-gradient-to-r from-amber-400 to-rose-500" />
        <SampleCertificate course="Nursing Fundamentals" name="Sample Student" date="21 June 2027" code="T9GF-3LSE-7YMK" accent="bg-gradient-to-r from-emerald-400 to-teal-500" />
      </div>
      <p className="mt-6 text-sm text-slate-600">Have a certificate? <Link to="/verify" className="font-medium text-primary-600 hover:underline">Check that it is genuine</Link>.</p>
    </Section>
  )
}

/* --------------------------------------------------------------- faculties */

const FACULTIES: { name: string; programs: string }[] = [
  { name: 'Medicine', programs: 'Human medicine' },
  { name: 'Engineering', programs: 'Civil, architectural, computer, artificial intelligence, industrial, environmental, mechanical and electrical engineering, smart systems' },
  { name: 'Information Technology', programs: 'Computer science, software development, multimedia, web computing, mobile and smart-device applications' },
  { name: 'Nursing', programs: 'General nursing, midwifery' },
  { name: 'Health Sciences', programs: 'Medical laboratory sciences, optics, clinical nutrition, medical imaging, physiotherapy' },
  { name: 'Usul al-Din', programs: 'Usul al-Din, da’wah and media' },
  { name: 'Arts', programs: 'Arabic, English, geography, journalism and media, social work, history and archaeology, digital media' },
  { name: 'Education', programs: 'Science, basic education, counselling, Islamic education, languages, social studies, mathematics, chemistry, physics, biology, computing' },
  { name: 'Science', programs: 'Chemistry, biochemistry, physics, biology, earth and environmental sciences, mathematics, biotechnology' },
  { name: 'Sharia and Law', programs: 'Islamic law, Sharia and law, fatwa and arbitration' },
  { name: 'Economics and Administrative Sciences', programs: 'Accounting, business administration, economics, digital economy and fintech, finance and banking, political science, marketing and e-commerce' },
  { name: 'Educational Qualification', programs: 'Teaching qualification in general, Islamic education, computing, mathematics, science, social studies, English and Arabic' },
]

function Faculties() {
  return (
    <Section id="faculties" title="Faculties" intro="Every teacher and administrator belongs to one faculty, and works only within it. These are the faculties currently in the system.">
      <ul className="stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FACULTIES.map((f) => (
          <li key={f.name} className="glass rounded-3xl p-6">
            <h3 className="text-base font-semibold text-slate-900">{f.name}</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.programs}</p>
          </li>
        ))}
      </ul>
    </Section>
  )
}

/* ------------------------------------------------------------------- roles */

function Roles() {
  const roles = [
    {
      title: 'Admin and teacher', tag: 'Teaches and manages',
      items: [
        'Belongs to one faculty and can create exams and assignments only in that faculty’s courses.',
        'Builds courses with sections and lessons, then publishes them.',
        'Creates timed exams and assignments, and grades student work with feedback.',
        'Sees enrolment, progress and results for the courses they teach.',
        'Administrators also manage the people in their institution and its plan and billing.',
        'Sees nothing until the platform administrator has assigned their faculty.',
      ],
    },
    {
      title: 'Student', tag: 'Learns and earns',
      items: [
        'Browses the published courses of their institution and enrols.',
        'Reads lessons and marks them complete to track progress.',
        'Takes exams and hands in assignments before the deadline.',
        'Earns a verifiable certificate after finishing a course and passing its exams.',
        'Keeps all their courses and certificates in one place.',
      ],
    },
  ]
  return (
    <Section id="roles" title="Roles" intro="Two kinds of people use EduSphere every day.">
      <div className="stagger grid gap-5 md:grid-cols-2">
        {roles.map((r) => (
          <article key={r.title} className="glass rounded-3xl p-7">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary-600">{r.tag}</p>
            <h3 className="mt-1 text-2xl font-semibold tracking-tight text-navy-900">{r.title}</h3>
            <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-slate-700">
              {r.items.map((i) => <li key={i} className="flex gap-2.5"><span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-primary-500" />{i}</li>)}
            </ul>
          </article>
        ))}
      </div>
    </Section>
  )
}

/* ----------------------------------------------------------------- contact */

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(100),
  email: z.string().trim().min(1, 'Enter your email').email('Enter a valid email address'),
  phone: z.string().trim().min(7, 'Enter your phone number').max(30).regex(/^[0-9+()\s-]+$/, 'Use digits only, for example +970 59 123 4567'),
  message: z.string().trim().min(10, 'Write at least 10 characters').max(3000),
})

function Contact() {
  const [state, setState] = useState<'idle' | 'sent'>('idle')
  const [error, setError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof contactSchema>>({ resolver: zodResolver(contactSchema), defaultValues: { name: '', email: '', phone: '', message: '' } })
  const e = form.formState.errors

  return (
    <Section id="contact" title="Contact us" intro="Questions about the system, or want to bring your institution on board? Send us a message and we will reply by email.">
      <div className="glass max-w-2xl rounded-3xl p-7">
        {state === 'sent' ? (
          <div role="status" className="py-6 text-center">
            <p className="text-xl font-semibold text-navy-900">Thank you!</p>
            <p className="mt-2 text-sm text-slate-600">Your message was sent. We will get back to you soon.</p>
            <Button className="mt-5" variant="secondary" onClick={() => setState('idle')}>Send another message</Button>
          </div>
        ) : !WEB3FORMS_KEY ? (
          <p role="status" className="py-4 text-sm text-slate-600">The contact form is not switched on yet. Please check back soon.</p>
        ) : (
          <form
            noValidate
            className="space-y-4"
            onSubmit={form.handleSubmit(async (v) => {
              setError(null)
              try {
                const res = await fetch('https://api.web3forms.com/submit', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                  body: JSON.stringify({
                    access_key: WEB3FORMS_KEY,
                    subject: `EduSphere contact form: ${v.name}`,
                    from_name: 'EduSphere website',
                    name: v.name,
                    email: v.email,
                    phone: v.phone,
                    message: v.message,
                  }),
                })
                const body = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string }
                if (!res.ok || !body.success) throw new Error(body.message ?? 'failed')
                form.reset()
                setState('sent')
              } catch {
                setError('We could not send your message. Please try again in a moment.')
              }
            })}
          >
            <FormError message={error} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Your name" error={e.name?.message}>{(p) => <Input {...p} autoComplete="name" {...form.register('name')} />}</Field>
              <Field label="Phone number" error={e.phone?.message}>{(p) => <Input {...p} type="tel" autoComplete="tel" {...form.register('phone')} />}</Field>
            </div>
            <Field label="Your email" error={e.email?.message}>{(p) => <Input {...p} type="email" autoComplete="email" {...form.register('email')} />}</Field>
            <Field label="Message" error={e.message?.message}>
              {(p) => <textarea {...p} rows={5} className="w-full rounded-xl border border-black/10 bg-white/70 p-3 text-sm" {...form.register('message')} />}
            </Field>
            <Button type="submit" loading={form.formState.isSubmitting}>Send message</Button>
          </form>
        )}
      </div>
    </Section>
  )
}

/** Everything below the sign-in card. */
export function LandingSections() {
  return (
    <div className="relative">
      <About />
      <Certificates />
      <Faculties />
      <Roles />
      <Contact />
      <footer className="px-4 pb-10 pt-4 text-center text-xs text-slate-500">© EduSphere. Learn without limits.</footer>
    </div>
  )
}
