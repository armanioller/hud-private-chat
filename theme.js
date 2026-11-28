export const defaultTheme = { title: 'Chat HUD', mode: 'dark', accent: '#cef477', textSize: 16 };
export const roomKeyPattern = /^[a-f0-9]{64}$/;
const colorPattern = /^#[a-f0-9]{6}$/i;
const palettes = {
  dark: {
    page: '#121614', surface: '#1b211d', ink: '#f3f5ee', field: '#121814', line: '#39433b',
    muted: '#b5c1b6', button: '#29342b', incoming: '#28322b', outgoing: '#34452a',
    'bubble-label': '#d3edb8', link: '#daf69e', notice: '#f6d398', placeholder: '#9dab9e',
  },
  light: {
    page: '#e9efe8', surface: '#f9fcf8', ink: '#18231d', field: '#ffffff', line: '#9eae9f',
    muted: '#43564a', button: '#e4eee3', incoming: '#eaf0ea', outgoing: '#d8ebcc',
    'bubble-label': '#344e39', link: '#285538', notice: '#794003', placeholder: '#5c6c60',
  },
};
const colorFields = {
  pageColor: 'page',
  surfaceColor: 'surface',
  textColor: 'ink',
  barColor: 'bar-color',
  scrollbarColor: 'scrollbar-color',
};
const defaultBarColor = '#c2df99';

export function newRoomKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function clampInteger(value, min, max, fallback) {
  const number = Number(value);
  return value == null || value === '' || !Number.isFinite(number)
    ? fallback
    : Math.min(max, Math.max(min, Math.round(number)));
}

function hexColor(value) {
  return typeof value === 'string' && colorPattern.test(value) ? value.toLowerCase() : undefined;
}

export function normalizeBackgroundImage(value) {
  if (typeof value !== 'string' || value.length > 500) return '';
  const input = value.trim();
  if (!/^https:\/\//i.test(input)) return '';
  try {
    const url = new URL(input);
    return url.username || url.password || url.href.length > 500 ? '' : url.href;
  } catch {
    return '';
  }
}

export function normalizeTheme(values) {
  const { title, mode, accent, textSize, density, backgroundOpacity, backgroundImage } = values ?? {};
  const theme = {
    title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 48) : defaultTheme.title,
    mode: mode === 'light' ? 'light' : defaultTheme.mode,
    accent: hexColor(accent) ?? defaultTheme.accent,
    textSize: clampInteger(textSize, 14, 22, defaultTheme.textSize),
    density: density === 'comfortable' ? 'comfortable' : 'compact',
    backgroundOpacity: clampInteger(backgroundOpacity, 0, 100, 25),
  };
  for (const field of Object.keys(colorFields)) {
    const color = hexColor(values?.[field]);
    if (color) theme[field] = color;
  }
  const image = normalizeBackgroundImage(backgroundImage);
  if (image) theme.backgroundImage = image;
  return theme;
}

export function themeColors(values) {
  const palette = palettes[values?.mode === 'light' ? 'light' : 'dark'];
  const surfaceColor = values?.surfaceColor ?? palette.surface;
  return {
    pageColor: values?.pageColor ?? palette.page,
    surfaceColor,
    textColor: values?.textColor ?? matchingText(surfaceColor, palette.ink),
    barColor: values?.barColor ?? (values?.accent === defaultTheme.accent ? defaultBarColor : values?.accent ?? defaultBarColor),
    scrollbarColor: values?.scrollbarColor ?? values?.accent ?? defaultTheme.accent,
  };
}

function rgb(color) {
  return color.slice(1).match(/../g).map((channel) => Number.parseInt(channel, 16));
}

function blend(first, second, strength) {
  const other = rgb(second);
  const channels = rgb(first).map((channel, i) => Math.round(channel + (other[i] - channel) * strength));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function luminance(color) {
  const linear = rgb(color).map((channel) => {
    const fraction = channel / 255;
    return fraction <= 0.04045 ? fraction / 12.92 : ((fraction + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function readableText(color) {
  return luminance(color) < 0.179 ? '#ffffff' : '#000000';
}

function matchingText(background, preferred) {
  const first = luminance(background) + 0.05;
  const second = luminance(preferred) + 0.05;
  return Math.max(first, second) / Math.min(first, second) >= 4.5 ? preferred : readableText(background);
}

export function renderTheme(values, element = document.documentElement) {
  const theme = normalizeTheme(values);
  const { mode, accent, textSize, density, backgroundImage, backgroundOpacity } = theme;
  const palette = { ...palettes[mode] };
  const colors = themeColors(theme);
  if (theme.pageColor || theme.surfaceColor || theme.textColor) {
    const { pageColor: page, surfaceColor: surface, textColor: ink } = colors;
    Object.assign(palette, {
      page, surface, ink,
      field: blend(surface, page, 0.65),
      line: blend(surface, ink, 0.32),
      muted: blend(ink, surface, 0.25),
      button: blend(surface, ink, 0.09),
      incoming: blend(surface, ink, 0.08),
      'bubble-label': blend(ink, accent, 0.18),
      link: blend(ink, accent, 0.28),
      notice: blend(ink, palette.notice, 0.4),
      placeholder: blend(ink, surface, 0.34),
    });
  }
  if (theme.pageColor || theme.surfaceColor || theme.textColor || accent !== defaultTheme.accent) {
    palette.outgoing = blend(palette.surface, accent, 0.23);
    palette.link = matchingText(palette.incoming, blend(palette.ink, accent, 0.28));
    palette['bubble-label'] = matchingText(palette.outgoing, blend(palette.ink, accent, 0.18));
  }
  Object.assign(palette, {
    accent,
    'on-accent': readableText(accent),
    'page-ink': theme.textColor ?? matchingText(palette.page, palette.ink),
    'bar-color': colors.barColor,
    'scrollbar-color': colors.scrollbarColor,
    'message-size': `${textSize}px`,
    'background-image': backgroundImage ? `url(${JSON.stringify(backgroundImage)})` : 'none',
    'background-opacity': String(backgroundOpacity / 100),
  });
  element.dataset.theme = mode;
  element.dataset.density = density;
  for (const [name, value] of Object.entries(palette)) element.style.setProperty(`--${name}`, value);
  element.querySelectorAll('[data-room-title]').forEach((node) => {
    node.textContent = theme.title;
  });
}
