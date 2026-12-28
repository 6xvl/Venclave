// Routes a native Claude Code voice call's answers to the provider selected in the chat.
// The call keeps its native microphone/speech-to-text and event stream. We only buffer the native
// assistant events, put the selected model's text into their existing text fields, and replay them.
(function () {
  var VERSION = 9;
  if (window.__VenclaveVoice && window.__VenclaveVoice.version === VERSION) {
    window.__VenclaveVoice.models = MODELS;
    document.addEventListener('click', function (event) {
      var node = event.target;
      var button = node && node.closest ? node.closest('button') : null;
      if (!button || (button.getAttribute('aria-label') || '') !== 'Talk to Claude') return;
      var pane = button.closest('[data-session-id]') || button.closest('.epitaxy-prompt');
      var selector = pane && pane.querySelector('[data-testid=epitaxy-cds-model-selector]');
      var label = selector && selector.getAttribute('aria-label');
      var name = label && label.replace(/^Model:\s*/, '');
      var list = window.__VenclaveVoice.models || [];
      for (var i = 0; i < list.length; i++) {
        if (name && (name === list[i].name || name.indexOf(list[i].name) === 0)) {
          window.__VenclaveVoice.target = list[i].id;
          return;
        }
      }
    }, true);
    return;
  }
  if (window.__VenclaveVoice) {
    var base = window.WebSocket;
    while (base && base.__venclaveVoice) base = Object.getPrototypeOf(base);
    if (base) window.WebSocket = base;
    delete window.__VenclaveVoice;
  }

  var state = window.__VenclaveVoice = {
    version: VERSION,
    models: MODELS,
    current: null,
    target: null,
    route: false,
    userUuid: null,
    pending: [],
    waiter: null,
    seq: 0,
    capture: false,
    buffered: [],
    turnEnded: false,
    answerText: null,
    answerUsed: false,
    tts: null,
    next: function () {
      if (this.pending.length) return Promise.resolve(this.pending.shift());
      var self = this;
      return new Promise(function (resolve) { self.waiter = resolve; });
    },
    queue: function (request) {
      if (this.waiter) {
        var wake = this.waiter;
        this.waiter = null;
        wake(request);
      } else {
        this.pending.push(request);
      }
    },
    answer: function (id, text, error) {
      var answer = error ? 'Voice routing failed: ' + error : text;
      if (!answer) answer = 'The selected model returned no text.';
      this.answerText = answer;
      this.answerUsed = false;
      if (this.turnEnded) this.flush();
    },
    flush: function () {
      var ws = this.current;
      if (!ws) return;
      var events = this.buffered;
      this.buffered = [];
      this.capture = false;
      this.turnEnded = false;
      var answer = this.answerText;
      for (var i = 0; i < events.length; i++) {
        replaceAnswer(events[i], this.answerText, this.answerUsed);
        if (messageType(events[i]) === 'message_sse') {
          var event = events[i].event;
          if (event && event.type === 'content_block_delta' && event.data && event.data.delta &&
              event.data.delta.type === 'text_delta' && event.data.delta.text !== undefined) {
            this.answerUsed = true;
          }
        }
        emitNative(ws, events[i]);
      }
      speakNative(answer);
    },
    simulate: function (text) {
      if (!this.target) return false;
      this.capture = true;
      this.buffered = [];
      this.turnEnded = false;
      this.answerText = null;
      this.answerUsed = false;
      this.queue({ id: ++this.seq, text: text, model: this.target });
      return true;
    },
    testNative: function (events, text) {
      this.capture = true;
      this.buffered = [];
      this.turnEnded = false;
      this.answerText = text || 'TEST_REPLY';
      this.answerUsed = false;
      for (var i = 0; i < events.length; i++) {
        var message = events[i];
        this.buffered.push(message);
        if (isTurnEnd(message)) this.turnEnded = true;
      }
      this.flush();
    },
  };

  function messageType(message) { return message && message.type; }

  function isTurnEnd(message) {
    return message && message.type === 'agent_chat_line' && message.data && message.data.speaker === 'assistant';
  }

  function isAssistantEvent(message) {
    if (message.type === 'message_sse') return true;
    if (message.type === 'agent_chat_line' && message.data && message.data.speaker === 'assistant') return true;
    if (message.type === 'message_complete' && message.data && message.data.sender && message.data.sender !== 'human') return true;
    return false;
  }

  function replaceAnswer(message, answer, used) {
    if (!answer) return;
    if (message.type === 'message_sse') {
      var event = message.event;
      if (!event || !event.data || !event.data.delta || event.data.delta.type !== 'text_delta') return;
      event.data.delta.text = used ? '' : answer;
      return;
    }
    if (message.type === 'agent_chat_line' && message.data && message.data.speaker === 'assistant') {
      message.data.text = answer;
      message.data.tool_used = true;
      return;
    }
    if (message.type === 'message_complete' && message.data && message.data.sender && message.data.sender !== 'human') {
      if (Array.isArray(message.data.content)) {
        for (var i = 0; i < message.data.content.length; i++) {
          if (message.data.content[i] && message.data.content[i].type === 'text') message.data.content[i].text = answer;
        }
      }
    }
  }

  function modelId(label) {
    if (!label) return null;
    var name = label.replace(/^Model:\s*/, '');
    var list = state.models || [];
    for (var i = 0; i < list.length; i++) {
      if (name === list[i].name || name.indexOf(list[i].name) === 0) return list[i].id;
    }
    return null;
  }

  function targetFromButton(button) {
    var pane = button.closest('[data-session-id]') || button.closest('.epitaxy-prompt');
    var selector = pane && pane.querySelector('[data-testid=epitaxy-cds-model-selector]');
    return selector ? modelId(selector.getAttribute('aria-label')) : null;
  }

  function rememberTarget(event) {
    var node = event.target;
    var button = node && node.closest ? node.closest('button') : null;
    if (!button || (button.getAttribute('aria-label') || '') !== 'Talk to Claude') return;
    state.target = targetFromButton(button);
  }

  function emitNative(ws, message) {
    var event = new MessageEvent('message', { data: JSON.stringify(message) + '\n' });
    event.__venclaveSynthetic = true;
    ws.dispatchEvent(event);
  }

  function ttsUrl() {
    var org = '';
    try { org = localStorage.getItem('shell:org') || ''; } catch (error) {}
    if (!org && state.current && state.current.url) {
      var match = /[?&]organization_uuid=([^&]+)/.exec(state.current.url);
      if (match) org = decodeURIComponent(match[1]);
    }
    if (!org) return null;
    return 'wss://claude.ai/api/ws/text_to_speech/text_stream?output_format=opus_48000_32&voice=buttery&tts_speed=1.00&client_platform=desktop_app&organization_uuid=' + encodeURIComponent(org) + '&speech_backend=claudeai-speech';
  }

  function stopNative() {
    var tts = state.tts;
    if (!tts) return;
    state.tts = null;
    try { if (tts.ws && tts.ws.readyState < 2) tts.ws.close(); } catch (error) {}
    try { if (tts.decoder && tts.decoder.state !== 'closed') tts.decoder.close(); } catch (error) {}
    for (var i = 0; i < tts.nodes.length; i++) {
      try { tts.nodes[i].stop(); } catch (error) {}
    }
    try { if (tts.ctx && tts.ctx.state !== 'closed') tts.ctx.close(); } catch (error) {}
  }

  function speakNative(text) {
    stopNative();
    if (!text || typeof AudioDecoder !== 'function') return;
    var url = ttsUrl();
    if (!url) return;
    var Socket = NativeWS || window.WebSocket;
    var tts = { ws: null, decoder: null, ctx: null, nodes: [], nextAt: 0 };
    state.tts = tts;
    try {
      tts.ctx = new (window.AudioContext || window.webkitAudioContext)();
      tts.decoder = new AudioDecoder({
        output: function (audio) {
          try {
            if (!tts.ctx || tts.ctx.state === 'closed') { audio.close(); return; }
            var buffer = tts.ctx.createBuffer(audio.numberOfChannels, audio.numberOfFrames, audio.sampleRate);
            for (var channel = 0; channel < audio.numberOfChannels; channel++) {
              audio.copyTo(buffer.getChannelData(channel), { planeIndex: channel, format: 'f32-planar' });
            }
            var source = tts.ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(tts.ctx.destination);
            var at = Math.max(tts.ctx.currentTime, tts.nextAt);
            source.start(at);
            tts.nextAt = at + buffer.duration;
            tts.nodes.push(source);
            source.onended = function () {
              var index = tts.nodes.indexOf(source);
              if (index >= 0) tts.nodes.splice(index, 1);
            };
            audio.close();
          } catch (error) {
            try { audio.close(); } catch (ignored) {}
          }
        },
        error: function () {},
      });
      tts.decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
      tts.ws = new Socket(url);
      tts.ws.binaryType = 'arraybuffer';
      var timestamp = 0;
      tts.ws.onopen = function () {
        if (state.tts !== tts) return;
        try {
          tts.ws.send(JSON.stringify({ type: 'text_chunk', text: text }));
          tts.ws.send(JSON.stringify({ type: 'close_stream' }));
        } catch (error) {}
        try { tts.ctx.resume(); } catch (error) {}
      };
      tts.ws.onmessage = function (event) {
        if (state.tts !== tts) return;
        if (typeof event.data === 'string') {
          try {
            if (JSON.parse(event.data).type === 'SpeechComplete') {
              try { tts.decoder.flush().catch(function () {}); } catch (error) {}
              try { tts.ws.close(); } catch (error) {}
            }
          } catch (error) {}
          return;
        }
        try {
          tts.decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: timestamp, duration: 20000, data: event.data }));
          timestamp += 20000;
        } catch (error) {}
      };
      tts.ws.onclose = function () {
        try { tts.decoder.flush().catch(function () {}); } catch (error) {}
      };
      tts.ws.onerror = function () {
        if (state.tts === tts) stopNative();
      };
    } catch (error) {
      stopNative();
    }
  }

  function interceptMessage(ws, event) {
    if (event.__venclaveSynthetic) return;
    var message;
    try { message = JSON.parse(event.data); } catch (error) { return; }
    if (!message || typeof message !== 'object') return;

    if (message.type === 'session_server_initialized' && message.data && message.data.media === 'webrtc') {
      state.current = ws;
      state.route = !!state.target;
      if (!state.route) return;
    }
    if (!state.current || state.current !== ws || !state.route) return;

    if (message.type === 'voice_output_mode_changed' && message.mode === 'speech') {
      event.stopImmediatePropagation();
      emitNative(ws, { type: 'voice_output_mode_changed', mode: 'text', source: 'client' });
      return;
    }
    if (message.type === 'agent_chat_line' && message.data && message.data.speaker === 'user') {
      state.userUuid = message.data.message_uuid || null;
      state.capture = true;
      state.buffered = [];
      state.turnEnded = false;
      state.answerText = null;
      state.answerUsed = false;
      if (message.data.text) state.queue({ id: ++state.seq, text: message.data.text, model: state.target });
      return;
    }
    if (!state.capture || !isAssistantEvent(message)) return;

    event.stopImmediatePropagation();
    state.buffered.push(message);
    if (isTurnEnd(message)) state.turnEnded = true;
    if (state.answerText !== null && state.turnEnded) state.flush();
  }

  var NativeWS = window.WebSocket;
  if (NativeWS && !NativeWS.__venclaveVoice) {
    class VoiceWebSocket extends NativeWS {
      constructor() {
        super(...arguments);
        var ws = this;
        this.addEventListener('message', function (event) { interceptMessage(ws, event); });
        this.addEventListener('close', function () {
          if (state.current === ws) {
            state.current = null;
            state.route = false;
            state.capture = false;
            stopNative();
            try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (error) {}
          }
        });
      }
    }
    VoiceWebSocket.__venclaveVoice = true;
    window.WebSocket = VoiceWebSocket;
  }

  document.addEventListener('click', rememberTarget, true);
  if (window.__VenclaveProviders) {
    var oldLeave = window.__VenclaveProviders.leave;
    window.__VenclaveProviders.leave = function () {
      document.removeEventListener('click', rememberTarget, true);
      stopNative();
      if (oldLeave) oldLeave.call(window.__VenclaveProviders);
    };
  }
})();
