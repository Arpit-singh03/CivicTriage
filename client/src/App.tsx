import { useEffect, useMemo, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from './supabase'
import './App.css'

type DamageType = 'Pothole' | 'Surface Cracks' | 'Waterlogging' | 'Broken Edge' | 'Uncertain'
type Severity = 'High' | 'Medium' | 'Low'
type TicketStatus = 'Submitted' | 'Under Review' | 'In Progress' | 'Resolved'
type View = 'report' | 'dashboard' | 'tracker'

type Ticket = {
  id: string
  location: string
  description: string
  damageType: DamageType
  severity: Severity
  status: TicketStatus
  summary: [string, string]
  reportedAt: string
  photoName: string
  photoUrl?: string
  preliminaryAssessment?: {
    isPreliminary: boolean
    damageType: DamageType
    severity: Severity
    summary: string
  }
}

const statuses: TicketStatus[] = ['Submitted', 'Under Review', 'In Progress', 'Resolved']
const acceptedMimeTypes = ['image/jpeg', 'image/png', 'image/webp']
const acceptedExtensions = ['.jpg', '.jpeg', '.png', '.webp']
const maximumFileSize = 5 * 1024 * 1024
const maximumUploadDimension = 1024
const apiBaseUrl = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/+$/, '')

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDamageType(value: unknown): value is DamageType {
  return value === 'Pothole' || value === 'Surface Cracks' || value === 'Waterlogging' || value === 'Broken Edge' || value === 'Uncertain'
}

function isSeverity(value: unknown): value is Severity {
  return value === 'High' || value === 'Medium' || value === 'Low'
}

function isTicketStatus(value: unknown): value is TicketStatus {
  return typeof value === 'string' && statuses.includes(value as TicketStatus)
}

async function apiRequest(path: string, options: RequestInit = {}): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}`, options)
  } catch {
    if (options.signal?.aborted) throw new Error('The request was cancelled.')
    throw new Error(`Could not connect to the CivicTriage backend at ${apiBaseUrl}. Make sure the server is running and try again.`)
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error('The CivicTriage backend returned an unreadable response.')
  }

  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === 'string'
      ? body.error
      : `The CivicTriage backend request failed (${response.status}).`
    throw new Error(message)
  }

  return body
}

function formatReportedAt(value: unknown): string {
  if (typeof value !== 'string') return 'Recently'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Recently'
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('The selected image could not be read. Please choose it again.'))
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('The selected image could not be encoded for upload.'))
    }
    reader.readAsDataURL(blob)
  })
}

async function prepareImageForUpload(file: File): Promise<string> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('The selected image could not be prepared for upload. Please choose it again.')
  }

  try {
    const largestDimension = Math.max(bitmap.width, bitmap.height)
    if (largestDimension <= maximumUploadDimension) return await readBlobAsDataUrl(file)

    const scale = maximumUploadDimension / largestDimension
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height

    const context = canvas.getContext('2d')
    if (!context) throw new Error('The image could not be resized for upload. Please choose another image.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0, width, height)

    const compressedImage = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob)
          else reject(new Error('The image could not be compressed for upload. Please choose another image.'))
        },
        'image/jpeg',
        0.8,
      )
    })
    return await readBlobAsDataUrl(compressedImage)
  } finally {
    bitmap.close()
  }
}

function normalizeTicket(value: unknown): Ticket {
  if (
    !isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.location !== 'string'
    || !isDamageType(value.damageType)
    || !isSeverity(value.severity)
    || !isTicketStatus(value.status)
  ) {
    throw new Error('The CivicTriage backend returned a ticket with an unexpected format.')
  }

  const rawAssessment = isRecord(value.preliminaryAssessment) ? value.preliminaryAssessment : undefined
  const assessmentSummary = rawAssessment && typeof rawAssessment.summary === 'string'
    ? rawAssessment.summary.trim()
    : ''
  const explicitSummaryLines = assessmentSummary.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const summaryLines = explicitSummaryLines.length > 1
    ? explicitSummaryLines
    : assessmentSummary.match(/[^.!?]+[.!?]*/g)?.map((line) => line.trim()).filter(Boolean) ?? []
  const assessment = rawAssessment
    ? {
        isPreliminary: rawAssessment.isPreliminary === true,
        damageType: isDamageType(rawAssessment.damageType) ? rawAssessment.damageType : value.damageType,
        severity: isSeverity(rawAssessment.severity) ? rawAssessment.severity : value.severity,
        summary: assessmentSummary || 'Preliminary assessment pending review.',
      }
    : undefined

  return {
    id: value.id,
    location: value.location,
    description: typeof value.description === 'string' && value.description.trim()
      ? value.description.trim()
      : 'No additional note provided.',
    damageType: value.damageType,
    severity: value.severity,
    status: value.status,
    summary: [
      summaryLines[0] || 'A preliminary assessment is pending review.',
      summaryLines.slice(1).join(' ') || 'An authority team will review this report.',
    ],
    reportedAt: formatReportedAt(value.createdAt),
    photoName: typeof value.photoName === 'string' ? value.photoName : '',
    ...(typeof value.photoUrl === 'string' && value.photoUrl ? { photoUrl: value.photoUrl } : {}),
    ...(assessment ? { preliminaryAssessment: assessment } : {}),
  }
}

function makeAssessment(location: string, description: string): Pick<Ticket, 'damageType' | 'severity' | 'summary'> {
  const text = `${location} ${description}`.toLowerCase()
  let damageType: DamageType = 'Uncertain'

  if (/water|flood|rain|pond|standing/.test(text)) damageType = 'Waterlogging'
  else if (/crack/.test(text)) damageType = 'Surface Cracks'
  else if (/edge|shoulder|crumb/.test(text)) damageType = 'Broken Edge'
  else if (/pothole|hole|depress|sink|uneven|damage/.test(text)) damageType = 'Pothole'

  const severity: Severity = /deep|large|danger|traffic|flood|unsafe|junction/.test(text)
    ? 'High'
    : /crack|uneven|water|edge|broken/.test(text)
      ? 'Medium'
      : 'Low'

  const summaries: Record<DamageType, [string, string]> = {
    Pothole: ['A road depression or pothole may be affecting the reported section.', 'An on-site check can confirm its depth and repair priority.'],
    'Surface Cracks': ['Surface cracking may be developing across the reported road section.', 'Inspect for spread and plan preventive patching if needed.'],
    Waterlogging: ['Water accumulation may be affecting the reported road section.', 'Check drainage and assess any visibility or access risks.'],
    'Broken Edge': ['A damaged road edge may be reducing the usable carriageway.', 'Inspect the boundary and make the area safe before repair.'],
    Uncertain: ['The report needs a closer visual inspection to classify the damage.', 'A field team can confirm the issue and determine next steps.'],
  }

  return { damageType, severity, summary: summaries[damageType] }
}

function App() {
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [isLoadingTickets, setIsLoadingTickets] = useState(true)
  const [ticketLoadError, setTicketLoadError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)
  const [activeView, setActiveView] = useState<View>('report')
  const [authoritySession, setAuthoritySession] = useState<Session | null>(null)
  const [isCheckingAuthoritySession, setIsCheckingAuthoritySession] = useState(Boolean(supabase))
  const [authorityEmail, setAuthorityEmail] = useState('')
  const [authorityPassword, setAuthorityPassword] = useState('')
  const [authorityAuthError, setAuthorityAuthError] = useState('')
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [location, setLocation] = useState('')
  const [description, setDescription] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState('')
  const [formError, setFormError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [notice, setNotice] = useState('')
  const [gpsMessage, setGpsMessage] = useState('')
  const [lastSubmitted, setLastSubmitted] = useState<Ticket | null>(null)
  const [statusError, setStatusError] = useState('')
  const [updatingTicketIds, setUpdatingTicketIds] = useState<string[]>([])
  const [severityFilter, setSeverityFilter] = useState('All severities')
  const [statusFilter, setStatusFilter] = useState('All statuses')
  const [trackingId, setTrackingId] = useState('')

  useEffect(() => {
    if (!photoPreview) return
    return () => URL.revokeObjectURL(photoPreview)
  }, [photoPreview])

  useEffect(() => {
    const controller = new AbortController()

    async function loadTickets() {
      setIsLoadingTickets(true)
      setTicketLoadError('')
      try {
        const result = await apiRequest('/api/tickets', { signal: controller.signal })
        if (!Array.isArray(result)) throw new Error('The CivicTriage backend returned an unexpected ticket list.')
        setTickets(result.map(normalizeTicket))
      } catch (error) {
        if (!controller.signal.aborted) {
          setTicketLoadError(error instanceof Error ? error.message : 'Unable to load road reports.')
        }
      } finally {
        if (!controller.signal.aborted) setIsLoadingTickets(false)
      }
    }

    void loadTickets()
    return () => controller.abort()
  }, [reloadCount])

  useEffect(() => {
    if (!supabase) return

    let isMounted = true
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!isMounted) return
      setAuthoritySession(session)
      setIsCheckingAuthoritySession(false)
      if (session) setAuthorityAuthError('')
    })

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!isMounted) return
      if (error) setAuthorityAuthError('Could not restore your authority session. Please sign in again.')
      setAuthoritySession(data.session)
      setIsCheckingAuthoritySession(false)
    }).catch(() => {
      if (!isMounted) return
      setAuthorityAuthError('Could not restore your authority session. Please sign in again.')
      setIsCheckingAuthoritySession(false)
    })

    return () => {
      isMounted = false
      subscription.unsubscribe()
    }
  }, [])

  const nextTicketNumber = tickets.reduce((highest, ticket) => {
    const match = ticket.id.match(/^CT-2026-(\d+)$/)
    return match ? Math.max(highest, Number(match[1])) : highest
  }, 0) + 1
  const nextTicketId = `CT-2026-${String(nextTicketNumber).padStart(3, '0')}`
  const assessment = makeAssessment(location, description)
  const duplicateTicket = location.trim()
    ? tickets.find((ticket) => {
        const existing = ticket.location.toLowerCase().replace(/[^a-z0-9]/g, '')
        const candidate = location.toLowerCase().replace(/[^a-z0-9]/g, '')
        return candidate.length >= 4 && ticket.status !== 'Resolved' && (existing.includes(candidate) || candidate.includes(existing))
      })
    : undefined

  const filteredTickets = useMemo(() => {
    return tickets
      .filter((ticket) => severityFilter === 'All severities' || ticket.severity === severityFilter)
      .filter((ticket) => statusFilter === 'All statuses' || ticket.status === statusFilter)
      .sort((a, b) => {
        const severityRank: Record<Severity, number> = { High: 0, Medium: 1, Low: 2 }
        return severityRank[a.severity] - severityRank[b.severity]
      })
  }, [tickets, severityFilter, statusFilter])

  const trackedTicket = tickets.find((ticket) => ticket.id.toLowerCase() === trackingId.trim().toLowerCase())

  async function handlePhotoFile(file: File, input?: HTMLInputElement) {
    const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    if (!acceptedMimeTypes.includes(file.type) || !acceptedExtensions.includes(extension)) {
      setPhoto(null)
      setPhotoPreview('')
      setFormError('Please choose a JPG, PNG, or WebP image file.')
      if (input) input.value = ''
      return
    }

    if (file.size > maximumFileSize) {
      setPhoto(null)
      setPhotoPreview('')
      setFormError('That image is larger than 5 MB. Choose a smaller file.')
      if (input) input.value = ''
      return
    }

    let signature: Uint8Array
    try {
      signature = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    } catch {
      setPhoto(null)
      setPhotoPreview('')
      setFormError('We could not read that file. Choose a valid JPG, PNG, or WebP image.')
      if (input) input.value = ''
      return
    }

    const isJpeg = file.type === 'image/jpeg' && signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff
    const isPng = file.type === 'image/png' && signature.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10'
    const isWebp = file.type === 'image/webp'
      && String.fromCharCode(...signature.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...signature.slice(8, 12)) === 'WEBP'

    if (!isJpeg && !isPng && !isWebp) {
      setPhoto(null)
      setPhotoPreview('')
      setFormError('That file is not a valid JPG, PNG, or WebP image.')
      if (input) input.value = ''
      return
    }

    setPhoto(file)
    setPhotoPreview(URL.createObjectURL(file))
    setFormError('')
    setNotice('')
  }

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (file) handlePhotoFile(file, event.target)
  }

  function handlePhotoDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault()
    const file = event.dataTransfer.files[0]
    if (file) handlePhotoFile(file)
  }

  function useCurrentLocation() {
    setGpsMessage('')
    if (!navigator.geolocation) {
      setGpsMessage('Location is not available in this browser. Enter an area or landmark instead.')
      return
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const gpsArea = `GPS location · ${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`
        setLocation(gpsArea)
        setGpsMessage('Location added. You can also edit it to include a nearby landmark.')
      },
      () => setGpsMessage('We could not access your location. Check your browser permission or enter an area or landmark.'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice('')
    const selectedPhoto = photo
    if (!selectedPhoto) {
      setFormError('Add a road photo to continue.')
      return
    }
    if (!location.trim()) {
      setFormError('Enter an area or landmark so the road issue can be located.')
      return
    }

    setIsSubmitting(true)
    setFormError('')
    try {
      const imageData = await prepareImageForUpload(selectedPhoto)
      const result = await apiRequest('/api/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location: location.trim(),
          description: description.trim(),
          photoName: selectedPhoto.name,
          imageData,
        }),
      })
      const ticket = normalizeTicket(result)
      setTickets((current) => [ticket, ...current.filter((item) => item.id !== ticket.id)])
      setLastSubmitted(ticket)
      setLocation('')
      setDescription('')
      setPhoto(null)
      setPhotoPreview('')
      setNotice(`Report submitted. Your ticket ID is ${ticket.id}.`)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Unable to submit this road report.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function updateTicketStatus(id: string, status: TicketStatus) {
    if (updatingTicketIds.includes(id)) return
    setStatusError('')
    setUpdatingTicketIds((current) => [...current, id])
    try {
      if (!supabase) throw new Error('Authority sign-in is unavailable because Supabase is not configured.')
      const { data, error } = await supabase.auth.getSession()
      if (error) throw new Error('Could not verify your authority session. Please sign in again.')
      const accessToken = data.session?.access_token
      if (!accessToken) {
        setAuthoritySession(null)
        throw new Error('Your authority session has expired. Please sign in again.')
      }

      const result = await apiRequest(`/api/tickets/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ status }),
      })
      const updatedTicket = normalizeTicket(result)
      setTickets((current) => current.map((ticket) => ticket.id === id ? updatedTicket : ticket))
      setLastSubmitted((current) => current?.id === id ? updatedTicket : current)
    } catch (error) {
      setStatusError(error instanceof Error ? error.message : `Unable to update ticket ${id}.`)
    } finally {
      setUpdatingTicketIds((current) => current.filter((ticketId) => ticketId !== id))
    }
  }

  async function signInAuthority(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || isSigningIn) return

    setAuthorityAuthError('')
    setIsSigningIn(true)
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: authorityEmail.trim(),
        password: authorityPassword,
      })
      if (error) throw error
      setAuthoritySession(data.session)
      setAuthorityPassword('')
    } catch (error) {
      setAuthorityAuthError(error instanceof Error ? error.message : 'Unable to sign in. Check your credentials and try again.')
    } finally {
      setIsSigningIn(false)
    }
  }

  async function signOutAuthority() {
    if (!supabase || isSigningOut) return

    setAuthorityAuthError('')
    setIsSigningOut(true)
    try {
      const { error } = await supabase.auth.signOut()
      if (error) throw error
      setAuthoritySession(null)
    } catch (error) {
      setAuthorityAuthError(error instanceof Error ? error.message : 'Unable to sign out. Please try again.')
    } finally {
      setIsSigningOut(false)
    }
  }

  const displayedAssessment = location || description
    ? { id: nextTicketId, ...assessment }
    : lastSubmitted
      ? { ...lastSubmitted }
      : { id: nextTicketId, ...assessment }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setActiveView('report') }}>
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M4 19 8 5m8 14 4-14M10 8h4m-5 4h6m-7 4h8" /></svg>
          </span>
          <span className="brand-copy"><strong>CivicTriage</strong><small>Bhopal road care</small></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={activeView === 'report' ? 'nav-item active' : 'nav-item'} onClick={() => setActiveView('report')}>Report an issue</button>
          <button className={activeView === 'dashboard' ? 'nav-item active' : 'nav-item'} onClick={() => setActiveView('dashboard')}>Authority dashboard</button>
          <button className={activeView === 'tracker' ? 'nav-item active' : 'nav-item'} onClick={() => setActiveView('tracker')}>Track a report</button>
        </nav>
        <div className="city-label"><span className="city-dot" /> BHOPAL, MP</div>
      </header>

      <main>
        {isLoadingTickets && <div className="api-state loading" role="status">Loading road reports from the CivicTriage server…</div>}
        {ticketLoadError && (
          <div className="api-state error" role="alert">
            <div><strong>Road reports are unavailable.</strong><span>{ticketLoadError}</span></div>
            <button type="button" onClick={() => setReloadCount((count) => count + 1)}>Retry</button>
          </div>
        )}
        {activeView === 'report' && (
          <section className="page report-page">
            <div className="page-intro">
              <div>
                <div className="eyebrow"><span className="eyebrow-line" /> COMMUNITY ROAD CARE</div>
                <h1>Small reports.<br /><span>Safer streets.</span></h1>
                <p className="intro-copy">See a road issue in Bhopal? Share a photo and location. We’ll route it to the right team.</p>
              </div>
              <div className="intro-aside">
                <span className="aside-icon" aria-hidden="true">✳</span>
                <div><strong>Your eyes make a difference.</strong><p>Every report helps build a clearer picture of our roads.</p></div>
              </div>
            </div>

            <div className="report-layout">
              <form className="panel report-form" onSubmit={submitReport} noValidate>
                <div className="panel-heading">
                  <div><span className="step-label">01 / NEW REPORT</span><h2>Tell us what you noticed</h2></div>
                  <span className="required-note">* Required</span>
                </div>

                <label className="field-label" htmlFor="road-photo">Road photo <span>*</span></label>
                <label className={photoPreview ? 'upload-box has-image' : 'upload-box'} htmlFor="road-photo" onDragOver={(event) => event.preventDefault()} onDrop={handlePhotoDrop}>
                  {photoPreview ? (
                    <>
                      <img className="photo-preview" src={photoPreview} alt="Preview of uploaded road damage" />
                      <span className="photo-overlay"><strong>{photo?.name}</strong><small>Click to replace photo</small></span>
                    </>
                  ) : (
                    <span className="upload-prompt">
                      <span className="upload-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 15v4h14v-4" /></svg></span>
                      <strong>Drop a photo here, or <em>browse</em></strong>
                      <small>JPG, PNG or WebP · Max 5 MB</small>
                    </span>
                  )}
                  <input id="road-photo" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={handlePhotoChange} />
                </label>

                <div className="field-heading">
                  <label className="field-label" htmlFor="location">Where is the damage? <span>*</span></label>
                  <button type="button" className="gps-button" onClick={useCurrentLocation}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-13a7 7 0 1 0-14 0c0 6.8 7 13 7 13Z" /><circle cx="12" cy="9" r="2.3" /></svg>
                    Use current GPS
                  </button>
                </div>
                <input id="location" className="text-input" value={location} onChange={(event) => { setLocation(event.target.value); setNotice('') }} placeholder="Area, road, or nearby landmark" />
                {gpsMessage && <p className="helper-message">{gpsMessage}</p>}
                {duplicateTicket && <div className="duplicate-warning"><span aria-hidden="true">!</span><p><strong>Similar open report nearby</strong><br />{duplicateTicket.id} already mentions {duplicateTicket.location}. You can still submit a new report.</p></div>}

                <label className="field-label note-label" htmlFor="description">Anything else we should know? <span className="optional">(Optional)</span></label>
                <textarea id="description" className="text-input note-input" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe the damage, its size, or any safety concerns…" rows={3} />

                {formError && <p className="form-message error-message" role="alert">{formError}</p>}
                {notice && <p className="form-message success-message" role="status">{notice}</p>}

                <button className="primary-button submit-button" type="submit" disabled={isSubmitting || isLoadingTickets}>
                  {isSubmitting ? 'Submitting report…' : isLoadingTickets ? 'Loading reports…' : 'Submit road report'} <span aria-hidden="true">↗</span>
                </button>
                <p className="privacy-note"><span aria-hidden="true">◈</span> Your report is public. No personal details are collected.</p>
              </form>

              <aside className="assessment-column">
                <div className="assessment-card">
                  <div className="assessment-topline"><span className="ai-mark" aria-hidden="true">✳</span><span>PRELIMINARY · DEMO ASSESSMENT</span></div>
                  <h2>AI Preliminary<br />Assessment</h2>
                  <p className="assessment-subtitle">A first look at the reported road condition.</p>
                  <div className="assessment-ticket"><span>TICKET ID</span><strong>{displayedAssessment.id}</strong></div>
                  <div className="assessment-tags">
                    <div className="assessment-tag"><span>Damage type</span><strong>{displayedAssessment.damageType}</strong></div>
                    <div className="assessment-tag"><span>Severity</span><strong className={`severity-text ${displayedAssessment.severity.toLowerCase()}`}><i />{displayedAssessment.severity}</strong></div>
                  </div>
                  <div className="summary-box">
                    <span className="summary-heading">PRELIMINARY SUMMARY</span>
                    <p>{displayedAssessment.summary[0]}</p>
                    <p>{displayedAssessment.summary[1]}</p>
                  </div>
                  <p className="assessment-disclaimer">This is an initial estimate, not a confirmed inspection. An authority team will review each report.</p>
                </div>
                <div className="how-it-works"><span className="how-icon" aria-hidden="true">↗</span><div><strong>What happens next?</strong><p>Your report gets a ticket ID you can use to follow its progress.</p></div></div>
              </aside>
            </div>
            <footer className="page-footer"><span>BUILT FOR BHOPAL</span><span>Better roads start with a signal from you.</span></footer>
          </section>
        )}

        {activeView === 'dashboard' && (
          <section className="page dashboard-page">
            {isCheckingAuthoritySession ? (
              <div className="authority-auth-panel" role="status">Checking authority session…</div>
            ) : !authoritySession ? (
              <div className="authority-auth-panel">
                <div className="eyebrow"><span className="eyebrow-line" /> AUTHORITY ACCESS</div>
                <h1>Sign in to triage reports.</h1>
                <p className="intro-copy">Use your authorized CivicTriage account to review and update road reports.</p>
                <form className="authority-auth-form" onSubmit={(event) => { void signInAuthority(event) }}>
                  <label htmlFor="authority-email">Email address</label>
                  <input id="authority-email" type="email" autoComplete="username" required value={authorityEmail} onChange={(event) => setAuthorityEmail(event.target.value)} disabled={!isSupabaseConfigured || isSigningIn} />
                  <label htmlFor="authority-password">Password</label>
                  <input id="authority-password" type="password" autoComplete="current-password" required value={authorityPassword} onChange={(event) => setAuthorityPassword(event.target.value)} disabled={!isSupabaseConfigured || isSigningIn} />
                  {authorityAuthError && <p className="authority-auth-error" role="alert">{authorityAuthError}</p>}
                  {!isSupabaseConfigured && <p className="authority-auth-help" role="status">Configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the client environment to enable authority sign-in.</p>}
                  <button className="primary-button" type="submit" disabled={!isSupabaseConfigured || isSigningIn}>{isSigningIn ? 'Signing in…' : 'Sign in'}</button>
                </form>
              </div>
            ) : (
              <>
            <div className="dashboard-heading">
              <div><div className="eyebrow"><span className="eyebrow-line" /> MUNICIPAL VIEW</div><h1>Road reports</h1><p className="intro-copy">Review incoming reports and keep the city moving.</p></div>
              <div className="dashboard-actions">
                <div className="live-indicator"><span className="city-dot" /> LIVE OVERVIEW</div>
                <button className="sign-out-button" type="button" onClick={() => { void signOutAuthority() }} disabled={isSigningOut}>{isSigningOut ? 'Signing out…' : 'Sign out'}</button>
              </div>
            </div>
            <div className="kpi-grid">
              <KpiCard label="Total reports" value={tickets.length} tone="ink" icon="↗" />
              <KpiCard label="High severity" value={tickets.filter((ticket) => ticket.severity === 'High').length} tone="red" icon="!" />
              <KpiCard label="In progress" value={tickets.filter((ticket) => ticket.status === 'In Progress').length} tone="blue" icon="↻" />
              <KpiCard label="Resolved" value={tickets.filter((ticket) => ticket.status === 'Resolved').length} tone="green" icon="✓" />
            </div>
            <div className="table-panel">
              <div className="table-heading"><div><span className="step-label">INCOMING & ACTIVE</span><h2>All road reports <span className="count-pill">{filteredTickets.length}</span></h2></div>
                <div className="filters">
                  <label className="sr-only" htmlFor="severity-filter">Filter by severity</label>
                  <select id="severity-filter" value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)}><option>All severities</option><option>High</option><option>Medium</option><option>Low</option></select>
                  <label className="sr-only" htmlFor="status-filter">Filter by status</label>
                  <select id="status-filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option>All statuses</option>{statuses.map((status) => <option key={status}>{status}</option>)}</select>
                </div>
              </div>
              {statusError && <p className="status-error" role="alert">{statusError}</p>}
              <div className="ticket-list">
                {isLoadingTickets ? (
                  <div className="empty-state">Loading reports…</div>
                ) : ticketLoadError ? (
                  <div className="empty-state">Reports will appear here when the backend is available.</div>
                ) : (
                  <>
                    {filteredTickets.map((ticket) => (
                  <article className="ticket-row" key={ticket.id}>
                    <div className="ticket-main">
                      <span className={`severity-marker ${ticket.severity.toLowerCase()}`} />
                      {ticket.photoUrl && <img className="ticket-photo-thumbnail" src={ticket.photoUrl} alt={`Road damage at ${ticket.location}`} loading="lazy" />}
                      <div><div className="ticket-id-line"><strong>{ticket.id}</strong><span className={`severity-pill ${ticket.severity.toLowerCase()}`}>{ticket.severity}</span></div><h3>{ticket.location}</h3><p>{ticket.description}</p></div>
                    </div>
                    <div className="ticket-category"><span className="step-label">DAMAGE TYPE</span><strong>{ticket.damageType}</strong><small>{ticket.reportedAt}</small></div>
                    <div className="ticket-status">
                      <label className="sr-only" htmlFor={`status-${ticket.id}`}>Update status for {ticket.id}</label>
                      <select id={`status-${ticket.id}`} className={`status-select ${ticket.status.toLowerCase().replaceAll(' ', '-')}`} value={ticket.status} disabled={updatingTicketIds.includes(ticket.id)} onChange={(event) => { void updateTicketStatus(ticket.id, event.target.value as TicketStatus) }}>
                        {statuses.map((status) => <option key={status}>{status}</option>)}
                      </select>
                    </div>
                  </article>
                    ))}
                    {filteredTickets.length === 0 && <div className="empty-state">No reports match these filters. Try another selection.</div>}
                  </>
                )}
              </div>
              <p className="sort-note"><span aria-hidden="true">↓</span> Priority sorted · High severity first</p>
            </div>
            <footer className="page-footer"><span>BHOPAL MUNICIPAL TRIAGE</span><span>Internal overview · Public ticket details only</span></footer>
              </>
            )}
          </section>
        )}

        {activeView === 'tracker' && (
          <section className="page tracker-page">
            <div className="tracker-intro">
              <div className="eyebrow"><span className="eyebrow-line" /> PUBLIC TICKET TRACKER</div>
              <h1>Follow the fix.</h1>
              <p className="intro-copy">Enter your ticket ID to see the latest public status of a road report.</p>
              <form className="tracker-search" onSubmit={(event) => event.preventDefault()}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.3 4.3" /></svg>
                <label className="sr-only" htmlFor="ticket-search">Ticket ID</label>
                <input id="ticket-search" value={trackingId} onChange={(event) => setTrackingId(event.target.value)} placeholder="Try CT-2026-001" />
                <button type="submit" className="primary-button">Track report <span aria-hidden="true">↗</span></button>
              </form>
              <div className="sample-tickets"><span>QUICK LOOKUP</span>{tickets.slice(0, 4).map((ticket) => <button key={ticket.id} onClick={() => setTrackingId(ticket.id)}>{ticket.id}</button>)}</div>
            </div>

            <div className="tracker-result">
              {isLoadingTickets ? (
                <div className="empty-state tracker-empty"><span className="empty-search" aria-hidden="true">⌕</span><h2>Loading road reports</h2><p>Ticket details will appear as soon as the server responds.</p></div>
              ) : ticketLoadError ? (
                <div className="empty-state tracker-empty"><span className="empty-search" aria-hidden="true">!</span><h2>Tracker unavailable</h2><p>Reconnect to the CivicTriage server to look up a ticket.</p></div>
              ) : trackedTicket ? (
                <>
                  <div className="tracker-result-heading"><div><span className="step-label">PUBLIC REPORT STATUS</span><h2>{trackedTicket.id}</h2></div><span className={`status-badge ${trackedTicket.status.toLowerCase().replaceAll(' ', '-')}`}><i />{trackedTicket.status}</span></div>
                  <div className="public-location"><span className="location-pin" aria-hidden="true">⌖</span><div><strong>{trackedTicket.location}</strong><small>{trackedTicket.damageType} · Reported {trackedTicket.reportedAt}</small></div></div>
                  {trackedTicket.photoUrl && <img className="tracker-ticket-photo" src={trackedTicket.photoUrl} alt={`Road damage at ${trackedTicket.location}`} loading="lazy" />}
                  <div className="timeline">
                    {statuses.map((status, index) => {
                      const completed = statuses.indexOf(trackedTicket.status) >= index
                      return <div className={`timeline-step ${completed ? 'complete' : ''} ${trackedTicket.status === status ? 'current' : ''}`} key={status}>
                        <span className="timeline-node">{completed ? '✓' : ''}</span><div><strong>{status}</strong>{trackedTicket.status === status && <small>Current status</small>}</div>
                      </div>
                    })}
                  </div>
                  <div className="public-update"><span className="update-icon" aria-hidden="true">i</span><p><strong>Public update</strong><br />{publicStatusCopy(trackedTicket.status)}</p></div>
                  <p className="public-privacy">This tracker shows public report progress only. No personal or contact details are displayed.</p>
                </>
              ) : trackingId.trim() ? (
                <div className="empty-state tracker-empty"><span className="empty-search" aria-hidden="true">⌕</span><h2>We couldn’t find that ticket</h2><p>Check the ID and try again, or choose one of the sample tickets above.</p></div>
              ) : (
                <div className="empty-state tracker-empty"><span className="empty-search" aria-hidden="true">⌕</span><h2>Your report, in the loop.</h2><p>Enter a ticket ID or pick a sample above to view its public progress.</p></div>
              )}
            </div>
            <footer className="page-footer"><span>BUILT FOR BHOPAL</span><span>One clear update at a time.</span></footer>
          </section>
        )}
      </main>
    </div>
  )
}

function KpiCard({ label, value, tone, icon }: { label: string; value: number; tone: string; icon: string }) {
  return <div className={`kpi-card ${tone}`}><span className="kpi-icon" aria-hidden="true">{icon}</span><span className="kpi-label">{label}</span><strong>{String(value).padStart(2, '0')}</strong><span className="kpi-caption">Across Bhopal reports</span></div>
}

function publicStatusCopy(status: TicketStatus) {
  const copy: Record<TicketStatus, string> = {
    Submitted: 'Your report has been received and is waiting for an initial review.',
    'Under Review': 'The report is being reviewed by the road response team.',
    'In Progress': 'A response is underway. The team is working on this road issue.',
    Resolved: 'The road issue has been marked resolved by the response team.',
  }
  return copy[status]
}

export default App
