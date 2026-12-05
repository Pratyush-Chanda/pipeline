/**
 * Pure helpers shared by the server (tRPC proxy) and the browser fallback.
 * Keep this file free of Node-only imports so Vite can bundle it for the client.
 */

export function normalizeMediaUrls<T>(value: T, mirrorUri: string): T {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeMediaUrls(item, mirrorUri)) as T;
  }
  if (!value || typeof value !== "object") return value;

  const result = { ...(value as Record<string, unknown>) };
  for (const [key, item] of Object.entries(result)) {
    if (
      typeof item === "string" &&
      ["url", "hlsUrl", "dashUrl", "thumbnail", "playlistThumbnail"].includes(key) &&
      item.startsWith("/")
    ) {
      result[key] = new URL(item, mirrorUri).toString();
    } else if (item && typeof item === "object") {
      result[key] = normalizeMediaUrls(item, mirrorUri);
    }
  }

  return result as T;
}

export function normalizeSearchResults(items: unknown[]): unknown[] {
  return items
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const value = { ...(item as Record<string, unknown>) };
      if (!value.type) {
        value.type = value.playlistId
          ? "playlist"
          : value.authorId && !value.videoId
            ? "channel"
            : "video";
      }
      if (value.type === "channel" && !value.title && value.author) {
        value.title = value.author;
      }
      if (value.type === "playlist" && !value.title && value.playlistTitle) {
        value.title = value.playlistTitle;
      }
      return value;
    });
}
