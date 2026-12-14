import type { Field, FieldType } from "./types";

export interface OptionToggle {
  option: string;
  checked: boolean;
}

export function selectedOptions(value: string): string[] {
  return value.split(",").map((part) => part.trim()).filter(Boolean);
}

export function applyOptionToggle(value: string, { option, checked }: OptionToggle): string {
  const selected = new Set(selectedOptions(value));
  if (checked) selected.add(option);
  else selected.delete(option);
  return [...selected].join(", ");
}

export interface DataValidationCondition {
  type?: string;
  values?: Array<{ userEnteredValue?: string }>;
}

export interface DataValidation {
  condition?: DataValidationCondition;
  multipleSelections?: boolean;
  strict?: boolean;
}

export interface NumberFormat {
  type?: string;
  pattern?: string;
}

const NUMBER_FORMATS: Record<string, true> = {
  NUMBER: true,
  CURRENCY: true,
  PERCENT: true,
  FINANCIAL: true,
  SCIENTIFIC: true,
};
const DATE_FORMATS: Record<string, true> = { DATE: true, DATE_TIME: true, TIME: true };

export function fieldFromSheet(
  header: string,
  column: number,
  validation: DataValidation | undefined,
  numberFormat: NumberFormat | undefined,
  formulas: boolean[],
  multiselectColumns: string[],
  persistedOptions?: string[],
): Field {
  const conditionType = validation?.condition?.type?.toUpperCase() ?? "";
  const isList = conditionType === "ONE_OF_LIST" || conditionType === "ONE_OF_RANGE";
  const fromSheet =
    conditionType === "ONE_OF_LIST"
      ? (validation?.condition?.values ?? [])
          .map((item) => (item.userEnteredValue ?? "").trim())
          .filter((option) => option !== "")
      : [];
  const options =
    multiselectColumns.includes(header) && persistedOptions?.length
      ? [...new Set(persistedOptions.map((option) => option.trim()).filter(Boolean))]
      : fromSheet;
  const formatType = numberFormat?.type?.toUpperCase() ?? "";
  const type: FieldType =
    multiselectColumns.includes(header) || (isList && validation?.multipleSelections === true)
      ? "multiselect"
      : isList
        ? "select"
        : conditionType.startsWith("DATE") || DATE_FORMATS[formatType] === true
          ? "date"
          : conditionType.startsWith("NUMBER") || NUMBER_FORMATS[formatType] === true
            ? "numeric"
            : "text";

  return {
    header,
    column,
    type,
    options,
    optionsFromRange: conditionType === "ONE_OF_RANGE",
    formula: formulas,
  };
}
