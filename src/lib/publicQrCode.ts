import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import jsQR from 'jsqr';
import { wrapCanvasText } from './publicGuidePdfExport';

export const PUBLIC_QR_PNG_FILENAME = 'QR_Code_Portail_Public_TransportOptim.png';
export const PUBLIC_QR_POSTER_PDF_FILENAME =
  'Affiche_QR_Portail_Public_TransportOptim_FR_EN_AR.pdf';
const CUSTOM_QR_URL_STORAGE_KEY = 'transportoptim_custom_public_qr_url';

export function resolvePublicShareOrigin(rawOrigin?: string): string {
  const origin = (
    rawOrigin !== undefined
      ? rawOrigin
      : typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://transportoptim.tosyali.dz'
  ).trim();

  if (!origin) return 'https://transportoptim.tosyali.dz';

  // Automatically convert AI Studio internal dev container hostname (ais-dev-*)
  // to the public shared preview URL (ais-pre-*) so scanning on smartphones does
  // not fail due to Google internal authentication cookies.
  if (origin.includes('ais-dev-')) {
    return origin.replace('ais-dev-', 'ais-pre-');
  }

  return origin;
}

export function buildPublicPortalUrl(
  baseOrigin?: string,
  preferSharedPre = true
): string {
  const chosenOrigin = preferSharedPre
    ? resolvePublicShareOrigin(baseOrigin)
    : (baseOrigin || (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://transportoptim.tosyali.dz')).trim();

  const trimmed = String(chosenOrigin || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return 'https://transportoptim.tosyali.dz/?public=1';
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      parsed.searchParams.set('public', '1');
      parsed.searchParams.delete('login');
      parsed.searchParams.delete('mode');
      parsed.hash = '';
      return parsed.toString();
    } catch {
      return `${trimmed}/?public=1`;
    }
  }
  return `https://${trimmed}/?public=1`;
}

export function buildDevPortalUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    try {
      const parsed = new URL(window.location.origin);
      parsed.searchParams.set('public', '1');
      parsed.searchParams.delete('login');
      parsed.searchParams.delete('mode');
      parsed.hash = '';
      return parsed.toString();
    } catch {
      return `${window.location.origin}/?public=1`;
    }
  }
  return 'https://transportoptim.tosyali.dz/?public=1';
}

export function getSavedCustomPublicQrUrl(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const saved = localStorage.getItem(CUSTOM_QR_URL_STORAGE_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  } catch {
    return null;
  }
}

export function saveCustomPublicQrUrl(url: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!url || !url.trim()) {
      localStorage.removeItem(CUSTOM_QR_URL_STORAGE_KEY);
    } else {
      localStorage.setItem(CUSTOM_QR_URL_STORAGE_KEY, url.trim());
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function normalizeQrTargetUrl(input: string): string {
  const cleaned = String(input || '').trim();
  if (!cleaned) return buildPublicPortalUrl();
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return `https://${cleaned}`;
}

export interface QrReadabilityVerification {
  readable: boolean;
  targetUrl: string;
  decodedUrl?: string;
  matches: boolean;
  hasPublicParam: boolean;
  error?: string;
  version?: number;
  matrixSize?: number;
  errorCorrectionLevel?: 'M' | 'Q' | 'H';
}

/**
 * Optical readability and redirection test using pure byte matrix decoding (jsQR).
 * Verifies that standard smartphone cameras (iOS, Android, Google Lens) can decode
 * the generated QR code reliably and reach the public portal parameter.
 */
export function testQrCodeDecode(
  targetUrl: string,
  errorCorrectionLevel: 'M' | 'Q' | 'H' = 'M'
): QrReadabilityVerification {
  try {
    const normalized = normalizeQrTargetUrl(targetUrl);
    const qrObj = QRCode.create(normalized, {
      errorCorrectionLevel,
    });

    const moduleCount = qrObj.modules.size;
    const margin = 4;
    const scale = 6;
    const size = (moduleCount + margin * 2) * scale;
    const rgba = new Uint8ClampedArray(size * size * 4);

    // Fill white quiet zone background
    rgba.fill(255);

    // Draw dark modules
    for (let r = 0; r < moduleCount; r++) {
      for (let c = 0; c < moduleCount; c++) {
        if (qrObj.modules.get(r, c)) {
          const startX = (c + margin) * scale;
          const startY = (r + margin) * scale;
          for (let y = 0; y < scale; y++) {
            for (let x = 0; x < scale; x++) {
              const idx = ((startY + y) * size + (startX + x)) * 4;
              rgba[idx] = 15;     // R (#0F172A)
              rgba[idx + 1] = 23; // G
              rgba[idx + 2] = 42; // B
              rgba[idx + 3] = 255;
            }
          }
        }
      }
    }

    const decoded = jsQR(rgba, size, size);
    if (!decoded || !decoded.data) {
      return {
        readable: false,
        targetUrl: normalized,
        matches: false,
        hasPublicParam: false,
        error: 'Scan impossible : le décodeur optique n’a pas pu lire le code QR.',
        matrixSize: moduleCount,
        errorCorrectionLevel,
      };
    }

    const decodedText = decoded.data;
    const matches = decodedText === normalized;
    const hasPublicParam =
      decodedText.includes('public=1') ||
      decodedText.includes('mode=public') ||
      decodedText.includes('#public');

    return {
      readable: true,
      targetUrl: normalized,
      decodedUrl: decodedText,
      matches,
      hasPublicParam,
      version: qrObj.version,
      matrixSize: moduleCount,
      errorCorrectionLevel,
    };
  } catch (err: any) {
    return {
      readable: false,
      targetUrl,
      matches: false,
      hasPublicParam: false,
      error: err?.message || 'Erreur lors de la vérification optique du code QR',
    };
  }
}

export async function generatePublicQrDataUrl(
  url: string,
  width = 512,
  errorCorrectionLevel: 'M' | 'Q' | 'H' = 'M'
): Promise<string> {
  const target = normalizeQrTargetUrl(url);
  return QRCode.toDataURL(target, {
    width,
    margin: 3,
    errorCorrectionLevel,
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}

export async function downloadPublicQrPng(url: string): Promise<string> {
  if (typeof document === 'undefined') {
    throw new Error('Browser document required for PNG download');
  }
  const dataUrl = await generatePublicQrDataUrl(url, 1024);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = PUBLIC_QR_PNG_FILENAME;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return PUBLIC_QR_PNG_FILENAME;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load QR code image'));
    img.src = src;
  });
}

export async function exportPublicQrPosterPdf(url: string): Promise<string> {
  if (typeof document === 'undefined') {
    throw new Error('Browser document required for PDF generation');
  }

  const targetUrl = normalizeQrTargetUrl(url);
  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font readiness check failure
    }
  }

  const qrDataUrl = await generatePublicQrDataUrl(targetUrl, 760);
  const qrImage = await loadImage(qrDataUrl);

  // A4 at ~150 DPI
  const W = 1240;
  const H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const latinFont = '"Inter", "Segoe UI", "DejaVu Sans", Arial, sans-serif';
  const arabicFont = '"Noto Sans Arabic", "Noto Kufi Arabic", "Segoe UI", Tahoma, Arial, sans-serif';

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // Top Header Band
  const headerH = 190;
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, W, headerH);
  ctx.fillStyle = '#E11D48';
  ctx.fillRect(0, headerH - 8, W, 8);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.direction = 'ltr';
  ctx.fillStyle = '#F43F5E';
  ctx.font = `bold 18px ${latinFont}`;
  ctx.fillText('TRANSPORTOPTIM · TOSYALI ALGÉRIE (BETHIOUA)', W / 2, 34);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold 38px ${latinFont}`;
  ctx.fillText('Portail Public · Point de Ramassage GPS', W / 2, 74);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = `600 22px ${latinFont}`;
  ctx.fillText('Employee Pickup Point Portal · FR / EN / العربية', W / 2, 130);

  // Trilingual Scan Prompt Banner
  let y = headerH + 34;
  ctx.fillStyle = '#0F172A';
  ctx.font = `bold 26px ${latinFont}`;
  ctx.fillText('Scannez ce code QR avec votre téléphone', W / 2, y);
  y += 38;
  ctx.fillStyle = '#475569';
  ctx.font = `600 21px ${latinFont}`;
  ctx.fillText('Scan this QR code with your smartphone camera', W / 2, y);
  y += 36;
  ctx.direction = 'rtl';
  ctx.fillStyle = '#0F172A';
  ctx.font = `bold 28px ${arabicFont}`;
  ctx.fillText('امسح رمز الاستجابة السريعة بكاميرا هاتفك للدخول مباشرة', W / 2, y);
  ctx.direction = 'ltr';

  // Framed QR Code Card
  y += 62;
  const qrCardSize = 620;
  const qrCardX = (W - qrCardSize) / 2;
  drawRoundedRect(ctx, qrCardX, y, qrCardSize, qrCardSize, 28);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Inner corner accent ring
  const qrImgSize = 556;
  const qrImgOffset = (qrCardSize - qrImgSize) / 2;
  ctx.drawImage(qrImage, qrCardX + qrImgOffset, y + qrImgOffset, qrImgSize, qrImgSize);

  // URL pill below QR
  y += qrCardSize + 28;
  const urlBoxW = 1080;
  const urlBoxX = (W - urlBoxW) / 2;
  ctx.font = `600 18px ${latinFont}`;
  const urlLines = wrapCanvasText(ctx, targetUrl, urlBoxW - 48);
  const urlBoxH = 44 + urlLines.length * 24;
  drawRoundedRect(ctx, urlBoxX, y, urlBoxW, urlBoxH, 12);
  ctx.fillStyle = '#F1F5F9';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = `bold 14px ${latinFont}`;
  ctx.fillText('LIEN DIRECT / DIRECT LINK', W / 2, y + 12);
  ctx.fillStyle = '#0F172A';
  ctx.font = `600 18px ${latinFont}`;
  urlLines.forEach((line, idx) => {
    ctx.fillText(line, W / 2, y + 36 + idx * 24);
  });

  // 3 Trilingual Quick Steps Box
  y += urlBoxH + 34;
  const stepsBoxW = 1080;
  const stepsBoxX = (W - stepsBoxW) / 2;
  const colGap = 20;
  const colW = (stepsBoxW - colGap * 2) / 3;
  const colH = 310;

  const langCards: Array<{
    badge: string;
    dir: 'ltr' | 'rtl';
    font: string;
    lines: string[];
  }> = [
    {
      badge: 'FRANÇAIS',
      dir: 'ltr',
      font: latinFont,
      lines: [
        '1. Scannez le code QR ci-dessus.',
        '2. Saisissez votre Matricule et votre Année de naissance.',
        '3. Confirmez votre arrêt ou choisissez-le sur la carte.',
        '4. Validez pour enregistrer votre point.',
      ],
    },
    {
      badge: 'ENGLISH',
      dir: 'ltr',
      font: latinFont,
      lines: [
        '1. Scan the QR code above.',
        '2. Enter your Badge Number and Birth Year.',
        '3. Confirm your bus stop or pinpoint it on the map.',
        '4. Submit to save your pickup location.',
      ],
    },
    {
      badge: 'العربية',
      dir: 'rtl',
      font: arabicFont,
      lines: [
        '1. امسح رمز QR أعلاه بهاتفك.',
        '2. أدخل رقم الشارة وسنة الميلاد.',
        '3. أكّد نقطة ركوبك أو حدّدها على الخريطة.',
        '4. اضغط على حفظ لاعتماد موقعك.',
      ],
    },
  ];

  langCards.forEach((card, idx) => {
    const cx = stepsBoxX + idx * (colW + colGap);
    drawRoundedRect(ctx, cx, y, colW, colH, 16);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Header pill
    drawRoundedRect(ctx, cx, y, colW, 44, 16);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.direction = card.dir;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 17px ${card.font}`;
    ctx.fillText(card.badge, cx + colW / 2, y + 12);

    // Body lines
    const padX = 18;
    const isRtl = card.dir === 'rtl';
    ctx.textAlign = isRtl ? 'right' : 'left';
    ctx.fillStyle = '#334155';
    ctx.font = `500 16px ${card.font}`;
    let ly = y + 62;
    card.lines.forEach((item) => {
      const wrapped = wrapCanvasText(ctx, item, colW - padX * 2);
      wrapped.forEach((wLine) => {
        if (ly + 20 > y + colH - 12) return;
        ctx.fillText(wLine, isRtl ? cx + colW - padX : cx + padX, ly);
        ly += 22;
      });
      ly += 10;
    });
    ctx.direction = 'ltr';
  });

  // Footer
  const footerY = H - 72;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(80, footerY);
  ctx.lineTo(W - 80, footerY);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 15px ${latinFont}`;
  ctx.fillText(
    'Tosyali Algérie (Bethioua) · Transport du Personnel · Conforme Loi n° 18-07 sur la protection des données personnelles',
    W / 2,
    footerY + 20
  );

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297, undefined, 'FAST');
  doc.save(PUBLIC_QR_POSTER_PDF_FILENAME);
  return PUBLIC_QR_POSTER_PDF_FILENAME;
}
