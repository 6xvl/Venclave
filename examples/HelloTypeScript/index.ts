type Venclave = { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; log(text: string): Promise<void>; css(sheet: string): Promise<void> };

module.exports = {
  description: 'Counts how often Claude was opened, in TypeScript.',
  defaultEnabled: false,
  async start({ venclave }: { venclave: Venclave }): Promise<void> {
    const count = ((await venclave.get('starts')) as number ?? 0) + 1;
    await venclave.set('starts', count);
    await venclave.log(`start number ${count}`);
    await venclave.css('body { accent-color: orange }');
  },
};
