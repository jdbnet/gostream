import type { Config } from '../../core/models';

/** One row on the settings page. `path` is the dotted position in the config file. */
export interface Field {
  path: string;
  label: string;
  kind?: 'text' | 'number' | 'password' | 'switch' | 'choice';
  choices?: { value: string; label: string }[];
  hint?: string;
  placeholder?: string;
  when?: (config: Config) => boolean;
  wide?: boolean;
}

export interface Section {
  id: string;
  label: string;
  cards: { title: string; description?: string; fields: Field[] }[];
}

const mariadb = (c: Config) => c.database.driver === 'mariadb';
const local = (c: Config) => c.storage.type !== 's3';
const s3 = (c: Config) => c.storage.type === 's3';
const icecast = (c: Config) => c.icecast.enabled;

export const SECTIONS: Section[] = [
  {
    id: 'station',
    label: 'Station',
    cards: [
      {
        title: 'General',
        fields: [
          { path: 'server.timezone', label: 'Time zone', placeholder: 'Europe/London', hint: 'IANA name, used by the timetable. GOSTREAM_TIMEZONE also sets it.' },
        ],
      },
      {
        title: 'Public player',
        description: 'A page anyone can open, without signing in, to see what is on and listen.',
        fields: [
          { path: 'public.enabled', label: 'Public player page', kind: 'switch', hint: 'Served at /listen.', wide: true },
          { path: 'public.requests', label: 'Song requests', kind: 'switch', hint: 'Listeners can search the library and queue a song.', wide: true, when: (c) => c.public.enabled },
          { path: 'public.station_name', label: 'Station name', placeholder: 'GoStream', hint: 'Shown on the player and in this app.' },
        ],
      },
    ],
  },
  {
    id: 'stream',
    label: 'Streaming',
    cards: [
      {
        title: 'Playback',
        description: 'The station always serves /stream on this server. Icecast is optional.',
        fields: [
          { path: 'stream.listen_url', label: 'Listen URL', placeholder: '/stream', hint: 'Leave empty to use /stream on this server. Set a full URL if players elsewhere need one.', wide: true },
          { path: 'icecast.bitrate', label: 'Bitrate (kbps)', kind: 'number' },
          { path: 'icecast.sample_rate', label: 'Sample rate (Hz)', kind: 'number' },
          { path: 'stream.jingle_interval', label: 'Jingle every (tracks)', kind: 'number', hint: '0 turns jingles off. Playlists and timetable blocks can override it.' },
          { path: 'stream.buffer_seconds', label: 'Buffer (seconds)', kind: 'number' },
        ],
      },
      {
        title: 'Icecast source',
        description: 'Also send the same audio to an Icecast server.',
        fields: [
          { path: 'icecast.enabled', label: 'Send to Icecast', kind: 'switch', hint: 'Off by default. The built-in /stream mount keeps playing either way.', wide: true },
          { path: 'icecast.protocol', label: 'Protocol', kind: 'choice', choices: [{ value: 'http', label: 'HTTP' }, { value: 'https', label: 'HTTPS' }], when: icecast },
          { path: 'icecast.host', label: 'Host', when: icecast },
          { path: 'icecast.port', label: 'Port', kind: 'number', when: icecast },
          { path: 'icecast.mount', label: 'Mount point', placeholder: '/stream', when: icecast },
          { path: 'icecast.password', label: 'Source password', kind: 'password', when: icecast },
          { path: 'icecast.admin_password', label: 'Admin password', kind: 'password', hint: 'Adds Icecast listeners to the audience figures.', when: icecast },
          { path: 'stream.reconnect_delay_seconds', label: 'Reconnect delay (seconds)', kind: 'number', when: icecast },
        ],
      },
    ],
  },
  {
    id: 'storage',
    label: 'Storage',
    cards: [
      {
        title: 'Where the audio lives',
        fields: [
          { path: 'storage.type', label: 'Storage', kind: 'choice', choices: [{ value: 'local', label: 'Local disk' }, { value: 's3', label: 'S3 compatible' }] },
          { path: 'storage.tracks_path', label: 'Music folder', placeholder: '/media', hint: 'Scanned with its subfolders. Read-only mounts are imported as they are.', when: local },
          { path: 'storage.jingles_path', label: 'Jingles folder', placeholder: '/jingles', hint: 'Optional.', when: local },
          { path: 'storage.artwork_path', label: 'Artwork folder', hint: 'Must be writable. Empty uses the data folder.', when: local },
          { path: 'storage.s3.endpoint', label: 'Endpoint URL', placeholder: 'https://…', hint: 'Only for services other than AWS.', when: s3 },
          { path: 'storage.s3.bucket', label: 'Bucket', when: s3 },
          { path: 'storage.s3.region', label: 'Region', when: s3 },
          { path: 'storage.s3.access_key', label: 'Access key', when: s3 },
          { path: 'storage.s3.secret_key', label: 'Secret key', kind: 'password', when: s3 },
          { path: 'storage.s3.path_style', label: 'Path-style addressing', kind: 'switch', hint: 'Needed for MinIO, Wasabi and similar.', when: s3, wide: true },
          { path: 'storage.auto_scan_on_startup', label: 'Scan the library on startup', kind: 'switch', wide: true },
          { path: 'storage.transcode_readonly_cache', label: 'Convert read-only tracks', kind: 'switch', hint: 'Keep a converted copy of tracks that do not match the stream bitrate.', wide: true },
          { path: 'storage.transcode_cache_path', label: 'Converted copies folder', placeholder: 'Default: media/cache in the data folder', when: (c) => c.storage.transcode_readonly_cache },
        ],
      },
    ],
  },
  {
    id: 'database',
    label: 'Database',
    cards: [
      {
        title: 'Database',
        description: 'Changing this does not copy your library across.',
        fields: [
          { path: 'database.driver', label: 'Driver', kind: 'choice', choices: [{ value: 'sqlite', label: 'SQLite' }, { value: 'mariadb', label: 'MariaDB' }] },
          { path: 'database.path', label: 'Database file', when: (c) => !mariadb(c) },
          { path: 'database.host', label: 'Host', when: mariadb },
          { path: 'database.port', label: 'Port', kind: 'number', when: mariadb },
          { path: 'database.name', label: 'Database name', when: mariadb },
          { path: 'database.user', label: 'User', when: mariadb },
          { path: 'database.password', label: 'Password', kind: 'password', when: mariadb },
        ],
      },
    ],
  },
  {
    id: 'sso',
    label: 'Single sign-on',
    cards: [
      {
        title: 'OpenID Connect',
        description: 'People sign in through your identity provider. They need an account here with the same email address.',
        fields: [
          { path: 'sso.enabled', label: 'Offer single sign-on', kind: 'switch', wide: true },
          { path: 'sso.issuer', label: 'Issuer URL', placeholder: 'https://id.example.com', wide: true, when: (c) => c.sso.enabled },
          { path: 'sso.client_id', label: 'Client ID', when: (c) => c.sso.enabled },
          { path: 'sso.client_secret', label: 'Client secret', kind: 'password', when: (c) => c.sso.enabled },
        ],
      },
    ],
  },
];

export function read(config: Config, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], config);
}

export function write(config: Config, path: string, value: unknown): Config {
  const next = structuredClone(config);
  const keys = path.split('.');
  const last = keys.pop()!;
  const target = keys.reduce<Record<string, unknown>>((t, key) => t[key] as Record<string, unknown>, next as unknown as Record<string, unknown>);
  target[last] = value;
  return next;
}
