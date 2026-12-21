import { keccak256 } from 'ethers';

export const MAX_PDF_BYTES = 8 * 1024 * 1024;
const pdfHeader = new TextEncoder().encode('%PDF-');

export function pdfDigest(bytes) {
  if (bytes.length <= pdfHeader.length || bytes.length > MAX_PDF_BYTES
      || !pdfHeader.every((value, index) => bytes[index] === value)) {
    throw new Error('Sélectionnez un PDF de 8 Mio maximum.');
  }
  return keccak256(bytes);
}

function clean(value, length) {
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text || text.length > length) throw new Error(`Saisissez de 1 à ${length} caractères pour chaque champ.`);
  return text;
}

export async function makeCertificate({ institution, student, award, date, reference = crypto.randomUUID() }) {
  const fields = {
    institution: clean(institution, 120),
    student: clean(student, 80),
    award: clean(award, 150),
    reference: clean(reference, 50),
  };
  const parsed = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime())
      || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('Choisissez une date de délivrance valide.');
  }

  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(fields.award);
  doc.setAuthor(fields.institution);
  const page = doc.addPage([842, 595]);
  const serif = await doc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const navy = rgb(0.10, 0.16, 0.30);
  const gold = rgb(0.65, 0.49, 0.22);
  page.drawRectangle({ x: 24, y: 24, width: 794, height: 547, borderWidth: 2, borderColor: navy });
  page.drawRectangle({ x: 34, y: 34, width: 774, height: 527, borderWidth: 0.6, borderColor: gold });
  page.drawLine({ start: { x: 310, y: 106 }, end: { x: 532, y: 106 }, thickness: 0.8, color: gold });

  function center(text, y, font, initialSize, color = navy) {
    let size = initialSize;
    try {
      const width = font.widthOfTextAtSize(text, size);
      if (width > 680) size *= 680 / width;
      page.drawText(text, { x: (842 - font.widthOfTextAtSize(text, size)) / 2, y, size, font, color });
    } catch {
      throw new Error('Utilisez une graphie latine compatible avec le modèle PDF.');
    }
  }

  center(fields.institution, 498, sans, 17);
  center('Certificat numérique', 392, serif, 42);
  center('délivré à', 342, sans, 16);
  center(fields.student, 286, serif, 36);
  center(fields.award, 220, sans, 21);
  const formatted = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' }).format(parsed);
  center(`Date de délivrance  ·  ${formatted}`, 155, sans, 12);
  center(`Référence  ${fields.reference}`, 74, sans, 10);
  center('Vérifiable via le registre CertiChain', 55, sans, 9, navy);
  return doc.save();
}
