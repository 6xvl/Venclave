const engines = [
  ['Ollama', 11434, 'chat', 'https://ollama.com/', 'Runs chat models with a local server.'],
  ['LM Studio', 1234, 'chat', 'https://lmstudio.ai/', 'A desktop app for running local chat models.'],
  ['llama.cpp server', 9931, 'chat', 'https://github.com/ggml-org/llama.cpp', 'A lightweight server for GGUF models.'],
  ['vLLM', 8000, 'chat', 'https://docs.vllm.ai/', 'Serves chat models on GPUs.'],
  ['KoboldCpp', 5001, 'chat', 'https://github.com/LostRuins/koboldcpp', 'Runs GGUF models on your PC.'],
  ['Jan', 1337, 'chat', 'https://jan.ai/', 'A desktop app for local chat.'],
  ['text-generation-webui', 5000, 'chat', 'https://github.com/oobabooga/text-generation-webui', 'A web interface and server for text models.'],
  ['Kokoro-FastAPI', 8880, 'voice', 'https://github.com/remsky/Kokoro-FastAPI', 'Makes speech with Kokoro.'],
  ['Speaches', 8000, 'voice', 'https://github.com/speaches-ai/speaches', 'Serves local speech models.'],
].map(([name, port, format, site, about]) => ({ name, address: `http://127.0.0.1:${port}/v1`, format, site, about }));

function sameAddress(a, b) {
  const key = value => {
    try {
      const u = new URL(value);
      return `${u.protocol}//${['localhost', '[::1]', '127.0.0.1'].includes(u.hostname) ? 'loopback' : u.hostname}:${u.port}${u.pathname.replace(/\/+$/, '').replace(/\/v1$/, '')}`;
    } catch { return null; }
  };
  return !!key(a) && key(a) === key(b);
}

async function look(format, saved, ask) {
  const rows = await Promise.all(engines.filter(row => row.format === format && !saved.some(a => sameAddress(a, row.address))).map(async row => {
    try {
      const items = await ask(row.address, AbortSignal.timeout(1000));
      return items.length ? { ...row, items } : null;
    } catch { return null; }
  }));
  return rows.filter(Boolean);
}

module.exports = { engines, sameAddress, look };
