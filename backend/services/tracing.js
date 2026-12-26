import { Client } from 'langsmith';
import { traceable } from 'langsmith/traceable';

let activeClient = null;
let activeProject = 'krikbuzz-live';
let activeAgentId = 'kwikbuzz';
let activeAgentEnv = 'development';
let activeTracing = false;

export function initLangSmith(config) {
  if (!config?.langsmithTracing || !config?.langsmithApiKey) {
    activeClient = null;
    activeTracing = false;
    process.env.LANGSMITH_TRACING = 'false';
    process.env.LANGCHAIN_TRACING_V2 = 'false';
    return false;
  }

  const endpoint = config.langsmithEndpoint || 'https://aws.api.smith.langchain.com';
  const project = config.langsmithProject || 'krikbuzz-live';
  const agentId = config.langsmithAgentId || 'kwikbuzz';
  const agentEnv = config.langsmithAgentEnvironment || 'development';

  process.env.LANGSMITH_TRACING = 'true';
  process.env.LANGCHAIN_TRACING_V2 = 'true';
  process.env.LANGSMITH_API_KEY = config.langsmithApiKey;
  process.env.LANGSMITH_PROJECT = project;
  process.env.LANGSMITH_ENDPOINT = endpoint;
  process.env.LANGCHAIN_ENDPOINT = endpoint;
  process.env.LANGSMITH_AGENT_ID = agentId;
  process.env.LANGSMITH_AGENT_ENVIRONMENT = agentEnv;
  process.env.LANGSMITH_ENVIRONMENT = agentEnv;
  process.env.LANGSMITH_TRACING_BACKGROUND =
    process.env.LANGSMITH_TRACING_BACKGROUND ?? 'true';
  process.env.LANGCHAIN_CALLBACKS_BACKGROUND =
    process.env.LANGCHAIN_CALLBACKS_BACKGROUND ?? 'true';

  activeProject = project;
  activeAgentId = agentId;
  activeAgentEnv = agentEnv;
  activeTracing = true;
  activeClient = new Client({
    apiUrl: endpoint,
    apiKey: config.langsmithApiKey,
  });

  return true;
}

function sanitizeTraceValue(value, depth = 0, stack = new Set()) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value.query === 'function') return '[PostgresPool]';
  if (typeof value.zadd === 'function' && typeof value.publish === 'function') {
    return '[RedisClient]';
  }
  if (stack.has(value)) return '[Circular]';
  if (depth >= 5) return '[MaxDepth]';

  stack.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeTraceValue(item, depth + 1, stack));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'db' && v && typeof v.query === 'function') {
        out[k] = '[PostgresPool]';
      } else if (k === 'redis' && v && typeof v.zadd === 'function') {
        out[k] = '[RedisClient]';
      } else {
        out[k] = sanitizeTraceValue(v, depth + 1, stack);
      }
    }
    return out;
  } finally {
    stack.delete(value);
  }
}

export function traceSpan(name, runType, fn, { tracingEnabled, tags, metadata } = {}) {
  return async function tracedWrapper(...args) {
    const enabled = tracingEnabled !== undefined ? tracingEnabled : activeTracing;
    if (!enabled) {
      return fn.apply(this, args);
    }

    const wrapped = traceable((...innerArgs) => fn.apply(this, innerArgs), {
      name,
      run_type: runType,
      project_name: activeProject,
      tags: [...new Set([activeAgentId, activeAgentEnv, ...(tags ?? [])])],
      metadata: {
        agent_id: activeAgentId,
        environment: activeAgentEnv,
        ...(metadata ?? {}),
      },
      processInputs: (inputs) => sanitizeTraceValue(inputs),
      processOutputs: (outputs) => sanitizeTraceValue(outputs),
      ...(activeClient ? { client: activeClient } : {}),
      tracingEnabled: true,
    });
    return wrapped(...args);
  };
}

export async function flushLangSmithTraces() {
  if (!activeClient || typeof activeClient.awaitPendingTraceBatches !== 'function') return;
  await activeClient.awaitPendingTraceBatches().catch(() => {});
}
