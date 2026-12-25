// Only the selected public fields belong in the packaged fixtures.
import { suite, tools } from '../manta-arena/suite.js'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
function source(path) {
  const buf = readFileSync(new URL('../' + path, import.meta.url))
  return { raw: JSON.parse(buf), source: path, originHash: createHash('sha256').update(buf).digest('hex') }
}
const coding = source('rustcode/eval/hard-v1/coding.json')
assert.equal(coding.originHash, source('rustcode/eval/hard-v1/manifest.json').raw['coding.json'])
const skills = source('fin/eval/skill-routing-v1/cases.json')
const hard = source('fin/eval/fin-hard-v1/manifest.json')
const artifact = {
  tools,
  datasets: [
    {
      id: 'arena-fit',
      title: 'Arena · 모델 적합성 평가',
      type: 'arena',
      source: 'manta-arena/suite.js',
      rows: suite,
    },
    {
      id: 'manta-coding',
      title: 'Manta · 코딩 과제',
      type: 'jsonl',
      source: coding.source,
      originHash: coding.originHash,
      rows: coding.raw.map(({ id, prompt, files, category }) => ({
        id,
        prompt,
        context: files,
        group: category,
        split: 'test',
      })),
    },
    {
      id: 'fin-routing',
      title: 'Fin · 스킬 라우팅',
      type: 'jsonl',
      source: skills.source,
      originHash: skills.originHash,
      rows: Object.entries(skills.raw).flatMap(([group, list]) =>
        list.map((prompt, i) => ({
          id: group.replaceAll('+', '-') + '-' + (i + 1),
          prompt,
          expected: group === 'none' ? [] : group.split('+'),
          group,
          split: 'dev',
        })),
      ),
    },
    {
      id: 'fin-hard',
      title: 'Fin Hard · 비공개 평가',
      type: 'manifest',
      source: hard.source,
      originHash: hard.originHash,
      rows: Object.entries(hard.raw.files).map(([id, sha256]) => ({ id, sha256 })),
      counts: { E1: hard.raw.E1, safety: hard.raw.safety, recovery: hard.raw.recoveryStress },
    },
  ],
}
const file = new URL('fixtures.json', import.meta.url)
if (process.argv.includes('--build')) writeFileSync(file, JSON.stringify(artifact) + '\n')
assert.deepEqual(JSON.parse(readFileSync(file)), JSON.parse(JSON.stringify(artifact)))
console.log('Verified Arena, Manta Hard v1, Fin skill routing and Fin Hard manifest.')
