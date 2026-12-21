export const IMAGES = [
  { code: 'pytorch', name: 'PyTorch 2.5', desc: 'CUDA 12.4 · 训练 / 微调' },
  { code: 'pytorch-cu128', name: 'PyTorch 2.6 · Blackwell', desc: 'CUDA 12.8 · B300/B200 训练与微调' },
  { code: 'sglang-fp4', name: 'SGLang FP4 · Blackwell', desc: 'CUDA 12.8 · B300/B200 高吞吐推理' },
  { code: 'vllm', name: 'vLLM 推理', desc: 'OpenAI 兼容模型服务' },
  { code: 'comfyui', name: 'ComfyUI', desc: '文生图与工作流' },
  { code: 'ubuntu', name: 'Ubuntu 22.04', desc: '纯净基础环境' },
];

const IMAGE_MAP = new Map(IMAGES.map((image) => [image.code, image]));

export function normalizeImage(code) {
  const key = String(code ?? 'pytorch').trim() || 'pytorch';
  return IMAGE_MAP.get(key) || null;
}
