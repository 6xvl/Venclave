-- The Lua side of `venclave`. An answer that is false counts as none.
local handlers, timers, tools = {}, {}, {}
local every, tool = venclave._every, venclave._tool
venclave._every, venclave._tool = nil, nil
os = { time = os.time, clock = os.clock, date = os.date, difftime = os.difftime }
load, loadstring, loadfile, dofile, require, collectgarbage = nil, nil, nil, nil, nil, nil

function print(...)
  local out = {}
  for i = 1, select("#", ...) do out[i] = tostring((select(i, ...))) end
  venclave.log(table.concat(out, "\t"))
end
function venclave.on(event, fn)
  handlers[event] = handlers[event] or {}
  table.insert(handlers[event], fn)
end
function venclave.every(seconds, fn)
  table.insert(timers, fn)
  every(seconds, #timers)
end
function venclave.tool(name, description, takes, fn)
  tools[name] = fn
  tool(name, description, takes)
end
function venclave._event(event, data)
  if event == "timer" then return timers[data]() and nil end
  if event == "tool" then return tools[data.name](data.input) end
  local answer
  for _, fn in ipairs(handlers[event] or {}) do
    local a = fn(data)
    if event == "before" and type(a) == "string" then return a end -- a no is a no
    if event == "before" and type(a) == "table" and a.input then data.input = a.input end
    if event == "message" and type(a) == "string" then data.text = a end
    if a then answer = a end
  end
  return answer
end
