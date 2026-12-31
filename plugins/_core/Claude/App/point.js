module.exports = (point, without, texts) => ({
  point, without, texts,
  check(ctx, value) {
    if (!value && ctx?.log) require('../report').tell(ctx, { point, without, page: 'app' });
    return value;
  },
});
