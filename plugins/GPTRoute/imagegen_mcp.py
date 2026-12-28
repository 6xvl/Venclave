"""Stdio MCP exposing one tool: generate_image. Injected into the Claude desktop app's claude-code
spawn (mods\10-gpt-route.js) so Claude models can make inline images WITHOUT routing the whole session
through the bridge -- the session stays direct to api.anthropic.com, so Remote Control and every other
native feature keep working. The tool POSTs to the bridge (claude_bridge.py, :8113), which runs GPT's
Codex image_generation and serves frames from /media; the returned [imggen](...slot=..final=1) markdown
is caught by the page observer (mods\20-page-patches.js) and played as the coral dot-matrix reveal.
Stdlib only except the mcp SDK (same as server.py)."""
import json
import re
import sys
import urllib.request
from mcp.server.fastmcp import FastMCP

BRIDGE = "http://127.0.0.1:8113/v1/messages"
# the bridge emits partial frames (final=0) then one final=1 link; we want the final one, whole, with its query string
LINK = re.compile(r"\[imggen\]\(http://127\.0\.0\.1:8113/media/[0-9a-f]+\?[^)\s]*final=1\)")


def extract_final(text: str) -> str | None:
    """Last final=1 imggen link in the accumulated SSE text, or None. The bytes never ride in `text`
    (the bridge sends short /media links, not base64), so this stays tiny and the context stays clean."""
    m = None
    for m in LINK.finditer(text):
        pass
    return m.group(0) if m else None


mcp = FastMCP("imagegen")


@mcp.tool()
def generate_image(prompt: str) -> str:
    """Generate an image from a text description and show it inline in the chat.

    Use this whenever the user asks to make / create / draw / render / design a picture, photo, logo,
    icon, artwork, illustration, wallpaper, avatar or poster. Put the full visual description in `prompt`
    (the tool has no earlier context -- name the subject, don't say "that").

    After it returns, reply to the user with the returned markdown link EXACTLY as given, on its own line,
    unchanged. That line renders inline as the generated image; altering the URL breaks it.
    """
    body = json.dumps({
        "model": "gpt-6-astra", "stream": True, "max_tokens": 4096,
        "messages": [{"role": "user", "content": f"Generate an image: {prompt}"}],
    }).encode()
    req = urllib.request.Request(
        BRIDGE, data=body, method="POST",
        headers={"content-type": "application/json", "anthropic-version": "2023-06-01"})
    text, final = "", None
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            for raw in r:                                   # SSE: one line per iter, link may span deltas -> search whole buffer
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("data:"):
                    continue
                try:
                    ev = json.loads(line[5:])
                except ValueError:
                    continue
                t = (ev.get("delta") or {}).get("text") or ""
                if t:
                    text += t
                    final = extract_final(text) or final    # keep the latest final=1 match
    except Exception as e:
        return f"Image generation failed to reach the bridge ({e}). Is claude_bridge.py running on :8113?"
    if final:
        return f"Image ready. Reply to the user with this exact line so it shows inline:\n\n{final}"
    return f"No image was produced. The bridge replied:\n{text[:500]}"


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        a = "http://127.0.0.1:8113/media/aaa?slot=g0&progress=50&final=0"
        b = "http://127.0.0.1:8113/media/bbb?slot=g0&progress=100&final=1"
        assert extract_final(f"x [imggen]({a}) y [imggen]({b}) z") == f"[imggen]({b})"
        assert extract_final(f"only partial [imggen]({a})") is None   # no final=1 -> nothing to show yet
        assert extract_final("no link at all") is None
        print("OK")
        sys.exit(0)
    mcp.run()
