import { Coordinates, Employee } from '../types';
import { SITE_TOSYALI } from '../config/site';

export interface CommuneRef {
  nom: string;
  daira: string;
  wilaya: string;
  region: string;
  center: Coordinates;
}

/**
 * Référentiel géographique pour Oran, Mostaganem, Mascara (EF-98, EF-107)
 */
export const COMMUNES_REF: CommuneRef[] = [
  // --- Wilaya d'Oran (31) ---
  { nom: 'Bethioua', daira: 'Bethioua', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.8042, lng: -0.2594 } },
  { nom: 'Arzew', daira: 'Arzew', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.8569, lng: -0.3167 } },
  { nom: 'Sidi Ben Yebka', daira: 'Arzew', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.8167, lng: -0.2000 } },
  { nom: 'Ain El Bia', daira: 'Bethioua', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.8028, lng: -0.2972 } },
  { nom: 'Marsat El Hadjadj', daira: 'Bethioua', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.7917, lng: -0.1639 } },
  { nom: 'Gdiel', daira: 'Gdiel', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.7806, lng: -0.4333 } },
  { nom: 'Hassi Mefsoukh', daira: 'Gdiel', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.7333, lng: -0.3500 } },
  { nom: 'Ben Freha', daira: 'Gdiel', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.7000, lng: -0.4333 } },
  { nom: 'Hassi Bounif', daira: 'Bir El Djir', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.7000, lng: -0.4833 } },
  { nom: 'Bir El Djir', daira: 'Bir El Djir', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.7194, lng: -0.5694 } },
  { nom: 'Hassi Ben Okba', daira: 'Bir El Djir', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.7500, lng: -0.4833 } },
  { nom: 'Boufatis', daira: 'Oued Tlelat', wilaya: 'Oran', region: 'Oran Est', center: { lat: 35.6667, lng: -0.3833 } },
  { nom: 'Oued Tlelat', daira: 'Oued Tlelat', wilaya: 'Oran', region: 'Oran Centre & Ouest', center: { lat: 35.5500, lng: -0.4500 } },
  { nom: 'Tafraoui', daira: 'Oued Tlelat', wilaya: 'Oran', region: 'Oran Centre & Ouest', center: { lat: 35.4833, lng: -0.5333 } },
  { nom: 'Oran Ville', daira: 'Oran', wilaya: 'Oran', region: 'Oran Centre & Ouest', center: { lat: 35.6976, lng: -0.6337 } },
  { nom: 'Es Senia', daira: 'Es Senia', wilaya: 'Oran', region: 'Oran Centre & Ouest', center: { lat: 35.6500, lng: -0.6167 } },
  { nom: 'Sidi Chami', daira: 'Es Senia', wilaya: 'Oran', region: 'Oran Centre & Ouest', center: { lat: 35.6333, lng: -0.5333 } },
  { nom: 'El Kerma', daira: 'Es Senia', wilaya: 'Oran', region: 'Oran Centre & Ouest', center: { lat: 35.6167, lng: -0.5833 } },
  { nom: 'Misserghin', daira: 'Boutlelis', wilaya: 'Oran', region: 'Oran Ouest', center: { lat: 35.6167, lng: -0.7333 } },
  { nom: 'Boutlelis', daira: 'Boutlelis', wilaya: 'Oran', region: 'Oran Ouest', center: { lat: 35.5833, lng: -0.9000 } },
  { nom: 'Ain El Kerma', daira: 'Boutlelis', wilaya: 'Oran', region: 'Oran Ouest', center: { lat: 35.6333, lng: -0.9500 } },
  { nom: 'Ain El Turck', daira: 'Ain El Turck', wilaya: 'Oran', region: 'Oran Ouest', center: { lat: 35.7417, lng: -0.7556 } },
  { nom: 'Bousfer', daira: 'Ain El Turck', wilaya: 'Oran', region: 'Oran Ouest', center: { lat: 35.7000, lng: -0.8000 } },
  { nom: 'Mers El Kebir', daira: 'Ain El Turck', wilaya: 'Oran', region: 'Oran Ouest', center: { lat: 35.7333, lng: -0.7000 } },
  { nom: 'El Ancor', daira: 'Ain El Turck', wilaya: 'Oran', region: 'Oran Ouest', center: { lat: 35.6667, lng: -0.8833 } },

  // --- Wilaya de Mostaganem (27) ---
  { nom: 'Mostaganem Ville', daira: 'Mostaganem', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 35.9333, lng: 0.0833 } },
  { nom: 'Mazagran', daira: 'Hassi Mameche', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 35.8972, lng: 0.0722 } },
  { nom: 'Hassi Mameche', daira: 'Hassi Mameche', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 35.8667, lng: 0.0667 } },
  { nom: 'Stidia', daira: 'Hassi Mameche', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 35.8333, lng: -0.0167 } },
  { nom: 'Ain Nouissy', daira: 'Ain Nouissy', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 35.7917, lng: 0.0167 } },
  { nom: 'Fornaka', daira: 'Ain Nouissy', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 35.7500, lng: -0.0333 } },
  { nom: 'Sayada', daira: 'Kheireddine', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 35.9167, lng: 0.1333 } },
  { nom: 'Kheireddine', daira: 'Kheireddine', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 35.9833, lng: 0.1833 } },
  { nom: 'Ain Boudinar', daira: 'Kheireddine', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', center: { lat: 36.0167, lng: 0.1500 } },
  { nom: 'Bouguirat', daira: 'Bouguirat', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.7333, lng: 0.2333 } },
  { nom: 'Sirat', daira: 'Bouguirat', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.6667, lng: 0.2667 } },
  { nom: 'Souaflia', daira: 'Bouguirat', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.7667, lng: 0.3167 } },
  { nom: 'Safsaf', daira: 'Bouguirat', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.7833, lng: 0.3667 } },
  { nom: 'Mesra', daira: 'Mesra', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.8833, lng: 0.2167 } },
  { nom: 'Touahria', daira: 'Mesra', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.8500, lng: 0.2500 } },
  { nom: 'Mansourah', daira: 'Mesra', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.8333, lng: 0.2000 } },
  { nom: 'Blad Touahria', daira: 'Mesra', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.8667, lng: 0.2333 } },
  { nom: 'Ain Tedeles', daira: 'Ain Tedeles', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.9833, lng: 0.3000 } },
  { nom: 'Sour', daira: 'Ain Tedeles', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.9167, lng: 0.3333 } },
  { nom: 'Oued El Kheir', daira: 'Ain Tedeles', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 35.8833, lng: 0.3667 } },
  { nom: 'Sidi Belattar', daira: 'Ain Tedeles', wilaya: 'Mostaganem', region: 'Mostaganem Sud', center: { lat: 36.0333, lng: 0.3000 } },
  { nom: 'Hadjadj', daira: 'Sidi Lakhdar', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.1000, lng: 0.3500 } },
  { nom: 'Sidi Lakhdar', daira: 'Sidi Lakhdar', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.1833, lng: 0.4500 } },
  { nom: 'Benabdelmalek Ramdane', daira: 'Sidi Lakhdar', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.1167, lng: 0.2667 } },
  { nom: 'Sidi Ali', daira: 'Sidi Ali', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.1667, lng: 0.4167 } },
  { nom: 'Ouled Boughalem', daira: 'Sidi Ali', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.2333, lng: 0.6500 } },
  { nom: 'Tazgait', daira: 'Sidi Ali', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.1333, lng: 0.5500 } },
  { nom: 'Achaacha', daira: 'Achaacha', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.2500, lng: 0.6333 } },
  { nom: 'Khadra', daira: 'Achaacha', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.2333, lng: 0.5833 } },
  { nom: 'Nekmaria', daira: 'Achaacha', wilaya: 'Mostaganem', region: 'Mostaganem Est', center: { lat: 36.2000, lng: 0.5000 } },

  // --- Wilaya de Mascara (29) ---
  { nom: 'Sig', daira: 'Sig', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5333, lng: -0.1833 } },
  { nom: 'Ras El Ain Amirouche', daira: 'Sig', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5000, lng: -0.2167 } },
  { nom: 'Chorfa', daira: 'Sig', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5500, lng: -0.1167 } },
  { nom: 'Mohammadia', daira: 'Mohammadia', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5833, lng: 0.0667 } },
  { nom: 'Sidi Abdelmoumen', daira: 'Mohammadia', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5333, lng: 0.0000 } },
  { nom: 'Mocta Douz', daira: 'Mohammadia', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.6333, lng: 0.0167 } },
  { nom: 'El Ghomri', daira: 'Mohammadia', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.6000, lng: 0.1500 } },
  { nom: 'Ferraguig', daira: 'Mohammadia', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5167, lng: 0.0833 } },
  { nom: 'Sedjerara', daira: 'Mohammadia', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.6500, lng: 0.1000 } },
  { nom: 'Oggaz', daira: 'Oggaz', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5667, lng: -0.2833 } },
  { nom: 'Alaimia', daira: 'Oggaz', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5333, lng: -0.2333 } },
  { nom: 'Zahana', daira: 'Oggaz', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5333, lng: -0.4000 } },
  { nom: 'El Gaada', daira: 'Zahana', wilaya: 'Mascara', region: 'Mascara Plaine', center: { lat: 35.5000, lng: -0.4500 } },
  { nom: 'Mascara Ville', daira: 'Mascara', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.3958, lng: 0.1403 } },
  { nom: 'El Keurt', daira: 'Mascara', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.3833, lng: 0.0667 } },
  { nom: 'Tizi', daira: 'Mascara', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.3500, lng: 0.1167 } },
  { nom: 'Bou Hanifia', daira: 'Bou Hanifia', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.3167, lng: -0.0500 } },
  { nom: 'El Guettana', daira: 'Bou Hanifia', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.3333, lng: -0.0833 } },
  { nom: 'Ain Fares', daira: 'Ain Fares', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.4833, lng: 0.2500 } },
  { nom: 'Mamounia', daira: 'Ain Fares', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.4500, lng: 0.1667 } },
  { nom: 'Tighennif', daira: 'Tighennif', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.4167, lng: 0.3333 } },
  { nom: 'Sidi Kada', daira: 'Tighennif', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.3833, lng: 0.3667 } },
  { nom: 'Froha', daira: 'Tizi', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.3000, lng: 0.1833 } },
  { nom: 'Ghriss', daira: 'Ghriss', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.2500, lng: 0.1667 } },
  { nom: 'Matemore', daira: 'Ghriss', wilaya: 'Mascara', region: 'Mascara Sud', center: { lat: 35.3167, lng: 0.2500 } },

  // --- Wilaya de Relizane (48) - Communes limitrophes du bassin Tosyali ---
  { nom: 'Yellel', daira: 'Yellel', wilaya: 'Relizane', region: 'Relizane Ouest', center: { lat: 35.7167, lng: 0.3500 } },
  { nom: 'Relizane Ville', daira: 'Relizane', wilaya: 'Relizane', region: 'Relizane Centre', center: { lat: 35.7372, lng: 0.5558 } },
  { nom: 'Matmar', daira: 'Matmar', wilaya: 'Relizane', region: 'Relizane Ouest', center: { lat: 35.6833, lng: 0.4500 } },
  { nom: 'Oued Rhiou', daira: 'Oued Rhiou', wilaya: 'Relizane', region: 'Relizane Est', center: { lat: 35.9619, lng: 0.9189 } },
  { nom: 'Sidi M\'Hamed Ben Ali', daira: 'Sidi M\'Hamed Ben Ali', wilaya: 'Relizane', region: 'Relizane Nord', center: { lat: 36.1333, lng: 0.8167 } },
  { nom: 'Mazouna', daira: 'Mazouna', wilaya: 'Relizane', region: 'Relizane Nord', center: { lat: 36.1264, lng: 0.8756 } },
  { nom: 'Djidioua', daira: 'Djidioua', wilaya: 'Relizane', region: 'Relizane Centre', center: { lat: 35.9333, lng: 0.8333 } },
  { nom: 'El Hamadna', daira: 'El Hamadna', wilaya: 'Relizane', region: 'Relizane Est', center: { lat: 35.9000, lng: 0.7500 } },

  // --- Wilaya de Sidi Bel Abbès (22) - Communes limitrophes du bassin Tosyali ---
  { nom: 'Sidi Bel Abbès Ville', daira: 'Sidi Bel Abbès', wilaya: 'Sidi Bel Abbès', region: 'Sidi Bel Abbès', center: { lat: 35.1903, lng: -0.6308 } },
  { nom: 'Sfisef', daira: 'Sfisef', wilaya: 'Sidi Bel Abbès', region: 'Sidi Bel Abbès Nord-Est', center: { lat: 35.2333, lng: -0.2500 } },
  { nom: 'Mostefa Ben Brahim', daira: 'Mostefa Ben Brahim', wilaya: 'Sidi Bel Abbès', region: 'Sidi Bel Abbès Nord-Est', center: { lat: 35.2500, lng: -0.4500 } },
  { nom: 'Ain El Berd', daira: 'Ain El Berd', wilaya: 'Sidi Bel Abbès', region: 'Sidi Bel Abbès Nord', center: { lat: 35.3667, lng: -0.5167 } },
  { nom: 'Sidi Hamadouche', daira: 'Ain El Berd', wilaya: 'Sidi Bel Abbès', region: 'Sidi Bel Abbès Nord', center: { lat: 35.3000, lng: -0.5500 } },
  { nom: 'Tessala', daira: 'Tessala', wilaya: 'Sidi Bel Abbès', region: 'Sidi Bel Abbès Ouest', center: { lat: 35.2167, lng: -0.7667 } },

  // --- Wilaya d'Ain Témouchent (46) - Communes limitrophes du bassin Tosyali ---
  { nom: 'Ain Témouchent Ville', daira: 'Ain Témouchent', wilaya: 'Ain Témouchent', region: 'Ain Témouchent', center: { lat: 35.2975, lng: -1.1403 } },
  { nom: 'El Malah', daira: 'El Malah', wilaya: 'Ain Témouchent', region: 'Ain Témouchent', center: { lat: 35.3917, lng: -1.0917 } },
  { nom: 'Hammam Bou Hadjar', daira: 'Hammam Bou Hadjar', wilaya: 'Ain Témouchent', region: 'Ain Témouchent', center: { lat: 35.3783, lng: -0.9678 } },
  { nom: 'Ain Kihal', daira: 'Ain Kihal', wilaya: 'Ain Témouchent', region: 'Ain Témouchent', center: { lat: 35.2056, lng: -1.1944 } },
  { nom: 'Chaabat El Leham', daira: 'Ain Témouchent', wilaya: 'Ain Témouchent', region: 'Ain Témouchent', center: { lat: 35.3333, lng: -1.1000 } },
];

/**
 * Polygons for geographical validity check (EF-05)
 * Couvre l'ensemble du bassin régional étendu de mobilité de Tosyali Bethioua :
 * Oran, Mostaganem, Mascara, Relizane Ouest/Nord, Sidi Bel Abbès Nord et Aïn Témouchent
 */
export const VALID_ZONE_POLYGON = [
  { lat: 35.95, lng: -1.25 }, // Ain Témouchent / Madagh Ouest
  { lat: 36.05, lng: -0.75 }, // Oran Ouest Maritime
  { lat: 36.25, lng: -0.30 }, // Golfe d'Arzew
  { lat: 36.40, lng: 0.15 },  // Mostaganem Littoral Centre
  { lat: 36.40, lng: 0.65 },  // Mostaganem Est / Achaacha
  { lat: 36.25, lng: 1.05 },  // Dahra / Mazouna / Oued Rhiou (Relizane Nord)
  { lat: 35.70, lng: 1.05 },  // Relizane Est
  { lat: 35.15, lng: 0.55 },  // Mascara Sud / Ghriss / Tighennif
  { lat: 34.90, lng: 0.20 },  // Mascara Sud / El Ararsa / Bou Hanifia
  { lat: 34.90, lng: -0.75 }, // Sidi Bel Abbès Sud
  { lat: 35.15, lng: -1.25 }, // Ain Témouchent Sud-Ouest
  { lat: 35.65, lng: -1.25 }, // Ain Témouchent / Boutlelis Ouest
];


/**
 * Point-in-polygon algorithm to check if GPS coordinate is within authorised region (EF-05)
 */
export function isPointInAuthorisedZone(point: Coordinates): boolean {
  let inside = false;
  const poly = VALID_ZONE_POLYGON;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].lng, yi = poly[i].lat;
    const xj = poly[j].lng, yj = poly[j].lat;
    const intersect = ((yi > point.lat) !== (yj > point.lat)) &&
        (point.lng < (xj - xi) * (point.lat - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Polygone officiel de la Wilaya d'Oran (31)
 */
export const WILAYA_ORAN_POLYGON = [
  { lat: 35.85, lng: -0.95 },
  { lat: 35.75, lng: -0.95 },
  { lat: 35.45, lng: -0.85 },
  { lat: 35.40, lng: -0.55 },
  { lat: 35.55, lng: -0.35 },
  { lat: 35.82, lng: -0.15 },
  { lat: 35.92, lng: -0.40 },
  { lat: 35.88, lng: -0.70 },
];

/**
 * Polygone officiel de la Wilaya de Mostaganem (27)
 */
export const WILAYA_MOSTAGANEM_POLYGON = [
  { lat: 36.26, lng: -0.05 },
  { lat: 36.20, lng: 0.70 },
  { lat: 35.65, lng: 0.45 },
  { lat: 35.62, lng: 0.05 },
  { lat: 35.82, lng: -0.15 },
];

/**
 * Polygone officiel de la Wilaya de Mascara (29)
 */
export const WILAYA_MASCARA_POLYGON = [
  { lat: 35.65, lng: -0.45 },
  { lat: 35.65, lng: 0.45 },
  { lat: 35.15, lng: 0.45 },
  { lat: 35.15, lng: -0.25 },
  { lat: 35.45, lng: -0.50 },
];

/**
 * Vérifie si un point est à l'intérieur d'un polygone donné
 */
function isPointInPolygon(point: Coordinates, polygon: Coordinates[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng, yi = polygon[i].lat;
    const xj = polygon[j].lng, yj = polygon[j].lat;
    const intersect = ((yi > point.lat) !== (yj > point.lat)) &&
        (point.lng < (xj - xi) * (point.lat - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Calculates the maximum terrestrial land latitude for a given longitude along
 * the Algerian coastline (Wilayas of Oran, Mostaganem, Arzew bay, Cap Carbon).
 * Any point with latitude greater than this value is physically located in the Mediterranean Sea.
 */
export function getCoastalMaxLandLatitude(lng: number): number {
  if (lng < -0.90) {
    return 35.715;
  }
  if (lng < -0.79) {
    // El Ancor -> Bousfer -> Les Andalouses (-0.90 to -0.79)
    return 35.715 + ((lng - (-0.90)) / 0.11) * (35.745 - 35.715);
  }
  if (lng < -0.77) {
    // Rise towards Cap Falcon (-0.79 to -0.77)
    return 35.745 + ((lng - (-0.79)) / 0.02) * (35.772 - 35.745);
  }
  if (lng < -0.72) {
    // Cap Falcon -> Ain El Turck / Bouisseville (-0.77 to -0.72)
    return 35.772 + ((lng - (-0.77)) / 0.05) * (35.745 - 35.772);
  }
  if (lng < -0.65) {
    // Mers El Kebir (-0.72 to -0.65)
    return 35.740;
  }
  if (lng < -0.58) {
    // Baie d'Oran / Front de Mer (-0.65 to -0.58) dips to 35.718 at -0.63
    if (lng <= -0.63) {
      return 35.735 + ((lng - (-0.65)) / 0.02) * (35.718 - 35.735);
    }
    return 35.718 + ((lng - (-0.63)) / 0.05) * (35.735 - 35.718);
  }
  if (lng < -0.44) {
    // Canastel -> Kristel -> Cap Carbon (-0.58 to -0.44)
    return 35.735 + ((lng - (-0.58)) / 0.14) * (35.885 - 35.735);
  }
  if (lng < -0.31) {
    // Cap Carbon -> Arzew Ville / Port (-0.44 to -0.31)
    return 35.885 + ((lng - (-0.44)) / 0.13) * (35.860 - 35.885);
  }
  if (lng < -0.22) {
    // Golfe d'Arzew South: Arzew -> Ain El Bia -> Bethioua / Tosyali (-0.31 to -0.22)
    return 35.860 + ((lng - (-0.31)) / 0.09) * (35.810 - 35.860);
  }
  if (lng < -0.10) {
    // Marsat El Hadjadj / Macta estuary (-0.22 to -0.10) dips to 35.788 at -0.16
    if (lng <= -0.16) {
      return 35.810 + ((lng - (-0.22)) / 0.06) * (35.788 - 35.810);
    }
    return 35.788 + ((lng - (-0.16)) / 0.06) * (35.820 - 35.788);
  }
  if (lng < 0.12) {
    // Ouréah -> Sablettes -> Mostaganem -> Kharouba (-0.10 to 0.12)
    return 35.820 + ((lng - (-0.10)) / 0.22) * (35.955 - 35.820);
  }
  if (lng < 0.45) {
    // Cap Ivi -> Sidi Lakhdar (0.12 to 0.45)
    return 35.955 + ((lng - 0.12) / 0.33) * (36.180 - 35.955);
  }
  // Eastern sector
  return 36.220;
}

/**
 * Checks if a given coordinate is located offshore in the Mediterranean Sea.
 */
export function isLocationInSea(point: Coordinates): {
  inSea: boolean;
  maxLandLat: number;
  excessLatitude: number;
  distanceOffshoreM: number;
  reason?: string;
} {
  if (
    !point ||
    typeof point.lat !== 'number' ||
    typeof point.lng !== 'number' ||
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lng) ||
    (point.lat === 0 && point.lng === 0)
  ) {
    return { inSea: false, maxLandLat: 0, excessLatitude: 0, distanceOffshoreM: 0 };
  }

  const maxLandLat = getCoastalMaxLandLatitude(point.lng);
  const excess = point.lat - maxLandLat;

  if (excess > 0.0001) {
    // Approx Haversine distance north of coastline: ~111,139 m per degree latitude
    const distanceOffshoreM = Math.round(excess * 111139);
    return {
      inSea: true,
      maxLandLat,
      excessLatitude: excess,
      distanceOffshoreM,
      reason: `Coordonnées situées en mer Méditerranée (environ ${distanceOffshoreM} m au nord de la côte).`,
    };
  }

  return { inSea: false, maxLandLat, excessLatitude: 0, distanceOffshoreM: 0 };
}

/**
 * Validate that a GPS coordinate is strictly on land within authorized wilayas (Oran, Mostaganem, Mascara)
 * and not located in the Mediterranean sea (marine exclusion check).
 */
export function validateTerrestrialGps(point: Coordinates): { isValid: boolean; wilaya?: string; reason?: string } {
  if (!isPointInAuthorisedZone(point)) {
    return {
      isValid: false,
      reason: "La position GPS est hors du bassin régional autorisé (Oran, Mostaganem, Mascara, Relizane, Sidi Bel Abbès, Aïn Témouchent).",
    };
  }

  const inOran = isPointInPolygon(point, WILAYA_ORAN_POLYGON);
  const inMosta = isPointInPolygon(point, WILAYA_MOSTAGANEM_POLYGON);
  const inMascara = isPointInPolygon(point, WILAYA_MASCARA_POLYGON);

  // Marine exclusion check using precise Mediterranean coastline boundary
  const sea = isLocationInSea(point);
  if (sea.inSea) {
    return {
      isValid: false,
      reason: `La position GPS indiquée se situe en mer Méditerranée (environ ${sea.distanceOffshoreM} m au nord du littoral d'Oran / Arzew / Mostaganem).`,
    };
  }

  return {
    isValid: true,
    wilaya: inOran ? 'Oran' : inMosta ? 'Mostaganem' : inMascara ? 'Mascara' : 'Bassin Étendu',
  };
}

/**
 * Checks if a coordinate falls within the declared Wilaya contour (with extended regional zone tolerance for secondary wilayas)
 */
export function isPointInWilayaContour(point: Coordinates, wilaya: string): { inside: boolean; reason?: string } {
  const terr = validateTerrestrialGps(point);
  if (!terr.isValid) {
    return { inside: false, reason: terr.reason };
  }
  const w = (wilaya || '').trim().toLowerCase();
  if (w.includes('oran')) {
    const inside = isPointInPolygon(point, WILAYA_ORAN_POLYGON);
    return inside
      ? { inside: true }
      : { inside: false, reason: "Le point est en dehors du contour de la wilaya déclarée (Oran)." };
  }
  if (w.includes('mosta')) {
    const inside = isPointInPolygon(point, WILAYA_MOSTAGANEM_POLYGON);
    return inside
      ? { inside: true }
      : { inside: false, reason: "Le point est en dehors du contour de la wilaya déclarée (Mostaganem)." };
  }
  if (w.includes('mascara')) {
    const inside = isPointInPolygon(point, WILAYA_MASCARA_POLYGON);
    return inside
      ? { inside: true }
      : { inside: false, reason: "Le point est en dehors du contour de la wilaya déclarée (Mascara)." };
  }
  return { inside: true };
}

/**
 * Haversine formula: Great-circle distance between two GPS coordinates (in meters)
 */
export function calculateHaversineDistanceM(p1: Coordinates, p2: Coordinates): number {
  const R = 6371000; // Radius of Earth in meters
  const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
  const dLng = ((p2.lng - p1.lng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((p1.lat * Math.PI) / 180) *
      Math.cos((p2.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export interface AdaptLocationResult {
  coords: Coordinates;
  wasInSea: boolean;
  distanceShiftedM: number;
  method: 'projection_littoral' | 'centre_commune' | 'aucun';
  reason: string;
}

/**
 * Adapts coordinates situated in the Mediterranean sea so they are safely projected
 * onto dry land (terra firma), compensating for smartphone GPS precision drift or inaccurate capture.
 */
export function adaptLocationToLand(
  point: Coordinates,
  communeHint?: string
): AdaptLocationResult {
  if (
    !point ||
    typeof point.lat !== 'number' ||
    typeof point.lng !== 'number' ||
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lng) ||
    (point.lat === 0 && point.lng === 0)
  ) {
    return {
      coords: point,
      wasInSea: false,
      distanceShiftedM: 0,
      method: 'aucun',
      reason: 'Coordonnées nulles ou non renseignées.',
    };
  }

  const seaCheck = isLocationInSea(point);
  if (!seaCheck.inSea) {
    return {
      coords: point,
      wasInSea: false,
      distanceShiftedM: 0,
      method: 'aucun',
      reason: 'Déjà située sur la terre ferme.',
    };
  }

  // Safe setback distance inland from the coastal line: ~110 meters (approx 0.0010 deg lat)
  const safeLandLat = Number((seaCheck.maxLandLat - 0.0010).toFixed(6));

  // If the offshore drift is moderate (< 3,500m), project straight south onto the terrestrial coastal street corridor
  if (seaCheck.distanceOffshoreM < 3500) {
    const adaptedCoords: Coordinates = {
      lat: safeLandLat,
      lng: Number(point.lng.toFixed(6)),
    };
    const shiftM = calculateHaversineDistanceM(point, adaptedCoords);
    return {
      coords: adaptedCoords,
      wasInSea: true,
      distanceShiftedM: shiftM,
      method: 'projection_littoral',
      reason: `Dérive GPS maritime de ${Math.round(seaCheck.distanceOffshoreM)} m corrigée : position recalée sur le littoral terrestre (lat: ${adaptedCoords.lat}, lng: ${adaptedCoords.lng}).`,
    };
  }

  // If the point is deeply offshore (> 3,500m), attempt to use employee's commune or find closest terrestrial commune
  let targetCommune = communeHint
    ? COMMUNES_REF.find(
        (c) =>
          c.nom.toLowerCase().includes(communeHint.trim().toLowerCase()) ||
          communeHint.trim().toLowerCase().includes(c.nom.toLowerCase())
      )
    : undefined;

  if (!targetCommune) {
    // Find closest commune to the projected coastal point
    let minD = Infinity;
    for (const c of COMMUNES_REF) {
      const d = calculateHaversineDistanceM({ lat: safeLandLat, lng: point.lng }, c.center);
      if (d < minD) {
        minD = d;
        targetCommune = c;
      }
    }
  }

  if (targetCommune) {
    const adaptedCoords: Coordinates = {
      lat: Number(targetCommune.center.lat.toFixed(6)),
      lng: Number(targetCommune.center.lng.toFixed(6)),
    };
    const shiftM = calculateHaversineDistanceM(point, adaptedCoords);
    return {
      coords: adaptedCoords,
      wasInSea: true,
      distanceShiftedM: shiftM,
      method: 'centre_commune',
      reason: `Position située en haute mer (${Math.round(seaCheck.distanceOffshoreM / 1000)} km au large). Recalée sur la commune terrestre de ${targetCommune.nom}.`,
    };
  }

  // Fallback to coastal projection
  const fallbackCoords: Coordinates = {
    lat: safeLandLat,
    lng: Number(point.lng.toFixed(6)),
  };
  const shiftM = calculateHaversineDistanceM(point, fallbackCoords);
  return {
    coords: fallbackCoords,
    wasInSea: true,
    distanceShiftedM: shiftM,
    method: 'projection_littoral',
    reason: `Recalage littoral terrestre effectué (${Math.round(shiftM)} m).`,
  };
}

/**
 * Road distance estimation in km using detour factor (EF-50, 6.1)
 */
export function estimateRoadDistanceKm(
  p1: Coordinates,
  p2: Coordinates,
  detourCoeff = 1.30
): number {
  const birdEyeM = calculateHaversineDistanceM(p1, p2);
  const roadM = birdEyeM * detourCoeff;
  return Number((roadM / 1000).toFixed(1));
}

/**
 * Road duration in minutes based on distance and average speed (default 45 km/h)
 */
export function estimateRoadDurationMin(
  distanceKm: number,
  avgSpeedKmH = 45
): number {
  const durationHours = distanceKm / avgSpeedKmH;
  return Math.max(1, Math.round(durationHours * 60));
}

/**
 * Reverse geo-location: Find nearest commune and auto-populate Daïra, Wilaya, and Région (EF-98, EF-107)
 */
export function autoDetermineLocation(coords: Coordinates): {
  commune: string;
  daira: string;
  wilaya: string;
  region: string;
  distanceM: number;
} {
  const effectiveCoords = isLocationInSea(coords).inSea
    ? adaptLocationToLand(coords).coords
    : coords;
  let bestMatch = COMMUNES_REF[0];
  let minDistance = Infinity;

  for (const c of COMMUNES_REF) {
    const dist = calculateHaversineDistanceM(effectiveCoords, c.center);
    if (dist < minDistance) {
      minDistance = dist;
      bestMatch = c;
    }
  }

  return {
    commune: bestMatch.nom,
    daira: bestMatch.daira,
    wilaya: bestMatch.wilaya,
    region: bestMatch.region,
    distanceM: minDistance,
  };
}

/**
 * Robust parser for GPS coordinates from various user formats (EF-04)
 * Supports:
 * - "35.8055, -0.2520"
 * - "35°48'19.8\"N 0°15'07.2\"W"
 * - "https://maps.google.com/?q=35.8055,-0.2520" or "https://goo.gl/maps/..."
 */
export function parseCoordinates(input: string): Coordinates | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();

  // 1. OpenStreetMap URL hash format: #map=16/35.8055/-0.2520
  const osmHashMatch = trimmed.match(/#map=\d+\/(-?\d+\.\d+)\/(-?\d+\.\d+)/);
  if (osmHashMatch) {
    const lat = parseFloat(osmHashMatch[1]);
    const lng = parseFloat(osmHashMatch[2]);
    if (isValidLat(lat) && isValidLng(lng)) return { lat, lng };
  }

  // 2. OpenStreetMap query params: mlat=35.8055&mlon=-0.2520 or lat=...&lon=...
  const osmQueryMatch = trimmed.match(/m?lat=(-?\d+\.\d+)[^-\d]+m?(?:lon|lng)=(-?\d+\.\d+)/i);
  if (osmQueryMatch) {
    const lat = parseFloat(osmQueryMatch[1]);
    const lng = parseFloat(osmQueryMatch[2]);
    if (isValidLat(lat) && isValidLng(lng)) return { lat, lng };
  }

  // 3. Google Maps URL regex (@lat,lng, ?q=lat,lng, ll=lat,lng, !3dlat!4dlng)
  const gmaps3d4d = trimmed.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (gmaps3d4d) {
    const lat = parseFloat(gmaps3d4d[1]);
    const lng = parseFloat(gmaps3d4d[2]);
    if (isValidLat(lat) && isValidLng(lng)) return { lat, lng };
  }

  const urlMatch = trimmed.match(/(?:@|[?&](?:q|ll|center)=)\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/i);
  if (urlMatch) {
    const lat = parseFloat(urlMatch[1]);
    const lng = parseFloat(urlMatch[2]);
    if (isValidLat(lat) && isValidLng(lng)) return { lat, lng };
  }

  // Fallback generic two-decimal-numbers in URL
  const genericPair = trimmed.match(/(-?\d{2}\.\d{3,})\s*[,;/\s]\s*(-?\d{1,2}\.\d{3,})/);
  if (genericPair && trimmed.startsWith('http')) {
    const lat = parseFloat(genericPair[1]);
    const lng = parseFloat(genericPair[2]);
    if (isValidLat(lat) && isValidLng(lng)) return { lat, lng };
  }

  // 4. Standard decimal format: "35.8055, -0.2520", "35.8055 ; -0.2520", "35,8055 ; -0,2520", "35.8055 -0.2520"
  let normalizedDecimal = trimmed;
  const commaCount = (trimmed.match(/,/g) || []).length;
  if (trimmed.includes(';') || commaCount >= 2 || /\d,\d+\s+-?\d/.test(trimmed)) {
    normalizedDecimal = trimmed.replace(/(\d),(\d)/g, '$1.$2');
  }
  const decimalMatch = normalizedDecimal.match(/^(?:lat\s*[:=]?\s*)?(-?\d{1,2}(?:\.\d+)?)\s*[,;/\s]+\s*(?:(?:lng|lon)\s*[:=]?\s*)?(-?\d{1,3}(?:\.\d+)?)$/i);
  if (decimalMatch) {
    const lat = parseFloat(decimalMatch[1]);
    const lng = parseFloat(decimalMatch[2]);
    if (isValidLat(lat) && isValidLng(lng)) return { lat, lng };
  }

  // 5. DMS format: 35°48'19.8"N 0°15'07.2"W
  const dmsMatch = trimmed.match(
    /(\d+)[°\s]+(\d+)['\s]+([\d.]+)?["\s]*([NSns])[,\s;]+(\d+)[°\s]+(\d+)['\s]+([\d.]+)?["\s]*([EWew])/
  );
  if (dmsMatch) {
    let lat = parseInt(dmsMatch[1], 10) + parseInt(dmsMatch[2], 10) / 60 + (parseFloat(dmsMatch[3] || '0') / 3600);
    if (dmsMatch[4].toUpperCase() === 'S') lat = -lat;

    let lng = parseInt(dmsMatch[5], 10) + parseInt(dmsMatch[6], 10) / 60 + (parseFloat(dmsMatch[7] || '0') / 3600);
    if (dmsMatch[8].toUpperCase() === 'W') lng = -lng;

    if (isValidLat(lat) && isValidLng(lng)) return { lat, lng };
  }

  return null;
}

function isValidLat(lat: number): boolean {
  return !isNaN(lat) && lat >= 34.0 && lat <= 37.5; // Region bounds around Western Algeria
}

function isValidLng(lng: number): boolean {
  return !isNaN(lng) && lng >= -1.5 && lng <= 1.5;
}

/**
 * Generate Google Maps navigation link (EF-07, EF-57)
 * Splits routes into multiple links if more than 10 waypoints
 */
export function generateGoogleMapsLinks(
  waypoints: Coordinates[],
  destination: Coordinates = SITE_TOSYALI.coordonnees
): string[] {
  if (waypoints.length === 0) {
    return [`https://www.google.com/maps/dir/?api=1&destination=${destination.lat},${destination.lng}`];
  }

  const MAX_WAYPOINTS = 9; // Google Maps URL limit for intermediate waypoints
  const chunks: Coordinates[][] = [];
  
  for (let i = 0; i < waypoints.length; i += MAX_WAYPOINTS) {
    chunks.push(waypoints.slice(i, i + MAX_WAYPOINTS));
  }

  return chunks.map((chunk, idx) => {
    const origin = `${chunk[0].lat},${chunk[0].lng}`;
    const dest = idx === chunks.length - 1 ? `${destination.lat},${destination.lng}` : `${chunk[chunk.length - 1].lat},${chunk[chunk.length - 1].lng}`;
    const intermediates = chunk.slice(1, idx === chunks.length - 1 ? undefined : -1)
      .map(p => `${p.lat},${p.lng}`)
      .join('|');

    return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${dest}${intermediates ? `&waypoints=${encodeURIComponent(intermediates)}` : ''}&travelmode=driving`;
  });
}

/**
 * Neighborhood and commune aliases for smart address parsing in Oran, Mostaganem, Mascara
 */
export const LOCALITY_ALIASES: Record<string, string> = {
  // Oran Ville Quarters
  'maraval': 'Oran Ville',
  'akid lotfi': 'Bir El Djir',
  'akid': 'Bir El Djir',
  'canastel': 'Bir El Djir',
  'belgaid': 'Bir El Djir',
  'ustomb': 'Bir El Djir',
  'gambetta': 'Oran Ville',
  'castors': 'Oran Ville',
  'seddikia': 'Oran Ville',
  'saint hubert': 'Oran Ville',
  'saint-hubert': 'Oran Ville',
  'cité djamel': 'Oran Ville',
  'medioni': 'Oran Ville',
  'plateau': 'Oran Ville',
  'eckmuhl': 'Oran Ville',
  'sidi el houari': 'Oran Ville',
  'miramar': 'Oran Ville',
  'front de mer': 'Oran Ville',
  'victor hugo': 'Oran Ville',
  'petit lac': 'Oran Ville',
  'hai khemisti': 'Bir El Djir',
  'khemisti': 'Bir El Djir',
  'yporanga': 'Oran Ville',
  'les amandiers': 'Oran Ville',
  'sananes': 'Oran Ville',

  // Arzew / Bethioua area
  'cap carbon': 'Arzew',
  'fontaine des gazelles': 'Arzew',
  'zone industrielle': 'Bethioua',
  'port arzew': 'Arzew',
  'gaston': 'Arzew',
  'portes bethioua': 'Bethioua',
  'tosyali': 'Bethioua',
  'sonatrach': 'Bethioua',
  'chehairia': 'Ain El Bia',
  'chhairia': 'Ain El Bia',
  'sidi benyebka': 'Sidi Ben Yebka',
  'sidi ben yebka': 'Sidi Ben Yebka',
  'ben yebka': 'Sidi Ben Yebka',
  'benyebka': 'Sidi Ben Yebka',
  'hassi mefsoukh': 'Hassi Mefsoukh',
  'mefsoukh': 'Hassi Mefsoukh',
  'kristel': 'Gdiel',
  'ayayda': 'Marsat El Hadjadj',
  'el granine': 'Bethioua',
  'ezzaouia': 'Bethioua',
  'boufatis': 'Boufatis',
  'tafraoui': 'Tafraoui',
  'boutlelis': 'Boutlelis',
  'misserghin': 'Misserghin',
  'ain el turck': 'Ain El Turck',
  'bousfer': 'Bousfer',
  'mers el kebir': 'Mers El Kebir',
  'el ancor': 'El Ancor',
  'ain beydah': 'Es Senia',
  'ain el beida': 'Es Senia',
  'dar el baida': 'Oran Ville',
  'medina jdida': 'Oran Ville',
  'medin el jadida': 'Oran Ville',

  // Mostaganem Quarters & Towns
  'salamandre': 'Mostaganem Ville',
  'kharouba': 'Mostaganem Ville',
  'tigdit': 'Mostaganem Ville',
  'matemore mostaganem': 'Mostaganem Ville',
  'beymout': 'Mostaganem Ville',
  'saint jules': 'Mostaganem Ville',
  'ouréah': 'Mazagran',
  'oureach': 'Mazagran',
  'les sablettes': 'Mazagran',
  'louza': 'Stidia',
  'hadjadj': 'Hadjadj',
  'sidi lakhdar': 'Sidi Lakhdar',
  'benabdelmalek': 'Benabdelmalek Ramdane',
  'ramdane': 'Benabdelmalek Ramdane',
  'sidi ali': 'Sidi Ali',
  'ouled boughalem': 'Ouled Boughalem',
  'achaacha': 'Achaacha',
  'sour': 'Sour',
  'oued el kheir': 'Oued El Kheir',
  'touahria': 'Touahria',
  'hchem': 'Sayada',

  // Mascara area & towns
  'bab ali': 'Mascara Ville',
  'sidi saïd': 'Mascara Ville',
  'faubourg': 'Mascara Ville',
  'alaimia': 'Alaimia',
  'el gaada': 'El Gaada',
  'ras el ain': 'Ras El Ain Amirouche',
  'chorfa': 'Chorfa',
  'el ghomri': 'El Ghomri',
  'ferraguig': 'Ferraguig',
  'sedjerara': 'Sedjerara',
  'bou hanifia': 'Bou Hanifia',
  'bouhanifia': 'Bou Hanifia',
  'el guettana': 'El Guettana',
  'ain fares': 'Ain Fares',
  'mamounia': 'Mamounia',
  'tizi': 'Tizi',
  'el keurt': 'El Keurt',
  'froha': 'Froha',
  'ghriss': 'Ghriss',

  // Relizane limitrophe
  'yellel': 'Yellel',
  'relizane': 'Relizane Ville',
  'oued rhiou': 'Oued Rhiou',
  'mazouna': 'Mazouna',

  // Sidi Bel Abbès limitrophe
  'sidi bel abbes': 'Sidi Bel Abbès Ville',
  'sidi bel abbès': 'Sidi Bel Abbès Ville',
  'sfisef': 'Sfisef',
  'mostefa ben brahim': 'Mostefa Ben Brahim',
  'ain el berd': 'Ain El Berd',

  // Ain Témouchent limitrophe
  'ain temouchent': 'Ain Témouchent Ville',
  'aïn témouchent': 'Ain Témouchent Ville',
  'el malah': 'El Malah',
  'hammam bou hadjar': 'Hammam Bou Hadjar',
};


/**
 * Deterministic pseudo-random geographic scatter based on employee badge or ID
 * Prevents multiple employees from the same commune stacking on an identical pixel on the map.
 */
export function getDeterministicOffset(
  seed: string,
  radiusMeters: number
): { dLat: number; dLng: number } {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  const angle = (Math.abs(hash) % 360) * (Math.PI / 180);
  const minRadius = Math.min(30, radiusMeters * 0.3);
  const variableRadius = minRadius + (Math.abs(hash >> 3) % Math.max(20, radiusMeters - minRadius));

  // 1 deg latitude ≈ 111,000 meters; 1 deg longitude at 35.8° N ≈ 90,000 meters
  const dLat = (variableRadius * Math.cos(angle)) / 111000;
  const dLng = (variableRadius * Math.sin(angle)) / 90000;

  return { dLat, dLng };
}

export interface EmployeeCompletenessResult {
  isComplete: boolean;
  missingAddress: boolean;
  missingGps: boolean;
  missingPhone: boolean;
  missingCommune: boolean;
  missingFieldsCount: number;
  reasons: string[];
}

/**
 * Identifies employees with missing or placeholder data to complete (EF-23, §7.3)
 */
export function checkEmployeeDataCompleteness(
  emp: Partial<Employee>
): EmployeeCompletenessResult {
  const reasons: string[] = [];
  const address = (emp.adresse || '').trim().toLowerCase();

  // Placeholder addresses detection
  const placeholderPatterns = [
    '',
    'oran',
    'oran ville',
    'inconnue',
    'inconnu',
    'non renseigne',
    'non renseigné',
    'n/a',
    'na',
    '-',
    '.',
    'à compléter',
    'a completer',
    'adresse',
    'bethioua',
    'mostaganem',
    'mascara',
  ];

  const isGenericOrEmpty =
    address.length < 5 ||
    placeholderPatterns.includes(address) ||
    address === (emp.commune || '').trim().toLowerCase();

  const missingAddress = isGenericOrEmpty;
  if (missingAddress) {
    reasons.push('Adresse précise manquante ou générique');
  }

  // GPS completeness
  const hasValidGps =
    !!emp.gps &&
    typeof emp.gps.lat === 'number' &&
    typeof emp.gps.lng === 'number' &&
    !isNaN(emp.gps.lat) &&
    !isNaN(emp.gps.lng) &&
    (emp.gps.lat !== 0 || emp.gps.lng !== 0) &&
    emp.gps.lat >= 34.0 &&
    emp.gps.lat <= 37.5 &&
    emp.gps.lng >= -1.5 &&
    emp.gps.lng <= 1.5;

  const missingGps = !hasValidGps;
  if (missingGps) {
    reasons.push('Coordonnées GPS non renseignées');
  }

  // Telephone check - now optional (no alerts if empty)
  const missingPhone = false;

  // Commune check
  const commune = (emp.commune || '').trim();
  const missingCommune = commune.length < 2;
  if (missingCommune) {
    reasons.push('Commune de rattachement non spécifiée');
  }

  const missingFieldsCount =
    (missingAddress ? 1 : 0) +
    (missingGps ? 1 : 0) +
    (missingCommune ? 1 : 0);

  return {
    isComplete: missingFieldsCount === 0,
    missingAddress,
    missingGps,
    missingPhone,
    missingCommune,
    missingFieldsCount,
    reasons,
  };
}

export interface GeocodeResult {
  coords: Coordinates;
  precisionM: number;
  source: 'coordonnees_texte' | 'adresse' | 'commune' | 'daira' | 'wilaya';
  matchedLocation: string;
  commune: string;
  daira: string;
  wilaya: string;
  region: string;
}

/**
 * Geocodes an employee without GPS:
 * 1. Checks address text for raw coordinates (decimal, DMS, Google Maps URL)
 * 2. Parses address text for known neighborhoods/communes
 * 3. Inverse geocodes from commune, then daïra, then wilaya using Western Algerian reference centroids
 * 4. Applies a deterministic pseudo-random micro-offset to prevent overlapping points.
 */
export function geocodeEmployee(emp: Employee): GeocodeResult | null {
  const seed = emp.badge || emp.id || `${emp.nom}-${Date.now()}`;
  const rawAddress = (emp.adresse || '').trim();

  // 1. Raw coordinates embedded inside address string
  const parsedCoords = parseCoordinates(rawAddress);
  if (parsedCoords) {
    const loc = autoDetermineLocation(parsedCoords);
    return {
      coords: parsedCoords,
      precisionM: 10,
      source: 'coordonnees_texte',
      matchedLocation: 'Coordonnées GPS directes détectées dans l adresse',
      commune: loc.commune,
      daira: loc.daira,
      wilaya: loc.wilaya,
      region: loc.region,
    };
  }

  const normalizedAddress = rawAddress.toLowerCase();

  // 2. Search address string for neighborhood aliases
  for (const [alias, targetCommuneName] of Object.entries(LOCALITY_ALIASES)) {
    if (normalizedAddress.includes(alias)) {
      const communeRef = COMMUNES_REF.find((c) => c.nom.toLowerCase() === targetCommuneName.toLowerCase());
      if (communeRef) {
        const offset = getDeterministicOffset(seed, 200); // 200m radius
        return {
          coords: {
            lat: Number((communeRef.center.lat + offset.dLat).toFixed(6)),
            lng: Number((communeRef.center.lng + offset.dLng).toFixed(6)),
          },
          precisionM: 200,
          source: 'adresse',
          matchedLocation: `Quartier/Lieu-dit "${alias}" (${communeRef.nom})`,
          commune: communeRef.nom,
          daira: communeRef.daira,
          wilaya: communeRef.wilaya,
          region: communeRef.region,
        };
      }
    }
  }

  // 3. Search address string for known commune names in COMMUNES_REF
  for (const c of COMMUNES_REF) {
    const cleanCommune = c.nom.toLowerCase().replace(' ville', '');
    if (normalizedAddress.includes(cleanCommune)) {
      const offset = getDeterministicOffset(seed, 250);
      return {
        coords: {
          lat: Number((c.center.lat + offset.dLat).toFixed(6)),
          lng: Number((c.center.lng + offset.dLng).toFixed(6)),
        },
        precisionM: 250,
        source: 'adresse',
        matchedLocation: `Commune mentionnée dans l adresse: ${c.nom}`,
        commune: c.nom,
        daira: c.daira,
        wilaya: c.wilaya,
        region: c.region,
      };
    }
  }

  // 4. Inverse geocode from emp.commune
  if (emp.commune) {
    const cleanEmpCommune = emp.commune.trim().toLowerCase().replace(' ville', '');
    const foundCommune = COMMUNES_REF.find(
      (c) =>
        c.nom.toLowerCase().replace(' ville', '') === cleanEmpCommune ||
        c.nom.toLowerCase().includes(cleanEmpCommune) ||
        cleanEmpCommune.includes(c.nom.toLowerCase().replace(' ville', ''))
    );
    if (foundCommune) {
      const offset = getDeterministicOffset(seed, 350);
      return {
        coords: {
          lat: Number((foundCommune.center.lat + offset.dLat).toFixed(6)),
          lng: Number((foundCommune.center.lng + offset.dLng).toFixed(6)),
        },
        precisionM: 350,
        source: 'commune',
        matchedLocation: `Commune de rattachement: ${foundCommune.nom}`,
        commune: foundCommune.nom,
        daira: foundCommune.daira,
        wilaya: foundCommune.wilaya,
        region: foundCommune.region,
      };
    }
  }

  // 5. Inverse geocode from emp.daira
  if (emp.daira) {
    const cleanEmpDaira = emp.daira.trim().toLowerCase();
    const foundDaira = COMMUNES_REF.find((c) => c.daira.toLowerCase().includes(cleanEmpDaira));
    if (foundDaira) {
      const offset = getDeterministicOffset(seed, 500);
      return {
        coords: {
          lat: Number((foundDaira.center.lat + offset.dLat).toFixed(6)),
          lng: Number((foundDaira.center.lng + offset.dLng).toFixed(6)),
        },
        precisionM: 500,
        source: 'daira',
        matchedLocation: `Chef-lieu de Daïra: ${foundDaira.daira}`,
        commune: foundDaira.nom,
        daira: foundDaira.daira,
        wilaya: foundDaira.wilaya,
        region: foundDaira.region,
      };
    }
  }

  // 6. Inverse geocode from emp.wilaya
  if (emp.wilaya) {
    const cleanWilaya = emp.wilaya.trim().toLowerCase();
    let defaultCommuneName = 'Bethioua';
    if (cleanWilaya.includes('oran')) defaultCommuneName = 'Oran Ville';
    else if (cleanWilaya.includes('mostaganem')) defaultCommuneName = 'Mostaganem Ville';
    else if (cleanWilaya.includes('mascara')) defaultCommuneName = 'Mascara Ville';

    const foundWilaya = COMMUNES_REF.find((c) => c.nom.toLowerCase() === defaultCommuneName.toLowerCase()) || COMMUNES_REF[0];
    const offset = getDeterministicOffset(seed, 800);
    return {
      coords: {
        lat: Number((foundWilaya.center.lat + offset.dLat).toFixed(6)),
        lng: Number((foundWilaya.center.lng + offset.dLng).toFixed(6)),
      },
      precisionM: 800,
      source: 'wilaya',
      matchedLocation: `Wilaya de référence: ${foundWilaya.wilaya}`,
      commune: foundWilaya.nom,
      daira: foundWilaya.daira,
      wilaya: foundWilaya.wilaya,
      region: foundWilaya.region,
    };
  }

  return null;
}

/**
 * Batch geocoding for all employees currently missing GPS coordinates
 */
export function batchGeocodeEmployees(employees: Employee[]): {
  updatedEmployees: Employee[];
  geocodedCount: number;
  alreadyHadGpsCount: number;
  failedCount: number;
  bySourceCount: {
    adresse: number;
    commune: number;
    daira: number;
    wilaya: number;
  };
  details: string[];
} {
  let geocodedCount = 0;
  let alreadyHadGpsCount = 0;
  let failedCount = 0;
  const bySourceCount = {
    adresse: 0,
    commune: 0,
    daira: 0,
    wilaya: 0,
  };
  const details: string[] = [];

  const updatedEmployees = employees.map((emp) => {
    // If employee already has valid GPS coordinates, preserve them
    if (
      emp.hasGps &&
      emp.gps &&
      typeof emp.gps.lat === 'number' &&
      typeof emp.gps.lng === 'number' &&
      (emp.gps.lat !== 0 || emp.gps.lng !== 0)
    ) {
      alreadyHadGpsCount++;
      return emp;
    }

    const geoResult = geocodeEmployee(emp);
    if (geoResult) {
      geocodedCount++;
      if (geoResult.source === 'coordonnees_texte' || geoResult.source === 'adresse') {
        bySourceCount.adresse++;
      } else if (geoResult.source === 'commune') {
        bySourceCount.commune++;
      } else if (geoResult.source === 'daira') {
        bySourceCount.daira++;
      } else if (geoResult.source === 'wilaya') {
        bySourceCount.wilaya++;
      }

      details.push(
        `${emp.badge} (${emp.nom}) -> ${geoResult.coords.lat}, ${geoResult.coords.lng} (via ${geoResult.matchedLocation})`
      );

      const mappedSource =
        geoResult.source === 'commune'
          ? 'defaut_commune'
          : geoResult.source === 'daira'
          ? 'defaut_daira'
          : geoResult.source === 'wilaya'
          ? 'defaut_wilaya'
          : geoResult.source === 'adresse'
          ? 'geocodage_adresse'
          : 'import';

      return {
        ...emp,
        gps: geoResult.coords,
        hasGps: true,
        gpsPrecision: geoResult.precisionM,
        gpsSource: mappedSource,
        sourceLocalisation: 'GeoCode' as const,
        gpsNiveau: mappedSource.startsWith('defaut_') ? mappedSource : 'approximatif',
        gpsRevalidationRequise: true,
        gpsDate: new Date().toISOString().split('T')[0],
        commune: emp.commune || geoResult.commune,
        daira: emp.daira || geoResult.daira,
        wilaya: emp.wilaya || geoResult.wilaya,
        region: emp.region || geoResult.region,
      };
    } else {
      failedCount++;
      return emp;
    }
  });

  return {
    updatedEmployees,
    geocodedCount,
    alreadyHadGpsCount,
    failedCount,
    bySourceCount,
    details,
  };
}

function normalizeGeoLabel(value?: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isPlaceholderGeoLabel(value?: string): boolean {
  const n = normalizeGeoLabel(value);
  return (
    !n ||
    n === 'inconnu' ||
    n === 'inconnue' ||
    n === 'na' ||
    n === 'n a' ||
    n === 'null' ||
    n === 'non renseigne' ||
    n === 'non renseignee'
  );
}

/**
 * Verifies employee's commune, daira, wilaya, and region against its GPS coordinates via inverse geocoding
 * (or against COMMUNES_REF when GPS is missing).
 */
export function verifyAndCorrectEmployeeLocation(emp: Employee): {
  corrected: boolean;
  commune: string;
  daira: string;
  wilaya: string;
  region: string;
  changedFields: ('commune' | 'daira' | 'wilaya' | 'region')[];
} {
  const hasUsableGps = Boolean(
    emp.gps &&
      typeof emp.gps.lat === 'number' &&
      typeof emp.gps.lng === 'number' &&
      !isNaN(emp.gps.lat) &&
      !isNaN(emp.gps.lng) &&
      (emp.gps.lat !== 0 || emp.gps.lng !== 0) &&
      emp.gps.lat >= 33.0 &&
      emp.gps.lat <= 38.0 &&
      emp.gps.lng >= -3.0 &&
      emp.gps.lng <= 3.0
  );

  let target: { commune: string; daira: string; wilaya: string; region: string } | null = null;

  if (hasUsableGps && emp.gps) {
    const determined = autoDetermineLocation(emp.gps);
    target = {
      commune: determined.commune,
      daira: determined.daira,
      wilaya: determined.wilaya,
      region: determined.region,
    };
  } else if (emp.commune && !isPlaceholderGeoLabel(emp.commune)) {
    const normCommune = normalizeGeoLabel(emp.commune).replace(/\bville\b/g, '').trim();
    const matched = COMMUNES_REF.find(
      (c) => normalizeGeoLabel(c.nom).replace(/\bville\b/g, '').trim() === normCommune
    );
    if (matched) {
      target = {
        commune: matched.nom,
        daira: matched.daira,
        wilaya: matched.wilaya,
        region: matched.region,
      };
    }
  }

  if (!target) {
    return {
      corrected: false,
      commune: emp.commune,
      daira: emp.daira,
      wilaya: emp.wilaya,
      region: emp.region,
      changedFields: [],
    };
  }

  const changedFields: ('commune' | 'daira' | 'wilaya' | 'region')[] = [];

  const curCommune = normalizeGeoLabel(emp.commune);
  const tgtCommune = normalizeGeoLabel(target.commune);
  if (isPlaceholderGeoLabel(emp.commune) || curCommune === 'oran' || curCommune !== tgtCommune) {
    changedFields.push('commune');
  }

  const curDaira = normalizeGeoLabel(emp.daira);
  const tgtDaira = normalizeGeoLabel(target.daira);
  if (isPlaceholderGeoLabel(emp.daira) || curDaira !== tgtDaira) {
    changedFields.push('daira');
  }

  const curWilaya = normalizeGeoLabel(emp.wilaya);
  const tgtWilaya = normalizeGeoLabel(target.wilaya);
  if (isPlaceholderGeoLabel(emp.wilaya) || curWilaya !== tgtWilaya) {
    changedFields.push('wilaya');
  }

  const curRegion = normalizeGeoLabel(emp.region);
  const tgtRegion = normalizeGeoLabel(target.region);
  if (isPlaceholderGeoLabel(emp.region) || curRegion !== tgtRegion) {
    changedFields.push('region');
  }

  if (changedFields.length > 0) {
    return {
      corrected: true,
      commune: target.commune,
      daira: target.daira,
      wilaya: target.wilaya,
      region: target.region,
      changedFields,
    };
  }

  return {
    corrected: false,
    commune: emp.commune,
    daira: emp.daira,
    wilaya: emp.wilaya,
    region: emp.region,
    changedFields: [],
  };
}

/**
 * Batch verification and correction of all employee locations based on GPS inverse geocoding
 */
export function batchVerifyAndCorrectLocations(employees: Employee[]): {
  updatedEmployees: Employee[];
  correctedEmployees: Employee[];
  correctedCount: number;
  byFieldCount: {
    commune: number;
    daira: number;
    wilaya: number;
    region: number;
  };
  details: string[];
} {
  let correctedCount = 0;
  const correctedEmployees: Employee[] = [];
  const byFieldCount = { commune: 0, daira: 0, wilaya: 0, region: 0 };
  const details: string[] = [];

  const updatedEmployees = employees.map((emp) => {
    const res = verifyAndCorrectEmployeeLocation(emp);
    if (res.corrected) {
      correctedCount++;
      for (const f of res.changedFields) {
        byFieldCount[f]++;
      }
      const beforeStr = `${emp.commune || '—'} / ${emp.daira || '—'} / ${emp.wilaya || '—'}`;
      const afterStr = `${res.commune} / ${res.daira} / ${res.wilaya}`;
      details.push(`${emp.badge} (${emp.nom}) : ${beforeStr} → ${afterStr}`);
      const nextEmp: Employee = {
        ...emp,
        commune: res.commune,
        daira: res.daira,
        wilaya: res.wilaya,
        region: res.region,
      };
      correctedEmployees.push(nextEmp);
      return nextEmp;
    }
    return emp;
  });

  return { updatedEmployees, correctedEmployees, correctedCount, byFieldCount, details };
}

export interface EmployeeAnomalyResult {
  hasAnomalies: boolean;
  missingAddress: boolean;
  missingGps: boolean;
  gpsOutOfZone: boolean;
  communeMismatch: boolean;
  reasons: string[];
}

/**
 * Checks employee address and GPS coordinates for compliance anomalies
 */
export function checkEmployeeAnomalies(emp: Employee): EmployeeAnomalyResult {
  const reasons: string[] = [];
  const comp = checkEmployeeDataCompleteness(emp);

  const missingAddress = comp.missingAddress;
  if (missingAddress) {
    reasons.push('Adresse précise manquante ou générique');
  }

  const missingGps = comp.missingGps;
  if (missingGps) {
    reasons.push('Coordonnées GPS non renseignées');
  }

  let gpsOutOfZone = false;
  if (emp.hasGps && emp.gps) {
    if (!isPointInAuthorisedZone(emp.gps)) {
      gpsOutOfZone = true;
      reasons.push('Coordonnées GPS hors de la zone autorisée (Bassin Tosyali)');
    }
  }

  let communeMismatch = false;
  if (emp.hasGps && emp.gps && emp.commune) {
    const determined = autoDetermineLocation(emp.gps);
    if (determined.commune.toLowerCase() !== emp.commune.trim().toLowerCase()) {
      communeMismatch = true;
      reasons.push(`Incohérence commune: saisie "${emp.commune}" vs GPS "${determined.commune}"`);
    }
  }

  const hasAnomalies = missingAddress || missingGps || gpsOutOfZone || communeMismatch;

  return {
    hasAnomalies,
    missingAddress,
    missingGps,
    gpsOutOfZone,
    communeMismatch,
    reasons,
  };
}

/**
 * Removes redundant/superfluous information from employee address strings
 * (e.g., repeated commune, wilaya, or coordinates) leaving only clean street/local info.
 */
export function cleanAddressString(rawAdresse?: string, commune?: string, wilaya?: string): string {
  if (!rawAdresse) return 'Rue principale';
  let cleaned = rawAdresse.trim();

  // Explicitly remove "Bethioua (Oran)", "(Oran)", "(Mostaganem)", etc.
  cleaned = cleaned.replace(/bethioua\s*\([^)]+\)/gi, '').trim();
  cleaned = cleaned.replace(/\([^)]*(oran|mostaganem|mascara|bethioua)[^)]*\)/gi, '').trim();

  // Remove coordinates if embedded in address
  cleaned = cleaned.replace(/\d+\.\d+\s*,\s*-?\d+\.\d+/g, '').trim();

  // Remove repeated wilaya / commune strings
  const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (commune && cleaned.toLowerCase().includes(commune.toLowerCase())) {
    cleaned = cleaned.replace(new RegExp(`,?\\s*${escapeRegExp(commune)}`, 'gi'), '').trim();
  }
  if (wilaya && cleaned.toLowerCase().includes(wilaya.toLowerCase())) {
    cleaned = cleaned.replace(new RegExp(`,?\\s*\\(?${escapeRegExp(wilaya)}\\)?`, 'gi'), '').trim();
  }

  // Remove redundant wilaya names at the end
  const wilayasToClean = ['oran', 'mostaganem', 'mascara', 'relizane', 'sidi bel abbès', 'aïn témouchent', 'ain temouchent', 'bethioua'];
  for (const w of wilayasToClean) {
    if (cleaned.toLowerCase().endsWith(w) || cleaned.toLowerCase().endsWith(w + ',')) {
      cleaned = cleaned.replace(new RegExp(`[,\\s]*${w}$`, 'gi'), '').trim();
    }
  }

  // Remove trailing commas, dashes, parentheses
  cleaned = cleaned.replace(/^[,-\s()]+|[,-\s()]+$/g, '').trim();

  if (!cleaned || cleaned.toLowerCase() === 'inconnu' || cleaned.toLowerCase() === 'adresse non géocodée') {
    return commune && commune.toLowerCase() !== 'bethioua' ? `Quartier ${commune}` : 'Rue principale';
  }
  return cleaned;
}

export function cleanEmployeeData(emp: Employee): Employee {
  return {
    ...emp,
    adresse: cleanAddressString(emp.adresse, emp.commune, emp.wilaya),
  };
}


