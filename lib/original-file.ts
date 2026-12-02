export const originalFileExtensions = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

export function originalFileUrl(recordId: string, inline = false) {
  return "/api/records/" + encodeURIComponent(recordId) + "/file" + (inline ? "?view=inline" : "");
}
