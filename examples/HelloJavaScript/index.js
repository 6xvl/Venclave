module.exports = {
  description: 'Counts how often Claude was opened, in JavaScript.',
  defaultEnabled: false,
  async start({ venclave }) {
    const count = (await venclave.get('starts') || 0) + 1;
    await venclave.set('starts', count);
    await venclave.log('start number ' + count);
    await venclave.css('body { accent-color: orange }');
    venclave.on('page', async () => venclave.log('page: ' + await venclave.js('return document.title')));
    await venclave.every(60, () => venclave.log('another minute'));
  },
};
