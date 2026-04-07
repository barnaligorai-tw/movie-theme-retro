import { jsPDF } from 'jspdf'

export interface RetroPdfSeat {
  index: number
  name: string
  presence: 'present' | 'missed'
}

export interface RetroPdfColumn {
  title: string
  items: string[]
}

export interface RetroPdfTask {
  body: string
  done: boolean
}

export interface RetroPdfPayload {
  movieTitle: string
  exportedAt: string
  seats: RetroPdfSeat[]
  columns: RetroPdfColumn[]
  tasks: RetroPdfTask[]
}

function slugify(s: string): string {
  return pdfSafeText(s)
    .slice(0, 40)
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .toLowerCase() || 'retro'
}

/**
 * jsPDF's built-in Helvetica only supports WinAnsi / Latin-1–style glyphs.
 * Emoji and most Unicode become mojibake (+P, Ø=Ü£, etc.). Normalize first, then drop unsafe chars.
 */
export function pdfSafeText(s: string): string {
  const t = s
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u2018|\u2019|\u201A|\u2032/g, "'")
    .replace(/\u201C|\u201D|\u201E|\u2033/g, '"')
    .replace(/\u2013|\u2212/g, '-')
    .replace(/\u2014/g, '--')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
  let out = ''
  for (const ch of t) {
    const cp = ch.codePointAt(0)!
    if (cp === 0x0a) {
      out += '\n'
      continue
    }
    if (cp < 0x20 || cp === 0x7f) continue
    if (cp <= 0x7e) {
      out += ch
      continue
    }
    if (cp >= 0xa0 && cp <= 0xff) {
      out += ch
      continue
    }
  }
  return out
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .trim()
}

export function exportRetroBoardPdf(data: RetroPdfPayload): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const margin = 44
  const maxW = pageW - margin * 2
  let y = 52

  const ensureSpace = (needed: number) => {
    const h = doc.internal.pageSize.getHeight()
    if (y + needed > h - margin) {
      doc.addPage()
      y = 52
    }
  }

  const addParagraph = (raw: string, fontSize = 10) => {
    const text = pdfSafeText(raw)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(fontSize)
    const lines = doc.splitTextToSize(text || '(…)', maxW)
    const lineH = fontSize * 1.35
    for (const line of lines) {
      ensureSpace(lineH)
      doc.text(line, margin, y)
      y += lineH
    }
  }

  const addHeading = (raw: string, size = 14) => {
    const text = pdfSafeText(raw) || 'Section'
    ensureSpace(size * 2.2)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(size)
    const lines = doc.splitTextToSize(text, maxW)
    const lineH = size * 1.25
    for (const line of lines) {
      ensureSpace(lineH)
      doc.text(line, margin, y)
      y += lineH
    }
    doc.setFont('helvetica', 'normal')
  }

  addHeading('Movie Theme Retro — wrap-up export', 16)
  addParagraph(`Sprint / movie title: ${data.movieTitle}`, 11)
  addParagraph(`Exported: ${data.exportedAt}`, 9)
  y += 8

  addHeading('Theater roll-call (8 seats)', 12)
  addParagraph(
    'Present = in the audience tonight. Missed = "had a scheduling conflict" during the sprint.',
    9
  )
  for (const s of data.seats) {
    const tag = s.presence === 'present' ? '[HERE for the premiere]' : '[MISSED the screening]'
    const label = s.name.trim() ? s.name.trim() : '(empty seat)'
    addParagraph(`Seat ${s.index}: ${label}  ${tag}`, 10)
  }
  y += 6

  for (const col of data.columns) {
    addHeading(col.title, 12)
    if (col.items.length === 0) addParagraph('(none)', 10)
    else {
      for (let i = 0; i < col.items.length; i++) {
        addParagraph(`${i + 1}. ${col.items[i]}`, 10)
      }
    }
    y += 4
  }

  addHeading('Action tracker', 12)
  if (data.tasks.length === 0) addParagraph('(none)', 10)
  else {
    for (const t of data.tasks) {
      const mark = t.done ? '[x]' : '[ ]'
      addParagraph(`${mark} ${t.body}`, 10)
    }
  }

  const fname = `retro-${slugify(data.movieTitle)}-${new Date().toISOString().slice(0, 10)}.pdf`
  doc.save(fname)
}
