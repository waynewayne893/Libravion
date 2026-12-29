// Dev-only style cascade probe.
//
// Renders a static fixture that carries the class names the shipped styles
// sheets target, with the sheets loaded in the order the app loads them. The
// probe then reads the computed style of every fixture element, so a change
// to the cascade can be seen as a diff instead of as a screenshot.
//
// It is not part of the shipped desktop bundle and never imported by src/.
import { createRoot } from 'react-dom/client'

import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/desktop.css'
import '../src/alpha2.css'
import '../src/composer.css'
import '../src/agentAccount.css'
import '../src/engineering.css'
import '../src/executionVisibility.css'
import '../src/localResources.css'
import '../src/workbench.css'
import '../src/patterns.css'

const fixture = (
  <>
    <div className="alpha2">
      <div className="alpha2-sidebar">
        <div className="alpha2-side-scroll">
          <button className="alpha2-session-row is-active">
            <span className="alpha2-session-title">session</span>
          </button>
          <button className="alpha2-project-row is-active">project</button>
        </div>
        <div className="alpha2-side-actions-row">
          <button className="control-chip">chip</button>
        </div>
      </div>

      <div className="alpha2-topbar">
        <div className="alpha2-topbar-left">
          <span className="alpha2-topbar-title">title</span>
        </div>
        <div className="alpha2-topbar-right">
          <button className="alpha2-dock-profile-settings">
            <kbd>K</kbd>
          </button>
        </div>
      </div>

      <div className="alpha2-drawer">
        <div className="alpha2-drawer-body">
          <a className="control-link" href="#link">link</a>
          <div className="alpha2-activity-risk">risk</div>
        </div>
      </div>

      <div className="alpha2-home">
        <div className="alpha2-home-inner">
          <div className="alpha2-home-head">
            <div className="alpha2-home-mark" data-probe="home-mark" />
            <h1 data-probe="home-head-h1">headline</h1>
            <p>subtitle</p>
          </div>
          <div className="alpha2-quick-grid">
            <button className="alpha2-quick-card" data-probe="quick-card">
              <strong>quick</strong>
            </button>
          </div>
          <div className="alpha2-composer" data-probe="composer">
            <textarea className="alpha2-composer-input" data-probe="composer-input" />
            <button className="alpha2-send" data-probe="send">send</button>
          </div>
        </div>
      </div>

      <div className="alpha2-dock-profile-panel">
        <div className="alpha2-dock-profile-account" data-probe="dock-account">
          <span className="alpha2-dock-profile-email" data-probe="dock-email">a@b.c</span>
        </div>
      </div>

      <div className="alpha2-settings">
        <nav className="alpha2-settings-nav">
          <button className="is-active" data-probe="settings-nav-active">settings</button>
        </nav>
      </div>

      <div className="alpha2-diagnostics" data-probe="diagnostics">
        <div className="alpha2-diag-section" data-probe="diag-section">section</div>
        <div className="alpha2-diag-grid" data-probe="diag-grid">
          <div className="alpha2-diag-box" data-probe="diag-box">box</div>
        </div>
      </div>

      <div className="alpha2-message-body" data-probe="message-body">message</div>
      <div className="alpha2-context-preview">
        <pre data-probe="context-preview">preview</pre>
      </div>

      <div className="software-update">
        <div className="software-update-row" data-probe="update-row">row</div>
        <div className="software-update-release-head" data-probe="update-release-head">head</div>
        <div className="software-update-install-row" data-probe="update-install">install</div>
        <div className="software-update-rollback" data-probe="update-rollback">rollback</div>
        <div className="software-update-confirm" data-probe="update-confirm">confirm</div>
        <div className="software-update-eyebrow" data-probe="update-eyebrow">eyebrow</div>
      </div>
    </div>

    <div className="mac-agent-account">
      <div className="agent-account-head" data-probe="account-head">
        <span className="agent-account-toolbar">toolbar</span>
      </div>
      <div className="agent-account-notice" data-probe="account-notice">notice</div>
    </div>

    <div className="mac-package-guide">
      <summary data-probe="package-guide-summary">guide</summary>
      <p data-probe="package-guide-p">guide</p>
    </div>

    <div className="eng-panel">
      <div className="eng-tool" data-probe="eng-tool">tool</div>
      <div className="eng-approval" data-probe="eng-approval">approval</div>
    </div>

    <div className="execution-visibility">
      <div className="execution-visibility__heading" data-probe="exec-heading">heading</div>
      <dl>
        <div>
          <dt>term</dt>
          <dd data-probe="exec-dd">value</dd>
        </div>
      </dl>
      <span className="execution-visibility__seq" data-probe="exec-seq">1</span>
    </div>

    <div className="local-resources">
      <div className="local-resource-header" data-probe="local-header">
        <strong>title</strong>
      </div>
      <div className="local-resource-filters" data-probe="local-filters">
        <button data-probe="local-filter-button">filter</button>
      </div>
      <div className="local-resource-search" data-probe="local-search">
        <input type="search" />
      </div>
      <ul className="local-resource-list" data-probe="local-list">
        <li data-probe="local-li">
          <details>
            <summary>row</summary>
            <div className="local-resource-details" data-probe="local-details">details</div>
          </details>
          <span className="local-mark" data-probe="local-mark">M</span>
        </li>
      </ul>
      <div className="local-resource-scope">
        <summary data-probe="local-scope-summary">scope</summary>
        <p data-probe="local-scope-p">scope</p>
      </div>
      <div className="local-resource-project" data-probe="local-project">project</div>
      <div className="local-project-choices" data-probe="local-choices">choices</div>
      <div className="local-mcp-preview" data-probe="local-mcp">mcp</div>
      <div className="local-public-preview" data-probe="local-public">public</div>
    </div>

    <div className="native">
      <span className="crumb" data-probe="crumb">crumb</span>
      <span className="library" data-probe="library">library</span>
    </div>

    <div className="pc-dialog">
      <div className="pc-head">
        <button className="pc-open" data-probe="pc-open">open</button>
        <button className="pc-detach" data-probe="pc-detach">detach</button>
      </div>
      <div className="pc-row-tools" data-probe="pc-row-tools">
        <button>tool</button>
      </div>
    </div>

    <div className="project-git">
      <div className="pg-row">row</div>
      <div className="pg-new" data-probe="pg-new">new</div>
    </div>

    <div className="legacy">
      <h3 data-probe="legacy-h3">h3</h3>
      <button data-probe="legacy-button">button</button>
      <div className="picker" data-probe="legacy-picker">
        <select />
      </div>
      <div className="tabs">
        <span className="active" data-probe="legacy-tabs-active">tab</span>
      </div>
      <span className="badge" data-probe="legacy-badge">B</span>
      <span className="mark" data-probe="legacy-mark">M</span>
      <div className="projects" data-probe="legacy-projects">
        <button data-probe="legacy-projects-button">p</button>
      </div>
      <div className="metrics" data-probe="legacy-metrics">
        <button data-probe="legacy-metrics-button">m</button>
      </div>
      <div className="activity" data-probe="legacy-activity">a</div>
      <div className="agent-line" data-probe="legacy-agent-line">a</div>
    </div>
  </>
)

createRoot(document.getElementById('root')!).render(fixture)
