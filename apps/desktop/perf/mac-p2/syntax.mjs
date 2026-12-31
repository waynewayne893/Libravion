// Compare with the actual P1 module from pair.py's offline source export.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { highlightCode } from '../../src/markdownHighlight.ts'

const path = resolve(process.argv[2], 'apps/desktop/src/markdownHighlight.ts')
const base = 'bdeb4406759ca678257cbe13e1aa1ecc02c24e2a'
assert.deepEqual(readFileSync(path),execFileSync('git',['show',base+':apps/desktop/src/markdownHighlight.ts']))
const { highlightCode: reference } = await import(pathToFileURL(path).href)
const languages = 'bash c cpp css diff go ini javascript json markdown python rust sql typescript xml yaml tsx md sh toml html unknown'.split(' ')
const examples = [
  '#include <stdio.h>\nint main(void){printf("hi");}',
  'const $count = 1; // «示例»\nclass X extends B { y() { return /abc/g } }',
  '<style>b { color: red }</style><script>const x = 7</script><b>中文</b>',
  'function empty() {}\nconst html = html'+'`<em>$'+'{x}😀</em>'+'`',
  'SELECT x FROM items WHERE flag = true; /* a */',
  'def name(x):\n    return f"hi {x}" # text\n',
  'echo "$HOME" 2>/dev/null\nx="$(ls)"',
  '+new\n-old\n@@ -21,2 +21,3 @@',
  'let r: Result<Vec<u8>, Error> = Ok(vec![1, 2]);',
  '## Title\n* text **bold**\n~~~js\nlet π = 2\n~~~\n',
  '---\na: true\nb: [1, null]\n', '{"key":0.0001,"more":["\\n",3]}',
  '/* grows\nthen ends */\nreturn <span>value</span>','<tag attr="A > B">\n',
  'a'.repeat(65537)
]
let count = 0
function check(lang, value) {
  const a = reference(lang,value), b = highlightCode(lang,value)
  assert.deepEqual(b,a,lang+' case '+count)
  assert.equal(b.map(token=>token.text).join(''),value)
  count++
}
for (const lang of languages) {
  for (const value of examples) {
    check(lang,value)
    if (value.length < 1000) for (let i=0;i<value.length;i+=6) check(lang,value.slice(0,i))
  }
}
console.log(count, 'complete and partial fences matched P1 across', languages.length, 'language labels')
