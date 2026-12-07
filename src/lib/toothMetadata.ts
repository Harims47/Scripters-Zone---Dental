/**
 * Centralized FDI World Dental Federation (ISO 3950) Tooth Metadata
 * 
 * Orientation:
 * Upper Arch (Maxillary): 18..11 (Patient Right / Doctor Left) | 21..28 (Patient Left / Doctor Right)
 * Lower Arch (Mandibular): 48..41 (Patient Right / Doctor Left) | 31..38 (Patient Left / Doctor Right)
 */

export interface ToothInfo {
  fdi: number;
  name: string;
  jaw: 'Upper' | 'Lower';
  quadrant: 'Upper Right' | 'Upper Left' | 'Lower Left' | 'Lower Right';
  position: number; // 1 to 8 (permanent) or 1 to 5 (primary)
  type: 'Incisor' | 'Canine' | 'Premolar' | 'Molar';
  archSide: 'Right' | 'Left';
  dentition?: 'Permanent' | 'Primary';
}

export const TOOTH_METADATA: Record<number, ToothInfo> = {
  // Quadrant 1: Upper Right (Patient Right / Doctor Left)
  18: { fdi: 18, name: "Upper Right Third Molar (Wisdom Tooth)", jaw: "Upper", quadrant: "Upper Right", position: 8, type: "Molar", archSide: "Right" },
  17: { fdi: 17, name: "Upper Right Second Molar", jaw: "Upper", quadrant: "Upper Right", position: 7, type: "Molar", archSide: "Right" },
  16: { fdi: 16, name: "Upper Right First Molar", jaw: "Upper", quadrant: "Upper Right", position: 6, type: "Molar", archSide: "Right" },
  15: { fdi: 15, name: "Upper Right Second Premolar", jaw: "Upper", quadrant: "Upper Right", position: 5, type: "Premolar", archSide: "Right" },
  14: { fdi: 14, name: "Upper Right First Premolar", jaw: "Upper", quadrant: "Upper Right", position: 4, type: "Premolar", archSide: "Right" },
  13: { fdi: 13, name: "Upper Right Canine", jaw: "Upper", quadrant: "Upper Right", position: 3, type: "Canine", archSide: "Right" },
  12: { fdi: 12, name: "Upper Right Lateral Incisor", jaw: "Upper", quadrant: "Upper Right", position: 2, type: "Incisor", archSide: "Right" },
  11: { fdi: 11, name: "Upper Right Central Incisor", jaw: "Upper", quadrant: "Upper Right", position: 1, type: "Incisor", archSide: "Right" },

  // Quadrant 2: Upper Left (Patient Left / Doctor Right)
  21: { fdi: 21, name: "Upper Left Central Incisor", jaw: "Upper", quadrant: "Upper Left", position: 1, type: "Incisor", archSide: "Left" },
  22: { fdi: 22, name: "Upper Left Lateral Incisor", jaw: "Upper", quadrant: "Upper Left", position: 2, type: "Incisor", archSide: "Left" },
  23: { fdi: 23, name: "Upper Left Canine", jaw: "Upper", quadrant: "Upper Left", position: 3, type: "Canine", archSide: "Left" },
  24: { fdi: 24, name: "Upper Left First Premolar", jaw: "Upper", quadrant: "Upper Left", position: 4, type: "Premolar", archSide: "Left" },
  25: { fdi: 25, name: "Upper Left Second Premolar", jaw: "Upper", quadrant: "Upper Left", position: 5, type: "Premolar", archSide: "Left" },
  26: { fdi: 26, name: "Upper Left First Molar", jaw: "Upper", quadrant: "Upper Left", position: 6, type: "Molar", archSide: "Left" },
  27: { fdi: 27, name: "Upper Left Second Molar", jaw: "Upper", quadrant: "Upper Left", position: 7, type: "Molar", archSide: "Left" },
  28: { fdi: 28, name: "Upper Left Third Molar (Wisdom Tooth)", jaw: "Upper", quadrant: "Upper Left", position: 8, type: "Molar", archSide: "Left" },

  // Quadrant 4: Lower Right (Patient Right / Doctor Left)
  48: { fdi: 48, name: "Lower Right Third Molar (Wisdom Tooth)", jaw: "Lower", quadrant: "Lower Right", position: 8, type: "Molar", archSide: "Right" },
  47: { fdi: 47, name: "Lower Right Second Molar", jaw: "Lower", quadrant: "Lower Right", position: 7, type: "Molar", archSide: "Right" },
  46: { fdi: 46, name: "Lower Right First Molar", jaw: "Lower", quadrant: "Lower Right", position: 6, type: "Molar", archSide: "Right" },
  45: { fdi: 45, name: "Lower Right Second Premolar", jaw: "Lower", quadrant: "Lower Right", position: 5, type: "Premolar", archSide: "Right" },
  44: { fdi: 44, name: "Lower Right First Premolar", jaw: "Lower", quadrant: "Lower Right", position: 4, type: "Premolar", archSide: "Right" },
  43: { fdi: 43, name: "Lower Right Canine", jaw: "Lower", quadrant: "Lower Right", position: 3, type: "Canine", archSide: "Right" },
  42: { fdi: 42, name: "Lower Right Lateral Incisor", jaw: "Lower", quadrant: "Lower Right", position: 2, type: "Incisor", archSide: "Right" },
  41: { fdi: 41, name: "Lower Right Central Incisor", jaw: "Lower", quadrant: "Lower Right", position: 1, type: "Incisor", archSide: "Right" },

  // Quadrant 3: Lower Left (Patient Left / Doctor Right)
  31: { fdi: 31, name: "Lower Left Central Incisor", jaw: "Lower", quadrant: "Lower Left", position: 1, type: "Incisor", archSide: "Left" },
  32: { fdi: 32, name: "Lower Left Lateral Incisor", jaw: "Lower", quadrant: "Lower Left", position: 2, type: "Incisor", archSide: "Left" },
  33: { fdi: 33, name: "Lower Left Canine", jaw: "Lower", quadrant: "Lower Left", position: 3, type: "Canine", archSide: "Left" },
  34: { fdi: 34, name: "Lower Left First Premolar", jaw: "Lower", quadrant: "Lower Left", position: 4, type: "Premolar", archSide: "Left" },
  35: { fdi: 35, name: "Lower Left Second Premolar", jaw: "Lower", quadrant: "Lower Left", position: 5, type: "Premolar", archSide: "Left" },
  36: { fdi: 36, name: "Lower Left First Molar", jaw: "Lower", quadrant: "Lower Left", position: 6, type: "Molar", archSide: "Left" },
  37: { fdi: 37, name: "Lower Left Second Molar", jaw: "Lower", quadrant: "Lower Left", position: 7, type: "Molar", archSide: "Left" },
  38: { fdi: 38, name: "Lower Left Third Molar (Wisdom Tooth)", jaw: "Lower", quadrant: "Lower Left", position: 8, type: "Molar", archSide: "Left" },

  // Quadrant 5: Primary Upper Right (Patient Right / Doctor Left)
  55: { fdi: 55, name: "Primary Upper Right Second Molar", jaw: "Upper", quadrant: "Upper Right", position: 5, type: "Molar", archSide: "Right", dentition: "Primary" },
  54: { fdi: 54, name: "Primary Upper Right First Molar", jaw: "Upper", quadrant: "Upper Right", position: 4, type: "Molar", archSide: "Right", dentition: "Primary" },
  53: { fdi: 53, name: "Primary Upper Right Canine", jaw: "Upper", quadrant: "Upper Right", position: 3, type: "Canine", archSide: "Right", dentition: "Primary" },
  52: { fdi: 52, name: "Primary Upper Right Lateral Incisor", jaw: "Upper", quadrant: "Upper Right", position: 2, type: "Incisor", archSide: "Right", dentition: "Primary" },
  51: { fdi: 51, name: "Primary Upper Right Central Incisor", jaw: "Upper", quadrant: "Upper Right", position: 1, type: "Incisor", archSide: "Right", dentition: "Primary" },

  // Quadrant 6: Primary Upper Left (Patient Left / Doctor Right)
  61: { fdi: 61, name: "Primary Upper Left Central Incisor", jaw: "Upper", quadrant: "Upper Left", position: 1, type: "Incisor", archSide: "Left", dentition: "Primary" },
  62: { fdi: 62, name: "Primary Upper Left Lateral Incisor", jaw: "Upper", quadrant: "Upper Left", position: 2, type: "Incisor", archSide: "Left", dentition: "Primary" },
  63: { fdi: 63, name: "Primary Upper Left Canine", jaw: "Upper", quadrant: "Upper Left", position: 3, type: "Canine", archSide: "Left", dentition: "Primary" },
  64: { fdi: 64, name: "Primary Upper Left First Molar", jaw: "Upper", quadrant: "Upper Left", position: 4, type: "Molar", archSide: "Left", dentition: "Primary" },
  65: { fdi: 65, name: "Primary Upper Left Second Molar", jaw: "Upper", quadrant: "Upper Left", position: 5, type: "Molar", archSide: "Left", dentition: "Primary" },

  // Quadrant 8: Primary Lower Right (Patient Right / Doctor Left)
  85: { fdi: 85, name: "Primary Lower Right Second Molar", jaw: "Lower", quadrant: "Lower Right", position: 5, type: "Molar", archSide: "Right", dentition: "Primary" },
  84: { fdi: 84, name: "Primary Lower Right First Molar", jaw: "Lower", quadrant: "Lower Right", position: 4, type: "Molar", archSide: "Right", dentition: "Primary" },
  83: { fdi: 83, name: "Primary Lower Right Canine", jaw: "Lower", quadrant: "Lower Right", position: 3, type: "Canine", archSide: "Right", dentition: "Primary" },
  82: { fdi: 82, name: "Primary Lower Right Lateral Incisor", jaw: "Lower", quadrant: "Lower Right", position: 2, type: "Incisor", archSide: "Right", dentition: "Primary" },
  81: { fdi: 81, name: "Primary Lower Right Central Incisor", jaw: "Lower", quadrant: "Lower Right", position: 1, type: "Incisor", archSide: "Right", dentition: "Primary" },

  // Quadrant 7: Primary Lower Left (Patient Left / Doctor Right)
  71: { fdi: 71, name: "Primary Lower Left Central Incisor", jaw: "Lower", quadrant: "Lower Left", position: 1, type: "Incisor", archSide: "Left", dentition: "Primary" },
  72: { fdi: 72, name: "Primary Lower Left Lateral Incisor", jaw: "Lower", quadrant: "Lower Left", position: 2, type: "Incisor", archSide: "Left", dentition: "Primary" },
  73: { fdi: 73, name: "Primary Lower Left Canine", jaw: "Lower", quadrant: "Lower Left", position: 3, type: "Canine", archSide: "Left", dentition: "Primary" },
  74: { fdi: 74, name: "Primary Lower Left First Molar", jaw: "Lower", quadrant: "Lower Left", position: 4, type: "Molar", archSide: "Left", dentition: "Primary" },
  75: { fdi: 75, name: "Primary Lower Left Second Molar", jaw: "Lower", quadrant: "Lower Left", position: 5, type: "Molar", archSide: "Left", dentition: "Primary" }
};

// Natural dental display order: from patient's right (doctor's left) across midline to patient's left (doctor's right)
export const UPPER_TEETH_ORDER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
export const LOWER_TEETH_ORDER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
export const PRIMARY_UPPER_TEETH_ORDER = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65];
export const PRIMARY_LOWER_TEETH_ORDER = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75];
export const ALL_PERMANENT_FDI_TEETH = [...UPPER_TEETH_ORDER, ...LOWER_TEETH_ORDER];
export const ALL_PRIMARY_FDI_TEETH = [...PRIMARY_UPPER_TEETH_ORDER, ...PRIMARY_LOWER_TEETH_ORDER];
export const ALL_FDI_TEETH = [...ALL_PERMANENT_FDI_TEETH, ...ALL_PRIMARY_FDI_TEETH];
export const VALID_FDI_NUMBERS = new Set(ALL_FDI_TEETH);

export function isPrimaryFdiTooth(fdi: number): boolean {
  return fdi >= 51 && fdi <= 85;
}

export function getToothInfo(fdi: number): ToothInfo | undefined {
  return TOOTH_METADATA[fdi];
}

export function isValidFdiTooth(fdi: number): boolean {
  return VALID_FDI_NUMBERS.has(fdi);
}

/**
 * Parses all teeth assigned to a procedure item (from either toothNumbers array/string or legacy toothNumber).
 */
export function parseTeeth(item?: { toothNumber?: number | null; toothNumbers?: string | number[] | null } | null): number[] {
  if (!item) return [];
  if (item.toothNumbers) {
    if (Array.isArray(item.toothNumbers)) {
      return item.toothNumbers
        .map(Number)
        .filter(n => !isNaN(n) && VALID_FDI_NUMBERS.has(n))
        .sort((a, b) => a - b);
    }
    if (typeof item.toothNumbers === 'string') {
      return item.toothNumbers
        .split(',')
        .map(s => parseInt(s.trim(), 10))
        .filter(n => !isNaN(n) && VALID_FDI_NUMBERS.has(n))
        .sort((a, b) => a - b);
    }
  }
  if (item.toothNumber != null && VALID_FDI_NUMBERS.has(item.toothNumber)) {
    return [item.toothNumber];
  }
  return [];
}

/**
 * Returns formatted clinical label for teeth (e.g. "Tooth 13", "Teeth 11, 12, 13, 21, 22, 23", or "General").
 */
export function formatTeethLabel(item?: { toothNumber?: number | null; toothNumbers?: string | number[] | null } | null): string {
  const teeth = parseTeeth(item);
  if (teeth.length === 0) return 'General';
  if (teeth.length === 1) return `Tooth ${teeth[0]}`;
  return `Teeth ${teeth.join(', ')}`;
}

