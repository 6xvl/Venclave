function label({ name, input }, failed) {
  const fields = [input?.description, typeof input?.command === 'string' && input.command.split(/[\r\n\u2028\u2029]/, 1)[0],
    input?.file_path, input?.path, input?.pattern, input?.question, input?.subject, input?.url];
  const detail = fields.find(value => typeof value === 'string' && value.trim());
  const text = (name + (detail ? (/^(Read|Edit|Write)$/.test(name) ? ' ' : ': ') + detail : '')).replace(/\s+/g, ' ').trim();
  const suffix = failed ? ', failed' : '';
  return text.slice(0, 160 - suffix.length) + suffix;
}

function lengthOf(content) {
  if (typeof content === 'string') return content.length;
  let length = 0;
  if (Array.isArray(content)) for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string') length += block.text.length;
  }
  return length;
}

module.exports = { label, lengthOf };
