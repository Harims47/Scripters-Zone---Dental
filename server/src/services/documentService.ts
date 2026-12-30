import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import path from 'path';
import fs from 'fs';
import { PDF_THEME } from './pdf/pdfTheme';
import {
  ClinicBranding,
  HeadDoctorInput,
  HEAD_DOCTOR_DEFAULTS,
  getClinicBranding,
  getHeadDoctorSignatory,
  formatCurrency,
  formatHumanDate,
  resolveLogoPath,
  cleanDoctorName,
  formatStaffRoleOrName
} from './pdf/clinicBranding';
import {
  initPDFDocument,
  renderClinicHeader,
  renderDocumentTitle,
  renderDocumentMetadata,
  renderPatientInformation,
  renderUnifiedInfoCard,
  renderSectionHeader,
  renderFinancialSummary,
  renderSignatureBlock,
  renderSignatureImage,
  finalizeDocumentWithFooters
} from './pdf/pdfComponents';

export { resolveLogoPath };

export interface PrescriptionData {
  clinicName?: string;
  clinicAddress?: string;
  clinicPhone?: string;
  patientName: string;
  patientId?: string; // accepted in data payload, NEVER exposed on PDF
  patientPhone?: string;
  patientAge?: number | string;
  patientGender?: string;
  visitDate: string;
  visitId?: string; // accepted in data payload, NEVER exposed on PDF
  doctorName?: string;
  doctorRegNo?: string;
  headDoctor?: HeadDoctorInput | null;
  diagnosis?: string;
  notes?: string;
  items: {
    medicineName: string;
    form?: string;
    unit?: string;
    quantity: number;
    dosage?: string;
    duration?: string;
    frequency?: string;
    instructions?: string;
  }[];
}

export interface ReceiptTreatmentItem {
  name: string;
  category?: string;
  notes?: string;
  fee?: number;
  breakdown?: Array<{ label: string; amount: number }>;
}

export interface PreviousVisitDetailItem {
  label: string;
  visitDateLabel?: string;
  reasonForVisit?: string;
  amount: number;
  totalBilled?: number;
  earlierPaid?: number;
  openingPending?: number;
  consultationFee?: number;
  treatmentFee?: number;
  medicineCost?: number;
  discount?: number;
  discountReason?: string;
  treatments?: ReceiptTreatmentItem[];
}

export interface ReceiptData {
  clinicName?: string;
  clinicAddress?: string;
  clinicPhone?: string;
  patientName: string;
  patientAge?: number | string;
  patientGender?: string;
  patientId?: string; // NEVER exposed on PDF
  patientPhone?: string;
  visitId?: string;   // NEVER exposed on PDF
  visitDate: string;
  consultationFee: number;
  treatmentFee?: number;
  medicineCost: number;
  treatments?: ReceiptTreatmentItem[];
  isAudit?: boolean;
  totalAmount: number;
  amountPaid: number;
  priorPaid?: number;
  cumulativePaid?: number;
  balanceDue?: number;
  isPartial?: boolean;
  paymentNumber?: number;
  totalPaymentsCount?: number;
  paymentMethod: string;
  paymentDate: string;
  paymentStatus: string;
  receiptNo: string;
  receivedBy: string;
  doctorName?: string;
  doctorRegNo?: string;
  headDoctor?: HeadDoctorInput | null;
  paymentNotes?: string;
  discount?: number;
  discountReason?: string;
  previousBilledAmount?: number;
  earlierPaidAmount?: number;
  paidThisVisitAmount?: number;
  totalPaidOverall?: number;
  previousPendingAmount?: number;
  previousPendingDetails?: PreviousVisitDetailItem[];
  paymentBreakdown?: Array<{
    receiptNo: string;
    date: string;
    method: string;
    amount: number;
    notes?: string;
  }>;
}

export interface InvoiceData {
  clinicName?: string;
  clinicAddress?: string;
  clinicPhone?: string;
  invoiceNumber: string;
  visitId?: string;   // NEVER exposed on PDF
  visitDate: string;
  patientName: string;
  patientAge?: number | string;
  patientGender?: string;
  patientId?: string; // NEVER exposed on PDF
  patientPhone?: string;
  doctorName?: string;
  doctorRegNo?: string;
  headDoctor?: HeadDoctorInput | null;
  consultationFee: number;
  treatmentFee: number;
  medicineCost: number;
  discount?: number;
  discountReason?: string;
  subtotal?: number;
  roundOff?: number;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
  status: string;
  treatments?: {
    name: string;
    category?: string;
    notes?: string;
    fee?: number;
    breakdown?: Array<{ label: string; amount: number }>;
  }[];
  medicines?: {
    name: string;
    quantity: number;
    unitPrice: number;
    total: number;
  }[];
  payments?: {
    receiptNo: string;
    date: string;
    method: string;
    amount: number;
    notes?: string;
  }[];
  previousBilledAmount?: number;
  earlierPaidAmount?: number;
  paidThisVisitAmount?: number;
  previousPendingAmount?: number;
  previousPendingDetails?: PreviousVisitDetailItem[];
}

export interface PurchaseOrderData {
  clinicName?: string;
  orderNumber: string;
  orderDate: string;
  supplierName: string;
  supplierEmail?: string;
  supplierPhone?: string;
  items: {
    medicineName: string;
    quantity: number;
    unitPrice: number;
    total: number;
  }[];
  totalAmount: number;
  expectedDate?: string;
  notes?: string;
}

export interface ReimbursementPDFData {
  documentNumber: string;
  documentDate: string;
  subject: string;
  content: string;
  treatmentDescription?: string | null;
  amount?: number | null;
  patientName: string;
  patientAge?: number | string | null;
  patientGender?: string | null;
  patientPhone?: string | null;
  doctorName?: string | null;
  doctorRegNo?: string | null;
  headDoctor?: HeadDoctorInput | null;
  clinicName?: string | null;
  clinicAddress?: string | null;
  clinicPhone?: string | null;
}

// ══════════════════════════════════════════════════════════════════════════
// 1. PRESCRIPTION PDF GENERATOR
// ══════════════════════════════════════════════════════════════════════════
export const generatePrescriptionPDF = async (data: PrescriptionData): Promise<Buffer> => {
  const branding = getClinicBranding({
    name: data.clinicName,
    address: data.clinicAddress,
    phone: data.clinicPhone
  });

  // Generate Google Maps QR Code for clinic location
  const clinicQuery = `${branding.name}, ${branding.address || 'Gobichettipalayam'}`;
  const mapsUrl = `https://maps.google.com/?q=${encodeURIComponent(clinicQuery)}`;
  let qrBuffer: Buffer | null = null;
  try {
    qrBuffer = await QRCode.toBuffer(mapsUrl, {
      width: 180,
      margin: 1,
      color: {
        dark: '#1E3A8A', // Brand navy color
        light: '#FFFFFF'
      }
    });
  } catch (err) {
    console.error('Failed to generate clinic QR code for prescription:', err);
  }

  return new Promise((resolve, reject) => {
    const doc = initPDFDocument({ size: 'A4', margin: 0 });
    const buffers: Buffer[] = [];

    doc.on('data', buffers.push.bind(buffers));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);

    const margin = 32;
    let currentY = renderClinicHeader(doc, branding, { margin, y: 12, fontSize: 11 });

    // Document Title Banner with Rx Accent Badge
    currentY = renderDocumentTitle(
      doc,
      'MEDICAL PRESCRIPTION',
      undefined,
      { text: 'Rx', color: PDF_THEME.colors.primaryTeal, bg: PDF_THEME.colors.headerBg },
      currentY,
      margin,
      16.5
    );
    currentY += 6;

    const docName = data.doctorName && data.doctorName !== 'Doctor' && data.doctorName !== 'N/A'
      ? cleanDoctorName(data.doctorName)
      : HEAD_DOCTOR_DEFAULTS.name;

// Unified Info Card — strictly authentic clinical metadata (no dummy departments or fabricated values)
const patientItems = [
  { label: 'Patient Name :', value: data.patientName },
  { label: 'Age :', value: data.patientAge ? `${data.patientAge} Yrs` : '—' },
  { label: 'Gender :', value: data.patientGender || '—' },
  { label: 'Phone No :', value: data.patientPhone || '—' }
];

const metaItems: { label: string; value: string }[] = [
  { label: 'Prescription Date :', value: formatHumanDate(data.visitDate) },
      { label: 'Doctor In-Charge :', value: docName }
];

if (data.diagnosis && data.diagnosis.trim()) {
  metaItems.push({ label: 'Chief Complaint :', value: data.diagnosis.trim() });
}

currentY = renderUnifiedInfoCard(doc, {
  leftItems: patientItems,
  rightItems: metaItems,
  y: currentY,
  margin,
  fontSize: 10.5,
  lineHeight: 16.5
});
currentY += 8;

const NO_DURATION_AND_MEAL_FORM_REGEX = /\b(gel|ointment|cream|paste|injection|inj|tube|strip|box|other|toothbrush|tooth\s*brush|brush|toothpaste|floss)\b/i;
const NON_PILL_SUBLABEL_REGEX = /\b(gel|ointment|cream|paste|injection|inj|tube|strip|box|other|toothbrush|tooth\s*brush|brush|toothpaste|floss|syrup|liquid|mouthwash|rinse|suspension|solution|drops?|sachet|ml)\b/i;

const formatSimplePrescriptionItem = (item: {
  form?: string;
  unit?: string;
  dosage?: string;
  frequency?: string;
  instructions?: string;
}): { schedule: string; doseSubLabel: string; foodTiming: string; foodTamil: string } => {
  const instRaw = (item.instructions || '').trim();
  const inst = instRaw.toLowerCase();
  const freq = (item.frequency || '').trim().toLowerCase();
  const formRaw = (item.form || '').trim();
  const dosageRaw = (item.dosage || '').trim();
  const typeSource = formRaw || dosageRaw;

  // Oral Tablets & Capsules have countable unit quantities inside M - A - N (e.g. ½ - 0 - ½ or 2 - 0 - 2).
  // Syrup, Liquid, Mouthwash, and hyphen-group forms show (Form) sub-label below schedule.
  const combinedSource = `${formRaw} ${dosageRaw}`.trim();
  const isNonPillForm = Boolean(combinedSource && NON_PILL_SUBLABEL_REGEX.test(combinedSource));
  const isCountablePill = !isNonPillForm && /\b(tablet|tablets|tab|capsule|capsules|cap)\b/i.test(combinedSource);
  let unit = '1';
  let doseSubLabel = '';

  if (isCountablePill) {
    if (/½|0\.5/.test(dosageRaw)) {
      unit = '½';
    } else if (/1½|1\.5/.test(dosageRaw)) {
      unit = '1½';
    } else {
      const numMatch = dosageRaw.match(/^(\d+)/);
      if (numMatch) {
        unit = numMatch[1];
      }
    }
  } else if (typeSource && isNonPillForm) {
    const cleanSub = dosageRaw && !/^1\s*(unit)?$/i.test(dosageRaw) && !/\b(tablet|capsule)\b/i.test(dosageRaw)
      ? dosageRaw
      : formRaw;
    if (cleanSub) {
      doseSubLabel = `(${cleanSub})`;
    }
  }

  let hasM = /\b(breakfast|morning)\b/.test(inst);
  let hasA = /\b(lunch|afternoon|noon)\b/.test(inst);
  let hasN = /\b(dinner|night|bedtime)\b/.test(inst);
  const isSOS = /\b(sos|as needed)\b/.test(inst) || /\b(sos|as needed)\b/.test(freq);

  if (!hasM && !hasA && !hasN) {
    if (/\b(thrice|three|3\s*times|tds)\b/.test(freq)) {
      hasM = true;
      hasA = true;
      hasN = true;
    } else if (/\b(twice|two|2\s*times|bd)\b/.test(freq)) {
      hasM = true;
      hasN = true;
    } else if (/\b(bedtime|hs|night)\b/.test(freq)) {
      hasN = true;
    } else if (/\b(once|1\s*time|od)\b/.test(freq)) {
      hasM = true;
    } else {
      const patternMatch = freq.match(/(\d+|½)\s*[-–]\s*(\d+|½)\s*[-–]\s*(\d+|½)/);
      if (patternMatch) {
        const isBeforePat = /\bbefore\b/.test(inst);
        const isAfterPat = /\bafter\b/.test(inst);
        return {
          schedule: `${patternMatch[1]} - ${patternMatch[2]} - ${patternMatch[3]}`,
          doseSubLabel,
          foodTiming: isBeforePat ? 'Before Food' : isAfterPat ? 'After Food' : '-',
          foodTamil: isBeforePat ? 'உணவுக்கு முன்' : isAfterPat ? 'உணவுக்குப் பின்' : ''
        };
      }
    }
  }

  let schedule = '-';
  if (hasM || hasA || hasN) {
    schedule = `${hasM ? unit : '0'} - ${hasA ? unit : '0'} - ${hasN ? unit : '0'}`;
    if (isSOS) schedule += ' (SOS)';
  } else if (isSOS) {
    schedule = 'When Needed';
  } else if (/\b(four|4\s*times|qds)\b/.test(freq)) {
    schedule = `${unit} - ${unit} - ${unit} - ${unit}`;
  } else if (freq) {
    schedule = item.frequency!.trim();
  }

  // Only show "(Form)" sub-label when an actual dosing schedule is printed (never under "-")
  if (schedule === '-') {
    doseSubLabel = '';
  }

  const hasBefore = /\bbefore\b/.test(inst);
  const hasAfter = /\bafter\b/.test(inst);
  const hasBedtime = /\bbedtime\b/.test(inst);

  let foodTiming = '-';
  let foodTamil = '';
  if (hasBefore && hasAfter) {
    foodTiming = 'Before & After Food';
    foodTamil = 'உணவுக்கு முன் / பின்';
  } else if (hasBefore) {
    foodTiming = 'Before Food';
    foodTamil = 'உணவுக்கு முன்';
  } else if (hasAfter) {
    foodTiming = 'After Food';
    foodTamil = 'உணவுக்குப் பின்';
  } else if (hasBedtime) {
    foodTiming = 'At Bedtime';
    foodTamil = 'தூங்கும் முன்';
  } else if (isSOS) {
    foodTiming = 'If Needed';
    foodTamil = 'தேவைப்பட்டால்';
  } else if (instRaw) {
    foodTiming = instRaw;
    foodTamil = '';
  }

  return { schedule, doseSubLabel, foodTiming, foodTamil };
};

// Prescribed Medicines Section Header
currentY = renderSectionHeader(doc, 'PRESCRIBED MEDICINES (Rx)', currentY, margin, 11.5);
currentY += 4;

const tableTop = currentY;
const tableWidth = doc.page.width - margin * 2;

// 6-column layout with bilingual headers and QTY after DAYS
const colW = {
  num: 24,
  medicine: tableWidth - 24 - 112 - 114 - 56 - 52,
  schedule: 112,
  food: 114,
  duration: 56,
  qty: 52
};

const drawRxTableHeader = (atY: number) => {
  doc.fillColor(PDF_THEME.colors.headerBg).rect(margin, atY, tableWidth, 40).fill();
  doc.rect(margin, atY, tableWidth, 40).lineWidth(0.6).strokeColor(PDF_THEME.colors.border).stroke();

  doc.font(PDF_THEME.fonts.bold).fontSize(9.5).fillColor(PDF_THEME.colors.primaryNavy);
  doc.text('#', margin + 7, atY + 14, { width: colW.num });

  const medHdrX = margin + colW.num + 5;
  doc.text('MEDICINE NAME', medHdrX, atY + 6, { width: colW.medicine - 6 });
  doc.font(PDF_THEME.fonts.tamilBold).fontSize(8).fillColor('#334155')
    .text('(மருந்து)', medHdrX, atY + 21, { width: colW.medicine - 6 });

  const schedHdrX = margin + colW.num + colW.medicine + 2;
  doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.primaryNavy)
    .text('MOR - AFT - NGT', schedHdrX, atY + 6, { width: colW.schedule - 4, align: 'center' });
  doc.font(PDF_THEME.fonts.tamilBold).fontSize(7.5).fillColor('#334155')
    .text('(காலை - மதியம் - இரவு)', schedHdrX, atY + 21, { width: colW.schedule - 4, align: 'center' });

  const foodHdrX = margin + colW.num + colW.medicine + colW.schedule + 2;
  doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.primaryNavy)
    .text('FOOD TIMING', foodHdrX, atY + 6, { width: colW.food - 4, align: 'center' });
  doc.font(PDF_THEME.fonts.tamilBold).fontSize(8).fillColor('#334155')
    .text('(உணவு நேரம்)', foodHdrX, atY + 21, { width: colW.food - 4, align: 'center' });

  const durHdrX = margin + colW.num + colW.medicine + colW.schedule + colW.food + 2;
  doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.primaryNavy)
    .text('DAYS', durHdrX, atY + 6, { width: colW.duration - 4, align: 'center' });
  doc.font(PDF_THEME.fonts.tamilBold).fontSize(8).fillColor('#334155')
    .text('(நாட்கள்)', durHdrX, atY + 21, { width: colW.duration - 4, align: 'center' });

  const qtyHdrX = margin + colW.num + colW.medicine + colW.schedule + colW.food + colW.duration + 2;
  doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.primaryNavy)
    .text('QTY', qtyHdrX, atY + 6, { width: colW.qty - 4, align: 'center' });
  doc.font(PDF_THEME.fonts.tamilBold).fontSize(8).fillColor('#334155')
    .text('(அளவு)', qtyHdrX, atY + 21, { width: colW.qty - 4, align: 'center' });
};

drawRxTableHeader(tableTop);

let rowY = tableTop + 40;

if (!data.items || data.items.length === 0) {
  doc.fillColor(PDF_THEME.colors.bgWhite).rect(margin, rowY, tableWidth, 40).fill();
  doc.rect(margin, rowY, tableWidth, 40).lineWidth(0.5).strokeColor(PDF_THEME.colors.borderLight).stroke();
  doc.font(PDF_THEME.fonts.regular).fontSize(10).fillColor(PDF_THEME.colors.textMuted)
    .text('No prescribed medicines recorded for this consultation.', margin + 14, rowY + 13, { width: tableWidth - 28, align: 'center' });
  rowY += 40;
} else {
  data.items.forEach((item, idx) => {
    const { schedule, doseSubLabel, foodTiming, foodTamil } = formatSimplePrescriptionItem(item);
    const tamilBracket = foodTamil ? `(${foodTamil})` : '';
    const typeSource = `${item.form || ''} ${item.dosage || ''}`.trim();
    const isNoDurationItem = Boolean(typeSource && NO_DURATION_AND_MEAL_FORM_REGEX.test(typeSource));
    const durMatch = (item.duration || '').match(/\d+/);
    const daysValue = isNoDurationItem ? '-' : (durMatch ? durMatch[0] : (item.duration || '-'));
    const qtyValue = item.quantity !== undefined && item.quantity !== null && Number(item.quantity) > 0
      ? String(item.quantity)
      : '-';

    doc.font(PDF_THEME.fonts.bold).fontSize(10.5);
    const medH = doc.heightOfString(item.medicineName || '', { width: colW.medicine - 8 });
    doc.font(PDF_THEME.fonts.bold).fontSize(12);
    const schedTextH = doc.heightOfString(schedule, { width: colW.schedule - 6 });
    const schedH = doseSubLabel ? schedTextH + 11 : schedTextH;
    const foodH = tamilBracket ? 28 : 15;

    doc.font(PDF_THEME.fonts.regular).fontSize(10.5);
    const durH = doc.heightOfString(daysValue, { width: colW.duration - 6 });
    const rowH = Math.max(33, Math.ceil(Math.max(medH, schedH, foodH, durH) + 8));

    // Auto page break if table exceeds printable page area
    if (rowY + rowH > doc.page.height - 65) {
      doc.addPage();
      rowY = margin + 20;
      drawRxTableHeader(rowY);
      rowY += 40;
    }

    // Row background and outer border
    doc.fillColor(idx % 2 === 0 ? PDF_THEME.colors.bgWhite : PDF_THEME.colors.bgLight).rect(margin, rowY, tableWidth, rowH).fill();
    doc.rect(margin, rowY, tableWidth, rowH).lineWidth(0.4).strokeColor(PDF_THEME.colors.borderLight).stroke();

    // 1. Row Index
    doc.font(PDF_THEME.fonts.regular).fontSize(10).fillColor(PDF_THEME.colors.textMuted)
      .text(String(idx + 1), margin + 7, rowY + 11, { width: colW.num });

    // 2. Medicine Name
    const medX = margin + colW.num + 5;
    const medTopY = medH > 18 ? rowY + 6 : rowY + 11;
    doc.font(PDF_THEME.fonts.bold).fontSize(10.5).fillColor(PDF_THEME.colors.textDark)
      .text(item.medicineName, medX, medTopY, { width: colW.medicine - 8 });

    // 3. Simple M-A-N Schedule (e.g. "1 - 0 - 1" + non-pill dose sub-label like "(5 ml)", "(2 Drops)", "(Injection)")
    const schedX = margin + colW.num + colW.medicine + 2;
    if (doseSubLabel) {
      doc.font(PDF_THEME.fonts.bold).fontSize(11.5).fillColor(PDF_THEME.colors.primaryNavy)
        .text(schedule, schedX, rowY + 5, { width: colW.schedule - 4, align: 'center' });
      doc.font(PDF_THEME.fonts.regular).fontSize(8).fillColor(PDF_THEME.colors.textMuted)
        .text(doseSubLabel, schedX, rowY + 19, { width: colW.schedule - 4, align: 'center' });
    } else {
      doc.font(PDF_THEME.fonts.bold).fontSize(12).fillColor(PDF_THEME.colors.primaryNavy)
        .text(schedule, schedX, rowY + 10, { width: colW.schedule - 4, align: 'center' });
    }

    // 4. Simple Food Timing (English on line 1, Tamil in brackets on next line)
    const foodX = margin + colW.num + colW.medicine + colW.schedule + 2;
    const foodColInnerW = colW.food - 4;
    const isNeutralFood = foodTiming === '-' || foodTiming === '—';
    const isBeforeFood = /before/i.test(foodTiming) && !/after/i.test(foodTiming);
    const foodColor = isNeutralFood
      ? PDF_THEME.colors.textMuted
      : isBeforeFood
        ? PDF_THEME.colors.statusPartial
        : PDF_THEME.colors.statusPaid;

    if (tamilBracket) {
      doc.font(PDF_THEME.fonts.bold).fontSize(9.5).fillColor(foodColor)
        .text(foodTiming, foodX, rowY + 5, { width: foodColInnerW, align: 'center' });
      doc.font(PDF_THEME.fonts.tamilRegular).fontSize(8.5).fillColor(PDF_THEME.colors.textMuted)
        .text(tamilBracket, foodX, rowY + 18, { width: foodColInnerW, align: 'center' });
    } else {
      doc.font(PDF_THEME.fonts.bold).fontSize(9.5).fillColor(foodColor)
        .text(foodTiming, foodX, rowY + 11, { width: foodColInnerW, align: 'center' });
    }

    // 5. Duration (Numeric days only)
    const durX = margin + colW.num + colW.medicine + colW.schedule + colW.food + 2;
    doc.font(PDF_THEME.fonts.bold).fontSize(10.5).fillColor(PDF_THEME.colors.textDark)
      .text(daysValue, durX, rowY + 11, { width: colW.duration - 4, align: 'center' });

    // 6. Prescribed Quantity
    const qtyX = margin + colW.num + colW.medicine + colW.schedule + colW.food + colW.duration + 2;
    doc.font(PDF_THEME.fonts.bold).fontSize(10.5).fillColor(PDF_THEME.colors.textDark)
      .text(qtyValue, qtyX, rowY + 11, { width: colW.qty - 4, align: 'center' });

    rowY += rowH;
  });
}

currentY = rowY + 6;

// ── Lower Row 1: Full-width 2-Column Advice Card (Left: English | Right: Tamil) ──
const adviceGap = 16;
const adviceHalfW = (tableWidth - adviceGap) / 2;
const adviceTextW = adviceHalfW - 26; // accounts for left pad + bullet indent

const standardAdviceEn = [
  'Take medications strictly at prescribed timings (Before/After meals as indicated).',
  'Complete the full course of prescribed medicines. Do not stop early without advice.',
  'In case of any allergy, rash, or unusual symptom, discontinue and contact clinic.',
  'Maintain proper oral hygiene: brush twice daily and rinse mouth thoroughly after meals.'
];

const standardAdviceTa = [
  'பரிந்துரைக்கப்பட்ட நேரத்தில் (உணவுக்கு முன் / பின் குறிப்பிட்டபடி) தவறாமல் மருந்துகளை எடுத்துக்கொள்ளவும்.',
  'மருத்துவர் கூறிய நாட்கள் முழுவதும் மருந்துகளைத் தொடர்ந்து உட்கொள்ளவும்; இடையில் நிறுத்த வேண்டாம்.',
  'ஒவ்வாமை, தடிப்பு அல்லது அசாதாரண அறிகுறிகள் தென்பட்டால் உடனடியாக மருந்தை நிறுத்தி மருத்துவமனையைத் தொடர்பு கொள்ளவும்.',
  'தினமும் இருமுறை பல் துலக்கி, உணவுக்குப் பின் நன்றாக வாய் கொப்பளித்து வாய் சுகாதாரத்தைப் பேணவும்.'
];

const adviceLineGap = 1.1;
const adviceBulletGap = 2.5;

let leftNeededH = 26;
if (data.notes && data.notes.trim()) {
  doc.font(PDF_THEME.fonts.bold).fontSize(9);
  leftNeededH += doc.heightOfString(`Clinical Note: "${data.notes.trim()}"`, { width: adviceTextW, lineGap: adviceLineGap }) + adviceBulletGap;
}
doc.font(PDF_THEME.fonts.regular).fontSize(9);
for (const line of standardAdviceEn) {
  leftNeededH += doc.heightOfString(line, { width: adviceTextW, lineGap: adviceLineGap }) + adviceBulletGap;
}

let rightNeededH = 26;
doc.font(PDF_THEME.fonts.tamilRegular).fontSize(8.5);
for (const line of standardAdviceTa) {
  rightNeededH += doc.heightOfString(line, { width: adviceTextW, lineGap: adviceLineGap }) + adviceBulletGap;
}

const adviceCardH = Math.max(104, Math.ceil(Math.max(leftNeededH, rightNeededH) - 4));
const footerSafeBottomY = doc.page.height - 40;

if (currentY + adviceCardH > footerSafeBottomY) {
  doc.addPage();
  currentY = margin + 16;
}

const adviceY = currentY;
doc.fillColor(PDF_THEME.colors.bgLight).rect(margin, adviceY, tableWidth, adviceCardH).fill();
doc.rect(margin, adviceY, tableWidth, adviceCardH).lineWidth(0.5).strokeColor(PDF_THEME.colors.borderLight).stroke();

// Center vertical divider inside Advice Card
const adviceDividerX = margin + adviceHalfW + adviceGap / 2;
doc.moveTo(adviceDividerX, adviceY + 8)
  .lineTo(adviceDividerX, adviceY + adviceCardH - 8)
  .lineWidth(0.5)
  .strokeColor(PDF_THEME.colors.borderLight)
  .stroke();

// Left Column: English Advice
const leftAdvX = margin + 10;
doc.font(PDF_THEME.fonts.bold).fontSize(10).fillColor(PDF_THEME.colors.primaryNavy)
  .text('ADVICE & GENERAL INSTRUCTIONS', leftAdvX, adviceY + 8, { width: adviceHalfW - 14 });

let curLeftAdvY = adviceY + 25;
if (data.notes && data.notes.trim()) {
  const noteStr = `Clinical Note: "${data.notes.trim()}"`;
  doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.primaryNavy);
  doc.text('•', leftAdvX, curLeftAdvY, { width: 8 });
  doc.text(noteStr, leftAdvX + 9, curLeftAdvY, { width: adviceTextW, lineGap: adviceLineGap });
  curLeftAdvY += doc.heightOfString(noteStr, { width: adviceTextW, lineGap: adviceLineGap }) + adviceBulletGap;
}

doc.font(PDF_THEME.fonts.regular).fontSize(9).fillColor('#334155');
for (const line of standardAdviceEn) {
  doc.text('•', leftAdvX, curLeftAdvY, { width: 8 });
  doc.text(line, leftAdvX + 9, curLeftAdvY, { width: adviceTextW, lineGap: adviceLineGap });
  curLeftAdvY += doc.heightOfString(line, { width: adviceTextW, lineGap: adviceLineGap }) + adviceBulletGap;
}

// Right Column: Tamil Advice (single-line bold heading, larger readable body)
const rightAdvX = margin + adviceHalfW + adviceGap + 2;
doc.font(PDF_THEME.fonts.tamilBold).fontSize(9).fillColor(PDF_THEME.colors.primaryNavy)
  .text('அறிவுரைகள் & பொது வழிகாட்டுதல்கள்', rightAdvX, adviceY + 7, { width: adviceHalfW - 10 });

let curRightAdvY = adviceY + 25;
for (const line of standardAdviceTa) {
  doc.font(PDF_THEME.fonts.regular).fontSize(9).fillColor('#334155')
    .text('•', rightAdvX, curRightAdvY - 1.5, { width: 8 });
  doc.font(PDF_THEME.fonts.tamilRegular).fontSize(8.5).fillColor('#334155')
    .text(line, rightAdvX + 9, curRightAdvY, { width: adviceTextW, lineGap: adviceLineGap });
  curRightAdvY += doc.heightOfString(line, { width: adviceTextW, lineGap: adviceLineGap }) + adviceBulletGap;
}

currentY = adviceY + adviceCardH + 6;

// ── Lower Row 2: 3-Column Row (Location QR | Clinic Seal | Authorized Signatory) ──
const row2H = 108;
if (currentY + row2H > footerSafeBottomY) {
  doc.addPage();
  currentY = margin + 16;
}
// Anchor Row 2 cleanly at bottom above footer when extra space remains on page 1
const row2Y = Math.max(currentY, Math.min(footerSafeBottomY - row2H, currentY + 4));

const colGapRow2 = 12;
const locColW = 134;
const sealColW = 176;
const sigColW = tableWidth - locColW - sealColW - colGapRow2 * 2;

// 1. Left Column: Clinic Location QR
doc.fillColor(PDF_THEME.colors.bgLight).rect(margin, row2Y, locColW, row2H).fill();
doc.rect(margin, row2Y, locColW, row2H).lineWidth(0.5).strokeColor(PDF_THEME.colors.borderLight).stroke();

doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.primaryNavy)
  .text('CLINIC LOCATION', margin, row2Y + 5, { width: locColW, align: 'center' });

if (qrBuffer) {
  const qrSize = 60;
  const imgX = margin + (locColW - qrSize) / 2;
  const imgY = row2Y + 16;
  doc.image(qrBuffer, imgX, imgY, { width: qrSize, height: qrSize });
}

doc.font(PDF_THEME.fonts.bold).fontSize(7.5).fillColor(PDF_THEME.colors.primaryTeal)
  .text('SCAN FOR GOOGLE LOCATION', margin + 6, row2Y + 81, { width: locColW - 12, align: 'center', lineGap: 1 });

// 2. Center Column: Clinic Seal Placeholder
const rxSealX = margin + locColW + colGapRow2;
doc.save();
doc.dash(4, { space: 3 });
doc.rect(rxSealX, row2Y, sealColW, row2H).lineWidth(0.8).strokeColor(PDF_THEME.colors.border).stroke();
doc.undash();
doc.restore();

doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.textLight)
  .text('CLINIC SEAL', rxSealX, row2Y + (row2H / 2) - 5, { width: sealColW, align: 'center' });

// 3. Right Column: Authorized Signatory Block
const sigX = rxSealX + sealColW + colGapRow2;

doc.font(PDF_THEME.fonts.bold).fontSize(10).fillColor(PDF_THEME.colors.textMuted)
  .text('Authorized Signatory', sigX, row2Y + 1, { width: sigColW, align: 'right' });

const sigLineY = row2Y + 42;

// Render digital signature image right above the signature line
renderSignatureImage(doc, sigX + sigColW, sigLineY, 160, 33);

doc.moveTo(sigX + 10, sigLineY).lineTo(sigX + sigColW, sigLineY).lineWidth(0.7).strokeColor(PDF_THEME.colors.border).stroke();

const headSig = getHeadDoctorSignatory(branding, data.headDoctor);

doc.font(PDF_THEME.fonts.bold).fontSize(10.5).fillColor(PDF_THEME.colors.primaryNavy)
  .text(headSig.name, sigX, sigLineY + 4, { width: sigColW, align: 'right' });

let sigDetailY = sigLineY + 17;
doc.font(PDF_THEME.fonts.regular).fontSize(9).fillColor(PDF_THEME.colors.textMuted)
  .text(headSig.title, sigX, sigDetailY, { width: sigColW, align: 'right' });
sigDetailY += 10.5;
doc.text(`Reg. No: ${headSig.regNo}`, sigX, sigDetailY, { width: sigColW, align: 'right' });
sigDetailY += 10.5;
doc.text(headSig.clinicName, sigX, sigDetailY, { width: sigColW, align: 'right' });
sigDetailY += 10.5;

if (headSig.phone) {
  doc.font(PDF_THEME.fonts.regular).fontSize(9).fillColor(PDF_THEME.colors.textMuted)
    .text(`Ph: ${headSig.phone}`, sigX, sigDetailY, { width: sigColW, align: 'right' });
}

  // Finalize with two-pass footers (Clinic info, disclaimer & Page X of Y)
  finalizeDocumentWithFooters(doc, branding, {
    disclaimer: 'This prescription is valid under registered medical/dental supervision. Please adhere strictly to prescribed dosages.',
    margin,
    fontSize: 8.5
  });

  doc.end();
});
};

// ══════════════════════════════════════════════════════════════════════════
// 2. RECEIPT PDF GENERATOR
// ══════════════════════════════════════════════════════════════════════════
export const generateReceiptPDF = (data: ReceiptData): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    const doc = initPDFDocument({ size: 'A4', margin: 0 });
    const buffers: Buffer[] = [];

    doc.on('data', buffers.push.bind(buffers));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);

    const branding = getClinicBranding({
      name: data.clinicName,
      address: data.clinicAddress,
      phone: data.clinicPhone
    });

    const margin = 32;
    let currentY = renderClinicHeader(doc, branding, { margin, y: 12, fontSize: 11 });

    const isNilPayment = data.amountPaid === 0 && data.totalAmount === 0;
    const isPartialPayment = !isNilPayment && ((data.balanceDue !== undefined && data.balanceDue > 0) || data.isPartial);
    const badgeText = isNilPayment ? 'NIL PAID' : (isPartialPayment ? 'PARTIAL PAYMENT' : 'PAID (SETTLED)');
    const badgeColor = isNilPayment
      ? PDF_THEME.colors.statusNil
      : isPartialPayment
        ? PDF_THEME.colors.statusPartial
        : PDF_THEME.colors.statusPaid;
    const badgeBg = isNilPayment
      ? PDF_THEME.colors.statusNilBg
      : isPartialPayment
        ? PDF_THEME.colors.statusPartialBg
        : PDF_THEME.colors.statusPaidBg;

    // Document Title Banner with Dynamic Badge
    currentY = renderDocumentTitle(
      doc,
      'OFFICIAL PAYMENT RECEIPT',
      undefined,
      { text: badgeText, color: badgeColor, bg: badgeBg },
      currentY,
      margin,
      16.5
    );
    currentY += 6;

    const docName = data.doctorName && data.doctorName !== 'Doctor' && data.doctorName !== 'N/A'
      ? cleanDoctorName(data.doctorName)
      : 'Dr. N MOHAMED RAFI B D S';

    const receiptType = data.totalPaymentsCount && data.totalPaymentsCount > 1
      ? `Installment ${data.paymentNumber || 1} of ${data.totalPaymentsCount}`
      : (isNilPayment ? 'Nil Paid (Zero Payable)' : isPartialPayment ? 'Partial Installment' : 'Full Payment');

    // Perfectly balanced 5-item symmetrical columns
    const patientItems = [
      { label: 'Patient Name :', value: data.patientName },
      { label: 'Age :', value: data.patientAge ? `${data.patientAge} Yrs` : '—' },
      { label: 'Gender :', value: data.patientGender || '—' },
      { label: 'Phone No :', value: data.patientPhone || '—' },
      { label: 'Doctor In-Charge :', value: docName }
    ];

    const metaItems = [
      { label: 'Receipt No :', value: data.receiptNo },
      { label: 'Payment Date :', value: formatHumanDate(data.paymentDate) },
      { label: 'Payment Type :', value: receiptType },
      { label: 'Payment Method :', value: data.paymentMethod || 'Cash' },
      { label: 'Received By :', value: formatStaffRoleOrName(data.receivedBy) }
    ];

    currentY = renderUnifiedInfoCard(doc, {
      leftItems: patientItems,
      rightItems: metaItems,
      y: currentY,
      margin,
      fontSize: 10.5,
      lineHeight: 17.5
    });
    currentY += 10;

    // Billing Details Table with proper spacing
    currentY = renderSectionHeader(doc, 'BILLING & VISIT CHARGES BREAKDOWN', currentY, margin, 11.5);
    currentY += 3;

    const tableTop = currentY;
    const tableWidth = doc.page.width - margin * 2;
    const colW = {
      num: 36,
      desc: tableWidth - 36 - 135,
      amount: 135
    };

    // Table Header
    const drawReceiptTableHeader = (atY: number) => {
      doc.fillColor(PDF_THEME.colors.headerBg).rect(margin, atY, tableWidth, 24).fill();
      doc.rect(margin, atY, tableWidth, 24).lineWidth(0.6).strokeColor(PDF_THEME.colors.border).stroke();
      doc.font(PDF_THEME.fonts.bold).fontSize(10).fillColor(PDF_THEME.colors.primaryNavy);
      doc.text('#', margin + 10, atY + 6, { width: colW.num });
      doc.text('DESCRIPTION / SERVICE', margin + colW.num + 10, atY + 6, { width: colW.desc });
      doc.text('AMOUNT (₹)', margin + tableWidth - colW.amount - 10, atY + 6, { width: colW.amount, align: 'right' });
    };

    drawReceiptTableHeader(tableTop);

    let rowY = tableTop + 24;
    let rowIdx = 1;

    const ensureReceiptRowSpace = (neededH: number) => {
      if (rowY + neededH > doc.page.height - 70) {
        doc.addPage();
        rowY = margin + 16;
        drawReceiptTableHeader(rowY);
        rowY += 24;
      }
    };

    const drawReceiptMainRow = (descText: string, amountText: string, minH = 24, descColor = PDF_THEME.colors.textDark, amountBold = false) => {
      const descW = colW.desc - 14;
      doc.font(PDF_THEME.fonts.bold).fontSize(10.5);
      const textH = doc.heightOfString(descText, { width: descW });
      const rowH = Math.max(minH, Math.ceil(textH + 10));
      ensureReceiptRowSpace(rowH);

      doc.fillColor(rowIdx % 2 === 1 ? PDF_THEME.colors.bgWhite : PDF_THEME.colors.bgLight).rect(margin, rowY, tableWidth, rowH).fill();
      doc.font(PDF_THEME.fonts.regular).fontSize(10).fillColor(PDF_THEME.colors.textMuted);
      doc.text(String(rowIdx++), margin + 10, rowY + 6, { width: colW.num });
      doc.font(PDF_THEME.fonts.bold).fontSize(10.5).fillColor(descColor).text(descText, margin + colW.num + 10, rowY + 6, { width: descW });
      doc.font(amountBold ? PDF_THEME.fonts.bold : PDF_THEME.fonts.regular).fontSize(10.5).fillColor(descColor).text(amountText, margin + tableWidth - colW.amount - 10, rowY + 6, {
        width: colW.amount,
        align: 'right'
      });
      doc.moveTo(margin, rowY + rowH).lineTo(margin + tableWidth, rowY + rowH).lineWidth(0.4).strokeColor(PDF_THEME.colors.borderLight).stroke();
      rowY += rowH;
    };

    const renderReceiptTreatmentEntries = (
      treatmentFeeTotal: number,
      items?: ReceiptTreatmentItem[],
      includeNotes: boolean = true
    ) => {
      if (items && items.length > 0) {
        let renderedSum = 0;
        items.forEach((t) => {
          const breakdownSum = t.breakdown ? t.breakdown.reduce((acc, s) => acc + (s.amount || 0), 0) : 0;
          const hasSubBreakdowns = Boolean(t.breakdown && t.breakdown.length > 0 && breakdownSum <= treatmentFeeTotal + 0.01);
          const candidateFee = hasSubBreakdowns
            ? breakdownSum
            : (t.fee !== undefined ? t.fee : (treatmentFeeTotal / Math.max(items.length, 1)));
          const subTotal = Math.min(treatmentFeeTotal, Math.max(0, candidateFee));
          renderedSum += subTotal;
          const treatmentLabel = includeNotes && t.notes ? `${t.name} (${t.notes})` : t.name;
          drawReceiptMainRow(treatmentLabel, formatCurrency(subTotal).replace('₹', ''), 23, PDF_THEME.colors.textDark, true);

          if (hasSubBreakdowns) {
            t.breakdown!.forEach((sub) => {
              const subW = colW.desc - 30;
              doc.font(PDF_THEME.fonts.regular).fontSize(9.5);
              const subH = doc.heightOfString(sub.label, { width: subW });
              const subRowH = Math.max(19, Math.ceil(subH + 6));
              ensureReceiptRowSpace(subRowH);

              doc.fillColor(PDF_THEME.colors.bgWhite).rect(margin, rowY, tableWidth, subRowH).fill();
              doc.font(PDF_THEME.fonts.regular).fontSize(9.5).fillColor(PDF_THEME.colors.textMuted);
              doc.text('•', margin + colW.num + 12, rowY + 4, { width: 12 });
              doc.font(PDF_THEME.fonts.regular).fillColor('#334155').text(sub.label, margin + colW.num + 24, rowY + 4, { width: subW });
              doc.font(PDF_THEME.fonts.regular).fillColor('#334155').text(formatCurrency(sub.amount).replace('₹', ''), margin + tableWidth - colW.amount - 10, rowY + 4, {
                width: colW.amount,
                align: 'right'
              });
              doc.moveTo(margin + 20, rowY + subRowH).lineTo(margin + tableWidth, rowY + subRowH).lineWidth(0.3).strokeColor('#e2e8f0').stroke();
              rowY += subRowH;
            });
          }
        });

        const remainingFee = Math.round((treatmentFeeTotal - renderedSum) * 100) / 100;
        if (remainingFee > 0) {
          drawReceiptMainRow('Additional Procedures & Treatment Charges', formatCurrency(remainingFee).replace('₹', ''), 23, PDF_THEME.colors.textDark, true);
        }
      } else {
        drawReceiptMainRow('Dental Procedures & Treatments', formatCurrency(treatmentFeeTotal).replace('₹', ''), 24);
      }
    };

    // Aggregate unique Consultation, Pharmacy & Discount totals across carried-forward + current visit
    let combinedConsultationFee = data.consultationFee || 0;
    let combinedMedicineCost = data.medicineCost || 0;
    let combinedDiscount = data.discount || 0;
    const prevTreatmentBlocks: Array<{ fee: number; treatments?: ReceiptTreatmentItem[] }> = [];
    const unitemizedPrevRows: Array<{ label: string; amount: number }> = [];

    if (!data.isAudit && data.previousPendingAmount && data.previousPendingAmount > 0) {
      if (data.previousPendingDetails && data.previousPendingDetails.length > 0) {
        for (const prev of data.previousPendingDetails) {
          const prevConsult = prev.consultationFee || 0;
          const prevTreat = prev.treatmentFee || 0;
          const prevMed = prev.medicineCost || 0;
          const prevDisc = prev.discount || 0;
          const hasItemizedPrev = prevConsult > 0 || prevTreat > 0 || prevMed > 0;

          if (hasItemizedPrev) {
            combinedConsultationFee += prevConsult;
            combinedMedicineCost += prevMed;
            combinedDiscount += prevDisc;
            if (prevTreat > 0) {
              prevTreatmentBlocks.push({ fee: prevTreat, treatments: prev.treatments });
            }
          } else {
            unitemizedPrevRows.push({ label: prev.label, amount: prev.totalBilled ?? prev.amount });
          }
        }
      } else {
        unitemizedPrevRows.push({
          label: 'Previous Visit Balance Carried Forward',
          amount: data.previousBilledAmount || data.previousPendingAmount
        });
      }
    }

    // Consultation Row (unique)
    if (
      combinedConsultationFee > 0 ||
      (!data.treatmentFee && combinedMedicineCost <= 0 && prevTreatmentBlocks.length === 0 && unitemizedPrevRows.length === 0)
    ) {
      drawReceiptMainRow('Doctor Consultation & Examination', formatCurrency(combinedConsultationFee).replace('₹', ''), 24);
    }

    // Carried-forward treatment procedures first, then current visit treatment procedures
    for (const ptb of prevTreatmentBlocks) {
      renderReceiptTreatmentEntries(ptb.fee, ptb.treatments, false);
    }
    if (data.treatmentFee && data.treatmentFee > 0) {
      renderReceiptTreatmentEntries(data.treatmentFee, data.treatments, false);
    }

    // Unique Pharmacy & Prescribed Medicines row (existing + present summed cleanly)
    if (combinedMedicineCost > 0) {
      drawReceiptMainRow('Pharmacy & Prescribed Medicines', formatCurrency(combinedMedicineCost).replace('₹', ''), 24);
    }

    // Unitemized fallback rows (if any)
    for (const uRow of unitemizedPrevRows) {
      drawReceiptMainRow(uRow.label, formatCurrency(uRow.amount).replace('₹', ''), 24, '#92400e', true);
    }

    // Unique Discount row (if any)
    if (combinedDiscount > 0) {
      const discText = data.discountReason ? `Doctor Discount (${data.discountReason})` : 'Doctor Discount';
      drawReceiptMainRow(discText, `-${formatCurrency(combinedDiscount).replace('₹', '')}`, 24, '#b45309', true);
    }

    ensureReceiptRowSpace(34);

    // Total Highlight Row
    doc.fillColor(PDF_THEME.colors.headerBg).rect(margin, rowY, tableWidth, 30).fill();
    doc.rect(margin, rowY, tableWidth, 30).lineWidth(0.8).strokeColor(PDF_THEME.colors.border).stroke();
    doc.font(PDF_THEME.fonts.bold).fontSize(11).fillColor(PDF_THEME.colors.primaryNavy);
    doc.text('TOTAL CHARGES', margin + colW.num + 10, rowY + 8);
    doc.fontSize(13).fillColor(PDF_THEME.colors.primaryNavy);
    doc.text(formatCurrency(data.totalAmount), margin + tableWidth - colW.amount - 10, rowY + 7, {
      width: colW.amount,
      align: 'right'
    });

    currentY = rowY + 36;

    // 3-Field Payment Summary Card (Grand Total • Total Paid • Balance Due highlighted)
    const summaryCardH = 48;
    if (currentY + summaryCardH + 10 > doc.page.height - 42) {
      doc.addPage();
      currentY = margin + 16;
    }

    const totalPaidForSummary = data.isAudit
      ? data.amountPaid
      : (data.totalPaidOverall ?? ((data.earlierPaidAmount || 0) + (data.paidThisVisitAmount ?? data.amountPaid)));
    const balanceVal = Math.max(0, data.balanceDue ?? 0);
    const hasBalanceDue = balanceVal > 0;

    const cardGap = 10;
    const cardColW = (tableWidth - cardGap * 2) / 3;

    // Card 1: Grand Total
    doc.fillColor(PDF_THEME.colors.bgLight).rect(margin, currentY, cardColW, summaryCardH).fill();
    doc.rect(margin, currentY, cardColW, summaryCardH).lineWidth(0.6).strokeColor(PDF_THEME.colors.borderLight).stroke();
    doc.font(PDF_THEME.fonts.bold).fontSize(9.5).fillColor(PDF_THEME.colors.textMuted)
      .text('GRAND TOTAL', margin + 10, currentY + 7, { width: cardColW - 20, align: 'center' });
    doc.font(PDF_THEME.fonts.bold).fontSize(14.5).fillColor(PDF_THEME.colors.primaryNavy)
      .text(formatCurrency(data.totalAmount), margin + 10, currentY + 21, { width: cardColW - 20, align: 'center' });

    // Card 2: Total Paid
    const col2X = margin + cardColW + cardGap;
    doc.fillColor('#F0FDF4').rect(col2X, currentY, cardColW, summaryCardH).fill();
    doc.rect(col2X, currentY, cardColW, summaryCardH).lineWidth(0.6).strokeColor('#BBF7D0').stroke();
    doc.font(PDF_THEME.fonts.bold).fontSize(9.5).fillColor(PDF_THEME.colors.textMuted)
      .text('TOTAL PAID', col2X + 10, currentY + 7, { width: cardColW - 20, align: 'center' });
    doc.font(PDF_THEME.fonts.bold).fontSize(14.5).fillColor(PDF_THEME.colors.statusPaid)
      .text(formatCurrency(totalPaidForSummary), col2X + 10, currentY + 21, { width: cardColW - 20, align: 'center' });

    // Card 3: Balance Due (Highlighted so patient clearly sees remaining payable amount)
    const col3X = margin + (cardColW + cardGap) * 2;
    const balBg = hasBalanceDue ? PDF_THEME.colors.statusPartialBg : PDF_THEME.colors.statusPaidBg;
    const balBorder = hasBalanceDue ? '#F59E0B' : '#86EFAC';
    const balLabelColor = hasBalanceDue ? '#92400E' : '#166534';
    const balValueColor = hasBalanceDue ? '#B45309' : PDF_THEME.colors.statusPaid;

    doc.fillColor(balBg).rect(col3X, currentY, cardColW, summaryCardH).fill();
    doc.rect(col3X, currentY, cardColW, summaryCardH).lineWidth(1.2).strokeColor(balBorder).stroke();
    doc.font(PDF_THEME.fonts.bold).fontSize(10).fillColor(balLabelColor)
      .text('BALANCE DUE', col3X + 10, currentY + 6, { width: cardColW - 20, align: 'center' });
    doc.font(PDF_THEME.fonts.bold).fontSize(15.5).fillColor(balValueColor)
      .text(formatCurrency(balanceVal), col3X + 10, currentY + 20, { width: cardColW - 20, align: 'center' });

    currentY += summaryCardH + 10;

    // Lower Section: Compact Acknowledgment Box (2 English + 2 Tamil) on Left, Signature (top) + Clinic Seal (below) on Right
    const notesW = 295;
    const notesInnerW = notesW - 24;
    const textIndentX = margin + 20;
    const textColW = notesInnerW - 10;
    const ackLines: Array<{ text: string; isTamil?: boolean }> = [
      { text: 'This is an official payment receipt for treatments rendered. Prescribed medicines are non-returnable.' },
      { text: 'Please preserve this receipt for medical claims. I hereby declare that the above particulars are true and correct.' },
      {
        text: 'வழங்கப்பட்ட சிகிச்சை கட்டணத்திற்கான அதிகாரப்பூர்வ ரசீது இதுவாகும். மருந்துகள் திரும்பப் பெறப்படமாட்டாது.',
        isTamil: true
      },
      {
        text: 'மருத்துவக் கோரிக்கைகளுக்காக இந்த ரசீதைப் பாதுகாக்கவும். மேலே உள்ள விவரங்கள் உண்மையானவை என உறுதிப்படுத்துகிறேன்.',
        isTamil: true
      }
    ];

    const enFont = 9;
    const taFont = 8.5;
    const ackLineGap = 2;
    const bulletGap = 6;
    const headerFont = 9.5;
    const topBodyOffset = 30;
    const bottomPad = 12;

    let ackTotalH = 0;
    const itemHeights: number[] = [];
    for (const line of ackLines) {
      doc.font(line.isTamil ? PDF_THEME.fonts.tamilRegular : PDF_THEME.fonts.regular)
        .fontSize(line.isTamil ? taFont : enFont);
      const h = doc.heightOfString(line.text, { width: textColW, lineGap: ackLineGap });
      itemHeights.push(h);
      ackTotalH += h;
    }

    const minNotesH = Math.ceil(topBodyOffset + ackTotalH + (ackLines.length - 1) * bulletGap + bottomPad);
    const sigBlockHeight = 139;
    const preferredSealH = 68;
    const minSealH = 42;
    const sealGap = 8;
    const minLowerSectionH = Math.max(minNotesH, sigBlockHeight + sealGap + minSealH);
    const footerSafeBottomY = doc.page.height - 44;

    if (currentY + minLowerSectionH > footerSafeBottomY) {
      doc.addPage();
      currentY = margin + 16;
    }
    const lowerY = currentY;

    // Right Column: Authorized Signatory on Top, Clinic Seal Placeholder Directly Below
    const sigEndY = renderSignatureBlock(
      doc,
      getHeadDoctorSignatory(branding, data.headDoctor),
      lowerY,
      margin,
      { largePrint: true }
    );

    const sealW = 225;
    const sealX = doc.page.width - margin - sealW;
    const sealY = sigEndY + sealGap;
    const availableSealH = footerSafeBottomY - sealY;
    let rightBottomY = sigEndY;
    if (availableSealH >= 38) {
      const clampedSealH = Math.min(preferredSealH, availableSealH);
      rightBottomY = sealY + clampedSealH;

      doc.save();
      doc.dash(4, { space: 3 });
      doc.rect(sealX, sealY, sealW, clampedSealH).lineWidth(0.8).strokeColor(PDF_THEME.colors.border).stroke();
      doc.undash();
      doc.restore();

      doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.textLight)
        .text('CLINIC SEAL', sealX, sealY + (clampedSealH / 2) - 5, { width: sealW, align: 'center' });
    }

    // Left Box: Receipt Acknowledgment & Terms (Bottom edge aligned to Clinic Seal bottom line)
    const notesH = Math.max(minNotesH, rightBottomY - lowerY);
    const extraSpace = Math.max(0, notesH - (topBodyOffset + ackTotalH + bottomPad));
    const effectiveBulletGap = ackLines.length > 1
      ? Math.max(bulletGap, extraSpace / (ackLines.length - 1))
      : bulletGap;

    doc.fillColor(PDF_THEME.colors.bgLight).rect(margin, lowerY, notesW, notesH).fill();
    doc.rect(margin, lowerY, notesW, notesH).lineWidth(0.5).strokeColor(PDF_THEME.colors.borderLight).stroke();

    doc.font(PDF_THEME.fonts.bold).fontSize(headerFont).fillColor(PDF_THEME.colors.primaryNavy)
      .text('RECEIPT ACKNOWLEDGMENT & TERMS', margin + 12, lowerY + 12);

    let ackY = lowerY + topBodyOffset;
    ackLines.forEach((line, idx) => {
      if (line.isTamil) {
        doc.font(PDF_THEME.fonts.regular).fontSize(enFont).fillColor(PDF_THEME.colors.textMuted)
          .text('•', margin + 12, ackY - 2, { width: 10 });
        doc.font(PDF_THEME.fonts.tamilRegular).fontSize(taFont).fillColor(PDF_THEME.colors.textMuted)
          .text(line.text, textIndentX, ackY, { width: textColW, lineGap: ackLineGap });
      } else {
        doc.font(PDF_THEME.fonts.regular).fontSize(enFont).fillColor(PDF_THEME.colors.textMuted)
          .text('•', margin + 12, ackY, { width: 10 });
        doc.font(PDF_THEME.fonts.regular).fontSize(enFont).fillColor(PDF_THEME.colors.textMuted)
          .text(line.text, textIndentX, ackY, { width: textColW, lineGap: ackLineGap });
      }
      ackY += itemHeights[idx] + effectiveBulletGap;
    });

    // Finalize with two-pass footers
    finalizeDocumentWithFooters(doc, branding, { margin, fontSize: 8.5 });

    doc.end();
  });
};

// ══════════════════════════════════════════════════════════════════════════
// 3. TAX INVOICE PDF GENERATOR
// ══════════════════════════════════════════════════════════════════════════
export const generateInvoicePDF = (data: InvoiceData): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    const doc = initPDFDocument({ size: 'A4', margin: 0 });
    const buffers: Buffer[] = [];

    doc.on('data', buffers.push.bind(buffers));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);

    const branding = getClinicBranding({
      name: data.clinicName,
      address: data.clinicAddress,
      phone: data.clinicPhone
    });

    const margin = 32;
    let currentY = renderClinicHeader(doc, branding, { margin, y: 12, fontSize: 11 });

    const isNilPaid = data.status === 'Nil Paid' || (data.amountDue === 0 && data.amountPaid === 0);
    const isFullyPaid = !isNilPaid && data.amountDue === 0;
    const isPartiallyPaid = data.amountDue > 0 && data.amountPaid > 0;
    const badgeBg = isNilPaid
      ? PDF_THEME.colors.statusNilBg
      : isFullyPaid
        ? PDF_THEME.colors.statusPaidBg
        : isPartiallyPaid
          ? PDF_THEME.colors.statusPartialBg
          : PDF_THEME.colors.statusUnpaidBg;
    const badgeColor = isNilPaid
      ? PDF_THEME.colors.statusNil
      : isFullyPaid
        ? PDF_THEME.colors.statusPaid
        : isPartiallyPaid
          ? PDF_THEME.colors.statusPartial
          : PDF_THEME.colors.statusUnpaid;

    // Document Title Banner
    currentY = renderDocumentTitle(
      doc,
      'TAX INVOICE',
      undefined,
      { text: data.status.toUpperCase(), color: badgeColor, bg: badgeBg },
      currentY,
      margin
    );

    const patientItems = [
      { label: 'Patient Name :', value: data.patientName },
      { label: 'Age :', value: data.patientAge ? `${data.patientAge} Yrs` : '—' },
      { label: 'Gender :', value: data.patientGender || '—' },
      { label: 'Phone No :', value: data.patientPhone || '—' }
    ];

    const docName = data.doctorName && data.doctorName !== 'Doctor' && data.doctorName !== 'N/A'
      ? cleanDoctorName(data.doctorName)
      : HEAD_DOCTOR_DEFAULTS.name;

const metaItems = [
  { label: 'Invoice No :', value: data.invoiceNumber },
  { label: 'Invoice Date :', value: formatHumanDate(data.visitDate) },
  { label: 'Doctor :', value: docName },
  { label: 'Payment Status :', value: data.status }
];

currentY = renderUnifiedInfoCard(doc, {
  leftItems: patientItems,
  rightItems: metaItems,
  y: currentY,
  margin
});
currentY += 16;

// Itemized Services & Pharmacy Section
currentY = renderSectionHeader(doc, 'ITEMIZED SERVICES & PHARMACY', currentY, margin);

const tableWidth = doc.page.width - margin * 2;
const colW = {
  num: 28,
  desc: tableWidth - 28 - 45 - 80 - 85,
  qty: 45,
  rate: 80,
  amount: 85
};

// Table Header
const drawInvoiceTableHeader = (atY: number) => {
  doc.fillColor(PDF_THEME.colors.headerBg).rect(margin, atY, tableWidth, 22).fill();
  doc.rect(margin, atY, tableWidth, 22).lineWidth(0.5).strokeColor(PDF_THEME.colors.border).stroke();
  doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.primaryNavy);
  doc.text('#', margin + 4, atY + 6, { width: colW.num });
  doc.text('DESCRIPTION / PROCEDURE', margin + colW.num + 4, atY + 6, { width: colW.desc - 8 });
  doc.text('QTY', margin + colW.num + colW.desc + 4, atY + 6, { width: colW.qty, align: 'center' });
  doc.text('RATE (₹)', margin + colW.num + colW.desc + colW.qty + 4, atY + 6, { width: colW.rate, align: 'right' });
  doc.text('AMOUNT (₹)', margin + colW.num + colW.desc + colW.qty + colW.rate + 4, atY + 6, { width: colW.amount - 8, align: 'right' });
};

drawInvoiceTableHeader(currentY);

currentY += 22;
let itemIndex = 1;

const ensureInvoiceRowSpace = (neededH: number) => {
  if (currentY + neededH > doc.page.height - 65) {
    doc.addPage();
    currentY = margin + 16;
    drawInvoiceTableHeader(currentY);
    currentY += 22;
  }
};

const drawInvoiceItemRow = (descText: string, qtyStr: string, rateAmount: number, totalAmount: number) => {
  const descW = colW.desc - 10;
  doc.font(PDF_THEME.fonts.bold).fontSize(8.5);
  const textH = doc.heightOfString(descText, { width: descW });
  const rowH = Math.max(22, Math.ceil(textH + 12));
  ensureInvoiceRowSpace(rowH);

  doc.fillColor(itemIndex % 2 === 0 ? PDF_THEME.colors.bgLight : PDF_THEME.colors.bgWhite).rect(margin, currentY, tableWidth, rowH).fill();
  doc.font(PDF_THEME.fonts.regular).fontSize(8.5).fillColor(PDF_THEME.colors.textDark);
  doc.text(String(itemIndex++), margin + 4, currentY + 6, { width: colW.num });
  doc.font(PDF_THEME.fonts.bold).text(descText, margin + colW.num + 4, currentY + 6, { width: descW });
  doc.font(PDF_THEME.fonts.regular).text(qtyStr, margin + colW.num + colW.desc + 4, currentY + 6, { width: colW.qty, align: 'center' });
  doc.text(formatCurrency(rateAmount).replace('₹', ''), margin + colW.num + colW.desc + colW.qty + 4, currentY + 6, { width: colW.rate, align: 'right' });
  doc.font(PDF_THEME.fonts.bold).text(formatCurrency(totalAmount).replace('₹', ''), margin + colW.num + colW.desc + colW.qty + colW.rate + 4, currentY + 6, { width: colW.amount - 8, align: 'right' });

  doc.moveTo(margin, currentY + rowH).lineTo(margin + tableWidth, currentY + rowH).lineWidth(0.4).strokeColor(PDF_THEME.colors.borderLight).stroke();
  currentY += rowH;
};

// Aggregate unique Consultation & generic Medicine totals while keeping itemized procedures & named medicines cleanly
let combinedInvoiceConsult = data.consultationFee || 0;
let combinedPrevGenericMedicineCost = 0;
const prevInvoiceTreatmentBlocks: Array<{ fee: number; treatments?: ReceiptTreatmentItem[] }> = [];
const unitemizedInvoicePrevRows: Array<{ label: string; amount: number }> = [];

if (data.previousPendingAmount && data.previousPendingAmount > 0) {
  if (data.previousPendingDetails && data.previousPendingDetails.length > 0) {
    for (const prev of data.previousPendingDetails) {
      const prevConsult = prev.consultationFee || 0;
      const prevTreat = prev.treatmentFee || 0;
      const prevMed = prev.medicineCost || 0;
      const hasItemizedPrev = prevConsult > 0 || prevTreat > 0 || prevMed > 0;

      if (hasItemizedPrev) {
        combinedInvoiceConsult += prevConsult;
        combinedPrevGenericMedicineCost += prevMed;
        if (prevTreat > 0) {
          prevInvoiceTreatmentBlocks.push({ fee: prevTreat, treatments: prev.treatments });
        }
      } else {
        unitemizedInvoicePrevRows.push({ label: prev.label, amount: prev.totalBilled ?? prev.amount });
      }
    }
  } else {
    unitemizedInvoicePrevRows.push({
      label: 'Previous Visit Balance Carried Forward',
      amount: data.previousBilledAmount || data.previousPendingAmount
    });
  }
}

// Unique Consultation Line (if applicable)
if (combinedInvoiceConsult > 0) {
  drawInvoiceItemRow('Consultation & Clinical Examination', '1', combinedInvoiceConsult, combinedInvoiceConsult);
}

const drawInvoiceTreatmentBlock = (feeTotal: number, items?: ReceiptTreatmentItem[]) => {
  if (items && items.length > 0) {
    let rendered = 0;
    for (const t of items) {
      const bdSum = t.breakdown ? t.breakdown.reduce((acc, s) => acc + (s.amount || 0), 0) : 0;
      const hasSub = feeTotal > 0 && Boolean(t.breakdown && t.breakdown.length > 0 && bdSum <= feeTotal + 0.01);
      const candidateFee = feeTotal <= 0
        ? 0
        : hasSub
          ? bdSum
          : (t.fee || (feeTotal / Math.max(items.length, 1)));
      const fee = feeTotal <= 0 ? 0 : Math.min(feeTotal, Math.max(0, candidateFee));
      rendered += fee;
      drawInvoiceItemRow(t.name, '1', fee, fee);
      if (hasSub) {
        for (const sub of t.breakdown!) {
          const subW = colW.desc - 24;
          doc.font(PDF_THEME.fonts.regular).fontSize(8);
          const subH = doc.heightOfString(sub.label, { width: subW });
          const subRowH = Math.max(20, Math.ceil(subH + 10));
          ensureInvoiceRowSpace(subRowH);
          doc.fillColor(PDF_THEME.colors.bgWhite).rect(margin, currentY, tableWidth, subRowH).fill();
          doc.font(PDF_THEME.fonts.regular).fontSize(8).fillColor(PDF_THEME.colors.textMuted);
          doc.text('•', margin + colW.num + 6, currentY + 5, { width: 10 });
          doc.font(PDF_THEME.fonts.regular).fillColor('#475569').text(sub.label, margin + colW.num + 18, currentY + 5, { width: subW });
          doc.font(PDF_THEME.fonts.regular).text('1', margin + colW.num + colW.desc + 4, currentY + 5, { width: colW.qty, align: 'center' });
          doc.text(formatCurrency(sub.amount).replace('₹', ''), margin + colW.num + colW.desc + colW.qty + 4, currentY + 5, { width: colW.rate, align: 'right' });
          doc.font(PDF_THEME.fonts.regular).text(formatCurrency(sub.amount).replace('₹', ''), margin + colW.num + colW.desc + colW.qty + colW.rate + 4, currentY + 5, { width: colW.amount - 8, align: 'right' });
          doc.moveTo(margin + 16, currentY + subRowH).lineTo(margin + tableWidth, currentY + subRowH).lineWidth(0.3).strokeColor('#e2e8f0').stroke();
          currentY += subRowH;
        }
      }
    }
    const rem = Math.round((feeTotal - rendered) * 100) / 100;
    if (rem > 0) {
      drawInvoiceItemRow('Additional Procedures & Treatment Charges', '1', rem, rem);
    }
  } else if (feeTotal > 0) {
    drawInvoiceItemRow('Dental Procedures & Treatments', '1', feeTotal, feeTotal);
  }
};

// Previous visits' treatments first, then current visit treatments
for (const ptb of prevInvoiceTreatmentBlocks) {
  drawInvoiceTreatmentBlock(ptb.fee, ptb.treatments);
}
if ((data.treatments && data.treatments.length > 0) || (data.treatmentFee && data.treatmentFee > 0)) {
  drawInvoiceTreatmentBlock(data.treatmentFee || 0, data.treatments);
}

// Unique Medicine row(s): combine unitemized generic medicine costs with current medicine lines cleanly
if (combinedPrevGenericMedicineCost > 0 && (!data.medicines || data.medicines.length === 0)) {
  const totalMedAmt = combinedPrevGenericMedicineCost + (data.medicineCost || 0);
  drawInvoiceItemRow('Pharmacy & Prescribed Medicines', '1', totalMedAmt, totalMedAmt);
} else {
  if (combinedPrevGenericMedicineCost > 0) {
    drawInvoiceItemRow('Pharmacy & Prescribed Medicines', '1', combinedPrevGenericMedicineCost, combinedPrevGenericMedicineCost);
  }
  if (data.medicines && data.medicines.length > 0) {
    for (const m of data.medicines) {
      drawInvoiceItemRow(m.name, String(m.quantity), m.unitPrice, m.total);
    }
  }
}

for (const uRow of unitemizedInvoicePrevRows) {
  drawInvoiceItemRow(uRow.label, '1', uRow.amount, uRow.amount);
}

currentY += 12;
if (currentY + 130 > doc.page.height - 45) {
  doc.addPage();
  currentY = margin + 16;
}

// Financial Breakdown — Final totals with discount and standard round-off if applicable
const summaryItems: { label: string; amount: number; isBold?: boolean }[] = [];
if (data.subtotal !== undefined && (data.discount || (data.roundOff !== undefined && Math.abs(data.roundOff) > 0))) {
  summaryItems.push({ label: 'Gross Total', amount: data.subtotal });
}
if (data.discount !== undefined && data.discount > 0) {
  const discLabel = data.discountReason ? `Doctor Discount (${data.discountReason})` : 'Doctor Discount';
  summaryItems.push({ label: discLabel, amount: -data.discount });
}
if (data.roundOff !== undefined && Math.abs(data.roundOff) > 0) {
  summaryItems.push({ label: 'Round Off', amount: data.roundOff });
}

const financialSummary = {
  items: summaryItems,
  totalLabel: 'TOTAL CHARGES',
  totalAmount: data.totalAmount,
  amountPaid: data.amountPaid,
  amountDue: data.amountDue,
  status: data.status
};

currentY = renderFinancialSummary(doc, financialSummary, currentY, margin);
currentY += 14;

// Payment Mode Breakdown Table (shows individual payments e.g. Cash ₹1,000, GPay ₹1,000)
if (data.payments && data.payments.length > 0) {
  const pHeaderH = 20;
  const pRowH = 19;
  const neededPayH = 18 + pHeaderH + data.payments.length * pRowH + 14;
  if (currentY + neededPayH > doc.page.height - 50) {
    doc.addPage();
    currentY = margin + 16;
  }

  doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.primaryNavy)
    .text('PAYMENT MODE BREAKDOWN', margin, currentY);
  currentY += 13;

  const pColW = { num: 28, mode: 220, date: 135, amt: tableWidth - 28 - 220 - 135 };
  doc.fillColor(PDF_THEME.colors.headerBg).rect(margin, currentY, tableWidth, pHeaderH).fill();
  doc.rect(margin, currentY, tableWidth, pHeaderH).lineWidth(0.5).strokeColor(PDF_THEME.colors.border).stroke();
  doc.font(PDF_THEME.fonts.bold).fontSize(8).fillColor(PDF_THEME.colors.primaryNavy);
  doc.text('#', margin + 6, currentY + 5, { width: pColW.num });
  doc.text('PAYMENT MODE', margin + pColW.num + 4, currentY + 5, { width: pColW.mode });
  doc.text('DATE', margin + pColW.num + pColW.mode + 4, currentY + 5, { width: pColW.date });
  doc.text('AMOUNT (₹)', margin + tableWidth - pColW.amt - 8, currentY + 5, { width: pColW.amt, align: 'right' });
  currentY += pHeaderH;

  data.payments.forEach((p, idx) => {
    if (currentY + pRowH > doc.page.height - 50) {
      doc.addPage();
      currentY = margin + 16;
    }
    doc.fillColor(idx % 2 === 0 ? PDF_THEME.colors.bgWhite : PDF_THEME.colors.bgLight).rect(margin, currentY, tableWidth, pRowH).fill();
    doc.font(PDF_THEME.fonts.regular).fontSize(8).fillColor(PDF_THEME.colors.textMuted)
      .text(String(idx + 1), margin + 6, currentY + 5, { width: pColW.num });
    doc.font(PDF_THEME.fonts.bold).fillColor(PDF_THEME.colors.textDark)
      .text(p.method, margin + pColW.num + 4, currentY + 5, { width: pColW.mode });
    doc.font(PDF_THEME.fonts.regular).fillColor(PDF_THEME.colors.textMuted)
      .text(p.date ? formatHumanDate(p.date) : '—', margin + pColW.num + pColW.mode + 4, currentY + 5, { width: pColW.date });
    doc.font(PDF_THEME.fonts.bold).fillColor(PDF_THEME.colors.textDark)
      .text(formatCurrency(p.amount).replace('₹', ''), margin + tableWidth - pColW.amt - 8, currentY + 5, { width: pColW.amt, align: 'right' });
    doc.moveTo(margin, currentY + pRowH).lineTo(margin + tableWidth, currentY + pRowH).lineWidth(0.3).strokeColor(PDF_THEME.colors.borderLight).stroke();
    currentY += pRowH;
  });

  currentY += 16;
} else {
  currentY += 4;
}

// Doctor Signature (Head Doctor only below signature)
renderSignatureBlock(
  doc,
  getHeadDoctorSignatory(branding, data.headDoctor),
  currentY,
  margin
);

// Finalize two-pass footers
finalizeDocumentWithFooters(doc, branding, { margin });

doc.end();
  });
};

// ══════════════════════════════════════════════════════════════════════════
// 4. REIMBURSEMENT CLAIM PDF GENERATOR
// ══════════════════════════════════════════════════════════════════════════
export const generateReimbursementPDF = (data: ReimbursementPDFData): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    const doc = initPDFDocument({ size: 'A4', margin: 0 });
    const buffers: Buffer[] = [];

    doc.on('data', buffers.push.bind(buffers));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);

    const branding = getClinicBranding({
      name: data.clinicName || undefined,
      address: data.clinicAddress || undefined,
      phone: data.clinicPhone || undefined
    });

    const margin = 32;
    let currentY = renderClinicHeader(doc, branding, { margin, y: 12, fontSize: 11 });

    // Document Title Banner
    currentY = renderDocumentTitle(
      doc,
      'MEDICAL REIMBURSEMENT CERTIFICATE',
      'Issued for patient medical insurance and employer claim purposes',
      undefined,
      currentY,
      margin
    );

    // Patient Info & Claim Metadata Unified Card (Bold labels, regular values, no 'PATIENT INFORMATION' banner)
    const patientItems = [
      { label: 'Patient Name :', value: data.patientName || '—' },
      { label: 'Age :', value: data.patientAge ? `${data.patientAge} Yrs` : '—' },
      { label: 'Gender :', value: data.patientGender || '—' },
      { label: 'Phone No :', value: data.patientPhone || '—' }
    ];

    const docName = data.doctorName && data.doctorName !== 'Doctor' && data.doctorName !== 'N/A'
      ? cleanDoctorName(data.doctorName)
      : HEAD_DOCTOR_DEFAULTS.name;

const metaItems = [
  { label: 'Doc Number :', value: data.documentNumber || '—' },
  { label: 'Claim Date :', value: formatHumanDate(data.documentDate) },
      { label: 'Treating Doctor :', value: docName }
];

currentY = renderUnifiedInfoCard(doc, {
  leftItems: patientItems,
  rightItems: metaItems,
  y: currentY,
  margin
});
currentY += 18;

// Treatment & Amount Summary Box
if (data.treatmentDescription || (data.amount !== null && data.amount !== undefined)) {
  const boxW = doc.page.width - margin * 2;
  let boxH = 48;
  if (data.treatmentDescription) {
    doc.font(PDF_THEME.fonts.regular).fontSize(9);
    const descH = doc.heightOfString(data.treatmentDescription, { width: boxW - 160 });
    boxH = Math.max(48, Math.ceil(descH + 30));
  }
  doc.fillColor(PDF_THEME.colors.bgLight).rect(margin, currentY, boxW, boxH).fill();
  doc.rect(margin, currentY, boxW, boxH).lineWidth(0.5).strokeColor(PDF_THEME.colors.borderLight).stroke();

  if (data.treatmentDescription) {
    doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.primaryNavy)
      .text('PROCEDURES / TREATMENT UNDERTAKEN:', margin + 12, currentY + 8);
    doc.font(PDF_THEME.fonts.regular).fontSize(9).fillColor(PDF_THEME.colors.textDark)
      .text(data.treatmentDescription, margin + 12, currentY + 22, { width: boxW - 160 });
  }

  if (data.amount !== null && data.amount !== undefined) {
    doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.primaryNavy)
      .text('TOTAL CLAIM AMOUNT', margin + boxW - 130, currentY + 8, { width: 120, align: 'right' });
    doc.font(PDF_THEME.fonts.bold).fontSize(13.5).fillColor(PDF_THEME.colors.statusPaid)
      .text(formatCurrency(data.amount), margin + boxW - 130, currentY + 22, { width: 120, align: 'right' });
  }

  currentY += boxH + 18;
}

// Salutation (under the procedure/treatment card)
doc.font(PDF_THEME.fonts.bold).fontSize(10.5).fillColor(PDF_THEME.colors.primaryNavy)
  .text('TO WHOMSOEVER IT MAY CONCERN', margin, currentY);
currentY += 16;

// Letter Content Paragraphs
doc.font(PDF_THEME.fonts.regular).fontSize(9.5).fillColor(PDF_THEME.colors.textDark);
const paragraphs = data.content.split('\n').map(p => p.trim()).filter(Boolean);
for (const p of paragraphs) {
  doc.text(p, margin, currentY, { width: doc.page.width - margin * 2, lineGap: 4.5 });
  currentY = doc.y + 8;
}

// Signature Block anchored nicely towards the bottom (Head Doctor only below signature)
renderSignatureBlock(
  doc,
  getHeadDoctorSignatory(branding, data.headDoctor),
  currentY + 20,
  margin,
  { alignBottom: true }
);

finalizeDocumentWithFooters(doc, branding, {
  margin,
  disclaimer: 'This certificate is officially issued for the purpose of medical reimbursement claims.'
});

doc.end();
  });
};

// ══════════════════════════════════════════════════════════════════════════
// 5. PURCHASE ORDER PDF GENERATOR
// ══════════════════════════════════════════════════════════════════════════
export const generatePurchaseOrderPDF = (data: PurchaseOrderData): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    const doc = initPDFDocument({ size: 'A4', margin: 0 });
    const buffers: Buffer[] = [];

    doc.on('data', buffers.push.bind(buffers));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);

    const branding = getClinicBranding({ name: data.clinicName });
    const margin = 32;
    let currentY = renderClinicHeader(doc, branding, { margin, y: 12, fontSize: 11 });

    // Title
    currentY = renderDocumentTitle(
      doc,
      'PURCHASE ORDER',
      'Clinic Procurement & Inventory Replenishment',
      undefined,
      currentY,
      margin
    );

    // Vendor & Order Metadata Cards
    const colWidth = (doc.page.width - margin * 2 - 16) / 2;

    const metaItems = [
      { label: 'PO Number :', value: `#${data.orderNumber}` },
      { label: 'Order Date :', value: formatHumanDate(data.orderDate) },
      ...(data.expectedDate ? [{ label: 'Expected By :', value: formatHumanDate(data.expectedDate) }] : []),
      { label: 'Status :', value: 'Sent to Supplier' }
    ];

    const sharedCardHeight = Math.max(metaItems.length * 16 + 20, 84);

    // Left: Vendor Card (symmetrical equal height with metadata card)
    doc.fillColor(PDF_THEME.colors.bgLight).rect(margin, currentY, colWidth, sharedCardHeight).fill();
    doc.rect(margin, currentY, colWidth, sharedCardHeight).lineWidth(0.5).strokeColor(PDF_THEME.colors.borderLight).stroke();
    doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.primaryTeal).text('SUPPLIER / VENDOR', margin + 8, currentY + 8);
    doc.font(PDF_THEME.fonts.bold).fontSize(11).fillColor(PDF_THEME.colors.textDark).text(data.supplierName, margin + 8, currentY + 22, { width: colWidth - 16 });
    const vendorSub = [data.supplierPhone ? `Ph: ${data.supplierPhone}` : '', data.supplierEmail].filter(Boolean).join('  •  ');
    if (vendorSub) {
      doc.font(PDF_THEME.fonts.regular).fontSize(8.5).fillColor(PDF_THEME.colors.textMuted).text(vendorSub, margin + 8, currentY + 40, { width: colWidth - 16 });
    }

    // Right: PO Metadata
    renderDocumentMetadata(doc, metaItems, margin + colWidth + 16, currentY, colWidth, sharedCardHeight);
    currentY += sharedCardHeight + 16;

    // Itemized Order Table
    currentY = renderSectionHeader(doc, 'ORDERED ITEMS & INVENTORY SUPPLIES', currentY, margin);

    const tableWidth = doc.page.width - margin * 2;
    const colW = {
      desc: tableWidth - 50 - 90 - 95,
      qty: 50,
      rate: 90,
      amount: 95
    };

    doc.fillColor(PDF_THEME.colors.headerBg).rect(margin, currentY, tableWidth, 22).fill();
    doc.rect(margin, currentY, tableWidth, 22).lineWidth(0.5).strokeColor(PDF_THEME.colors.border).stroke();
    doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.primaryNavy);
    doc.text('ITEM DESCRIPTION', margin + 8, currentY + 6, { width: colW.desc });
    doc.text('QTY', margin + colW.desc + 8, currentY + 6, { width: colW.qty, align: 'center' });
    doc.text('UNIT PRICE', margin + colW.desc + colW.qty + 8, currentY + 6, { width: colW.rate, align: 'right' });
    doc.text('TOTAL', margin + colW.desc + colW.qty + colW.rate + 8, currentY + 6, { width: colW.amount - 16, align: 'right' });

    currentY += 22;

    data.items.forEach((item, index) => {
      const bg = index % 2 === 0 ? PDF_THEME.colors.bgWhite : PDF_THEME.colors.bgLight;
      doc.fillColor(bg).rect(margin, currentY, tableWidth, 22).fill();
      doc.font(PDF_THEME.fonts.regular).fontSize(8.5).fillColor(PDF_THEME.colors.textDark);
      doc.text(item.medicineName, margin + 8, currentY + 6, { width: colW.desc });
      doc.text(String(item.quantity), margin + colW.desc + 8, currentY + 6, { width: colW.qty, align: 'center' });
      doc.text(formatCurrency(item.unitPrice), margin + colW.desc + colW.qty + 8, currentY + 6, { width: colW.rate, align: 'right' });
      doc.font(PDF_THEME.fonts.bold).text(formatCurrency(item.total), margin + colW.desc + colW.qty + colW.rate + 8, currentY + 6, { width: colW.amount - 16, align: 'right' });

      doc.moveTo(margin, currentY + 22).lineTo(margin + tableWidth, currentY + 22).lineWidth(0.4).strokeColor(PDF_THEME.colors.borderLight).stroke();
      currentY += 22;
    });

    currentY += 12;

    // Total box
    const totalBoxW = 220;
    const totalBoxX = doc.page.width - margin - totalBoxW;
    doc.fillColor(PDF_THEME.colors.headerBg).rect(totalBoxX, currentY, totalBoxW, 30).fill();
    doc.rect(totalBoxX, currentY, totalBoxW, 30).lineWidth(0.8).strokeColor(PDF_THEME.colors.border).stroke();
    doc.font(PDF_THEME.fonts.bold).fontSize(11).fillColor(PDF_THEME.colors.primaryNavy);
    doc.text('PURCHASE TOTAL :', totalBoxX + 10, currentY + 8);
    doc.text(formatCurrency(data.totalAmount), totalBoxX + 110, currentY + 8, { width: 100, align: 'right' });

    currentY += 45;

    if (data.notes) {
      doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.textDark).text('Notes & Delivery Instructions:', margin, currentY);
      doc.font(PDF_THEME.fonts.regular).fontSize(8.5).fillColor(PDF_THEME.colors.textMuted).text(data.notes, margin, currentY + 14, { width: doc.page.width - margin * 2 });
      currentY += 36;
    }

    finalizeDocumentWithFooters(doc, branding, { margin });

    doc.end();
  });
};

// ══════════════════════════════════════════════════════════════════════════
// 6. CONSOLIDATED PATIENT AUDIT STATEMENT PDF GENERATOR
// ══════════════════════════════════════════════════════════════════════════
export interface PatientAuditVisitRow {
  visitNumber: number;
  visitDate: string;
  doctorName: string;
  description: string;
  paymentMethod: string;
  amount: number;
}

export interface PatientAuditSummaryPDFData {
  clinicName?: string;
  clinicAddress?: string;
  clinicPhone?: string;
  statementNumber: string;
  statementDate: string;
  patientName: string;
  patientAge?: number | string;
  patientGender?: string;
  patientPhone?: string;
  registeredDate?: string;
  headDoctor?: HeadDoctorInput | null;
  totalVisits: number;
  overallAuditTotal: number;
  visits: PatientAuditVisitRow[];
}

export const generatePatientAuditPDF = (data: PatientAuditSummaryPDFData): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    const doc = initPDFDocument({ size: 'A4', margin: 0 });
    const buffers: Buffer[] = [];

    doc.on('data', buffers.push.bind(buffers));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);

    const branding = getClinicBranding({
      name: data.clinicName,
      address: data.clinicAddress,
      phone: data.clinicPhone
    });

    const margin = 32;
    let currentY = renderClinicHeader(doc, branding, { margin, y: 12, fontSize: 11 });

    currentY = renderDocumentTitle(
      doc,
      'CONSOLIDATED AUDIT STATEMENT',
      undefined,
      { text: 'FULLY PAID', color: PDF_THEME.colors.statusPaid, bg: PDF_THEME.colors.statusPaidBg },
      currentY,
      margin,
      15.5
    );
    currentY += 6;

    const patientItems = [
      { label: 'Patient Name :', value: data.patientName },
      { label: 'Age :', value: data.patientAge ? `${data.patientAge} Yrs` : '—' },
      { label: 'Gender :', value: data.patientGender || '—' },
      { label: 'Phone No :', value: data.patientPhone || '—' }
    ];

    const metaItems = [
      { label: 'Statement No :', value: data.statementNumber },
      { label: 'Statement Date :', value: formatHumanDate(data.statementDate) },
      { label: 'Total Visits :', value: String(data.totalVisits) },
      { label: 'Payment Status :', value: 'Fully Paid' }
    ];

    currentY = renderUnifiedInfoCard(doc, {
      leftItems: patientItems,
      rightItems: metaItems,
      y: currentY,
      margin,
      fontSize: 10,
      lineHeight: 16.5
    });
    currentY += 14;

    currentY = renderSectionHeader(doc, 'VISIT-WISE CLINICAL & BILLING SUMMARY', currentY, margin);
    currentY += 4;

    const tableWidth = doc.page.width - margin * 2;
    const colW = {
      num: 28,
      date: 68,
      doctor: 105,
      desc: tableWidth - 28 - 68 - 105 - 65 - 82,
      mode: 65,
      amount: 82
    };

    const drawTableHeader = (atY: number) => {
      doc.fillColor(PDF_THEME.colors.headerBg).rect(margin, atY, tableWidth, 24).fill();
      doc.rect(margin, atY, tableWidth, 24).lineWidth(0.6).strokeColor(PDF_THEME.colors.border).stroke();
      doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.primaryNavy);
      doc.text('#', margin + 6, atY + 7, { width: colW.num });
      doc.text('DATE', margin + colW.num + 4, atY + 7, { width: colW.date });
      doc.text('DOCTOR', margin + colW.num + colW.date + 4, atY + 7, { width: colW.doctor - 6 });
      doc.text('PROCEDURES & SERVICES', margin + colW.num + colW.date + colW.doctor + 4, atY + 7, { width: colW.desc - 8 });
      doc.text('MODE', margin + colW.num + colW.date + colW.doctor + colW.desc + 4, atY + 7, { width: colW.mode, align: 'center' });
      doc.text('AMOUNT (₹)', margin + tableWidth - colW.amount - 8, atY + 7, { width: colW.amount, align: 'right' });
    };

    drawTableHeader(currentY);
    currentY += 24;

    const footerLimit = doc.page.height - 65;

    data.visits.forEach((v, idx) => {
      const descW = colW.desc - 10;
      const docW = colW.doctor - 8;
      const cleanedDoc = cleanDoctorName(v.doctorName || 'Doctor');
      doc.font(PDF_THEME.fonts.bold).fontSize(8.5);
      const descH = doc.heightOfString(v.description || 'Consultation', { width: descW });
      doc.font(PDF_THEME.fonts.regular).fontSize(8);
      const docH = doc.heightOfString(cleanedDoc, { width: docW });
      const rowH = Math.max(24, Math.ceil(Math.max(descH, docH) + 12));

      if (currentY + rowH > footerLimit) {
        doc.addPage();
        currentY = margin + 16;
        drawTableHeader(currentY);
        currentY += 24;
      }

      doc.fillColor(idx % 2 === 0 ? PDF_THEME.colors.bgWhite : PDF_THEME.colors.bgLight)
        .rect(margin, currentY, tableWidth, rowH)
        .fill();

      doc.font(PDF_THEME.fonts.regular).fontSize(8.5).fillColor(PDF_THEME.colors.textMuted)
        .text(String(v.visitNumber), margin + 6, currentY + 6, { width: colW.num });
      doc.font(PDF_THEME.fonts.regular).fontSize(8.5).fillColor(PDF_THEME.colors.textDark)
        .text(formatHumanDate(v.visitDate), margin + colW.num + 4, currentY + 6, { width: colW.date });
      doc.font(PDF_THEME.fonts.regular).fontSize(8).fillColor('#334155')
        .text(cleanedDoc, margin + colW.num + colW.date + 4, currentY + 6, { width: docW });
      doc.font(PDF_THEME.fonts.bold).fontSize(8.5).fillColor(PDF_THEME.colors.textDark)
        .text(v.description || 'Consultation', margin + colW.num + colW.date + colW.doctor + 4, currentY + 6, { width: descW });
      doc.font(PDF_THEME.fonts.regular).fontSize(8.5).fillColor(PDF_THEME.colors.textDark)
        .text(v.paymentMethod || 'Cash', margin + colW.num + colW.date + colW.doctor + colW.desc + 4, currentY + 6, { width: colW.mode, align: 'center' });
      doc.font(PDF_THEME.fonts.bold).fontSize(9).fillColor(PDF_THEME.colors.textDark)
        .text(formatCurrency(v.amount).replace('₹', ''), margin + tableWidth - colW.amount - 8, currentY + 6, { width: colW.amount, align: 'right' });

      doc.moveTo(margin, currentY + rowH).lineTo(margin + tableWidth, currentY + rowH)
        .lineWidth(0.4).strokeColor(PDF_THEME.colors.borderLight).stroke();
      currentY += rowH;
    });

    if (currentY + 185 > doc.page.height - 45) {
      doc.addPage();
      currentY = margin + 16;
    }

    currentY += 12;
    currentY = renderFinancialSummary(
      doc,
      {
        items: [],
        totalLabel: 'OVERALL AUDIT TOTAL',
        totalAmount: data.overallAuditTotal,
        amountPaid: data.overallAuditTotal,
        amountDue: 0,
        status: 'Fully Paid'
      },
      currentY,
      margin
    );
    currentY += 14;

    const sigEndY = renderSignatureBlock(
      doc,
      getHeadDoctorSignatory(branding, data.headDoctor),
      currentY,
      margin
    );

    const sealW = 190;
    const sealX = doc.page.width - margin - sealW;
    const sealY = sigEndY + 8;
    if (sealY + 52 <= doc.page.height - 44) {
      doc.save();
      doc.dash(4, { space: 3 });
      doc.rect(sealX, sealY, sealW, 50).lineWidth(0.8).strokeColor(PDF_THEME.colors.border).stroke();
      doc.undash();
      doc.restore();
      doc.font(PDF_THEME.fonts.bold).fontSize(8).fillColor(PDF_THEME.colors.textLight)
        .text('CLINIC SEAL', sealX, sealY + 20, { width: sealW, align: 'center' });
    }

    finalizeDocumentWithFooters(doc, branding, { margin });

    doc.end();
  });
};
