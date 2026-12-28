// The model server on this PC (llama.cpp, ZLlama, LM Studio). It is asked what it has, so there are no models here.
module.exports = { name: 'Local', title: 'Model server on this PC', url: 'http://127.0.0.1:8088/v1/messages', list: 'http://127.0.0.1:8088/v1/models', runtime: '/props', models: {} };
