export const MAX_FILE_MB = 20;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

export const ACCEPTED_EXTENSIONS = [".pdf", ".xlsx", ".csv", ".docx"] as const;

const ACCEPTED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "application/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export function validateUploadFile(file: File): string | null {
  const lowerName = file.name.toLowerCase();
  const hasValidExt = ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const isCsvExcelMime = lowerName.endsWith(".csv") && file.type === "application/vnd.ms-excel";
  const hasValidMime = !file.type || ACCEPTED_MIME_TYPES.has(file.type) || isCsvExcelMime;

  if (!hasValidExt || !hasValidMime) {
    return `"${file.name}" is not supported. Upload a PDF, XLSX, CSV, or DOCX file.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `"${file.name}" exceeds the ${MAX_FILE_MB} MB size limit.`;
  }
  if (file.size === 0) {
    return `"${file.name}" is empty.`;
  }
  return null;
}
