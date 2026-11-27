export const defaultTheme = { title: 'Chat HUD', mode: 'dark', accent: '#cef477', textSize: 16 };
export const roomKeyPattern = /^[a-f0-9]{64}$/;

export function newRoomKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function renderTheme(values, element = document.documentElement) {
  const { title, mode, accent, textSize } = { ...defaultTheme, ...values };
  const color = /^#[a-f0-9]{6}$/i.test(accent) ? accent : defaultTheme.accent;
  const rgb = color.slice(1).match(/../g).map((channel) => Number.parseInt(channel, 16) / 255);
  const luminance = rgb.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const brightText = (0.2126 * luminance[0] + 0.7152 * luminance[1] + 0.0722 * luminance[2]) < 0.179;
  element.dataset.theme = mode === 'light' ? 'light' : 'dark';
  element.style.setProperty('--accent', color);
  element.style.setProperty('--on-accent', brightText ? '#ffffff' : '#000000');
  element.style.setProperty('--message-size', `${Math.min(22, Math.max(14, Number(textSize) || 16))}px`);
  element.querySelectorAll('[data-room-title]').forEach((node) => {
    node.textContent = typeof title === 'string' && title.trim() ? title.trim().slice(0, 48) : defaultTheme.title;
  });
}
