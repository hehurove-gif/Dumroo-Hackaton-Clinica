import rules from "../config/rules.json" with { type: "json" };
import drugs from "../config/drugs.json" with { type: "json" };

export type FileName = "patients" | "conditions" | "medications" | "observations";
export const FILES: FileName[] = ["patients", "conditions", "medications", "observations"];

export interface LabRule {
  unit: string;
  convert?: Record<string, { factor: number; offset: number }>;
  mislabeled?: { unit: string; scaleFrom: number; divideBy: number };
  relabel?: string[];
  min?: number;
  max?: number;
  flagBelow?: number;
}

export const REQUIRED_COLUMNS = rules.files as Record<FileName, string[]>;
export const LABS = rules.labs as unknown as Record<string, LabRule>;
export const UNIT_ALIASES = rules.unitAliases;
export const DRUG_TABLE = drugs.ingredientsByRxNorm as Record<string, string[]>;
export const BRAND_ALIASES = drugs.brandAliases as Record<string, string[]>;
export const SALT_WORDS = drugs.saltWords;
