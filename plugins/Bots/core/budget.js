const DAY = 86400000;
function windowAt(old, clock, limit) {
  // Moving the clock a day ahead can restore the allowance; moving it back cannot undo an observed start.
  const time = Math.max(clock(), old.time || 0);
  const starts = (old.starts || []).filter(t => t > time - DAY);
  return { time, starts, wait: limit === 0 ? Infinity : starts.length >= limit ? starts[starts.length - limit] + DAY - time : 0 };
}
module.exports = { windowAt };
