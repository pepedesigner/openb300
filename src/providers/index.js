import { createMockProvider } from './mock.provider.js';
import { createRunPodProvider } from './runpod.provider.js';
import { createLambdaProvider } from './lambda.provider.js';

const PROVIDER_META = [
  { code: 'owned', name: '自营节点（B300 / 专线直连）', kind: 'owned', envKey: 'OWNED_CLUSTER_ENDPOINT', sla: '99.95%', regions: '美西 / 东京 / 新加坡 / 香港 / 法兰克福' },
  { code: 'runpod', name: 'RunPod', kind: 'upstream', envKey: 'RUNPOD_API_KEY', sla: '99.9%', regions: '美西 / 美东 / 法兰克福' },
  { code: 'vastai', name: 'Vast.ai', kind: 'upstream', envKey: 'VASTAI_API_KEY', sla: '99.5%', regions: '美西 / 美东 / 新加坡' },
  { code: 'lambda', name: 'Lambda', kind: 'upstream', envKey: 'LAMBDA_API_KEY', sla: '99.95%', regions: '美西 / 美东 / 东京' },
];

export function createProviders(env = process.env) {
  const mock = createMockProvider();
  const adapters = new Map(PROVIDER_META.map((p) => [p.code, mock]));

  if (env.RUNPOD_API_KEY) {
    adapters.set('runpod', createRunPodProvider({ apiKey: env.RUNPOD_API_KEY }));
  }
  if (env.LAMBDA_API_KEY) {
    adapters.set('lambda', createLambdaProvider({ apiKey: env.LAMBDA_API_KEY, sshKeyName: env.LAMBDA_SSH_KEY_NAME }));
  }

  return {
    forCode(code) {
      return adapters.get(code) || mock;
    },
    register(code, adapter) {
      adapters.set(code, adapter);
    },
    listHealth() {
      return PROVIDER_META.map((p) => {
        const hasEnv = Boolean(env[p.envKey]);
        const customAdapter = adapters.get(p.code) !== mock;
        return {
          code: p.code,
          name: p.name,
          kind: p.kind,
          envKey: p.envKey,
          mode: customAdapter ? 'live-adapter' : hasEnv ? 'env-ready' : 'mock',
          sla: p.sla,
          regions: p.regions,
          status: 'healthy',
        };
      });
    },
  };
}
