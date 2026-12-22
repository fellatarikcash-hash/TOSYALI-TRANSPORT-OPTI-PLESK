import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';

export type GuideLang = 'fr' | 'en' | 'ar';

export interface GuideStepBlock {
  number: string;
  badge: string;
  title: string;
  bullets: string[];
  accentColor: string;
  bgTint: string;
  borderTint: string;
}

export interface GuideMethodItem {
  label: string;
  title: string;
  description: string;
}

export interface GuidePageContent {
  lang: GuideLang;
  dir: 'ltr' | 'rtl';
  langPill: string;
  title: string;
  subtitle: string;
  overviewTitle: string;
  overviewText: string;
  steps: GuideStepBlock[];
  methodsTitle: string;
  methods: GuideMethodItem[];
  validationTitle: string;
  validationMandatory: string;
  validationOptional: string;
  validationNote: string;
  tipsTitle: string;
  tips: string[];
  footerText: string;
}

export const PUBLIC_GUIDE_FILENAME =
  'Guide_Utilisation_Portail_Public_TransportOptim_FR_EN_AR.pdf';

export const PUBLIC_GUIDE_CONTENT: GuidePageContent[] = [
  {
    lang: 'fr',
    dir: 'ltr',
    langPill: 'FRANÇAIS · Page 1 / 3',
    title: 'Guide d’utilisation — Portail Public Employés',
    subtitle: 'Collecte et Vérification des Points de Ramassage GPS · Tosyali Algérie (Bethioua)',
    overviewTitle: 'À quoi sert ce portail & comment y accéder ?',
    overviewText:
      'Ce portail permet à chaque salarié de vérifier sa position de ramassage, de la confirmer en 1 clic ou de pointer son arrêt sur la carte. Scannez le code QR ci-contre avec l’appareil photo de votre smartphone pour ouvrir directement l’application sans mot de passe ni installation.',
    steps: [
      {
        number: '1',
        badge: 'ÉTAPE 1 · ACCÈS & IDENTIFICATION',
        title: 'Scanner le QR code et s’identifier avec Matricule + Année de naissance',
        bullets: [
          'Scannez le code QR avec votre téléphone ou cliquez sur le lien direct pour ouvrir le portail public.',
          'En haut à droite, choisissez votre langue : Français, English ou العربية.',
          'Saisissez votre Numéro de badge (Matricule), ex. EMP-1002 ou simplement 1002.',
          'Saisissez votre Année de naissance à 4 chiffres (ex. 1988), puis cliquez sur « Accéder à mon espace ».',
          'Si votre année de naissance n’est pas encore enregistrée ou en cas de blocage, contactez le service Transport / RH.',
        ],
        accentColor: '#E11D48',
        bgTint: '#FFF1F2',
        borderTint: '#FECDD3',
      },
      {
        number: '2',
        badge: 'ÉTAPE 2 · VÉRIFICATION',
        title: 'Contrôler ou corriger votre point de ramassage enregistré',
        bullets: [
          'Si une position existe déjà, elle s’affiche sur la carte OpenStreetMap avec votre commune et la distance estimée jusqu’à Tosyali.',
          'Si un bandeau orange signale une position approximative (centre commune/wilaya), mettez à jour votre point exact.',
          'Si la position affichée est exacte, cliquez sur « ✓ Mon point actuel est correct (Confirmer) ».',
          'Pour la modifier, cliquez sur « ✎ Choisir / Corriger mon point de ramassage » ou déplacez directement le marqueur rouge.',
        ],
        accentColor: '#059669',
        bgTint: '#ECFDF5',
        borderTint: '#A7F3D0',
      },
    ],
    methodsTitle: 'ÉTAPE 3 · 4 méthodes au choix pour définir votre point de ramassage',
    methods: [
      {
        label: '1',
        title: 'Points existants (Recommandé)',
        description:
          'Recherchez un arrêt par nom ou commune, filtrez par wilaya et cliquez sur l’arrêt souhaité.',
      },
      {
        label: '2',
        title: 'Détecter ma position GPS',
        description:
          'Activez la géolocalisation de votre téléphone/navigateur lorsque vous êtes sur votre point de montée.',
      },
      {
        label: '3',
        title: 'Pointer sur la carte',
        description:
          'Cliquez directement sur OpenStreetMap, glissez le marqueur rouge ou cliquez sur un arrêt bleu.',
      },
      {
        label: '4',
        title: 'Coordonnées manuelles / Lien Maps',
        description:
          'Saisissez Latitude / Longitude ou collez un lien Google Maps (ex. 35.8042, -0.2594), puis cliquez sur Localiser.',
      },
    ],
    validationTitle: 'ÉTAPE 4 · Champs requis et validation finale',
    validationMandatory:
      'Champs obligatoires : Numéro de badge vérifié + Wilaya de résidence (Oran, Mostaganem, Mascara, Relizane, Sidi Bel Abbès, Aïn Témouchent, Autre) + Localisation GPS valide dans la zone Ouest algérien.',
    validationOptional:
      'Champs facultatifs : Daïra et Commune (déduites automatiquement), précision d’adresse ou nom de l’arrêt, numéro de bus habituel.',
    validationNote:
      'Cochez l’accord Loi n° 18-07 puis cliquez sur « Enregistrer et valider mon point de ramassage ». Vos données sont enregistrées immédiatement (ou mises en file locale hors-ligne).',
    tipsTitle: 'Conseils pratiques & confidentialité',
    tips: [
      'Privilégiez un point de ramassage existant proche de votre domicile pour faciliter la prise en charge collective.',
      'En cas d’erreur GPS sur ordinateur fixe, utilisez « Pointer sur la carte » ou collez un lien Google Maps pris depuis votre téléphone.',
      'Vos données servent uniquement à la planification du transport Tosyali Algérie (conformément à la Loi n° 18-07).',
    ],
    footerText: 'TransportOptim · Tosyali Algérie (Bethioua) · Guide Portail Public · FR / EN / العربية',
  },
  {
    lang: 'en',
    dir: 'ltr',
    langPill: 'ENGLISH · Page 2 / 3',
    title: 'User Guide — Employee Public Portal',
    subtitle: 'GPS Pickup Point Collection & Verification · Tosyali Algeria (Bethioua)',
    overviewTitle: 'What is this portal for & how to access it?',
    overviewText:
      'This public portal lets every employee check their registered pickup location, confirm it in 1 click, or pinpoint a precise bus stop on the map. Scan the QR code on the right with your phone camera to open the application directly with no password or installation needed.',
    steps: [
      {
        number: '1',
        badge: 'STEP 1 · ACCESS & LOGIN',
        title: 'Scan the QR code & sign in with Badge Number + Birth Year',
        bullets: [
          'Scan the QR code with your smartphone camera or click the direct URL to open the public portal.',
          'At the top right, choose your preferred language: Français, English, or العربية.',
          'Enter your Badge Number (Employee ID), e.g. EMP-1002 or simply 1002.',
          'Enter your 4-digit Birth Year (e.g. 1988), then click “Access My Space”.',
          'If your birth year is not yet recorded or login fails, contact Transport / HR to update your employee file.',
        ],
        accentColor: '#E11D48',
        bgTint: '#FFF1F2',
        borderTint: '#FECDD3',
      },
      {
        number: '2',
        badge: 'STEP 2 · REVIEW',
        title: 'Check or update your currently registered pickup point',
        bullets: [
          'If coordinates already exist, OpenStreetMap displays your marker, municipality, and estimated distance to Tosyali.',
          'If an amber warning banner states your position is approximate or default (municipality/wilaya center), update it.',
          'If your stop is accurate, click “✓ My current pickup point is correct (Confirm)”.',
          'To change it, click “✎ Choose / Update my pickup point” or drag the red marker directly on the map.',
        ],
        accentColor: '#059669',
        bgTint: '#ECFDF5',
        borderTint: '#A7F3D0',
      },
    ],
    methodsTitle: 'STEP 3 · 4 ways to set your pickup location',
    methods: [
      {
        label: '1',
        title: 'Existing stops (Recommended)',
        description:
          'Search a bus stop by name or municipality, filter by Wilaya, and click a stop to auto-fill coordinates.',
      },
      {
        label: '2',
        title: 'Detect my GPS location',
        description:
          'Allow browser/phone GPS permission while standing at your pickup spot for high-accuracy capture.',
      },
      {
        label: '3',
        title: 'Pinpoint on map',
        description:
          'Click anywhere on OpenStreetMap, drag the red pin, or click an existing blue bus stop marker.',
      },
      {
        label: '4',
        title: 'Manual coordinates / Maps link',
        description:
          'Type Latitude / Longitude or paste a Google Maps / OpenStreetMap link (e.g. 35.8042, -0.2594) and click Locate.',
      },
    ],
    validationTitle: 'STEP 4 · Required fields and final submission',
    validationMandatory:
      'Required fields: Verified Badge ID + Wilaya of residence (Oran, Mostaganem, Mascara, Relizane, Sidi Bel Abbès, Aïn Témouchent, Other) + Valid GPS coordinates in Western Algeria.',
    validationOptional:
      'Optional fields: Daira and Municipality (auto-detected from GPS), address landmark or stop name, usual bus number.',
    validationNote:
      'Keep the Law No. 18-07 consent box checked and click “Save and Confirm My Pickup Point”. Changes sync immediately (or queue locally if offline).',
    tipsTitle: 'Quick tips & data privacy',
    tips: [
      'Selecting an existing pickup stop near your home helps group nearby colleagues onto faster bus lines.',
      'On desktop PCs without GPS, use “Pinpoint on map” or paste a Google Maps link shared from your smartphone.',
      'Coordinates are processed solely for Tosyali Algeria staff transport planning (Algerian Law No. 18-07).',
    ],
    footerText: 'TransportOptim · Tosyali Algeria (Bethioua) · Public Portal Guide · FR / EN / العربية',
  },
  {
    lang: 'ar',
    dir: 'rtl',
    langPill: 'العربية · الصفحة 3 / 3',
    title: 'دليل الاستخدام — البوابة العامة للعمال',
    subtitle: 'تسجيل وتأكيد نقاط الركوب الجغرافية GPS · شركة توسيالي الجزائر (بطيوة)',
    overviewTitle: 'ما هو الغرض من هذه البوابة وكيفية الدخول إليها؟',
    overviewText:
      'تتيح هذه البوابة لكل عامل التحقق من نقطة ركوبه المسجلة، وتأكيدها بنقرة واحدة، أو اختيار موقف دقيق على الخريطة. امسح رمز الاستجابة السريعة (QR) الظاهر جانباً بكاميرا هاتفك لفتح البوابة مباشرة دون الحاجة لأي تطبيق أو كلمة سر.',
    steps: [
      {
        number: '1',
        badge: 'الخطوة 1 · الدخول الآمن',
        title: 'مسح رمز QR والدخول برقم الشارة + سنة الميلاد',
        bullets: [
          'امسح رمز QR بكاميرا هاتفك أو اضغط على الرابط المباشر لفتح البوابة العامة.',
          'في أعلى الصفحة، اختر لغتك المفضلة: Français أو English أو العربية.',
          'أدخل رقم الشارة (الماتريكول)، مثال: EMP-1002 أو الرقم فقط 1002.',
          'أدخل سنة الميلاد المكوّنة من 4 أرقام (مثال: 1988)، ثم اضغط على « الدخول إلى حسابي ».',
          'إذا لم تكن سنة ميلادك مسجلة بعد أو تعذر الدخول، تواصل مع مصلحة النقل أو الموارد البشرية.',
        ],
        accentColor: '#E11D48',
        bgTint: '#FFF1F2',
        borderTint: '#FECDD3',
      },
      {
        number: '2',
        badge: 'الخطوة 2 · المراجعة',
        title: 'مراجعة نقطة الركوب الحالية أو تعديلها',
        bullets: [
          'إذا كانت لديك إحداثيات مسجلة، ستظهر على خريطة OpenStreetMap مع البلدية والمسافة التقديرية إلى مركب توسيالي.',
          'إذا ظهر تنبيه برتقالي يفيد بأن الموقع افتراضي أو تقريبي (مركز البلدية أو الولاية)، يرجى تحديد موقعك الدقيق.',
          'إذا كانت النقطة الظاهرة صحيحة، اضغط على « ✓ نقطة الركوب الحالية صحيحة (تأكيد) ».',
          'للتعديل، اضغط على « ✎ اختيار أو تعديل نقطة الركوب » أو اسحب العلامة الحمراء مباشرة على الخريطة.',
        ],
        accentColor: '#059669',
        bgTint: '#ECFDF5',
        borderTint: '#A7F3D0',
      },
    ],
    methodsTitle: 'الخطوة 3 · 4 طرق لتحديد نقطة الركوب الخاصة بك',
    methods: [
      {
        label: '1',
        title: 'نقاط التجمع الموجودة (مستحسن)',
        description:
          'ابحث عن المحطة بالاسم أو البلدية، صفِّ حسب الولاية، ثم انقر على المحطة المناسبة لتعبئة البيانات تلقائياً.',
      },
      {
        label: '2',
        title: 'التقاط موقعي الحالي عبر GPS',
        description:
          'فعّل خدمة تحديد الموقع في هاتفك أو متصفحك أثناء تواجدك في نقطة الركوب لالتقاط الإحداثيات بدقة.',
      },
      {
        label: '3',
        title: 'التحديد المباشر على الخريطة',
        description:
          'انقر مباشرة على خريطة OpenStreetMap، أو اسحب الدبوس الأحمر، أو اختر محطة زرقاء موجودة.',
      },
      {
        label: '4',
        title: 'إحداثيات يدوية / رابط خرائط جوجل',
        description:
          'أدخل خط العرض والطول أو الصق رابط Google Maps (مثال: 35.8042, -0.2594) ثم اضغط على « تحديد ».',
      },
    ],
    validationTitle: 'الخطوة 4 · الحقول الإلزامية والحفظ النهائي',
    validationMandatory:
      'الحقول الإلزامية: رقم الشارة المتحقق منه + ولاية الإقامة (وهران، مستغانم، معسكر، غليزان، سيدي بلعباس، عين تموشنت، أخرى) + موقع GPS صحيح في غرب الجزائر.',
    validationOptional:
      'الحقول الاختيارية: الدائرة والبلدية (تُحددان تلقائياً من الموقع)، توضيح العنوان أو اسم الموقف، ورقم الحافلة المعتادة.',
    validationNote:
      'تأكد من تفعيل خانة الموافقة (القانون 18-07) ثم اضغط على « حفظ واعتماد نقطة الركوب ». يتم الحفظ فوراً في قاعدة البيانات (أو محلياً عند انقطاع الشبكة).',
    tipsTitle: 'نصائح سريعة وحماية المعطيات',
    tips: [
      'يُفضّل اختيار نقطة تجمع معتمدة قريبة من سكنك لتسهيل تنظيم الخطوط وتقليص مدة الرحلة.',
      'عند استخدام حاسوب مكتبي بدون GPS، استخدم التحديد على الخريطة أو انسخ رابط خرائط جوجل من هاتفك.',
      'تُستعمل بيانات الموقع حصرياً لتنظيم نقل عمال توسيالي الجزائر طبقاً لأحكام القانون رقم 18-07.',
    ],
    footerText: 'TransportOptim · توسيالي الجزائر (بطيوة) · دليل البوابة العامة · FR / EN / العربية',
  },
];

export function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
      }
      // Handle overly long single tokens gracefully
      if (ctx.measureText(word).width > maxWidth) {
        let slice = '';
        for (const ch of word) {
          if (ctx.measureText(slice + ch).width <= maxWidth) {
            slice += ch;
          } else {
            if (slice) lines.push(slice);
            slice = ch;
          }
        }
        current = slice;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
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

function getFontStack(lang: GuideLang): string {
  if (lang === 'ar') {
    return '"Noto Sans Arabic", "Noto Kufi Arabic", "Segoe UI", Tahoma, Arial, sans-serif';
  }
  return '"Inter", "Segoe UI", "DejaVu Sans", Arial, sans-serif';
}

function renderGuidePageCanvas(
  page: GuidePageContent,
  pageIndex: number,
  totalPages: number,
  qrImage?: HTMLImageElement | null,
  directTargetUrl?: string
): HTMLCanvasElement {
  // A4 at ~150 DPI (1240 x 1754) -> crisp 210 x 297 mm PDF output
  const W = 1240;
  const H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const font = getFontStack(page.lang);
  const isRtl = page.dir === 'rtl';
  const marginX = 56;
  const contentW = W - marginX * 2;
  const startX = isRtl ? W - marginX : marginX;

  ctx.direction = page.dir;
  ctx.textBaseline = 'top';

  // White background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // Top Header Banner
  const headerH = 152;
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, W, headerH);
  ctx.fillStyle = '#E11D48';
  ctx.fillRect(0, headerH - 6, W, 6);

  // Brand emblem on left (or right in RTL)
  const emblemSize = 54;
  const emblemX = isRtl ? W - marginX - emblemSize : marginX;
  const emblemY = 30;
  drawRoundedRect(ctx, emblemX, emblemY, emblemSize, emblemSize, 12);
  ctx.fillStyle = '#E11D48';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold 24px ${getFontStack('fr')}`;
  ctx.textAlign = 'center';
  ctx.fillText('TO', emblemX + emblemSize / 2, emblemY + 14);

  // Language Pill in header corner opposite emblem
  const pillW = 240;
  const pillH = 34;
  const pillX = isRtl ? marginX : W - marginX - pillW;
  const pillY = 30;
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 17);
  ctx.fillStyle = '#1E293B';
  ctx.fill();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `bold 15px ${font}`;
  ctx.textAlign = 'center';
  ctx.fillText(page.langPill, pillX + pillW / 2, pillY + 8);

  // Title & Subtitle in header
  const titleX = isRtl ? W - marginX - emblemSize - 18 : marginX + emblemSize + 18;
  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold 30px ${font}`;
  ctx.fillText(page.title, titleX, 32);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = `500 17px ${font}`;
  ctx.fillText(page.subtitle, titleX, 76);

  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 14px ${font}`;
  ctx.fillText(
    page.lang === 'ar'
      ? 'بوابة الموظفين · تسجيل وتحديث نقطة الركوب عن بُعد · امسح رمز QR للدخول'
      : page.lang === 'en'
      ? 'Self-Service Staff Portal · Scan QR code with phone camera for instant access'
      : 'Portail employé en libre-service · Scannez le code QR avec votre smartphone',
    titleX,
    108
  );

  let y = headerH + 24;

  // Overview Callout Card + Embedded Scannable QR Code Frame
  const hasQr = Boolean(qrImage);
  const qrBoxW = hasQr ? 220 : 0;
  const overviewCardW = hasQr ? contentW - qrBoxW - 18 : contentW;
  const overviewX = isRtl && hasQr ? marginX + qrBoxW + 18 : marginX;
  const qrBoxX = isRtl ? marginX : marginX + overviewCardW + 18;

  ctx.font = `500 16.5px ${font}`;
  const overviewLines = wrapCanvasText(ctx, page.overviewText, overviewCardW - 44);
  const overviewH = Math.max(168, 48 + overviewLines.length * 24 + 32);

  // Draw Overview Box
  drawRoundedRect(ctx, overviewX, y, overviewCardW, overviewH, 12);
  ctx.fillStyle = '#EFF6FF';
  ctx.fill();
  ctx.strokeStyle = '#BFDBFE';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.fillStyle = '#1E3A8A';
  ctx.font = `bold 18.5px ${font}`;
  ctx.fillText(page.overviewTitle, isRtl ? overviewX + overviewCardW - 22 : overviewX + 22, y + 15);

  ctx.fillStyle = '#1E40AF';
  ctx.font = `500 16px ${font}`;
  overviewLines.forEach((line, idx) => {
    ctx.fillText(line, isRtl ? overviewX + overviewCardW - 22 : overviewX + 22, y + 46 + idx * 23);
  });

  // Direct link pill in overview box bottom
  if (directTargetUrl) {
    const linkY = y + overviewH - 28;
    ctx.fillStyle = '#3B82F6';
    ctx.font = `bold 13px ${getFontStack('fr')}`;
    ctx.fillText(
      `Lien direct : ${directTargetUrl.replace(/^https?:\/\//, '')}`,
      isRtl ? overviewX + overviewCardW - 22 : overviewX + 22,
      linkY
    );
  }

  // Draw Scannable QR Code Frame
  if (hasQr && qrImage) {
    drawRoundedRect(ctx, qrBoxX, y, qrBoxW, overviewH, 12);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Top pill on QR Card
    drawRoundedRect(ctx, qrBoxX, y, qrBoxW, 30, 12);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 12px ${font}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      page.lang === 'ar'
        ? 'امسح للدخول بكاميرا هاتفك'
        : page.lang === 'en'
        ? 'SCAN WITH SMARTPHONE'
        : 'SCANNEZ AVEC SMARTPHONE',
      qrBoxX + qrBoxW / 2,
      y + 7
    );

    // Draw QR code image
    const qrSize = Math.min(124, overviewH - 58);
    const qx = qrBoxX + (qrBoxW - qrSize) / 2;
    const qy = y + 34;
    ctx.drawImage(qrImage, qx, qy, qrSize, qrSize);

    // Bottom caption
    ctx.fillStyle = '#64748B';
    ctx.font = `bold 11px ${font}`;
    ctx.fillText(
      page.lang === 'ar' ? 'رمز QR مجرب وصالح 100%' : 'Accès direct sans mot de passe',
      qrBoxX + qrBoxW / 2,
      y + overviewH - 20
    );
  }

  y += overviewH + 18;

  // Step 1 & Step 2 Cards
  for (const step of page.steps) {
    ctx.font = `400 16px ${font}`;
    const wrappedBullets = step.bullets.map((b) =>
      wrapCanvasText(ctx, b, contentW - 92)
    );
    const totalBulletLines = wrappedBullets.reduce((s, lines) => s + lines.length, 0);
    const cardH = 64 + totalBulletLines * 23 + (step.bullets.length - 1) * 7 + 16;

    drawRoundedRect(ctx, marginX, y, contentW, cardH, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = step.borderTint;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Top tint bar inside card
    drawRoundedRect(ctx, marginX, y, contentW, 46, 14);
    ctx.fillStyle = step.bgTint;
    ctx.fill();

    // Number circle
    const numSize = 30;
    const numX = isRtl ? W - marginX - 18 - numSize : marginX + 18;
    const numY = y + 8;
    drawRoundedRect(ctx, numX, numY, numSize, numSize, 15);
    ctx.fillStyle = step.accentColor;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 16px ${font}`;
    ctx.textAlign = 'center';
    ctx.fillText(step.number, numX + numSize / 2, numY + 6);

    // Step badge + title
    const headX = isRtl ? numX - 14 : numX + numSize + 14;
    ctx.textAlign = isRtl ? 'right' : 'left';
    ctx.fillStyle = step.accentColor;
    ctx.font = `bold 12.5px ${font}`;
    ctx.fillText(step.badge, headX, y + 6);

    ctx.fillStyle = '#0F172A';
    ctx.font = `bold 18.5px ${font}`;
    ctx.fillText(step.title, headX, y + 22);

    // Bullets
    let by = y + 58;
    ctx.font = `400 16px ${font}`;
    wrappedBullets.forEach((lines) => {
      lines.forEach((line, lIdx) => {
        if (lIdx === 0) {
          ctx.fillStyle = step.accentColor;
          ctx.font = `bold 16px ${font}`;
          ctx.fillText('•', isRtl ? W - marginX - 28 : marginX + 28, by);
        }
        ctx.fillStyle = '#334155';
        ctx.font = `400 16px ${font}`;
        ctx.fillText(line, isRtl ? W - marginX - 50 : marginX + 50, by);
        by += 23;
      });
      by += 6;
    });

    y += cardH + 16;
  }

  // Step 3: 4 Methods (2 x 2 grid)
  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = `bold 18.5px ${font}`;
  ctx.fillText(page.methodsTitle, startX, y);
  y += 28;

  const colGap = 18;
  const boxW = (contentW - colGap) / 2;
  ctx.font = `400 15px ${font}`;
  const methodLineSets = page.methods.map((m) => wrapCanvasText(ctx, m.description, boxW - 36));
  const row1Lines = Math.max(methodLineSets[0]?.length || 2, methodLineSets[1]?.length || 2);
  const row2Lines = Math.max(methodLineSets[2]?.length || 2, methodLineSets[3]?.length || 2);
  const row1H = 50 + row1Lines * 21 + 12;
  const row2H = 50 + row2Lines * 21 + 12;

  page.methods.forEach((m, idx) => {
    const row = Math.floor(idx / 2);
    const col = idx % 2;
    const visualCol = isRtl ? 1 - col : col;
    const bx = marginX + visualCol * (boxW + colGap);
    const by = y + (row === 0 ? 0 : row1H + 12);
    const bh = row === 0 ? row1H : row2H;

    drawRoundedRect(ctx, bx, by, boxW, bh, 12);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Small numbered tag
    const tagSize = 24;
    const tagX = isRtl ? bx + boxW - 14 - tagSize : bx + 14;
    const tagY = by + 12;
    drawRoundedRect(ctx, tagX, tagY, tagSize, tagSize, 6);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 13px ${font}`;
    ctx.textAlign = 'center';
    ctx.fillText(m.label, tagX + tagSize / 2, tagY + 4);

    const mTitleX = isRtl ? tagX - 10 : tagX + tagSize + 10;
    ctx.textAlign = isRtl ? 'right' : 'left';
    ctx.fillStyle = '#0F172A';
    ctx.font = `bold 16px ${font}`;
    ctx.fillText(m.title, mTitleX, by + 14);

    ctx.fillStyle = '#475569';
    ctx.font = `400 15px ${font}`;
    (methodLineSets[idx] || []).forEach((line, lIdx) => {
      ctx.fillText(line, isRtl ? bx + boxW - 16 : bx + 16, by + 46 + lIdx * 21);
    });
  });

  y += row1H + row2H + 28;

  // Step 4: Validation & Fields Card
  ctx.font = `400 15.5px ${font}`;
  const mandLines = wrapCanvasText(ctx, page.validationMandatory, contentW - 44);
  const optLines = wrapCanvasText(ctx, page.validationOptional, contentW - 44);
  const noteLines = wrapCanvasText(ctx, page.validationNote, contentW - 44);
  const valH =
    44 + (mandLines.length + optLines.length + noteLines.length) * 22 + 24;

  drawRoundedRect(ctx, marginX, y, contentW, valH, 12);
  ctx.fillStyle = '#FFFBEB';
  ctx.fill();
  ctx.strokeStyle = '#FCD34D';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.fillStyle = '#92400E';
  ctx.font = `bold 17.5px ${font}`;
  ctx.fillText(page.validationTitle, isRtl ? startX - 22 : startX + 22, y + 13);

  let vy = y + 40;
  ctx.fillStyle = '#1E293B';
  ctx.font = `600 15.5px ${font}`;
  mandLines.forEach((line) => {
    ctx.fillText(line, isRtl ? startX - 22 : startX + 22, vy);
    vy += 22;
  });
  vy += 3;
  ctx.fillStyle = '#475569';
  ctx.font = `400 15.5px ${font}`;
  optLines.forEach((line) => {
    ctx.fillText(line, isRtl ? startX - 22 : startX + 22, vy);
    vy += 22;
  });
  vy += 3;
  ctx.fillStyle = '#065F46';
  ctx.font = `600 15.5px ${font}`;
  noteLines.forEach((line) => {
    ctx.fillText(line, isRtl ? startX - 22 : startX + 22, vy);
    vy += 22;
  });

  y += valH + 16;

  // Tips / Privacy block
  const footerY = H - 64;
  const maxTipsBottom = footerY - 14;
  ctx.font = `400 15px ${font}`;
  const wrappedTips = page.tips.map((t) => wrapCanvasText(ctx, t, contentW - 64));
  const tipsLineCount = wrappedTips.reduce((s, l) => s + l.length, 0);
  const tipsH = Math.min(maxTipsBottom - y, 44 + tipsLineCount * 21 + page.tips.length * 4 + 8);

  if (tipsH > 70) {
    drawRoundedRect(ctx, marginX, y, contentW, tipsH, 12);
    ctx.fillStyle = '#F1F5F9';
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = `bold 16.5px ${font}`;
    ctx.fillText(page.tipsTitle, isRtl ? startX - 20 : startX + 20, y + 11);

    let ty = y + 38;
    ctx.font = `400 15px ${font}`;
    wrappedTips.forEach((lines) => {
      lines.forEach((line, lIdx) => {
        if (ty + 18 > y + tipsH - 6) return;
        if (lIdx === 0) {
          ctx.fillStyle = '#E11D48';
          ctx.fillText('✓', isRtl ? W - marginX - 20 : marginX + 20, ty);
        }
        ctx.fillStyle = '#334155';
        ctx.fillText(line, isRtl ? W - marginX - 42 : marginX + 42, ty);
        ty += 21;
      });
      ty += 4;
    });
  }

  // Footer
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(marginX, footerY);
  ctx.lineTo(W - marginX, footerY);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = `500 13px ${font}`;
  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.fillText(page.footerText, startX, footerY + 14);

  ctx.textAlign = isRtl ? 'left' : 'right';
  ctx.font = `bold 13px ${font}`;
  ctx.fillText(
    `${pageIndex + 1} / ${totalPages}`,
    isRtl ? marginX : W - marginX,
    footerY + 14
  );

  return canvas;
}

function loadImageAsync(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for PDF guide'));
    img.src = src;
  });
}

export async function exportPublicPortalGuidePdf(
  preferredFirstLang?: GuideLang,
  customQrUrl?: string
): Promise<string> {
  if (typeof document === 'undefined') {
    throw new Error('Browser document required for PDF rendering');
  }

  const rawOrigin =
    customQrUrl ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.includes('ais-dev-')
        ? window.location.origin.replace('ais-dev-', 'ais-pre-')
        : window.location.origin
      : 'https://transportoptim.tosyali.dz');

  let directUrl = rawOrigin.trim();
  if (/^https?:\/\//i.test(directUrl)) {
    try {
      const p = new URL(directUrl);
      p.searchParams.set('public', '1');
      directUrl = p.toString();
    } catch {
      directUrl = `${directUrl}/?public=1`;
    }
  } else {
    directUrl = `https://${directUrl}/?public=1`;
  }

  // Generate crisp QR code to embed directly on every page of the guide
  let qrImg: HTMLImageElement | null = null;
  try {
    const qrDataUrl = await QRCode.toDataURL(directUrl, {
      width: 360,
      margin: 3,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    });
    qrImg = await loadImageAsync(qrDataUrl);
  } catch {
    // If QR rendering fails in restricted environment, proceed with text guide
  }

  // Put user's active language first or standard FR -> EN -> AR order
  const orderedPages = preferredFirstLang
    ? [
        ...PUBLIC_GUIDE_CONTENT.filter((p) => p.lang === preferredFirstLang),
        ...PUBLIC_GUIDE_CONTENT.filter((p) => p.lang !== preferredFirstLang),
      ]
    : PUBLIC_GUIDE_CONTENT;

  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font readiness check error
    }
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  orderedPages.forEach((pageContent, idx) => {
    if (idx > 0) {
      doc.addPage('a4', 'portrait');
    }
    const canvas = renderGuidePageCanvas(pageContent, idx, orderedPages.length, qrImg, directUrl);
    const dataUrl = canvas.toDataURL('image/png');
    doc.addImage(dataUrl, 'PNG', 0, 0, 210, 297, undefined, 'FAST');
  });

  doc.save(PUBLIC_GUIDE_FILENAME);
  return PUBLIC_GUIDE_FILENAME;
}

