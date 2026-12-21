const LAMBDA_API_BASE = 'https://cloud.lambdalabs.com/api/v1';

const INSTANCE_TYPE_MAP = {
  b300: 'gpu_1x_b300_sxm6',
  b200: 'gpu_1x_b200_sxm6',
  h200: 'gpu_1x_h200_sxm5',
  h100: 'gpu_1x_h100_sxm5',
  a100: 'gpu_1x_a100_sxm4',
};

const REGION_MAP = {
  'us-west': 'us-west-1',
  'us-east': 'us-east-1',
  'ap-tokyo': 'asia-northeast-1',
  'eu-fra': 'europe-central-1',
};

async function lambdaFetch(apiKey, path, body) {
  const res = await fetch(`${LAMBDA_API_BASE}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Lambda Cloud HTTP ${res.status}`);
  return res.json();
}

export function createLambdaProvider({ apiKey, sshKeyName = 'openb300-default' }) {
  return {
    async provision({ instance, regionCode, gpuCode, instanceName }) {
      const instanceType = INSTANCE_TYPE_MAP[gpuCode] || 'gpu_1x_h100_sxm5';
      const regionName = REGION_MAP[regionCode] || 'us-west-1';
      const payload = await lambdaFetch(apiKey, '/instance-operations/launch', {
        region_name: regionName,
        instance_type_name: instanceType,
        ssh_key_names: [sshKeyName],
        quantity: 1,
        name: `ob3-${instance.id}-${String(instanceName || gpuCode).slice(0, 20)}`,
      });
      const id = payload?.data?.instance_ids?.[0];
      if (!id) throw new Error('Lambda Cloud did not return instance id');
      return {
        externalId: id,
        sshHost: `${id}.lambda.openb300.net`,
        sshPort: 22,
        sshUser: 'ubuntu',
        jupyterUrl: `https://${regionCode}.openb300.net/jupyter/${id}`,
      };
    },
    async start() {
      return true;
    },
    async stop() {
      return true;
    },
    async terminate(row) {
      if (!row.external_id) return true;
      await lambdaFetch(apiKey, '/instance-operations/terminate', { instance_ids: [row.external_id] });
      return true;
    },
  };
}
