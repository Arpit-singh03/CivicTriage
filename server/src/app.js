const cors = require('cors')
const express = require('express')
const { assessRoadDamage } = require('./geminiAssessment')
const { createTicket, getAuthenticatedUser, listTickets, updateTicketStatus, uploadTicketPhoto } = require('./ticketStore')

const app = express()
const statuses = ['Submitted', 'Under Review', 'In Progress', 'Resolved']
const maxImageBytes = 5 * 1024 * 1024

app.use(cors())
app.use(express.json({ limit: '8mb' }))

function parseImageData(imageData) {
  if (imageData === undefined) return null
  if (typeof imageData !== 'string') throw new Error('Image data must be a base64 data URL.')

  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(imageData)
  if (!match) throw new Error('Image must be a base64-encoded JPG, PNG, or WebP.')

  const [, rawMimeType, encodedImage] = match
  const mimeType = rawMimeType.toLowerCase()
  const data = Buffer.from(encodedImage, 'base64')
  if (
    !data.length
    || data.length > maxImageBytes
    || data.toString('base64').replace(/=+$/, '') !== encodedImage.replace(/=+$/, '')
  ) {
    throw new Error('Image data is invalid or exceeds the 5 MB limit.')
  }

  const isJpeg = mimeType === 'image/jpeg' && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
  const isPng = mimeType === 'image/png' && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  const isWebp = mimeType === 'image/webp' && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP'

  if (!isJpeg && !isPng && !isWebp) throw new Error('Image data does not match its JPG, PNG, or WebP type.')
  return { mimeType, data: encodedImage }
}

function ticketStorageErrorMessage(error, fallbackMessage) {
  if (error?.code === '42501') {
    return 'Supabase denied access to public.tickets. Grant SELECT, INSERT, and UPDATE to service_role.'
  }
  return fallbackMessage
}

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'civictriage-server' })
})

app.get('/api/tickets', async (req, res) => {
  try {
    return res.json(await listTickets())
  } catch (error) {
    console.error('Failed to fetch tickets:', error)
    return res.status(500).json({ error: ticketStorageErrorMessage(error, 'Failed to load tickets.') })
  }
})

app.post('/api/tickets', async (req, res) => {
  const location = typeof req.body?.location === 'string' ? req.body.location.trim() : ''
  if (!location) {
    return res.status(400).json({ error: 'A non-empty location is required.' })
  }

  const description = typeof req.body.description === 'string' ? req.body.description.trim() : ''
  const photoName = typeof req.body.photoName === 'string' ? req.body.photoName.trim() : ''
  let image
  try {
    image = parseImageData(req.body?.imageData)
  } catch (error) {
    return res.status(400).json({ error: error.message })
  }

  const photoUrlPromise = image ? uploadTicketPhoto(image, photoName) : Promise.resolve(null)
  const preliminaryAssessment = await assessRoadDamage({ location, description, image })
  const photoUrl = await photoUrlPromise
  try {
    const ticket = await createTicket({
      location,
      description,
      photoName,
      photoUrl,
      damageType: preliminaryAssessment.damageType,
      severity: preliminaryAssessment.severity,
      status: 'Submitted',
      createdAt: new Date().toISOString(),
      preliminaryAssessment,
    })

    return res.status(201).json(ticket)
  } catch (error) {
    console.error('Failed to create ticket:', error)
    return res.status(500).json({ error: ticketStorageErrorMessage(error, 'Failed to save the ticket.') })
  }
})

app.patch('/api/tickets/:id/status', async (req, res) => {
  const authorization = req.get('authorization') || ''
  const bearerMatch = /^Bearer\s+(\S+)$/i.exec(authorization.trim())
  if (!bearerMatch) {
    return res.status(401).json({ error: 'A valid Bearer access token is required.' })
  }

  try {
    const user = await getAuthenticatedUser(bearerMatch[1])
    if (!user) {
      return res.status(401).json({ error: 'The access token is invalid or expired.' })
    }
  } catch (error) {
    if (Number(error?.status) >= 400 && Number(error?.status) < 500) {
      return res.status(401).json({ error: 'The access token is invalid or expired.' })
    }

    console.error('Failed to validate authority access token:', error)
    return res.status(503).json({ error: 'Unable to verify the authority access token right now.' })
  }

  const status = typeof req.body?.status === 'string' ? req.body.status.trim() : ''
  if (!statuses.includes(status)) {
    return res.status(400).json({ error: `Status must be one of: ${statuses.join(', ')}.` })
  }

  try {
    const ticket = await updateTicketStatus(req.params.id, status)
    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found.' })
    }

    return res.json(ticket)
  } catch (error) {
    console.error('Failed to update ticket status:', error)
    return res.status(500).json({ error: ticketStorageErrorMessage(error, 'Failed to update ticket status.') })
  }
})

module.exports = app
