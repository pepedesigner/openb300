const RUNPOD_API_URL = 'https://api.runpod.io/graphql';

const GPU_TYPE_MAP = {
  b300: 'NVIDIA B300 SXM',
  b200: 'NVIDIA B200',
  h200: 'NVIDIA H200 SXM',
  h100: 'NVIDIA H100 80GB HBM3',
  a100: 'NVIDIA A100 80GB PCIe',
  l40s: 'NVIDIA L40S',
  rtx5090: 'NVIDIA GeForce RTX 5090',
  rtx4090: 'NVIDIA GeForce RTX 4090',
  rtx3090: 'NVIDIA GeForce RTX 3090',
};

const IMAGE_MAP = {
  'pytorch-cu128': 'runpod/pytorch:2.6.0-py3.11-cuda12.8.0-devel-ubuntu22.04',
  'sglang-fp4': 'lmsysorg/sglang:latest',
  pytorch: 'runpod/pytorch:2.4.0-py3.11-cuda12.4.1-devel-ubuntu22.04',
  vllm: 'vllm/vllm-openai:latest',
  comfyui: 'runpod/stable-diffusion:comfyui-latest',
  ubuntu: 'runpod/base:0.6.2-cuda12.4.1',
};

async function graphql(apiKey, query, variables) {
  const res = await fetch(`${RUNPOD_API_URL}?api_key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`RunPod HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors[0].message || 'RunPod API error');
  return json.data;
}

export function createRunPodProvider({ apiKey }) {
  return {
    async provision({ instance, regionCode, gpuCode, image, instanceName }) {
      const gpuTypeId = GPU_TYPE_MAP[gpuCode] || 'NVIDIA GeForce RTX 4090';
      const imageName = IMAGE_MAP[image] || IMAGE_MAP.pytorch;
      const query = `
        mutation PodDeploy($input: PodFindAndDeployOnDemandInput!) {
          podFindAndDeployOnDemand(input: $input) {
            id
            machineId
          }
        }
      `;
      const data = await graphql(apiKey, query, {
        input: {
          cloudType: 'ALL',
          gpuCount: 1,
          volumeInGb: 100,
          containerDiskInGb: 40,
          gpuTypeId,
          name: `ob3-${instance.id}-${String(instanceName || gpuCode).slice(0, 20)}`,
          imageName,
          ports: '8888/http,22/tcp',
        },
      });
      const podId = data?.podFindAndDeployOnDemand?.id;
      if (!podId) throw new Error('RunPod did not return pod id');
      return {
        externalId: podId,
        sshHost: `${podId}-ssh.runpod.io`,
        sshPort: 22,
        sshUser: 'root',
        jupyterUrl: `https://${podId}-8888.proxy.runpod.net/?region=${regionCode}`,
      };
    },
    async start(row) {
      if (!row.external_id) return true;
      await graphql(apiKey, 'mutation($id: String!) { podResume(input: { podId: $id, gpuCount: 1 }) { id } }', { id: row.external_id });
      return true;
    },
    async stop(row) {
      if (!row.external_id) return true;
      await graphql(apiKey, 'mutation($id: String!) { podStop(input: { podId: $id }) { id } }', { id: row.external_id });
      return true;
    },
    async terminate(row) {
      if (!row.external_id) return true;
      await graphql(apiKey, 'mutation($id: String!) { podTerminate(input: { podId: $id }) }', { id: row.external_id });
      return true;
    },
  };
}
