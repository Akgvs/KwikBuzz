import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

export function loadConfig(overrides = {}) {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const isTest = nodeEnv === 'test';
  const envVal = (key, fallback = '') => (isTest ? fallback : process.env[key] ?? fallback);

  const jwtSecret =
    overrides.jwtSecret ||
    envVal('JWT_SECRET') ||
    (nodeEnv === 'production' ? '' : 'dev-insecure-jwt-secret-change-in-prod');

  if (!jwtSecret) {
    throw new Error('JWT_SECRET must be set in production');
  }

  return {
    nodeEnv,
    port: Number(overrides.port ?? process.env.PORT ?? 4001),
    instanceId: overrides.instanceId ?? process.env.INSTANCE_ID ?? 'hub-1',
    corsOrigin:
      (overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? '').trim() || '*',
    databaseUrl: overrides.databaseUrl ?? envVal('DATABASE_URL'),
    directDatabaseUrl:
      overrides.directDatabaseUrl ||
      envVal('DIRECT_DATABASE_URL') ||
      envVal('DATABASE_URL_UNPOOLED') ||
      envVal('DATABASE_URL') ||
      '',
    redisUrl: overrides.redisUrl ?? envVal('REDIS_URL'),
    upstashRedisRestUrl:
      overrides.upstashRedisRestUrl ?? envVal('UPSTASH_REDIS_REST_URL'),
    upstashRedisRestToken:
      overrides.upstashRedisRestToken ?? envVal('UPSTASH_REDIS_REST_TOKEN'),
    leaderboardTtlSeconds: Number(
      overrides.leaderboardTtlSeconds ?? process.env.LEADERBOARD_TTL_SECONDS ?? 86400
    ),
    clerkSecretKey: overrides.clerkSecretKey ?? envVal('CLERK_SECRET_KEY'),
    clerkPublishableKey:
      overrides.clerkPublishableKey ?? envVal('CLERK_PUBLISHABLE_KEY'),
    jwtSecret,
    jwtExpiresIn: overrides.jwtExpiresIn ?? process.env.JWT_EXPIRES_IN ?? '7d',
    adminEmail: overrides.adminEmail ?? process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live',
    adminPassword: overrides.adminPassword ?? process.env.ADMIN_PASSWORD ?? 'AdminPass123!',
    adminName: overrides.adminName ?? process.env.ADMIN_NAME ?? 'Match Admin',
    simulatorEnabled:
      overrides.simulatorEnabled ?? process.env.SIMULATOR_ENABLED !== 'false',
    simulatorIntervalMs: Number(
      overrides.simulatorIntervalMs ?? process.env.SIMULATOR_INTERVAL_MS ?? 2500
    ),
    llmProvider: overrides.llmProvider ?? process.env.LLM_PROVIDER ?? 'gemini',
    geminiApiKey: overrides.geminiApiKey ?? envVal('GEMINI_API_KEY'),
    openaiApiKey: overrides.openaiApiKey ?? envVal('OPENAI_API_KEY'),
    llmBaseUrl: overrides.llmBaseUrl ?? envVal('LLM_BASE_URL'),
    llmModel: overrides.llmModel ?? envVal('LLM_MODEL'),
    guardrailProvider:
      overrides.guardrailProvider ?? envVal('GUARDRAIL_PROVIDER'),
    guardrailApiKey:
      overrides.guardrailApiKey ?? envVal('GUARDRAIL_API_KEY'),
    guardrailModel: overrides.guardrailModel ?? envVal('GUARDRAIL_MODEL'),
    guardrailBaseUrl:
      overrides.guardrailBaseUrl ?? envVal('GUARDRAIL_BASE_URL'),
    cricketDataApiKey:
      overrides.cricketDataApiKey ?? envVal('CRICKETDATA_API_KEY'),
    cricketDataBaseUrl:
      overrides.cricketDataBaseUrl ??
      process.env.CRICKETDATA_BASE_URL ??
      'https://api.cricapi.com/v1',
    langsmithApiKey: overrides.langsmithApiKey ?? envVal('LANGSMITH_API_KEY'),
    langsmithProject:
      overrides.langsmithProject ?? process.env.LANGSMITH_PROJECT ?? 'krikbuzz-live',
    langsmithEndpoint:
      overrides.langsmithEndpoint ??
      (envVal('LANGSMITH_ENDPOINT') || 'https://aws.api.smith.langchain.com'),
    langsmithAgentId:
      overrides.langsmithAgentId ??
      (envVal('LANGSMITH_AGENT_ID') || 'kwikbuzz'),
    langsmithAgentEnvironment:
      overrides.langsmithAgentEnvironment ??
      (envVal('LANGSMITH_AGENT_ENVIRONMENT') || 'development'),
    langsmithTracing:
      overrides.langsmithTracing ??
      (!isTest &&
        process.env.LANGSMITH_TRACING !== 'false' &&
        Boolean(overrides.langsmithApiKey ?? envVal('LANGSMITH_API_KEY'))),
  };
}
