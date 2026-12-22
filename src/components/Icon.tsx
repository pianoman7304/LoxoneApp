import type { IconName } from '@bramasole/core/loxone/controls';

export type UiIcon = IconName | 'rooms' | 'insights' | 'house' | 'search' | 'chevron' | 'back' | 'settings' | 'alert' | 'check' | 'power' | 'refresh' | 'up' | 'down' | 'stop' | 'plus' | 'minus' | 'lock' | 'clock' | 'flame' | 'snow' | 'more' | 'list' | 'cube' | 'map' | 'reset' | 'zoomin' | 'zoomout';

export const ICON_PATHS: Record<UiIcon, string> = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10M10 19.5v-5h4v5',
  rooms: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  insights: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-6',
  house: 'M12 3 3 9v12h18V9zM12 3v18M3 9l9 6 9-6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  chevron: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2-1.2L14 3h-4l-.6 2.6a7 7 0 0 0-2 1.2l-2.3-.9-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 2 1.2L10 21h4l.6-2.6a7 7 0 0 0 2-1.2l2.300.9 2-3.400-2-1.500c.1-.4.1-.8.1-1.200z',
  alert: 'M12 4 2.500 20h19zM12 10v4.500M12 17.500v.01',
  check: 'M5 12.500 10 17.500 19 7',
  power: 'M12 3v9M6.500 6.500a8 8 0 1 0 11 0',
  refresh: 'M20 12a8 8 0 1 1-2.400-5.700M20 4v4.500h-4.500',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  stop: 'M7 7h10v10H7z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.500l3 2',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.6.500 1 1.200 1 2V16h5v-.100c0-.800.400-1.500 1-2A6 6 0 0 0 12 3z',
  dimmer: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.6.500 1 1.200 1 2V16h5v-.100c0-.800.400-1.500 1-2A6 6 0 0 0 12 3zM12 8v4',
  blinds: 'M4 4h16M6 4v13M10 4v13M14 4v13M18 4v13M4 20h16M12 17v3',
  thermostat: 'M10 14.500V5a2 2 0 0 1 4 0v9.500a4 4 0 1 1-4 0zM12 9v7',
  temp: 'M10 14.500V5a2 2 0 0 1 4 0v9.500a4 4 0 1 1-4 0z',
  humidity: 'M12 3s6 6.500 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z',
  co2: 'M7 15a3 3 0 0 1 0-6c.5 0 1 .1 1.500.4M17 15a3 3 0 0 0 0-6c-.5 0-1 .1-1.500.4M9 12h6M5 19h14',
  light: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.400 1.400M17.600 17.600 19 19M5 19l1.400-1.400M17.600 6.400 19 5',
  bolt: 'M13 3 5 13.500h6L10 21l9-11h-6z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2',
  window: 'M5 3h14v18H5zM12 3v18M5 12h14',
  gate: 'M3 20V8l9-4 9 4v12M7 20v-6h10v6M7 17h10',
  shield: 'M12 3 4.500 6v5.500c0 4.500 3 7.800 7.500 9.500 4.500-1.700 7.500-5 7.500-9.500V6z',
  button: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  text: 'M5 6h14M5 11h14M5 16h9',
  plug: 'M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4',
  motion: 'M12 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM9 21l1.500-6L8 13l2-5h4l1 3 3 1M13 15l2 6',
  info: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8v.01',
  flame: 'M12 3c1 3.500 5 5.500 5 10a5 5 0 0 1-10 0c0-2 1-3.500 2-4.500.2 1.500 1 2.200 1.800 2.500C10.500 8 11 5.500 12 3z',
  snow: 'M12 3v18M4.200 7.500l15.600 9M4.200 16.500l15.600-9M9.500 4.500 12 6.500l2.500-2M9.500 19.500 12 17.500l2.500 2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  cube: 'M12 3 4 7.500v9L12 21l8-4.500v-9zM12 12l8-4.500M12 12 4 7.500M12 12v9',
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  reset: 'M4 12a8 8 0 1 0 2.400-5.700M4 4v4.500h4.500',
  zoomin: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4M11 8v6M8 11h6',
  zoomout: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4M8 11h6',
  speaker: 'M5 9h3l5-4v14l-5-4H5zM16 9a4 4 0 0 1 0 6',
};

export function Icon({ name, size, className }: { name: UiIcon; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d={ICON_PATHS[name] ?? ICON_PATHS.info} />
    </svg>
  );
}
