import {writeFileSync} from 'node:fs'
import {schema} from './contract.ts'

// Exclusive create: regeneration requires an explicit new output path.
const path=process.argv[2] ?? new URL('workbench.schema.json',import.meta.url)
writeFileSync(path, JSON.stringify(schema,null,2)+'\n',{flag:'wx'})
