import { fileURLToPath } from 'node:url';
import { setServers } from 'node:dns';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

const projectRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const isVercel = process.env.VERCEL === '1';
dotenv.config({ path: path.join(projectRoot, '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().trim().optional(),
  MONGODB_DNS_SERVERS: z.string().default(''),
  APP_ORIGIN: z.string().url().default('http://localhost:5173'),
  CLIENT_ORIGINS: z.string().default('http://localhost:5173'),
  MEDIA_STORAGE_DIR: z.string().trim().optional(),
  TRUST_PROXY: z.string().default('false'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.string().default('false'),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().trim().optional(),
  GOOGLE_CLIENT_ID: z.string().trim().max(256).default(''),
  R2_ACCOUNT_ID: z.string().trim().optional(),
  R2_ENDPOINT: z.string().trim().optional(),
  R2_BUCKET_NAME: z.string().trim().optional(),
  R2_ACCESS_KEY_ID: z.string().trim().optional(),
  R2_SECRET_ACCESS_KEY: z.string().trim().optional(),
  JITSI_DOMAIN: z.string().trim().min(1).max(253).default('meet.jit.si'),
  JITSI_PARENT_EARLY_JOIN_MINUTES: z.coerce.number().int().min(0).max(60).default(10),
  JITSI_SPECIALIST_EARLY_JOIN_MINUTES: z.coerce.number().int().min(0).max(60).default(15),
  JITSI_POST_APPOINTMENT_GRACE_MINUTES: z.coerce.number().int().min(0).max(180).default(30),
  VIDEO_TEST_LIFETIME_MINUTES: z.coerce.number().int().min(5).max(60).default(30)
});

function parseOrigins(value) {
  const origins = value.split(',').map((origin) => origin.trim()).filter(Boolean);
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error(`CLIENT_ORIGINS must contain exact HTTP(S) origins, not paths: ${origin}`);
    }
  }
  return [...new Set(origins)];
}

function parseTrustProxy(value) {
  const normalized = value.trim();
  if (normalized === 'false' || normalized === '') return false;
  if (['loopback', 'linklocal', 'uniquelocal'].includes(normalized)) return normalized;
  if (/^\d+$/.test(normalized)) {
    const hops = Number(normalized);
    if (hops < 1) throw new Error('TRUST_PROXY hop count must be greater than zero.');
    return hops;
  }
  const proxies = normalized.split(',').map((proxy) => proxy.trim()).filter(Boolean);
  const invalidProxy = proxies.some((proxy) => {
    const [address, prefix, ...extra] = proxy.split('/');
    const ipVersion = isIP(address);
    const prefixLimit = ipVersion === 4 ? 32 : 128;
    return ipVersion === 0
      || extra.length > 0
      || (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > prefixLimit));
  });
  if (invalidProxy) {
    throw new Error('TRUST_PROXY must be false, a reviewed preset, a hop count, or a comma-separated list of proxy addresses.');
  }
  return proxies;
}

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
  throw new Error(`Invalid environment configuration: ${details}`);
}

const values = parsed.data;
const mongodbDnsServers = values.MONGODB_DNS_SERVERS.split(',').map((server) => server.trim()).filter(Boolean);
if (mongodbDnsServers.some((server) => isIP(server) === 0)) {
  throw new Error('MONGODB_DNS_SERVERS must contain comma-separated DNS server IP addresses.');
}
if (mongodbDnsServers.length) setServers(mongodbDnsServers);
const jitsiDomain = values.JITSI_DOMAIN.toLowerCase();
if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/.test(jitsiDomain)) {
  throw new Error('JITSI_DOMAIN must be a hostname without a scheme, port, or path.');
}
const mediaStorageDir = path.resolve(
  values.MEDIA_STORAGE_DIR
    || (isVercel ? path.join(tmpdir(), 'harf-media') : path.join(projectRoot, '..', 'harf-media'))
);
const mediaRelativePath = path.relative(projectRoot, mediaStorageDir);
if (mediaRelativePath === '' || (
  mediaRelativePath !== '..'
  && !mediaRelativePath.startsWith(`..${path.sep}`)
  && !path.isAbsolute(mediaRelativePath)
)) {
  throw new Error('MEDIA_STORAGE_DIR must be outside the project directory.');
}
const clientOrigins = parseOrigins(values.CLIENT_ORIGINS);
const appOrigin = new URL(values.APP_ORIGIN).origin;
if (!clientOrigins.includes(appOrigin)) {
  throw new Error('APP_ORIGIN must also be included in CLIENT_ORIGINS.');
}
if (values.NODE_ENV === 'production' && !values.MONGODB_URI) {
  throw new Error('MONGODB_URI is required in production.');
}
if (values.NODE_ENV === 'production') {
  if (new URL(appOrigin).protocol !== 'https:' || clientOrigins.some((origin) => new URL(origin).protocol !== 'https:')) {
    throw new Error('APP_ORIGIN and CLIENT_ORIGINS must use HTTPS in production.');
  }
  if (!values.SMTP_HOST || !values.SMTP_FROM) {
    throw new Error('SMTP_HOST and SMTP_FROM are required in production.');
  }
  if ((values.SMTP_USER && !values.SMTP_PASSWORD) || (!values.SMTP_USER && values.SMTP_PASSWORD)) {
    throw new Error('SMTP_USER and SMTP_PASSWORD must be configured together.');
  }
}
const smtpSecure = values.SMTP_SECURE === 'true';
if (!['true', 'false'].includes(values.SMTP_SECURE)) {
  throw new Error('SMTP_SECURE must be true or false.');
}
if ((values.SMTP_USER || values.SMTP_PASSWORD) && !values.SMTP_HOST) {
  throw new Error('SMTP_HOST is required when SMTP authentication is configured.');
}
if ((values.SMTP_USER || values.SMTP_PASSWORD) && !values.SMTP_FROM) {
  throw new Error('SMTP_FROM is required when SMTP authentication is configured.');
}
const r2EndpointValue = values.R2_ENDPOINT;
let r2Endpoint = null;
if (values.R2_ACCOUNT_ID) {
  r2Endpoint = `https://${values.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
} else if (r2EndpointValue) {
  const endpointInput = /^https:\/\//i.test(r2EndpointValue)
    ? r2EndpointValue
    : /^[a-z\d-]+\.r2\.cloudflarestorage\.com$/i.test(r2EndpointValue)
      ? `https://${r2EndpointValue}`
      : `https://${r2EndpointValue}.r2.cloudflarestorage.com`;
  const parsedEndpoint = new URL(endpointInput);
  if (parsedEndpoint.protocol !== 'https:'
    || !/^[a-z\d-]+\.r2\.cloudflarestorage\.com$/i.test(parsedEndpoint.hostname)
    || !['', '/'].includes(parsedEndpoint.pathname)
    || parsedEndpoint.search
    || parsedEndpoint.hash
    || parsedEndpoint.port) {
    throw new Error('R2_ENDPOINT must be an R2 account endpoint or account ID.');
  }
  r2Endpoint = parsedEndpoint.origin;
}
const r2Values = [
  r2Endpoint,
  values.R2_BUCKET_NAME,
  values.R2_ACCESS_KEY_ID,
  values.R2_SECRET_ACCESS_KEY
];
if (values.NODE_ENV === 'production' && r2Values.some(Boolean) && r2Values.some((value) => !value)) {
  throw new Error('All R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY values must be configured together.');
}

export const config = Object.freeze({
  nodeEnv: values.NODE_ENV,
  isProduction: values.NODE_ENV === 'production',
  host: values.HOST,
  port: values.PORT,
  mongodbUri: values.MONGODB_URI,
  isVercel,
  appOrigin,
  clientOrigins,
  mediaStorageDir,
  trustProxy: isVercel ? 1 : parseTrustProxy(values.TRUST_PROXY),
  logLevel: values.LOG_LEVEL,
  jitsi: Object.freeze({
    domain: jitsiDomain,
    parentEarlyJoinMinutes: values.JITSI_PARENT_EARLY_JOIN_MINUTES,
    specialistEarlyJoinMinutes: values.JITSI_SPECIALIST_EARLY_JOIN_MINUTES,
    postAppointmentGraceMinutes: values.JITSI_POST_APPOINTMENT_GRACE_MINUTES
  }),
  videoTestLifetimeMinutes: values.VIDEO_TEST_LIFETIME_MINUTES,
  smtp: values.SMTP_HOST && values.SMTP_FROM
    ? Object.freeze({
        host: values.SMTP_HOST,
        port: values.SMTP_PORT,
        secure: smtpSecure,
        user: values.SMTP_USER,
        password: values.SMTP_PASSWORD,
        from: values.SMTP_FROM
      })
    : null,
  googleClientId: values.GOOGLE_CLIENT_ID,
  r2: r2Values.every(Boolean)
    ? Object.freeze({
        endpoint: r2Endpoint,
        bucketName: values.R2_BUCKET_NAME,
        accessKeyId: values.R2_ACCESS_KEY_ID,
        secretAccessKey: values.R2_SECRET_ACCESS_KEY
      })
    : null
});
