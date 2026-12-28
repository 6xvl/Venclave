-- Counts how often Claude was opened.
local count = (venclave.get("starts") or 0) + 1
venclave.set("starts", count)
print("start number " .. count)

venclave.css("body { accent-color: " .. venclave.setting("color") .. " }")

venclave.on("page", function()
  venclave.log("page: " .. tostring(venclave.js("return document.title")))
end)

venclave.every(60, function() print("another minute") end)
