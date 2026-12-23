import React, { useState, useMemo } from 'react';
import { Employee, Coordinates, PropositionPosition, Repere } from '../types';
import { SITE_TOSYALI } from '../config/site';
import {
  estimateRoadDistanceKm,
  validateTerrestrialGps,
  parseCoordinates,
  autoDetermineLocation,
  isLocationInSea,
  adaptLocationToLand,
} from '../lib/geo';
import { MapViewer } from '../components/MapViewer';
import { getApiAuthToken } from '../lib/api';
import {
  updateEmployeeInSupabase,
  submitPublicCollectInSupabase,
  fetchEmployeeBirthYearFromSupabase,
  findEmployeeByBadgeFromSupabase,
  isNetworkOfflineError,
} from '../lib/supabase';
import { classerPrecisionGps, clearGpsClassificationCache, GpsNiveau, GpsSource } from '../lib/gpsPrecision';
import {
  BIRTH_YEAR_MIN,
  getBirthYearMax,
  getEmployeeBirthYear,
  normalizeBirthYearDigits,
  parseAndValidateBirthYear,
} from '../lib/birthYear';
import { StorageService } from '../lib/storage';
import { useI18n } from '../lib/i18n';
import {
  MapPin,
  CheckCircle,
  AlertTriangle,
  Locate,
  Globe,
  ExternalLink,
  ShieldCheck,
  ArrowRight,
  Bus,
  Search,
  Navigation,
  Compass,
  FileCheck,
  Check,
  Building,
  Calendar,
  Loader2,
  FileDown,
  QrCode,
} from 'lucide-react';
import { exportPublicPortalGuidePdf } from '../lib/publicGuidePdfExport';
import { PublicQrModal } from '../components/PublicQrModal';

interface PublicCollectPageProps {
  employees: Employee[];
  reperes?: Repere[];
  onUpdateEmployeeDirect?: (emp: Employee) => Promise<{ success: boolean; error?: string }>;
  onSaveProposition: (prop: PropositionPosition) => void;
  onConfirmExisting: (empId: string, authenticatedEmp?: Employee) => void;
  onEnqueueOffline?: (type: 'collecte' | 'proposition_position', payload: any) => void;
}

type AuthErrorCode =
  | 'required_badge'
  | 'required_birth_year'
  | 'invalid_birth_year_format'
  | 'birth_year_missing_in_db'
  | 'invalid';
type SubmitErrorCode = 'missing_wilaya' | 'missing_coords' | 'server_error';
type GpsErrorState =
  | { code: 'not_supported' }
  | { code: 'out_of_zone'; frReason?: string }
  | { code: 'detect_failed'; detail: string }
  | { code: 'invalid_format' }
  | { code: 'out_of_west_algeria' };
type SubmitSuccessState =
  | { code: 'confirmed' }
  | { code: 'saved_cloud' }
  | { code: 'saved_local'; detail?: string; isTimeout?: boolean; isOffline?: boolean };

export const PublicCollectPage: React.FC<PublicCollectPageProps> = ({
  employees,
  reperes = [],
  onUpdateEmployeeDirect,
  onSaveProposition,
  onConfirmExisting,
  onEnqueueOffline,
}) => {
  // Trilingual support synced with Public Header via tr3: French, English, and Arabic
  const { publicLang: lang, setPublicLang: setLang, tr3 } = useI18n();

  // Step 1: Dual authentication state - Badge number (Matricule) + Birth Year (Année de naissance)
  const [badgeInput, setBadgeInput] = useState('');
  const [birthYearInput, setBirthYearInput] = useState('');
  const [isVerifyingAuth, setIsVerifyingAuth] = useState(false);
  const [authErrorCode, setAuthErrorCode] = useState<AuthErrorCode | null>(null);
  const [authenticatedEmployee, setAuthenticatedEmployee] = useState<Employee | null>(null);

  // Step 2: Verification / Pick-up point selection state
  const [viewMode, setViewMode] = useState<'view_existing' | 'propose_correction'>('propose_correction');
  const [pickupMethod, setPickupMethod] = useState<'reperes' | 'gps' | 'map' | 'manual'>('reperes');

  // Mandatory fields
  const [selectedWilaya, setSelectedWilaya] = useState<'Oran' | 'Mostaganem' | 'Mascara' | string>('Oran');
  const [targetCoords, setTargetCoords] = useState<Coordinates | null>(null);

  // Optional / auto-deduced fields
  const [selectedDaira, setSelectedDaira] = useState('');
  const [selectedCommune, setSelectedCommune] = useState('');
  const [adressePrecision, setAdressePrecision] = useState('');
  const [selectedRepereId, setSelectedRepereId] = useState<string>('');
  const [repereSearchQuery, setRepereSearchQuery] = useState('');
  const [repereWilayaFilter, setRepereWilayaFilter] = useState<string>('all');
  const [busHabituel, setBusHabituel] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(true);

  // Separate map viewport center/zoom so dragging/clicking marker never hijacks user pan
  const [mapCenter, setMapCenter] = useState<Coordinates>(SITE_TOSYALI.coordonnees);
  const [mapZoom, setMapZoom] = useState<number>(11);

  // Status and feedback (stored as semantic codes so switching language re-translates live)
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [manualLatInput, setManualLatInput] = useState('');
  const [manualLngInput, setManualLngInput] = useState('');
  const [isCapturingGps, setIsCapturingGps] = useState(false);
  const [gpsError, setGpsError] = useState<GpsErrorState | null>(null);
  const [submitErrorCode, setSubmitErrorCode] = useState<SubmitErrorCode | null>(null);
  const [submitErrorDetail, setSubmitErrorDetail] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState<SubmitSuccessState | null>(null);
  const [isDownloadingGuide, setIsDownloadingGuide] = useState(false);
  const [guideDownloadError, setGuideDownloadError] = useState<string | null>(null);
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);

  const handleDownloadPublicGuide = async () => {
    if (isDownloadingGuide) return;
    setIsDownloadingGuide(true);
    setGuideDownloadError(null);
    try {
      await exportPublicPortalGuidePdf(lang);
    } catch (err: any) {
      setGuideDownloadError(
        err?.message ||
          tr3(
            'Impossible de générer le guide PDF pour le moment.',
            'Unable to generate the PDF user guide right now.',
            'تعذر إنشاء دليل الاستخدام PDF في الوقت الحالي.'
          )
      );
    } finally {
      setIsDownloadingGuide(false);
    }
  };

  const normalizeWilaya = (w?: string): string => {
    if (!w) return 'Oran';
    const clean = w.trim().toLowerCase();
    if (clean.includes('oran') || clean === 'arzew' || clean === 'bethioua' || clean.includes('وهران')) return 'Oran';
    if (clean.includes('mosta') || clean.includes('مستغانم')) return 'Mostaganem';
    if (clean.includes('mascara') || clean.includes('معسكر')) return 'Mascara';
    if (clean.includes('relizane') || clean.includes('غليزان')) return 'Relizane';
    if (clean.includes('bel abb') || clean.includes('سيدي بلعباس')) return 'Sidi Bel Abbès';
    if (clean.includes('temouchent') || clean.includes('témouchent') || clean.includes('تيموشنت')) return 'Ain Témouchent';
    if (clean === 'autre' || clean === 'أخرى' || clean === 'ولاية أخرى') return 'Autre';
    return 'Oran';
  };

  const localizeGpsDiagnostic = (niveau: GpsNiveau, frReason: string): string => {
    if (lang === 'fr') return frReason;
    switch (niveau) {
      case 'aucun':
        return tr3(
          frReason,
          'No GPS coordinates recorded or invalid coordinates.',
          'لا توجد إحداثيات GPS مسجلة أو الإحداثيات غير صالحة.'
        );
      case 'defaut_commune':
        return tr3(
          frReason,
          'Default coordinates placed at the municipality center — please pinpoint your exact pickup stop.',
          'إحداثيات افتراضية في مركز البلدية — يرجى تحديد نقطة ركوبك الدقيقة.'
        );
      case 'defaut_daira':
        return tr3(
          frReason,
          'Default coordinates placed at the daira center — please pinpoint your exact pickup stop.',
          'إحداثيات افتراضية في مركز الدائرة — يرجى تحديد نقطة ركوبك الدقيقة.'
        );
      case 'defaut_wilaya':
        return tr3(
          frReason,
          'Default coordinates placed at the wilaya center — please pinpoint your exact pickup stop.',
          'إحداثيات افتراضية في مركز الولاية — يرجى تحديد نقطة ركوبك الدقيقة.'
        );
      case 'suspect':
        return tr3(
          frReason,
          'Shared or approximate coordinates detected — confirmation of your exact stop is required.',
          'تم رصد إحداثيات مشتركة أو تقريبية — يرجى تأكيد نقطة ركوبك الدقيقة.'
        );
      default:
        return tr3(
          frReason,
          'Location requires confirmation on the map or via GPS.',
          'الموقع يحتاج إلى تأكيد على الخريطة أو عبر GPS.'
        );
    }
  };

  const empGpsStatus = useMemo(() => {
    if (!authenticatedEmployee) return null;
    return classerPrecisionGps(authenticatedEmployee, employees, StorageService.getGpsConfig());
  }, [authenticatedEmployee, employees]);

  const syncManualFields = (coords: Coordinates) => {
    const latStr = coords.lat.toFixed(5);
    const lngStr = coords.lng.toFixed(5);
    setManualLatInput(latStr);
    setManualLngInput(lngStr);
    setManualInput(`${latStr}, ${lngStr}`);
  };

  // Step 1: Dual Authentication (Badge number + Birth Year verified against employes database)
  const handleVerifyIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isVerifyingAuth) return;

    setAuthErrorCode(null);
    setSubmitSuccess(null);
    setGpsError(null);

    const cleanInput = normalizeBirthYearDigits(badgeInput).trim().toUpperCase();
    if (!cleanInput) {
      setAuthErrorCode('required_badge');
      return;
    }

    const cleanBirthInput = normalizeBirthYearDigits(birthYearInput).trim();
    if (!cleanBirthInput) {
      setAuthErrorCode('required_birth_year');
      return;
    }

    const parsedInputBirth = parseAndValidateBirthYear(cleanBirthInput);
    if (!parsedInputBirth.provided || !parsedInputBirth.valid || parsedInputBirth.year === undefined) {
      setAuthErrorCode('invalid_birth_year_format');
      return;
    }
    const enteredBirthYear = parsedInputBirth.year;

    // Flexible matching: exact match, EMP- prefix stripped, or unambiguous leading-zero numeric match
    const strippedInput = cleanInput.replace(/^EMP-?/i, '');
    const numericInput = /^\d+$/.test(strippedInput) ? String(parseInt(strippedInput, 10)) : null;

    const exactLocal = employees.find(
      (emp) => emp.actif && emp.badge.trim().toUpperCase() === cleanInput
    );
    const localMatched =
      exactLocal ||
      employees.find((emp) => {
        if (!emp.actif) return false;
        const empBadgeClean = emp.badge.trim().toUpperCase();
        const strippedEmp = empBadgeClean.replace(/^EMP-?/i, '');
        if (strippedEmp === strippedInput) return true;
        if (numericInput && /^\d+$/.test(strippedEmp)) {
          return String(parseInt(strippedEmp, 10)) === numericInput;
        }
        return false;
      });

    let effectiveEmp: Employee | null = localMatched || null;
    let storedBirthYear = effectiveEmp ? getEmployeeBirthYear(effectiveEmp) : undefined;

    // Live Supabase check when local list is empty/loading, employee is absent locally, or birth year is missing/stale
    if (!effectiveEmp || storedBirthYear === undefined || storedBirthYear !== enteredBirthYear) {
      setIsVerifyingAuth(true);
      try {
        const liveEmp = await findEmployeeByBadgeFromSupabase(
          localMatched?.badge || cleanInput
        );
        if (liveEmp) {
          effectiveEmp = liveEmp;
          storedBirthYear = getEmployeeBirthYear(liveEmp);
        } else if (localMatched) {
          const liveBirthYear = await fetchEmployeeBirthYearFromSupabase(localMatched.badge);
          if (liveBirthYear !== undefined) {
            storedBirthYear = liveBirthYear;
          }
        }
      } finally {
        setIsVerifyingAuth(false);
      }
    }

    if (!effectiveEmp || !effectiveEmp.actif) {
      setAuthErrorCode('invalid');
      return;
    }

    if (storedBirthYear === undefined) {
      setAuthErrorCode('birth_year_missing_in_db');
      return;
    }

    if (storedBirthYear !== enteredBirthYear) {
      setAuthErrorCode('invalid');
      return;
    }

    const authenticatedRecord: Employee =
      effectiveEmp.anneeNaissance === storedBirthYear
        ? effectiveEmp
        : {
            ...effectiveEmp,
            anneeNaissance: storedBirthYear,
            dateNaissance: `${storedBirthYear}-01-01`,
          };

    setAuthenticatedEmployee(authenticatedRecord);
    // Pre-populate fields from employee record
    setSelectedWilaya(normalizeWilaya(authenticatedRecord.wilaya));
    setSelectedDaira(authenticatedRecord.daira || '');
    setSelectedCommune(authenticatedRecord.commune || '');
    // Do not expose stored database home address in the public portal
    setAdressePrecision('');
    setBusHabituel(authenticatedRecord.busHabituel || '');
    setSelectedRepereId(authenticatedRecord.repereId || '');
    setRepereWilayaFilter('all');
    setSubmitErrorCode(null);

    if (authenticatedRecord.gps && authenticatedRecord.hasGps) {
      setTargetCoords(authenticatedRecord.gps);
      setMapCenter(authenticatedRecord.gps);
      setMapZoom(14);
      syncManualFields(authenticatedRecord.gps);
      setViewMode('view_existing');
    } else {
      setTargetCoords(null);
      setMapCenter(SITE_TOSYALI.coordonnees);
      setMapZoom(11);
      setManualInput('');
      setManualLatInput('');
      setManualLngInput('');
      setViewMode('propose_correction');
    }
  };

  // Filtered & sorted list of existing pick-up points (Repères)
  const availableReperes = useMemo(() => {
    const filtered = reperes.filter((rep) => {
      if (repereWilayaFilter !== 'all' && rep.wilaya && rep.wilaya.toLowerCase() !== repereWilayaFilter.toLowerCase()) {
        return false;
      }
      if (!repereSearchQuery) return true;
      const q = repereSearchQuery.toLowerCase();
      return (
        rep.nom.toLowerCase().includes(q) ||
        (rep.commune && rep.commune.toLowerCase().includes(q)) ||
        (rep.daira && rep.daira.toLowerCase().includes(q)) ||
        (rep.wilaya && rep.wilaya.toLowerCase().includes(q))
      );
    });

    const refPoint = targetCoords || SITE_TOSYALI.coordonnees;
    return [...filtered].sort((a, b) => {
      const aMatch = selectedWilaya && a.wilaya?.toLowerCase() === selectedWilaya.toLowerCase() ? 0 : 1;
      const bMatch = selectedWilaya && b.wilaya?.toLowerCase() === selectedWilaya.toLowerCase() ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return estimateRoadDistanceKm(a.gps, refPoint) - estimateRoadDistanceKm(b.gps, refPoint);
    });
  }, [reperes, repereWilayaFilter, repereSearchQuery, selectedWilaya, targetCoords]);

  // Select an existing repère (from list or by clicking a blue marker on OpenStreetMap)
  const handleSelectRepere = (rep: Repere) => {
    setSelectedRepereId(rep.id);
    setTargetCoords(rep.gps);
    setMapCenter(rep.gps);
    setMapZoom(15);
    syncManualFields(rep.gps);
    setGpsAccuracy(10);
    setGpsError(null);

    if (rep.wilaya) setSelectedWilaya(normalizeWilaya(rep.wilaya));
    if (rep.commune) setSelectedCommune(rep.commune);
    if (rep.daira) setSelectedDaira(rep.daira);
    setAdressePrecision(rep.nom);
  };

  // GPS capture from device
  const handleCaptureGps = () => {
    if (!navigator.geolocation) {
      setGpsError({ code: 'not_supported' });
      return;
    }

    setIsCapturingGps(true);
    setGpsError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsCapturingGps(false);
        const accuracy = Math.round(position.coords.accuracy);
        setGpsAccuracy(accuracy);

        const coords: Coordinates = {
          lat: Number(position.coords.latitude.toFixed(5)),
          lng: Number(position.coords.longitude.toFixed(5)),
        };

        const sea = isLocationInSea(coords);
        const effectiveCoords = sea.inSea ? adaptLocationToLand(coords).coords : coords;

        setTargetCoords(effectiveCoords);
        setMapCenter(effectiveCoords);
        setMapZoom(15);
        syncManualFields(effectiveCoords);
        setSelectedRepereId('');

        // Zone & Terrestrial/Marine validation warning
        const terrCheck = validateTerrestrialGps(effectiveCoords);
        if (!terrCheck.isValid) {
          setGpsError({ code: 'out_of_zone', frReason: terrCheck.reason });
        } else {
          setGpsError(null);
        }

        // Auto-deduce wilaya, commune and daira
        const auto = autoDetermineLocation(effectiveCoords);
        if (auto.wilaya) setSelectedWilaya(normalizeWilaya(auto.wilaya));
        if (auto.commune) setSelectedCommune(auto.commune);
        if (auto.daira) setSelectedDaira(auto.daira);
      },
      (error) => {
        setIsCapturingGps(false);
        setGpsError({ code: 'detect_failed', detail: error.message });
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  // Apply parsed coordinates and center map
  const applyCoordinates = (rawCoords: Coordinates, recenter = true) => {
    const sea = isLocationInSea(rawCoords);
    const coords = sea.inSea ? adaptLocationToLand(rawCoords).coords : rawCoords;

    setTargetCoords(coords);
    setSelectedRepereId('');
    setGpsAccuracy(sea.inSea ? 40 : 15);
    setSubmitErrorCode(null);
    setSubmitSuccess(null);
    syncManualFields(coords);
    if (recenter) {
      setMapCenter(coords);
      setMapZoom((z) => (z < 14 ? 14 : z));
    }

    const terrCheck = validateTerrestrialGps(coords);
    if (!terrCheck.isValid) {
      setGpsError({ code: 'out_of_zone', frReason: terrCheck.reason });
    } else {
      setGpsError(null);
    }

    const auto = autoDetermineLocation(coords);
    if (auto.wilaya) setSelectedWilaya(normalizeWilaya(auto.wilaya));
    if (auto.commune) setSelectedCommune(auto.commune);
    if (auto.daira) setSelectedDaira(auto.daira);
  };

  // Parse manual text or map link input
  const handleParseManual = () => {
    setGpsError(null);
    const parsed = parseCoordinates(manualInput);
    if (!parsed) {
      setGpsError({ code: 'invalid_format' });
      return;
    }
    applyCoordinates(parsed, true);
  };

  // Live editing of separate Latitude / Longitude numeric fields
  const handleDirectLatLngEdit = (nextLatStr: string, nextLngStr: string) => {
    setManualLatInput(nextLatStr);
    setManualLngInput(nextLngStr);

    const latVal = parseFloat(nextLatStr.replace(',', '.'));
    const lngVal = parseFloat(nextLngStr.replace(',', '.'));

    if (nextLatStr.trim() === '' || nextLngStr.trim() === '' || isNaN(latVal) || isNaN(lngVal)) {
      return;
    }

    if (latVal < 34.0 || latVal > 37.5 || lngVal < -1.5 || lngVal > 1.5) {
      setGpsError({ code: 'out_of_west_algeria' });
      return;
    }

    const coords: Coordinates = {
      lat: Number(latVal.toFixed(5)),
      lng: Number(lngVal.toFixed(5)),
    };
    setTargetCoords(coords);
    setSelectedRepereId('');
    setGpsAccuracy(10);
    setManualInput(`${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`);
    setMapCenter(coords);
    setMapZoom((z) => (z < 14 ? 14 : z));

    const terrCheck = validateTerrestrialGps(coords);
    if (!terrCheck.isValid) {
      setGpsError({ code: 'out_of_zone', frReason: terrCheck.reason });
    } else {
      setGpsError(null);
    }

    const auto = autoDetermineLocation(coords);
    if (auto.wilaya) setSelectedWilaya(normalizeWilaya(auto.wilaya));
    if (auto.commune) setSelectedCommune(auto.commune);
    if (auto.daira) setSelectedDaira(auto.daira);
  };

  // Marker drag or click on OpenStreetMap (do not reset mapCenter so panning stays smooth)
  const handleMapMarkerChange = (coords: Coordinates) => {
    applyCoordinates(coords, false);
  };

  // Confirm existing point
  const handleConfirmCurrent = () => {
    if (!authenticatedEmployee) return;
    setSubmitErrorCode(null);
    const nowIso = new Date().toISOString();
    const nextGpsSource: GpsSource =
      authenticatedEmployee.gpsSource &&
      ['navigateur', 'carte', 'manuel'].includes(authenticatedEmployee.gpsSource)
        ? (authenticatedEmployee.gpsSource as GpsSource)
        : 'manuel';
    const nextPrecision =
      authenticatedEmployee.gpsPrecision && authenticatedEmployee.gpsPrecision <= 30
        ? authenticatedEmployee.gpsPrecision
        : 10;
    onConfirmExisting(authenticatedEmployee.id, authenticatedEmployee);
    clearGpsClassificationCache();
    setAuthenticatedEmployee({
      ...authenticatedEmployee,
      gpsSource: nextGpsSource,
      gpsPrecision: nextPrecision,
      sourceLocalisation: 'Saisi Manuel sur APP.',
      gpsNiveau: 'precis',
      dateDerniereValidation: nowIso,
      gpsRevalidationRequise: false,
      gpsRevalideLe: nowIso,
      gpsRevalidePar: 'Portail Employé (Confirmation)',
    });
    setSubmitSuccess({ code: 'confirmed' });
  };

  // Validate and submit: ONLY Badge, Wilaya, and Coordinates are mandatory!
  const handleSubmitPickUpPoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authenticatedEmployee) return;
    setGpsError(null);
    setSubmitErrorCode(null);

    // If user edited manual inputs without clicking "Localiser", parse automatically
    let effectiveCoords = targetCoords;
    if (pickupMethod === 'manual') {
      const latNum = parseFloat(manualLatInput.replace(',', '.'));
      const lngNum = parseFloat(manualLngInput.replace(',', '.'));
      if (
        manualLatInput.trim() !== '' &&
        manualLngInput.trim() !== '' &&
        !isNaN(latNum) &&
        !isNaN(lngNum) &&
        latNum >= 34.0 &&
        latNum <= 37.5 &&
        lngNum >= -1.5 &&
        lngNum <= 1.5
      ) {
        effectiveCoords = {
          lat: Number(latNum.toFixed(5)),
          lng: Number(lngNum.toFixed(5)),
        };
        setTargetCoords(effectiveCoords);
      } else if (manualInput.trim()) {
        const parsedFromInput = parseCoordinates(manualInput);
        if (parsedFromInput) {
          effectiveCoords = parsedFromInput;
          setTargetCoords(parsedFromInput);
        }
      }
    }

    // Obligation checks with clear inline error right near the submit button
    if (!selectedWilaya) {
      setSubmitErrorCode('missing_wilaya');
      return;
    }

    if (!effectiveCoords) {
      setSubmitErrorCode('missing_coords');
      return;
    }

    setIsSubmitting(true);
    setSubmitSuccess(null);

    // Auto-complete commune and daira if empty
    const auto = autoDetermineLocation(effectiveCoords);
    const finalCommune = selectedCommune.trim() || auto.commune || 'Centre';
    const finalDaira = selectedDaira.trim() || auto.daira || auto.region || finalCommune;
    const finalAdresse =
      adressePrecision.trim() ||
      authenticatedEmployee.adresse ||
      `${tr3('Point de ramassage', 'Pickup point', 'نقطة الركوب')} ${finalCommune}`;

    const nowIso = new Date().toISOString();
    const resolvedSource: GpsSource = selectedRepereId
      ? 'carte'
      : pickupMethod === 'gps'
      ? 'navigateur'
      : pickupMethod === 'map'
      ? 'carte'
      : 'manuel';
    // Toute donnée saisie par l'employé sur le portail public est précise, valide et enregistrée "Saisi Manuel sur APP."
    const resolvedPrecision =
      pickupMethod === 'gps' && gpsAccuracy && gpsAccuracy <= 30 ? gpsAccuracy : 10;

    // Updated Employee Object
    const candidateEmployee: Employee = {
      ...authenticatedEmployee,
      wilaya: selectedWilaya,
      daira: finalDaira,
      commune: finalCommune,
      adresse: finalAdresse,
      gps: effectiveCoords,
      hasGps: true,
      gpsPrecision: resolvedPrecision,
      gpsSource: resolvedSource,
      sourceLocalisation: 'Saisi Manuel sur APP.',
      gpsNiveau: 'precis',
      gpsRevalidationRequise: false,
      gpsRevalideLe: nowIso,
      gpsRevalidePar: 'Portail Employé',
      gpsDate: nowIso.split('T')[0],
      repereId: selectedRepereId || undefined,
      modeRamassage: selectedRepereId ? 'repere' : authenticatedEmployee.modeRamassage,
      busHabituel: busHabituel.trim() || authenticatedEmployee.busHabituel,
      consentementDonnees: consentAccepted,
      dateDerniereValidation: nowIso,
    };

    clearGpsClassificationCache();
    const gpsConfig = StorageService.getGpsConfig();
    const recalculatedCls = classerPrecisionGps(candidateEmployee, employees, gpsConfig);
    const updatedEmployee: Employee = {
      ...candidateEmployee,
      gpsNiveau: recalculatedCls.niveau,
      gpsRevalidationRequise: recalculatedCls.revalidationRequise,
    };

    // Calculate displacement distance for proposition audit log
    const oldCoords = authenticatedEmployee.gps;
    let distanceDeplacementKm = 0;
    if (oldCoords) {
      distanceDeplacementKm = estimateRoadDistanceKm(oldCoords, effectiveCoords);
    }

    // Create proposition record
    const prop: PropositionPosition = {
      id: `PROP-${Date.now()}`,
      employeeId: authenticatedEmployee.id,
      badge: authenticatedEmployee.badge,
      nom: authenticatedEmployee.nom,
      anciennePosition: oldCoords,
      nouvellePosition: effectiveCoords,
      precisionM: resolvedPrecision,
      distanceDeplacementKm,
      statut: 'validee', // Directly validated via portal
      changementImportant: distanceDeplacementKm > 5.0,
      dateProposition: new Date().toISOString(),
    };

    try {
      // 1. Direct persistence with 6s timeout guard so UI never hangs
      const persistPromise = onUpdateEmployeeDirect
        ? onUpdateEmployeeDirect(updatedEmployee)
        : getApiAuthToken()
        ? updateEmployeeInSupabase(updatedEmployee)
        : submitPublicCollectInSupabase(updatedEmployee, getEmployeeBirthYear(updatedEmployee));

      const timeoutPromise = new Promise<{ success: boolean; error?: string; isTimeout?: boolean }>((resolve) =>
        setTimeout(() => resolve({ success: false, isTimeout: true }), 6000)
      );

      const supabaseResult = await Promise.race([persistPromise, timeoutPromise]);

      setIsSubmitting(false);

      if (supabaseResult.success) {
        onSaveProposition(prop);
        setAuthenticatedEmployee(updatedEmployee);
        setSubmitErrorCode(null);
        setSubmitErrorDetail(null);
        setSubmitSuccess({ code: 'saved_cloud' });
      } else {
        const isTimeout = 'isTimeout' in supabaseResult && Boolean(supabaseResult.isTimeout);
        const shouldQueueOffline = isTimeout || isNetworkOfflineError(supabaseResult.error);
        if (shouldQueueOffline) {
          onSaveProposition(prop);
          setAuthenticatedEmployee(updatedEmployee);
          // 3. Queue offline ONLY on real network failure or timeout
          if (onEnqueueOffline) {
            onEnqueueOffline('collecte', updatedEmployee);
          }
          setSubmitErrorCode(null);
          setSubmitErrorDetail(null);
          setSubmitSuccess({
            code: 'saved_local',
            isTimeout,
            detail: supabaseResult.error,
          });
        } else {
          setSubmitSuccess(null);
          setSubmitErrorDetail(supabaseResult.error || null);
          setSubmitErrorCode('server_error');
        }
      }
    } catch (err: any) {
      if (onEnqueueOffline) {
        onEnqueueOffline('collecte', updatedEmployee);
      }
      setIsSubmitting(false);
      setAuthenticatedEmployee(updatedEmployee);
      setSubmitSuccess({
        code: 'saved_local',
        isOffline: !err?.message,
        detail: err?.message,
      });
    }
  };

  const handleLogout = () => {
    setAuthenticatedEmployee(null);
    setBadgeInput('');
    setBirthYearInput('');
    setTargetCoords(null);
    setMapCenter(SITE_TOSYALI.coordonnees);
    setMapZoom(11);
    setManualInput('');
    setManualLatInput('');
    setManualLngInput('');
    setSelectedRepereId('');
    setSubmitSuccess(null);
    setSubmitErrorCode(null);
    setGpsError(null);
    setAuthErrorCode(null);
  };

  // Resolve dynamic feedback messages through tr3 so language switches apply immediately
  const birthYearMax = getBirthYearMax();
  const authErrorText = authErrorCode === 'required_badge'
    ? tr3(
        'Veuillez introduire votre numéro de badge (matricule).',
        'Please enter your badge number (employee ID).',
        'يرجى إدخال رقم الشارة (الماتريكول) الخاص بك.'
      )
    : authErrorCode === 'required_birth_year'
    ? tr3(
        'Veuillez saisir votre année de naissance (4 chiffres, ex : 1988).',
        'Please enter your birth year (4 digits, e.g. 1988).',
        'يرجى إدخال سنة ميلادك (4 أرقام، مثال: 1988).'
      )
    : authErrorCode === 'invalid_birth_year_format'
    ? tr3(
        `Année de naissance invalide. Veuillez saisir une année à 4 chiffres comprise entre ${BIRTH_YEAR_MIN} et ${birthYearMax}.`,
        `Invalid birth year. Please enter a 4-digit year between ${BIRTH_YEAR_MIN} and ${birthYearMax}.`,
        `سنة الميلاد غير صالحة. يرجى إدخال سنة من 4 أرقام بين ${BIRTH_YEAR_MIN} و ${birthYearMax}.`
      )
    : authErrorCode === 'birth_year_missing_in_db'
    ? tr3(
        'Votre année de naissance n’est pas encore renseignée dans la base employés. Veuillez contacter le service Transport / RH pour mettre à jour votre fiche.',
        'Your birth year is not yet recorded in the employee database. Please contact Transport / HR to update your profile.',
        'سنة ميلادك غير مسجلة بعد في قاعدة بيانات العمال. يرجى الاتصال بمصلحة النقل أو الموارد البشرية لتحديث ملفك.'
      )
    : authErrorCode === 'invalid'
    ? tr3(
        'Matricule ou année de naissance incorrect, ou employé inactif. Veuillez vérifier vos informations ou contacter les RH.',
        'Incorrect badge number or birth year, or employee inactive. Please check your details or contact HR.',
        'رقم الشارة أو سنة الميلاد غير صحيحة، أو العامل غير مفعل. يرجى التحقق من معلوماتك أو مراجعة إدارة النقل / الموارد البشرية.'
      )
    : '';

  const gpsErrorText = gpsError
    ? gpsError.code === 'not_supported'
      ? tr3(
          'La géolocalisation n’est pas supportée par votre navigateur.',
          'Geolocation is not supported by your browser.',
          'تحديد الموقع الجغرافي غير مدعوم في متصفحك.'
        )
      : gpsError.code === 'out_of_zone'
      ? tr3(
          gpsError.frReason || 'Attention : cette position est hors de la zone couverte ou en mer.',
          'Warning: this position is outside the covered transport area or in the sea.',
          'تنبيه: هذا الموقع خارج منطقة النقل المغطاة أو في البحر.'
        )
      : gpsError.code === 'detect_failed'
      ? `${tr3('Erreur de détection GPS', 'GPS detection error', 'خطأ في التقاط إشارة GPS')} (${gpsError.detail}). ${tr3(
          'Vous pouvez déplacer le repère sur la carte ou choisir un arrêt existant.',
          'You can drag the marker on the map or select an existing stop.',
          'يمكنك تحريك العلامة على الخريطة أو اختيار محطة موجودة.'
        )}`
      : gpsError.code === 'invalid_format'
      ? tr3(
          'Format invalide. Exemples acceptés : "35.8055, -0.2520", "35,8055 ; -0,2520", lien Google Maps ou lien OpenStreetMap.',
          'Invalid format. Accepted examples: "35.8055, -0.2520", "35,8055 ; -0,2520", Google Maps link, or OpenStreetMap link.',
          'صيغة غير صالحة. أمثلة مقبولة: "35.8055, -0.2520" أو رابط خرائط جوجل أو OpenStreetMap.'
        )
      : tr3(
          'Coordonnées hors de l’Ouest algérien (Latitude attendue entre 34.0 et 37.5, Longitude entre -1.5 et 1.5).',
          'Coordinates outside Western Algeria (Latitude expected between 34.0 and 37.5, Longitude between -1.5 and 1.5).',
          'إحداثيات خارج غرب الجزائر (خط العرض بين 34.0 و 37.5، وخط الطول بين -1.5 و 1.5).'
        )
    : '';

  const submitErrorText = submitErrorCode === 'missing_wilaya'
    ? tr3(
        'Veuillez sélectionner votre Wilaya de résidence (Obligatoire).',
        'Please select your Wilaya of residence (Required).',
        'يرجى اختيار ولاية الإقامة (إلزامي).'
      )
    : submitErrorCode === 'missing_coords'
    ? tr3(
        'Veuillez définir votre localisation GPS avant de valider (choisissez un arrêt existant, cliquez sur la carte ou saisissez des coordonnées valides).',
        'Please set your GPS location before saving (choose an existing stop, click the map, or enter valid coordinates).',
        'يرجى تحديد الموقع الجغرافي GPS قبل الحفظ (اختر محطة موجودة، انقر على الخريطة أو أدخل إحداثيات صحيحة).'
      )
    : submitErrorCode === 'server_error'
    ? tr3(
        `Échec d'enregistrement sur le serveur : ${submitErrorDetail || 'veuillez réessayer.'}`,
        `Server save failed: ${submitErrorDetail || 'please try again.'}`,
        `فشل الحفظ على الخادم: ${submitErrorDetail || 'يرجى المحاولة مرة أخرى.'}`
      )
    : '';

  const submitSuccessTitle = submitSuccess
    ? submitSuccess.code === 'confirmed'
      ? tr3(
          'Merci ! Votre point de ramassage actuel a été confirmé avec succès.',
          'Thank you! Your current pickup point has been successfully confirmed.',
          'شكراً لك! تم تأكيد نقطة ركوبك الحالية بنجاح.'
        )
      : submitSuccess.code === 'saved_cloud'
      ? tr3(
          'Votre point de ramassage a été enregistré et synchronisé avec succès !',
          'Your pickup point has been saved and synchronized successfully!',
          'تم تسجيل وتحديث نقطة الركوب بنجاح في قاعدة البيانات !'
        )
      : tr3(
          'Point de ramassage enregistré localement (en attente de synchronisation avec MySQL Plesk).',
          'Pickup point saved locally (pending synchronization with Plesk MySQL).',
          'تم حفظ نقطة الركوب محلياً (في انتظار المزامنة مع MySQL Plesk).'
        )
    : '';

  const submitSuccessDetail = submitSuccess
    ? submitSuccess.code === 'confirmed'
      ? tr3(
          'Point de ramassage confirmé et enregistré.',
          'Pickup point confirmed and saved.',
          'تم تأكيد وحفظ نقطة الركوب.'
        )
      : submitSuccess.code === 'saved_cloud'
      ? tr3(
          'Synchronisé directement avec la base de données MySQL Plesk.',
          'Synchronized directly with Plesk MySQL database.',
          'تمت المزامنة مباشرة مع قاعدة بيانات MySQL Plesk.'
        )
      : submitSuccess.isTimeout
      ? tr3(
          'Délai réseau dépassé — sauvegarde locale effectuée.',
          'Network timeout — saved locally pending sync.',
          'انتهت مهلة الاتصال — تم الحفظ محلياً في انتظار المزامنة.'
        )
      : submitSuccess.isOffline
      ? tr3('Mode hors-ligne actif', 'Offline mode active', 'الوضع دون اتصال مفعل')
      : submitSuccess.detail
      ? `${tr3('Note', 'Note', 'ملاحظة')}: ${submitSuccess.detail}`
      : ''
    : '';

  const isRtl = lang === 'ar';

  return (
    <div
      className={`notranslate min-h-[calc(100vh-4rem)] bg-slate-100 py-6 px-4 sm:px-6 lg:px-8 ${
        isRtl ? 'text-right' : 'text-left'
      }`}
      dir={isRtl ? 'rtl' : 'ltr'}
      lang={lang}
      translate="no"
    >
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Language selector & Header (FR / EN / AR) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-rose-600 flex items-center justify-center text-white font-bold shadow-sm shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900">
                {tr3(
                  'Collecte et Vérification GPS',
                  'GPS Collection & Verification',
                  'تسجيل وتأكيد الموقع الجغرافي GPS'
                )}
              </h1>
              <p className="text-xs text-slate-500">
                {tr3(
                  'Organisation du transport du personnel · Tosyali Algérie (Bethioua)',
                  'Staff Transport Organization · Tosyali Algeria (Bethioua)',
                  'تنظيم نقل عمال مركب توسيالي الجزائر · بطيوة'
                )}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              data-testid="btn-open-public-qr"
              onClick={() => setIsQrModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
              title={tr3(
                'Afficher ou télécharger le Code QR d’accès au portail public',
                'Display or download the Public Portal QR Code',
                'عرض أو تحميل رمز QR للدخول إلى البوابة العامة'
              )}
            >
              <QrCode className="w-3.5 h-3.5 shrink-0 text-rose-400" />
              <span>{tr3('Code QR', 'QR Code', 'رمز QR')}</span>
            </button>
            <button
              type="button"
              data-testid="btn-download-public-guide-pdf"
              onClick={handleDownloadPublicGuide}
              disabled={isDownloadingGuide}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 disabled:opacity-60 transition-colors cursor-pointer"
              title={tr3(
                'Télécharger le guide utilisateur PDF (Français / English / العربية)',
                'Download PDF User Guide (Français / English / العربية)',
                'تحميل دليل الاستخدام PDF (فرنسي / إنجليزي / عربي)'
              )}
            >
              {isDownloadingGuide ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <FileDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {tr3(
                  'Guide PDF (FR/EN/AR)',
                  'PDF Guide (FR/EN/AR)',
                  'دليل PDF (FR/EN/AR)'
                )}
              </span>
            </button>
            <div
              className="notranslate flex items-center gap-1 bg-slate-100 rounded-lg p-1 border border-slate-200"
              dir="ltr"
              translate="no"
              role="group"
              aria-label={tr3('Sélecteur de langue', 'Language selector', 'اختيار اللغة')}
            >
              <Globe className="w-4 h-4 text-slate-500 ml-1.5 shrink-0" />
              <button
                type="button"
                onClick={() => setLang('fr')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  lang === 'fr' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Français
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  lang === 'en' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setLang('ar')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  lang === 'ar' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                العربية
              </button>
            </div>
          </div>
        </div>

        {guideDownloadError && (
          <div
            role="alert"
            className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-xs font-medium flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{guideDownloadError}</span>
          </div>
        )}

        {/* STEP 1: Identification (Badge number ONLY - No double verification) */}
        {!authenticatedEmployee ? (
          <div className="bg-white rounded-xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
            <div className="flex items-center gap-2.5 text-rose-600 text-sm font-semibold pb-3 border-b border-slate-100">
              <ShieldCheck className="w-5 h-5 shrink-0" />
              <span>
                {tr3(
                  'Portail de ramassage du personnel · Tosyali Algérie',
                  'Staff Pickup Portal · Tosyali Algeria',
                  'بوابة نقل العمال · توسيالي الجزائر'
                )}
              </span>
            </div>

            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-xs text-blue-900 flex items-start gap-3">
              <Building className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {tr3(
                    'Vérification sécurisée d’identité (Matricule + Année de naissance)',
                    'Secure identity verification (Employee Badge + Birth Year)',
                    'تحقق آمن من الهوية (رقم الشارة + سنة الميلاد)'
                  )}
                </p>
                <p className="text-blue-700">
                  {tr3(
                    'Saisissez votre matricule ainsi que votre année de naissance enregistrée dans la base employés pour accéder à la fiche de votre point de ramassage.',
                    'Enter your badge number and your birth year recorded in the employee database to access your pickup point details.',
                    'أدخل رقم الشارة وسنة ميلادك المسجلة في قاعدة بيانات العمال للدخول وتحديد أو تأكيد نقطة ركوبك.'
                  )}
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleVerifyIdentity(e)} noValidate className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1.5">
                    {tr3(
                      'Numéro de badge (Matricule)',
                      'Badge Number (Employee ID)',
                      'رقم الشارة (الماتريكول)'
                    )}{' '}
                    <span className="text-rose-600 font-bold">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      autoFocus
                      value={badgeInput}
                      onChange={(e) => {
                        setBadgeInput(e.target.value);
                        setAuthErrorCode(null);
                      }}
                      placeholder={tr3(
                        'Ex: EMP-1002 ou 1002',
                        'e.g. EMP-1002 or 1002',
                        'مثال: EMP-1002 أو 1002'
                      )}
                      className="w-full px-4 py-3 text-sm sm:text-base bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 font-mono tracking-wider font-semibold uppercase"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1.5">
                    {tr3(
                      'Année de naissance (AAAA)',
                      'Birth Year (YYYY)',
                      'سنة الميلاد (AAAA)'
                    )}{' '}
                    <span className="text-rose-600 font-bold">*</span>
                  </label>
                  <div className="relative">
                    <Calendar
                      className={`w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                        isRtl ? 'right-3.5' : 'left-3.5'
                      }`}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="bday-year"
                      value={birthYearInput}
                      onChange={(e) => {
                        const normalized = normalizeBirthYearDigits(e.target.value);
                        const parsedFullDate = parseAndValidateBirthYear(normalized);
                        if (
                          parsedFullDate.provided &&
                          parsedFullDate.valid &&
                          parsedFullDate.year !== undefined &&
                          normalized.trim().length > 4
                        ) {
                          setBirthYearInput(String(parsedFullDate.year));
                        } else {
                          const digitsOnly = normalized.replace(/\D/g, '').slice(0, 4);
                          setBirthYearInput(digitsOnly);
                        }
                        setAuthErrorCode(null);
                      }}
                      placeholder={tr3('Ex: 1988', 'e.g. 1988', 'مثال: 1988')}
                      className={`w-full py-3 text-sm sm:text-base bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 font-mono tracking-widest font-semibold ${
                        isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {authErrorText && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{authErrorText}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isVerifyingAuth}
                className="w-full py-3 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                {isVerifyingAuth ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {tr3('Vérification en cours...', 'Verifying...', 'جاري التحقق...')}
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      {tr3('Accéder à mon espace', 'Access My Space', 'الدخول إلى حسابي')}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-400 text-center">
              {tr3(
                'TransportOptim Tosyali · Bethioua · Conforme à la loi 18-07 relative à la protection des données personnelles',
                'TransportOptim Tosyali · Bethioua · Compliant with Algerian Law No. 18-07 on Personal Data Protection',
                'TransportOptim توسيالي · بطيوة · مطابق للقانون رقم 18-07 المتعلق بحماية الأشخاص الطبيعيين في مجال معالجة المعطيات ذات الطابع الشخصي'
              )}
            </div>
          </div>
        ) : (
          /* STEP 2: Authenticated View & Selection / Input */
          <div className="space-y-6">
            {/* User Profile Banner */}
            <div className="bg-white rounded-xl p-4 sm:p-5 border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500">
                  {tr3('Bienvenue', 'Welcome', 'مرحباً بك')},
                </div>
                <div className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2.5 flex-wrap">
                  <span>{authenticatedEmployee.nom}</span>
                  <span className="text-xs font-mono px-2 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 rounded font-semibold">
                    {tr3('Matricule', 'Badge ID', 'رقم الشارة')}: {authenticatedEmployee.badge}
                  </span>
                  <span className="text-xs px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded font-medium">
                    {tr3('Service', 'Shift / Dept', 'المجموعة')}: {authenticatedEmployee.groupeId}
                  </span>
                </div>
                <div className="text-xs text-slate-600 mt-1">
                  {tr3('Wilaya actuelle', 'Current Wilaya', 'الولاية الحالية')} :{' '}
                  <strong className="text-slate-800">
                    {authenticatedEmployee.wilaya || tr3('Non définie', 'Not set', 'غير محددة')}
                  </strong>
                  {authenticatedEmployee.commune &&
                    ` · ${tr3('Commune', 'Municipality', 'البلدية')} : ${authenticatedEmployee.commune}`}
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="self-start sm:self-center px-3.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 font-medium cursor-pointer"
              >
                {tr3('Quitter', 'Exit', 'خروج')}
              </button>
            </div>

            {/* Revalidation / Default GPS Warning Banner */}
            {empGpsStatus &&
              (empGpsStatus.niveau.includes('defaut') ||
                empGpsStatus.niveau === 'suspect' ||
                empGpsStatus.revalidationRequise ||
                authenticatedEmployee.gpsRevalidationRequise) && (
                <div className="bg-amber-50 border border-amber-300 text-amber-900 p-4 rounded-xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <strong className="block font-bold text-sm text-amber-950">
                        {tr3(
                          'Action requise : votre position GPS actuelle est approximative ou par défaut',
                          'Action required: your current GPS position is approximate or default',
                          'مطلوب تأكيد موقعك: الإحداثيات الحالية افتراضية أو تقريبية'
                        )}
                      </strong>
                      <p className="text-amber-800 leading-relaxed">
                        {tr3(
                          'Votre point est actuellement centré sur le chef-lieu de votre commune/daïra/wilaya ou nécessite une confirmation. Veuillez vérifier votre marqueur sur la carte ou utiliser votre GPS afin de garantir votre ramassage.',
                          'Your marker is currently centered on a municipal/daira/wilaya center or requires confirmation. Please verify your marker on the map or use your device GPS to guarantee pickup.',
                          'موقعك المسجل حالياً هو مركز البلدية أو الولاية أو يحتاج إلى إعادة تأكيد. يرجى تحديد نقطة ركوبك الدقيقة على الخريطة أو عبر GPS لضمان مرور الحافلة.'
                        )}
                      </p>
                      <p className="text-[11px] font-mono text-amber-700">
                        {tr3('Diagnostic', 'Diagnostic', 'التشخيص')} :{' '}
                        {localizeGpsDiagnostic(empGpsStatus.niveau, empGpsStatus.raison)}
                      </p>
                    </div>
                  </div>
                  {viewMode === 'view_existing' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPickupMethod('map');
                        setViewMode('propose_correction');
                      }}
                      className="shrink-0 px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg shadow-xs cursor-pointer"
                    >
                      {tr3('Corriger mon point maintenant', 'Update my location now', 'تحديث موقعي الآن')}
                    </button>
                  )}
                </div>
              )}

            {/* Success Alert */}
            {submitSuccessTitle && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-4 sm:p-5 rounded-xl text-xs sm:text-sm flex items-start gap-3 shadow-sm">
                <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1.5 flex-1">
                  <strong className="block font-bold text-emerald-900 text-sm">
                    {submitSuccessTitle}
                  </strong>
                  {submitSuccessDetail && (
                    <p className="text-emerald-700 text-xs flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5" />
                      <span>{submitSuccessDetail}</span>
                    </p>
                  )}
                  {targetCoords && (
                    <div className="mt-2 pt-2 border-t border-emerald-200 text-xs text-emerald-800 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        {tr3('Wilaya validée', 'Validated Wilaya', 'الولاية المعتمدة')} :{' '}
                        <strong>{selectedWilaya}</strong>
                        {selectedCommune && ` (${selectedCommune})`}
                      </div>
                      <div>
                        {tr3('Coordonnées', 'Coordinates', 'الإحداثيات')} :{' '}
                        <span className="font-mono">
                          {targetCoords.lat.toFixed(5)}, {targetCoords.lng.toFixed(5)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* View Mode: Mode A (View Existing) vs Mode B (Select / Input) */}
            {viewMode === 'view_existing' && authenticatedEmployee.hasGps && authenticatedEmployee.gps ? (
              <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-emerald-600" />
                    <span>
                      {tr3(
                        'Votre point de ramassage actuellement enregistré',
                        'Your currently registered pickup point',
                        'نقطة الركوب المسجلة حالياً في النظام'
                      )}
                    </span>
                  </h2>
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${authenticatedEmployee.gps.lat},${authenticatedEmployee.gps.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:underline font-medium"
                  >
                    <span>
                      {tr3(
                        'Ouvrir dans Google Maps ↗',
                        'Open in Google Maps ↗',
                        'فتح في خرائط جوجل ↗'
                      )}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span>
                      {tr3(
                        'Carte interactive : glissez votre marqueur rouge, cliquez sur la carte ou choisissez un arrêt bleu pour modifier directement.',
                        'Interactive map: drag your red marker, click on the map, or select a blue bus stop to update directly.',
                        'خريطة تفاعلية: اسحب العلامة الحمراء، أو انقر على الخريطة، أو اختر محطة زرقاء للتعديل مباشرة.'
                      )}
                    </span>
                    <span className="font-mono text-slate-700 font-semibold">
                      {authenticatedEmployee.gps.lat.toFixed(5)}, {authenticatedEmployee.gps.lng.toFixed(5)}
                    </span>
                  </div>
                  <div className="rounded-lg overflow-hidden border border-slate-200 shadow-inner">
                    <MapViewer
                      center={mapCenter}
                      zoom={mapZoom}
                      reperes={reperes}
                      selectedRepereId={selectedRepereId}
                      onSelectRepere={(rep) => {
                        handleSelectRepere(rep);
                        setPickupMethod('reperes');
                        setViewMode('propose_correction');
                      }}
                      markerPosition={targetCoords || authenticatedEmployee.gps}
                      onMarkerChange={(coords) => {
                        handleMapMarkerChange(coords);
                        setPickupMethod('map');
                        setViewMode('propose_correction');
                      }}
                      isDraggableMarker={true}
                      height="320px"
                      showZoneBoundary={false}
                      showLayerControls={false}
                      showLegend={false}
                      showGpsValidity={false}
                      showPdfExport={false}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-lg border border-slate-200">
                  <div>
                    <span className="text-slate-500 block mb-0.5">
                      {tr3('Zone / Commune :', 'Area / Municipality:', 'المنطقة / البلدية:')}
                    </span>
                    <span className="font-semibold text-slate-800 text-sm">
                      {authenticatedEmployee.commune ||
                        tr3('Non définie', 'Not set', 'غير محددة')}
                      {authenticatedEmployee.wilaya ? ` (${authenticatedEmployee.wilaya})` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block mb-0.5">
                      {tr3(
                        'Distance estimée jusqu’au site Tosyali (Bethioua) :',
                        'Estimated distance to Tosyali site (Bethioua):',
                        'المسافة التقديرية إلى مركب توسيالي (بطيوة):'
                      )}
                    </span>
                    <span className="font-bold text-rose-700 text-sm">
                      {estimateRoadDistanceKm(authenticatedEmployee.gps, SITE_TOSYALI.coordonnees)}{' '}
                      {tr3('km', 'km', 'كم')}
                    </span>
                  </div>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row gap-3">
                  <button
                    type="button"
                    onClick={handleConfirmCurrent}
                    className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-lg shadow-sm transition-colors text-center cursor-pointer flex items-center justify-center gap-2"
                  >
                    <CheckCircle className="w-4 h-4" />
                    <span>
                      {tr3(
                        '✓ Mon point actuel est correct (Confirmer)',
                        '✓ My current pickup point is correct (Confirm)',
                        '✓ نقطة الركوب الحالية صحيحة (تأكيد)'
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const existingGps = authenticatedEmployee.gps || null;
                      setTargetCoords(existingGps);
                      if (existingGps) {
                        setMapCenter(existingGps);
                        setMapZoom(14);
                        syncManualFields(existingGps);
                      }
                      setSelectedWilaya(normalizeWilaya(authenticatedEmployee.wilaya));
                      setSelectedDaira(authenticatedEmployee.daira || '');
                      setSelectedCommune(authenticatedEmployee.commune || '');
                      setAdressePrecision('');
                      setSelectedRepereId(authenticatedEmployee.repereId || '');
                      setSubmitErrorCode(null);
                      setSubmitSuccess(null);
                      setPickupMethod('map');
                      setViewMode('propose_correction');
                    }}
                    className="flex-1 py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-lg shadow-sm transition-colors text-center cursor-pointer flex items-center justify-center gap-2"
                  >
                    <span>
                      {tr3(
                        '✎ Choisir / Corriger mon point de ramassage',
                        '✎ Choose / Update my pickup point',
                        '✎ اختيار أو تعديل نقطة الركوب'
                      )}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              /* Mode B: Saisir ou Choisir son point de ramassage */
              <div className="bg-white rounded-xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100 gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <MapPin className="w-5 h-5 text-rose-600" />
                    <h2 className="text-base font-bold text-slate-900">
                      {tr3(
                        'Saisie ou Choix de votre Point de Ramassage',
                        'Set or Choose Your Pickup Point',
                        'تحديد أو اختيار نقطة الركوب'
                      )}
                    </h2>
                  </div>
                  {authenticatedEmployee.hasGps && (
                    <button
                      type="button"
                      onClick={() => setViewMode('view_existing')}
                      className="text-xs text-slate-500 hover:text-slate-800 underline font-medium cursor-pointer"
                    >
                      {tr3(
                        '← Voir mon point actuel',
                        '← View my current point',
                        '← مراجعة الموقع الحالي'
                      )}
                    </button>
                  )}
                </div>

                {/* Clear instructions regarding obligations */}
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
                  <FileCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">
                      {tr3(
                        'Conditions de validation simplifiées :',
                        'Simplified validation requirements:',
                        'شروط التأكيد المبسطة:'
                      )}
                    </span>{' '}
                    <span>
                      {tr3(
                        'Les seules obligations pour valider sont votre Badge, votre Wilaya et une Localisation GPS valide. La Daïra et la Commune peuvent être complétées ou déduites automatiquement.',
                        'Only your Badge, Wilaya, and a valid GPS location are required to save. Daira and Municipality can be filled in or auto-detected.',
                        'الالتزامات الوحيدة للتأكيد هي رقم الشارة، الولاية وتحديد الموقع الجغرافي بشكل صحيح. الدائرة والبلدية اختيارية أو تُحدد تلقائياً.'
                      )}
                    </span>
                  </div>
                </div>

                {/* Section A: Selection Method Tabs */}
                <div className="space-y-3">
                  <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
                    {tr3(
                      'Méthode de choix du point de ramassage :',
                      'How would you like to set your pickup point:',
                      'طريقة اختيار نقطة الركوب:'
                    )}
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => setPickupMethod('reperes')}
                      className={`p-3 rounded-lg border text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-all text-center cursor-pointer ${
                        pickupMethod === 'reperes'
                          ? 'border-rose-600 bg-rose-50 text-rose-700 shadow-sm ring-1 ring-rose-500'
                          : 'border-slate-200 bg-slate-50 hover:bg-white text-slate-700'
                      }`}
                    >
                      <Bus className="w-4 h-4" />
                      <span>
                        {tr3(
                          'Choisir parmi les points existants',
                          'Choose from existing stops',
                          'الاختيار من نقاط التجمع الموجودة'
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPickupMethod('gps');
                        handleCaptureGps();
                      }}
                      className={`p-3 rounded-lg border text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-all text-center cursor-pointer ${
                        pickupMethod === 'gps'
                          ? 'border-rose-600 bg-rose-50 text-rose-700 shadow-sm ring-1 ring-rose-500'
                          : 'border-slate-200 bg-slate-50 hover:bg-white text-slate-700'
                      }`}
                    >
                      <Locate className="w-4 h-4" />
                      <span>
                        {tr3(
                          'Détecter ma position GPS',
                          'Detect my GPS location',
                          'التقاط موقعي الحالي عبر GPS'
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPickupMethod('map')}
                      className={`p-3 rounded-lg border text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-all text-center cursor-pointer ${
                        pickupMethod === 'map'
                          ? 'border-rose-600 bg-rose-50 text-rose-700 shadow-sm ring-1 ring-rose-500'
                          : 'border-slate-200 bg-slate-50 hover:bg-white text-slate-700'
                      }`}
                    >
                      <Compass className="w-4 h-4" />
                      <span>
                        {tr3('Pointer sur la carte', 'Pinpoint on map', 'التحديد على الخريطة')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPickupMethod('manual')}
                      className={`p-3 rounded-lg border text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-all text-center cursor-pointer ${
                        pickupMethod === 'manual'
                          ? 'border-rose-600 bg-rose-50 text-rose-700 shadow-sm ring-1 ring-rose-500'
                          : 'border-slate-200 bg-slate-50 hover:bg-white text-slate-700'
                      }`}
                    >
                      <Navigation className="w-4 h-4" />
                      <span>
                        {tr3('Coordonnées manuelles', 'Manual coordinates', 'إحداثيات يدوية')}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Sub-Panel 1: Pick from existing repères */}
                {pickupMethod === 'reperes' && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Bus className="w-4 h-4 text-rose-600" />
                        <span>
                          {tr3(
                            'Points de ramassage et arrêts de bus existants',
                            'Existing pickup points and bus stops',
                            'نقاط التجمع ومحطات الحافلات الموجودة'
                          )}
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono">
                        {availableReperes.length}{' '}
                        {tr3(
                          'points de ramassage disponibles',
                          'pickup points available',
                          'نقاط ركوب متوفرة'
                        )}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="relative sm:col-span-2">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={repereSearchQuery}
                          onChange={(e) => setRepereSearchQuery(e.target.value)}
                          placeholder={tr3(
                            'Rechercher un arrêt existant par nom ou commune...',
                            'Search an existing stop by name or municipality...',
                            'البحث عن محطة توقف بالاسم أو البلدية...'
                          )}
                          className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-rose-500"
                        />
                      </div>
                      <select
                        value={repereWilayaFilter}
                        onChange={(e) => setRepereWilayaFilter(e.target.value)}
                        aria-label={tr3('Filtrer par wilaya', 'Filter by wilaya', 'تصفية حسب الولاية')}
                        className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-rose-500"
                      >
                        <option value="all">
                          {tr3('Toutes les wilayas', 'All wilayas', 'كل الولايات')}
                        </option>
                        <option value="Oran">{tr3('Oran', 'Oran', 'وهران')}</option>
                        <option value="Mostaganem">{tr3('Mostaganem', 'Mostaganem', 'مستغانم')}</option>
                        <option value="Mascara">{tr3('Mascara', 'Mascara', 'معسكر')}</option>
                        <option value="Relizane">{tr3('Relizane', 'Relizane', 'غليزان')}</option>
                        <option value="Sidi Bel Abbès">
                          {tr3('Sidi Bel Abbès', 'Sidi Bel Abbès', 'سيدي بلعباس')}
                        </option>
                        <option value="Ain Témouchent">
                          {tr3('Aïn Témouchent', 'Aïn Témouchent', 'عين تموشنت')}
                        </option>
                      </select>
                    </div>

                    <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                      {availableReperes.length === 0 ? (
                        <div className="text-center py-4 text-xs text-slate-500">
                          {tr3(
                            'Aucun point de ramassage trouvé pour cette recherche. Essayez « Toutes les wilayas » ou pointez directement sur la carte ci-dessous.',
                            'No pickup point found for this search. Try "All wilayas" or pinpoint directly on the map below.',
                            'لم يتم العثور على نقطة ركوب لهذا البحث. جرب « كل الولايات » أو حدد موقعك مباشرة على الخريطة أدناه.'
                          )}
                        </div>
                      ) : (
                        availableReperes.map((rep) => {
                          const isSelected = selectedRepereId === rep.id;
                          const distKm = estimateRoadDistanceKm(rep.gps, SITE_TOSYALI.coordonnees);
                          return (
                            <div
                              key={rep.id}
                              onClick={() => handleSelectRepere(rep)}
                              className={`p-2.5 rounded-lg border text-xs cursor-pointer flex items-center justify-between transition-colors ${
                                isSelected
                                  ? 'bg-rose-50/80 border-rose-500 shadow-xs'
                                  : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/50'
                              }`}
                            >
                              <div className="flex items-start gap-2">
                                <div
                                  className={`w-6 h-6 rounded flex items-center justify-center shrink-0 mt-0.5 ${
                                    isSelected ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  <MapPin className="w-3.5 h-3.5" />
                                </div>
                                <div>
                                  <div className="font-bold text-slate-800">{rep.nom}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {rep.commune} ({rep.wilaya}) ·{' '}
                                    {tr3('Rayon marche', 'Walk radius', 'نطاق المشي')}:{' '}
                                    {rep.rayonMarcheM} {tr3('m', 'm', 'م')}
                                  </div>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="font-mono text-rose-700 font-semibold">
                                  {distKm} {tr3('km', 'km', 'كم')}
                                </span>
                                <span className="text-[10px] text-slate-400 block">
                                  {tr3('Bethioua', 'Bethioua', 'بطيوة')}
                                </span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* Sub-Panel 2: GPS Capture Button */}
                {pickupMethod === 'gps' && (
                  <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                    <button
                      type="button"
                      onClick={handleCaptureGps}
                      disabled={isCapturingGps}
                      className="w-full py-3 px-4 bg-rose-600 text-white text-xs sm:text-sm font-semibold rounded-lg hover:bg-rose-700 transition-colors shadow-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <Locate className={`w-4 h-4 ${isCapturingGps ? 'animate-spin' : ''}`} />
                      <span>
                        {isCapturingGps
                          ? tr3(
                              'Détection satellite en cours...',
                              'Detecting satellite signal...',
                              'جارِ التقاط إشارة القمر الصناعي...'
                            )
                          : tr3(
                              '📍 Détecter ma position GPS actuelle',
                              '📍 Detect my current GPS position',
                              '📍 تحديد موقعي الحالي تلقائياً'
                            )}
                      </span>
                    </button>

                    {gpsAccuracy && (
                      <div className="text-xs text-slate-600 flex items-center justify-between bg-white p-2.5 rounded border border-slate-200">
                        <span className="font-medium">
                          {tr3('Précision GPS :', 'GPS Accuracy:', 'دقة الـ GPS:')}
                        </span>
                        <strong className="text-emerald-700 font-mono">
                          ±{gpsAccuracy} {tr3('m', 'm', 'م')}
                        </strong>
                      </div>
                    )}
                  </div>
                )}

                {/* Sub-Panel 3: Map selection tip */}
                {pickupMethod === 'map' && (
                  <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 text-xs text-blue-900 flex items-center justify-between gap-3">
                    <span>
                      {tr3(
                        'Cliquez directement sur la carte OpenStreetMap ci-dessous pour placer votre repère, faites glisser le marqueur rouge ou cliquez sur un arrêt bleu existant.',
                        'Click directly on the OpenStreetMap below to place your marker, drag the red pin, or click an existing blue bus stop.',
                        'انقر مباشرة على خريطة OpenStreetMap أدناه لوضع علامتك، أو اسحب العلامة الحمراء، أو اختر محطة زرقاء موجودة.'
                      )}
                    </span>
                    {targetCoords && (
                      <button
                        type="button"
                        onClick={() => {
                          setMapCenter(targetCoords);
                          setMapZoom(15);
                        }}
                        className="shrink-0 px-3 py-1.5 bg-white border border-blue-300 text-blue-700 font-semibold rounded-lg hover:bg-blue-100 cursor-pointer"
                      >
                        {tr3('Centrer', 'Center', 'توسيط')}
                      </button>
                    )}
                  </div>
                )}

                {/* Sub-Panel 4: Manual coordinates (direct Lat/Lng + URL/paste parser) */}
                {pickupMethod === 'manual' && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {tr3(
                            'Latitude (ex : 35.80420)',
                            'Latitude (e.g. 35.80420)',
                            'خط العرض Latitude (مثال: 35.80420)'
                          )}
                        </label>
                        <input
                          type="number"
                          step="0.0001"
                          value={manualLatInput}
                          onChange={(e) => handleDirectLatLngEdit(e.target.value, manualLngInput)}
                          placeholder={tr3('Ex : 35.80420', 'e.g. 35.80420', 'مثال: 35.80420')}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-1 focus:ring-rose-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {tr3(
                            'Longitude (ex : -0.25940)',
                            'Longitude (e.g. -0.25940)',
                            'خط الطول Longitude (مثال: -0.25940)'
                          )}
                        </label>
                        <input
                          type="number"
                          step="0.0001"
                          value={manualLngInput}
                          onChange={(e) => handleDirectLatLngEdit(manualLatInput, e.target.value)}
                          placeholder={tr3('Ex : -0.25940', 'e.g. -0.25940', 'مثال: -0.25940')}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-1 focus:ring-rose-500"
                        />
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200 space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        {tr3(
                          'Lien Google Maps / OpenStreetMap ou coordonnées (ex: 35.8042, -0.2594) :',
                          'Google Maps / OpenStreetMap link or coordinates (e.g. 35.8042, -0.2594):',
                          'الصق الإحداثيات أو رابط خرائط جوجل / OpenStreetMap:'
                        )}
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={manualInput}
                          onChange={(e) => setManualInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleParseManual();
                            }
                          }}
                          placeholder={tr3(
                            'Ex: 35.8042, -0.2594 ou lien Google Maps / OpenStreetMap',
                            'e.g. 35.8042, -0.2594 or Google Maps / OpenStreetMap link',
                            'مثال: 35.8042, -0.2594 أو رابط خرائط جوجل'
                          )}
                          className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-rose-500"
                        />
                        <button
                          type="button"
                          onClick={handleParseManual}
                          className="px-4 py-2 bg-slate-800 text-white text-xs font-semibold rounded-lg hover:bg-slate-700 cursor-pointer shrink-0"
                        >
                          {tr3('Localiser', 'Locate', 'تحديد')}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {gpsErrorText && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>{gpsErrorText}</span>
                  </div>
                )}

                {/* Interactive Map with draggable marker & clickable repères */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span>
                      {tr3(
                        'Carte interactive OpenStreetMap (cliquez sur la carte, glissez le repère rouge ou cliquez sur un point bleu) :',
                        'Interactive OpenStreetMap (click map, drag red marker, or click a blue stop):',
                        'خريطة OpenStreetMap التفاعلية (انقر على الخريطة، اسحب العلامة الحمراء أو اختر نقطة زرقاء):'
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      {targetCoords && (
                        <span className="font-mono text-slate-700 font-semibold">
                          {targetCoords.lat.toFixed(5)}, {targetCoords.lng.toFixed(5)}
                        </span>
                      )}
                      {targetCoords && (
                        <button
                          type="button"
                          onClick={() => {
                            setMapCenter(targetCoords);
                            setMapZoom(15);
                          }}
                          className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                        >
                          {tr3('Recentrer', 'Recenter', 'إعادة التوسيط')}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="rounded-xl overflow-hidden border border-slate-300 shadow-xs">
                    <MapViewer
                      center={mapCenter}
                      zoom={mapZoom}
                      reperes={reperes}
                      selectedRepereId={selectedRepereId}
                      onSelectRepere={handleSelectRepere}
                      markerPosition={targetCoords || undefined}
                      onMarkerChange={handleMapMarkerChange}
                      isDraggableMarker={true}
                      height="340px"
                      showZoneBoundary={false}
                      showLayerControls={false}
                      showLegend={false}
                      showGpsValidity={false}
                      showPdfExport={false}
                    />
                  </div>
                </div>

                {/* Form fields: strictly separating Mandatory vs Optional */}
                <form onSubmit={handleSubmitPickUpPoint} className="space-y-5 pt-3 border-t border-slate-200">
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                    <CheckCircle className="w-4 h-4 text-emerald-600" />
                    <span>
                      {tr3(
                        'Champs obligatoires et informations de ramassage',
                        'Required fields and pickup details',
                        'الحقول الإلزامية ومعلومات نقطة الركوب'
                      )}
                    </span>
                  </h3>

                  {/* Mandatory Row: Badge & Wilaya */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* 1. Badge (Read-only verified) */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-bold text-slate-700">
                          {tr3(
                            'Numéro de badge (Matricule)',
                            'Badge Number (Employee ID)',
                            'رقم الشارة (الماتريكول)'
                          )}
                        </label>
                        <span className="text-[10px] uppercase font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                          ✓ {tr3('Validé', 'Verified', 'تم التحقق منه')}
                        </span>
                      </div>
                      <input
                        type="text"
                        disabled
                        value={authenticatedEmployee.badge}
                        className="w-full px-3 py-2 text-xs bg-slate-100 border border-slate-300 rounded-lg font-mono font-bold text-slate-800"
                      />
                    </div>

                    {/* 2. Wilaya (MANDATORY) */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-bold text-slate-700">
                          {tr3('Wilaya de résidence', 'Wilaya of residence', 'ولاية الإقامة')}{' '}
                          <span className="text-rose-600 font-bold">*</span>
                        </label>
                        <span className="text-[10px] uppercase font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                          {tr3('Obligatoire', 'Required', 'إلزامي')}
                        </span>
                      </div>
                      <select
                        value={selectedWilaya}
                        onChange={(e) => {
                          setSelectedWilaya(e.target.value);
                          setSubmitErrorCode(null);
                        }}
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                      >
                        <option value="Oran">{tr3('Oran (31)', 'Oran (31)', 'وهران (31)')}</option>
                        <option value="Mostaganem">
                          {tr3('Mostaganem (27)', 'Mostaganem (27)', 'مستغانم (27)')}
                        </option>
                        <option value="Mascara">{tr3('Mascara (29)', 'Mascara (29)', 'معسكر (29)')}</option>
                        <option value="Relizane">
                          {tr3('Relizane (48)', 'Relizane (48)', 'غليزان (48)')}
                        </option>
                        <option value="Sidi Bel Abbès">
                          {tr3('Sidi Bel Abbès (22)', 'Sidi Bel Abbès (22)', 'سيدي بلعباس (22)')}
                        </option>
                        <option value="Ain Témouchent">
                          {tr3('Aïn Témouchent (46)', 'Aïn Témouchent (46)', 'عين تموشنت (46)')}
                        </option>
                        <option value="Autre">
                          {tr3('Autre Wilaya', 'Other Wilaya', 'ولاية أخرى')}
                        </option>
                      </select>
                    </div>
                  </div>

                  {/* 3. Localisation GPS (MANDATORY) */}
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-rose-600" />
                        <span>
                          {tr3('Localisation GPS', 'GPS Location', 'الموقع الجغرافي GPS')}
                        </span>
                        <span className="text-rose-600 font-bold">*</span>
                      </span>
                      <span
                        className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded border ${
                          targetCoords
                            ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                            : 'text-rose-700 bg-rose-50 border-rose-200'
                        }`}
                      >
                        {targetCoords
                          ? tr3('✓ Localisation définie', '✓ Location set', '✓ تم تحديد الموقع')
                          : tr3('Obligatoire', 'Required', 'إلزامي')}
                      </span>
                    </div>

                    {targetCoords ? (
                      <div className="mt-2 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          {tr3('Coordonnées', 'Coordinates', 'الإحداثيات')} :{' '}
                          <span className="font-mono font-bold text-slate-900">
                            {targetCoords.lat.toFixed(5)}, {targetCoords.lng.toFixed(5)}
                          </span>
                        </div>
                        <div className="text-rose-700 font-semibold">
                          {tr3('Distance Bethioua', 'Distance to Bethioua', 'المسافة إلى بطيوة')} : ~
                          {estimateRoadDistanceKm(targetCoords, SITE_TOSYALI.coordonnees)}{' '}
                          {tr3('km', 'km', 'كم')}
                        </div>
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-rose-600 font-medium">
                        {tr3(
                          'Veuillez choisir un arrêt ou capturer votre position GPS',
                          'Please select a stop or capture your GPS position',
                          'يرجى اختيار محطة أو تحديد موقعك الجغرافي'
                        )}
                      </p>
                    )}
                  </div>

                  {/* Optional Fields Row: Daïra, Commune, Adresse */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {tr3(
                          'Daïra (Optionnel / Auto-déduit)',
                          'Daira (Optional / Auto-detected)',
                          'الدائرة (اختياري / يُحدد تلقائياً)'
                        )}
                      </label>
                      <input
                        type="text"
                        value={selectedDaira}
                        onChange={(e) => setSelectedDaira(e.target.value)}
                        placeholder={tr3(
                          'Ex : Arzew, Gdyel, Oran...',
                          'e.g. Arzew, Gdyel, Oran...',
                          'مثال: أرزيو، قديل، وهران...'
                        )}
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {tr3(
                          'Commune (Optionnel / Auto-déduit)',
                          'Municipality (Optional / Auto-detected)',
                          'البلدية (اختياري / يُحدد تلقائياً)'
                        )}
                      </label>
                      <input
                        type="text"
                        value={selectedCommune}
                        onChange={(e) => setSelectedCommune(e.target.value)}
                        placeholder={tr3(
                          'Ex : Bethioua, Arzew, Bir El Djir...',
                          'e.g. Bethioua, Arzew, Bir El Djir...',
                          'مثال: بطيوة، أرزيو، بئر الجير...'
                        )}
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {tr3(
                          'Précision d’adresse ou nom de l’arrêt (Optionnel)',
                          'Address detail or stop name (Optional)',
                          'توضيح العنوان أو اسم الموقف (اختياري)'
                        )}
                      </label>
                      <input
                        type="text"
                        value={adressePrecision}
                        onChange={(e) => setAdressePrecision(e.target.value)}
                        placeholder={tr3(
                          'Ex: Arrêt Mosquée, Cité 500 logts...',
                          'e.g. Mosque Stop, 500 Housing District...',
                          'مثال: موقف المسجد، حي 500 مسكن...'
                        )}
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {tr3(
                          'Numéro de bus habituel (Facultatif) :',
                          'Usual bus number (Optional):',
                          'رقم الحافلة المعتادة (اختياري):'
                        )}
                      </label>
                      <input
                        type="text"
                        value={busHabituel}
                        onChange={(e) => setBusHabituel(e.target.value)}
                        placeholder={tr3(
                          'Ex: Bus 03 Bethioua (Facultatif)',
                          'e.g. Bus 03 Bethioua (Optional)',
                          'مثال: حافلة 03 بطيوة (اختياري)'
                        )}
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white"
                      />
                    </div>
                  </div>

                  {/* Consent Checkbox */}
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-700 select-none pt-1">
                    <input
                      type="checkbox"
                      checked={consentAccepted}
                      onChange={(e) => setConsentAccepted(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 mt-0.5"
                    />
                    <span>
                      {tr3(
                        'J’accepte l’utilisation de mes coordonnées pour l’organisation du transport Tosyali (Loi 18-07).',
                        'I agree to the use of my coordinates for Tosyali staff transport planning (Law 18-07).',
                        'أوافق على استخدام موقعي لتنظيم حافلات النقل (قانون 18-07).'
                      )}
                    </span>
                  </label>

                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-blue-900 leading-relaxed">
                    ℹ{' '}
                    {tr3(
                      'Votre point de ramassage sera directement enregistré dans la base de données et pris en compte par la planification.',
                      'Your pickup point will be saved directly to the database and included in route planning.',
                      'سيتم تسجيل نقطة ركوبك مباشرة في قاعدة بيانات MySQL Plesk واعتمادها في مسارات النقل.'
                    )}
                  </div>

                  {/* Inline validation error right above submit button */}
                  {submitErrorText && (
                    <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-start gap-2 font-medium">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{submitErrorText}</span>
                    </div>
                  )}

                  {/* Inline success confirmation right above submit button so user always sees immediate result */}
                  {submitSuccessTitle && (
                    <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-start justify-between gap-3 shadow-xs">
                      <div className="flex items-start gap-2.5">
                        <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <strong className="block font-bold text-sm text-emerald-900">
                            {submitSuccessTitle}
                          </strong>
                          {submitSuccessDetail && (
                            <p className="text-emerald-700">{submitSuccessDetail}</p>
                          )}
                          {targetCoords && (
                            <p className="font-mono text-[11px] text-emerald-800">
                              {selectedWilaya}
                              {selectedCommune ? ` · ${selectedCommune}` : ''} (
                              {targetCoords.lat.toFixed(5)}, {targetCoords.lng.toFixed(5)})
                            </p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setViewMode('view_existing')}
                        className="shrink-0 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        {tr3('Voir mon point', 'View my point', 'عرض نقطتي')}
                      </button>
                    </div>
                  )}

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-3.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold rounded-lg shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CheckCircle className="w-5 h-5 text-emerald-400" />
                    <span>
                      {isSubmitting
                        ? tr3(
                            'Enregistrement dans MySQL Plesk...',
                            'Saving to Plesk MySQL...',
                            'جارِ الحفظ في قاعدة البيانات...'
                          )
                        : tr3(
                            'Enregistrer et valider mon point de ramassage',
                            'Save and Confirm My Pickup Point',
                            'حفظ واعتماد نقطة الركوب'
                          )}
                    </span>
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </div>

      <PublicQrModal
        isOpen={isQrModalOpen}
        onClose={() => setIsQrModalOpen(false)}
        usePublicTrilingual
      />
    </div>
  );
};
