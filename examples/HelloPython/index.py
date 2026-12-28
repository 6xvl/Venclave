"""Counts how often Claude was opened."""
import venclave

count = (venclave.get("starts") or 0) + 1
venclave.set("starts", count)
print("start number", count)

venclave.css(f"body {{ accent-color: {venclave.setting('color')} }}")


@venclave.on("page")
def page():
    venclave.log("page: " + str(venclave.js("return document.title")))


@venclave.every(60)
def minute():
    print("another minute")
