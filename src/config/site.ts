import { Coordinates } from '../types';

export interface SiteIndustrielConfig {
  nom: string;
  commune: string;
  wilaya: string;
  latitude: number;
  longitude: number;
  coordonnees: Coordinates;
  portes: { nom: string; coords: Coordinates }[];
}

/**
 * Source unique des coordonnées du Complexe Sidérurgique Tosyali Algérie (Bethioua, Oran).
 * Coordonnées WGS84 finales : latitude = 35.77326, longitude = -0.26139.
 */
export const SITE_TOSYALI: SiteIndustrielConfig = {
  nom: 'Site Sidérurgique Tosyali Algérie',
  commune: 'Bethioua',
  wilaya: 'Oran',
  latitude: 35.77326,
  longitude: -0.26139,
  coordonnees: { lat: 35.77326, lng: -0.26139 },
  portes: [
    { nom: 'Porte Principale Aciérie (P1)', coords: { lat: 35.77326, lng: -0.26139 } },
    { nom: 'Porte Laminoirs & DRI (P2)', coords: { lat: 35.77326, lng: -0.26139 } },
    { nom: 'Porte Quai Minéralier (P3)', coords: { lat: 35.77326, lng: -0.26139 } },
  ],
};
