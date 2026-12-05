export type PlaybackStream = {
  url: string;
  label: string;
  container: string;
};

type StreamLike = Record<string, any>;

function isSecureMediaUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function getPlayableStreams(data: StreamLike): PlaybackStream[] {
  const progressive = (Array.isArray(data.formatStreams) ? data.formatStreams : [])
    .filter((item: StreamLike) => isSecureMediaUrl(item.url))
    .map((item: StreamLike) => ({
      url: item.url,
      label: item.qualityLabel || item.quality || item.resolution || "Standard",
      container: item.container || "video",
    }));

  const adaptive = (Array.isArray(data.adaptiveFormats) ? data.adaptiveFormats : [])
    .filter(
      (item: StreamLike) =>
        isSecureMediaUrl(item.url) &&
        item.type?.includes("video") &&
        (item.type?.includes("audio") || /codecs=[^;]*,/i.test(item.type || "")),
    )
    .map((item: StreamLike) => ({
      url: item.url,
      label: item.qualityLabel || item.resolution || "Adaptive",
      container: item.container || "video",
    }));

  return [...progressive, ...adaptive].filter(
    (item, index, all) => all.findIndex((other) => other.url === item.url) === index,
  );
}

/**
 * After a stream fails to load, returns the index of the next stream to try,
 * or null when every stream has been tried and the page should fall back.
 */
export function nextStreamAfterError(selected: number, total: number): number | null {
  return selected + 1 < total ? selected + 1 : null;
}
