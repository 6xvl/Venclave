"""Runs a Python plugin and gives it the module `venclave`. Speaks the messages in process.js."""
import json, os, sys, traceback, types

wire_in = os.fdopen(os.dup(0), "rb")
wire_out = os.fdopen(os.dup(1), "wb")
os.dup2(os.open(os.devnull, os.O_RDONLY), 0)  # input() must not eat messages
os.dup2(2, 1)                                 # nor may anything printed get between them
queue, handlers, timers, answers, tools, ids = [], {}, [], {}, {}, iter(range(1, 1 << 62))


def send(msg):
    wire_out.write(json.dumps(msg).encode() + b"\n")
    wire_out.flush()


def read():
    line = wire_in.readline()
    if not line:
        os._exit(0)  # Venclave is gone
    return json.loads(line)


def call(name, *args):
    me = f"c{next(ids)}"
    send({"id": me, "call": name, "args": args})
    while True:
        m = read()
        if m.get("id") != me or "event" in m:
            queue.append(m)
        elif "error" in m:
            raise RuntimeError(m["error"])
        else:
            return m["result"]


def on(event):
    """@venclave.on("page")"""
    return lambda fn: handlers.setdefault(event, []).append(fn) or fn


def every(seconds):
    """@venclave.every(5)"""
    def add(fn):
        timers.append(fn)
        call("every", seconds, len(timers) - 1)
        return fn
    return add


def notice(about, answered=None):
    """venclave.notice({"type": "question", "title": "Now?", "buttons": ["No", "Yes"]}, print)"""
    me = next(ids)
    call("notice", about, me)
    if answered:
        answers[me] = answered


def tool(name, description, **takes):
    """@venclave.tool("dice", "Rolls a die", sides="number")"""
    def add(fn):
        tools[name] = fn
        call("tool", name, description, takes)
        return fn
    return add


venclave = types.ModuleType("venclave", "What a plugin can do in Claude.")
venclave.on, venclave.every, venclave.notice, venclave.tool = on, every, notice, tool
venclave.log = lambda text: call("log", str(text))
for name in ("css", "js", "get", "set", "setting", "notify", "theme"):
    setattr(venclave, name, lambda *a, _n=name: call(_n, *a))
sys.modules["venclave"] = venclave

path = sys.argv[1]
sys.argv = [path]
sys.path[0] = os.path.dirname(path)


def handle(event, data):
    if event == "start":
        with open(path, "rb") as f:
            exec(compile(f.read(), path, "exec"), {"__name__": "__main__", "__file__": path})
    if event == "timer":
        timers[data]()
    if event == "answer" and data["id"] in answers:
        answers.pop(data["id"])(data["button"])
    if event == "tool" and data["name"] in tools:
        return tools[data["name"]](**data["input"])
    answer = None
    for fn in handlers.get(event, []):
        if event not in ("message", "before", "after"):
            fn()
            continue
        got = fn(data)
        if event == "before" and isinstance(got, str) and got:
            return got  # a no is a no
        if event == "before" and isinstance(got, dict) and got.get("input"):
            data["input"] = got["input"]
        if event == "message" and isinstance(got, str):
            data["text"] = got
        answer = got or answer
    return answer


while True:
    m = queue.pop(0) if queue else read()
    if "event" not in m:
        continue
    try:
        send({"done": m["id"], "result": handle(m["event"], m.get("data"))})
    except BaseException as e:
        traceback.print_exc()
        send({"done": m["id"], "error": f"{type(e).__name__}: {e}"})
    if m["event"] == "stop":
        os._exit(0)
