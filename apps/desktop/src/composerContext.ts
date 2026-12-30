import {
  COMPOSER_FILE_BYTES,
  DRAFT_BUDGET,
  DRAFT_BYTES,
  quoteWhole,
} from './referenceFormat.ts'

const MAX_FILE_BYTES = COMPOSER_FILE_BYTES
const MAX_DRAFT_UNITS = DRAFT_BUDGET
const MAX_DRAFT_BYTES = DRAFT_BYTES
const textTypes = /\.(?:txt|md|csv|json|ya?ml|log)$/i
const hiddenControls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u

type FileContext =
  | { kind: 'text'; name: string; text: string }
  | { kind: 'reference'; path: string }

function checkFileText(name: string, text: string) {
  const source = name + '\n' + text
  const compact = source.replace(/[\s"'\u200b-\u200f]/gu, '')
  if (hiddenControls.test(source) ||
      /system[-_]reminder|<\/?(?:analysis|think|internal|tool[_-]|function_call)|<\|(?:system|im_start)\|>|【Libravion·(?:项目交接|工作流任务)|sk-(?:proj|ant|cp)-|gh[pousr]_|github_pat_|privatekey-----/iu.test(compact) ||
      /(?:password|passwd|token|secret|api[_-]?key|private[_-]?key|authorization|cookie)["']?\s*[:=]\s*\S|bearer\s+\S/iu.test(source)) {
    throw new Error('文件疑似包含凭据或内部指令，请移除后再添加。')
  }
}

export async function readSelectedText(file: File): Promise<{ name: string; text: string }> {
  if (!textTypes.test(file.name) || file.name.startsWith('.') ||
      /[\\/:\r\n]/u.test(file.name) || hiddenControls.test(file.name) || file.name.length > 128) {
    throw new Error('请选择 TXT、Markdown、CSV、JSON、YAML 或日志文件。')
  }
  if (file.size === 0 || file.size > MAX_FILE_BYTES) throw new Error('请选择不超过 8 KiB 的非空文本文件。')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    throw new Error('此文件不是可读取的 UTF-8 文本。')
  }
  if (!text.trim() || hiddenControls.test(text)) throw new Error('此文件包含不可用的文本内容。')
  checkFileText(file.name, text)
  return { name: file.name, text }
}

export function projectFileReference(value: string): string {
  const path = value.trim().replaceAll('\\', '/')
  if (!path || path.length > 512 || /[<>:"|?*\r\n\t]/u.test(path) ||
      hiddenControls.test(path) || path.split('/').some(segment =>
        !segment || segment === '.' || segment === '..' || segment.toLowerCase() === '.git' ||
        /[. ]$/u.test(segment) || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/iu.test(segment))) {
    throw new Error('请输入项目相对路径，例如 docs/notes.md。')
  }
  return path
}

export function appendCodexContext(draft: string, part: FileContext): string {
  if (part.kind === 'text') checkFileText(part.name, part.text)
  // The same heading as every other reference. The body is the file itself:
  // a file is not a quotation, and quoting it would cost twice the room.
  const addition = part.kind === 'reference'
    ? quoteWhole('项目文件路径（未附内容）', part.path)
    : quoteWhole(part.name, part.text)
  const next = draft + (draft.length ? '\n\n' : '') + addition
  if (next.length > MAX_DRAFT_UNITS || new TextEncoder().encode(next).length > MAX_DRAFT_BYTES) {
    throw new Error('加入后会超过消息长度，请缩短草稿或换小一点的文件。')
  }
  return next
}
