// Routes a native Claude Code voice call's answers to the provider selected in the chat.
// The call keeps its native microphone/speech-to-text and event stream. We only buffer the native
// assistant events, put the selected model's text into their existing text fields, and replay them.
(function () {
  var VERSION = 10;
  if (window.__VenclaveVoice && window.__VenclaveVoice.version === VERSION) {
    window.__VenclaveVoice.models = MODELS;
    return;
  }

  var old = window.__VenclaveVoice;
  if (old && old.leave) { old.leave(); old = null; }
  if (old) {
    old.route = old.capture = false;
    if (old.current && old.current.readyState === 1) old.buffered.forEach(function (m) { emitNative(old.current, m); });
    old.current = old.target = null;
    old.models = old.pending = old.buffered = [];
    if (old.waiter) old.waiter(null);
    old.waiter = null;
    while (window.WebSocket.__venclaveVoice) window.WebSocket = Object.getPrototypeOf(window.WebSocket);
    delete window.__VenclaveVoice;
  }

  var listeners = new AbortController();
  var state = window.__VenclaveVoice = {
    version: VERSION,
    models: MODELS,
    current: null,
    target: undefined,
    model: null,
    seen: new Set(),
    history: [],
    pending: null,
    waiter: null,
    seq: 0,
    turn: 0,
    capture: false,
    draining: false,
    buffered: [],
    turnEnded: false,
    answerText: null,
    answerUsed: false,
    tts: null,
    next: function (version) {
      if (version !== VERSION) return null;
      if (this.pending) {
        var request = this.pending;
        this.pending = null;
        return Promise.resolve(request);
      }
      var self = this;
      return new Promise(function (resolve) { self.waiter = resolve; });
    },
    queue: function (request) {
      if (this.waiter) {
        var wake = this.waiter;
        this.waiter = null;
        wake(request);
      } else {
        this.pending = request;
      }
    },
    answer: function (id, text, error) {
      if (!this.capture || id !== this.turn) return;
      this.success = !error && typeof text === 'string' && !!text.trim();
      this.answerText = error ? 'Voice routing failed: ' + error : this.success ? text : 'The selected model returned no text.';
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
      if (this.success) remember('assistant', answer);
      this.success = false;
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
      this.answerText = null;
      var org;
      try { org = new URL(ws.url).searchParams.get('organization_uuid'); } catch (error) {}
      var turn = this.turn;
      this.tts = window.__VenclaveSpeech?.speak(answer, {
        organization: org,
        onstate: function (status, reason) {
          if (status === 'error' && state.current === ws && state.turn === turn) {
            emitNative(ws, { type: 'agent_chat_line', data: { speaker: 'assistant', text: reason, tool_used: true } });
          }
        },
      });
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

  function remember(role, text) {
    var history = state.history;
    var last = history[history.length - 1];
    if (last && last.role === role) text = history.pop().content + '\n' + text;
    text = text.slice(-7960).replace(/^[\uDC00-\uDFFF]/, '').trim();
    if (text) history.push({ role: role, content: text });
    for (var size = history.reduce(function (n, m) { return n + m.content.length + 40; }, 0); size > 8000;) {
      size -= history.shift().content.length + 40;
      if (history.length && history[0].role === 'assistant') size -= history.shift().content.length + 40;
    }
  }

  function releaseNative() {
    var ws = state.current;
    if (!ws || ws.readyState >= 2) return;
    if (state.nativeMode) emitNative(ws, state.nativeMode);
    state.buffered.forEach(function (message) { emitNative(ws, message); });
  }

  function resetCall() {
    if (state.current) state.queue({ cancel: true });
    state.nativeMode = null;
    state.current = state.model = state.answerText = null;
    state.capture = state.draining = state.turnEnded = state.success = false;
    state.buffered = [];
    state.history = [];
    state.seen.clear();
    stopSpeech();
  }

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
    var list = state.models || [], best = null;
    for (var i = 0; i < list.length; i++) {
      var model = list[i];
      if ((name === model.name || name.indexOf(model.name + ' ') === 0) &&
          (!best || model.name.length > best.name.length)) best = model;
    }
    return best ? best.id : null;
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

  function stopSpeech() {
    state.tts?.stop();
    state.tts = null;
  }

  function interceptMessage(ws, event) {
    if (event.__venclaveSynthetic) return;
    var message;
    try { message = JSON.parse(event.data); } catch (error) { return; }
    if (!message || typeof message !== 'object') return;

    if (message.type === 'session_server_initialized' && message.data && message.data.media === 'webrtc') {
      if (state.current === ws || state.target !== undefined) {
        releaseNative();
        resetCall();
        if (state.target) { state.current = ws; state.model = state.target; }
        state.target = undefined;
      }
      return;
    }
    if (state.current !== ws || !state.model) return;

    if (state.draining && isTurnEnd(message)) {
      state.draining = false;
      return;
    }
    if (message.type === 'voice_output_mode_changed' && message.mode === 'speech') {
      state.nativeMode = message;
      if (state.draining) return;
      event.stopImmediatePropagation();
      emitNative(ws, { type: 'voice_output_mode_changed', mode: 'text', source: 'client' });
      return;
    }
    if (message.type === 'agent_chat_line' && message.data && message.data.speaker === 'user') {
      var text = typeof message.data.text === 'string' && message.data.text.trim();
      var uuid = message.data.message_uuid;
      if (!text || (uuid && state.seen.has(uuid))) return;
      stopSpeech();
      if (uuid) state.seen.add(uuid);
      remember('user', text);
      if (state.draining) return;
      // Without a proven user ID on assistant events, pass through until the next end marker.
      if (state.capture && !state.turnEnded) {
        state.capture = false;
        state.draining = true;
        state.queue({ cancel: true });
        releaseNative();
        state.buffered = [];
        return;
      }
      if (state.nativeMode) emitNative(ws, { type: 'voice_output_mode_changed', mode: 'text', source: 'client' });
      state.capture = true;
      state.buffered = [];
      state.turnEnded = false;
      state.answerText = null;
      state.answerUsed = state.success = false;
      state.turn = 'v10:' + (++state.seq);
      state.queue({ id: state.turn, messages: state.history.slice(), model: state.model });
      return;
    }
    if (!state.capture || !isAssistantEvent(message)) return;

    event.stopImmediatePropagation();
    state.buffered.push(message);
    if (isTurnEnd(message)) state.turnEnded = true;
    if (state.answerText !== null && state.turnEnded) state.flush();
  }

  var NativeWS = window.WebSocket;
  class VoiceWebSocket extends NativeWS {
    constructor() {
      super(...arguments);
      var ws = this;
      if (ws.url?.startsWith('wss://claude.ai/api/ws/text_to_speech/')) return;
      var message = function (event) { interceptMessage(ws, event); };
      ws.addEventListener('message', message, { signal: listeners.signal });
      ws.addEventListener('close', function () {
        ws.removeEventListener('message', message);
        if (state.current === ws) resetCall();
      }, { once: true, signal: listeners.signal });
    }
  }
  window.WebSocket = VoiceWebSocket;
  document.addEventListener('click', rememberTarget, { capture: true, signal: listeners.signal });
  state.leave = function () {
    releaseNative();
    resetCall();
    listeners.abort();
    if (window.WebSocket === VoiceWebSocket) window.WebSocket = NativeWS;
    if (state.waiter) state.waiter(null);
    state.waiter = null;
    delete window.__VenclaveVoice;
  };
})();
