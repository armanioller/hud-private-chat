const shareHost = 'youtu.be';
const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const embedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const maximumStartSeconds = 86_400;
const linkPattern = /(?<![\p{L}\p{N}_@./:\\?&=#%+~-])(?:[a-z][\w+.-]*:\/\/[^\s<>"'`]+|(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\/[^\s<>"'`]+)/giu;

function parseStart(value) {
  if (!value) return undefined;
  let seconds;
  if (/^\d+$/.test(value)) {
    seconds = Number(value);
  } else {
    const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(value);
    if (!parts) return undefined;
    const [, hours = '0', minutes = '0', rest = '0'] = parts;
    seconds = Number(hours) * 3600 + Number(minutes) * 60 + Number(rest);
  }
  return Number.isSafeInteger(seconds) && seconds <= maximumStartSeconds ? seconds : undefined;
}

function readVideoLink(text) {
  const candidate = text.replace(/[)\]}.!,?:;…）】。！，？：；]+$/u, '');
  const scheme = /^([a-z][\w+.-]*):\/\//i.exec(candidate);
  if (scheme && !/^https?$/i.test(scheme[1])) return undefined;
  const address = candidate.slice(scheme?.[0].length ?? 0);
  const authority = /^[^/?#]+/.exec(address)?.[0].toLowerCase();
  if (authority !== shareHost && !youtubeHosts.has(authority) && !embedHosts.has(authority)) return undefined;

  let url;
  try {
    url = new URL(`https://${address}`);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.hostname !== authority) return undefined;

  let id;
  if (authority === shareHost) {
    id = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1];
  } else if (youtubeHosts.has(authority) && /^\/watch\/?$/.test(url.pathname)) {
    id = url.searchParams.get('v');
  } else {
    const parts = /^\/(embed|shorts|live)\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname);
    if (parts && (!embedHosts.has(authority) || parts[1] === 'embed')) id = parts[2];
  }
  if (!videoIdPattern.test(id ?? '')) return undefined;

  const start = parseStart(url.searchParams.get('start')) ?? parseStart(url.searchParams.get('t'))
    ?? parseStart(new URLSearchParams(url.hash.slice(1)).get('t')) ?? 0;
  return { id, start };
}

export function findYouTubeVideos(text) {
  if (typeof text !== 'string') return [];
  const videos = new Map();
  for (const segment of text.matchAll(linkPattern)) {
    const video = readVideoLink(segment[0]);
    if (video && !videos.has(video.id)) videos.set(video.id, video);
  }
  return [...videos.values()];
}
