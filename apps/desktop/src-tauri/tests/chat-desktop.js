// This script runs only inside the separately linked WKWebView test binary.
addEventListener('DOMContentLoaded', async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const body = () => document.body.innerText
  const ipc = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const wait = async (f,label) => {
    for (let i=0;i<400;i++) { if (f()) return; await sleep(75) }
    throw Error('timeout '+label)
  }
  const button = name => Array.from(document.querySelectorAll('button')).find(b =>
  (b.textContent.trim() === name || b.querySelector('.alpha2-session-title')?.textContent.trim() === name) && !b.disabled
)
  const click = async name => {await wait(()=>button(name),name);button(name).click();await sleep(120)}
  const see = text => wait(()=>body().includes(text),text)
  const step = async label => {
    await sleep(180)
    await ipc('test_step',{label,text:body()})
    await sleep(480)
  }
  const send = async text => {
    await wait(()=>document.querySelector('textarea:enabled'),'editable')
    const area = document.querySelector('textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,text)
    area.dispatchEvent(new Event('input',{bubbles:true}))
    await click('发送')
  }
  try {
    await see('隔离合成环境')
    for (const command of ['engineering','updater_check','workspace','pty','dsh_live_request','agent_account_request','native_preview_request','mac_chat']) {
      let denied=false
      try {await ipc(command,{op:'clearUnknown'})} catch {denied=true}
      if (!denied) throw Error('unexpected IPC '+command)
    }
    await step('ipc-denied')
    if (body().includes('运行资源已隔离')) {
      await see('上一条指令的状态尚未确认')
      if (button('发送')||button('新建会话')) throw Error('unlock')
      await step('reopen-locked')
    } else if (body().includes('已批准')) {
      await click('第一条消息')
      await see('这是第 2 轮')
      await see('历史记录只读')
      await see('不可原生恢复')
      await step('history')
      await click('连接与准入')
      await click('连接')
      await click('新建会话')
      await send('[simulate-eof]')
      await see('上一条指令的状态尚未确认')
      await step('unknown')
    } else {
      await click('拒绝')
      await see('已拒绝')
      if (button('连接')) throw Error('reject bypass')
      await step('reject')
      await click('批准此指纹')
      await see('已批准')
      await step('approved')
      await click('连接')
      await click('新建会话')
      await see('临时原生会话')
      await send('第一条消息')
      await see('这是第 1 轮')
      await send('请继续')
      await see('这是第 2 轮')
      await step('two-turns')
      await click('新建会话')
      await send('[slow]')
      await wait(()=>document.querySelector('.is-streaming .alpha2-message-body')?.textContent.includes('已收到'),'delta')
      await step('stream')
      await click('停止')
      await see('本轮已中断')
      await step('interrupted')
      await click('第一条消息')
      await see('这是第 2 轮')
      await send('回到第一段会话')
      await see('这是第 4 轮')
      await step('switched')
    }
    await ipc('test_step',{label:'done'})
  } catch(e) {
    await ipc('test_step',{label:'failure',text:String(e)+' '+body()})
  } finally {
    await sleep(500)
    await ipc('test_step',{label:'close'})
  }
})
