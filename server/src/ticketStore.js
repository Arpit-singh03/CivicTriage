const { randomUUID } = require('node:crypto')
const { createClient } = require('@supabase/supabase-js')

const starterTickets = [
  {
    id: 'CT-2026-001',
    location: 'MP Nagar, Zone 2 · near DB City Mall',
    description: 'A deep pothole in the left lane is forcing two-wheelers into traffic.',
    damageType: 'Pothole',
    severity: 'High',
    status: 'In Progress',
    createdAt: '2026-11-27T04:12:00.000Z',
    preliminaryAssessment: {
      isPreliminary: true,
      damageType: 'Pothole',
      severity: 'High',
      summary: 'A deep road depression is present in a busy traffic lane. Prompt repair is recommended.',
    },
  },
  {
    id: 'CT-2026-002',
    location: 'Arera Colony, E-7 · near Shahpura Lake turn',
    description: 'Several long cracks have spread across the road surface.',
    damageType: 'Surface Cracks',
    severity: 'Medium',
    status: 'Under Review',
    createdAt: '2026-11-27T02:46:00.000Z',
    preliminaryAssessment: {
      isPreliminary: true,
      damageType: 'Surface Cracks',
      severity: 'Medium',
      summary: 'Longitudinal cracks are visible across the road surface. Inspect for widening.',
    },
  },
  {
    id: 'CT-2026-003',
    location: 'Kolar Road · near Danish Kunj Square',
    description: 'Rainwater is collecting in a damaged section near the junction.',
    damageType: 'Waterlogging',
    severity: 'High',
    status: 'Submitted',
    createdAt: '2026-11-26T12:58:00.000Z',
    preliminaryAssessment: {
      isPreliminary: true,
      damageType: 'Waterlogging',
      severity: 'High',
      summary: 'Standing water is reported around a damaged road section. Check drainage promptly.',
    },
  },
  {
    id: 'CT-2026-004',
    location: 'Habibganj · near Rani Kamlapati Station approach',
    description: 'The edge of the road has broken away beside the footpath.',
    damageType: 'Broken Edge',
    severity: 'Low',
    status: 'Resolved',
    createdAt: '2026-11-26T05:35:00.000Z',
    preliminaryAssessment: {
      isPreliminary: true,
      damageType: 'Broken Edge',
      severity: 'Low',
      summary: 'A broken road edge was reported beside the footpath. The section has been patched.',
    },
  },
]

function isMissingOrPlaceholder(value) {
  const normalized = value?.trim().toLowerCase() || ''
  return !normalized
    || normalized.startsWith('your_')
    || normalized.includes('your-project')
    || normalized.includes('placeholder')
    || normalized.includes('example.supabase.co')
    || normalized.startsWith('change_me')
}

function mapSupabaseTicket(row) {
  return {
    id: row.id,
    location: row.location,
    description: row.description || '',
    photoName: row.photo_name || '',
    photoUrl: row.photo_url || null,
    damageType: row.damage_type,
    severity: row.severity,
    status: row.status,
    createdAt: row.created_at,
    preliminaryAssessment: row.preliminary_assessment,
  }
}

function toSupabaseTicket(ticket) {
  return {
    id: ticket.id,
    location: ticket.location,
    description: ticket.description,
    photo_name: ticket.photoName,
    photo_url: ticket.photoUrl || null,
    damage_type: ticket.damageType,
    severity: ticket.severity,
    status: ticket.status,
    created_at: ticket.createdAt,
    preliminary_assessment: ticket.preliminaryAssessment,
  }
}

function nextTicketId(rows) {
  const highest = rows.reduce((max, row) => {
    const match = /^CT-2026-(\d+)$/.exec(row.id || '')
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return `CT-2026-${String(highest + 1).padStart(3, '0')}`
}

function cloneTicket(ticket) {
  return {
    ...ticket,
    preliminaryAssessment: ticket.preliminaryAssessment
      ? { ...ticket.preliminaryAssessment }
      : ticket.preliminaryAssessment,
  }
}

function createTicketStore(supabaseClient = null) {
  const inMemoryTickets = starterTickets.map(cloneTicket)
  let initializationPromise = null

  async function getExistingTicketIds() {
    const pageSize = 1000
    const rows = []
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabaseClient
        .from('tickets')
        .select('id')
        .like('id', 'CT-2026-%')
        .range(offset, offset + pageSize - 1)

      if (error) throw error
      rows.push(...data)
      if (data.length < pageSize) return rows
    }
  }

  async function ensureSupabaseSeeded() {
    if (!supabaseClient) return
    if (!initializationPromise) {
      initializationPromise = (async () => {
        const { data, error } = await supabaseClient
          .from('tickets')
          .select('id')
          .limit(1)

        if (error) throw error
        if (!data.length) {
          const { error: seedError } = await supabaseClient
            .from('tickets')
            .insert(starterTickets.map(toSupabaseTicket))
          if (seedError) throw seedError
        }
      })().catch((error) => {
        initializationPromise = null
        throw error
      })
    }

    await initializationPromise
  }

  async function uploadTicketPhoto(image, photoName) {
    if (!supabaseClient || !image) return null

    const safePhotoName = (photoName || 'road-photo')
      .split(/[\\/]/)
      .pop()
      .replace(/[^a-zA-Z0-9._-]/g, '_')
    const storagePath = `${Date.now()}-${randomUUID()}-${safePhotoName || 'road-photo'}`

    try {
      const storage = supabaseClient.storage.from('ticket-photos')
      const { error } = await storage.upload(
        storagePath,
        Buffer.from(image.data, 'base64'),
        { contentType: image.mimeType, upsert: false },
      )

      if (error) {
        console.error('Failed to upload ticket photo to Supabase Storage:', error)
        return null
      }

      const publicUrl = storage.getPublicUrl(storagePath).data?.publicUrl
      if (!publicUrl) {
        console.error('Supabase Storage returned no public URL for the uploaded ticket photo.')
        return null
      }

      return publicUrl
    } catch (error) {
      console.error('Failed to upload ticket photo to Supabase Storage:', error)
      return null
    }
  }

  async function listTickets() {
    if (!supabaseClient) return inMemoryTickets.map(cloneTicket)

    await ensureSupabaseSeeded()
    const { data, error } = await supabaseClient
      .from('tickets')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) throw error
    return data.map(mapSupabaseTicket)
  }

  async function createTicket(ticket) {
    if (!supabaseClient) {
      const createdTicket = { ...ticket, id: nextTicketId(inMemoryTickets) }
      inMemoryTickets.unshift(createdTicket)
      return cloneTicket(createdTicket)
    }

    await ensureSupabaseSeeded()
    for (let collisionAttempt = 0; collisionAttempt < 3; collisionAttempt += 1) {
      const existingRows = await getExistingTicketIds()
      const createdTicket = { ...ticket, id: nextTicketId(existingRows) }
      const { data, error } = await supabaseClient
        .from('tickets')
        .insert(toSupabaseTicket(createdTicket))
        .select('*')
        .single()

      if (!error) return mapSupabaseTicket(data)
      if (error.code !== '23505' || collisionAttempt === 2) throw error
    }

    throw new Error('Could not generate a unique ticket ID.')
  }

  async function updateTicketStatus(id, status) {
    if (!supabaseClient) {
      const ticket = inMemoryTickets.find((item) => item.id === id)
      if (!ticket) return null
      ticket.status = status
      return cloneTicket(ticket)
    }

    await ensureSupabaseSeeded()
    const { data, error } = await supabaseClient
      .from('tickets')
      .update({ status })
      .eq('id', id)
      .select('*')
      .maybeSingle()

    if (error) throw error
    return data ? mapSupabaseTicket(data) : null
  }

  async function getAuthenticatedUser(accessToken) {
    if (!supabaseClient) return null

    const { data, error } = await supabaseClient.auth.getUser(accessToken)
    if (error) throw error
    return data.user
  }

  return { listTickets, createTicket, updateTicketStatus, uploadTicketPhoto, getAuthenticatedUser }
}

const supabaseUrl = process.env.SUPABASE_URL?.trim() || ''
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || ''
const supabaseClient = isMissingOrPlaceholder(supabaseUrl) || isMissingOrPlaceholder(supabaseServiceRoleKey)
  ? null
  : createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

module.exports = {
  ...createTicketStore(supabaseClient),
  createTicketStore,
}
