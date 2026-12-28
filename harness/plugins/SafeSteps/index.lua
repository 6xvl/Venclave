-- Stops commands that can destroy a lot at once, before they run. A safety net against accidents, not a wall.
local git = { ["push"] = { "%-%-force", "%s%-%a*f" }, ["reset"] = { "%-%-hard" }, ["clean"] = { "%-%-force", "%s%-%a*f" } }
local always = { "format%-volume", "clear%-disk", "diskpart", "vssadmin%s+delete", "mkfs" }

-- The home folder, a whole drive, or everything in one of those or here.
local function wide(target)
  local t = target:gsub("[\"']", ""):gsub("\\", "/"):gsub("%*$", ""):gsub("/+$", "")
  return t == "" or t == "." or t == ".." or t == "~" or t == "$home" or t == "${home}" or t == "$env:userprofile" or t:match("^/?%a:?$") ~= nil or t:match("^/mnt/%a$") ~= nil
end

local function danger(command)
  local c = command:lower()
  for _, p in ipairs(always) do if c:find(p) then return true end end
  for part in c:gmatch("[^;&|\n]+") do
    for verb, flags in pairs(git) do
      local rest = part:match("git%s.*%f[%w]" .. verb .. "(%s.*)") or part:match("git%s+" .. verb .. "(%s.*)")
      for _, f in ipairs(rest and flags or {}) do if rest:find(f) then return true end end
    end
    local args = part:match("%f[%w]rm%s+(.*)") or part:match("remove%-item%s+(.*)") or part:match("%f[%w]rd%s+(.*)") or part:match("rmdir%s+(.*)")
    if args and (args:find("%-%a*r") or args:find("/s")) then
      for word in args:gmatch("%S+") do
        if not word:match("^%-") and not word:match("^/[sq]$") and wide(word) then return true end
      end
    end
  end
  return false
end

venclave.on("before", function(step)
  local command = step.input.command
  if type(command) == "string" and danger(command) then
    return "this command can destroy a lot of work, so it was stopped. Ask the user to run it themselves."
  end
end)
