// Regenerates native/golden/* from the legacy JavaScript implementation.
// The Rust port is tested against these files byte-for-byte: `bun native/golden.mjs`.
import { writeFileSync } from 'node:fs'
import { suite, tools, instruction, grade } from '../suite.js'
import { version, fingerprint } from '../fit.js'
const dir = new URL('./golden/', import.meta.url)
writeFileSync(new URL('suite.json', dir), JSON.stringify(suite))
writeFileSync(new URL('tools.json', dir), JSON.stringify(tools))
writeFileSync(new URL('instruction.txt', dir), instruction)
writeFileSync(new URL('grade-source.txt', dir), grade.toString())
writeFileSync(new URL('fingerprint.txt', dir), `${version}\n${fingerprint}\n`)
