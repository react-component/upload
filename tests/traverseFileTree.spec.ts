import traverseFileTree from '../src/traverseFileTree';

it('traverses a directory larger than the argument limit in batches', async () => {
  const skipped = new File([], 'skip.txt');
  const last = new File([], 'last.png');
  const entry = (file: File) => ({
    isFile: true,
    file: (done: (value: File) => void) => done(file),
  });
  const batch = Array(100).fill(entry(skipped));
  let reads = 0;
  const directory = {
    isDirectory: true,
    createReader: () => ({
      readEntries(done: (items: unknown[]) => void) {
        reads += 1;
        if (reads <= 1500) done(batch);
        else if (reads === 1501) done([entry(last)]);
        else done([]);
      },
    }),
  };
  const items = [{ webkitGetAsEntry: () => directory }] as unknown as Parameters<
    typeof traverseFileTree
  >[0];

  const files = await traverseFileTree(items, (file: File) => file.name.endsWith('.png'));
  expect(files).toEqual([last]);
  expect(reads).toBe(1502);
});
