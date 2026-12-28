"""One address for model requests from both apps, on 127.0.0.1:8113. Logins pass through and are never stored or logged.

    Codex  -> /v1/responses: Claude models go to the official `claude` CLI, the rest on to OpenAI byte for byte.
    Claude -> /v1/messages:  GPT models go to the official `codex` CLI, the rest on to Anthropic byte for byte.

    python claude_bridge.py
    python claude_bridge.py --selftest

ponytail: a borrowed model answers only. Claude here has no tools, Codex here is read-only, tool calls aren't translated,
and the reply arrives as one chunk. Translate tool calls and stream partial text when this graduates from a proof.
"""
import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from compression import zstd
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8113
PAGE = "https://claude.ai"  # what the app shows, and where its page reads pictures from
MODELS = {"haiku", "sonnet", "opus"}
TIMEOUT_S = 600
MAX_BODY = 128 << 20
CHATGPT_UPSTREAM = "https://chatgpt.com/backend-api/codex"
API_UPSTREAM = "https://api.openai.com/v1"
ANTHROPIC_UPSTREAM = "https://api.anthropic.com"
GPT_MODEL = re.compile(r"^gpt-[A-Za-z0-9._-]{1,40}$")  # also what makes it safe on cmd's command line
IMAGE_MCP = re.compile(r"gemini.?image|higgsfield|imagen|dall.?e|image.?gen|generat.{0,12}image|image.{0,12}generat", re.I)
GPT_IMAGE_MODEL = "gpt-6-astra"  # Codex model used when a Claude turn borrows native image generation
# A Claude turn can borrow GPT's image_generation (Anthropic has none), but only when it asks for a NEW picture:
# "draw me a red fox picture", "generate images of cats". "make the icon bigger", "create the photo upload endpoint"
# and "create an image gallery" are work for Claude, so between the verb and the picture there may be no "the" or the
# like, and after it nothing but the end or a word that describes it.
IMAGE_WANT = re.compile(
    r"\b(?:generate|create|make|draw|paint|render|design|sketch|produce)\s+(?:(?:me|us)\s+)?"
    r"(?:(?!(?:the|this|that|these|those|my|our|your|his|her|its|their|all|every|each|to|for|of|in|on|at|and|or|with|from|which|where|it|sure)\b)"
    r"[\w'-]+,?\s+){0,6}?"
    r"(?:image|picture|photo|logo|icon|artwork|illustration|wallpaper|drawing|painting|avatar|poster)s?\b"
    r"(?=\s*(?:$|[.,;:!?\n)]|\b(?:of|for|with|showing|that|which|where|in|on|to|like|as|about|from|featuring|please|and|based|using"
    r"|called|named|titled|saying|depicting|announcing|advertising|celebrating|inspired)\b))", re.I)
IMAGE_WANT_SKIP = re.compile(r"\bhow (to|do|can)\b|\bexplain\b|\b(in|with|using) (python|javascript|typescript|js|java|c\+\+|rust|code|css|svg|html|canvas)\b|\bfunction\b"
                             r"|\b(docker\w*|podman|kubernetes|registry|iso|vm|bootable|firmware|(disk|container|system|recovery|backup) images?)\b", re.I)
SOURCE_FILE = re.compile(r"[\w-]\.(py|js|jsx|ts|tsx|rs|go|lua|luau|cs|cpp|c|h|java|kt|css|scss|html|vue|svelte|json|toml|ya?ml|md|sh|ps1|sql|blood)\b", re.I)
# "find the bug in the png export" is no wish to see the newest picture.
CODE_TALK = re.compile(r"\b(fix|debug|refactor|implement|compile|build|test|commit|import|export|bug|error|code|component|css|html)\b", re.I)


def wants_image(prompt: str) -> bool:
    return (bool(prompt) and bool(IMAGE_WANT.search(prompt)) and not IMAGE_WANT_SKIP.search(prompt)
            and not SOURCE_FILE.search(prompt))


WORKING_DIR = re.compile(r"Primary working directory: (.+)")
SYSTEM_REMINDER = re.compile(r"<system-reminder>.*?</system-reminder>", re.S)
NOT_FORWARDED = {"host", "content-length", "connection", "accept-encoding", "transfer-encoding", "upgrade"}

# Media probe: a GPT turn asking to show a local clip/picture comes back as an assistant image/video block
# (rendered inline by the PagePatches plugin), not via Codex.
SHOW = re.compile(r"\b(show|display|play|watch|see|open|find|grab|pull up)\b", re.I)
MEDIA_DIRS = {"video": os.path.expanduser(r"~\Videos"), "image": os.path.expanduser(r"~\Pictures")}
MEDIA_EXT = {"video": (".mp4", ".webm", ".mov", ".mkv"), "image": (".png", ".jpg", ".jpeg", ".webp", ".gif")}
MEDIA_MIME = {".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mkv": "video/x-matroska",
              ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}
MEDIA_CAP = 512 << 20  # the bytes stream from /media and never enter the context, so this only bounds what the browser blobs
MEDIA_STORE = os.path.expanduser(r"~\.claude\bridge_media.json")  # survives restarts so old chat URLs keep working
try:
    MEDIA_REGISTRY: dict[str, str] = json.load(open(MEDIA_STORE))
except Exception:
    MEDIA_REGISTRY = {}
# random id -> file path; the bytes are served from /media/<id>, never put in the chat.
# ponytail: unbounded {id: path} map, entries are tiny strings only the local user's "show me X" adds. Prune if it ever matters.

# Generated images are kept (final frames only) so the app's Library/gallery can list them across restarts.
GALLERY_DIR = os.path.expanduser(r"~\.claude\bridge_images")
GALLERY_FILE = os.path.expanduser(r"~\.claude\bridge_gallery.json")
try:
    GALLERY: list = json.load(open(GALLERY_FILE))
except Exception:
    GALLERY = []
for _e in GALLERY:   # re-serve kept images from /media after a restart
    _p = os.path.join(GALLERY_DIR, _e.get("file", ""))
    if os.path.isfile(_p):
        MEDIA_REGISTRY[_e["id"]] = _p


def upstream_url(path: str, signed_in_with_chatgpt: bool) -> str:
    if path.startswith("/v1/messages"):
        return ANTHROPIC_UPSTREAM + path
    return (CHATGPT_UPSTREAM if signed_in_with_chatgpt else API_UPSTREAM) + path.removeprefix("/v1")


def decoded(data: bytes, encoding: str | None) -> bytes:
    return zstd.decompress(data) if encoding == "zstd" else data


def transcript(items: list | str) -> str:
    """Codex resends the whole conversation on every request, so it becomes one prompt."""
    if isinstance(items, str):
        return items
    lines = []
    for item in items:
        if item.get("type", "message") != "message" or item.get("role") not in ("user", "assistant"):
            continue
        content = item.get("content", "")
        text = content if isinstance(content, str) else "\n".join(part.get("text", "") for part in content if "text" in part)
        # Codex prepends its own environment notes as user messages; they describe tools Claude doesn't have here.
        if text.lstrip().startswith(("<environment_context>", "<user_instructions>", "<permissions")):
            continue
        lines.append((item["role"], text))
    if len(lines) == 1:
        return lines[0][1]
    return "\n\n".join(f"{role.upper()}: {text}" for role, text in lines)


def messages_prompt(messages: list) -> str:
    """Claude Code resends the conversation too. Its tool calls mean nothing to Codex, so only the words are kept."""
    lines = []
    for message in messages:
        content = message.get("content", "")
        blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
        text = "\n".join(block.get("text", "") for block in blocks if block.get("type") == "text")
        text = SYSTEM_REMINDER.sub("", text).strip()
        if text:
            lines.append((message.get("role", "user"), text))
    if len(lines) == 1:
        return lines[0][1]
    return "\n\n".join(f"{role.upper()}: {text}" for role, text in lines)


def last_user_text(messages: list) -> str:
    for message in reversed(messages):
        if message.get("role") != "user":
            continue
        content = message.get("content", "")
        blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
        text = "\n".join(block.get("text", "") for block in blocks if block.get("type") == "text")
        return SYSTEM_REMINDER.sub("", text).strip()
    return ""


def find_media(prompt: str) -> str | None:
    """A 'show me the X' request -> assistant markdown pointing at /media/<id>, else None.

    The chat carries only the short URL. The observer in 20-page-patches.js fetches the bytes from the
    bridge and swaps the <img> for a blob image or the Media Chrome player. No file bytes enter the context.
    """
    if not SHOW.search(prompt) or CODE_TALK.search(prompt) or SOURCE_FILE.search(prompt):
        return None
    low = prompt.lower()
    kind = ("video" if any(w in low for w in ("video", "clip", "movie", "mp4", "footage", "recording"))
            else "image" if any(w in low for w in ("image", "picture", "photo", "screenshot", "png", "jpg")) else None)
    root = MEDIA_DIRS.get(kind or "")
    if not kind or not os.path.isdir(root):
        return None
    files = [os.path.join(dp, n) for dp, _, names in os.walk(root) for n in names
             if n.lower().endswith(MEDIA_EXT[kind]) and os.path.getsize(os.path.join(dp, n)) <= MEDIA_CAP]
    if not files:
        return None
    named = [f for f in files if len(os.path.splitext(os.path.basename(f))[0]) >= 4
             and os.path.splitext(os.path.basename(f))[0].lower() in low]
    chosen = named[0] if named else max(files, key=os.path.getmtime)
    name = os.path.basename(chosen)
    mid = uuid.uuid4().hex
    MEDIA_REGISTRY[mid] = chosen  # serve the bytes on demand; the chat only carries the short URL, not megabytes of base64
    try:
        json.dump(MEDIA_REGISTRY, open(MEDIA_STORE, "w"))
    except OSError:
        pass
    # a LINK, not an image: the app gates external (http) images behind a "Show Image" click, but links render inline.
    return f"Here is {name} from your {os.path.basename(root)} folder:\n\n[{name}](http://127.0.0.1:{PORT}/media/{mid})"


def working_dir(system: list | str | None) -> str:
    text = system if isinstance(system, str) else " ".join(block.get("text", "") for block in system or [])
    found = WORKING_DIR.search(text)
    folder = found.group(1).strip() if found else ""
    return folder if os.path.isdir(folder) else os.path.expanduser("~")


def message_events(model: str, text: str) -> list[tuple[str, dict]]:
    message = {"id": f"msg_{uuid.uuid4().hex}", "type": "message", "role": "assistant", "model": model, "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 0, "output_tokens": 0}}
    return [
        ("message_start", {"message": message}),
        ("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}),
        ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": text}}),
        ("content_block_stop", {"index": 0}),
        ("message_delta", {"delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 0}}),
        ("message_stop", {}),
    ]


# ---- GPT translation layer: Claude app (Anthropic Messages) <-> ChatGPT Codex (Responses API) ----
# The door: the ONLY place that authors a Codex Responses request (URL + our token). Everything else
# translates shapes. from_claude streams through it so GPT runs in the app's harness with the app's tools.
CODEX_RESPONSES = CHATGPT_UPSTREAM + "/responses"


def codex_stream(body: dict, session_id: str):
    """POST to the Codex Responses API with our ChatGPT token; yield each parsed SSE event dict.

    Raises RuntimeError on an HTTP error (surfaced to the user as assistant text by responses_to_anthropic).
    Token is read fresh each call so the codex CLI's own refreshes are picked up.
    ponytail: no refresh here; on 401 the error tells the user to run `codex` once. Add a refresh_token flow if it bites.
    """
    auth = json.load(open(os.path.expanduser(r"~\.codex\auth.json")))
    tok = auth["tokens"]
    headers = {"Authorization": f"Bearer {tok['access_token']}", "chatgpt-account-id": tok["account_id"],
               "OpenAI-Beta": "responses=experimental", "originator": "codex_cli_rs", "session_id": session_id,
               "Content-Type": "application/json", "Accept": "text/event-stream"}
    req = urllib.request.Request(CODEX_RESPONSES, data=json.dumps(body).encode(), method="POST", headers=headers)
    try:
        resp = urllib.request.urlopen(req, timeout=TIMEOUT_S)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Codex API {e.code}: {e.read().decode('utf-8', 'replace')[:300]}")
    try:
        for raw in resp:
            line = raw.decode("utf-8", "replace").strip()
            if line.startswith("data:"):
                chunk = line[5:].strip()
                if chunk and chunk != "[DONE]":
                    try:
                        yield json.loads(chunk)
                    except ValueError:
                        pass
    finally:
        resp.close()   # client disconnect abandons this generator; don't leak the upstream connection to GC


# Native image generation: GPT's own image_generation tool streams partial frames (blurred -> sharp), the same
# progressive reveal the ChatGPT app shows. Each frame is saved and served from /media; the observer in
# 20-page-patches.js sharpens one <img> per slot. A frame is carried as a markdown link the observer swaps.
IMG_DIR = os.path.join(tempfile.gettempdir(), "bridge_imggen")
PARTIAL_TTL = 600  # s; a partial frame is consumed during the ~2 s reveal, then dead. Sweep old ones so temp + registry don't grow.


def sweep_partials() -> None:
    try:
        names = os.listdir(IMG_DIR)
    except OSError:
        return
    now = time.time()
    for name in names:
        p = os.path.join(IMG_DIR, name)
        try:
            if now - os.path.getmtime(p) > PARTIAL_TTL:
                os.remove(p)
                MEDIA_REGISTRY.pop(os.path.splitext(name)[0], None)
        except OSError:
            pass


def register_b64(b64: str, keep: bool = False) -> str:
    data = base64.b64decode(b64)
    ext = ".png" if data[:8] == b"\x89PNG\r\n\x1a\n" else ".jpg"
    mid = uuid.uuid4().hex
    fname = mid + ext
    dirp = GALLERY_DIR if keep else IMG_DIR   # keep=final image (survives in the Library); else a throwaway partial
    if not keep:
        sweep_partials()   # bound the temp dir + registry: drop partials from prior generations
    os.makedirs(dirp, exist_ok=True)
    path = os.path.join(dirp, fname)
    with open(path, "wb") as f:
        f.write(data)
    MEDIA_REGISTRY[mid] = path
    if keep:
        GALLERY.insert(0, {"id": mid, "file": fname, "ts": int(time.time())})
        try:
            json.dump(GALLERY[:500], open(GALLERY_FILE, "w"))
        except OSError:
            pass
    return mid


def _frame_block(index: int, b64: str, slot: str, progress: int, final: bool) -> list:
    mid = register_b64(b64, keep=final)   # the final image is kept for the Library; partials are throwaway
    link = f"[imggen](http://127.0.0.1:{PORT}/media/{mid}?slot={slot}&progress={progress}&final={1 if final else 0})"
    return [
        ("content_block_start", {"index": index, "content_block": {"type": "text", "text": ""}}),
        ("content_block_delta", {"index": index, "delta": {"type": "text_delta", "text": link}}),
        ("content_block_stop", {"index": index}),
    ]


def system_text(system) -> str:
    if isinstance(system, str):
        return system
    return "\n".join(b.get("text", "") for b in system or [] if isinstance(b, dict))


def _msg_item(role: str, text: str) -> dict:
    kind = "output_text" if role == "assistant" else "input_text"
    return {"type": "message", "role": role, "content": [{"type": kind, "text": text}]}


def _tool_result_text(content) -> str:
    if isinstance(content, str):
        return content
    return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")


def anthropic_input_to_responses(messages: list) -> list:
    """Anthropic message blocks (text / tool_use / tool_result) -> Responses input items, order preserved."""
    out = []
    for m in messages:
        role = "assistant" if m.get("role") == "assistant" else "user"  # Responses input allows only user/assistant
        content = m.get("content", "")
        blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
        buf = []
        for b in blocks:
            bt = b.get("type")
            if bt == "text":
                buf.append(b.get("text", ""))
            elif bt == "tool_use":
                if "".join(buf):
                    out.append(_msg_item(role, "".join(buf)))
                buf = []
                out.append({"type": "function_call", "call_id": b.get("id"), "name": b.get("name"),
                            "arguments": json.dumps(b.get("input", {}))})
            elif bt == "tool_result":
                if "".join(buf):
                    out.append(_msg_item(role, "".join(buf)))
                buf = []
                out.append({"type": "function_call_output", "call_id": b.get("tool_use_id"),
                            "output": _tool_result_text(b.get("content", ""))})
        if "".join(buf):
            out.append(_msg_item(role, "".join(buf)))
    return out


def anthropic_tools_to_responses(tools) -> list:
    return [{"type": "function", "name": t.get("name"), "description": t.get("description", ""),
             "parameters": t.get("input_schema", {"type": "object", "properties": {}})} for t in tools or []]


def to_responses_body(model: str, system, messages: list, tools) -> dict:
    # Responses API (gpt-6) rejects role:"system" in input; fold any such turn into instructions instead.
    instructions = system_text(system)
    convo, extra = [], []
    for m in messages:
        if m.get("role") == "system":
            c = m.get("content", "")
            extra.append(c if isinstance(c, str) else _tool_result_text(c))
        else:
            convo.append(m)
    if extra:
        instructions = (instructions + "\n\n" + "\n\n".join(extra)).strip()
    # native image_generation (streams partial frames) is always offered so "make me an image" uses GPT's own
    # generator with the ChatGPT-style progressive reveal. Competing image-MCP tools (gemini, higgsfield) are
    # dropped so native wins; everything else (Read/Edit/Bash/...) passes through untouched.
    func_tools = [t for t in anthropic_tools_to_responses(tools)
                  if not IMAGE_MCP.search((t.get("name") or "") + " " + (t.get("description") or ""))]
    all_tools = func_tools + [{"type": "image_generation", "partial_images": 3, "size": "auto"}]
    return {"model": model, "instructions": instructions,
            "input": anthropic_input_to_responses(convo),
            "tools": all_tools, "tool_choice": "auto", "stream": True, "store": False}


def imagegen_events(model: str, prompt: str):
    """A Claude turn asking for an image -> the same Codex image_generation stream GPT uses, echoed under `model`.

    Only the prompt crosses over (no prior turns), so "make an image of that" loses context; name the subject.
    Billed to the ChatGPT plan. The observer in 20-page-patches.js reveals the frames the same way for any model.
    """
    body = {"model": GPT_IMAGE_MODEL, "instructions": "Generate the image the user describes. Return only the image.",
            "input": [{"type": "message", "role": "user", "content": [{"type": "input_text", "text": prompt}]}],
            "tools": [{"type": "image_generation", "partial_images": 3, "size": "auto"}],
            "tool_choice": "auto", "stream": True, "store": False}
    return responses_to_anthropic(model, codex_stream(body, str(uuid.uuid4())))


def responses_to_anthropic(model: str, events):
    """Fold a Codex Responses SSE stream into the Anthropic Messages SSE protocol, live.

    Text streams as a text block; each function_call becomes a tool_use block (the app runs it with its own
    permissions and sends tool_result back). An error from the door is surfaced as a trailing text block.
    """
    yield ("message_start", {"message": {"id": f"msg_{uuid.uuid4().hex}", "type": "message", "role": "assistant",
        "model": model, "content": [], "stop_reason": None, "stop_sequence": None,
        "usage": {"input_tokens": 0, "output_tokens": 0}}})
    index, text_open, stop_reason, out_tokens, error, slot = -1, False, "end_turn", 0, None, "g0"
    try:
        for ev in events:
            t = ev.get("type", "")
            if t == "response.output_text.delta":
                if not text_open:
                    index += 1
                    text_open = True
                    yield ("content_block_start", {"index": index, "content_block": {"type": "text", "text": ""}})
                yield ("content_block_delta", {"index": index, "delta": {"type": "text_delta", "text": ev.get("delta", "")}})
            elif t == "response.output_item.added" and ev.get("item", {}).get("type") == "image_generation_call":
                slot = "g" + ev.get("item", {}).get("id", uuid.uuid4().hex)[-8:]   # one <img> reused across this image's frames
            elif t == "response.image_generation_call.partial_image":
                b64 = ev.get("partial_image_b64", "")
                if b64:
                    if text_open:
                        yield ("content_block_stop", {"index": index})
                        text_open = False
                    progress = min(90, (ev.get("partial_image_index", 0) + 1) * 25)
                    index += 1
                    yield from _frame_block(index, b64, slot, progress, False)
            elif t == "response.output_item.done":
                item = ev.get("item", {})
                it = item.get("type")
                if it == "image_generation_call" and item.get("result"):
                    if text_open:
                        yield ("content_block_stop", {"index": index})
                        text_open = False
                    index += 1
                    yield from _frame_block(index, item["result"], slot, 100, True)   # final, crisp
                elif it == "message" and text_open:
                    yield ("content_block_stop", {"index": index})
                    text_open = False
                elif it == "function_call":
                    if text_open:
                        yield ("content_block_stop", {"index": index})
                        text_open = False
                    index += 1
                    yield ("content_block_start", {"index": index, "content_block": {"type": "tool_use",
                        "id": item.get("call_id") or item.get("id"), "name": item.get("name"), "input": {}}})
                    yield ("content_block_delta", {"index": index, "delta": {"type": "input_json_delta",
                        "partial_json": item.get("arguments") or "{}"}})
                    yield ("content_block_stop", {"index": index})
                    stop_reason = "tool_use"
            elif t == "response.completed":
                out_tokens = ev.get("response", {}).get("usage", {}).get("output_tokens", 0) or 0
    except Exception as e:  # door error mid-stream, or malformed event
        error = str(e)
    if text_open:
        yield ("content_block_stop", {"index": index})
    if error:
        index += 1
        yield ("content_block_start", {"index": index, "content_block": {"type": "text", "text": ""}})
        yield ("content_block_delta", {"index": index, "delta": {"type": "text_delta", "text": f"[bridge error] {error}"}})
        yield ("content_block_stop", {"index": index})
    yield ("message_delta", {"delta": {"stop_reason": stop_reason, "stop_sequence": None}, "usage": {"output_tokens": out_tokens}})
    yield ("message_stop", {})


def collect_message(model: str, anthropic_events) -> dict:
    """Fold the same Anthropic stream into one message dict, for the non-streaming path. Reuses the translator."""
    content, cur, stop, usage = [], None, "end_turn", {"input_tokens": 0, "output_tokens": 0}
    for name, data in anthropic_events:
        if name == "content_block_start":
            cur = dict(data["content_block"])
            if cur.get("type") == "tool_use":
                cur["_json"] = ""
        elif name == "content_block_delta" and cur is not None:
            d = data["delta"]
            if d["type"] == "text_delta":
                cur["text"] = cur.get("text", "") + d["text"]
            elif d["type"] == "input_json_delta":
                cur["_json"] = cur.get("_json", "") + d["partial_json"]
        elif name == "content_block_stop" and cur is not None:
            if cur.get("type") == "tool_use":
                try:
                    cur["input"] = json.loads(cur.pop("_json", "") or "{}")
                except ValueError:
                    cur.pop("_json", None)
                    cur["input"] = {}
            content.append(cur)
            cur = None
        elif name == "message_delta":
            stop = data["delta"]["stop_reason"]
            usage["output_tokens"] = data["usage"]["output_tokens"]
    return {"id": f"msg_{uuid.uuid4().hex}", "type": "message", "role": "assistant", "model": model,
            "content": content, "stop_reason": stop, "stop_sequence": None, "usage": usage}


def clean_env() -> dict:
    return {k: v for k, v in os.environ.items() if not k.startswith("CLAUDE") and k != "ANTHROPIC_BASE_URL"}


def ask_claude(prompt: str, model: str) -> tuple[bool, str]:
    # cmd /c because claude is an npm shim. The prompt goes over stdin, so cmd never parses it; model is from MODELS.
    cmd = ["cmd", "/c", "claude", "-p", "--model", model, "--tools", "", "--strict-mcp-config", "--setting-sources", "user", "--disable-slash-commands", "--output-format", "text"]
    try:
        done = subprocess.run(cmd, input=prompt, env=clean_env(), capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=TIMEOUT_S, creationflags=subprocess.CREATE_NO_WINDOW)
    except subprocess.TimeoutExpired:
        return False, f"Claude took longer than {TIMEOUT_S} s"
    if done.returncode != 0:
        return False, (done.stderr or done.stdout).strip()[:1500] or f"claude exited {done.returncode}"
    return True, done.stdout.strip()


def response_events(model: str, text: str) -> list[tuple[str, dict]]:
    response_id, item_id = f"resp_{uuid.uuid4().hex}", f"msg_{uuid.uuid4().hex}"
    part = {"type": "output_text", "text": text, "annotations": []}
    item = {"type": "message", "id": item_id, "role": "assistant", "status": "completed", "content": [part]}
    base = {"id": response_id, "object": "response", "model": model}
    return [
        ("response.created", {"response": {**base, "status": "in_progress", "output": []}}),
        ("response.output_item.added", {"output_index": 0, "item": {**item, "status": "in_progress", "content": []}}),
        ("response.content_part.added", {"item_id": item_id, "output_index": 0, "content_index": 0, "part": {**part, "text": ""}}),
        ("response.output_text.delta", {"item_id": item_id, "output_index": 0, "content_index": 0, "delta": text}),
        ("response.output_text.done", {"item_id": item_id, "output_index": 0, "content_index": 0, "text": text}),
        ("response.content_part.done", {"item_id": item_id, "output_index": 0, "content_index": 0, "part": part}),
        ("response.output_item.done", {"output_index": 0, "item": item}),
        ("response.completed", {"response": {**base, "status": "completed", "output": [item], "usage": {"input_tokens": 0, "input_tokens_details": {"cached_tokens": 0}, "output_tokens": 0, "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": 0}}}),
    ]


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"  # with 1.0 Codex retries its WebSocket five times before falling back

    def log_message(self, format: str, *args) -> None:
        if "BRIDGE_LOG" in os.environ:
            print(format % args, file=sys.stderr, flush=True)  # request line and status only, never headers

    def reply(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def trusted(self) -> bool:
        # Codex sends no Origin. A web page always does, and must not be able to spend Claude usage.
        if "Origin" in self.headers or self.headers.get("Host") != f"127.0.0.1:{PORT}":
            self.reply(403, {"error": {"message": "local clients only"}})
            return False
        return True

    def for_page(self, listing: bool) -> bool:
        """Only the app's own page may read pictures. A page can show one without an Origin, but not read it, and has to
        know its random id. The list would tell it the ids."""
        origin = self.headers.get("Origin")
        site = self.headers.get("Sec-Fetch-Site", "none")
        fine = origin == PAGE if origin else not listing or site in ("none", "same-origin")
        if not fine or self.headers.get("Host") not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
            self.reply(403, {"error": {"message": "only for the Claude app"}})
            return False
        return True

    def serve_media(self, mid: str) -> None:
        # No trusted() gate: the claude.ai page fetches this (it sends an Origin) and it spends no usage.
        # ids are random uuids, only files the local user asked to show are registered.
        path = MEDIA_REGISTRY.get(mid)
        if not path or not os.path.isfile(path):
            self.reply(404, {"error": {"message": "no such media"}})
            return
        mime = MEDIA_MIME.get(os.path.splitext(path)[1].lower(), "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(os.path.getsize(path)))
        self.send_header("Access-Control-Allow-Origin", PAGE)  # cross-origin fetch from the page
        self.send_header("Access-Control-Expose-Headers", "Content-Length")  # so the player can show the size
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        with open(path, "rb") as f:
            while chunk := f.read(65536):
                self.wfile.write(chunk)
        self.close_connection = True

    def serve_gallery(self) -> None:
        imgs = [{"url": f"http://127.0.0.1:{PORT}/media/{e['id']}", "ts": e.get("ts", 0)}
                for e in GALLERY if e["id"] in MEDIA_REGISTRY]
        data = json.dumps({"images": imgs}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", PAGE)   # the page fetches it cross-origin
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)
        self.close_connection = True

    def do_GET(self) -> None:
        path = self.path.split("?")[0]
        if (path.startswith("/media/") or path == "/gallery") and not self.for_page(path == "/gallery"):
            return
        if self.path.split("?")[0].startswith("/media/"):
            self.serve_media(self.path.split("?")[0][len("/media/"):])
            return
        if self.path.split("?")[0] == "/gallery":
            self.serve_gallery()
            return
        if not self.trusted():
            return
        if self.headers.get("Upgrade", "").lower() == "websocket":
            self.reply(426, {"error": {"message": "use HTTP"}})  # Codex then falls back to its normal request
        elif "Authorization" in self.headers:
            self.forward(None)
        elif self.path.split("?")[0] == "/v1/models":
            self.reply(200, {"object": "list", "data": [{"id": name, "object": "model", "owned_by": "anthropic"} for name in sorted(MODELS)]})
        else:
            self.reply(404, {"error": {"message": "not found"}})

    def do_POST(self) -> None:
        if not self.trusted():
            return
        length = int(self.headers.get("Content-Length", 0))
        if not 0 <= length <= MAX_BODY:
            self.reply(413, {"error": {"message": f"Invalid request size ({length} bytes). Local gateway limit is {MAX_BODY >> 20} MiB."}})
            return
        data = self.rfile.read(length)
        if self.path.split("?")[0] in ("/v1/messages", "/v1/messages/count_tokens"):
            self.from_claude(data)
            return
        if self.path != "/v1/responses":
            self.forward(data)
            return
        try:
            body = json.loads(decoded(data, self.headers.get("Content-Encoding")))
            model = body.get("model")
            if model not in MODELS:
                self.forward(data)
                return
            prompt = transcript(body["input"])
        except (ValueError, KeyError, TypeError, AttributeError, zstd.ZstdError) as e:
            self.reply(400, {"error": {"message": f"bad request: {e}"}})
            return
        ok, text = ask_claude(prompt, model)
        if not ok:
            self.reply(502, {"error": {"message": text}})
            return
        self.send_events(response_events(model, text))

    def send_events(self, events: list[tuple[str, dict]]) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Connection", "close")  # the stream's end is the connection's end
        self.end_headers()
        for name, event in events:
            self.wfile.write(f"event: {name}\ndata: {json.dumps({'type': name, **event})}\n\n".encode())
        self.wfile.flush()
        self.close_connection = True

    def send_sse(self, gen) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            for name, event in gen:
                self.wfile.write(f"event: {name}\ndata: {json.dumps({'type': name, **event})}\n\n".encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionError):
            pass  # client closed the stream; nothing to send
        self.close_connection = True

    def from_claude(self, data: bytes) -> None:
        try:
            body = json.loads(decoded(data, self.headers.get("Content-Encoding")))
            model = body["model"]
            if not GPT_MODEL.match(model):   # a Claude model: borrow native image generation for an explicit image turn, else forward
                if (self.path.split("?")[0] == "/v1/messages" and body.get("stream")
                        and wants_image(last_user_text(body.get("messages") or []))):
                    self.send_sse(imagegen_events(model, last_user_text(body["messages"])))
                    return
                self.forward(data)
                return
        except (ValueError, KeyError, TypeError, AttributeError, zstd.ZstdError) as e:
            self.reply(400, {"type": "error", "error": {"type": "invalid_request_error", "message": f"bad request: {e}"}})
            return
        if "BRIDGE_LOG" in os.environ:  # proof-of-routing: model, size, whether tools came through
            print(f"from_claude model={model} bytes={len(data)} stream={bool(body.get('stream'))} tools={len(body.get('tools') or [])}", file=sys.stderr, flush=True)
        if self.path.startswith("/v1/messages/count_tokens"):
            self.reply(200, {"input_tokens": len(data) // 4})  # ponytail: rough, nothing here bills by it
            return
        if body.get("stream"):   # a "show me the X" turn renders the local file inline; no model call
            media = find_media(last_user_text(body["messages"]))
            if media:
                self.send_events(message_events(model, media))
                return
        # GPT runs in the app's harness: translate Anthropic->Responses, stream the Codex reply back as Anthropic SSE.
        rbody = to_responses_body(model, body.get("system"), body["messages"], body.get("tools"))
        events = responses_to_anthropic(model, codex_stream(rbody, str(uuid.uuid4())))
        if body.get("stream"):
            self.send_sse(events)
        else:
            self.reply(200, collect_message(model, events))

    def forward(self, data: bytes | None) -> None:
        headers = {k: v for k, v in self.headers.items() if k.lower() not in NOT_FORWARDED}
        request = urllib.request.Request(upstream_url(self.path, "ChatGPT-Account-ID" in self.headers), data=data, headers=headers, method=self.command)
        try:
            upstream = urllib.request.urlopen(request, timeout=TIMEOUT_S)
        except urllib.error.HTTPError as e:
            upstream = e
        except OSError as e:
            self.reply(502, {"error": {"message": f"OpenAI not reachable: {e}"}})
            return
        with upstream:
            self.send_response(upstream.status)
            for k, v in upstream.headers.items():
                if k.lower() not in NOT_FORWARDED:
                    self.send_header(k, v)
            self.send_header("Connection", "close")
            self.end_headers()
            while chunk := upstream.read1(65536):
                self.wfile.write(chunk)
                self.wfile.flush()
        self.close_connection = True


class OnePortServer(ThreadingHTTPServer):
    allow_reuse_address = False  # on Windows it would let a second copy share the port


def selftest() -> None:
    assert transcript("hi") == "hi"
    assert transcript([{"type": "message", "role": "user", "content": [{"type": "input_text", "text": "hi"}]}]) == "hi"
    notes = {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "<environment_context>x"}]}
    tool = {"type": "function_call", "name": "x"}
    assert transcript([notes, tool, {"type": "message", "role": "user", "content": "q"}]) == "q"
    two = [{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}]
    assert transcript(two) == "USER: a\n\nASSISTANT: b"
    names = [name for name, _ in response_events("haiku", "hi")]
    assert names[0] == "response.created" and names[-1] == "response.completed"
    assert upstream_url("/v1/messages?beta=true", False) == "https://api.anthropic.com/v1/messages?beta=true"
    said = [{"role": "user", "content": [{"type": "text", "text": "<system-reminder>x</system-reminder>hi"}, {"type": "tool_result", "content": "no"}]}]
    assert messages_prompt(said) == "hi"
    assert GPT_MODEL.match("gpt-6.1-sol") and not GPT_MODEL.match("gpt-x & calc") and not GPT_MODEL.match("claude-opus")
    assert working_dir(None) == os.path.expanduser("~") and working_dir("Primary working directory: C:\\no\\such") == os.path.expanduser("~")
    assert [n for n, _ in message_events("gpt-x", "hi")][-1] == "message_stop"
    assert upstream_url("/v1/responses", True) == "https://chatgpt.com/backend-api/codex/responses"
    assert upstream_url("/v1/responses", False) == "https://api.openai.com/v1/responses"
    assert decoded(zstd.compress(b"x"), "zstd") == b"x" and decoded(b"x", None) == b"x"
    # --- GPT translation layer (Anthropic Messages <-> Codex Responses) ---
    assert anthropic_tools_to_responses([{"name": "Read", "description": "r", "input_schema": {"type": "object", "properties": {"p": {"type": "string"}}}}]) \
        == [{"type": "function", "name": "Read", "description": "r", "parameters": {"type": "object", "properties": {"p": {"type": "string"}}}}]
    inp = anthropic_input_to_responses([
        {"role": "user", "content": "hi"},
        {"role": "assistant", "content": [{"type": "text", "text": "ok"}, {"type": "tool_use", "id": "tu1", "name": "Read", "input": {"path": "/a"}}]},
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "tu1", "content": "data"}]},
    ])
    assert inp[0] == {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "hi"}]}
    assert inp[1] == {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "ok"}]}
    assert inp[2] == {"type": "function_call", "call_id": "tu1", "name": "Read", "arguments": json.dumps({"path": "/a"})}
    assert inp[3] == {"type": "function_call_output", "call_id": "tu1", "output": "data"}
    evs = [
        {"type": "response.output_text.delta", "delta": "Hel"},
        {"type": "response.output_text.delta", "delta": "lo"},
        {"type": "response.output_item.done", "item": {"type": "message"}},
        {"type": "response.output_item.done", "item": {"type": "function_call", "call_id": "c1", "name": "Read", "arguments": '{"path":"/a"}'}},
        {"type": "response.completed", "response": {"usage": {"output_tokens": 5}}},
    ]
    names = [n for n, _ in responses_to_anthropic("gpt-x", iter(evs))]
    assert names[0] == "message_start" and names[-1] == "message_stop" and names.count("content_block_stop") == 2
    msg = collect_message("gpt-x", responses_to_anthropic("gpt-x", iter(evs)))
    assert msg["content"][0] == {"type": "text", "text": "Hello"}
    assert msg["content"][1] == {"type": "tool_use", "id": "c1", "name": "Read", "input": {"path": "/a"}}
    assert msg["stop_reason"] == "tool_use" and msg["usage"]["output_tokens"] == 5
    # system-role turns are folded into instructions, never sent as input (Codex 400s on them)
    rb = to_responses_body("gpt-x", "base", [{"role": "system", "content": "extra rule"}, {"role": "user", "content": "hi"}], [])
    assert rb["instructions"] == "base\n\nextra rule"
    assert all(i.get("role") in (None, "user", "assistant") for i in rb["input"])
    # native image_generation offered, competing image-MCP tools dropped, other tools kept
    at = to_responses_body("gpt-x", "", [{"role": "user", "content": "hi"}],
                           [{"name": "Read", "description": "read a file"}, {"name": "gemini-image", "description": "gemini image generate"}])["tools"]
    assert any(t.get("type") == "image_generation" for t in at)
    assert any(t.get("name") == "Read" for t in at) and not any(t.get("name") == "gemini-image" for t in at)
    # door is the only author of the Responses URL (besides the passthrough forward())
    assert CODEX_RESPONSES.endswith("/responses")
    # Claude turns borrow native image gen on an explicit image request, not on talk about images
    for ask in ("make me an image of a red fox in snow", "draw a logo for my app", "draw a picture of a red button",
                "generate an image of a QR code", "generate images of cats", "Create 3 dark wallpapers", "design a minimalist poster",
                "can you make a cute cat picture?", "make me a funny, colorful avatar please",
                "make me a logo called Acme", "generate an image depicting a storm", "make a poster announcing our sale", "draw a picture of a container ship"):
        assert wants_image(ask), ask
    for ask in ("explain how image generation works", "generate an image in python", "make the icon bigger in toolbar.tsx",
                "make the icon bigger", "make the logo in the header smaller", "create the photo upload endpoint",
                "create an image gallery", "make a logo component", "create a page with an icon", "make sure the picture loads",
                "make this image smaller", "draw the icon with css", "create a docker image for the app", "make a disk image of the drive",
                "create a new image in the registry and push it", "summarize this picture", "what's in this photo"):
        assert not wants_image(ask), ask
    # sweep_partials drops stale partial frames, keeps fresh ones (bounds temp dir + MEDIA_REGISTRY)
    os.makedirs(IMG_DIR, exist_ok=True)
    _old = os.path.join(IMG_DIR, "selftest_old.png"); open(_old, "wb").close(); os.utime(_old, (0, 0))
    _new = os.path.join(IMG_DIR, "selftest_new.png"); open(_new, "wb").close()
    MEDIA_REGISTRY["selftest_old"] = _old
    sweep_partials()
    assert not os.path.exists(_old) and os.path.exists(_new) and "selftest_old" not in MEDIA_REGISTRY
    os.remove(_new)
    print("ok")


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
    else:
        try:
            server = OnePortServer(("127.0.0.1", PORT), Handler)
        except OSError:
            sys.exit(0)  # already running
        server.serve_forever()
