// The constellation panel.
//
// A constellation is a reusable shape of instances and relations. This panel
// saves the current space as a template, builds a space from a template,
// replaces a space with one, and imports or exports a template as text. It
// never carries a run, a session or an account.

import { useState } from 'react'
import { builtinConstellations, type ConstellationTemplate } from './templates.ts'
import type { Space } from './model.ts'

export type ConstellationProps = {
  space: Space
  // The templates that were saved in this device.
  templates: ConstellationTemplate[]
  onSaveTemplate: (name: string, description: string) => void
  onDeleteTemplate: (id: string) => void
  onCreateFromTemplate: (template: ConstellationTemplate) => void
  onReplaceWithTemplate: (template: ConstellationTemplate) => void
  onImport: (text: string) => void
  onExport: (template: ConstellationTemplate) => string
}

function TemplateItem({
  template,
  onCreate,
  onReplace,
  onExport,
  onDelete,
}: {
  template: ConstellationTemplate
  onCreate: (template: ConstellationTemplate) => void
  onReplace: (template: ConstellationTemplate) => void
  onExport: (template: ConstellationTemplate) => void
  onDelete?: ((id: string) => void) | undefined
}) {
  return (
    <li className="uni-tpl-item">
      <h5>{template.name}</h5>
      <p>
        {template.description || '没有说明。'}
        {' · '}
        {template.planets.length} 实例 · {template.routes.length} 连线
      </p>
      <div className="uni-tpl-actions">
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          onClick={() => onCreate(template)}
        >
          新建空间
        </button>
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          onClick={() => onReplace(template)}
        >
          替换当前
        </button>
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          onClick={() => onExport(template)}
        >
          导出
        </button>
        {onDelete && (
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => onDelete(template.id)}
          >
            删除
          </button>
        )}
      </div>
    </li>
  )
}

export function Constellation({
  space,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onCreateFromTemplate,
  onReplaceWithTemplate,
  onImport,
  onExport,
}: ConstellationProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [importText, setImportText] = useState('')
  const [exportText, setExportText] = useState('')
  const builtins = builtinConstellations()
  return (
    <aside className="universe-inspector uni-tpl" aria-label="星座模板">
      <section className="uni-tpl-group">
        <h4>保存当前空间</h4>
        <p className="uni-cc-muted">
          保存的是形状：实例、角色与连线。运行状态、会话与账户不会进入模板。
        </p>
        <label className="uni-field">
          模板名称
          <input
            value={name}
            placeholder={space.name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="uni-field">
          说明
          <input
            value={description}
            placeholder="这个形状适合什么"
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <button
          tabIndex={0}
          type="button"
          className="uni-button is-primary"
          onClick={() => {
            onSaveTemplate(name, description)
            setName('')
            setDescription('')
          }}
        >
          保存为模板
        </button>
      </section>

      <section className="uni-tpl-group">
        <h4>内置星座</h4>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {builtins.map((template) => (
            <TemplateItem
              key={template.id}
              template={template}
              onCreate={onCreateFromTemplate}
              onReplace={onReplaceWithTemplate}
              onExport={(item) => setExportText(onExport(item))}
            />
          ))}
        </ul>
      </section>

      {templates.length > 0 && (
        <section className="uni-tpl-group">
          <h4>我的模板</h4>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {templates.map((template) => (
              <TemplateItem
                key={template.id}
                template={template}
                onCreate={onCreateFromTemplate}
                onReplace={onReplaceWithTemplate}
                onExport={(item) => setExportText(onExport(item))}
                onDelete={onDeleteTemplate}
              />
            ))}
          </ul>
        </section>
      )}

      <section className="uni-tpl-group">
        <h4>导入</h4>
        <textarea
          className="uni-tpl-text"
          aria-label="导入模板"
          value={importText}
          placeholder="粘贴一个导出的模板"
          onChange={(event) => setImportText(event.target.value)}
        />
        <div className="uni-tpl-actions">
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            disabled={!importText.trim()}
            onClick={() => {
              onImport(importText)
              setImportText('')
            }}
          >
            导入
          </button>
        </div>
      </section>

      {exportText && (
        <section className="uni-tpl-group">
          <h4>导出</h4>
          <textarea className="uni-tpl-text" aria-label="导出的模板" value={exportText} readOnly />
        </section>
      )}
    </aside>
  )
}
