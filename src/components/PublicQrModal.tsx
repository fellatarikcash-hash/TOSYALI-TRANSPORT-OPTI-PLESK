import React, { useEffect, useState } from 'react';
import {
  QrCode,
  X,
  Download,
  FileDown,
  Copy,
  Check,
  RotateCcw,
  Loader2,
  AlertTriangle,
  Smartphone,
  ExternalLink,
  ShieldCheck,
  BookOpen,
  CheckCircle2,
  Globe,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import {
  buildPublicPortalUrl,
  buildDevPortalUrl,
  downloadPublicQrPng,
  exportPublicQrPosterPdf,
  generatePublicQrDataUrl,
  getSavedCustomPublicQrUrl,
  normalizeQrTargetUrl,
  saveCustomPublicQrUrl,
  testQrCodeDecode,
  QrReadabilityVerification,
} from '../lib/publicQrCode';
import { exportPublicPortalGuidePdf } from '../lib/publicGuidePdfExport';

interface PublicQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  usePublicTrilingual?: boolean;
}

export const PublicQrModal: React.FC<PublicQrModalProps> = ({
  isOpen,
  onClose,
  usePublicTrilingual = false,
}) => {
  const { publicLang, tr, tr3 } = useI18n();
  const isRtl = usePublicTrilingual && publicLang === 'ar';
  const t = (fr: string, en: string, ar: string) =>
    usePublicTrilingual ? tr3(fr, en, ar) : tr(fr, en);

  const sharedRecommendedUrl = buildPublicPortalUrl(undefined, true);
  const currentDevUrl = buildDevPortalUrl();
  const defaultUrl = sharedRecommendedUrl;

  const [targetUrl, setTargetUrl] = useState<string>(
    () => getSavedCustomPublicQrUrl() || defaultUrl
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isExportingPng, setIsExportingPng] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isExportingGuide, setIsExportingGuide] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verification, setVerification] = useState<QrReadabilityVerification | null>(null);

  const normalizedUrl = normalizeQrTargetUrl(targetUrl);

  // Generate QR & automatically execute optical decode test
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsGenerating(true);
    setErrorMsg(null);

    // Run optical decoding verification in parallel
    const verifyPromise = testQrCodeDecode(normalizedUrl);

    generatePublicQrDataUrl(normalizedUrl, 480)
      .then(async (dataUrl) => {
        const vResult = await verifyPromise;
        if (!cancelled) {
          setQrDataUrl(dataUrl);
          setVerification(vResult);
          setIsGenerating(false);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setErrorMsg(
            err?.message ||
              t(
                'Impossible de générer le code QR.',
                'Unable to generate QR code.',
                'تعذر إنشاء رمز الاستجابة السريعة.'
              )
          );
          setIsGenerating(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, normalizedUrl]);

  if (!isOpen) return null;

  const handleUrlChange = (value: string) => {
    setTargetUrl(value);
    if (value.trim() === defaultUrl) {
      saveCustomPublicQrUrl(null);
    } else {
      saveCustomPublicQrUrl(value);
    }
  };

  const handleResetUrl = () => {
    setTargetUrl(defaultUrl);
    saveCustomPublicQrUrl(null);
  };

  const handleSelectPreset = (url: string) => {
    setTargetUrl(url);
    if (url === defaultUrl) {
      saveCustomPublicQrUrl(null);
    } else {
      saveCustomPublicQrUrl(url);
    }
  };

  const handleCopyUrl = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(normalizedUrl);
      } else {
        const ta = document.createElement('textarea');
        ta.value = normalizedUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg(
        t(
          'Copie impossible automatiquement — sélectionnez le lien manuellement.',
          'Unable to copy automatically — please copy the link manually.',
          'تعذر النسخ تلقائياً — يرجى نسخ الرابط يدوياً.'
        )
      );
    }
  };

  const handleDownloadPng = async () => {
    if (isExportingPng) return;
    setIsExportingPng(true);
    setErrorMsg(null);
    try {
      await downloadPublicQrPng(normalizedUrl);
    } catch (err: any) {
      setErrorMsg(err?.message || t('Erreur de téléchargement PNG.', 'PNG download failed.', 'فشل تحميل صورة PNG.'));
    } finally {
      setIsExportingPng(false);
    }
  };

  const handleDownloadPosterPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    setErrorMsg(null);
    try {
      await exportPublicQrPosterPdf(normalizedUrl);
    } catch (err: any) {
      setErrorMsg(err?.message || t('Erreur de génération du PDF.', 'PDF generation failed.', 'فشل إنشاء ملف PDF.'));
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleDownloadGuidePdf = async () => {
    if (isExportingGuide) return;
    setIsExportingGuide(true);
    setErrorMsg(null);
    try {
      await exportPublicPortalGuidePdf(publicLang, normalizedUrl);
    } catch (err: any) {
      setErrorMsg(err?.message || t('Erreur lors du téléchargement du guide PDF.', 'Failed to download PDF guide.', 'فشل تحميل دليل الاستخدام بصيغة PDF.'));
    } finally {
      setIsExportingGuide(false);
    }
  };

  const handleNavigateInCurrentWindow = () => {
    if (typeof window !== 'undefined') {
      try {
        const parsed = new URL(normalizedUrl);
        // If same host, navigate directly via search
        if (parsed.origin === window.location.origin) {
          window.location.search = parsed.search || '?public=1';
        } else {
          window.location.href = normalizedUrl;
        }
      } catch {
        window.location.href = normalizedUrl;
      }
    }
  };

  const isSharedDomain = normalizedUrl.includes('ais-pre-');
  const isDevDomain = normalizedUrl.includes('ais-dev-');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="public-qr-modal-title"
      data-testid="public-qr-modal"
      dir={isRtl ? 'rtl' : 'ltr'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl max-w-xl w-full border border-slate-200 shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-rose-600 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 id="public-qr-modal-title" className="text-sm sm:text-base font-bold truncate">
                {t(
                  'Code QR & Guide — Accès Portail Public',
                  'QR Code & Guide — Public Portal Access',
                  'رمز QR والدليل — الدخول إلى البوابة العامة'
                )}
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {t(
                  'Scannable instantanément par smartphone · Redirection directe vers la collecte GPS',
                  'Instantly scannable by smartphone · Direct redirection to GPS collection',
                  'مسح فوري عبر كاميرا الهاتف · توجيه مباشر نحو جمع الموقع'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Fermer', 'Close', 'إغلاق')}
            data-testid="btn-close-public-qr-modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1 text-slate-800">
          {errorMsg && (
            <div
              role="alert"
              className="bg-rose-50 border border-rose-200 text-rose-700 rounded-lg px-3.5 py-2.5 text-xs font-medium flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* QR Preview & Live Verification Card */}
          <div className="flex flex-col sm:flex-row items-center gap-5 bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5">
            <div className="bg-white p-3 rounded-xl border-2 border-slate-900 shadow-sm shrink-0">
              {!qrDataUrl ? (
                <div className="w-44 h-44 flex items-center justify-center text-slate-400">
                  <Loader2 className={`w-8 h-8 ${isGenerating ? 'animate-spin' : ''}`} />
                </div>
              ) : (
                <img
                  src={qrDataUrl}
                  alt={t(
                    'Code QR vers le portail public TransportOptim',
                    'QR code to TransportOptim public portal',
                    'رمز QR نحو البوابة العامة TransportOptim'
                  )}
                  data-testid="public-qr-image"
                  className="w-44 h-44 block"
                />
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-3 text-left w-full" dir="ltr">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  {t('Statut Décodage Optique', 'Optical Decode Status', 'حالة القراءة الضوئية')}
                </span>
              </div>

              {verification?.readable ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-emerald-800 font-semibold text-xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      {t(
                        '100% Décodable et Lisible sur Smartphone',
                        '100% Readable & Scannable on Smartphone',
                        'قابل للقراءة والمسح بنسبة 100% على الهواتف'
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] text-emerald-700 leading-tight">
                    {t(
                      'Format haute netteté (Niveau M, marge 3) conforme caméras iOS, Android et Google Lens.',
                      'High-clarity format (Level M, margin 3) compliant with iOS, Android & Google Lens.',
                      'تنسيق عالي الدقة (مستوى M) متوافق مع كاميرات iOS و Android و Google Lens.'
                    )}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[10px] font-mono text-emerald-900">
                    <span className="bg-emerald-100/80 px-2 py-0.5 rounded">
                      Matrice: {verification.matrixSize}×{verification.matrixSize}
                    </span>
                    <span className="bg-emerald-100/80 px-2 py-0.5 rounded">
                      Correction: {verification.errorCorrectionLevel || 'M'}
                    </span>
                    <span className="bg-emerald-100/80 px-2 py-0.5 rounded">
                      Paramètre ?public=1 : OK
                    </span>
                  </div>
                </div>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-xs text-amber-800 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-amber-600" />
                  <span>
                    {t(
                      'Vérification optique en cours...',
                      'Optical verification in progress...',
                      'جارٍ التحقق الضوئي من الرمز...'
                    )}
                  </span>
                </div>
              )}

              {/* Redirection Direct Test Action */}
              <div className="pt-1 flex flex-wrap gap-2">
                <a
                  href={normalizedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="btn-test-redirect-open"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer shadow-xs"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>
                    {t(
                      'Tester la redirection (Ouvrir)',
                      'Test Redirection (Open)',
                      'اختبار التوجيه (فتح الرابط)'
                    )}
                  </span>
                </a>

                <button
                  type="button"
                  onClick={handleNavigateInCurrentWindow}
                  data-testid="btn-test-redirect-current"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 transition-colors cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-slate-500" />
                  <span>
                    {t(
                      'Ouvrir ici (?public=1)',
                      'Open here (?public=1)',
                      'فتح هنا (?public=1)'
                    )}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Quick Domain Presets Switcher */}
          <div className="bg-slate-100/80 rounded-xl p-3 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span className="flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-rose-600" />
                {t(
                  'Pré-réglage du domaine pour le scan smartphone :',
                  'Domain preset for smartphone scan:',
                  'إعداد النطاق للمسح عبر الهاتف:'
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSelectPreset(sharedRecommendedUrl)}
                className={`text-left p-2 rounded-lg text-xs border transition-all cursor-pointer ${
                  normalizedUrl === sharedRecommendedUrl
                    ? 'bg-rose-50 border-rose-400 text-rose-950 font-semibold ring-1 ring-rose-400'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-rose-700">
                    ★ {t('Recommandé Smartphones (ais-pre-*)', 'Recommended Mobile (ais-pre-*)', 'موصى به للهواتف')}
                  </span>
                  {normalizedUrl === sharedRecommendedUrl && (
                    <Check className="w-3 h-3 text-rose-600" />
                  )}
                </div>
                <p className="text-[10px] text-slate-500 truncate mt-0.5" dir="ltr">
                  {sharedRecommendedUrl}
                </p>
                <span className="text-[10px] text-emerald-700 font-medium">
                  {t('Sans authentification Google requise', 'No Google login barrier', 'بدون تسجيل دخول إجباري')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectPreset(currentDevUrl)}
                className={`text-left p-2 rounded-lg text-xs border transition-all cursor-pointer ${
                  normalizedUrl === currentDevUrl && normalizedUrl !== sharedRecommendedUrl
                    ? 'bg-slate-200 border-slate-400 text-slate-900 font-semibold ring-1 ring-slate-400'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-700">
                    {t('Origine Actuelle du Dev', 'Current Dev Origin', 'النطاق الحالي')}
                  </span>
                  {normalizedUrl === currentDevUrl && normalizedUrl !== sharedRecommendedUrl && (
                    <Check className="w-3 h-3 text-slate-700" />
                  )}
                </div>
                <p className="text-[10px] text-slate-500 truncate mt-0.5" dir="ltr">
                  {currentDevUrl}
                </p>
                <span className="text-[10px] text-slate-500">
                  {t('Pour test local dans ce navigateur', 'For local testing in browser', 'للاختبار المحلي بالمتصفح')}
                </span>
              </button>
            </div>
          </div>

          {/* Target URL editor + copy/reset */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="public-qr-url-input"
                className="text-xs font-semibold text-slate-700"
              >
                {t(
                  'Lien exact encodé dans le code QR',
                  'Exact URL encoded in QR code',
                  'الرابط الدقيق المدمج في رمز QR'
                )}
              </label>
              {targetUrl.trim() !== defaultUrl && (
                <button
                  type="button"
                  onClick={handleResetUrl}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{t('Rétablir défaut', 'Reset default', 'إعادة للوضع الافتراضي')}</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2" dir="ltr">
              <input
                id="public-qr-url-input"
                data-testid="input-public-qr-url"
                type="url"
                value={targetUrl}
                onChange={(e) => handleUrlChange(e.target.value)}
                placeholder="https://.../?public=1"
                className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:border-slate-900 focus:outline-none"
              />
              <button
                type="button"
                data-testid="btn-copy-public-qr-url"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 shrink-0 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700">
                      {t('Copié', 'Copied', 'تم النسخ')}
                    </span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{t('Copier', 'Copy', 'نسخ')}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Export Actions Grid (Guide PDF + Affiche A4 + PNG) */}
          <div className="space-y-2 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between text-xs font-bold text-slate-900">
              <span className="flex items-center gap-1.5">
                <Download className="w-4 h-4 text-slate-700" />
                {t(
                  'Téléchargements & Documents Officiels :',
                  'Downloads & Official Documents:',
                  'التحميلات والمستندات الرسمية:'
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {/* Guide PDF Button (FR / EN / AR) */}
              <button
                type="button"
                data-testid="btn-download-public-guide-pdf"
                onClick={handleDownloadGuidePdf}
                disabled={isExportingGuide || !qrDataUrl}
                className="inline-flex flex-col items-center justify-center text-center p-3 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-900 font-semibold disabled:opacity-50 transition-colors cursor-pointer shadow-xs"
              >
                {isExportingGuide ? (
                  <Loader2 className="w-5 h-5 animate-spin text-rose-600 mb-1" />
                ) : (
                  <BookOpen className="w-5 h-5 text-rose-600 mb-1" />
                )}
                <span className="text-xs font-bold">
                  {t('Guide Complet PDF', 'Full Guide PDF', 'دليل الاستخدام PDF')}
                </span>
                <span className="text-[10px] text-rose-700 font-normal">
                  {t('3 pages · FR / EN / AR', '3 pages · FR / EN / AR', '3 صفحات · ثلاثي اللغات')}
                </span>
              </button>

              {/* Affiche A4 Poster Button */}
              <button
                type="button"
                data-testid="btn-download-public-qr-poster-pdf"
                onClick={handleDownloadPosterPdf}
                disabled={isExportingPdf || !qrDataUrl}
                className="inline-flex flex-col items-center justify-center text-center p-3 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-50 transition-colors cursor-pointer shadow-xs"
              >
                {isExportingPdf ? (
                  <Loader2 className="w-5 h-5 animate-spin text-white mb-1" />
                ) : (
                  <FileDown className="w-5 h-5 text-white mb-1" />
                )}
                <span className="text-xs font-bold">
                  {t('Affiche A4 Imprimable', 'Printable A4 Poster', 'ملصق حائطي A4')}
                </span>
                <span className="text-[10px] text-slate-300 font-normal">
                  {t('Trilingue avec QR géant', 'Trilingual with big QR', 'ثلاثي اللغات برمز عريض')}
                </span>
              </button>

              {/* PNG HD Button */}
              <button
                type="button"
                data-testid="btn-download-public-qr-png"
                onClick={handleDownloadPng}
                disabled={isExportingPng || !qrDataUrl}
                className="inline-flex flex-col items-center justify-center text-center p-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold disabled:opacity-50 transition-colors cursor-pointer shadow-xs"
              >
                {isExportingPng ? (
                  <Loader2 className="w-5 h-5 animate-spin text-slate-700 mb-1" />
                ) : (
                  <Download className="w-5 h-5 text-slate-700 mb-1" />
                )}
                <span className="text-xs font-bold">
                  {t('Image PNG HD', 'HD PNG Image', 'صورة PNG عالية الدقة')}
                </span>
                <span className="text-[10px] text-slate-500 font-normal">
                  {t('Pour badges ou emails', 'For badges or emails', 'للشارات والبريد')}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
